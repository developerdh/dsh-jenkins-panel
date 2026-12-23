/**
 * 工具层共享助手（名称解析已迁移至 resolver.ts）
 *
 * 定义 `registerJenkinsTools(ctx, deps)` 的 deps 形态、输出渲染、lossless-JSON 断言、
 * 任务名称解析（resolveJobPath → 委托 resolver.resolveJob）与触发记录写入（recordTriggered）。
 *
 * 名称解析口径（architecture §2.3）：严格「多候选停下询问」——精确匹配优先；
 * 模糊唯一命中自动解析；多候选抛错（错误文案带候选清单，Agent 二次确认，绝不自动选第一个）。
 * 逻辑统一在 `src/jenkins/resolver.ts`，本处为兼容壳。
 */
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
// 0.1.5 起 dsh-tools 不再 re-export JsonValue（影响报告 §4.5），类型源改 dsh-util-values
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

import { JenkinsApiError, type JenkinsClient } from '../jenkins/client.js'
import type { JobCache } from '../jenkins/job-cache.js'
import { resolveJob } from '../jenkins/resolver.js'
import type { ConnectionRegistry, ConnectionSummary } from '../jenkins/connection.js'
import type { BuildResult, JobMatchInfo } from '../jenkins/types.js'
import { UNKNOWN_WORKSPACE_ID, type TriggerRecord, type TriggerRegistry } from '../jenkins/registry.js'

/** 工具层依赖（registerJenkinsTools 第二参；架构 §2.1 形态，接线方在 apply() 组装） */
export interface JenkinsToolsDeps {
  /** 连接注册表（缺省连接名等元信息） */
  registry: ConnectionRegistry
  /** 连接客户端工厂：`clientFor(registry, ctx.credentials, name)` 的绑定（接线方提供） */
  getClient: (connection?: string) => Promise<JenkinsClient>
  /**
   * 连接清单数据源（`listConnections(registry, ctx.credentials)` 绑定，conn.list 同源：
   * 仅 name/isDefault/hasToken，不含 URL/凭据——该口径服务于 Web 面板切换器）。
   * jenkins_connection_list 工具用；工具层会叠加 registry 的端点 url（非敏感）便于模型判别环境；
   * 缺省（未接线）时该工具直接报错提示。
   */
  listConnections?: () => Promise<ConnectionSummary[]>
  /** 任务解析缓存（接线方提供；缺省为不缓存，保持旧调用行为） */
  jobCache?: JobCache
  /** 触发记录注册表；build_trigger/retry 成功时写入（缺省不写） */
  triggerRegistry?: TriggerRegistry
  /** 从工具执行上下文解析 sessionId（缺省取 `exec.agent?.id`——dsh Agent.id 即会话 id） */
  sessionIdOf?: (exec: ToolRunContext) => string | undefined
  /** 会话 → 工作区 { id, name }（最佳努力；拿不到/抛错 → 归 sentinel UNKNOWN_WORKSPACE_ID） */
  workspaceOf?: (sessionId: string) => Promise<{ id: string; name: string } | undefined>
  /** 调度轮询参数（缺省 SCHEDULE_POLL_DEFAULTS；接线层可注入，预留未来配置化） */
  schedulePoll?: SchedulePollOptions
}

/** 文本内容块（output.render 用；ContentBlock 文本形态，无需显式类型导入） */
export function textContent(value: unknown): Array<{ type: 'text'; text: string }> {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return [{ type: 'text', text }]
}

/**
 * 归一化为 lossless-JSON（output.schema 用 json 节点时 execute 返回值收口）。
 *
 * 背景（用户报障）：`jenkins_build_trigger` 不等待时返回 `{ queueId, buildNumber: undefined, status: undefined }`，
 * dsh-tools 注册表对工具返回值做 `snapshotJsonValue` 校验——任何 `undefined` 值（对象属性/数组项/根）
 * 都会让校验失败，抛 `tool "<name>" returned invalid output: value is not lossless JSON`。
 *
 * 本函数在**单一收口**处剔除 `undefined`（对象属性删除、数组项置 null、根 undefined → null），
 * 其余值原样透传（不做多余拷贝语义外的改写）：Jenkins JSON 与模型参数本就是合法 JSON，
 * 真正的非法值（NaN/Infinity/循环引用/函数）仍会被 dsh 校验拦下，不在此静默吞掉。
 */
