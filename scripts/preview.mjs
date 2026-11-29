/**
 * Render a standalone mind-map page for review, screenshots, or sharing.
 *
 * With `--demo` (the default) it embeds the committed synthetic dataset. With
 * `--live` it reads this machine's DSH data once and embeds that snapshot.
 *
 * Usage:
 *   node scripts/preview.mjs --demo --out preview/index.html
 *   node scripts/preview.mjs --live --out preview/live.html [--home <dir>]
 *
 * @module dsh-run-chain-mindmap/preview
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDemoGraph } from '../demo/demo-graph.js'
import { createGraphService } from '../src/graph.js'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))

/**
 * Parse `--flag` and `--key value` arguments.
 *
 * @param {string[]} argv - Arguments after the script name.
 * @returns {Record<string, string | true>} Parsed values.
 */
function parseArgs(argv) {
  const values = {}
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (!argument.startsWith('--')) continue
    const key = argument.slice(2)
    const next = argv[index + 1]
    if (next !== undefined && !next.startsWith('--')) {
      values[key] = next
      index += 1
    } else {
      values[key] = true
    }
  }
  return values
}

/**
 * Embed a graph as a script-safe JSON literal.
 *
 * @param {unknown} value - Graph object.
 * @returns {string} JavaScript source for the literal.
 */
function scriptSafeJson(value) {
  return JSON.stringify(value)
    .replace(/</gu, '\\u003c')
    .replace(/\u2028/gu, '\\u2028')
    .replace(/\u2029/gu, '\\u2029')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const live = args.live === true
  const out = path.resolve(packageRoot, typeof args.out === 'string' ? args.out : 'preview/index.html')

  const graph = live
    ? await createGraphService({
      ...(typeof args.home === 'string' ? { home: args.home } : {}),
      ...(typeof args.maxSessions === 'string' ? { maxSessions: Number(args.maxSessions) } : {}),
    }).getGraph(true)
    : createDemoGraph()

  const [html, css, client] = await Promise.all([
    readFile(path.join(packageRoot, 'web/index.html'), 'utf8'),
    readFile(path.join(packageRoot, 'web/app.css'), 'utf8'),
    readFile(path.join(packageRoot, 'web/app.js'), 'utf8'),
  ])

  const styleMarker = '<link rel="stylesheet" href="./app.css">'
  const scriptMarker = '<script src="./app.js" defer></script>'
  if (!html.includes(styleMarker) || !html.includes(scriptMarker)) {
    throw new Error('web/index.html is missing the expected asset markers')
  }

  const standalone = html
    .replace(styleMarker, `<style>\n${css}\n</style>`)
    .replace(scriptMarker, [
      `<script>window.__MINDMAP_MODE__ = ${JSON.stringify(live ? 'live' : 'demo')};`,
      `window.__MINDMAP_GRAPH__ = ${scriptSafeJson(graph)};</script>`,
      '<script>',
      client,
      '</script>',
    ].join('\n'))

  await mkdir(path.dirname(out), { recursive: true })
  await writeFile(out, standalone, 'utf8')

  const stats = graph.stats
  console.log(`wrote ${out}`)
  console.log(`source: ${live ? 'live DSH data' : 'demo dataset'}`)
  console.log(`stats: ${stats.sessions}/${stats.totalSessions} sessions, ${stats.turns} turns, ${stats.steps} steps, ${stats.toolCalls} tool calls, ${stats.tickets} tickets`)
  if (graph.warnings?.length) console.log(`warnings: ${graph.warnings.join(' | ')}`)
}

await main()
