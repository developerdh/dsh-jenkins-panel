/**
 * 构建日志子视图（接口文档 §5 build.log / build.log.stream 契约）
 *
 * - 阶段派生（`phaseOf`）：排队中空态；构建中默认 tail 实时跟随；已结束直接进入分页模式
 *   （默认末页、滚到底部，不启动跟随探针）。
 * - 分页从末尾向前每 200 行切页：末页（`LAST_PAGE_ANCHOR`）用 tail=200，其余页用 start/limit；
 *   上一页从 `max(0, start-200)` 起取到当前起点（首页不足 200 行时按剩余行数截断，不重叠），
 *   下一页从当前窗口末尾（`start + lines.length`）取 200 行；首页可能不足 200 行。
 *   导航以当前窗口与快照 totalLines 判定边界，禁用态由纯函数给出。
 * - 滚动定位：末页/上一页/回到最后 → 底部；下一页 → 顶部；`回到最后` 已在末页且位于底部时禁用。
 * - 构建中 tail 保留自动跟随与分段；切分页即暂停跟随（不追加）；`实时查看` 切回 tail 并恢复追加。
 * - 自动跟随：`build.log.stream` progressiveText（1.5s 轮询）；探针取 X-Text-Size（start=huge 只取头部），
 *   字节游标保存在 ref——隐藏/切走暂停但保留游标，恢复后从游标续传补齐；刷新或实时查看重载尾部时
 *   重置游标并以新快照整体替换，避免重复堆叠；追加经 `appendLogChunk` 同步更新总行数。
 * - 右下角双半透明悬浮按钮：`↑` 回到顶部（scrollTop > 24）、`↓` 回到底部（距底部 > 24），
 *   仅在可滚动时按条件显示；只滚动当前内容，不切换视图/不恢复跟随；构建中 tail 下用户上滚
 *   或点 `↑` 离开底部后暂停自动吸底（不改 followOn），回到底部附近后恢复吸底。
 * - 复制：navigator.clipboard 整段复制（失败静默）；失败高亮：[ERROR]/error 行标红
 *   （`.jenkins_logErr`），行号 `.jenkins_logLn`；时间戳经 `localizeLogTimestamp` 转本地时区。
 *
 * 纯函数（阶段、分页窗口、滚动按钮、追加计数、请求契约）均导出可单测。
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import { fetchBuildLog, fetchProgressiveLog, isNotFoundError, type LogOutput } from '../api.js'
import { localizeLogTimestamp } from './log-time.js'

/** 尾部分页页大小（验收：tail 默认尾部 200 行） */
export const LOG_PAGE_SIZE = 200
/** 滚动距边缘超过该阈值才显示对应悬浮按钮，避免轻微滚动时闪烁 */
export const SCROLL_EDGE_THRESHOLD = 24
/** 分页模式末页哨兵：以最新尾部快照加载，落地后再推导具体 start */
export const LAST_PAGE_ANCHOR = -1

/** 自动跟随轮询间隔（契约 1~2s） */
const FOLLOW_INTERVAL_MS = 1500
/** 探针用超大 start：仅取 X-Text-Size 头部（nextStart = 当前日志总字节），不下载内容 */
const PROBE_START = Number.MAX_SAFE_INTEGER

export type LogPhase = 'queued' | 'running' | 'ended'
export type LogViewMode =
  | { kind: 'tail' }
  | { kind: 'page'; start: number; limit?: number }
export type ScrollEdge = 'top' | 'bottom'
export interface ScrollMetrics {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
}

/** 构建阶段（纯函数）：排队 > 构建中 > 已结束 */
export function phaseOf(queued: boolean, building: boolean): LogPhase {
  if (queued) return 'queued'
  return building ? 'running' : 'ended'
}

/**
 * 滚动悬浮按钮显隐（纯函数）：不可滚动时都不显示；`top` 在 scrollTop > 24 时显示，
 * `bottom` 在距底部 > 24px 时显示。
 */
