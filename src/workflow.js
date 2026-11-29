/**
 * Turn the installed dsh-superagent state into the workflow branch of the mind
 * map: ticket → change (assignments) → PR (followed threads) → merge (outcome).
 *
 * The state is read read-only from `orchestrator.sqlite`. When dsh-superagent
 * is not installed, or its database is unavailable, the branch says so instead
 * of failing the page.
 *
 * @module dsh-run-chain-mindmap/workflow
 */

import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { clipText, collapseText, formatTime } from './sessions.js'

/** Workflow outcomes that end a ticket. */
const OUTCOME_LABELS = {
  merged: '已合并',
  completed: '已完成',
  closed: 'PR 已关闭',
  dropped: '已放弃',
  stopped: '已停止',
}

/** Report states an executor can publish. */
const REPORT_LABELS = {
  progress: '进行中',
  waiting: '等待触发',
  ready: '待审阅',
  blocked: '被阻塞',
  failed: '失败',
  dropped: '放弃',
}

/** Assignment states. */
const ASSIGNMENT_LABELS = {
  pending: '排队中',
  running: '执行中',
  ended: '已结束',
}

/**
 * Parse one JSON column, returning `undefined` for malformed values.
 *
 * @param {unknown} value - Column text.
 * @returns {any} Parsed value.
 */
function parseJson(value) {
  if (typeof value !== 'string') return undefined
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

/**
 * Turn a stored thread meta object into a display descriptor.
 *
 * @param {string} key - Thread key, such as `github:12`.
 * @param {any} value - Parsed thread row.
 * @returns {{ key: string, label: string, url: string, isPr: boolean, number?: number, title: string }} Descriptor.
 */
function threadDescriptor(key, value) {
  const meta = value?.meta && typeof value.meta === 'object' ? value.meta : {}
  const label = typeof meta.label === 'string' ? meta.label : ''
  const title = typeof meta.title === 'string' ? meta.title : ''
  const url = typeof meta.url === 'string' ? meta.url : ''
  const number = typeof meta.number === 'number' ? meta.number : undefined
  const isPr = meta.isPr === true || /\/pull\//u.test(url)
  return { key, label: label || title || key, url, isPr, number, title }
}

/**
 * Build the workflow branch node.
 *
 * @param {string} home - DSH data root.
 * @param {{ maxTickets: number }} limits - Truncation limits.
 * @returns {{ node: object, available: boolean, tickets: number, notes: string[] }} Branch and metadata.
 */
export function readWorkflow(home, limits) {
  const node = {
    id: 'workflow',
    label: '我的工作流',
    kind: 'branch',
    detail: {
      title: '工单 → 改动 → PR → 合并',
      lines: ['数据：~/.dsh/state/superagent/orchestrator.sqlite'],
      badges: [],
    },
    children: [],
  }
  const notes = []
  const dbPath = path.join(home, 'state', 'superagent', 'orchestrator.sqlite')
  if (!existsSync(dbPath)) {
    node.children.push({
      id: 'workflow:missing',
      label: '未检测到 dsh-superagent 的工作流状态',
      kind: 'note',
      detail: {
        title: '工作流数据源不可用',
        lines: [
          `找不到 ${dbPath}`,
          '安装并启用 dsh-superagent 后，这里会显示工单 → 改动 → PR → 合并的链条。',
        ],
      },
    })
    return { node, available: false, tickets: 0, notes }
  }

  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 3000')
  } catch (error) {
    notes.push(`无法打开工作流数据库：${error instanceof Error ? error.message : String(error)}`)
    node.children.push({
      id: 'workflow:unreadable',
      label: '工作流状态暂时不可读',
      kind: 'note',
      detail: { title: '工作流数据源不可用', lines: [notes[notes.length - 1]] },
    })
    return { node, available: false, tickets: 0, notes }
  }

  try {
    const ticketRows = db.prepare('SELECT id, value FROM ticket').all()
    const threadRows = db.prepare('SELECT key, value FROM thread').all()
    /** @type {Map<string, ReturnType<typeof threadDescriptor>>} */
    const threads = new Map()
    for (const row of threadRows) {
      const parsed = parseJson(row.value)
      threads.set(row.key, threadDescriptor(row.key, parsed))
    }

    const tickets = []
    for (const row of ticketRows) {
      const ticket = parseJson(row.value)
      if (ticket && typeof ticket === 'object') tickets.push(ticket)
    }
    tickets.sort((left, right) => {
      const leftOpen = left.ended ? 1 : 0
      const rightOpen = right.ended ? 1 : 0
      if (leftOpen !== rightOpen) return leftOpen - rightOpen
      const leftAt = left.ended?.at ?? left.updatedAt ?? left.createdAt ?? ''
      const rightAt = right.ended?.at ?? right.updatedAt ?? right.createdAt ?? ''
      return String(rightAt).localeCompare(String(leftAt))
    })

    const shown = tickets.slice(0, limits.maxTickets)
    for (const ticket of shown) node.children.push(ticketNode(ticket, threads))
    const omitted = tickets.length - shown.length
    if (omitted > 0) {
      node.children.push({
        id: 'workflow:older-tickets',
        label: `更早的 ${omitted} 个工单已省略`,
        kind: 'note',
      })
    }
    if (tickets.length === 0) {
      node.children.push({
        id: 'workflow:empty',
        label: '还没有工单',
        kind: 'note',
        detail: { title: '工作流为空', lines: ['dsh-superagent 尚未接受任何工单。'] },
      })
    }
    node.detail.badges = [{ text: `${tickets.length} 个工单`, tone: 'muted' }]
    return { node, available: true, tickets: tickets.length, notes }
  } catch (error) {
    notes.push(`读取工作流状态失败：${error instanceof Error ? error.message : String(error)}`)
    node.children.push({
      id: 'workflow:error',
      label: '读取工作流状态失败',
      kind: 'note',
      detail: { title: '工作流数据源不可用', lines: [notes[notes.length - 1]] },
    })
    return { node, available: false, tickets: 0, notes }
  } finally {
    try {
      db.close()
    } catch {
      // Closing a read-only handle is best effort.
    }
  }
}

