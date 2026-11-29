/**
 * Read the harness session log artifact: concatenated, independently
 * decompressible Zstandard frames whose plaintext is JSON Lines.
 *
 * The persistence backend appends one frame per durable batch, so a growing
 * session is a growing concatenation of frames. `zlib.zstdDecompress` decodes
 * exactly one complete frame, which is why this module scans frame boundaries
 * first and then decodes each frame separately. An incomplete final frame is
 * an interrupted write, not data: it is left for the next read.
 *
 * @module dsh-run-chain-mindmap/session-log
 */

import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { zstdDecompress } from 'node:zlib'

const zstdDecompressAsync = promisify(zstdDecompress)

/** Little-endian magic number that starts every Zstandard frame. */
const ZSTD_MAGIC = 0xfd2fb528
/** Bytes hashed to compare a previously loaded prefix. */
const HASH_PREFIX_BYTES = 64 * 1024
const textDecoder = new TextDecoder('utf-8')

/**
 * @typedef {object} ZstdFrameRange
 * @property {number} start - Inclusive frame start.
 * @property {number} end - Exclusive frame end.
 */

/**
 * @typedef {object} FrameScan
 * @property {ZstdFrameRange[]} frames - Structurally complete frames, in order.
 * @property {number} [tornStart] - Start of an incomplete final frame.
 * @property {boolean} [corrupt] - The byte after the complete frames is not a valid frame.
 */

/**
 * Locate complete Zstandard frames without decompressing their blocks.
 *
 * A structurally invalid stream stops the scan at that point instead of
 * throwing, so one corrupt artifact cannot take down a whole page. Callers
 * that need strictness can inspect `corrupt`.
 *
 * @param {Buffer} buffer - Complete bytes currently present in the artifact.
 * @param {number} [maxFrames] - Optional complete-frame limit.
 * @returns {FrameScan} Complete frames plus an optional torn or corrupt tail.
 */
export function scanZstdFrames(buffer, maxFrames = Number.POSITIVE_INFINITY) {
  const frames = []
  let offset = 0

  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) return { frames, tornStart: start }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return { frames, tornStart: start, corrupt: true }
    offset += 4

    if (offset === buffer.length) return { frames, tornStart: start }
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 0x18) !== 0) return { frames, tornStart: start, corrupt: true }

    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0
      ? (singleSegment ? 1 : 0)
      : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start }
    offset += remainingHeaderBytes

    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      if (blockType === 0x03) return { frames, tornStart: start, corrupt: true }
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start }
      offset += payloadBytes
      if (lastBlock) break
    }

    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start }
      offset += 4
    }

    frames.push({ start, end: offset })
    if (frames.length >= maxFrames) return { frames }
  }

  return { frames }
}

/**
 * Decode one structurally complete frame.
 *
 * @param {Buffer} buffer - The artifact bytes.
 * @param {ZstdFrameRange} frame - The frame range inside `buffer`.
 * @returns {Promise<Buffer>} The frame plaintext.
 */
async function decodeFrame(buffer, frame) {
  return zstdDecompressAsync(buffer.subarray(frame.start, frame.end))
}

/**
 * Parse JSON Lines text into events, keeping a trailing line fragment aside.
 *
 * @param {string} text - JSONL text.
 * @returns {{ events: object[], tail: string, unreadable: number }} Parsed records.
 */
export function parseJsonLines(text) {
  const events = []
  let unreadable = 0
  const lines = text.split('\n')
  let tail = ''
  if (text.length > 0 && !text.endsWith('\n')) {
    tail = lines.pop() ?? ''
  }
  for (const line of lines) {
    if (!line.trim()) continue
    try {
      const value = JSON.parse(line)
      if (value && typeof value === 'object') events.push(value)
      else unreadable += 1
    } catch {
      unreadable += 1
    }
  }
  return { events, tail, unreadable }
}

/**
 * Hash the leading bytes used to recognise an unchanged prefix.
 *
 * @param {Buffer} buffer - Artifact bytes.
 * @param {number} [end] - Exclusive end offset.
 * @returns {string} Hex digest.
 */
function hashPrefix(buffer, end = Math.min(buffer.length, HASH_PREFIX_BYTES)) {
  return createHash('sha1').update(buffer.subarray(0, end)).digest('hex')
}

/**
 * @typedef {object} SessionLog
 * @property {number} size - File size in bytes.
 * @property {number} mtimeMs - Modification time.
 * @property {number} frameCount - Complete frames decoded so far.
 * @property {string} prefixHash - Digest of the leading bytes.
 * @property {string} fullHash - Digest of all bytes decoded so far.
 * @property {object[]} events - Session events in log order.
 * @property {string} tail - Trailing partial line, carried to the next read.
 * @property {number} unreadable - Lines that were not valid JSON.
 */

/**
 * Read a session artifact, reusing already-decoded frames when a cached read
 * proves the file only grew. The comparison hashes the exact cached prefix, so
 * a rewrite can never be mistaken for an append.
 *
 * @param {string} file - Path to `session.v4.jsonl.zstd`.
 * @param {SessionLog} [previous] - A cached read of the same file.
 * @returns {Promise<SessionLog>} Current decoded log state.
 */
export async function loadSessionLog(file, previous) {
  const info = await stat(file)
  if (previous && previous.size === info.size && previous.mtimeMs === info.mtimeMs) {
    return previous
  }

  const buffer = await readFile(file)
  const scan = scanZstdFrames(buffer)
  const fullHash = createHash('sha1').update(buffer).digest('hex')

  const appendOnly = Boolean(
    previous
      && buffer.length >= previous.size
      && scan.frames.length >= previous.frameCount
      && hashPrefix(buffer, previous.size) === previous.fullHash,
  )

  const chunks = []
  const fromFrame = appendOnly ? previous.frameCount : 0
  for (let index = fromFrame; index < scan.frames.length; index += 1) {
    try {
      chunks.push(await decodeFrame(buffer, scan.frames[index]))
    } catch {
      // A frame that fails decompression ends this read; the next request retries.
      break
    }
  }

  const text = chunks.map(chunk => textDecoder.decode(chunk)).join('')
  const parsed = parseJsonLines((appendOnly ? previous.tail : '') + text)
  const events = appendOnly ? previous.events.concat(parsed.events) : parsed.events
  const unreadable = (appendOnly ? previous.unreadable : 0) + parsed.unreadable

  return {
    size: buffer.length,
    mtimeMs: info.mtimeMs,
    frameCount: fromFrame + chunks.length,
    prefixHash: hashPrefix(buffer),
    fullHash,
    events,
    tail: parsed.tail,
    unreadable,
  }
}

/**
 * Read a session artifact from scratch, for one-off inspection.
 *
 * @param {string} file - Path to `session.v4.jsonl.zstd`.
 * @returns {Promise<SessionLog>} Decoded log state.
 */
export function readSessionLog(file) {
  return loadSessionLog(file, undefined)
}
