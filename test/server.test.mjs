import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { BASE_PATH, createRequestHandler, registerRoutes } from '../src/server.js'

const webRoot = fileURLToPath(new URL('../web/', import.meta.url))

function sampleGraph() {
  return {
    version: 1,
    stamp: 'stamp-1',
    generatedAt: '2026-11-30T03:00:00.000Z',
    stats: { sessions: 1, totalSessions: 1, turns: 2, steps: 3, toolCalls: 4, tickets: 0 },
    warnings: [],
    root: { id: 'root', label: '运行链条 × 工作流', kind: 'root', children: [] },
  }
}

async function startServer() {
  const calls = []
  const graphService = {
    getGraph: async force => {
      calls.push(force)
      return sampleGraph()
    },
  }
  const handler = createRequestHandler({ graphService, webRoot })
  const server = createServer((request, response) => {
    handler(request, response).catch(error => {
      response.statusCode = 500
      response.end(String(error))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return { server, calls, origin: `http://127.0.0.1:${address.port}` }
}

test('serves the page, assets, and graph API', async t => {
  const { server, calls, origin } = await startServer()
  t.after(() => new Promise(resolve => server.close(resolve)))

  const redirect = await fetch(`${origin}${BASE_PATH}?select=root`, { redirect: 'manual' })
  assert.equal(redirect.status, 302)
  assert.equal(redirect.headers.get('location'), `${BASE_PATH}/?select=root`)

  const page = await fetch(`${origin}${BASE_PATH}/`)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /text\/html/u)
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/u)
  const html = await page.text()
  assert.match(html, /运行链条 · 思维导图/u)
  assert.match(html, /app\.js/u)

  const css = await fetch(`${origin}${BASE_PATH}/app.css`)
  assert.equal(css.status, 200)
  assert.match(css.headers.get('content-type'), /text\/css/u)

  const script = await fetch(`${origin}${BASE_PATH}/app.js`)
  assert.equal(script.status, 200)
  assert.match(script.headers.get('content-type'), /text\/javascript/u)
  assert.match(await script.text(), /__MINDMAP_GRAPH__/u)

  const api = await fetch(`${origin}${BASE_PATH}/api/graph`)
  assert.equal(api.status, 200)
  assert.equal(api.headers.get('cache-control'), 'no-store')
  assert.equal(api.headers.get('etag'), '"stamp-1"')
  const graph = await api.json()
  assert.equal(graph.root.label, '运行链条 × 工作流')
  assert.deepEqual(calls, [false])

  const unchanged = await fetch(`${origin}${BASE_PATH}/api/graph`, {
    headers: { 'if-none-match': '"stamp-1"' },
  })
  assert.equal(unchanged.status, 304)
  assert.equal(await unchanged.text(), '')

  await fetch(`${origin}${BASE_PATH}/api/graph?refresh=1`)
  assert.deepEqual(calls, [false, false, true])
})

test('answers HEAD, 404, and 405 correctly', async t => {
  const { server, origin } = await startServer()
  t.after(() => new Promise(resolve => server.close(resolve)))

  const head = await fetch(`${origin}${BASE_PATH}/`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')

  const missing = await fetch(`${origin}${BASE_PATH}/nope`)
  assert.equal(missing.status, 404)

  const post = await fetch(`${origin}${BASE_PATH}/`, { method: 'POST' })
  assert.equal(post.status, 405)
})

test('registers one prefix route and returns its disposer', () => {
  const routes = []
  let disposed = false
  const webServer = {
    register(route) {
      routes.push(route)
      return () => { disposed = true }
    },
  }
  const graphService = { getGraph: async () => sampleGraph() }
  const dispose = registerRoutes(webServer, { graphService })
  assert.equal(routes.length, 1)
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, BASE_PATH)
  assert.equal(typeof routes[0].handler, 'function')
  dispose()
  assert.equal(disposed, true)
})
