/**
 * dsh-run-chain-mindmap — a DeepSeek Harness plugin that renders this agent's
 * run chains (session → turn → step → tool call) and the dsh-superagent
 * workflow (ticket → change → PR → merge) as one interactive web mind map.
 *
 * The page is served by the harness web server under `/run-chain-mindmap`, so
 * it shares the GUI's origin, port and loopback trust. All data is read
 * locally: session log artifacts and the superagent SQLite state.
 *
 * @module dsh-run-chain-mindmap
 */

import { normalizeOptions } from './config.js'
import { createGraphService } from './graph.js'
import { registerRoutes } from './server.js'

/** Cordis plugin name. */
export const name = 'run-chain-mindmap'

/** The plugin needs the web server that serves the GUI. */
export const inject = ['webServer']

/**
 * Register the route and build the graph on demand.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx - Harness plugin context.
 * @param {Record<string, unknown>} [config] - Patch-row configuration.
 * @returns {void}
 */
export function apply(ctx, config = {}) {
  // Validate eagerly so a bad value surfaces at load instead of on first request.
  normalizeOptions(config)
  const graphService = createGraphService(config)
  ctx.effect(() => registerRoutes(ctx.webServer, { graphService }), 'run-chain-mindmap')
}