export function shouldShowScrollButton(metrics: ScrollMetrics, edge: ScrollEdge): boolean {
  const { scrollTop, clientHeight, scrollHeight } = metrics
  if (scrollHeight - clientHeight <= 0) return false
  if (edge === 'top') return scrollTop > SCROLL_EDGE_THRESHOLD
  return scrollHeight - scrollTop - clientHeight > SCROLL_EDGE_THRESHOLD
}

/** 当前是否贴近底部（纯函数）：不可滚动视为贴近底部 */
export function isNearLogBottom(metrics: ScrollMetrics): boolean {
  return metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop <= SCROLL_EDGE_THRESHOLD
}

/**
 * 增量输出落地时是否自动吸底（纯函数）：跟随开关开 **且** 当前贴近底部（stickToBottom）。
 * 用户上滚或点击 `↑` 离开底部后仅暂停吸底，不关闭 followOn、不打断流式追加，避免把用户强行拉回底部。
 */
export function shouldStickOnAppend(followOn: boolean, stickToBottom: boolean): boolean {
  return followOn && stickToBottom
}

/**
 * 是否实际处于跟随（纯函数）：跟随开关开 **且** 流式接口未报告结束。
 * 仅构建中 tail 视图会消费；`streamMoreData = null`（尚未探测）按进行中处理，
 * false = 构建已结束（探针/续传 moreData=false），此时即使按钮为「开」也不再声称进行中。
 */
export function isFollowing(followOn: boolean, streamMoreData: boolean | null | undefined): boolean {
  return followOn && streamMoreData !== false
}

/** 日志请求契约（纯函数）：末页/tail 必带 tail；具体页必带 start+limit（红线：禁全量） */
export function logQueryFor(
  mode: LogViewMode,
  opts: { buildNumber?: number; pageSize?: number } = {},
): { buildNumber?: number; tail?: number; start?: number; limit?: number } {
  const pageSize = opts.pageSize ?? LOG_PAGE_SIZE
  if (mode.kind === 'page' && mode.start !== LAST_PAGE_ANCHOR) {
    return { buildNumber: opts.buildNumber, start: mode.start, limit: mode.limit ?? pageSize }
  }
  return { buildNumber: opts.buildNumber, tail: pageSize }
}

/** 末页窗口起点（纯函数）：totalLines 中取尾部 lineCount 行后的 0 基 start */
export function lastPageStart(totalLines: number, lineCount: number): number {
  return Math.max(0, totalLines - lineCount)
}

/** 上一页起点（纯函数）：从当前窗口向前取一页为 0 时即首页 */
export function prevPageStart(start: number, pageSize = LOG_PAGE_SIZE): number {
  return Math.max(0, start - pageSize)
}

/**
 * 上一页行数（纯函数）：上一页起点到当前窗口起点之间的行数，首页不足 200 行时按剩余行数截断
 * （避免首页多取内容与当前页重叠，如总 847 行从第 48–247 行翻上一页应为第 1–47 行）。
 */
export function prevPageLimit(start: number, pageSize = LOG_PAGE_SIZE): number {
  return Math.min(pageSize, Math.max(0, start))
}

/** 下一页起点（纯函数）：当前窗口末尾（start + 当前行数） */
export function nextPageStart(start: number, lineCount: number): number {
  return start + lineCount
}

/** 是否可翻上一页（纯函数） */
export function canPrevPage(start: number): boolean {
  return start > 0
}

/** 是否可翻下一页（纯函数）：已达快照总行数时禁用 */
export function canNextPage(start: number, lineCount: number, totalLines: number): boolean {
  return lineCount > 0 && start + lineCount < totalLines
}

/** 当前窗口是否已是最后一页（纯函数） */
export function isLastPage(start: number, lineCount: number, totalLines: number): boolean {
  return lineCount <= 0 || start + lineCount >= totalLines
}

/** 分页提示文案（纯函数）：行范围，不展示页码/总页数 */
export function pageRangeText(start: number, lineCount: number, totalLines: number): string {
  if (lineCount <= 0) return `共 ${totalLines} 行`
  return `第 ${start + 1}–${start + lineCount} 行 / 共 ${totalLines} 行`
}

/**
 * 当前应展示的视图（纯函数）：视图切换后新数据未落地前，仍按旧视图渲染旧快照，
 * 避免用新页边界（如首页 start=0）去解释旧内容而产生「先显示 1–200 再变 1–47」的跳变。
 */