export function asJson(value: unknown): JsonValue {
  return dropUndefined(value) as JsonValue
}

function dropUndefined(value: unknown): unknown {
  if (value === undefined) return null
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const out: unknown[] = new Array(value.length)
    for (let i = 0; i < value.length; i++) out[i] = dropUndefined(value[i])
    return out
  }
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    const item = (value as Record<string, unknown>)[key]
    if (item === undefined) continue
    out[key] = dropUndefined(item)
  }
  return out
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 任务名称解析（委托 resolver.resolveJob：精确 → 唯一模糊 → 多候选抛错）。
 * @returns 解析后的 fullName 与 displayName
 * @throws 未找到 / 多候选（文案含候选清单，Agent 二次确认；绝不自动选择）
 */
export async function resolveJobPath(
  client: JenkinsClient,
  name: string,
  cache?: JobCache,
): Promise<{ fullName: string; displayName?: string }> {
  const result = await resolveJob(client, name, true, cache)
  if (result.resolved && result.fullName) {
    return { fullName: result.fullName, displayName: result.candidates?.[0]?.displayName }
  }
  throw new Error(result.message)
}

/** 触发/重试的任务名解析结果：成功返回解析身份，失败返回可正常回传的状态与候选 */
export type ResolveJobOutcome =
  | { ok: true; fullName: string; displayName?: string }
  | { ok: false; status: 'not_found' | 'ambiguous'; message: string; candidates: JobMatchInfo[] }

/**
 * 触发/重试专用解析：与 resolveJobPath 共用同一解析器与缓存，但把「未找到 / 多候选」
 * 作为正常结果返回（不抛错），供工具以 not_found / ambiguous 状态回传。
 * 空 jobName 仍抛错（入参错误）；解析阶段上游错误原样抛出。
 */
export async function resolveJobForTrigger(
  client: JenkinsClient,
  name: string,
  cache?: JobCache,
): Promise<ResolveJobOutcome> {
  if (!name.trim()) throw new Error('任务名不能为空')
  const result = await resolveJob(client, name, true, cache)
  if (result.resolved && result.fullName) {
    return { ok: true, fullName: result.fullName, displayName: result.candidates?.[0]?.displayName }
  }
  const candidates = result.candidates ?? []
  if (candidates.length > 0) {
    return { ok: false, status: 'ambiguous', message: result.message, candidates: candidates.slice(0, 10) }
  }
  return { ok: false, status: 'not_found', message: result.message, candidates: [] }
}

/** 触发记录写入（build_trigger/retry 成功时调用；无注册表或会话上下文则跳过） */
export async function recordTriggered(
  deps: JenkinsToolsDeps,
  exec: ToolRunContext,
  input: Omit<Parameters<TriggerRegistry['recordTrigger']>[0], 'sessionId' | 'workspaceId' | 'workspaceName'>,
): Promise<TriggerRecord | undefined> {
  const triggerRegistry = deps.triggerRegistry
  if (!triggerRegistry) return undefined
  const sessionId = deps.sessionIdOf ? deps.sessionIdOf(exec) : exec.agent?.id
  if (!sessionId) return undefined
  // 工作区：最佳努力解析；拿不到/抛错 → 固定 sentinel（「未知工作区」）
  let workspaceId = UNKNOWN_WORKSPACE_ID
  let workspaceName: string | undefined
  if (deps.workspaceOf) {
    try {
      const ws = await deps.workspaceOf(sessionId)
      workspaceId = ws?.id ?? UNKNOWN_WORKSPACE_ID
      workspaceName = ws?.name
    } catch {
      workspaceId = UNKNOWN_WORKSPACE_ID
    }
  }
  return triggerRegistry.recordTrigger({ ...input, sessionId, workspaceId, workspaceName })
}

