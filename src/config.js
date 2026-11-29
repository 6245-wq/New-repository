/**
 * Plugin options, their defaults, and the clamping rules shared by the HTTP
 * handlers, the graph builder, and the preview generator.
 *
 * @module dsh-run-chain-mindmap/config
 */

import { resolveDshHome } from './home.js'

/** Largest value any list-size or delay option accepts. */
const MAX_LIST_LIMIT = 500
/** Largest accepted cache or polling interval, in milliseconds. */
const MAX_INTERVAL_MS = 5 * 60 * 1000

/**
 * @typedef {object} PluginOptions
 * @property {string} home - Resolved DSH data root.
 * @property {number} maxSessions - Newest sessions kept in the run branch.
 * @property {number} maxTurns - Newest turns kept per session.
 * @property {number} maxSteps - Newest steps kept per turn.
 * @property {number} maxTools - Newest tool calls kept per step.
 * @property {number} cacheMs - How long a built graph is reused.
 * @property {number} refreshMs - Browser polling interval reported to the page.
 */

/** Defaults for every option. */
export const DEFAULT_OPTIONS = Object.freeze({
  home: '',
  maxSessions: 12,
  maxTurns: 12,
  maxSteps: 24,
  maxTools: 30,
  cacheMs: 4000,
  refreshMs: 10000,
})

/**
 * Clamp an integer option.
 *
 * @param {unknown} value - Raw configuration value.
 * @param {number} fallback - Value used when `value` is not a finite number.
 * @param {number} min - Inclusive lower bound.
 * @param {number} max - Inclusive upper bound.
 * @returns {number} The clamped integer.
 */
function clampInt(value, fallback, min, max) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof number !== 'number' || !Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

/**
 * Normalize plugin configuration into fully resolved options.
 *
 * Unknown keys are ignored, so a patch row may carry options from a newer
 * version without failing to load.
 *
 * @param {Record<string, unknown>} [config] - The patch row's `config` value.
 * @param {NodeJS.ProcessEnv} [env] - Environment used for `$DSH_HOME`.
 * @returns {PluginOptions} Resolved options.
 */
export function normalizeOptions(config = {}, env = process.env) {
  const source = config && typeof config === 'object' ? config : {}
  return {
    home: resolveDshHome(typeof source.home === 'string' ? source.home : '', env),
    maxSessions: clampInt(source.maxSessions, DEFAULT_OPTIONS.maxSessions, 1, MAX_LIST_LIMIT),
    maxTurns: clampInt(source.maxTurns, DEFAULT_OPTIONS.maxTurns, 1, MAX_LIST_LIMIT),
    maxSteps: clampInt(source.maxSteps, DEFAULT_OPTIONS.maxSteps, 1, MAX_LIST_LIMIT),
    maxTools: clampInt(source.maxTools, DEFAULT_OPTIONS.maxTools, 1, MAX_LIST_LIMIT),
    cacheMs: clampInt(source.cacheMs, DEFAULT_OPTIONS.cacheMs, 0, MAX_INTERVAL_MS),
    refreshMs: clampInt(source.refreshMs, DEFAULT_OPTIONS.refreshMs, 2000, MAX_INTERVAL_MS),
  }
}
