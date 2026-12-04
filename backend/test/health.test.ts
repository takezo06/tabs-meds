import { env, SELF } from 'cloudflare:test'
import { expect, it } from 'vitest'

it('GET /v1/health returns ok', async () => {
  const res = await SELF.fetch('https://api.test/v1/health')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ ok: true })
})

it('migrations created the devices and snoozes tables', async () => {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
  expect(results.map((r) => r.name)).toEqual(expect.arrayContaining(['devices', 'snoozes']))
})
