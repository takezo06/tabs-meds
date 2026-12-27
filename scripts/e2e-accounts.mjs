// The accounts journey, end to end: the real Worker (wrangler dev) on a throwaway local D1 database,
// the real app, two people. Then the database files are read as plain bytes: a med's name, a
// password or a recovery code anywhere in them fails the run.
//
//   node scripts/e2e-accounts.mjs            PW_CHROMIUM=/path/to/chrome to use another browser
//
// Nothing here touches the live Worker or its database: every wrangler call is --local, in a
// temporary folder that is removed at the end, with VAPID keys made for this run.

import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const backend = join(root, 'backend')
const frontend = join(root, 'frontend')
const PORT = 8799
const API = `http://localhost:${PORT}`
/** What the journey types (e2e-live/accounts.spec.ts) and the server must never hold. */
const SECRETS = ['Metformin', 'Vitamin D', 'correct horse battery', 'a brand new password']

const state = mkdtempSync(join(tmpdir(), 'tabs-accounts-'))
let worker
let failed = true

/** Every file under a folder. */
const filesIn = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))

function run(command, args, cwd, env = {}) {
  const { status } = spawnSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, CI: '1', ...env } })
  if (status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(' ')} ended with ${status}`)
}

async function workerUp() {
  for (let tries = 0; tries < 60; tries++) {
    if (worker.exitCode !== null) throw new Error('the Worker stopped before it was ready')
    try {
      if ((await fetch(`${API}/v1/health`)).ok) return
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('the Worker did not start within 30 s')
}

try {
  const keys = Object.fromEntries(
    spawnSync(process.execPath, ['scripts/generate-vapid.ts'], { cwd: backend, encoding: 'utf8' })
      .stdout.trim()
      .split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  )
  run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'tabs-meds', '--local', '--persist-to', state], backend)
  const vars = { APP_ORIGIN: 'http://localhost:4174', ...keys }
  worker = spawn(
    'npx',
    [
      'wrangler', 'dev', '--local', '--port', String(PORT), '--persist-to', state, '--test-scheduled',
      ...Object.entries(vars).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
    ],
    { cwd: backend, stdio: ['ignore', 'ignore', 'inherit'], detached: true, env: { ...process.env, CI: '1' } },
  )
  await workerUp()
  run('npx', ['playwright', 'test', '-c', 'playwright.live.config.ts', ...process.argv.slice(2)], frontend)

  // The write-ahead log too: SQLite may not have moved the last rows into the database file yet.
  const files = filesIn(state).filter((file) => /\.sqlite(?:-wal)?$/.test(file))
  const bytes = files.map((file) => readFileSync(file))
  if (!bytes.some((content) => content.includes('ana.reyes'))) throw new Error('the database check read the wrong files: no username in them')
  const leaked = SECRETS.filter((secret) => bytes.some((content) => content.includes(secret)))
  if (leaked.length > 0) throw new Error(`readable in the server's database: ${leaked.join(', ')}`)
  console.log(`The server's database (${files.length} files) holds none of: ${SECRETS.join(', ')}.`)
  failed = false
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
} finally {
  // The whole group this script started: npx, wrangler and workerd.
  if (worker?.pid && worker.exitCode === null) process.kill(-worker.pid, 'SIGTERM')
  await new Promise((resolve) => setTimeout(resolve, 500))
  rmSync(state, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
