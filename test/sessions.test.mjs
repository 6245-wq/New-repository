import assert from 'node:assert/strict'
import test from 'node:test'
import { extractSessionChain, toolArgumentPreview } from '../src/sessions.js'
import { sessionEvent, sessionHeader } from './helpers.mjs'

const limits = { maxTurns: 12, maxSteps: 24, maxTools: 30 }

function sampleEvents() {
  return [
    sessionHeader('session-abc', { cwd: 'D:\\work' }),
    sessionEvent('session/title', { title: '演示会话', messageSeqs: [] }),
    sessionEvent('turn/start', { turn: 1 }),
    sessionEvent('user/message', { role: 'user', content: [{ type: 'text', text: '请检查目录' }], source: { kind: 'user' } }),
    sessionEvent('step/start', { turn: 1, step: 1 }),
    sessionEvent('assistant/message', {
      turn: 1, step: 1, stream: [],
      message: {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: '先看看' },
          { type: 'text', text: '我来检查。' },
          { type: 'tool-call', id: 'call-1', name: 'pwsh', arguments: '{"command":"Get-ChildItem"}' },
        ],
      },
    }),
    sessionEvent('tool/call', { turn: 1, step: 1, callId: 'call-1', name: 'pwsh', arguments: '{"command":"Get-ChildItem"}' }),
    sessionEvent('tool/result', {
      turn: 1, step: 1,
      message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: 'a.txt\nb.txt' }], isError: false },
    }, 1764550000123),
    sessionEvent('step/end', { turn: 1, step: 1 }),
    sessionEvent('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    sessionEvent('turn/start', { turn: 2 }, 1764550001000),
    sessionEvent('user/message', { role: 'user', content: [{ type: 'text', text: '注入的上下文' }], source: { kind: 'runtime-context' } }),
    sessionEvent('step/start', { turn: 2, step: 1 }, 1764550001000),
    sessionEvent('tool/call', { turn: 2, step: 1, callId: 'call-2', name: 'read', arguments: '{"file_path":"missing.md"}' }),
    sessionEvent('tool/result', {
      turn: 2, step: 1,
      message: { role: 'tool', toolCallId: 'call-2', content: [{ type: 'text', text: 'not found' }], isError: true },
      error: { name: 'FsError', code: 'ENOENT', reason: '文件不存在' },
    }, 1764550002000),
    sessionEvent('turn/end', { turn: 2, reason: { kind: 'error', error: { message: 'boom', code: 'E1' } } }, 1764550002000),
  ]
}

function findNode(node, predicate) {
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const found = findNode(child, predicate)
    if (found) return found
  }
  return undefined
}

test('builds session → turn → step → tool nodes from decoded events', () => {
  const { node, stats } = extractSessionChain(sampleEvents(), { sessionId: 'session-abc' }, limits)
  assert.equal(node.kind, 'session')
  assert.equal(node.label, '演示会话')
  assert.equal(stats.turns, 2)
  assert.equal(stats.steps, 2)
  assert.equal(stats.toolCalls, 2)

  const turns = node.children.filter(child => child.kind === 'turn')
  assert.equal(turns.length, 2)
  assert.match(turns[0].label, /第 1 轮 · 请检查目录/u)
  assert.match(turns[1].label, /第 2 轮 · （无人类提示词）/u)
  assert.equal(turns[1].detail.badges.some(badge => badge.text === '出错'), true)

  const firstTool = findNode(node, item => item.kind === 'tool' && item.label.startsWith('pwsh'))
  assert.ok(firstTool)
  assert.match(firstTool.label, /Get-ChildItem/u)
  assert.equal(firstTool.detail.badges[0].text, '完成')
  assert.equal(firstTool.detail.badges[0].tone, 'ok')
  assert.ok(firstTool.detail.lines.some(line => line.includes('a.txt b.txt')))
  assert.ok(firstTool.detail.lines.some(line => line.startsWith('耗时：')))

  const failedTool = findNode(node, item => item.kind === 'tool' && item.label.startsWith('read'))
  assert.ok(failedTool)
  assert.equal(failedTool.detail.badges[0].text, '失败')
  assert.ok(failedTool.detail.lines.some(line => line.includes('文件不存在')))

  const secondStep = turns[1].children[0]
  assert.equal(secondStep.kind, 'step')
  assert.match(secondStep.label, /步骤 1 · 1 次工具调用/u)
})

test('skips injected user messages when looking for the human prompt', () => {
  const { node } = extractSessionChain(sampleEvents(), { sessionId: 'session-abc' }, limits)
  const secondTurn = node.children.filter(child => child.kind === 'turn')[1]
  assert.ok(secondTurn.detail.lines.some(line => line.includes('无（由系统注入或续写触发）')))
  assert.ok(!secondTurn.detail.lines.some(line => line.includes('注入的上下文')))
})

test('marks truncated turns, steps, and tool calls explicitly', () => {
  const { node } = extractSessionChain(sampleEvents(), { sessionId: 'session-abc' }, { maxTurns: 1, maxSteps: 1, maxTools: 0 })
  assert.equal(node.children[0].kind, 'note')
  assert.match(node.children[0].label, /更早的 1 轮/u)
  const turn = node.children[1]
  assert.match(turn.label, /第 2 轮/u)
  const toolKinds = turn.children.filter(child => child.kind === 'tool')
  assert.equal(toolKinds.length, 0)
})

test('falls back to the first human prompt when no title exists', () => {
  const events = sampleEvents().filter(event => event.type !== 'session/title')
  const { node } = extractSessionChain(events, { sessionId: 'session-abc' }, limits)
  assert.match(node.label, /请检查目录/u)
  assert.equal(node.detail.lines.some(line => line.includes('会话：session-abc')), true)
})

test('builds a readable argument preview per tool', () => {
  assert.equal(toolArgumentPreview('pwsh', '{"command":"Get-ChildItem -Force"}').preview, 'Get-ChildItem -Force')
  assert.equal(toolArgumentPreview('read', '{"file_path":"web/app.js"}').preview, 'web/app.js')
  assert.equal(toolArgumentPreview('skill', '{"name":"office"}').preview, 'office')
  assert.equal(toolArgumentPreview('custom', 'not json').preview, 'not json')
})

test('handles a session without a header', () => {
  const events = sampleEvents().filter(event => event.type !== 'session')
  const { node } = extractSessionChain(events, { sessionId: 'session-raw' }, limits)
  assert.match(node.detail.lines[0], /session-raw/u)
  assert.equal(node.detail.badges[0].text, '2 轮')
})