/**
 * Build the node for one ticket.
 *
 * @param {any} ticket - Stored ticket aggregate.
 * @param {Map<string, { key: string, label: string, url: string, isPr: boolean, number?: number, title: string }>} threads - Thread lookup.
 * @returns {object} Ticket node.
 */
function ticketNode(ticket, threads) {
  const ended = ticket.ended && typeof ticket.ended === 'object' ? ticket.ended : undefined
  const outcome = typeof ended?.outcome === 'string' ? ended.outcome : undefined
  const outcomeLabel = outcome ? (OUTCOME_LABELS[outcome] ?? outcome) : undefined
  const assignments = Array.isArray(ticket.assignments) ? ticket.assignments : []
  const running = assignments.find(assignment => assignment?.state === 'running')
  const stateLabel = outcomeLabel ?? (ticket.attention ? '等待你回复' : (running ? '执行中' : '待处理'))
  const title = collapseText(ticket.title) || `工单 ${ticket.id}`
  const source = ticket.mandate?.basis?.source ?? ticket.channels?.[0]?.source
  const channel = Array.isArray(ticket.channels) ? ticket.channels[0] : undefined
  const channelUrl = typeof channel?.address?.url === 'string' ? channel.address.url : undefined
  const createdAt = typeof ticket.createdAt === 'string' ? ticket.createdAt : ''

  const lines = [
    `工单：${ticket.id}`,
    ...(createdAt ? [`创建：${formatTime(Date.parse(createdAt))}`] : []),
    ...(source ? [`来源：${source}`] : []),
    ...(running ? [`当前执行：${running.id}`] : []),
    `状态：${stateLabel}`,
  ]
  if (ended) {
    lines.push(`结束：${formatTime(Date.parse(ended.at ?? ''))}（${ended.by === 'human' ? '由人结束' : '由执行器结束'}）`)
    if (ended.reason) lines.push(`说明：${clipText(collapseText(ended.reason), 300)}`)
  }

  const children = []

  const changeChildren = []
  for (const [index, assignment] of assignments.slice(-8).entries()) {
    changeChildren.push(assignmentNode(assignment, index + 1))
  }
  if (changeChildren.length === 0) {
    changeChildren.push({
      id: `ticket:${ticket.id}:no-execution`,
      label: '尚未开始执行',
      kind: 'note',
    })
  }
  children.push({
    id: `ticket:${ticket.id}:change`,
    label: '改动',
    kind: 'change',
    detail: {
      title: '执行过程',
      lines: [
        ...(ticket.execution?.name ? [`执行器：${ticket.execution.name}`] : []),
        ...(ticket.execution?.directory ? [`目录：${ticket.execution.directory}`] : []),
        ...(ticket.execution?.assignment ? [`任务：${clipText(collapseText(ticket.execution.assignment), 400)}`] : []),
        `分配次数：${assignments.length}`,
      ],
      badges: [{ text: `${assignments.length} 次分配`, tone: 'muted' }],
    },
    children: changeChildren,
  })

  const follows = Array.isArray(ticket.follows) ? ticket.follows : []
  const pullRequests = []
  for (const follow of follows) {
    if (!follow || typeof follow.thread !== 'string') continue
    const thread = threads.get(follow.thread)
    if (!thread || !thread.isPr) continue
    pullRequests.push({ follow, thread })
  }
  if (pullRequests.length === 0) {
    children.push({
      id: `ticket:${ticket.id}:no-pr`,
      label: '尚未创建 PR',
      kind: 'note',
    })
  } else {
    for (const { follow, thread } of pullRequests) {
      const closed = follow.closed && typeof follow.closed === 'object' ? follow.closed : undefined
      const prState = closed ? (closed.outcome === 'merged' ? '已合并' : '已关闭') : '打开中'
      children.push({
        id: `ticket:${ticket.id}:pr:${follow.thread}`,
        label: `${thread.number ? `PR #${thread.number}` : thread.label} · ${clipText(thread.title || thread.key, 56)}`,
        kind: 'pr',
        detail: {
          title: thread.title || thread.label,
          lines: [
            `线程：${thread.key}`,
            `状态：${prState}`,
            ...(thread.url ? [`链接：${thread.url}`] : []),
            ...(closed ? [`关闭于：${formatTime(Date.parse(closed.at ?? ''))}`] : []),
          ],
          badges: [{ text: prState, tone: closed?.outcome === 'merged' ? 'ok' : (closed ? 'error' : 'muted') }],
          ...(thread.url ? { link: { url: thread.url, label: '打开 PR' } } : {}),
        },
      })
    }
  }

  if (ended) {
    children.push({
      id: `ticket:${ticket.id}:merge`,
      label: outcome === 'merged' ? '已合并' : (outcomeLabel ?? '结束'),
      kind: 'merge',
      detail: {
        title: ended.reason ? collapseText(ended.reason) : (outcomeLabel ?? '结束'),
        lines: [
          `结果：${outcomeLabel ?? '未知'}`,
          `时间：${formatTime(Date.parse(ended.at ?? ''))}`,
          `结束方：${ended.by === 'human' ? '人' : '执行器'}`,
          ...(ended.reason ? [`说明：${clipText(collapseText(ended.reason), 300)}`] : []),
        ],
        badges: [{ text: outcomeLabel ?? '结束', tone: outcome === 'merged' ? 'ok' : (outcome === 'stopped' || outcome === 'dropped' ? 'muted' : 'error') }],
      },
    })
  }

  return {
    id: `ticket:${ticket.id}`,
    label: clipText(title, 90),
    kind: 'ticket',
    detail: {
      title,
      lines,
      badges: [
        { text: stateLabel, tone: outcome === 'merged' ? 'ok' : (ticket.attention ? 'warn' : (running ? 'accent' : 'muted')) },
        ...(source ? [{ text: source, tone: 'muted' }] : []),
      ],
      ...(channelUrl ? { link: { url: channelUrl, label: '打开工单来源' } } : {}),
    },
    children,
  }
}

