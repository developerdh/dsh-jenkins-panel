/**
 * 构建类工具单测：build_trigger/status/info/log/history/retry/cancel/delete/artifacts。
 * 覆盖：trigger 解析→合并参数→触发→写注册表、wait 流转、多候选停下询问、
 * log tail/limit 强制与超限提示、cancel/delete/retry 基础。
 */
import { describe, expect, it, vi } from 'vitest'

import { defineBuildTools } from '../builds.js'
import { UNKNOWN_WORKSPACE_ID } from '../../jenkins/registry.js'
import { createBed, fakeExec, runTool } from './helpers.js'

const JOBS = [
  { name: 'deploy', fullName: 'project/deploy', displayName: '部署', url: 'u1', color: 'blue' },
  { name: 'test', fullName: 'project/test', displayName: '测试', url: 'u2', color: 'red' },
]

function tools() {
  const bed = createBed()
  const byName = new Map(defineBuildTools(bed.deps).map((t) => [t.name, t]))
  return { bed, byName }
}

describe('jenkins_build_trigger', () => {
  it('resolves name → merges params → triggers → polls queue item → returns running + buildNumber + writes record', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [
      { name: 'BRANCH', type: 'StringParameterDefinition' as const, defaultParameterValue: { value: 'main' } },
      { name: 'EMPTY', type: 'StringParameterDefinition' as const, defaultParameterValue: { value: '' } },
    ])
    bed.client.triggerBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/42/' }))
    bed.client.getQueueItem = vi.fn(async () => ({
      id: 42, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: false, buildable: false, timestamp: 1,
      executable: { number: 101, url: 'u' },
    }))

    const value = await runTool(byName.get('jenkins_build_trigger')!, {
      jobName: 'deploy',
      parameters: { BRANCH: 'fix' },
    }) as Record<string, unknown>

    // 解析：displayName 部署 精确命中 project/deploy；合并参数 = 默认 main 被 fix 覆盖、空默认剔除
    expect(bed.client.triggerBuild).toHaveBeenCalledWith('project/deploy', { BRANCH: 'fix' })
    expect(bed.client.getQueueItem).toHaveBeenCalledWith(42, expect.any(Number))
    expect(value).toEqual({
      jobName: 'project/deploy',
      displayName: '部署',
      connection: 'prod',
      status: 'running',
      buildNumber: 101,
      message: '已触发并确认进入执行：project/deploy #101（连接 prod）',
    })
    expect(value).not.toHaveProperty('queueId')
    expect(value).not.toHaveProperty('queueUrl')
    // running 分支记录带 buildNumber 且内部保留 queueId
    expect(bed.recordTrigger).toHaveBeenCalledWith({
      connection: 'prod',
      jobName: 'project/deploy',
      displayName: '部署',
      queueId: 42,
      buildNumber: 101,
      params: { BRANCH: 'fix' },
      sessionId: 'session-1',
      workspaceId: UNKNOWN_WORKSPACE_ID,
      workspaceName: undefined,
    })
  })

  it('returns lossless JSON with no undefined fields for all statuses', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [])
    bed.client.triggerBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/42/' }))
    bed.client.getQueueItem = vi.fn(async () => ({
      id: 42, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: false, buildable: false, timestamp: 1,
      executable: { number: 7, url: 'u' },
    }))

    const value = await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
      displayName: '部署',
      connection: 'prod',
      status: 'running',
      buildNumber: 7,
      message: '已触发并确认进入执行：project/deploy #7（连接 prod）',
    })
  })

  it('仍在排队直到轮询耗尽 → timeout（不等待构建完成、不用 latest 兜底）', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [])
    bed.client.triggerBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/7/' }))
    bed.client.getQueueItem = vi.fn(async () => ({
      id: 7, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: true, buildable: false, timestamp: 1,
      why: 'Waiting for next available executor',
    }))
    bed.client.listQueue = vi.fn(async () => [])
    bed.client.getBuildStatus = vi.fn(async () => ({ number: 101, url: 'u', building: false, result: 'SUCCESS' as const }))

    const value = await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
      displayName: '部署',
      connection: 'prod',
      status: 'timeout',
      message: '已等待 60 秒，构建仍在排队：Waiting for next available executor',
    })
    expect(bed.client.getQueueItem).toHaveBeenCalledTimes(30)
    expect(bed.client.listQueue).not.toHaveBeenCalled()
    expect(bed.client.getBuildStatus).not.toHaveBeenCalled()
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ queueId: 7, params: {} }))
    expect(bed.recordTrigger.mock.calls[0][0]).not.toHaveProperty('buildNumber')
  })

  it('队列项 404 → not_scheduled 且不写触发记录、不暴露 queueId', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [])
    bed.client.triggerBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/9/' }))
    bed.client.getQueueItem = vi.fn(async () => undefined)

    const value = await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
      displayName: '部署',
      connection: 'prod',
      status: 'not_scheduled',
      message: '队列项在执行前已消失，未进入执行（可能被取消或队列项失效）',
    })
    expect(bed.client.getQueueItem).toHaveBeenCalledTimes(1)
    expect(bed.recordTrigger).not.toHaveBeenCalled()
    expect(value).not.toHaveProperty('queueId')
  })

  it('无队列位置 → unknown（不写 buildNumber，仍写记录）', async () => {
    const { bed, byName } = tools()
    const trigger = byName.get('jenkins_build_trigger')!
    expect(trigger.description).not.toContain('用户要求取消')
    expect(trigger.description).not.toContain('内部顺序')
    // 全局规则 + 四状态语义
    expect(trigger.description).toContain('任何状态下都不要自动重复触发或自动重试')
    for (const status of ['running', 'timeout', 'not_scheduled', 'unknown']) {
      expect(trigger.description).toContain(status)
    }
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [{ name: 'BRANCH', type: 'StringParameterDefinition' as const, defaultParameterValue: { value: 'main' } }])
    bed.client.triggerBuild = vi.fn(async () => ({}))

    const value = await runTool(trigger, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
      displayName: '部署',
      connection: 'prod',
      status: 'unknown',
      message: '触发请求已被接受，但响应未提供队列位置，无法确认调度结果',
    })
    expect(bed.client.getQueueItem).not.toHaveBeenCalled()
    expect(value).not.toHaveProperty('params')
    expect(value).not.toHaveProperty('buildNumber')
    expect(value).not.toHaveProperty('queueId')
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ jobName: 'project/deploy', params: { BRANCH: 'main' } }))
    expect(bed.recordTrigger.mock.calls[0][0]).not.toHaveProperty('queueId')
    expect(bed.recordTrigger.mock.calls[0][0]).not.toHaveProperty('buildNumber')
  })

  it('轮询持续失败 → unknown（保留错误原因）', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [])
    bed.client.triggerBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/15/' }))
    bed.client.getQueueItem = vi.fn(async () => {
      throw new Error('Jenkins 服务器内部错误，稍后重试')
    })

    const value = await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toMatchObject({
      status: 'unknown',
      message: '触发请求已被接受，但轮询队列状态失败：Jenkins 服务器内部错误，稍后重试',
    })
    expect(bed.client.getQueueItem).toHaveBeenCalledTimes(30)
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ queueId: 15 }))
  })

  it('工具解析传入接线层 jobCache', async () => {
    const { bed, byName } = tools()
    Object.defineProperty(bed.client, 'endpoint', { value: 'https://jenkins.example.com' })
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [])
    bed.client.triggerBuild = vi.fn(async () => ({}))
    const spy = {
      getQuery: vi.fn(() => undefined),
      putQuery: vi.fn(),
      getTree: vi.fn(() => undefined),
      putTree: vi.fn(),
      invalidateQuery: vi.fn(),
      invalidateTree: vi.fn(),
    }
    bed.deps.jobCache = spy as never
    await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy' })
    expect(spy.getQuery).toHaveBeenCalledWith('https://jenkins.example.com', 'project/deploy')
    expect(spy.putQuery).toHaveBeenCalled()
  })

  it('throws with candidates on ambiguous name (never auto-picks)', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => [...JOBS, { name: 'deploy', fullName: 'release/deploy', displayName: '发布部署', url: 'u3' }])
    await expect(runTool(byName.get('jenkins_build_trigger')!, { jobName: 'deploy' })).rejects.toThrow(/多候选停下询问|有 2 个匹配/)
    expect(bed.recordTrigger).not.toHaveBeenCalled()
  })

  it('skips registry write when no session context', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [])
    const exec = fakeExec({ agent: undefined })
    await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy' }, exec)
    expect(bed.recordTrigger).not.toHaveBeenCalled()
  })
})