/** 队列 Location → queueId */
export function queueIdFromUrl(queueUrl?: string): number | undefined {
  if (!queueUrl) return undefined
  const match = /\/queue\/item\/(\d+)\/?/.exec(queueUrl)
  return match ? Number(match[1]) : undefined
}

/** Jenkins 构建页 URL 兜底拼接（队列项未返回 executable.url 时使用；与 client.jobPath 同编码口径） */
export function buildUrlFor(endpoint: string, jobName: string, buildNumber: number): string {
  const base = endpoint.replace(/\/+$/, '')
  const path = jobName
    .split('/')
    .filter(Boolean)
    .map((segment) => `/job/${encodeURIComponent(segment)}`)
    .join('')
  return `${base}${path}/${buildNumber}/`
}

/** running 结果的 buildUrl：优先队列项返回值，缺失时按连接端点与任务路径拼接 */
export function scheduleBuildUrl(
  endpoint: string | undefined,
  jobName: string,
  result: { buildNumber: number; buildUrl?: string },
): string | undefined {
  if (result.buildUrl) return result.buildUrl
  return endpoint ? buildUrlFor(endpoint, jobName, result.buildNumber) : undefined
}

/* ── 调度确认轮询（触发/重试共用） ───────────────────────────────── */

/** 调度轮询默认参数：首次 2 秒、间隔 2 秒、最多 30 次、最长 60 秒、单次请求超时 5 秒 */
export const SCHEDULE_POLL_DEFAULTS = {
  intervalMs: 2_000,
  maxAttempts: 30,
  waitMs: 60_000,
  requestTimeoutMs: 5_000,
} as const

/** 触发/重试的调度状态（工具返回 status 枚举） */
export type ScheduleStatus = 'running' | 'timeout' | 'not_scheduled' | 'unknown'

export interface SchedulePollOptions {
  intervalMs?: number
  maxAttempts?: number
  waitMs?: number
  requestTimeoutMs?: number
  /** 睡眠实现（测试/接线注入；缺省 setTimeout） */
  sleep?: (ms: number) => Promise<void>
  /** 时钟（测试注入；缺省 Date.now） */
  now?: () => number
}

export interface ResolvedSchedulePollOptions {
  intervalMs: number
  maxAttempts: number
  waitMs: number
  requestTimeoutMs: number
}

