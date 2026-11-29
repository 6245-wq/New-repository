import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadSessionLog, parseJsonLines, scanZstdFrames } from '../src/session-log.js'
import { frame } from './helpers.mjs'

async function tempFile(name) {
  const directory = await mkdtemp(path.join(tmpdir(), 'rcm-log-'))
  return path.join(directory, name)
}

test('scans and decodes concatenated Zstandard frames', async () => {
  const file = await tempFile('session.v4.jsonl.zstd')
  const first = frame('{"type":"session","id":"s1"}\n')
  const second = frame('{"type":"turn/start","data":{"turn":1}}\n')
  await writeFile(file, Buffer.concat([first, second]))

  const log = await loadSessionLog(file)
  assert.equal(log.frameCount, 2)
  assert.deepEqual(log.events.map(event => event.type), ['session', 'turn/start'])

  const scan = scanZstdFrames(Buffer.concat([first, second]))
  assert.equal(scan.frames.length, 2)
  assert.equal(scan.corrupt, undefined)
})

test('reuses decoded frames when the artifact only grew', async () => {
  const file = await tempFile('session.v4.jsonl.zstd')
  await writeFile(file, Buffer.concat([frame('{"type":"session","id":"s1"}\n')]))
  const first = await loadSessionLog(file)
  assert.equal(first.events.length, 1)

  await writeFile(file, Buffer.concat([
    frame('{"type":"session","id":"s1"}\n'),
    frame('{"type":"turn/start","data":{"turn":1}}\n'),
  ]))
  const second = await loadSessionLog(file, first)
  assert.equal(second.events.length, 2)
  assert.equal(second.frameCount, 2)
})

test('tolerates a torn final frame and keeps complete events', async () => {
  const file = await tempFile('session.v4.jsonl.zstd')
  const complete = frame('{"type":"session","id":"s1"}\n{"type":"turn/start","data":{"turn":1}}\n')
  const torn = frame('{"type":"turn/start","data":{"turn":2}}\n').subarray(0, 7)
  await writeFile(file, Buffer.concat([complete, torn]))

  const log = await loadSessionLog(file)
  assert.deepEqual(log.events.map(event => event.type), ['session', 'turn/start'])
  const scan = scanZstdFrames(Buffer.concat([complete, torn]))
  assert.equal(scan.frames.length, 1)
  assert.equal(typeof scan.tornStart, 'number')
})

test('reports corrupt bytes after complete frames instead of throwing', () => {
  const complete = frame('{"type":"session","id":"s1"}\n')
  const scan = scanZstdFrames(Buffer.concat([complete, Buffer.from('not a frame')]))
  assert.equal(scan.frames.length, 1)
  assert.equal(scan.corrupt, true)
})

test('keeps an unterminated trailing line aside', () => {
  const parsed = parseJsonLines('{"a":1}\n{"b":2}')
  assert.equal(parsed.events.length, 1)
  assert.equal(parsed.tail, '{"b":2}')
  assert.equal(parsed.unreadable, 0)
})

test('counts malformed JSON lines without dropping the good ones', () => {
  const parsed = parseJsonLines('{"a":1}\n{broken}\n{"b":2}\n')
  assert.equal(parsed.events.length, 2)
  assert.equal(parsed.unreadable, 1)
})