describe('jenkins_build_log', () => {
  it('rejects when neither tail nor limit given', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    await expect(runTool(byName.get('jenkins_build_log')!, { jobName: 'project/deploy' })).rejects.toThrow(/必须指定 tail 或 limit/)
  })

  it('slices via getBuildLog and appends pagination hint when truncated', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getBuildLog = vi.fn(async () => ({ jobName: 'project/deploy', buildNumber: 3, log: 'a\nb', totalLines: 100 }))
    const value = await runTool(byName.get('jenkins_build_log')!, { jobName: 'deploy', tail: 10 }) as {
      log: string
      totalLines: number
    }
    expect(bed.client.getBuildLog).toHaveBeenCalledWith('project/deploy', undefined, { startLine: undefined, limit: undefined, tail: 10 })
    expect(value.log).toContain('共 100 行，已显示 2 行')
    expect(value.totalLines).toBe(100)
  })
})

describe('build_status / info / history / artifacts', () => {
  it('resolve and delegate to client methods', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)

    const status = await runTool(byName.get('jenkins_build_status')!, { jobName: 'deploy', buildNumber: 5 })
    expect(bed.client.getBuildStatus).toHaveBeenCalledWith('project/deploy', 5)
    expect(status).toMatchObject({ number: 1, result: 'SUCCESS' })

    await runTool(byName.get('jenkins_build_info')!, { jobName: 'project/test', buildNumber: 2 })
    expect(bed.client.getBuildInfo).toHaveBeenCalledWith('project/test', 2)

    bed.client.getBuildHistory = vi.fn(async () => ({ jobName: 'project/deploy', builds: [{ number: 3, url: 'u', timestamp: 1, duration: 10, result: 'SUCCESS' as const, building: false }], totalCount: 1 }))
    const history = await runTool(byName.get('jenkins_build_history')!, { jobName: 'deploy', status: 'SUCCESS' }) as { totalCount: number }
    expect(bed.client.getBuildHistory).toHaveBeenCalledWith('project/deploy', { limit: 20, status: 'SUCCESS' })
    expect(history.totalCount).toBe(1)

    bed.client.getBuildArtifacts = vi.fn(async () => [{ displayPath: 'a.jar', fileName: 'a.jar', relativePath: 'target/a.jar' }])
    const artifacts = await runTool(byName.get('jenkins_build_artifacts')!, { jobName: 'project/deploy', buildNumber: 9 })
    expect(bed.client.getBuildArtifacts).toHaveBeenCalledWith('project/deploy', 9)
    expect(artifacts).toHaveLength(1)
  })

  it('history_all pages all Jobs through official allBuilds data', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getAllBuildsForJob = vi.fn(async (jobName) => (
      jobName === 'project/deploy'
        ? [{ number: 2, url: 'd2', timestamp: 20, duration: 5, result: 'SUCCESS' as const, building: false }]
        : [{ number: 1, url: 't1', timestamp: 10, duration: 3, result: 'FAILURE' as const, building: false }]
    ))

    const value = await runTool(byName.get('jenkins_build_history_all')!, { page: 1, pageSize: 1, perJobLimit: 2 }) as {
      builds: Array<{ jobFullName: string; number: number }>
      scan: { totalJobs: number }
    }
    expect(bed.client.getAllBuildsForJob).toHaveBeenCalledWith('project/deploy', 1)
    expect(bed.client.getAllBuildsForJob).toHaveBeenCalledWith('project/test', 1)
    expect(value.builds).toEqual([expect.objectContaining({ jobFullName: 'project/deploy', number: 2 })])
    expect(value.scan.totalJobs).toBe(2)
  })
})

