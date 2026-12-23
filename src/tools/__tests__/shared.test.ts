/**
 * 工具层共享助手直测（补齐）
 *
 * 覆盖此前仅被间接覆盖的 shared.ts 导出：
 * - queueIdFromUrl（Location 头 → queueId 解析；无匹配/空 → undefined）
 * - resolveJobPath（精确解析 / 未找到 / **多候选停下询问抛错**——红线：绝不自动选第一个）
 * - recordTriggered（无注册表跳过 / 无会话上下文跳过 / 正常写入）
 * - textContent / asJson（输出渲染与 lossless-JSON 收口）
 */
import { describe, expect, it, vi } from 'vitest'

import type { JenkinsClient } from '../../jenkins/client.js'
import { JenkinsApiError } from '../../jenkins/client.js'
import { UNKNOWN_WORKSPACE_ID, type TriggerRegistry } from '../../jenkins/registry.js'
import {
  SCHEDULE_POLL_DEFAULTS,
  asJson,
  buildCancelMessage,
  buildScheduleMessage,
  buildUrlFor,
  queueIdFromUrl,
  recordTriggered,
  resolveJobForTrigger,
  resolveJobPath,
  resolveSchedulePollOptions,
  scheduleBuildUrl,
  textContent,
  waitForCancel,
  waitForScheduling,
  type JenkinsToolsDeps,
} from '../shared.js'
import { fakeExec } from './helpers.js'

const JOBS = [
  { name: 'deploy', fullName: 'project/deploy', displayName: '部署', url: 'u1', color: 'blue' },
  { name: 'deploy', fullName: 'release/deploy', displayName: '发布部署', url: 'u2', color: 'grey' },
  { name: 'api', fullName: 'devops/api-gateway/build', displayName: '网关构建', url: 'u3', color: 'blue_anime' },
]

function clientWith(overrides?: Partial<JenkinsClient>): JenkinsClient {
  return {
    getAllJobsRecursive: vi.fn(async () => JOBS),
    ...overrides,
  } as unknown as JenkinsClient
}

describe('queueIdFromUrl（队列 Location → queueId）', () => {
  it('extracts the numeric queue id from the Location header', () => {
    expect(queueIdFromUrl('https://jenkins.example.com/queue/item/42/')).toBe(42)
    expect(queueIdFromUrl('/queue/item/7')).toBe(7)
  })

  it('returns undefined for empty / non-matching URLs', () => {
    expect(queueIdFromUrl(undefined)).toBeUndefined()
    expect(queueIdFromUrl('')).toBeUndefined()
    expect(queueIdFromUrl('https://jenkins.example.com/job/deploy/')).toBeUndefined()
    expect(queueIdFromUrl('/queue/item/abc')).toBeUndefined()
  })
})

describe('resolveJobPath（委托 resolver：精确 → 唯一模糊 → 多候选停下询问）', () => {
  it('resolves exact fullName and carries displayName', async () => {
    const { fullName, displayName } = await resolveJobPath(clientWith(), 'project/deploy')
    expect(fullName).toBe('project/deploy')
    expect(displayName).toBe('部署')
  })

  it('resolves a unique fuzzy match automatically', async () => {
    const { fullName } = await resolveJobPath(clientWith(), 'api-gateway')
    expect(fullName).toBe('devops/api-gateway/build')
  })

  it('throws with candidate list on multiple matches — never auto-picks the first', async () => {
    await expect(resolveJobPath(clientWith(), 'deploy')).rejects.toThrow(/候选|多候选/)
    await expect(resolveJobPath(clientWith(), 'deploy')).rejects.toThrow(/绝不自动选择/)
  })

  it('throws a friendly message when nothing matches', async () => {
    await expect(resolveJobPath(clientWith(), '完全不存在')).rejects.toThrow(/未找到/)
  })
})

