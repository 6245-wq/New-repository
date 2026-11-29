/**
 * Resolve the DeepSeek Harness data root without importing harness packages.
 *
 * Precedence matches `@deepseek-ai/dsh-home-paths`: an explicit configured
 * path wins over `$DSH_HOME`, which wins over `<os home>/.dsh`. A blank value
 * is treated as unset so it never resolves to the current directory.
 *
 * @module dsh-run-chain-mindmap/home
 */

import os from 'node:os'
import path from 'node:path'

/**
 * Expand a leading `~`, `~/`, or `~\` against the operating system home.
 * Other paths are returned unchanged.
 *
 * @param {string} value - User-supplied path.
 * @returns {string} The expanded path text.
 */
export function expandHomePath(value) {
  const text = String(value)
  if (text === '~') return os.homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) {
    return path.join(os.homedir(), text.slice(2))
  }
  return text
}

/**
 * Resolve the DSH home directory.
 *
 * @param {string} [explicit] - Path from plugin configuration; may be empty.
 * @param {NodeJS.ProcessEnv} [env] - Environment to read; defaults to `process.env`.
 * @returns {string} Absolute home path (not created).
 */
export function resolveDshHome(explicit, env = process.env) {
  const configured = typeof explicit === 'string' ? explicit.trim() : ''
  if (configured) return path.resolve(expandHomePath(configured))
  const fromEnv = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  if (fromEnv) return path.resolve(expandHomePath(fromEnv))
  return path.join(os.homedir(), '.dsh')
}