/** 合并默认值并做下限保护（参数集中一处，工具不暴露） */
export function resolveSchedulePollOptions(options?: SchedulePollOptions): ResolvedSchedulePollOptions {
  const pick = (value: number | undefined, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback
  return {
    intervalMs: pick(options?.intervalMs, SCHEDULE_POLL_DEFAULTS.intervalMs),
    maxAttempts: Math.max(1, pick(options?.maxAttempts, SCHEDULE_POLL_DEFAULTS.maxAttempts)),
    waitMs: Math.max(1, pick(options?.waitMs, SCHEDULE_POLL_DEFAULTS.waitMs)),
    requestTimeoutMs: Math.max(1, pick(options?.requestTimeoutMs, SCHEDULE_POLL_DEFAULTS.requestTimeoutMs)),
  }
}

/** 轮询结果（timeout 带最后成功观测到的排队原因，尾部查询异常时用 lastPollError 补充；unknown 区分缺队列位置与查询失败） */
export type SchedulePollResult =
  | { status: 'running'; buildNumber: number; buildUrl?: string }
  | { status: 'timeout'; why?: string; lastPollError?: string }
  | { status: 'not_scheduled' }
  | { status: 'unknown'; cause: 'missing-queue' | 'poll-error'; error?: string }

/**
 * 轮询 `/queue/item/<id>` 直到确认执行器分配（`executable.number` 出现）。
 * 首次轮询在触发后 intervalMs；之后每 intervalMs 一次，最多 maxAttempts 次，
 * 总等待不超过 waitMs（含单次请求耗时）；单次请求超时取 min(requestTimeoutMs, 剩余预算)。
 * 观测到 executable、404 或鉴权错误立即返回，不消耗剩余预算。不等待构建完成。
 * 注：maxAttempts 是次数上限而非承诺次数——默认 2s×30 的第 30 个刻度落在 60s（剩余预算为 0），
 * 默认参数下由 waitMs 硬预算先生效。
 */
export async function waitForScheduling(
  client: Pick<JenkinsClient, 'getQueueItem'>,
  queueId: number | undefined,
  options?: SchedulePollOptions,
): Promise<SchedulePollResult> {
  if (queueId === undefined) return { status: 'unknown', cause: 'missing-queue' }
  const { intervalMs, maxAttempts, waitMs, requestTimeoutMs } = resolveSchedulePollOptions(options)
  const sleepFn = options?.sleep ?? sleep
  const now = options?.now ?? Date.now
  const startedAt = now()
  let lastWhy: string | undefined
  let lastPollError: string | undefined
  // 用递增序号比较最近一次成功/失败观测的先后：同毫秒时钟下时间戳会打平
  let eventOrder = 0
  let lastOkOrder = 0
  let lastErrorOrder = 0

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const budgetBeforeSleep = waitMs - (now() - startedAt)
    if (budgetBeforeSleep <= 0) break
    await sleepFn(Math.min(intervalMs, budgetBeforeSleep))
    const elapsed = now() - startedAt
    if (elapsed >= waitMs) break // 等待预算耗尽：不再发起请求
    const timeoutMs = Math.max(1, Math.min(requestTimeoutMs, waitMs - elapsed))
    let item
    try {
      item = await client.getQueueItem(queueId, timeoutMs)
    } catch (err) {
      lastPollError = err instanceof Error ? err.message : String(err)
      lastErrorOrder = ++eventOrder
      // 鉴权失败重试无意义，立即终止
      if (err instanceof JenkinsApiError && (err.kind === 'unauthorized' || err.kind === 'forbidden')) {
        return { status: 'unknown', cause: 'poll-error', error: lastPollError }
      }
      continue
    }
    if (item === undefined) return { status: 'not_scheduled' }
    const buildNumber = item.executable?.number
    if (typeof buildNumber === 'number' && Number.isInteger(buildNumber)) {
      const buildUrl = item.executable?.url
      return {
        status: 'running',
        buildNumber,
        ...(typeof buildUrl === 'string' && buildUrl.length > 0 ? { buildUrl } : {}),
      }
    }
    lastOkOrder = ++eventOrder
    lastWhy = typeof item.why === 'string' && item.why.length > 0 ? item.why : undefined
  }

  // 从未拿到有效队列响应才是持续失败（unknown）；观测到排队但尾部查询失败仍报 timeout 并附异常说明
  if (lastOkOrder === 0) {
    return { status: 'unknown', cause: 'poll-error', error: lastPollError ?? '轮询队列状态未取得有效响应' }
  }
  const tailError = lastErrorOrder > lastOkOrder ? lastPollError : undefined
  return {
    status: 'timeout',
    ...(lastWhy === undefined ? {} : { why: lastWhy }),
    ...(tailError === undefined ? {} : { lastPollError: tailError }),
  }
}

export interface ScheduleMessageInput {
  action: '触发' | '重试'
  jobName: string
  connection: string
  waitMs: number
  result: SchedulePollResult
}

/** 取消等待结果：canceled=已确认停止；finished=停止生效前已自行结束（带 result）；timeout=等待上限内仍在运行；unknown=查询失败 */
export type CancelPollResult =
  | { status: 'canceled' }
  | { status: 'finished'; result: BuildResult }
  | { status: 'timeout'; lastPollError?: string }
  | { status: 'unknown'; error: string }

/**
 * 轮询构建状态直到停止生效或到达等待上限；参数节奏与 waitForScheduling 共用同一组选项与默认值。
 * 构建进入终态（building=false）：ABORTED → canceled，其余终态 → finished（带 result）。
 * 鉴权错误与 404（固定构建号不存在/已删除，重试无意义）立即 unknown。
 */