describe('resolveJobForTrigger（解析失败作为正常结果）', () => {
  it('未找到返回 not_found 与解析文案', async () => {
    const outcome = await resolveJobForTrigger(clientWith(), 'no-such-job')
    expect(outcome).toEqual({
      ok: false,
      status: 'not_found',
      message: '未找到任务 "no-such-job"，请核对名称或完整路径',
      candidates: [],
    })
  })

  it('多候选返回 ambiguous，candidates 最多 10 条且 message 保留总数', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      name: 'deploy', fullName: `team${i}/deploy`, displayName: `部署${i}`, url: 'u', color: 'blue',
    }))
    const outcome = await resolveJobForTrigger(clientWith({ getAllJobsRecursive: vi.fn(async () => many) }), 'deploy')
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.status).toBe('ambiguous')
    expect(outcome.candidates).toHaveLength(10)
    expect(outcome.candidates[0].fullName).toBe('team0/deploy')
    expect(outcome.message).toContain('有 12 个匹配')
  })

  it('空 jobName 仍抛错', async () => {
    await expect(resolveJobForTrigger(clientWith(), '   ')).rejects.toThrow('任务名不能为空')
  })

  it('唯一命中返回解析身份', async () => {
    const outcome = await resolveJobForTrigger(clientWith(), 'devops/api-gateway/build')
    // 完整路径直查依赖 probeJob；假 client 未提供时走树遍历评分（fullName 精确 100）
    expect(outcome).toEqual({ ok: true, fullName: 'devops/api-gateway/build', displayName: '网关构建' })
  })
})

describe('recordTriggered（触发记录写入守卫）', () => {
  it('skips when no trigger registry is wired', async () => {
    const deps = { triggerRegistry: undefined } as unknown as JenkinsToolsDeps
    const result = await recordTriggered(deps, fakeExec(), {
      connection: 'prod',
      jobName: 'project/deploy',
      displayName: '部署',
      params: {},
    })
    expect(result).toBeUndefined()
  })

  it('skips when the session context is missing', async () => {
    const recordTrigger = vi.fn(async () => ({}))
    const deps = { triggerRegistry: { recordTrigger } } as unknown as JenkinsToolsDeps
    const result = await recordTriggered(deps, fakeExec({ agent: undefined }), {
      connection: 'prod',
      jobName: 'project/deploy',
      displayName: '部署',
      params: {},
    })
    expect(result).toBeUndefined()
    expect(recordTrigger).not.toHaveBeenCalled()
  })

  it('writes with sessionId from exec.agent.id by default', async () => {
    const recordTrigger = vi.fn(async () => ({}))
    const deps = { triggerRegistry: { recordTrigger } } as unknown as JenkinsToolsDeps
    await recordTriggered(deps, fakeExec(), {
      connection: 'prod',
      jobName: 'project/deploy',
      displayName: '部署',
      queueId: 42,
      params: { BRANCH: 'main' },
    })
    expect(recordTrigger).toHaveBeenCalledWith({
      connection: 'prod',
      jobName: 'project/deploy',
      displayName: '部署',
      queueId: 42,
      params: { BRANCH: 'main' },
      sessionId: 'session-1',
      // V7 契约：workspaceOf 未接线时仍写入 sentinel（「未知工作区」），workspaceName 缺省为 undefined
      workspaceId: UNKNOWN_WORKSPACE_ID,
      workspaceName: undefined,
    })
  })

  it('honors a custom sessionIdOf resolver', async () => {
    const recordTrigger = vi.fn(async () => ({}))
    const deps = {
      triggerRegistry: { recordTrigger } as unknown as TriggerRegistry,
      sessionIdOf: () => 'custom-session',
    } as unknown as JenkinsToolsDeps
    await recordTriggered(deps, fakeExec(), {
      connection: 'prod',
      jobName: 'j',
      displayName: 'j',
      params: {},
    })
    expect(recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'custom-session' }))
  })
})

