/**
 * Shared fixtures for the plugin tests.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { zstdCompressSync } from 'node:zlib'

/**
 * Compress one JSONL batch into one Zstandard frame.
 *
 * @param {string} text - JSON Lines text.
 * @returns {Buffer} Frame bytes.
 */
export function frame(text) {
  return zstdCompressSync(Buffer.from(text, 'utf8'))
}

/**
 * Create a temporary DSH home directory.
 *
 * @returns {Promise<string>} Absolute path.
 */
export function makeHome() {
  return mkdtemp(path.join(tmpdir(), 'rcm-'))
}

/**
 * Write a session artifact made of `frameSize`-event Zstandard frames.
 *
 * @param {string} home - DSH home.
 * @param {{ workspace?: string, id: string, events: object[], frameSize?: number }} options - Artifact description.
 * @returns {Promise<string>} Artifact path.
 */
export async function writeSessionArtifact(home, options) {
  const workspace = options.workspace ?? '--test-workspace--'
  const directory = path.join(home, 'sessions', workspace, options.id)
  await mkdir(directory, { recursive: true })
  const file = path.join(directory, 'session.v4.jsonl.zstd')
  const batchSize = options.frameSize ?? Math.max(1, options.events.length)
  const chunks = []
  for (let index = 0; index < options.events.length; index += batchSize) {
    const batch = options.events.slice(index, index + batchSize)
    chunks.push(frame(`${batch.map(event => JSON.stringify(event)).join('\n')}\n`))
  }
  await writeFile(file, Buffer.concat(chunks))
  return file
}

/**
 * Build one session event.
 *
 * @param {string} type - Event type.
 * @param {object} data - Event data.
 * @param {number} [time] - Event time.
 * @returns {object} Session event.
 */
export function sessionEvent(type, data, time = 1764550000000) {
  return { type, seq: 0, time, data }
}

/**
 * Header event for a session artifact.
 *
 * @param {string} id - Session id.
 * @param {{ cwd?: string, createdAt?: number, delegationDepth?: number }} [extra] - Header overrides.
 * @returns {object} Header event.
 */
export function sessionHeader(id, extra = {}) {
  return {
    type: 'session',
    version: 4,
    id,
    createdAt: extra.createdAt ?? 1764550000000,
    cwd: extra.cwd ?? 'D:\\test',
    isSeeded: false,
    delegationDepth: extra.delegationDepth ?? 0,
    agentPreset: 'standard',
  }
}