export function displayedLogView(
  current: LogViewMode,
  loadedKey: string | null,
  currentKey: string,
  loadedView: LogViewMode | null,
): LogViewMode {
  return loadedKey !== currentKey && loadedView ? loadedView : current
}

/** 剥离路由追加的分页提示后缀（`\n…（日志共 N 行…）`），面板有独立 note 不渲染进日志 */
export function stripLogHint(log: string): string {
  const mark = '\n…（日志共'
  const idx = log.lastIndexOf(mark)
  if (idx >= 0) return log.slice(0, idx)
  if (log.startsWith('…（日志共')) return ''
  return log
}

/** 日志文本 → 展示行（剥离分页提示与末尾换行产生的空串，与 getBuildLog 行数口径一致） */
export function splitLogLines(log: string): string[] {
  const stripped = stripLogHint(log)
  if (stripped === '') return []
  const lines = stripped.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** 日志文本行数口径（与 splitLogLines / getBuildLog 一致）：末尾换行不额外计一行 */
function countLogLines(text: string): number {
  if (text === '') return 0
  const newlines = (text.match(/\n/g) ?? []).length
  return newlines + (text.endsWith('\n') ? 0 : 1)
}

/** 增量追加选项：continuing=true 表示紧接上一段字节流（可能同行续写，不得补换行） */
export interface AppendChunkOptions {
  continuing?: boolean
}

/**
 * 增量追加日志块（纯函数）：剥离旧快照可能带的分页提示后拼接；
 * progressiveText 是连续字节切片，同一行可跨块，故连续块不得补换行（continuing=true），
 * 仅在快照行尾与首块之间按需补一次分隔。行数按拼接后的完整文本差值计算，
 * 保证行号与 totalLines 提示连续准确（同行续写不新增行）。
 */
export function appendLogChunk(prev: LogOutput, chunk: string, options: AppendChunkOptions = {}): LogOutput {
  if (!chunk) return prev
  const base = stripLogHint(prev.log)
  const needSep = !options.continuing && base !== '' && !base.endsWith('\n') && !chunk.startsWith('\n')
  const sep = needSep ? '\n' : ''
  const combined = base + sep + chunk
  const added = countLogLines(combined) - countLogLines(base)
  return { ...prev, log: combined, totalLines: prev.totalLines + Math.max(0, added) }
}

/** [ERROR]/error 行 → 失败高亮（纯函数，可单测） */
export function isErrorLine(line: string): boolean {
  return /\[ERROR\]|error/i.test(line)
}

export interface BuildLogViewProps {
  connection: string
  jobName: string
  /** 0/排队中 → empty；undefined = 最新构建 */
  buildNumber?: number
  queued: boolean
  /** 构建中（由 BuildDetailView 的 deriveState 传入；终态直接走分页） */
  building: boolean
  sessionId?: string
  /** 面板是否可见（官方右侧栏展开且本页签激活；由宿主注入，替代原 panelStore.isVisible） */
  visible: boolean
  /** 构建 URL（build.status 的 url，如 …/job/…/1061/；缺省则「完整日志」链接不显示） */
  buildUrl?: string
  /**
   * 取数失败时的替换错误信息（构建详情在「记录失效」时下传归因说明 + 删除链接）；
   * 缺省按原样展示 `加载失败：<error>`。
   */
  errorNotice?: ReactNode
}

export function BuildLogView({
  connection,
  jobName,
  buildNumber,
  queued,
  building,
  sessionId,
  visible,
  buildUrl,
  errorNotice,
}: BuildLogViewProps) {
  const phase = phaseOf(queued, building)
  const [output, setOutput] = useState<LogOutput | null>(null)
  const [view, setView] = useState<LogViewMode>(() =>
    phase === 'ended' ? { kind: 'page', start: LAST_PAGE_ANCHOR } : { kind: 'tail' },
  )
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  // 自动跟随默认开（仅构建中 tail 生效）；终态不渲染开关也不启动探针
  const [followOn, setFollowOn] = useState(true)
  // 流式接口最近一次 moreData（null = 尚未探测）：note 文案据实展示
  const [streamMoreData, setStreamMoreData] = useState<boolean | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scrollBtns, setScrollBtns] = useState<{ up: boolean; down: boolean }>({ up: false, down: false })
  const logRef = useRef<HTMLPreElement | null>(null)
  /** 流式字节游标（null = 尚未探测）：隐藏暂停时保留，恢复后从游标续传补齐 */
  const streamCursorRef = useRef<number | null>(null)
  /** 当前游标对应的原始流是否停在半行（true = 下一块紧接同一行续写，不补换行） */
  const snapshotMidLineRef = useRef(false)
  /** 本轮游标链是否已追加过内容（后续块与上一块字节连续，始终按同行/连续处理） */
  const streamChunkActiveRef = useRef(false)
  /** 下一次输出落地后的滚动锚点（null = 无待应用锚点） */
  const pendingAnchorRef = useRef<'top' | 'bottom' | null>(phase === 'queued' ? null : 'bottom')
  /** 当前 output 对应的视图键（用于避免视图切换瞬间把旧内容按新锚点滚动） */
  const loadedKeyRef = useRef<string | null>(null)
  /** 当前 output 对应的视图参数（切换加载期间沿用旧视图解释旧内容） */
  const loadedViewRef = useRef<LogViewMode | null>(null)
  /** 是否贴近底部（驱动自动吸底；用户上滚/点 ↑ 离开时暂停吸底但不改 followOn） */
  const stickToBottomRef = useRef(true)
  /** 平滑回顶途中抑制 onScroll 把吸底状态改回 true（起始几帧仍可能处于底部 24px 阈值内） */
  const suppressStickRef = useRef(false)

  const viewKey =
    view.kind === 'tail' ? 'tail' : `page:${view.start}:${view.limit ?? LOG_PAGE_SIZE}`

  // 阶段跃迁：构建结束（或排队转终态）→ 结束即默认末页分页并滚底；若已在分页则保持当前页
  const prevPhaseRef = useRef<LogPhase>(phase)
  useEffect(() => {
    const prev = prevPhaseRef.current
    prevPhaseRef.current = phase
    if (phase === prev) return
    if (phase === 'ended') {
      pendingAnchorRef.current = 'bottom'
      setView((v) => (v.kind === 'tail' ? { kind: 'page', start: LAST_PAGE_ANCHOR } : v))
      setScrollBtns({ up: false, down: false })
    } else if (phase === 'running' && prev === 'queued') {
      pendingAnchorRef.current = 'bottom'
    }
  }, [phase])

  // 加载当前视图切片（tail 或具体页；末页锚点同样走 tail 快照）。仅 queued 时跳过。
  useEffect(() => {
    if (queued) return
    let cancelled = false
    setError(null)
    setLoading(true)
    const key = viewKey
    const requestView = view
    fetchBuildLog(connection, jobName, logQueryFor(requestView, { buildNumber }), { sessionId })
      .then((out) => {
        if (cancelled) return
        loadedKeyRef.current = key
        loadedViewRef.current = requestView
        setOutput(out)
        setLoading(false)
      })
      .catch((err) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [view, viewKey, reload, connection, jobName, buildNumber, sessionId, queued])

  // 自动跟随：仅构建中 tail、可见、开关开且当前快照已载入；切走/隐藏/加载中即停（保留游标）
  const followActive = phase === 'running' && view.kind === 'tail' && visible && followOn && !loading
  useEffect(() => {
    if (!followActive) return
    let cancelled = false
    let timer: number | undefined

    const tick = async () => {
      if (cancelled) return
      try {
        if (streamCursorRef.current === null) {
          // 探针：huge start 只拿头部（X-Text-Size），避免全量重拉
          const probe = await fetchProgressiveLog(connection, jobName, buildNumber, PROBE_START, { sessionId })
          if (cancelled) return
          setStreamMoreData(probe.moreData)
          if (!probe.moreData) {
            setFollowOn(false)
            return
          }
          // 取原始流最后一个字节判断是否停在半行：progressiveText 是连续字节切片，
          // 快照 log 由行 join 生成丢了末尾换行，只有原始流末字节能区分「整行结束」与「同行续写」
          let lastByteNewline = true
          if (probe.nextStart > 0) {
            const tail = await fetchProgressiveLog(connection, jobName, buildNumber, probe.nextStart - 1, { sessionId })
            if (cancelled) return
            lastByteNewline = tail.text.endsWith('\n')
          }
          snapshotMidLineRef.current = !lastByteNewline
          streamChunkActiveRef.current = false
          streamCursorRef.current = probe.nextStart
        }
        const res = await fetchProgressiveLog(connection, jobName, buildNumber, streamCursorRef.current, { sessionId })
        if (cancelled) return
        setStreamMoreData(res.moreData)
        if (res.text) {
          const continuing = streamChunkActiveRef.current || snapshotMidLineRef.current
          setOutput((prev) => (prev ? appendLogChunk(prev, res.text, { continuing }) : prev))
          streamChunkActiveRef.current = true
        }
        streamCursorRef.current = res.nextStart
        if (!res.moreData) {
          setFollowOn(false)
          return
        }
      } catch {
        // 瞬时错误：保留游标，下一轮重试（探针失败时游标仍为 null，下轮重探）
      }
      if (!cancelled) timer = window.setTimeout(tick, FOLLOW_INTERVAL_MS)
    }
    void tick()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [followActive, connection, jobName, buildNumber, sessionId])

  const lines = output ? splitLogLines(output.log) : []
  const totalLines = output?.totalLines ?? 0
  const activeView = displayedLogView(view, loadedKeyRef.current, viewKey, loadedViewRef.current)
  const pageStart =
    activeView.kind === 'page'
      ? activeView.start === LAST_PAGE_ANCHOR
        ? lastPageStart(totalLines, lines.length)
        : activeView.start
      : 0

  const syncScrollButtons = (el: HTMLElement) => {
    const metrics: ScrollMetrics = {
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }
    const up = shouldShowScrollButton(metrics, 'top')
    const down = shouldShowScrollButton(metrics, 'bottom')
    setScrollBtns((prev) => (prev.up === up && prev.down === down ? prev : { up, down }))
  }

  // 输出/视图落地后应用滚动锚点；构建中 tail 跟随开且贴近底部时吸底；同步悬浮按钮显隐
  useEffect(() => {
    const el = logRef.current
    if (!el || !output) return
    if (loadedKeyRef.current !== viewKey || loading) return
    const anchor = pendingAnchorRef.current
    if (anchor) {
      pendingAnchorRef.current = null
      if (anchor === 'bottom') stickToBottomRef.current = true
      el.scrollTop = anchor === 'bottom' ? el.scrollHeight : 0
    } else if (phase === 'running' && view.kind === 'tail' && visible && shouldStickOnAppend(followOn, stickToBottomRef.current)) {
      el.scrollTop = el.scrollHeight
    }
    syncScrollButtons(el)
  }, [output, viewKey, view, phase, visible, followOn, loading])

  const handleLogScroll = (el: HTMLElement) => {
    syncScrollButtons(el)
    if (suppressStickRef.current) {
      stickToBottomRef.current = false
      if (el.scrollTop <= SCROLL_EDGE_THRESHOLD) suppressStickRef.current = false
      return
    }
    stickToBottomRef.current = isNearLogBottom({
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    })
  }

  const scrollLogToTop = () => {
    const el = logRef.current
    if (el) {
      stickToBottomRef.current = false
      suppressStickRef.current = true
      el.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }
  const scrollLogToBottom = () => {
    const el = logRef.current
    if (el) {
      suppressStickRef.current = false
      stickToBottomRef.current = true
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
  }

  // 时间戳本地化：只改行首前缀，展示与复制同源
  const displayLines = lines.map(localizeLogTimestamp)
  const lineBase = activeView.kind === 'page' ? pageStart : Math.max(0, totalLines - lines.length)
  const lnChars = Math.max(2, String(lineBase + displayLines.length).length)
  const consoleHref = buildUrl ? `${buildUrl.replace(/\/+$/, '')}/console` : undefined
  const following = phase === 'running' && activeView.kind === 'tail' && isFollowing(followOn, streamMoreData)

  const handleCopy = async () => {
    if (!output) return
    try {
      await navigator.clipboard.writeText(displayLines.join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // 非安全上下文/无权限：静默
    }
  }

  const handleRefresh = () => {
    if (loading) return
    if (view.kind === 'tail') {
      // 重载尾部快照：重置游标，避免新旧内容重复堆叠
      streamCursorRef.current = null
      setStreamMoreData(null)
      pendingAnchorRef.current = 'bottom'
    } else {
      pendingAnchorRef.current = isLastPage(pageStart, lines.length, totalLines) ? 'bottom' : 'top'
    }
    setReload((n) => n + 1)
  }

  const toggleFollow = () => {
    if (followOn) {
      setFollowOn(false)
      return
    }
    // 保留游标：关闭期间产生的新日志在恢复后从游标续传补齐
    setFollowOn(true)
    pendingAnchorRef.current = 'bottom'
  }

  const enterPaging = () => {
    if (loading) return
    setFollowOn(false)
    pendingAnchorRef.current = 'bottom'
    setView({ kind: 'page', start: LAST_PAGE_ANCHOR })
  }

  const goPrev = () => {
    if (loading) return
    pendingAnchorRef.current = 'bottom'
    setView({ kind: 'page', start: prevPageStart(pageStart), limit: prevPageLimit(pageStart) })
  }

  const goNext = () => {
    if (loading) return
    pendingAnchorRef.current = 'top'
    setView({ kind: 'page', start: nextPageStart(pageStart, lines.length), limit: LOG_PAGE_SIZE })
  }

  const goLast = () => {
    if (loading) return
    if (!isLastPage(pageStart, lines.length, totalLines)) {
      pendingAnchorRef.current = 'bottom'
      setView({ kind: 'page', start: LAST_PAGE_ANCHOR })
      return
    }
    const el = logRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  const resumeRealtime = () => {
    if (loading) return
    streamCursorRef.current = null
    setStreamMoreData(null)
    setFollowOn(true)
    pendingAnchorRef.current = 'bottom'
    setView({ kind: 'tail' })
  }

  if (queued) {
    return (
      <div>
        <div className="jenkins_logEmpty">排队中：等待执行器分配…</div>
        <div className="jenkins_note">构建尚未开始，状态由 host 自动轮询更新。</div>
      </div>
    )
  }

  // 记录失效（上层判定）：本视图取数必然同样 404，直接展示归因说明（含删除链接）
  if (errorNotice) return <div className="jenkins_empty">{errorNotice}</div>

  if (error && !output) {
    if (isNotFoundError(error)) return <div className="jenkins_empty jenkins_loading">加载中…</div>
    return <div className="jenkins_empty">加载失败：{error}</div>
  }

  if (!output) return <div className="jenkins_empty jenkins_loading">加载日志…</div>

  const atLastPage = isLastPage(pageStart, lines.length, totalLines)

  const copyIcon = copied ? (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-6.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )

  return (
    <div className="jenkins_logView">
      {error && <div className="jenkins_tnodeError">{error}</div>}
      <div className="jenkins_logBox">
        <pre
          className="jenkins_log"
          ref={logRef}
          style={{ '--jenkins-ln-w': `${lnChars}ch` } as CSSProperties}
          onScroll={(event) => handleLogScroll(event.currentTarget)}
          onWheel={() => {
            suppressStickRef.current = false
          }}
          onTouchStart={() => {
            suppressStickRef.current = false
          }}
        >
          {displayLines.map((line, i) => (
            <div key={i} className={isErrorLine(line) ? 'jenkins_logLine jenkins_logErr' : 'jenkins_logLine'}>
              <span className="jenkins_logLn">{lineBase + i + 1}</span>
              <span className="jenkins_logText">{line || ' '}</span>
            </div>
          ))}
        </pre>
        {(scrollBtns.up || scrollBtns.down) && (
          <div className="jenkins_scrollBtns">
            {scrollBtns.up && (
              <button
                type="button"
                className="jenkins_scrollBtn"
                onClick={scrollLogToTop}
                aria-label="回到日志顶部"
                title="回到日志顶部"
              >
                ↑
              </button>
            )}
            {scrollBtns.down && (
              <button
                type="button"
                className="jenkins_scrollBtn"
                onClick={scrollLogToBottom}
                aria-label="回到日志底部"
                title="回到日志底部"
              >
                ↓
              </button>
            )}
          </div>
        )}
      </div>
      <div className="jenkins_logFooter">
        <div className="jenkins_note">
          {activeView.kind === 'page'
            ? `${pageRangeText(pageStart, lines.length, totalLines)}。`
            : following
              ? '构建进行中：日志自动跟随，可切「分段」回看。'
              : `已显示尾部 ${lines.length} 行（共 ${totalLines} 行）；可「分段」查看更多。`}
          {consoleHref && !following && (
            <>
              点击
              <a
                className="jenkins_noteLink"
                href={consoleHref}
                target="_blank"
                rel="noopener noreferrer"
                title="在 Jenkins 新窗口打开完整日志（console）"
              >
                查看完整日志
              </a>
            </>
          )}
        </div>
        <div className="jenkins_toolbar">
          <button
            type="button"
            className="jenkins_logIconBtn"
            onClick={handleRefresh}
            aria-label="刷新日志"
            title="刷新日志"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M13.5 8a5.5 5.5 0 1 1-1.35-3.62M13.5 2.75v2.75h-2.75"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          {view.kind === 'page' ? (
            <>
              <button
                type="button"
                className="jenkins_logIconBtn"
                onClick={goPrev}
                disabled={!canPrevPage(pageStart)}
                aria-label="上一页"
                title="上一页"
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M10 3.5L5.5 8 10 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button
                type="button"
                className="jenkins_logIconBtn"
                onClick={goNext}
                disabled={!canNextPage(pageStart, lines.length, totalLines)}
                aria-label="下一页"
                title="下一页"
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M6 3.5L10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {phase === 'ended' ? (
                <button
                  type="button"
                  className="jenkins_logIconBtn"
                  onClick={goLast}
                  disabled={atLastPage && !scrollBtns.down}
                  aria-label="回到最后"
                  title="回到最后"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M4.5 3.5L9 8l-4.5 4.5M11.5 3.5v9"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              ) : (
                <button
                  type="button"
                  className="jenkins_logIconBtn"
                  onClick={resumeRealtime}
                  aria-label="实时查看"
                  title="实时查看"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="8" cy="8" r="1.5" fill="currentColor" />
                    <path
                      d="M5.3 5.3a3.8 3.8 0 0 0 0 5.4M10.7 5.3a3.8 3.8 0 0 1 0 5.4M3.2 3.2a6.8 6.8 0 0 0 0 9.6M12.8 3.2a6.8 6.8 0 0 1 0 9.6"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
              <button
                type="button"
                className={`jenkins_logIconBtn${copied ? ' jenkins_logIconBtnOk' : ''}`}
                onClick={handleCopy}
                disabled={!output}
                aria-label={copied ? '已复制' : '复制日志'}
                title={copied ? '已复制' : '复制日志'}
              >
                {copyIcon}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="jenkins_logIconBtn"
                onClick={enterPaging}
                disabled={totalLines <= LOG_PAGE_SIZE}
                aria-label="分段查看"
                title="分段查看"
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M3 4.5h10M3 8h10M3 11.5h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
              <button
                type="button"
                className={`jenkins_logIconBtn${copied ? ' jenkins_logIconBtnOk' : ''}`}
                onClick={handleCopy}
                disabled={!output}
                aria-label={copied ? '已复制' : '复制日志'}
                title={copied ? '已复制' : '复制日志'}
              >
                {copyIcon}
              </button>
              <button
                type="button"
                className={`jenkins_logIconBtn${followOn ? ' jenkins_logIconBtnOn' : ''}`}
                onClick={toggleFollow}
                aria-pressed={followOn}
                aria-label={followOn ? '关闭自动跟随' : '开启自动跟随'}
                title={followOn ? '自动跟随：开（点击关闭）' : '自动跟随：关（点击开启）'}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M8 2.5v8M4.75 7.5L8 10.75l3.25-3.25M3.5 13.25h9"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
