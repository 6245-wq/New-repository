/* global document, window, localStorage, location, URLSearchParams, fetch, setInterval, clearInterval */
'use strict'

/**
 * Interactive mind map for the two chains.
 *
 * The server sends one graph object; this renderer lays it out as a left-to-
 * right tree, draws SVG links, and supports pan, zoom, collapse, search,
 * detail inspection, live refresh and deep links.
 */

const EMBEDDED_GRAPH = window.__MINDMAP_GRAPH__ ?? null
const EMBEDDED_MODE = window.__MINDMAP_MODE__ ?? (EMBEDDED_GRAPH ? 'demo' : null)

const MAX_VISIBLE_NODES = 900
const MAX_MATCH_EXPAND = 60
const V_GAP = 12
const H_GAP = 52
const MARGIN = 40
const PAD_Y = 7
const BADGE_H = 18

const FONT_STACK = '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif'
const FONT_LABEL = `500 13px ${FONT_STACK}`
const FONT_ROOT = `650 15px ${FONT_STACK}`
const FONT_BRANCH = `600 14px ${FONT_STACK}`

const NODE_WIDTH = {
  root: 220, branch: 200, session: 250, turn: 240, step: 210, tool: 280,
  ticket: 250, change: 200, assignment: 200, pr: 250, merge: 190, note: 200,
}
const NODE_LINES = {
  root: 2, branch: 2, session: 3, turn: 2, step: 2, tool: 3,
  ticket: 3, change: 1, assignment: 2, pr: 2, merge: 1, note: 2,
}
const KIND_NAMES = {
  root: '总览', branch: '分支', session: '会话', turn: '轮次', step: '步骤', tool: '工具调用',
  ticket: '工单', change: '改动', assignment: '执行', pr: '拉取请求', merge: '合并', note: '说明',
}

const stageEl = document.getElementById('stage')
const worldEl = document.getElementById('world')
const nodesEl = document.getElementById('nodes')
const linksEl = document.getElementById('links')
const emptyEl = document.getElementById('empty')
const emptyTitle = document.getElementById('empty-title')
const emptyDetail = document.getElementById('empty-detail')
const emptyRetry = document.getElementById('empty-retry')
const subtitleEl = document.getElementById('subtitle')
const statsEl = document.getElementById('stats')
const searchEl = document.getElementById('search')
const autoEl = document.getElementById('auto')
const detailsEl = document.getElementById('details')
const detailsKind = document.getElementById('details-kind')
const detailsTitle = document.getElementById('details-title')
const detailsBadges = document.getElementById('details-badges')
const detailsBody = document.getElementById('details-body')
const detailsLink = document.getElementById('details-link')
const detailsToggle = document.getElementById('details-toggle')
const toastEl = document.getElementById('toast')
const zoomLabel = document.getElementById('zoom-label')

const measureCanvas = document.createElement('canvas')
const measureCtx = measureCanvas.getContext('2d')

const state = {
  graph: null,
  nodeById: new Map(),
  parentById: new Map(),
  expanded: new Set(),
  selectedId: null,
  filter: 'all',
  query: '',
  matches: null,
  zoom: 1,
  panX: 0,
  panY: 0,
  drag: null,
  layout: null,
  theme: localStorage.getItem('rcm:theme') === 'light' ? 'light' : 'dark',
  auto: localStorage.getItem('rcm:auto') !== '0',
  timer: null,
  firstLayout: true,
  etag: null,
}

let toastTimer = null

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function formatGenerated(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = value => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function fontFor(kind) {
  if (kind === 'root') return FONT_ROOT
  if (kind === 'branch') return FONT_BRANCH
  return FONT_LABEL
}

function lineHeightFor(kind) {
  if (kind === 'root') return 19
  if (kind === 'branch') return 18
  return 17
}

function showToast(text, duration = 3000) {
  toastEl.textContent = text
  toastEl.hidden = false
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastEl.hidden = true }, duration)
}

function debounce(fn, wait) {
  let timer = null
  return (...args) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn(...args), wait)
  }
}

/**
 * Greedy wrap by measured width. Returns at most the node's line budget.
 */