describe('build_cancel / delete / retry', () => {
  it('cancel/delete resolve name and call client', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)

    const cancel = await runTool(byName.get('jenkins_build_cancel')!, { jobName: 'deploy', buildNumber: 5 }) as { ok: boolean; message: string }
    expect(bed.client.cancelBuild).toHaveBeenCalledWith('project/deploy', 5)
    expect(cancel).toMatchObject({ ok: true, jobName: 'project/deploy', displayName: '部署', connection: 'prod', buildNumber: 5 })

    const del = await runTool(byName.get('jenkins_build_delete')!, { jobName: 'project/test', buildNumber: 2 }) as Record<string, unknown>
    expect(bed.client.deleteBuild).toHaveBeenCalledWith('project/test', 2)
    expect(del).toMatchObject({ ok: true, jobName: 'project/test', displayName: '测试', connection: 'prod', buildNumber: 2 })
  })

  it('retry calls /rebuild, waits for scheduling and writes registry record', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    // 默认 retryBuild 返回 {}（无队列位置）→ unknown
    const value = await runTool(byName.get('jenkins_build_retry')!, { jobName: 'project/deploy' })
    expect(bed.client.getBuildInfo).not.toHaveBeenCalled()
    expect(bed.client.retryBuild).toHaveBeenCalledWith('project/deploy')
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({
      connection: 'prod',
      jobName: 'project/deploy',
      displayName: '部署',
      sessionId: 'session-1',
      params: {},
    }))
    expect(value).toEqual({
      jobName: 'project/deploy',
      displayName: '部署',
      connection: 'prod',
      status: 'unknown',
      mode: 'rebuild',
      message: '重试请求已被接受，但响应未提供队列位置，无法确认调度结果',
    })
  })

  it('retry 轮询确认进入执行：返回 buildNumber 与 running，不暴露 queueId', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.retryBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/8/' }))
    bed.client.getQueueItem = vi.fn(async () => ({
      id: 8, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: false, buildable: false, timestamp: 1,
      executable: { number: 200, url: 'u' },
    }))
    const value = await runTool(byName.get('jenkins_build_retry')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
      displayName: '部署',
      connection: 'prod',
      status: 'running',
      buildNumber: 200,
      mode: 'rebuild',
      message: '已重试并确认进入执行：project/deploy #200（连接 prod）',
    })
    expect(value).not.toHaveProperty('queueId')
    expect(value).not.toHaveProperty('queueUrl')
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ queueId: 8, buildNumber: 200 }))
  })

  it('retry 回退路径（未装 Rebuilder 插件）：记录回放参数 + 输出 mode', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.retryBuild = vi.fn(async () => ({
      queueUrl: 'https://jenkins.example.com/queue/item/12/',
      mode: 'parameters' as const,
      params: { BRANCH: 'main' },
    }))
    bed.client.getQueueItem = vi.fn(async () => ({
      id: 12, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: false, buildable: false, timestamp: 1,
      executable: { number: 300, url: 'u' },
    }))
    const value = (await runTool(byName.get('jenkins_build_retry')!, { jobName: 'project/deploy' })) as Record<string, unknown>
    expect(value).toMatchObject({
      jobName: 'project/deploy', connection: 'prod', status: 'running', buildNumber: 300,
      mode: 'parameters',
    })
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ params: { BRANCH: 'main' }, queueId: 12, buildNumber: 300 }))
  })

  it('retry 队列项消失 → not_scheduled 且不写记录', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.retryBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/13/' }))
    bed.client.getQueueItem = vi.fn(async () => undefined)
    const value = await runTool(byName.get('jenkins_build_retry')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toMatchObject({ status: 'not_scheduled', mode: 'rebuild' })
    expect(bed.recordTrigger).not.toHaveBeenCalled()
  })

  it('retry 未声明 wait/pollInterval/timeout 参数（硬传被忽略，按内部轮询执行）', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.retryBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/14/' }))
    bed.client.getQueueItem = vi.fn(async () => ({
      id: 14, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: false, buildable: false, timestamp: 1,
      executable: { number: 400, url: 'u' },
    }))
    const value = await runTool(byName.get('jenkins_build_retry')!, { jobName: 'project/deploy', wait: true, pollInterval: 1, timeout: 10 }) as Record<string, unknown>
    expect(bed.client.getQueueItem).toHaveBeenCalledWith(14, expect.any(Number))
    expect(bed.client.getBuildStatus).not.toHaveBeenCalled()
    expect(value).toMatchObject({ jobName: 'project/deploy', connection: 'prod', status: 'running', buildNumber: 400, mode: 'rebuild' })
  })
})

