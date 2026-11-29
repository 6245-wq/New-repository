import assert from 'node:assert/strict'
import { appendFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { createGraphService } from '../src/graph.js'
import { frame, makeHome, sessionEvent, sessionHeader, writeSessionArtifact } from './helpers.mjs'

function promptEvents(turn, text) {
  return [
    sessionEvent('turn/start', { turn }, 1764550000000 + turn * 10000),
    sessionEvent('user/message', { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }, 1764550000000 + turn * 10000),
    sessionEvent('step/start', { turn, step: 1 }, 1764550000000 + turn * 10000),
    sessionEvent('assistant/message', { turn, step: 1, stream: [], message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }, 1764550000000 + turn * 10000),
    sessionEvent('turn/end', { turn, reason: { kind: 'completed' } }, 1764550000000 + turn * 10000),
  ]
}

async function makeHomeWithSessions() {
  const home = await makeHome()
  await writeSessionArtifact(home, {
    id: 'session-old', frameSize: 2,
    events: [sessionHeader('session-old', { createdAt: 1764540000000, cwd: 'D:\\old' }), ...promptEvents(1, '旧会话')],
  })
  await writeSessionArtifact(home, {
    id: 'session-new', frameSize: 2,
    events: [sessionHeader('session-new', { createdAt: 1764550000000, cwd: 'D:\\new' }), ...promptEvents(1, '新会话'), ...promptEvents(2, '继续')],
  })
  return home
}

test('assembles both branches with session statistics', async () => {
  const home = await makeHomeWithSessions()
  const service = createGraphService({ home, maxSessions: 10, maxTurns: 5, maxSteps: 5, maxTools: 5 })
  const graph = await service.getGraph(true)

  assert.equal(graph.version, 1)
  assert.equal(graph.stats.sessions, 2)
  assert.equal(graph.stats.totalSessions, 2)
  assert.equal(graph.stats.turns, 3)
  assert.equal(graph.stats.steps, 3)
  assert.equal(graph.root.id, 'root')
  assert.deepEqual(graph.root.children.map(child => child.id), ['run-chains', 'workflow'])

  const runBranch = graph.root.children[0]
  const sessionNodes = runBranch.children.filter(child => child.kind === 'session')
  assert.equal(sessionNodes.length, 2)
  assert.equal(sessionNodes[0].id, 'session:session-new')
  assert.equal(sessionNodes[1].id, 'session:session-old')

  const workflow = graph.root.children[1]
  assert.equal(workflow.children[0].kind, 'note')
  assert.equal(graph.stats.tickets, 0)
  assert.equal(typeof graph.stamp, 'string')
  assert.equal(graph.stamp.length, 40)
})

test('serves the same cached graph until it expires', async () => {
  const home = await makeHomeWithSessions()
  let clock = 1000
  const service = createGraphService({ home, cacheMs: 5000 }, { now: () => clock })
  const first = await service.getGraph()
  clock += 1000
  const second = await service.getGraph()
  assert.equal(first, second)
  clock += 5000
  const third = await service.getGraph()
  assert.notEqual(first, third)
  assert.equal(third.stats.sessions, 2)
  assert.equal(third.stamp, first.stamp)
})

test('picks up appended frames without reparsing the whole log', async () => {
  const home = await makeHomeWithSessions()
  const service = createGraphService({ home, maxSessions: 10 })
  const first = await service.getGraph(true)
  assert.equal(first.stats.turns, 3)

  const file = path.join(home, 'sessions', '--test-workspace--', 'session-new', 'session.v4.jsonl.zstd')
  const appended = promptEvents(3, '第三条').map(event => JSON.stringify(event)).join('\n')
  await appendFile(file, frame(`${appended}\n`))

  const second = await service.getGraph(true)
  assert.equal(second.stats.turns, 4)
  assert.equal(second.generatedAt === first.generatedAt, false)
})

test('notes sessions omitted by the session limit', async () => {
  const home = await makeHomeWithSessions()
  const service = createGraphService({ home, maxSessions: 1 })
  const graph = await service.getGraph(true)
  assert.equal(graph.stats.sessions, 1)
  assert.equal(graph.stats.totalSessions, 2)
  const note = graph.root.children[0].children.find(child => child.kind === 'note')
  assert.match(note.label, /更早的 1 个会话/u)
})

test('reports an empty run branch when no sessions exist', async () => {
  const home = await makeHome()
  const service = createGraphService({ home })
  const graph = await service.getGraph(true)
  assert.equal(graph.stats.sessions, 0)
  const runBranch = graph.root.children[0]
  assert.equal(runBranch.children[0].kind, 'note')
  assert.match(runBranch.children[0].label, /还没有会话记录/u)
})

test('keeps a session readable when its artifact has a corrupt tail', async () => {
  const home = await makeHome()
  await writeSessionArtifact(home, { id: 'session-broken', events: [sessionHeader('session-broken')] })
  const file = path.join(home, 'sessions', '--test-workspace--', 'session-broken', 'session.v4.jsonl.zstd')
  await appendFile(file, Buffer.from('garbage'))
  const service = createGraphService({ home })
  const graph = await service.getGraph(true)
  const session = graph.root.children[0].children.find(child => child.kind === 'session')
  assert.ok(session)
  assert.match(session.detail.lines.join('\n'), /会话：session-broken/u)
  assert.equal(graph.stats.turns, 0)
})