describe('waitForScheduling（调度确认轮询）', () => {
  function fakeClock() {
    let t = 0
    const sleeps: number[] = []
    return {
      sleeps,
      now: () => t,
      sleep: async (ms: number) => {
        sleeps.push(ms)
        t += ms
      },
      advance: (ms: number) => {
        t += ms
      },
    }
  }
  const queueItem = (over: Record<string, unknown> = {}) => ({
    id: 42, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: false, buildable: false, timestamp: 1, ...over,
  }) as never

  it('默认参数：首次 2 秒、间隔 2 秒、最多 30 次、60 秒上限、单次请求 5 秒', () => {
    expect(SCHEDULE_POLL_DEFAULTS).toEqual({
      intervalMs: 2_000, maxAttempts: 30, waitMs: 60_000, requestTimeoutMs: 5_000,
    })
    expect(resolveSchedulePollOptions()).toEqual({
      intervalMs: 2_000, maxAttempts: 30, waitMs: 60_000, requestTimeoutMs: 5_000,
    })
    expect(resolveSchedulePollOptions({ intervalMs: 100, maxAttempts: 3, waitMs: 1000, requestTimeoutMs: 200 })).toEqual({
      intervalMs: 100, maxAttempts: 3, waitMs: 1000, requestTimeoutMs: 200,
    })
  })

  it('首次轮询在触发后 2 秒：确认 executable.number 立即返回，不继续轮询', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn(async () => queueItem({ executable: { number: 7, url: 'https://jenkins.example.com/job/project/job/deploy/7/' } }))
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, clock)
    expect(result).toEqual({ status: 'running', buildNumber: 7, buildUrl: 'https://jenkins.example.com/job/project/job/deploy/7/' })
    expect(clock.sleeps).toEqual([2_000])
    expect(getQueueItem).toHaveBeenCalledTimes(1)
    expect(getQueueItem).toHaveBeenCalledWith(42, 5_000)
  })

  it('排队中继续轮询，确认后立即返回（不耗完次数）', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn()
      .mockResolvedValueOnce(queueItem({ why: 'Waiting for next available executor' }))
      .mockResolvedValueOnce(queueItem({ executable: { number: 9, url: 'https://jenkins.example.com/job/project/job/deploy/9/' } }))
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, clock)
    expect(result).toEqual({ status: 'running', buildNumber: 9, buildUrl: 'https://jenkins.example.com/job/project/job/deploy/9/' })
    expect(clock.sleeps).toEqual([2_000, 2_000])
    expect(getQueueItem).toHaveBeenCalledTimes(2)
  })

  it('始终无 executable → 到 60 秒上限返回 timeout 并保留最后 why', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn(async () => queueItem({ why: 'Waiting for next available executor' }))
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, clock)
    expect(result).toEqual({ status: 'timeout', why: 'Waiting for next available executor' })
    expect(clock.sleeps.reduce((a, b) => a + b, 0)).toBe(60_000)
    // 第 30 个 2s 刻度恰落在 t=60s（剩余预算为 0），硬预算先生效：t=2..58s 共 29 次有效请求
    expect(getQueueItem).toHaveBeenCalledTimes(29)
  })

  it('maxAttempts 小于预算允许次数时按次数上限截断；请求耗时计入 60 秒硬预算并压缩最后一次超时', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn(async () => queueItem())
    const capped = await waitForScheduling(
      { getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>,
      42,
      { ...clock, maxAttempts: 3 },
    )
    expect(capped.status).toBe('timeout')
    expect(getQueueItem).toHaveBeenCalledTimes(3)

    const rttClock = fakeClock()
    const timeouts: number[] = []
    const slowQueue = vi.fn(async (_id: number, timeoutMs?: number) => {
      timeouts.push(timeoutMs ?? -1)
      rttClock.advance(1_000) // 每次请求耗时 1 秒
      return queueItem({ why: 'Queued' })
    })
    const result = await waitForScheduling(
      { getQueueItem: slowQueue } as unknown as Pick<JenkinsClient, 'getQueueItem'>,
      42,
      rttClock,
    )
    expect(result).toEqual({ status: 'timeout', why: 'Queued' })
    // 第 k 次请求在 sleep 后于 t=3k-1 秒发起，仅 k<=20 满足 elapsed < 60s（k=20 在 t=59s 发起，剩余预算 1s）
    expect(slowQueue).toHaveBeenCalledTimes(20)
    expect(timeouts[timeouts.length - 1]).toBe(1_000)
    expect(rttClock.now()).toBeLessThanOrEqual(60_000)
  })

  it('混合结果：从未观测到排队（全程失败）→ unknown；观测到排队后尾部失败 → timeout 附 lastPollError；末次恢复成功 → 不带尾部异常', async () => {
    const serverError = () => new JenkinsApiError('server-error', 'Jenkins 服务器内部错误，稍后重试', 500)

    const mostlyFail = vi.fn(async () => {
      throw serverError()
    })
    // 第 1 次成功观测到排队，随后直至预算耗尽全部失败
    mostlyFail.mockResolvedValueOnce(queueItem({ why: 'Early why' }))
    const c1 = fakeClock()
    const r1 = await waitForScheduling({ getQueueItem: mostlyFail } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, c1)
    expect(r1).toEqual({ status: 'timeout', why: 'Early why', lastPollError: 'Jenkins 服务器内部错误，稍后重试' })

    const c2 = fakeClock()
    const recoveredAtEnd = vi.fn()
    for (let i = 0; i < 28; i++) recoveredAtEnd.mockRejectedValueOnce(serverError())
    recoveredAtEnd.mockResolvedValueOnce(queueItem({ why: 'Late why' }))
    const r2 = await waitForScheduling({ getQueueItem: recoveredAtEnd } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, c2)
    expect(r2).toEqual({ status: 'timeout', why: 'Late why' })
    expect(recoveredAtEnd).toHaveBeenCalledTimes(29)
  })

  it('404（队列项消失）→ not_scheduled 立即返回', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn(async () => undefined)
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, clock)
    expect(result).toEqual({ status: 'not_scheduled' })
    expect(clock.sleeps).toEqual([2_000])
    expect(getQueueItem).toHaveBeenCalledTimes(1)
  })

  it('401/403 立即终止为 unknown（不空转）', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn(async () => {
      throw new JenkinsApiError('unauthorized', '认证失败：检查该连接 API Token；提示去设置卡片测试', 401)
    })
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, clock)
    expect(result).toEqual({ status: 'unknown', cause: 'poll-error', error: '认证失败：检查该连接 API Token；提示去设置卡片测试' })
    expect(getQueueItem).toHaveBeenCalledTimes(1)
  })

  it('5xx/网络错误在预算内重试，随后成功', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn()
      .mockRejectedValueOnce(new JenkinsApiError('server-error', 'Jenkins 服务器内部错误，稍后重试', 500))
      .mockRejectedValueOnce(new JenkinsApiError('network', '无法连接：检查 URL/网络/防火墙'))
      .mockResolvedValueOnce(queueItem({ executable: { number: 11, url: 'https://jenkins.example.com/job/project/job/deploy/11/' } }))
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, clock)
    expect(result).toEqual({ status: 'running', buildNumber: 11, buildUrl: 'https://jenkins.example.com/job/project/job/deploy/11/' })
    expect(getQueueItem).toHaveBeenCalledTimes(3)
  })

  it('预算内持续失败 → unknown（保留错误原因）', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn(async () => {
      throw new JenkinsApiError('server-error', 'Jenkins 服务器内部错误，稍后重试', 500)
    })
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, clock)
    expect(result).toEqual({ status: 'unknown', cause: 'poll-error', error: 'Jenkins 服务器内部错误，稍后重试' })
    expect(clock.sleeps.reduce((a, b) => a + b, 0)).toBe(60_000)
  })

  it('无队列位置 → unknown(missing-queue)，不轮询', async () => {
    const getQueueItem = vi.fn()
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, undefined)
    expect(result).toEqual({ status: 'unknown', cause: 'missing-queue' })
    expect(getQueueItem).not.toHaveBeenCalled()
  })

  it('executable 缺少 url 时 running 不含 buildUrl，scheduleBuildUrl 按端点兜底拼接', async () => {
    const clock = fakeClock()
    const getQueueItem = vi.fn(async () => queueItem({ executable: { number: 12 } }))
    const result = await waitForScheduling({ getQueueItem } as unknown as Pick<JenkinsClient, 'getQueueItem'>, 42, clock)
    expect(result).toEqual({ status: 'running', buildNumber: 12 })
    expect(scheduleBuildUrl('https://jenkins.example.com/', 'project/deploy', { buildNumber: 12 }))
      .toBe('https://jenkins.example.com/job/project/job/deploy/12/')
    expect(buildUrlFor('https://jenkins.example.com', 'a b/c+d', 3))
      .toBe('https://jenkins.example.com/job/a%20b/job/c%2Bd/3/')
    expect(scheduleBuildUrl(undefined, 'project/deploy', { buildNumber: 12 })).toBeUndefined()
  })

  it('buildScheduleMessage：各状态事实性文案', () => {
    const base = { jobName: 'project/deploy', connection: 'prod', waitMs: 60_000 }
    expect(buildScheduleMessage({ ...base, action: '触发', result: { status: 'running', buildNumber: 7, buildUrl: 'https://x/7/' } }))
      .toBe('已触发并确认进入执行：project/deploy #7（连接 prod）')
    expect(buildScheduleMessage({ ...base, action: '重试', result: { status: 'running', buildNumber: 8 } }))
      .toBe('已重试并确认进入执行：project/deploy #8（连接 prod）')
    expect(buildScheduleMessage({ ...base, action: '触发', result: { status: 'timeout', why: 'Waiting' } }))
      .toBe('已等待 60 秒，构建仍在排队：Waiting')
    expect(buildScheduleMessage({ ...base, action: '触发', result: { status: 'timeout', why: 'Waiting', lastPollError: 'boom' } }))
      .toBe('已等待 60 秒，构建仍在排队：Waiting（最近查询异常：boom）')
    expect(buildScheduleMessage({ ...base, action: '触发', result: { status: 'timeout' } }))
      .toBe('已等待 60 秒，构建仍在排队：Jenkins 未给出原因')
    expect(buildScheduleMessage({ ...base, action: '触发', result: { status: 'not_scheduled' } }))
      .toBe('队列项在执行前已消失，未进入执行（可能被取消或队列项失效）')
    expect(buildScheduleMessage({ ...base, action: '触发', result: { status: 'unknown', cause: 'missing-queue' } }))
      .toBe('触发请求已被接受，但响应未提供队列位置，无法确认调度结果')
    expect(buildScheduleMessage({ ...base, action: '重试', result: { status: 'unknown', cause: 'poll-error', error: 'boom' } }))
      .toBe('重试请求已被接受，但轮询队列状态失败：boom')
  })
})

