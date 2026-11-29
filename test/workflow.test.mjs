import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { readWorkflow } from '../src/workflow.js'
import { makeHome } from './helpers.mjs'

async function makeWorkflowHome(tickets, threads = []) {
  const home = await makeHome()
  const directory = path.join(home, 'state', 'superagent')
  await mkdir(directory, { recursive: true })
  const db = new DatabaseSync(path.join(directory, 'orchestrator.sqlite'))
  db.exec('CREATE TABLE ticket (id TEXT PRIMARY KEY, value TEXT NOT NULL)')
  db.exec('CREATE TABLE thread (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  const insertTicket = db.prepare('INSERT INTO ticket (id, value) VALUES (?, ?)')
  for (const ticket of tickets) insertTicket.run(ticket.id, JSON.stringify(ticket))
  const insertThread = db.prepare('INSERT INTO thread (key, value) VALUES (?, ?)')
  for (const thread of threads) insertThread.run(thread.key, JSON.stringify(thread.data))
  db.close()
  return home
}

const mergedTicket = {
  id: 'ticket-1',
  title: '修复登录页的保存按钮',
  createdAt: '2026-11-29T10:00:00.000Z',
  updatedAt: '2026-11-29T12:00:00.000Z',
  mandate: { strength: 'explicit', basis: { source: 'github' } },
  channels: [{ source: 'github', thread: 'github:1', address: { url: 'https://github.com/example/repo/issues/1' } }],
  assignments: [{
    id: 'assignment-1',
    state: 'ended',
    createdAt: '2026-11-29T10:01:00.000Z',
    startedAt: '2026-11-29T10:02:00.000Z',
    endedAt: '2026-11-29T11:30:00.000Z',
    report: { state: 'ready', summary: '已修复并补充测试。', at: '2026-11-29T11:29:00.000Z' },
  }],
  follows: [{ thread: 'github:2', own: true, closed: { at: '2026-11-29T12:00:00.000Z', outcome: 'merged' } }],
  ended: { at: '2026-11-29T12:00:00.000Z', by: 'executor', outcome: 'merged' },
  execution: { name: 'login-fix', directory: 'D:\\work\\login-fix', assignment: '修复保存按钮' },
}

const pullRequestThread = {
  key: 'github:2',
  data: {
    key: 'github:2',
    meta: {
      label: '#2 修复登录页的保存按钮',
      title: '修复登录页的保存按钮',
      url: 'https://github.com/example/repo/pull/2',
      number: 2,
      isPr: true,
    },
  },
}

test('builds ticket → change → PR → merge for a merged ticket', async () => {
  const home = await makeWorkflowHome([mergedTicket], [
    { key: 'github:1', data: { key: 'github:1', meta: { label: '#1 工单', url: 'https://github.com/example/repo/issues/1', isPr: false } } },
    pullRequestThread,
  ])
  const { node, available, tickets } = readWorkflow(home, { maxTickets: 50 })
  assert.equal(available, true)
  assert.equal(tickets, 1)
  assert.equal(node.kind, 'branch')
  assert.equal(node.label, '我的工作流')

  const ticket = node.children[0]
  assert.equal(ticket.kind, 'ticket')
  assert.match(ticket.label, /修复登录页的保存按钮/u)
  assert.equal(ticket.detail.badges[0].text, '已合并')
  assert.equal(ticket.detail.link.url, 'https://github.com/example/repo/issues/1')

  const kinds = ticket.children.map(child => child.kind)
  assert.deepEqual(kinds, ['change', 'pr', 'merge'])

  const change = ticket.children[0]
  assert.equal(change.detail.badges[0].text, '1 次分配')
  assert.equal(change.children[0].label, '执行 1 · 待审阅')
  assert.match(change.children[0].detail.lines.join('\n'), /已修复并补充测试/u)

  const pr = ticket.children[1]
  assert.match(pr.label, /PR #2/u)
  assert.equal(pr.detail.badges[0].text, '已合并')
  assert.equal(pr.detail.link.url, 'https://github.com/example/repo/pull/2')

  const merge = ticket.children[2]
  assert.equal(merge.label, '已合并')
  assert.equal(merge.detail.badges[0].tone, 'ok')
})

test('reports a missing PR for an open ticket', async () => {
  const home = await makeWorkflowHome([{
    ...mergedTicket,
    id: 'ticket-2',
    title: '进行中的工作',
    followed: undefined,
    follows: undefined,
    ended: undefined,
    attention: { id: 'attention-1', question: '需要确认吗？' },
  }])
  const { node } = readWorkflow(home, { maxTickets: 50 })
  const ticket = node.children[0]
  assert.equal(ticket.detail.badges[0].text, '等待你回复')
  assert.equal(ticket.children.some(child => child.label === '尚未创建 PR'), true)
  assert.equal(ticket.children.some(child => child.kind === 'merge'), false)
})

test('degrades when dsh-superagent state is absent', async () => {
  const home = await makeHome()
  const { node, available, tickets } = readWorkflow(home, { maxTickets: 50 })
  assert.equal(available, false)
  assert.equal(tickets, 0)
  assert.equal(node.children[0].kind, 'note')
  assert.match(node.children[0].label, /未检测到 dsh-superagent/u)
})

test('counts ended and open tickets and keeps the newest first', async () => {
  const openTicket = {
    ...mergedTicket,
    id: 'ticket-open',
    title: '新的工单',
    follows: undefined,
    ended: undefined,
    updatedAt: '2026-11-30T09:00:00.000Z',
  }
  const home = await makeWorkflowHome([mergedTicket, openTicket])
  const { node, available } = readWorkflow(home, { maxTickets: 1 })
  assert.equal(available, true)
  const ticket = node.children[0]
  assert.equal(ticket.id, 'ticket:ticket-open')
  assert.equal(node.children[1].kind, 'note')
  assert.match(node.children[1].label, /更早的 1 个工单/u)
})
