/**
 * HTTP surface of the plugin: one named prefix route on the harness web server
 * serves the page, its assets, and the graph JSON. Route handlers own the full
 * response lifecycle, as `ctx.webServer.register` requires.
 *
 * @module dsh-run-chain-mindmap/server
 */

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Route the page and its API live under. */
export const BASE_PATH = '/run-chain-mindmap'

/** Asset root next to `src/`. */
const WEB_ROOT = fileURLToPath(new URL('../web/', import.meta.url))

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

/**
 * @typedef {object} HandlerOptions
 * @property {{ getGraph: (force?: boolean) => Promise<object> }} graphService - Graph source.
 * @property {string} [webRoot] - Directory holding index.html, app.js, and app.css.
 */

/**
 * Read an asset once and keep it in memory; a plugin reload recreates it.
 *
 * @param {string} root - Asset directory.
 * @param {string} name - File name inside the directory.
 * @param {Record<string, string>} [extraHeaders] - Headers added to successful responses.
 * @returns {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => Promise<void>} Handler.
 */
function assetHandler(root, name, extraHeaders = {}) {
  /** @type {{ body: string } | undefined} */
  let cached
  const file = path.join(root, name)
  const type = MIME_TYPES[path.extname(name)] ?? 'application/octet-stream'
  return async (request, response) => {
    try {
      cached ??= { body: await readFile(file, 'utf8') }
    } catch (error) {
      sendText(request, response, 500, '页面资源不可读', error instanceof Error ? error.message : String(error))
      return
    }
    send(request, response, 200, {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    }, cached.body)
  }
}

/**
 * Send a complete response, honouring HEAD.
 *
 * @param {import('node:http').IncomingMessage} request - Request.
 * @param {import('node:http').ServerResponse} response - Response.
 * @param {number} status - HTTP status.
 * @param {Record<string, string>} headers - Response headers.
 * @param {string | Buffer} body - Body to send for non-HEAD requests.
 */
function send(request, response, status, headers, body) {
  response.writeHead(status, headers)
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  response.end(body)
}

/**
 * Send a JSON response.
 *
 * @param {import('node:http').IncomingMessage} request - Request.
 * @param {import('node:http').ServerResponse} response - Response.
 * @param {number} status - HTTP status.
 * @param {unknown} value - Serializable value.
 * @param {Record<string, string>} [extraHeaders] - Additional headers.
 */
function sendJson(request, response, status, value, extraHeaders = {}) {
  send(request, response, status, {
    'Content-Type': MIME_TYPES['.json'],
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  }, JSON.stringify(value, null, 2))
}

/**
 * Send a plain-text response.
 *
 * @param {import('node:http').IncomingMessage} request - Request.
 * @param {import('node:http').ServerResponse} response - Response.
 * @param {number} status - HTTP status.
 * @param {string} title - Short title.
 * @param {string} [detail] - Optional detail line.
 */
function sendText(request, response, status, title, detail) {
  send(request, response, status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }, detail ? `${title}\n\n${detail}\n` : `${title}\n`)
}

/**
 * Create the request handler for the prefix route.
 *
 * @param {HandlerOptions} options - Handler dependencies.
 * @returns {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => Promise<void>} Handler.
 */
export function createRequestHandler(options) {
  const webRoot = options.webRoot ?? WEB_ROOT
  const pageHeaders = {
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'",
    'Referrer-Policy': 'no-referrer',
  }
  const pages = assetHandler(webRoot, 'index.html', pageHeaders)
  const assets = new Map([
    ['/app.js', assetHandler(webRoot, 'app.js')],
    ['/app.css', assetHandler(webRoot, 'app.css')],
  ])

  return async function handleRequest(request, response) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD')
      sendText(request, response, 405, '只支持 GET 和 HEAD')
      return
    }

    let url
    try {
      url = new URL(request.url ?? '/', 'http://localhost')
    } catch {
      sendText(request, response, 400, '请求路径无效')
      return
    }

    let pathname
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      sendText(request, response, 400, '请求路径无效')
      return
    }

    if (pathname !== BASE_PATH && !pathname.startsWith(`${BASE_PATH}/`)) {
      sendText(request, response, 404, '没有这个页面')
      return
    }
    if (pathname === BASE_PATH) {
      // A trailing slash lets the page use relative asset and API URLs.
      send(request, response, 302, { Location: `${BASE_PATH}/${url.search}` }, '')
      return
    }
    const relative = pathname.slice(BASE_PATH.length) || '/'

    if (relative === '/') {
      await pages(request, response)
      return
    }
    if (relative === '/api/graph') {
      const force = url.searchParams.has('refresh')
      try {
        const graph = await options.graphService.getGraph(force)
        const etag = `"${graph.stamp ?? graph.generatedAt ?? ''}"`
        if (!force && request.headers['if-none-match'] === etag) {
          send(request, response, 304, { ETag: etag, 'Cache-Control': 'no-store' }, '')
          return
        }
        sendJson(request, response, 200, graph, { ETag: etag })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[run-chain-mindmap] graph build failed: ${message}`)
        sendJson(request, response, 500, { error: message })
      }
      return
    }
    const asset = assets.get(relative)
    if (asset) {
      await asset(request, response)
      return
    }
    sendText(request, response, 404, '没有这个资源')
  }
}

/**
 * Register the plugin's named route.
 *
 * @param {{ register: (route: { kind: 'prefix', path: string, handler: Function }) => () => void }} webServer - Harness web server service.
 * @param {HandlerOptions} options - Handler dependencies.
 * @returns {() => void} Disposer that removes the route.
 */
export function registerRoutes(webServer, options) {
  const handler = createRequestHandler(options)
  return webServer.register({ kind: 'prefix', path: BASE_PATH, handler })
}
