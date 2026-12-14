import assert from 'node:assert/strict'
import {cp, mkdir, mkdtemp, rm} from 'node:fs/promises'
import http from 'node:http'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {createApp} from '../server/app.ts'
import type {RenderQueue} from '../server/render/render-queue.ts'
import {defaultTheme} from '../shared/contracts.ts'

const project = fileURLToPath(new URL('../', import.meta.url))

function createStubQueue(): RenderQueue {
  return {
    list: () => [],
    get: () => undefined,
    batch: () => [],
    enqueue: async () => [],
    cancel: async () => { throw new Error('unexpected') },
    retry: async () => { throw new Error('unexpected') },
    init: async () => undefined,
  } as unknown as RenderQueue
}

function requestJson(
  port: number,
  reqPath: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  return new Promise<{ status: number; json: unknown }>((resolve, reject) => {
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body)
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: options.method ?? 'GET',
        headers: {
          Host: '127.0.0.1:3001',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) } : {}),
          ...options.headers,
        },
      },
      (res) => {
        let raw = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => { raw += chunk })
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : undefined })
          } catch (error) {
            reject(error)
          }
        })
      },
    )
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

test('createApp mounts layered routes, enforces local guard, and formats validation/404 errors', async () => {
  const app = await createApp({queue: createStubQueue(), production: false})
  const server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as {port: number}).port

  try {
    const health = await requestJson(port, '/api/health')
    assert.equal(health.status, 200)
    assert.deepEqual(health.json, {status: 'ok', app: 'Kanji AI Studio'})

    const jobsRes = await requestJson(port, '/api/render/jobs')
    assert.equal(jobsRes.status, 200)
    assert.deepEqual(jobsRes.json, [])

    const missingJob = await requestJson(port, '/api/render/jobs/no-such-job')
    assert.equal(missingJob.status, 404)
    assert.equal((missingJob.json as {error: {code: string}}).error.code, 'JOB_NOT_FOUND')

    const unknownEndpoint = await requestJson(port, '/api/unknown-route')
    assert.equal(unknownEndpoint.status, 404)
    assert.equal((unknownEndpoint.json as {error: {code: string}}).error.code, 'API_NOT_FOUND')

    const badPrompt = await requestJson(port, '/api/prompt/analyze', {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:3001' },
      body: { prompt: '' },
    })
    assert.equal(badPrompt.status, 400)
    assert.equal((badPrompt.json as {error: {code: string}}).error.code, 'INVALID_INPUT')

    const badKey = await requestJson(port, '/api/settings', {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:3001' },
      body: { apiKey: 'bad key!' },
    })
    assert.equal(badKey.status, 400)
    assert.equal((badKey.json as {error: {code: string}}).error.code, 'INVALID_KEY_FORMAT')

    const crossSite = await requestJson(port, '/api/prompt/analyze', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: { prompt: 'test' },
    })
    assert.equal(crossSite.status, 403)
    assert.equal((crossSite.json as {error: {code: string}}).error.code, 'LOCAL_ONLY')
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
  }
})

test('templates and assets services persist safely in isolated data directory', async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'kanji-svc-test-'))
  try {
    await Promise.all([
      cp(path.join(project, 'server', 'core.ts'), path.join(fixture, 'server', 'core.ts')),
      mkdir(path.join(fixture, 'server', 'services'), {recursive: true}).then(() =>
        Promise.all([
          cp(path.join(project, 'server', 'services', 'templates.ts'), path.join(fixture, 'server', 'services', 'templates.ts')),
          cp(path.join(project, 'server', 'services', 'assets.ts'), path.join(fixture, 'server', 'services', 'assets.ts')),
        ]),
      ),
      mkdir(path.join(fixture, 'shared'), {recursive: true}).then(() =>
        cp(path.join(project, 'shared', 'contracts.ts'), path.join(fixture, 'shared', 'contracts.ts')),
      ),
    ])

    const templatesSvc = await import(pathToFileURL(path.join(fixture, 'server/services/templates.ts')).href) as typeof import('../server/services/templates.ts')
    const assetsSvc = await import(pathToFileURL(path.join(fixture, 'server/services/assets.ts')).href) as typeof import('../server/services/assets.ts')

    assert.deepEqual(await templatesSvc.listTemplates(), [])
    const saved = await templatesSvc.saveTemplate({id: 't1', name: 'Test', theme: defaultTheme, strokeAnimation: false})
    assert.equal(saved.length, 1)
    assert.equal(saved[0].name, 'Test')

    const afterDelete = await templatesSvc.deleteTemplate('t1')
    assert.deepEqual(afterDelete, [])

    const asset = await assetsSvc.saveUploadedAsset('logo.png', Buffer.from([137, 80, 78, 71]).toString('base64'))
    assert.match(asset.url, /^\/api\/assets\/[a-f0-9]{64}\.png$/)
    const assetFile = assetsSvc.resolveAssetPath(asset.url.replace('/api/assets/', ''))
    assert.ok(assetFile.startsWith(path.join(fixture, 'data', 'assets')))
  } finally {
    await rm(fixture, {recursive: true, force: true})
  }
})