function wrapText(text, maxWidth, font, maxLines) {
  measureCtx.font = font
  const lines = []
  let line = ''
  for (const character of Array.from(String(text || ''))) {
    if (character === '\n') {
      lines.push(line)
      line = ''
      continue
    }
    const candidate = line + character
    if (line && measureCtx.measureText(candidate).width > maxWidth) {
      lines.push(line)
      line = character
    } else {
      line = candidate
    }
  }
  if (line || lines.length === 0) lines.push(line)
  if (lines.length > maxLines) {
    lines.length = maxLines
    const last = Array.from(lines[maxLines - 1])
    last.pop()
    lines[maxLines - 1] = `${last.join('')}…`
  }
  return lines
}

/* ------------------------------------------------------------------ */
/* graph indexing and expansion                                        */
/* ------------------------------------------------------------------ */

function indexGraph() {
  state.nodeById = new Map()
  state.parentById = new Map()
  const visit = (node, parentId) => {
    if (!node || typeof node.id !== 'string') return
    state.nodeById.set(node.id, node)
    if (parentId) state.parentById.set(node.id, parentId)
    for (const child of node.children ?? []) visit(child, node.id)
  }
  if (state.graph?.root) visit(state.graph.root, null)
}

function defaultExpanded(node) {
  if (!node.children?.length) return false
  return node.kind === 'root' || node.kind === 'branch' || node.kind === 'ticket'
}

function applyDefaultExpansion() {
  state.expanded = new Set()
  for (const [id, node] of state.nodeById) {
    if (defaultExpanded(node)) state.expanded.add(id)
  }
}

function reconcile() {
  const expanded = new Set()
  for (const id of state.expanded) if (state.nodeById.has(id)) expanded.add(id)
  state.expanded = expanded
  if (state.selectedId && !state.nodeById.has(state.selectedId)) {
    state.selectedId = null
    detailsEl.hidden = true
  }
}

function expandPath(id) {
  let current = state.parentById.get(id)
  while (current) {
    state.expanded.add(current)
    current = state.parentById.get(current)
  }
}

/* ------------------------------------------------------------------ */
/* visible nodes and layout                                            */
/* ------------------------------------------------------------------ */

function collectVisible() {
  const entries = []
  const root = state.graph.root
  const branches = (root.children ?? []).filter(branch => {
    if (state.filter === 'all') return true
    if (state.filter === 'runs') return branch.id === 'run-chains'
    return branch.id === 'workflow'
  })
  const virtualRoot = { ...root, children: branches }
  let truncated = false

  const visit = (node, depth, parentId, branch) => {
    if (entries.length >= MAX_VISIBLE_NODES) {
      truncated = true
      return
    }
    const branchOfNode = depth === 0
      ? null
      : (depth === 1 ? (node.id === 'run-chains' ? 'run' : (node.id === 'workflow' ? 'workflow' : null)) : branch)
    const kind = node.kind || 'note'
    const width = NODE_WIDTH[kind] ?? 220
    const maxLines = NODE_LINES[kind] ?? 3
    const lines = wrapText(node.label, width - 20, fontFor(kind), maxLines)
    const badges = node.detail?.badges ?? []
    const lineHeight = lineHeightFor(kind)
    const height = PAD_Y * 2 + lines.length * lineHeight + (badges.length ? BADGE_H : 0)
    entries.push({ node, depth, parentId, branch: branchOfNode, kind, width, height, lines, badges, lineHeight })
    if (!state.expanded.has(node.id)) return
    for (const child of node.children ?? []) visit(child, depth + 1, node.id, branchOfNode)
  }

  visit(virtualRoot, 0, null, null)
  return { entries, truncated }
}

