/**
 * Assemble the two mind-map branches:
 *
 * 1. **Run chains** — every recent harness session, its turns, steps, and tool
 *    calls, read from the session log artifacts.
 * 2. **Workflow** — the installed dsh-superagent tickets with their execution
 *    attempts, pull requests, and final outcome.
 *
 * A per-file cache lets the usually-unchanged backlog stay parsed while an
 * active session only decodes its newly appended frames. A short graph cache
 * absorbs the page's polling.
 *
 * @module dsh-run-chain-mindmap/graph
 */

import { createHash } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { normalizeOptions } from './config.js'
import { loadSessionLog } from './session-log.js'
import { extractSessionChain, formatTime, listSessionFiles } from './sessions.js'
import { readWorkflow } from './workflow.js'

/** Node shapes this module emits; keep in sync with the browser renderer. */
export const GRAPH_VERSION = 1

/**
 * Run `fn` over `items` with bounded concurrency.
 *
 * @template T, R
 * @param {T[]} items - Inputs.
 * @param {number} limit - Maximum concurrent calls.
 * @param {(item: T) => Promise<R>} fn - Async worker.
 * @returns {Promise<R[]>} Results in input order.
 */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * Build a session node that reports a read failure without failing the page.
 *
 * @param {import('./sessions.js').SessionFile} file - Artifact descriptor.
 * @param {unknown} error - The failure.
 * @returns {{ node: object, stats: { turns: number, steps: number, toolCalls: number } }} Error node.
 */
function errorChain(file, error) {
  const message = error instanceof Error ? error.message : String(error)
  return {
    node: {
      id: `session:${file.sessionId}`,
      label: `会话 ${file.sessionId.replace(/^session-/, '').slice(0, 12)} 读取失败`,
      kind: 'session',
      detail: {
        title: '会话读取失败',
        lines: [`文件：${file.file}`, `错误：${message}`],
        badges: [{ text: '读取失败', tone: 'error' }],
      },
      children: [],
    },
    stats: { turns: 0, steps: 0, toolCalls: 0 },
  }
}

/**
 * @typedef {object} GraphService
 * @property {(force?: boolean) => Promise<object>} getGraph - Build or return the cached graph.
 * @property {() => void} invalidate - Drop the graph cache.
 * @property {import('./config.js').PluginOptions} options - Resolved options.
 */

/**
 * Create the graph cache and builder.
 *
 * @param {Record<string, unknown>} [config] - Plugin configuration.
 * @param {{ now?: () => number, env?: NodeJS.ProcessEnv, mapLimit?: number }} [deps] - Test seams.
 * @returns {GraphService} Graph service.
 */