export async function waitForCancel(
  client: Pick<JenkinsClient, 'getBuildStatus'>,
  jobName: string,
  buildNumber: number,
  options?: SchedulePollOptions,
): Promise<CancelPollResult> {
  const { intervalMs, maxAttempts, waitMs, requestTimeoutMs } = resolveSchedulePollOptions(options)
  const sleepFn = options?.sleep ?? sleep
  const now = options?.now ?? Date.now
  const startedAt = now()
  let lastPollError: string | undefined
  let eventOrder = 0
  let lastRunningOrder = 0
  let lastErrorOrder = 0

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const budgetBeforeSleep = waitMs - (now() - startedAt)
    if (budgetBeforeSleep <= 0) break
    await sleepFn(Math.min(intervalMs, budgetBeforeSleep))
    const elapsed = now() - startedAt
    if (elapsed >= waitMs) break
    const timeoutMs = Math.max(1, Math.min(requestTimeoutMs, waitMs - elapsed))
    let info
    try {
      info = await client.getBuildStatus(jobName, buildNumber, timeoutMs)
    } catch (err) {
      lastPollError = err instanceof Error ? err.message : String(err)
      lastErrorOrder = ++eventOrder
      if (
        err instanceof JenkinsApiError &&
        (err.kind === 'unauthorized' || err.kind === 'forbidden' || err.kind === 'not-found')
      ) {
        return { status: 'unknown', error: lastPollError }
      }
      continue
    }
    // Jenkins 在停止收尾阶段可能已写 result='ABORTED' 但 building 仍为 true（与 registry mapBuildResult 同口径）
    // 构建中 Jenkins 返回 result: null（不是缺字段），必须按终态字符串判定，否则 null 会被误判为 finished
    const result = info.result as BuildResult | null | undefined
    if (info.building !== true && result === 'ABORTED') return { status: 'canceled' }
    if (info.building !== true && typeof result === 'string' && result !== 'IN_PROGRESS') {
      return { status: 'finished', result }
    }
    lastRunningOrder = ++eventOrder
  }

  if (lastRunningOrder === 0) {
    return { status: 'unknown', error: lastPollError ?? '查询构建状态未取得有效响应' }
  }
  return {
    status: 'timeout',
    ...(lastErrorOrder > lastRunningOrder && lastPollError !== undefined ? { lastPollError } : {}),
  }
}

export interface CancelMessageInput {
  jobName: string
  connection: string
  buildNumber: number
  waitMs: number
  result: CancelPollResult
}

/** 取消各状态的事实性 message（行为引导在工具说明中） */
export function buildCancelMessage(input: CancelMessageInput): string {
  const { jobName, connection, buildNumber, waitMs, result } = input
  if (result.status === 'canceled') return `已确认停止：${jobName} #${buildNumber}（连接 ${connection}）`
  if (result.status === 'finished') {
    return `构建在停止生效前已结束：${jobName} #${buildNumber}（result=${result.result}）`
  }
  if (result.status === 'timeout') {
    const seconds = Math.max(1, Math.round(waitMs / 1000))
    const tail = result.lastPollError ? `（最近查询异常：${result.lastPollError}）` : ''
    return `已等待 ${seconds} 秒，已请求停止但构建仍在运行${tail}`
  }
  return `停止请求已被接受，但查询构建状态失败：${result.error}`
}

/** 各状态的事实性 message（行为引导在工具说明中，不进结果） */
export function buildScheduleMessage(input: ScheduleMessageInput): string {
  const { action, jobName, connection, waitMs, result } = input
  if (result.status === 'running') {
    const done = action === '触发' ? '已触发并确认进入执行' : '已重试并确认进入执行'
    return `${done}：${jobName} #${result.buildNumber}（连接 ${connection}）`
  }
  if (result.status === 'timeout') {
    const seconds = Math.max(1, Math.round(waitMs / 1000))
    const tail = result.lastPollError ? `（最近查询异常：${result.lastPollError}）` : ''
    return `已等待 ${seconds} 秒，构建仍在排队：${result.why ?? 'Jenkins 未给出原因'}${tail}`
  }
  if (result.status === 'not_scheduled') {
    return '队列项在执行前已消失，未进入执行（可能被取消或队列项失效）'
  }
  if (result.cause === 'missing-queue') {
    return `${action}请求已被接受，但响应未提供队列位置，无法确认调度结果`
  }
  return `${action}请求已被接受，但轮询队列状态失败：${result.error ?? '未知错误'}`
}

export { sleep }