function buildLayout(entries) {
  const byId = new Map(entries.map(entry => [entry.node.id, entry]))
  const childMap = new Map()
  for (const entry of entries) {
    if (!entry.parentId) continue
    if (!childMap.has(entry.parentId)) childMap.set(entry.parentId, [])
    childMap.get(entry.parentId).push(entry)
  }

  const levelWidths = []
  for (const entry of entries) {
    levelWidths[entry.depth] = Math.max(levelWidths[entry.depth] ?? 0, entry.width)
  }
  const levelX = []
  let cursorX = MARGIN
  for (let depth = 0; depth < levelWidths.length; depth += 1) {
    levelX[depth] = cursorX
    cursorX += (levelWidths[depth] ?? 0) + H_GAP
  }

  const heightCache = new Map()
  const subtreeHeight = entry => {
    if (heightCache.has(entry.node.id)) return heightCache.get(entry.node.id)
    let height = entry.height
    const children = childMap.get(entry.node.id) ?? []
    if (children.length) {
      let total = 0
      for (const child of children) total += subtreeHeight(child) + V_GAP
      total -= V_GAP
      height = Math.max(height, total)
    }
    heightCache.set(entry.node.id, height)
    return height
  }

  const positions = new Map()
  const place = (entry, top) => {
    const ownHeight = subtreeHeight(entry)
    const nodeTop = top + (ownHeight - entry.height) / 2
    positions.set(entry.node.id, { x: levelX[entry.depth] ?? MARGIN, y: MARGIN + nodeTop })
    const children = childMap.get(entry.node.id) ?? []
    if (!children.length) return
    let total = 0
    for (const child of children) total += subtreeHeight(child) + V_GAP
    total -= V_GAP
    let childTop = top + (ownHeight - total) / 2
    for (const child of children) {
      place(child, childTop)
      childTop += subtreeHeight(child) + V_GAP
    }
  }

  const root = entries.find(entry => !entry.parentId)
  if (root) place(root, 0)

  let maxRight = 0
  let maxBottom = 0
  for (const entry of entries) {
    const position = positions.get(entry.node.id)
    if (!position) continue
    maxRight = Math.max(maxRight, position.x + entry.width)
    maxBottom = Math.max(maxBottom, position.y + entry.height)
  }

  const edges = []
  for (const entry of entries) {
    if (!entry.parentId) continue
    const parent = byId.get(entry.parentId)
    const parentPosition = positions.get(entry.parentId)
    const position = positions.get(entry.node.id)
    if (!parent || !parentPosition || !position) continue
    edges.push({
      branch: entry.branch,
      fromX: parentPosition.x + parent.width,
      fromY: parentPosition.y + parent.height / 2,
      toX: position.x,
      toY: position.y + entry.height / 2,
    })
  }

  return {
    entries,
    positions,
    edges,
    width: maxRight + MARGIN,
    height: maxBottom + MARGIN,
  }
}

/* ------------------------------------------------------------------ */
/* rendering                                                           */
/* ------------------------------------------------------------------ */

function render() {
  if (!state.graph?.root) return
  const { entries, truncated } = collectVisible()
  const layout = buildLayout(entries)
  state.layout = layout
  state.truncated = truncated

  worldEl.style.width = `${layout.width}px`
  worldEl.style.height = `${layout.height}px`

  const fragment = document.createDocumentFragment()
  for (const entry of layout.entries) {
    const node = entry.node
    const position = layout.positions.get(node.id)
    if (!position) continue
    const element = document.createElement('div')
    element.className = `node kind-${entry.kind}`
    element.dataset.id = node.id
    element.style.left = `${position.x}px`
    element.style.top = `${position.y}px`
    element.style.width = `${entry.width}px`
    element.style.height = `${entry.height}px`
    element.tabIndex = 0
    element.title = node.label
    element.setAttribute('role', 'treeitem')
    const hasChildren = (node.children?.length ?? 0) > 0
    if (hasChildren) element.setAttribute('aria-expanded', String(state.expanded.has(node.id)))
    if (state.selectedId === node.id) element.classList.add('is-selected')
    if (state.matches) element.classList.add(state.matches.has(node.id) ? 'is-match' : 'is-dimmed')
    if (hasChildren && !state.expanded.has(node.id)) element.classList.add('is-collapsed')

    const label = document.createElement('span')
    label.className = 'node-label'
    label.textContent = entry.lines.join('\n')
    element.append(label)

    if (entry.badges.length) {
      const badges = document.createElement('span')
      badges.className = 'node-badges'
      for (const badge of entry.badges) {
        const chip = document.createElement('span')
        chip.className = `badge tone-${badge.tone ?? 'muted'}`
        chip.textContent = badge.text ?? ''
        badges.append(chip)
      }
      element.append(badges)
    }

    if (hasChildren) {
      const caret = document.createElement('span')
      caret.className = 'node-caret'
      caret.textContent = state.expanded.has(node.id) ? '▾' : `▸${node.children.length}`
      element.append(caret)
    }

    fragment.append(element)
  }
  nodesEl.replaceChildren(fragment)

  const svgParts = []
  for (const edge of layout.edges) {
    const midX = (edge.fromX + edge.toX) / 2
    const className = edge.branch === 'run' ? 'edge is-run' : (edge.branch === 'workflow' ? 'edge is-workflow' : 'edge')
    svgParts.push(`<path class="${className}" d="M ${edge.fromX} ${edge.fromY} C ${midX} ${edge.fromY}, ${midX} ${edge.toY}, ${edge.toX} ${edge.toY}"/>`)
  }
  linksEl.setAttribute('width', String(layout.width))
  linksEl.setAttribute('height', String(layout.height))
  linksEl.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`)
  linksEl.innerHTML = svgParts.join('')

  applyTransform()
  updateHeader()
  if (state.selectedId) renderDetails()
}

function applyTransform() {
  worldEl.style.transform = `translate3d(${state.panX}px, ${state.panY}px, 0) scale(${state.zoom})`
  zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`
}