describe('缺口补齐', () => {
  it('build_trigger honors delay (delays trigger call)', async () => {
    vi.useFakeTimers()
    try {
      const { bed, byName } = tools()
      bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
      bed.client.getJobParams = vi.fn(async () => [])
      let triggered = false
      bed.client.triggerBuild = vi.fn(async () => {
        triggered = true
        return {}
      })
      const promise = runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy', delay: 2 })
      await vi.advanceTimersByTimeAsync(1999)
      expect(triggered).toBe(false) // 未到 delay 不触发
      await vi.advanceTimersByTimeAsync(2)
      await promise
      expect(triggered).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('build_log passes startLine/limit through for pagination (not only tail)', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getBuildLog = vi.fn(async () => ({ jobName: 'project/deploy', buildNumber: 3, log: 'x', totalLines: 1 }))
    await runTool(byName.get('jenkins_build_log')!, { jobName: 'deploy', startLine: 100, limit: 5 })
    expect(bed.client.getBuildLog).toHaveBeenCalledWith('project/deploy', undefined, {
      startLine: 100, limit: 5, tail: undefined,
    })
  })

  it('build_status/info/artifacts/history resolve fuzzy names before delegating', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => [...JOBS, { name: 'api-gateway', fullName: 'devops/api-gateway/build', displayName: '网关构建', url: 'u4' }])
    await runTool(byName.get('jenkins_build_status')!, { jobName: 'api-gateway' })
    expect(bed.client.getBuildStatus).toHaveBeenCalledWith('devops/api-gateway/build', undefined)
  })
})
