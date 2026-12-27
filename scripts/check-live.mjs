// Live smoke check for a deployed Tabs Meds. Run it after any deploy: it only reads (GET and OPTIONS).
//   node scripts/check-live.mjs [--app https://tabs-meds.pages.dev] [--api <Worker URL>]
//   node scripts/check-live.mjs --self-test      (checks the checks against a local fake; no network)
// --api defaults to VITE_API_BASE in frontend/.env.production. Exits 1 if any check fails.
// Node 22, no dependencies, on purpose.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'

const DEFAULT_APP = 'https://tabs-meds.pages.dev'
const ENV_FILE = new URL('../frontend/.env.production', import.meta.url)
const WRANGLER_TOML = new URL('../backend/wrangler.toml', import.meta.url)
const EVIL_ORIGIN = 'https://evil.example'
const TIMEOUT_MS = 15_000

// ---- inputs ----

async function readOptional(url) {
  try {
    return await readFile(url, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

/** The value of `name` in dotenv text (the last one wins), or undefined. Handles quotes, `export`, CRLF and ` # comments`. */
function parseEnvValue(text, name) {
  let value
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (match?.[1] !== name) continue
    const raw = match[2]
    const quoted = raw.match(/^(["'`])(.*?)\1/)
    value = quoted ? quoted[2] : raw.replace(/\s+#.*$/, '')
  }
  return value
}

/** The value of `VAPID_PUBLIC_KEY = "..."` in wrangler.toml, or undefined. */
function parseVapidKey(toml) {
  return toml.match(/^\s*VAPID_PUBLIC_KEY\s*=\s*"([^"]*)"/m)?.[1]
}

/** `https://host/path/` -> `https://host/path`; null when it is not an http(s) URL. */
function cleanUrl(raw) {
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.href.replace(/\/+$/, '')
  } catch {
    return null
  }
}

/** `flag` is --api (or undefined); `envText` is frontend/.env.production (or null when the file is missing). */
function resolveApi(flag, envText) {
  const raw = flag ?? (envText === null ? undefined : parseEnvValue(envText, 'VITE_API_BASE'))
  if (raw === undefined || raw.trim() === '') {
    return { error: 'No API URL. Pass --api https://<worker>.workers.dev, or put VITE_API_BASE=<that URL> in frontend/.env.production.' }
  }
  const api = cleanUrl(raw)
  if (api === null) return { error: `The API URL "${raw}" is not an http(s) URL.` }
  return { api }
}

// ---- the six checks: each returns a short detail on success and throws an Error to fail ----

async function get(url, init = {}) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
}

async function getJson(url) {
  const res = await get(url)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  try {
    return await res.json()
  } catch {
    throw new Error(`${url} did not answer JSON`)
  }
}

/** 1. The deployed app was built against this Worker: its main bundle holds the API URL. */
async function checkBundle({ app, api }) {
  const res = await get(`${app}/`)
  if (!res.ok) throw new Error(`${app}/ answered ${res.status}`)
  const html = await res.text()
  const scripts = []
  for (const [, attrs] of html.matchAll(/<script\b([^>]*)>/gi)) {
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1]
    if (src && /\btype=["']module["']/i.test(attrs)) scripts.push(new URL(src, `${app}/`).href)
  }
  if (scripts.length === 0) throw new Error('index.html has no module script')
  for (const script of scripts) {
    const bundle = await get(script)
    if (!bundle.ok) throw new Error(`${script} answered ${bundle.status}`)
    if ((await bundle.text()).includes(api)) return `${new URL(script).pathname} contains ${api}`
  }
  throw new Error(`the bundle does not contain ${api}: rebuild with VITE_API_BASE set (frontend/.env.production), then deploy`)
}

/** 2. The Worker is up. */
async function checkHealth({ api }) {
  const body = await getJson(`${api}/v1/health`)
  if (body?.ok !== true) throw new Error(`${api}/v1/health answered ${JSON.stringify(body)}`)
  return '{"ok":true}'
}

/** 3. The Worker serves the public key that is in wrangler.toml. It cannot see the private secret, so it catches a stale or empty public key, not a secret from another pair. */
async function checkVapidKey({ api, vapidKey }) {
  if (!vapidKey) throw new Error('no VAPID_PUBLIC_KEY in backend/wrangler.toml to compare with')
  const body = await getJson(`${api}/v1/vapid-public-key`)
  if (body?.key !== vapidKey) {
    throw new Error(`the Worker serves ${String(body?.key).slice(0, 12)}... but wrangler.toml has ${vapidKey.slice(0, 12)}...`)
  }
  return `${vapidKey.slice(0, 12)}...`
}

/** What a CORS preflight (as the app's POST with an Authorization header sends it) from `origin` gets back. */
async function preflight(api, origin) {
  const res = await get(`${api}/v1/devices`, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  })
  return {
    ok: res.ok,
    status: res.status,
    origin: res.headers.get('access-control-allow-origin'),
    methods: res.headers.get('access-control-allow-methods'),
    headers: res.headers.get('access-control-allow-headers'),
  }
}

/** The tokens of a comma-separated header value, lower-cased (`*` stays `*`, which matches nothing). */
function tokens(value) {
  return (value ?? '').split(',').map((token) => token.trim().toLowerCase()).filter(Boolean)
}

/**
 * 4. The Worker lets the app's origin in, with a 2xx preflight that allows POST and the Authorization
 * and Content-Type headers (a `*` is not accepted for headers), and lets no other origin in.
 */
async function checkCors({ app, api }) {
  const appOrigin = new URL(app).origin
  const allowed = await preflight(api, appOrigin)
  if (allowed.origin !== appOrigin) throw new Error(`a preflight from ${appOrigin} got allow-origin ${allowed.origin ?? 'nothing'} (APP_ORIGIN in wrangler.toml must be ${appOrigin})`)
  if (!allowed.ok) throw new Error(`a preflight from ${appOrigin} answered ${allowed.status}`)
  if (!tokens(allowed.methods).includes('post')) throw new Error(`the preflight allow-methods is ${allowed.methods ?? 'missing'}, it must include POST`)
  const missing = ['authorization', 'content-type'].filter((header) => !tokens(allowed.headers).includes(header))
  if (missing.length > 0) throw new Error(`the preflight allow-headers is ${allowed.headers ?? 'missing'}, it must name ${missing.join(' and ')}`)
  const evil = await preflight(api, EVIL_ORIGIN)
  if (evil.origin === EVIL_ORIGIN || evil.origin === '*') throw new Error(`a preflight from ${EVIL_ORIGIN} got allow-origin ${evil.origin}`)
  return `${appOrigin} allowed (${allowed.status}, POST, Authorization, Content-Type), ${EVIL_ORIGIN} not`
}

/** 5. sw.js is the real service worker (not the SPA fallback page) and handles push. */
async function checkServiceWorker({ app }) {
  const res = await get(`${app}/sw.js`)
  if (!res.ok) throw new Error(`${app}/sw.js answered ${res.status}`)
  const type = res.headers.get('content-type') ?? ''
  if (!/javascript|ecmascript/i.test(type)) throw new Error(`${app}/sw.js is ${type || 'untyped'}, not JavaScript`)
  if (!/addEventListener\(\s*(["'`])push\1/.test(await res.text())) throw new Error(`${app}/sw.js has no push listener`)
  return 'JavaScript with a push listener'
}

/** 6. The Worker knows accounts (its newest version is deployed) and refuses one without a token. */
async function checkAccounts({ api }) {
  const res = await get(`${api}/v1/account`)
  if (res.status !== 401) throw new Error(`${api}/v1/account without a token answered ${res.status}, not 401`)
  return '401 without a token'
}

const CHECKS = [
  { name: 'app bundle has the API URL', run: checkBundle },
  { name: 'Worker health', run: checkHealth },
  { name: 'Worker VAPID key matches wrangler.toml', run: checkVapidKey },
  { name: 'CORS allows the app origin only', run: checkCors },
  { name: 'service worker handles push', run: checkServiceWorker },
  { name: 'accounts are there and closed', run: checkAccounts },
]

function describeError(error) {
  const cause = error?.cause?.code ?? error?.cause?.message
  return cause ? `${error.message} (${cause})` : String(error?.message ?? error)
}

/** Runs every check (a failure does not stop the rest). */
async function runChecks(ctx) {
  const results = []
  for (const [index, check] of CHECKS.entries()) {
    try {
      results.push({ n: index + 1, name: check.name, ok: true, detail: await check.run(ctx) })
    } catch (error) {
      results.push({ n: index + 1, name: check.name, ok: false, detail: describeError(error) })
    }
  }
  return results
}

function line(result, indent = '') {
  return `${indent}${result.ok ? 'PASS' : 'FAIL'} ${result.n}/${CHECKS.length} ${result.name}: ${result.detail}`
}

// ---- the self-test: a local fake app and Worker, then each answer flipped ----

const FAKE_KEY = 'BFakeKeyForTheSelfTest'
const FAKE_INDEX = '<!doctype html><script type="module" crossorigin src="/assets/index-abc123.js"></script><script src="/registerSW.js"></script>'
const FAKE_SW = {
  backtick: 'self.addEventListener(`push`,()=>{});',
  double: 'self.addEventListener("push",()=>{});',
  none: 'self.addEventListener("install",()=>{});',
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
}

/** A URL nothing listens on: a port that was free a moment ago (port 1 would be refused by fetch itself as a bad port). */
async function deadUrl() {
  const server = createServer()
  const url = await listen(server)
  await new Promise((resolve) => server.close(resolve))
  return url
}

function send(res, status, type, body, headers = {}) {
  res.writeHead(status, { 'content-type': type, ...headers })
  res.end(body)
}

/** Two servers on random ports (the app and the Worker). `b` holds what they answer; the test changes it between runs. */
async function startFake() {
  const b = {}
  const appServer = createServer((req, res) => {
    if (req.url === '/') return send(res, b.indexStatus, 'text/html', FAKE_INDEX)
    if (req.url === '/assets/index-abc123.js') return send(res, 200, 'text/javascript', `const base="${b.bundleApi}";`)
    if (req.url === '/registerSW.js') return send(res, 200, 'text/javascript', 'const base="registerSW has no API URL";')
    if (req.url === '/sw.js') {
      // The Pages SPA fallback: an unknown file answers the app's index.html with 200.
      if (b.sw === 'spa-fallback') return send(res, 200, 'text/html', FAKE_INDEX)
      return send(res, 200, 'text/javascript', FAKE_SW[b.sw])
    }
    return send(res, 404, 'text/plain', 'not found')
  })
  const apiServer = createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      const origin = req.headers.origin
      const echo = origin === b.appOrigin ? b.echoApp : b.echoOthers
      const headers = {}
      if (echo) headers['access-control-allow-origin'] = origin
      if (b.allowMethods !== null) headers['access-control-allow-methods'] = b.allowMethods
      if (b.allowHeaders !== null) headers['access-control-allow-headers'] = b.allowHeaders
      return send(res, b.preflightStatus, 'text/plain', '', headers)
    }
    if (req.url === '/v1/health') return send(res, b.healthStatus, 'application/json', JSON.stringify({ ok: b.healthOk }))
    if (req.url === '/v1/vapid-public-key') return send(res, 200, 'application/json', JSON.stringify({ key: b.key }))
    if (req.url === '/v1/account') return send(res, b.accountStatus, 'application/json', '{}')
    return send(res, 404, 'application/json', '{}')
  })
  const [app, api] = await Promise.all([listen(appServer), listen(apiServer)])
  const baseline = {
    appOrigin: app,
    bundleApi: api,
    indexStatus: 200,
    sw: 'backtick',
    healthOk: true,
    healthStatus: 200,
    key: FAKE_KEY,
    echoApp: true,
    echoOthers: false,
    accountStatus: 401,
    preflightStatus: 204,
    allowMethods: 'GET,POST,PUT,DELETE',
    allowHeaders: 'Authorization,Content-Type',
  }
  return {
    app,
    api,
    set: (tweak) => Object.assign(b, baseline, tweak),
    close: () => {
      for (const server of [appServer, apiServer]) {
        server.closeAllConnections()
        server.close()
      }
    },
  }
}

// Each flip changes one fake answer; `fails` is the check numbers that must then FAIL (the rest must PASS).
const FLIPS = [
  { what: 'the bundle holds another API URL', tweak: { bundleApi: 'http://localhost:8787' }, fails: [1] },
  { what: 'index.html answers 404', tweak: { indexStatus: 404 }, fails: [1] },
  { what: 'health says ok:false', tweak: { healthOk: false }, fails: [2] },
  { what: 'health answers 500', tweak: { healthStatus: 500 }, fails: [2] },
  { what: 'the Worker serves another VAPID key', tweak: { key: 'BSomeOtherKey' }, fails: [3] },
  { what: 'the app origin is not echoed', tweak: { echoApp: false }, fails: [4] },
  { what: 'https://evil.example is echoed', tweak: { echoOthers: true }, fails: [4] },
  { what: 'the preflight answers 403', tweak: { preflightStatus: 403 }, fails: [4] },
  { what: 'allow-headers lacks authorization', tweak: { allowHeaders: 'Content-Type' }, fails: [4] },
  { what: 'allow-headers lacks content-type', tweak: { allowHeaders: 'Authorization' }, fails: [4] },
  { what: 'allow-headers is *', tweak: { allowHeaders: '*' }, fails: [4] },
  { what: 'allow-headers is missing', tweak: { allowHeaders: null }, fails: [4] },
  { what: 'allow-methods lacks POST', tweak: { allowMethods: 'GET,PUT,DELETE' }, fails: [4] },
  { what: 'allow-methods is missing', tweak: { allowMethods: null }, fails: [4] },
  { what: 'sw.js is the SPA fallback page', tweak: { sw: 'spa-fallback' }, fails: [5] },
  { what: 'sw.js has no push listener', tweak: { sw: 'none' }, fails: [5] },
  { what: 'the Worker is from before accounts', tweak: { accountStatus: 404 }, fails: [6] },
  { what: 'an account opens without a token', tweak: { accountStatus: 200 }, fails: [6] },
]

const ENV_CASES = [
  { text: 'VITE_API_BASE=https://a.example', expect: 'https://a.example' },
  { text: '# note\r\nVITE_API_BASE="https://a.example/"  # the Worker\r\n', expect: 'https://a.example' },
  { text: "export VITE_API_BASE='https://a.example/v1/'\nOTHER=1", expect: 'https://a.example/v1' },
  { text: 'OTHER=https://b.example\nVITE_API_BASE=https://a.example # live', expect: 'https://a.example' },
  { text: 'OTHER=https://b.example', expect: 'error' },
  { text: 'VITE_API_BASE=', expect: 'error' },
  { text: 'VITE_API_BASE=not a url', expect: 'error' },
  { text: null, expect: 'error' },
]

async function selfTest() {
  let bad = 0
  const verdict = (ok, text) => {
    if (!ok) bad += 1
    console.log(`${ok ? 'ok  ' : 'BAD '} ${text}`)
  }

  console.log('Self-test: --api and VITE_API_BASE')
  for (const { text, expect } of ENV_CASES) {
    const result = resolveApi(undefined, text)
    const got = result.error ? 'error' : result.api
    verdict(got === expect, `${JSON.stringify(text)} -> ${result.error ?? result.api}`)
  }
  const flagWins = resolveApi('https://flag.example/', 'VITE_API_BASE=https://env.example')
  verdict(flagWins.api === 'https://flag.example', `--api beats the file -> ${flagWins.api}`)
  const missing = resolveApi(undefined, null)
  verdict(/--api/.test(missing.error) && /frontend\/\.env\.production/.test(missing.error), 'the missing-API error names --api and frontend/.env.production')
  verdict(parseVapidKey('[vars]\nVAPID_PUBLIC_KEY = "BAbc-_1"   # pairs with the secret\n') === 'BAbc-_1', 'VAPID_PUBLIC_KEY is read from wrangler.toml text')

  const fake = await startFake()
  try {
    const ctx = { app: fake.app, api: fake.api, vapidKey: FAKE_KEY }

    // A scenario runs every check and compares which ones failed with `fails`.
    const scenario = async (title, tweak, fails, context = ctx) => {
      fake.set(tweak)
      const results = await runChecks(context)
      const failed = results.filter((r) => !r.ok).map((r) => r.n)
      console.log(`${title}`)
      for (const r of results) if (!r.ok || fails.length === 0) console.log(line(r, '       '))
      verdict(failed.join() === fails.join(), fails.length === 0 ? 'all six checks PASS' : `check ${fails.join(', ')} FAILs, the others PASS (failed: ${failed.join(', ') || 'none'})`)
    }

    console.log('\nSelf-test: the checks against a local fake app and Worker')
    await scenario('Baseline (every answer right)', {}, [])
    for (const flip of FLIPS) await scenario(`Flip: ${flip.what}`, flip.tweak, flip.fails)
    await scenario('Variant: sw.js uses double quotes', { sw: 'double' }, [])
    await scenario('Variant: allow-headers in lower case with spaces, a 200 preflight', { allowHeaders: 'content-type, authorization, x-extra', preflightStatus: 200 }, [])
    await scenario('Unreachable Worker (connection refused): FAILs, no crash', {}, [1, 2, 3, 4, 6], { ...ctx, api: await deadUrl() })
  } finally {
    fake.close()
  }

  console.log(bad === 0 ? '\nSelf-test passed.' : `\nSelf-test FAILED: ${bad} unexpected result(s).`)
  return bad === 0
}

// ---- main ----

async function main() {
  let values
  try {
    ;({ values } = parseArgs({
      options: { app: { type: 'string' }, api: { type: 'string' }, 'self-test': { type: 'boolean' } },
      strict: true,
    }))
  } catch (error) {
    console.error(`${error.message}\nUsage: node scripts/check-live.mjs [--app <app URL>] [--api <Worker URL>] [--self-test]`)
    return false
  }
  if (values['self-test']) return selfTest()

  const app = cleanUrl(values.app ?? DEFAULT_APP)
  if (app === null) {
    console.error(`The app URL "${values.app}" is not an http(s) URL.`)
    return false
  }
  const resolved = resolveApi(values.api, await readOptional(ENV_FILE))
  if (resolved.error) {
    console.error(resolved.error)
    return false
  }
  const { api } = resolved
  const toml = await readOptional(WRANGLER_TOML)
  const vapidKey = toml === null ? undefined : parseVapidKey(toml)

  console.log(`Checking the app ${app} and the Worker ${api}`)
  const results = await runChecks({ app, api, vapidKey })
  for (const result of results) console.log(line(result))
  const failed = results.filter((r) => !r.ok).length
  console.log(failed === 0 ? `Result: all ${results.length} checks passed.` : `Result: ${failed} of ${results.length} checks FAILED.`)
  return failed === 0
}

process.exitCode = (await main()) ? 0 : 1