/**
 * Build one assignment node.
 *
 * @param {any} assignment - Stored assignment.
 * @param {number} index - One-based display index.
 * @returns {object} Assignment node.
 */
function assignmentNode(assignment, index) {
  const state = ASSIGNMENT_LABELS[assignment?.state] ?? (assignment?.state ?? '未知')
  const report = assignment?.report && typeof assignment.report === 'object' ? assignment.report : undefined
  const reportState = report ? (REPORT_LABELS[report.state] ?? report.state) : undefined
  const lines = [
    `分配：${assignment?.id ?? '-'}`,
    `状态：${state}`,
    ...(assignment?.createdAt ? [`创建：${formatTime(Date.parse(assignment.createdAt))}`] : []),
    ...(assignment?.startedAt ? [`开始：${formatTime(Date.parse(assignment.startedAt))}`] : []),
    ...(assignment?.endedAt ? [`结束：${formatTime(Date.parse(assignment.endedAt))}`] : []),
    ...(report ? [`最近报告：${reportState}（${formatTime(Date.parse(report.at ?? ''))}）`] : []),
    ...(report?.summary ? [`报告内容：${clipText(collapseText(report.summary), 700)}`] : []),
    ...(assignment?.endedReason ? [`结束原因：${clipText(collapseText(assignment.endedReason), 300)}`] : []),
    ...(assignment?.delivery?.error ? [`投递失败：${clipText(collapseText(assignment.delivery.error), 300)}`] : []),
  ]
  return {
    id: `assignment:${assignment?.id ?? index}`,
    label: `执行 ${index} · ${reportState ?? state}`,
    kind: 'assignment',
    detail: {
      title: `第 ${index} 次执行`,
      lines,
      badges: [{ text: reportState ?? state, tone: reportState === 'failed' || reportState === 'blocked' ? 'error' : (reportState === 'ready' ? 'ok' : 'muted') }],
    },
  }
}