function fitToView() {
  if (!state.layout) return
  const stage = stageEl.getBoundingClientRect()
  if (!stage.width || !stage.height) return
  const zoom = clamp(
    Math.min((stage.width - 32) / state.layout.width, (stage.height - 32) / state.layout.height),
    0.12,
    1.35,
  )
  state.zoom = zoom
  state.panX = (stage.width - state.layout.width * zoom) / 2
  state.panY = (stage.height - state.layout.height * zoom) / 2
  applyTransform()
}

function focusNode(id, zoom = null) {
  if (!state.layout) return
  const entry = state.layout.entries.find(item => item.node.id === id)
  const position = state.layout.positions.get(id)
  if (!entry || !position) return
  const stage = stageEl.getBoundingClientRect()
  state.zoom = zoom === null ? clamp(Math.max(state.zoom, 0.9), 0.12, 2.6) : clamp(zoom, 0.12, 2.6)
  const panel = detailsEl.hidden ? 0 : Math.min(360, stage.width * 0.38)
  const available = Math.max(320, stage.width - panel)
  state.panX = available / 2 - (position.x + entry.width / 2) * state.zoom
  state.panY = stage.height / 2 - (position.y + entry.height / 2) * state.zoom
  applyTransform()
}

function updateHeader() {
  if (!state.graph) return
  const stats = state.graph.stats ?? {}
  const chips = [
    ['会话', `${stats.sessions ?? 0}${stats.totalSessions ? `/${stats.totalSessions}` : ''}`],
    ['轮次', String(stats.turns ?? 0)],
    ['步骤', String(stats.steps ?? 0)],
    ['工具调用', String(stats.toolCalls ?? 0)],
    ['工单', String(stats.tickets ?? 0)],
  ]
  statsEl.replaceChildren()
  for (const [label, value] of chips) {
    const chip = document.createElement('span')
    chip.className = 'stat'
    const strong = document.createElement('b')
    strong.textContent = value
    chip.append(strong, document.createTextNode(label))
    statsEl.append(chip)
  }
  const warnings = state.graph.warnings ?? []
  if (warnings.length) {
    const chip = document.createElement('span')
    chip.className = 'stat is-warn'
    chip.title = warnings.join('\n')
    chip.textContent = `⚠ ${warnings.length} 条提示`
    statsEl.append(chip)
  }

  const parts = []
  if (EMBEDDED_GRAPH) parts.push(EMBEDDED_MODE === 'demo' ? '演示数据' : '本地快照')
  if (state.graph.generatedAt) parts.push(`生成于 ${formatGenerated(state.graph.generatedAt)}`)
  parts.push('只读本地 ~/.dsh 数据')
  if (state.query && state.matches) parts.push(`搜索「${state.query}」：${state.matches.size} 个匹配`)
  subtitleEl.textContent = parts.join(' · ')
}

/* ------------------------------------------------------------------ */
/* details panel                                                       */
/* ------------------------------------------------------------------ */

function safeLink(url) {
  try {
    const parsed = new URL(url, location.href)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href
  } catch {
    // Ignore malformed links.
  }
  return ''
}