export function createGraphService(config = {}, deps = {}) {
  const options = normalizeOptions(config, deps.env)
  const now = deps.now ?? Date.now
  const concurrency = deps.concurrency ?? 3
  /** @type {Map<string, { log: any, chain: any, header: any }>} */
  const fileCache = new Map()
  /** @type {{ at: number, value: object } | null} */
  let graphCache = null
  /** @type {Promise<object> | null} */
  let inflight = null

  async function build() {
    const startedAt = now()
    const warnings = []
    const sessionsRoot = path.join(options.home, 'sessions')
    const { files, total } = await listSessionFiles(sessionsRoot, options.maxSessions)
    if (total === 0) {
      try {
        await readdir(sessionsRoot)
      } catch {
        warnings.push(`找不到会话目录 ${sessionsRoot}，运行链条为空。`)
      }
    }
    let readableCount = 0

    const chains = await mapLimit(files, concurrency, async file => {
      const cached = fileCache.get(file.file)
      try {
        const log = await loadSessionLog(file.file, cached?.log)
        const header = log.events.find(event => event?.type === 'session') ?? {}
        const chain = cached && cached.log === log ? cached.chain : extractSessionChain(log.events, file, options)
        fileCache.set(file.file, { log, chain, header })
        readableCount += 1
        return { file, header, chain }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        warnings.push(`会话 ${file.sessionId} 读取失败：${message}`)
        return { file, header: {}, chain: errorChain(file, error) }
      }
    })

    chains.sort((left, right) => {
      const leftAt = typeof left.header.createdAt === 'number' ? left.header.createdAt : left.file.mtimeMs
      const rightAt = typeof right.header.createdAt === 'number' ? right.header.createdAt : right.file.mtimeMs
      return rightAt - leftAt
    })

    let turns = 0
    let steps = 0
    let toolCalls = 0
    const sessionNodes = chains.map(entry => {
      turns += entry.chain.stats.turns
      steps += entry.chain.stats.steps
      toolCalls += entry.chain.stats.toolCalls
      return entry.chain.node
    })

    const workflow = readWorkflow(options.home, { maxTickets: 50 })
    for (const note of workflow.notes) warnings.push(note)

    // A stable digest of every input decides conditional requests: rebuilding a
    // graph whose data did not change still yields the same ETag.
    const stamp = createHash('sha1')
    stamp.update(`${GRAPH_VERSION}\u0000${total}\u0000${files.length}\u0000`)
    for (const file of files) stamp.update(`${file.file}\u0000${file.size}\u0000${file.mtimeMs}\n`)
    try {
      const database = await stat(path.join(options.home, 'state', 'superagent', 'orchestrator.sqlite'))
      stamp.update(`db\u0000${database.size}\u0000${database.mtimeMs}\n`)
    } catch {
      stamp.update('db\u0000missing\n')
    }

    const runChildren = []
    const omittedSessions = total - files.length
    if (omittedSessions > 0) {
      runChildren.push({
        id: 'run-chains:older-sessions',
        label: `更早的 ${omittedSessions} 个会话已省略`,
        kind: 'note',
        detail: {
          title: '会话数量受限',
          lines: [
            `共 ${total} 个会话，显示最近 ${files.length} 个。`,
            '可在插件配置里调大 maxSessions。',
          ],
        },
      })
    }
    if (files.length === 0) {
      runChildren.push({
        id: 'run-chains:empty',
        label: total === 0 ? '还没有会话记录' : '会话记录不可读',
        kind: 'note',
        detail: {
          title: '运行链条为空',
          lines: [`数据目录：${sessionsRoot}`],
        },
      })
    }
    runChildren.push(...sessionNodes)

    const runBranch = {
      id: 'run-chains',
      label: '运行链条',
      kind: 'branch',
      detail: {
        title: '这套 Agent 每次运行的步骤与工具调用',
        lines: [
          '数据：~/.dsh/sessions（只读）',
          `显示最近 ${files.length} / ${total} 个会话`,
          `合计 ${turns} 轮 · ${steps} 步 · ${toolCalls} 次工具调用`,
        ],
        badges: [{ text: `${files.length} 个会话`, tone: 'muted' }],
      },
      children: runChildren,
    }

    const workflowBranch = workflow.node
    const root = {
      id: 'root',
      label: '运行链条 × 工作流',
      kind: 'root',
      detail: {
        title: 'DeepSeek Harness 运行概览',
        lines: [
          `生成：${formatTime(startedAt)}`,
          `会话：${readableCount}/${total}`,
          `轮次：${turns} · 步骤：${steps} · 工具调用：${toolCalls}`,
          `工单：${workflow.tickets}`,
        ],
        badges: [],
      },
      children: [runBranch, workflowBranch],
    }

    return {
      version: GRAPH_VERSION,
      stamp: stamp.digest('hex'),
      generatedAt: new Date(startedAt).toISOString(),
      home: options.home,
      stats: {
        sessions: files.length,
        totalSessions: total,
        turns,
        steps,
        toolCalls,
        tickets: workflow.tickets,
      },
      config: {
        refreshMs: options.refreshMs,
        cacheMs: options.cacheMs,
        limits: {
          maxSessions: options.maxSessions,
          maxTurns: options.maxTurns,
          maxSteps: options.maxSteps,
          maxTools: options.maxTools,
        },
      },
      warnings,
      root,
    }
  }

  return {
    options,
    async getGraph(force = false) {
      if (!force && graphCache && now() - graphCache.at < options.cacheMs) return graphCache.value
      if (inflight) return inflight
      inflight = build()
        .then(value => {
          graphCache = { at: now(), value }
          return value
        })
        .finally(() => {
          inflight = null
        })
      return inflight
    },
    invalidate() {
      graphCache = null
    },
  }
}