describe('waitForCancel（取消后轮询构建状态）', () => {
  function fakeClock() {
    let t = 0
    const sleeps: number[] = []
    return {
      sleeps,
      now: () => t,
      sleep: async (ms: number) => {
        sleeps.push(ms)
        t += ms
      },
    }
  }
  const info = (over: Record<string, unknown> = {}) => ({ number: 5, url: 'u', building: true, ...over }) as never

  it('首轮（2 秒）看到 ABORTED → canceled 立即返回', async () => {
    const clock = fakeClock()
    const getBuildStatus = vi.fn(async () => info({ building: false, result: 'ABORTED' }))
    const result = await waitForCancel({ getBuildStatus } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(result).toEqual({ status: 'canceled' })
    expect(clock.sleeps).toEqual([2_000])
    expect(getBuildStatus).toHaveBeenCalledWith('project/deploy', 5, 5_000)
  })

  it('前几轮仍在运行（含 result: null），确认 ABORTED 后立即返回', async () => {
    const clock = fakeClock()
    const getBuildStatus = vi.fn()
      .mockResolvedValueOnce(info({ building: true, result: null }))
      .mockResolvedValueOnce(info({ building: false, result: 'ABORTED' }))
    const result = await waitForCancel({ getBuildStatus } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(result).toEqual({ status: 'canceled' })
    expect(clock.sleeps).toEqual([2_000, 2_000])
    expect(getBuildStatus).toHaveBeenCalledTimes(2)
  })

  it('停止生效前已结束（SUCCESS）→ finished 带 result', async () => {
    const clock = fakeClock()
    const getBuildStatus = vi.fn(async () => info({ building: false, result: 'SUCCESS' }))
    const result = await waitForCancel({ getBuildStatus } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(result).toEqual({ status: 'finished', result: 'SUCCESS' })
  })

  it('始终运行 → 到 60 秒上限返回 timeout', async () => {
    const clock = fakeClock()
    const getBuildStatus = vi.fn(async () => info())
    const result = await waitForCancel({ getBuildStatus } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(result).toEqual({ status: 'timeout' })
    expect(clock.sleeps.reduce((a, b) => a + b, 0)).toBe(60_000)
    expect(getBuildStatus).toHaveBeenCalledTimes(29)
  })

  it('result 已为终态但 building=true 时继续轮询，直到 building=false 才判终态', async () => {
    const clock = fakeClock()
    const getBuildStatus = vi.fn()
      .mockResolvedValueOnce(info({ building: true, result: 'ABORTED' }))
      .mockResolvedValueOnce(info({ building: true, result: 'SUCCESS' }))
      .mockResolvedValueOnce(info({ building: false, result: 'ABORTED' }))
    const result = await waitForCancel({ getBuildStatus } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(result).toEqual({ status: 'canceled' })
    expect(getBuildStatus).toHaveBeenCalledTimes(3)
  })

  it('404（构建不存在/已删除）立即返回 unknown，不空转满 60 秒', async () => {
    const clock = fakeClock()
    const getBuildStatus = vi.fn(async () => {
      throw new JenkinsApiError('not-found', '未找到资源：构建可能已被删除或不存在', 404)
    })
    const result = await waitForCancel({ getBuildStatus } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(result).toEqual({ status: 'unknown', error: '未找到资源：构建可能已被删除或不存在' })
    expect(getBuildStatus).toHaveBeenCalledTimes(1)
    expect(clock.sleeps).toEqual([2_000])
  })

  it('观测到运行后尾部查询失败 → timeout 附 lastPollError（不误报 unknown）', async () => {
    const clock = fakeClock()
    const getBuildStatus = vi.fn()
      .mockResolvedValueOnce(info({ building: true }))
      .mockRejectedValue(new JenkinsApiError('server-error', 'Jenkins 服务器内部错误，稍后重试', 500))
    const result = await waitForCancel({ getBuildStatus } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(result).toEqual({ status: 'timeout', lastPollError: 'Jenkins 服务器内部错误，稍后重试' })
  })

  it('401/403 立即 unknown；瞬时失败预算内重试后成功', async () => {
    const clock = fakeClock()
    const auth = vi.fn(async () => {
      throw new JenkinsApiError('forbidden', '权限不足：当前用户无此操作权限', 403)
    })
    const unknown = await waitForCancel({ getBuildStatus: auth } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(unknown).toEqual({ status: 'unknown', error: '权限不足：当前用户无此操作权限' })
    expect(auth).toHaveBeenCalledTimes(1)

    const clock2 = fakeClock()
    const flaky = vi.fn()
      .mockRejectedValueOnce(new JenkinsApiError('server-error', 'Jenkins 服务器内部错误，稍后重试', 500))
      .mockRejectedValueOnce(new JenkinsApiError('network', '无法连接：检查 URL/网络/防火墙'))
      .mockResolvedValueOnce(info({ building: false, result: 'ABORTED' }))
    const result = await waitForCancel({ getBuildStatus: flaky } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock2)
    expect(result).toEqual({ status: 'canceled' })
    expect(flaky).toHaveBeenCalledTimes(3)
  })

  it('预算内持续失败 → unknown（保留错误原因）', async () => {
    const clock = fakeClock()
    const getBuildStatus = vi.fn(async () => {
      throw new JenkinsApiError('server-error', 'Jenkins 服务器内部错误，稍后重试', 500)
    })
    const result = await waitForCancel({ getBuildStatus } as unknown as Pick<JenkinsClient, 'getBuildStatus'>, 'project/deploy', 5, clock)
    expect(result).toEqual({ status: 'unknown', error: 'Jenkins 服务器内部错误，稍后重试' })
  })

  it('buildCancelMessage：各状态事实性文案', () => {
    const base = { jobName: 'project/deploy', connection: 'prod', buildNumber: 5, waitMs: 60_000 }
    expect(buildCancelMessage({ ...base, result: { status: 'canceled' } }))
      .toBe('已确认停止：project/deploy #5（连接 prod）')
    expect(buildCancelMessage({ ...base, result: { status: 'finished', result: 'SUCCESS' } }))
      .toBe('构建在停止生效前已结束：project/deploy #5（result=SUCCESS）')
    expect(buildCancelMessage({ ...base, result: { status: 'timeout' } }))
      .toBe('已等待 60 秒，已请求停止但构建仍在运行')
    expect(buildCancelMessage({ ...base, result: { status: 'timeout', lastPollError: 'boom' } }))
      .toBe('已等待 60 秒，已请求停止但构建仍在运行（最近查询异常：boom）')
    expect(buildCancelMessage({ ...base, result: { status: 'unknown', error: 'boom' } }))
      .toBe('停止请求已被接受，但查询构建状态失败：boom')
  })
})

describe('textContent / asJson', () => {
  it('textContent renders objects as pretty JSON blocks', () => {
    const blocks = textContent({ ok: true, n: 1 })
    expect(blocks).toHaveLength(1)
    expect(blocks[0].type).toBe('text')
    expect(JSON.parse(blocks[0].text)).toEqual({ ok: true, n: 1 })
  })

  it('textContent passes strings through verbatim', () => {
    expect(textContent('hello')).toEqual([{ type: 'text', text: 'hello' }])
  })

  it('asJson strips undefined into lossless JSON (funnel guard)', () => {
    const value = { nested: { arr: [1, 2], undef: undefined }, top: undefined, keep: 'x' }
    const out = asJson(value) as Record<string, unknown>
    // 对象属性剔除、数组项保留（无 undefined 项）
    expect(out).toEqual({ nested: { arr: [1, 2] }, keep: 'x' })
    expect('top' in out).toBe(false)
  })

  it('asJson converts undefined array items to null and root undefined to null', () => {
    const arr = asJson([1, undefined, 3]) as Array<unknown>
    expect(arr).toHaveLength(3)
    expect(arr[1]).toBeNull()
    expect(asJson(undefined)).toBeNull()
  })

  it('asJson leaves valid JSON values intact', () => {
    expect(asJson({ ok: true, n: 42, s: 'x', nil: null })).toEqual({ ok: true, n: 42, s: 'x', nil: null })
    expect(asJson([1, 'a', false, null])).toEqual([1, 'a', false, null])
  })
})