function renderDetails() {
  const node = state.selectedId ? state.nodeById.get(state.selectedId) : null
  if (!node) {
    detailsEl.hidden = true
    return
  }
  const detail = node.detail ?? {}
  detailsKind.textContent = KIND_NAMES[node.kind] ?? node.kind ?? ''
  detailsTitle.textContent = detail.title || node.label
  detailsBadges.replaceChildren()
  for (const badge of detail.badges ?? []) {
    const chip = document.createElement('span')
    chip.className = `badge tone-${badge.tone ?? 'muted'}`
    chip.textContent = badge.text ?? ''
    detailsBadges.append(chip)
  }
  detailsBody.replaceChildren()
  for (const line of detail.lines ?? []) {
    const text = String(line)
    const match = /^([^：:]{1,12})[：:]\s*([\s\S]*)$/u.exec(text)
    const row = document.createElement('div')
    row.className = 'details-row'
    if (match && match[2] !== '') {
      const term = document.createElement('dt')
      term.textContent = match[1]
      const value = document.createElement('dd')
      value.textContent = match[2]
      row.append(term, value)
    } else {
      const paragraph = document.createElement('p')
      paragraph.textContent = text
      row.append(paragraph)
    }
    detailsBody.append(row)
  }
  const link = detail.link?.url ? safeLink(detail.link.url) : ''
  if (link) {
    detailsLink.href = link
    detailsLink.textContent = detail.link.label ? `${detail.link.label} ↗` : '打开链接 ↗'
    detailsLink.hidden = false
  } else {
    detailsLink.hidden = true
    detailsLink.removeAttribute('href')
  }
  detailsToggle.textContent = (node.children?.length ?? 0) > 0
    ? (state.expanded.has(node.id) ? '收起子节点' : '展开子节点')
    : '没有子节点'
  detailsToggle.disabled = !(node.children?.length)
  detailsEl.hidden = false
}

/* ------------------------------------------------------------------ */
/* selection, expansion, search                                        */
/* ------------------------------------------------------------------ */

function selectNode(id) {
  state.selectedId = id
  renderDetails()
  for (const element of nodesEl.children) {
    element.classList.toggle('is-selected', element.dataset.id === id)
  }
}

function toggleNode(id) {
  const node = state.nodeById.get(id)
  if (!node?.children?.length) return
  if (state.expanded.has(id)) state.expanded.delete(id)
  else state.expanded.add(id)
  render()
}

function activateNode(id) {
  selectNode(id)
  toggleNode(id)
}

function computeMatches(query) {
  const needle = query.toLowerCase()
  const matches = new Set()
  for (const [id, node] of state.nodeById) {
    const detail = node.detail ?? {}
    const haystack = `${node.label ?? ''}\n${detail.title ?? ''}\n${(detail.lines ?? []).join('\n')}`.toLowerCase()
    if (haystack.includes(needle)) matches.add(id)
  }
  return matches
}

function applySearch() {
  const query = state.query
  if (!query) {
    state.matches = null
    render()
    return
  }
  const matches = computeMatches(query)
  state.matches = matches
  let expanded = 0
  for (const id of matches) {
    if (expanded >= MAX_MATCH_EXPAND) break
    expandPath(id)
    expanded += 1
  }
  render()
}

function expandOneLevel() {
  const parents = new Set(state.expanded)
  let added = 0
  for (const [id, node] of state.nodeById) {
    if (!node.children?.length) continue
    if (state.expanded.has(id)) continue
    const parent = state.parentById.get(id)
    if (!parent || !parents.has(parent)) continue
    state.expanded.add(id)
    added += 1
  }
  if (added === 0) showToast('已经是可见的最深一层了')
  render()
}

function collapseAll() {
  state.expanded = new Set(['root'])
  render()
  fitToView()
}

/* ------------------------------------------------------------------ */
/* data loading                                                        */
/* ------------------------------------------------------------------ */

function setGraph(graph) {
  state.graph = graph
  indexGraph()
  if (!state.firstLayout || state.expanded.size === 0) {
    applyDefaultExpansion()
  }
  state.firstLayout = false
  reconcile()
  emptyEl.hidden = true
  render()
  const refreshMs = graph.config?.refreshMs ?? 10000
  scheduleAutoRefresh(refreshMs)
  if ((graph.warnings ?? []).length) {
    showToast(`数据读取提示：${graph.warnings.join('；')}`, 6000)
  }
}

async function fetchGraph(force) {
  if (EMBEDDED_GRAPH) return EMBEDDED_GRAPH
  const headers = { accept: 'application/json' }
  if (!force && state.etag) headers['if-none-match'] = state.etag
  const response = await fetch(`./api/graph${force ? '?refresh=1' : ''}`, {
    cache: 'no-store',
    headers,
  })
  if (response.status === 304) return null
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  state.etag = response.headers.get('etag')
  return response.json()
}

