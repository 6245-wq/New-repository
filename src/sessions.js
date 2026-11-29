/**
 * Turn decoded session events into the run-chain branch of the mind map:
 * session → turn → step → tool call, with bounded previews and explicit
 * truncation notes so a large log never silently loses information.
 *
 * @module dsh-run-chain-mindmap/sessions
 */

import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { loadSessionLog } from './session-log.js'

/** File name of the current session generation. */
const SESSION_FILE = 'session.v4.jsonl.zstd'
/** Human-message source kinds; every other kind is injected context. */
const HUMAN_SOURCE = 'user'

/**
 * @typedef {object} MindNode
 * @property {string} id - Stable identity, used to preserve expand state across refreshes.
 * @property {string} label - Short text drawn on the node.
 * @property {string} kind - Visual kind: root, branch, session, turn, step, tool, ticket, change, pr, merge, note.
 * @property {{ title?: string, lines?: string[], badges?: {text: string, tone?: string}[], link?: {url: string, label: string} }} [detail]
 * @property {MindNode[]} [children]
 */

/**
 * Format epoch milliseconds in local time.
 *
 * @param {number} value - Timestamp.
 * @returns {string} `YYYY-MM-DD HH:mm`, or `''` for an invalid timestamp.
 */
export function formatTime(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  const date = new Date(value)
  const pad = number => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Collapse whitespace so previews occupy one readable line.
 *
 * @param {string} value - Raw text.
 * @returns {string} Collapsed text.
 */
export function collapseText(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim()
}

/**
 * Clip text with a single ellipsis when it exceeds the budget.
 *
 * @param {string} value - Raw text.
 * @param {number} max - Maximum number of Unicode code points kept.
 * @returns {string} The clipped text.
 */
export function clipText(value, max) {
  const text = String(value ?? '')
  const points = Array.from(text)
  if (points.length <= max) return text
  return `${points.slice(0, Math.max(0, max - 1)).join('')}…`
}

/**
 * Extract the text blocks of a message content value.
 *
 * @param {unknown} content - A string, or an array of content blocks.
 * @returns {string} Joined text blocks.
 */
function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (typeof block === 'string') parts.push(block)
    else if (block && typeof block === 'object' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * Choose the most useful short argument preview for a tool call.
 *
 * @param {string} name - Tool name.
 * @param {string} argsJson - Raw argument JSON produced by the model.
 * @returns {{ preview: string, raw: string }} A one-line preview and the raw arguments.
 */
export function toolArgumentPreview(name, argsJson) {
  const raw = typeof argsJson === 'string' ? argsJson : ''
  /** @type {Record<string, unknown>} */
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { preview: collapseText(raw), raw }
  }
  if (!parsed || typeof parsed !== 'object') return { preview: collapseText(raw), raw }

  const pick = key => {
    const value = parsed[key]
    if (typeof value === 'string' && value.trim()) return value
    return ''
  }
  const preferred = name === 'pwsh' || name === 'bash'
    ? ['command']
    : name === 'skill'
      ? ['name']
      : name === 'subagent'
        ? ['description', 'prompt']
        : ['description', 'command', 'query', 'path', 'file_path', 'notebook_path', 'pattern', 'url', 'name', 'prompt']
  for (const key of preferred) {
    const value = collapseText(pick(key))
    if (value) return { preview: clipText(value, 90), raw }
  }
  const firstString = Object.values(parsed).find(value => typeof value === 'string' && value.trim())
  return { preview: firstString ? clipText(collapseText(firstString), 90) : '', raw }
}

/**
 * Describe how a turn ended.
 *
 * @param {{ kind?: string, error?: { message?: string, code?: string } } | undefined} reason - Turn end reason.
 * @returns {{ label: string, error: boolean }} Display label and whether it failed.
 */
function reasonLabel(reason) {
  if (!reason || typeof reason.kind !== 'string') return { label: '未记录结束', error: false }
  switch (reason.kind) {
    case 'completed': return { label: '完成', error: false }
    case 'aborted': return { label: '中止', error: false }
    case 'blocked': return { label: '被阻塞', error: false }
    case 'max-tokens': return { label: '达到输出上限', error: false }
    case 'interrupted': return { label: '异常中断', error: true }
    case 'forked': return { label: '在分叉点结束', error: false }
    case 'error': {
      const code = reason.error?.code ? ` (${reason.error.code})` : ''
      return { label: `出错${code}`, error: true }
    }
    default: return { label: reason.kind, error: false }
  }
}

/**
 * @typedef {object} ChainResult
 * @property {MindNode} node - The session node.
 * @property {{ turns: number, steps: number, toolCalls: number }} stats - Counts, before truncation.
 */

/**
 * Build the run-chain node for one session.
 *
 * @param {object[]} events - Decoded session events.
 * @param {{ id?: string, fileName?: string }} source - Session identity fallback.
 * @param {{ maxTurns: number, maxSteps: number, maxTools: number }} limits - Truncation limits.
 * @returns {ChainResult} The session node and its counts.
 */
export function extractSessionChain(events, source, limits) {
  const header = events.find(event => event?.type === 'session') ?? {}
  const sessionId = typeof header.id === 'string' && header.id
    ? header.id
    : (source.sessionId ?? source.id ?? 'unknown-session')
  let title = ''
  for (const event of events) {
    if (event?.type === 'session/title' && typeof event.data?.title === 'string' && event.data.title.trim()) {
      title = collapseText(event.data.title)
    }
  }
  let model = ''
  for (const event of events) {
    if (event?.type === 'request/context') {
      const provider = typeof event.data?.provider === 'string' ? event.data.provider : ''
      const modelId = typeof event.data?.model === 'string' ? event.data.model : ''
      if (provider || modelId) model = [provider, modelId].filter(Boolean).join('/')
    } else if (event?.type === 'request/header') {
      const config = event.data?.header?.config
      if (config && typeof config === 'object') {
        const provider = typeof config.provider === 'string' ? config.provider : ''
        const modelId = typeof config.model === 'string' ? config.model : ''
        if (provider || modelId) model = [provider, modelId].filter(Boolean).join('/')
      }
    }
  }

  /** @type {Map<number, object>} */
  const turns = new Map()
  /** @type {Map<string, object>} */
  const toolByCall = new Map()
  /** @type {Map<string, object>} */
  const stepByKey = new Map()
  /** Human prompts carry no turn number; they belong to the turn that opened before them. */
  let currentTurnNumber
  let firstHumanPrompt = ''

  const ensureTurn = turnNumber => {
    let turn = turns.get(turnNumber)
    if (!turn) {
      turn = { turn: turnNumber, prompts: [], steps: new Map(), reason: undefined, startedAt: undefined, endedAt: undefined }
      turns.set(turnNumber, turn)
    }
    return turn
  }
  const ensureStep = (turnNumber, stepNumber, time) => {
    const key = `${turnNumber}:${stepNumber}`
    let step = stepByKey.get(key)
    if (!step) {
      step = {
        step: stepNumber, turn: turnNumber, tools: [], text: '', reasoningChars: 0,
        interrupted: false, startedAt: time, endedAt: undefined,
      }
      stepByKey.set(key, step)
      ensureTurn(turnNumber).steps.set(stepNumber, step)
    }
    return step
  }

  for (const event of events) {
    if (!event || typeof event.type !== 'string') continue
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    const time = typeof event.time === 'number' ? event.time : undefined
    switch (event.type) {
      case 'turn/start': {
        if (typeof data.turn !== 'number') break
        const turn = ensureTurn(data.turn)
        turn.startedAt ??= time
        currentTurnNumber = data.turn
        break
      }
      case 'turn/end': {
        if (typeof data.turn !== 'number') break
        const turn = ensureTurn(data.turn)
        turn.reason = data.reason
        turn.endedAt = time
        break
      }
      case 'step/start': {
        if (typeof data.turn !== 'number' || typeof data.step !== 'number') break
        ensureStep(data.turn, data.step, time)
        break
      }
      case 'step/end': {
        if (typeof data.turn !== 'number' || typeof data.step !== 'number') break
        const step = stepByKey.get(`${data.turn}:${data.step}`)
        if (step) step.endedAt = time
        break
      }
      case 'user/message': {
        if (data.source?.kind !== HUMAN_SOURCE) break
        const text = collapseText(contentText(data.content))
        if (!text) break
        if (!firstHumanPrompt) firstHumanPrompt = text
        const turnNumber = typeof data.turn === 'number' ? data.turn : currentTurnNumber
        if (turnNumber !== undefined) {
          const turn = ensureTurn(turnNumber)
          if (turn.prompts.length < 3) turn.prompts.push(text)
        }
        break
      }
      case 'assistant/message': {
        if (typeof data.turn !== 'number' || typeof data.step !== 'number') break
        const step = ensureStep(data.turn, data.step, time)
        const blocks = Array.isArray(data.message?.content) ? data.message.content : []
        const texts = []
        let reasoning = 0
        for (const block of blocks) {
          if (!block || typeof block !== 'object') continue
          if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
          else if (block.type === 'reasoning' && typeof block.text === 'string') reasoning += Array.from(block.text).length
          else if (block.type === 'tool-call' && typeof block.name === 'string') {
            const callId = typeof block.id === 'string' ? block.id : ''
            if (callId && !toolByCall.has(callId)) {
              const tool = {
                callId, name: block.name, arguments: typeof block.arguments === 'string' ? block.arguments : '',
                time: time, status: 'unknown', result: '', error: '', durationMs: undefined,
              }
              toolByCall.set(callId, tool)
              step.tools.push(tool)
            }
          }
        }
        step.text = texts.join('\n')
        step.reasoningChars = Math.max(step.reasoningChars, reasoning)
        if (data.interrupted === true) step.interrupted = true
        break
      }
      case 'tool/call': {
        if (typeof data.turn !== 'number' || typeof data.step !== 'number') break
        const callId = typeof data.callId === 'string' ? data.callId : ''
        if (!callId) break
        const step = ensureStep(data.turn, data.step, time)
        let tool = toolByCall.get(callId)
        if (!tool) {
          tool = {
            callId, name: typeof data.name === 'string' ? data.name : 'tool',
            arguments: typeof data.arguments === 'string' ? data.arguments : '',
            time, status: 'unknown', result: '', error: '', durationMs: undefined,
          }
          toolByCall.set(callId, tool)
          step.tools.push(tool)
        }
        tool.name = typeof data.name === 'string' ? data.name : tool.name
        tool.arguments = typeof data.arguments === 'string' ? data.arguments : tool.arguments
        tool.time = time
        break
      }
      case 'tool/result': {
        const callId = typeof data.message?.toolCallId === 'string'
          ? data.message.toolCallId
          : (typeof data.callId === 'string' ? data.callId : '')
        const tool = callId ? toolByCall.get(callId) : undefined
        if (!tool) break
        const isError = data.message?.isError === true
        tool.status = isError ? 'error' : 'ok'
        tool.result = collapseText(contentText(data.message?.content))
        tool.error = collapseText(data.error?.reason ?? data.error?.message ?? '')
        if (typeof tool.time === 'number' && typeof time === 'number') tool.durationMs = Math.max(0, time - tool.time)
        break
      }
      case 'compaction/summary':
      case 'compaction/end':
        break
      default:
        break
    }
  }

  const turnList = [...turns.values()].sort((left, right) => left.turn - right.turn)
  const shownTurns = turnList.slice(-limits.maxTurns)
  const omittedTurns = turnList.length - shownTurns.length
  let stepCount = 0
  let toolCount = 0

  const children = []
  if (omittedTurns > 0) {
    children.push({
      id: `note:${sessionId}:older-turns`,
      label: `更早的 ${omittedTurns} 轮已省略`,
      kind: 'note',
    })
  }

  for (const turn of shownTurns) {
    const steps = [...turn.steps.values()].sort((left, right) => left.step - right.step)
    stepCount += steps.length
    const shownSteps = steps.slice(-limits.maxSteps)
    const omittedSteps = steps.length - shownSteps.length
    const turnTools = steps.reduce((total, step) => total + step.tools.length, 0)
    toolCount += turnTools
    const ended = reasonLabel(turn.reason)
    const promptPreview = turn.prompts.length ? clipText(turn.prompts[0], 34) : '（无人类提示词）'
    const stepChildren = []
    if (omittedSteps > 0) {
      stepChildren.push({
        id: `note:${sessionId}:${turn.turn}:older-steps`,
        label: `更早的 ${omittedSteps} 步已省略`,
        kind: 'note',
      })
    }
    for (const step of shownSteps) {
      stepChildren.push(buildStepNode(sessionId, step, limits))
    }
    const lines = []
    if (turn.prompts.length) {
      for (const prompt of turn.prompts.slice(0, 3)) lines.push(`提示词：${clipText(prompt, 360)}`)
      if (turn.prompts.length > 3) lines.push(`另有 ${turn.prompts.length - 3} 条提示词`)
    } else {
      lines.push('提示词：无（由系统注入或续写触发）')
    }
    if (turn.startedAt) lines.push(`开始：${formatTime(turn.startedAt)}`)
    if (turn.endedAt) lines.push(`结束：${formatTime(turn.endedAt)}`)
    lines.push(`结束原因：${ended.label}`)
    if (turn.reason?.error?.message) lines.push(`错误：${clipText(collapseText(turn.reason.error.message), 260)}`)
    lines.push(`步骤：${steps.length} · 工具调用：${turnTools}`)
    children.push({
      id: `turn:${sessionId}:${turn.turn}`,
      label: `第 ${turn.turn} 轮 · ${promptPreview}`,
      kind: 'turn',
      detail: {
        title: turn.prompts[0] ? clipText(turn.prompts[0], 800) : `第 ${turn.turn} 轮`,
        lines,
        badges: [
          { text: `${steps.length} 步`, tone: 'muted' },
          ...(ended.error ? [{ text: '出错', tone: 'error' }] : []),
        ],
      },
      children: stepChildren,
    })
  }

  const created = typeof header.createdAt === 'number' ? header.createdAt : undefined
  const subagent = typeof header.delegationDepth === 'number' && header.delegationDepth > 0
  const sessionTitle = title || (firstHumanPrompt ? clipText(firstHumanPrompt, 80) : `会话 ${sessionId.replace(/^session-/, '')}`)
  const detailLines = [
    `会话：${sessionId}`,
    ...(header.cwd ? [`工作目录：${header.cwd}`] : []),
    ...(created ? [`创建：${formatTime(created)}`] : []),
    ...(model ? [`模型：${model}`] : []),
    ...(header.agentPreset ? [`预设：${header.agentPreset}`] : []),
    ...(subagent ? [`子代理会话（深度 ${header.delegationDepth}）`] : []),
    `规模：${turnList.length} 轮 · ${stepCount} 步 · ${toolCount} 次工具调用`,
  ]

  /** @type {MindNode} */
  const node = {
    id: `session:${sessionId}`,
    label: clipText(sessionTitle, 96),
    kind: 'session',
    detail: {
      title: sessionTitle,
      lines: detailLines,
      badges: [
        { text: `${turnList.length} 轮`, tone: 'muted' },
        ...(subagent ? [{ text: '子代理', tone: 'muted' }] : []),
      ],
    },
    children,
  }

  return { node, stats: { turns: turnList.length, steps: stepCount, toolCalls: toolCount } }
}

/**
 * Build the node for one step, including its tool calls.
 *
 * @param {string} sessionId - Owning session id.
 * @param {object} step - Extracted step.
 * @param {{ maxTools: number }} limits - Truncation limits.
 * @returns {MindNode} Step node.
 */
function buildStepNode(sessionId, step, limits) {
  const tools = step.tools
  const shown = tools.slice(0, limits.maxTools)
  const omitted = tools.length - shown.length
  const text = collapseText(step.text)
  const children = []
  for (const tool of shown) {
    const args = toolArgumentPreview(tool.name, tool.arguments)
    const status = tool.status === 'error' ? 'error' : tool.status === 'ok' ? 'ok' : 'unknown'
    const statusLabel = status === 'error' ? '失败' : status === 'ok' ? '完成' : '未记录结果'
    const lines = [
      `调用：${tool.name}`,
      `参数：${clipText(collapseText(args.raw), 480)}`,
      `状态：${statusLabel}`,
      ...(typeof tool.durationMs === 'number' ? [`耗时：${tool.durationMs} ms`] : []),
      ...(tool.result ? [`结果：${clipText(tool.result, 320)}`] : []),
      ...(tool.error ? [`错误：${clipText(tool.error, 240)}`] : []),
    ]
    children.push({
      id: `tool:${sessionId}:${tool.callId}`,
      label: clipText(`${tool.name}${args.preview ? ` · ${args.preview}` : ''}`, 120),
      kind: 'tool',
      detail: {
        title: tool.name,
        lines,
        badges: [{ text: statusLabel, tone: status }],
      },
    })
  }
  if (omitted > 0) {
    children.push({
      id: `note:${sessionId}:${step.turn}:${step.step}:more-tools`,
      label: `另有 ${omitted} 次工具调用已省略`,
      kind: 'note',
    })
  }
  const lines = []
  if (text) lines.push(`助手回复：${clipText(text, 360)}`)
  if (step.reasoningChars > 0) lines.push(`思考：${step.reasoningChars} 字`)
  if (step.startedAt) lines.push(`开始：${formatTime(step.startedAt)}`)
  if (step.endedAt) lines.push(`结束：${formatTime(step.endedAt)}`)
  if (typeof step.startedAt === 'number' && typeof step.endedAt === 'number') {
    lines.push(`耗时：${Math.max(0, step.endedAt - step.startedAt)} ms`)
  }
  lines.push(`工具调用：${tools.length}`)
  if (step.interrupted) lines.push('该步骤的输出被中断')
  return {
    id: `step:${sessionId}:${step.turn}:${step.step}`,
    label: `步骤 ${step.step}${tools.length ? ` · ${tools.length} 次工具调用` : (text ? ' · 回复' : '')}`,
    kind: 'step',
    detail: {
      title: `第 ${step.turn} 轮 · 步骤 ${step.step}`,
      lines,
      badges: [
        ...(text ? [{ text: '回复', tone: 'muted' }] : []),
        ...(tools.length ? [{ text: `${tools.length} 工具`, tone: 'muted' }] : []),
        ...(step.interrupted ? [{ text: '中断', tone: 'error' }] : []),
      ],
    },
    children,
  }
}

/**
 * @typedef {object} SessionFile
 * @property {string} file - Absolute artifact path.
 * @property {string} workspace - Workspace directory name.
 * @property {string} sessionId - Session directory name.
 * @property {number} mtimeMs - Artifact modification time.
 * @property {number} size - Artifact size.
 */

/**
 * List session artifacts newest first.
 *
 * @param {string} root - `$DSH_HOME/sessions`.
 * @param {number} limit - Maximum number of artifacts to return.
 * @returns {Promise<{ files: SessionFile[], total: number }>} Newest files and the total count.
 */
export async function listSessionFiles(root, limit) {
  let workspaceEntries
  try {
    workspaceEntries = await readdir(root, { withFileTypes: true })
  } catch {
    return { files: [], total: 0 }
  }
  /** @type {SessionFile[]} */
  const files = []
  for (const workspaceEntry of workspaceEntries) {
    if (!workspaceEntry.isDirectory()) continue
    const workspacePath = path.join(root, workspaceEntry.name)
    let sessionEntries
    try {
      sessionEntries = await readdir(workspacePath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const sessionEntry of sessionEntries) {
      if (!sessionEntry.isDirectory()) continue
      const file = path.join(workspacePath, sessionEntry.name, SESSION_FILE)
      try {
        const info = await stat(file)
        if (!info.isFile()) continue
        files.push({
          file, workspace: workspaceEntry.name, sessionId: sessionEntry.name,
          mtimeMs: info.mtimeMs, size: info.size,
        })
      } catch {
        // A session directory without the current generation is skipped.
      }
    }
  }
  files.sort((left, right) => right.mtimeMs - left.mtimeMs)
  const total = files.length
  return { files: files.slice(0, limit), total }
}

/**
 * @typedef {object} SessionChainResult
 * @property {SessionFile} file - Source artifact.
 * @property {object} header - Session header, when readable.
 * @property {ChainResult | { node: MindNode, stats: { turns: number, steps: number, toolCalls: number }, error: string }} chain
 * @property {number} unreadable - Lines that failed to parse.
 */

/**
 * Load one session chain, tolerating unreadable artifacts.
 *
 * @param {SessionFile} file - Artifact descriptor.
 * @param {object} [cachedLog] - Previously decoded log for the same file.
 * @param {{ maxTurns: number, maxSteps: number, maxTools: number }} limits - Truncation limits.
 * @returns {Promise<{ chain: ChainResult, log: object }>} Chain and the refreshed log cache.
 */
export async function loadSessionChain(file, cachedLog, limits) {
  const log = await loadSessionLog(file.file, cachedLog)
  const header = log.events.find(event => event?.type === 'session') ?? {}
  return { chain: extractSessionChain(log.events, file, limits), log, header }
}