async function refreshGraph(force) {
  const previousGeneratedAt = state.graph?.generatedAt
  const graph = await fetchGraph(force)
  if (!graph) return false
  const changed = graph.generatedAt !== previousGeneratedAt
  state.graph = graph
  indexGraph()
  reconcile()
  if (changed) {
    render()
    if (EMBEDDED_GRAPH) showToast('快照页面不支持刷新')
    else showToast(`已更新 · ${formatGenerated(graph.generatedAt)}`, 1800)
  } else {
    updateHeader()
  }
  return changed
}

function scheduleAutoRefresh(refreshMs) {
  if (state.timer) clearInterval(state.timer)
  if (EMBEDDED_GRAPH) return
  if (!state.auto) return
  state.timer = setInterval(() => {
    if (document.hidden) return
    refreshGraph(false).catch(() => { /* keep the last good graph */ })
  }, Math.max(4000, refreshMs))
}

function showError(error) {
  emptyTitle.textContent = '无法读取思维导图'
  emptyDetail.textContent = error instanceof Error ? error.message : String(error)
  emptyEl.hidden = false
}

/* ------------------------------------------------------------------ */
/* deep links                                                          */
/* ------------------------------------------------------------------ */

function applyDeepLinks() {
  const params = new URLSearchParams(location.search)
  const filter = params.get('filter')
  if (filter === 'runs' || filter === 'workflow' || filter === 'all') {
    state.filter = filter
    for (const chip of document.querySelectorAll('.chip')) {
      chip.classList.toggle('is-active', chip.dataset.filter === filter)
    }
  }
  const expand = params.get('expand')
  if (expand) {
    for (const id of expand.split(',')) {
      if (state.nodeById.has(id)) state.expanded.add(id)
    }
  }
  const select = params.get('select')
  if (select && state.nodeById.has(select)) {
    state.selectedId = select
    expandPath(select)
  }
}

/* ------------------------------------------------------------------ */
/* controls                                                            */
/* ------------------------------------------------------------------ */

function zoomAt(clientX, clientY, factor) {
  const stage = stageEl.getBoundingClientRect()
  const localX = (clientX - stage.left - state.panX) / state.zoom
  const localY = (clientY - stage.top - state.panY) / state.zoom
  const zoom = clamp(state.zoom * factor, 0.12, 2.6)
  state.panX = clientX - stage.left - localX * zoom
  state.panY = clientY - stage.top - localY * zoom
  state.zoom = zoom
  applyTransform()
}

function bindControls() {
  document.documentElement.dataset.theme = state.theme
  autoEl.checked = state.auto
  if (EMBEDDED_GRAPH) {
    autoEl.checked = false
    autoEl.closest('.live').hidden = true
    document.getElementById('btn-refresh').hidden = true
  }

  document.getElementById('btn-fit').addEventListener('click', fitToView)
  document.getElementById('btn-expand').addEventListener('click', expandOneLevel)
  document.getElementById('btn-collapse').addEventListener('click', collapseAll)
  document.getElementById('btn-theme').addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = state.theme
    localStorage.setItem('rcm:theme', state.theme)
  })
  document.getElementById('btn-refresh').addEventListener('click', () => {
    refreshGraph(true).catch(error => showToast(`刷新失败：${error.message}`, 4000))
  })
  document.getElementById('zoom-in').addEventListener('click', () => {
    const stage = stageEl.getBoundingClientRect()
    zoomAt(stage.left + stage.width / 2, stage.top + stage.height / 2, 1.2)
  })
  document.getElementById('zoom-out').addEventListener('click', () => {
    const stage = stageEl.getBoundingClientRect()
    zoomAt(stage.left + stage.width / 2, stage.top + stage.height / 2, 1 / 1.2)
  })

  autoEl.addEventListener('change', () => {
    state.auto = autoEl.checked
    localStorage.setItem('rcm:auto', state.auto ? '1' : '0')
    scheduleAutoRefresh(state.graph?.config?.refreshMs ?? 10000)
    showToast(state.auto ? '自动刷新已开启' : '自动刷新已暂停')
  })

  for (const chip of document.querySelectorAll('.chip')) {
    chip.addEventListener('click', () => {
      state.filter = chip.dataset.filter
      for (const other of document.querySelectorAll('.chip')) other.classList.toggle('is-active', other === chip)
      render()
      fitToView()
    })
  }

  const onSearch = debounce(() => {
    state.query = searchEl.value.trim()
    applySearch()
  }, 140)
  searchEl.addEventListener('input', onSearch)
  searchEl.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      searchEl.value = ''
      state.query = ''
      applySearch()
      searchEl.blur()
    }
  })

  nodesEl.addEventListener('click', event => {
    const element = event.target.closest('.node')
    if (!element) return
    activateNode(element.dataset.id)
  })
  nodesEl.addEventListener('dblclick', event => {
    const element = event.target.closest('.node')
    if (!element) return
    focusNode(element.dataset.id)
  })
  nodesEl.addEventListener('keydown', event => {
    const element = event.target.closest('.node')
    if (!element) return
    const id = element.dataset.id
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      activateNode(id)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      if (!state.expanded.has(id)) {
        state.expanded.add(id)
        render()
      }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      if (state.expanded.has(id)) {
        state.expanded.delete(id)
        render()
      }
    }
  })

  detailsToggle.addEventListener('click', () => {
    if (state.selectedId) toggleNode(state.selectedId)
  })
  document.getElementById('details-focus').addEventListener('click', () => {
    if (state.selectedId) {
      expandPath(state.selectedId)
      if (!state.expanded.has(state.selectedId)) state.expanded.add(state.selectedId)
      render()
      focusNode(state.selectedId)
    }
  })
  document.getElementById('details-close').addEventListener('click', () => {
    detailsEl.hidden = true
    state.selectedId = null
    for (const element of nodesEl.children) element.classList.remove('is-selected')
  })

  emptyRetry.addEventListener('click', () => {
    refreshGraph(true).catch(showError)
  })

  stageEl.addEventListener('pointerdown', event => {
    if (event.button !== 0) return
    if (event.target.closest('.node') || event.target.closest('.details') || event.target.closest('.zoom')) return
    state.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      panX: state.panX,
      panY: state.panY,
    }
    stageEl.setPointerCapture(event.pointerId)
    stageEl.classList.add('is-dragging')
  })
  stageEl.addEventListener('pointermove', event => {
    if (!state.drag || state.drag.pointerId !== event.pointerId) return
    state.panX = state.drag.panX + (event.clientX - state.drag.startX)
    state.panY = state.drag.panY + (event.clientY - state.drag.startY)
    applyTransform()
  })
  const endDrag = event => {
    if (!state.drag || state.drag.pointerId !== event.pointerId) return
    state.drag = null
    stageEl.classList.remove('is-dragging')
  }
  stageEl.addEventListener('pointerup', endDrag)
  stageEl.addEventListener('pointercancel', endDrag)

  stageEl.addEventListener('wheel', event => {
    event.preventDefault()
    zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0015))
  }, { passive: false })

  document.addEventListener('keydown', event => {
    if (event.target instanceof HTMLInputElement) return
    if (event.key === '/') {
      event.preventDefault()
      searchEl.focus()
    } else if (event.key === '0') {
      fitToView()
    } else if (event.key === '+' || event.key === '=') {
      const stage = stageEl.getBoundingClientRect()
      zoomAt(stage.left + stage.width / 2, stage.top + stage.height / 2, 1.2)
    } else if (event.key === '-') {
      const stage = stageEl.getBoundingClientRect()
      zoomAt(stage.left + stage.width / 2, stage.top + stage.height / 2, 1 / 1.2)
    }
  })

  window.addEventListener('resize', () => { applyTransform() })
}

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

async function init() {
  bindControls()
  try {
    if (EMBEDDED_GRAPH) {
      setGraph(EMBEDDED_GRAPH)
    } else {
      const graph = await fetchGraph(true)
      setGraph(graph)
    }
    applyDeepLinks()
    if (state.selectedId) {
      render()
      focusNode(state.selectedId, 0.8)
    } else {
      render()
      fitToView()
    }
    if (state.truncated) {
      showToast(`节点过多，已显示前 ${MAX_VISIBLE_NODES} 个；请收起部分分支或使用搜索。`, 6000)
    }
  } catch (error) {
    showError(error)
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init)
else init()
