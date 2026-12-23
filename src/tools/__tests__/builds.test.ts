/**
 * 构建类工具单测：build_trigger/status/info/log/history/retry/cancel/delete/artifacts。
 * 覆盖：trigger 解析→合并参数→触发→写注册表、wait 流转、多候选停下询问、
 * log tail/limit 强制与超限提示、cancel/delete/retry 基础。
 */
import { describe, expect, it, vi } from 'vitest'

import { defineBuildTools } from '../builds.js'
import { JenkinsApiError } from '../../jenkins/client.js'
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
      executable: { number: 101, url: 'https://jenkins.example.com/job/project/job/deploy/101/' },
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
      connection: 'prod',
      status: 'running',
      buildNumber: 101,
      buildUrl: 'https://jenkins.example.com/job/project/job/deploy/101/',
      message: '已触发并确认进入执行：project/deploy #101（连接 prod）',
    })
    expect(value).not.toHaveProperty('queueId')
    expect(value).not.toHaveProperty('queueUrl')
    // 触发接受即写 queued 记录（无 buildNumber）；轮询确认后 markScheduled 补构建号与 running
    expect(bed.recordTrigger).toHaveBeenCalledWith({
      connection: 'prod',
      jobName: 'project/deploy',
      displayName: '部署',
      queueId: 42,
      params: { BRANCH: 'fix' },
      sessionId: 'session-1',
      workspaceId: UNKNOWN_WORKSPACE_ID,
      workspaceName: undefined,
    })
    expect(bed.markScheduled).toHaveBeenCalledWith('rec-1', 101)
  })

  it('returns lossless JSON with no undefined fields for all statuses', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [])
    bed.client.triggerBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/42/' }))
    bed.client.getQueueItem = vi.fn(async () => ({
      id: 42, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: false, buildable: false, timestamp: 1,
      executable: { number: 7, url: 'https://jenkins.example.com/job/project/job/deploy/7/' },
    }))

    const value = await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
      connection: 'prod',
      status: 'running',
      buildNumber: 7,
      buildUrl: 'https://jenkins.example.com/job/project/job/deploy/7/',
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
      connection: 'prod',
      status: 'timeout',
      message: '已等待 60 秒，构建仍在排队：Waiting for next available executor',
    })
    // 默认 2s×30 的第 30 刻度落在 t=60s（剩余预算 0），60s 硬预算先生效 → 29 次有效请求
    expect(bed.client.getQueueItem).toHaveBeenCalledTimes(29)
    expect(bed.client.listQueue).not.toHaveBeenCalled()
    expect(bed.client.getBuildStatus).not.toHaveBeenCalled()
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ queueId: 7, params: {} }))
    expect(bed.recordTrigger.mock.calls[0][0]).not.toHaveProperty('buildNumber')
  })

  it('队列项 404 → not_scheduled：先写 queued 记录后按条件移除、不暴露 queueId', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [])
    bed.client.triggerBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/9/' }))
    bed.client.getQueueItem = vi.fn(async () => undefined)

    const value = await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
      connection: 'prod',
      status: 'not_scheduled',
      message: '队列项在执行前已消失，未进入执行（可能被取消或队列项失效）',
    })
    expect(bed.client.getQueueItem).toHaveBeenCalledTimes(1)
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ queueId: 9 }))
    expect(bed.removeUnscheduled).toHaveBeenCalledWith('rec-1')
    expect(bed.deleteRecord).not.toHaveBeenCalled()
    expect(value).not.toHaveProperty('queueId')
  })

  it('无队列位置 → unknown（不写 buildNumber，仍写记录）', async () => {
    const { bed, byName } = tools()
    const trigger = byName.get('jenkins_build_trigger')!
    expect(trigger.description).not.toContain('用户要求取消')
    expect(trigger.description).not.toContain('内部顺序')
    expect(trigger.description).toContain('优先直接调用此工具触发构建，不要额外调用其他工具')
    expect(trigger.description).toContain('buildUrl')
    expect(trigger.description).toContain('Markdown')
    // 全局规则 + 六状态语义
    expect(trigger.description).toContain('任何状态下都不要自动重复触发或自动重试')
    for (const status of ['running', 'timeout', 'not_scheduled', 'unknown', 'not_found', 'ambiguous']) {
      expect(trigger.description).toContain(status)
    }
    expect(trigger.description).toContain('candidates 列出候选')
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getJobParams = vi.fn(async () => [{ name: 'BRANCH', type: 'StringParameterDefinition' as const, defaultParameterValue: { value: 'main' } }])
    bed.client.triggerBuild = vi.fn(async () => ({}))

    const value = await runTool(trigger, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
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
    // 默认 2s×30 的第 30 刻度落在 t=60s（剩余预算 0），60s 硬预算先生效 → 29 次有效请求
    expect(bed.client.getQueueItem).toHaveBeenCalledTimes(29)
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

  it('匹配到多个任务 → 正常返回 ambiguous + candidates（不触发、不写记录、不自动选择）', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => [...JOBS, { name: 'deploy', fullName: 'release/deploy', displayName: '发布部署', url: 'u3', color: 'grey' }])
    const value = await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      connection: 'prod',
      status: 'ambiguous',
      candidates: [
        expect.objectContaining({ fullName: 'project/deploy', name: 'deploy', displayName: '部署', score: 60 }),
        expect.objectContaining({ fullName: 'release/deploy', name: 'deploy', displayName: '发布部署', score: 60 }),
      ],
      message: '任务名 "deploy" 有 2 个匹配（project/deploy、release/deploy…），请指定完整路径（多候选停下询问，绝不自动选择）',
    })
    expect(value).not.toHaveProperty('jobName')
    expect(value).not.toHaveProperty('displayName')
    expect(value).not.toHaveProperty('buildNumber')
    expect(bed.client.getJobParams).not.toHaveBeenCalled()
    expect(bed.client.triggerBuild).not.toHaveBeenCalled()
    expect(bed.recordTrigger).not.toHaveBeenCalled()
  })

  it('未找到任务 → 正常返回 not_found（不触发、不写记录）', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    const value = await runTool(byName.get('jenkins_build_trigger')!, { jobName: 'no-such-job' }) as Record<string, unknown>
    expect(value).toEqual({
      connection: 'prod',
      status: 'not_found',
      message: '未找到任务 "no-such-job"，请核对名称或完整路径',
    })
    expect(value).not.toHaveProperty('jobName')
    expect(value).not.toHaveProperty('displayName')
    expect(value).not.toHaveProperty('candidates')
    expect(bed.client.triggerBuild).not.toHaveBeenCalled()
    expect(bed.recordTrigger).not.toHaveBeenCalled()
  })

  it('jobName 为空或纯空白仍抛错（入参错误）', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    await expect(runTool(byName.get('jenkins_build_trigger')!, { jobName: '   ' })).rejects.toThrow('任务名不能为空')
    expect(bed.client.triggerBuild).not.toHaveBeenCalled()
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
  it('cancel 停止后轮询至 ABORTED → canceled（返回 status，无 ok/displayName）', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getBuildStatus = vi.fn(async () => ({ number: 5, url: 'u', building: false, result: 'ABORTED' as const }))

    const cancel = await runTool(byName.get('jenkins_build_cancel')!, { jobName: 'deploy', buildNumber: 5 }) as Record<string, unknown>
    expect(bed.client.cancelBuild).toHaveBeenCalledWith('project/deploy', 5)
    expect(bed.client.getBuildStatus).toHaveBeenCalledWith('project/deploy', 5, expect.any(Number))
    expect(cancel).toEqual({
      status: 'canceled',
      jobName: 'project/deploy',
      connection: 'prod',
      buildNumber: 5,
      message: '已确认停止：project/deploy #5（连接 prod）',
    })
    expect(cancel).not.toHaveProperty('ok')
    expect(cancel).not.toHaveProperty('displayName')
    expect(bed.syncBuildOutcome).toHaveBeenCalledWith({
      connection: 'prod', jobName: 'project/deploy', buildNumber: 5, result: 'ABORTED',
    })
  })

  it('cancel 停止生效前构建已结束 → finished 并带 result', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getBuildStatus = vi.fn(async () => ({ number: 5, url: 'u', building: false, result: 'SUCCESS' as const }))
    const value = await runTool(byName.get('jenkins_build_cancel')!, { jobName: 'deploy', buildNumber: 5 }) as Record<string, unknown>
    expect(value).toEqual({
      status: 'finished',
      jobName: 'project/deploy',
      connection: 'prod',
      buildNumber: 5,
      result: 'SUCCESS',
      message: '构建在停止生效前已结束：project/deploy #5（result=SUCCESS）',
    })
    expect(bed.syncBuildOutcome).toHaveBeenCalledWith({
      connection: 'prod', jobName: 'project/deploy', buildNumber: 5, result: 'SUCCESS',
    })
  })

  it('cancel 轮询耗尽仍运行 → timeout；查询持续失败 → unknown', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getBuildStatus = vi.fn(async () => ({ number: 5, url: 'u', building: true }))
    const timeout = await runTool(byName.get('jenkins_build_cancel')!, { jobName: 'deploy', buildNumber: 5 }) as Record<string, unknown>
    expect(timeout).toEqual({
      status: 'timeout',
      jobName: 'project/deploy',
      connection: 'prod',
      buildNumber: 5,
      message: '已等待 60 秒，已请求停止但构建仍在运行',
    })
    expect(bed.client.getBuildStatus).toHaveBeenCalledTimes(29)
    expect(timeout).not.toHaveProperty('result')
    expect(bed.syncBuildOutcome).not.toHaveBeenCalled()

    bed.client.getBuildStatus = vi.fn(async () => {
      throw new Error('Jenkins 服务器内部错误，稍后重试')
    })
    const unknown = await runTool(byName.get('jenkins_build_cancel')!, { jobName: 'deploy', buildNumber: 5 }) as Record<string, unknown>
    expect(unknown).toEqual({
      status: 'unknown',
      jobName: 'project/deploy',
      connection: 'prod',
      buildNumber: 5,
      message: '停止请求已被接受，但查询构建状态失败：Jenkins 服务器内部错误，稍后重试',
    })
  })

  it('cancel 轮询遇到 404 → 立即 unknown 不同步记录，不空转满预算', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.getBuildStatus = vi.fn(async () => {
      throw new JenkinsApiError('not-found', '未找到构建，可能已被删除', 404)
    })
    const value = await runTool(byName.get('jenkins_build_cancel')!, { jobName: 'deploy', buildNumber: 5 }) as Record<string, unknown>
    expect(value).toEqual({
      status: 'unknown',
      jobName: 'project/deploy',
      connection: 'prod',
      buildNumber: 5,
      message: '停止请求已被接受，但查询构建状态失败：未找到构建，可能已被删除',
    })
    expect(bed.client.getBuildStatus).toHaveBeenCalledTimes(1)
    expect(bed.syncBuildOutcome).not.toHaveBeenCalled()
  })

  it('cancel 工具说明明确 canceled/finished 无需再调用 jenkins_build_status', () => {
    const { byName } = tools()
    const cancel = byName.get('jenkins_build_cancel')!
    expect(cancel.description).toContain('canceled：已确认停止，直接汇报，无需再调用 jenkins_build_status')
    expect(cancel.description).toContain('finished：停止生效前构建已自行结束，result 即最终构建结果；直接按该结果汇报，无需再调用 jenkins_build_status')
    expect(cancel.description).not.toContain('停止为异步')
  })

  it('delete 返回 ok 与身份字段，不含 displayName', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    const del = await runTool(byName.get('jenkins_build_delete')!, { jobName: 'project/test', buildNumber: 2 }) as Record<string, unknown>
    expect(bed.client.deleteBuild).toHaveBeenCalledWith('project/test', 2)
    expect(del).toEqual({
      ok: true,
      jobName: 'project/test',
      connection: 'prod',
      buildNumber: 2,
      message: '已删除构建 project/test #2',
    })
    expect(del).not.toHaveProperty('displayName')
    expect(bed.removeByBuild).toHaveBeenCalledWith('prod', 'project/test', 2)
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
      executable: { number: 200, url: 'https://jenkins.example.com/job/project/job/deploy/200/' },
    }))
    const value = await runTool(byName.get('jenkins_build_retry')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toEqual({
      jobName: 'project/deploy',
      connection: 'prod',
      status: 'running',
      buildNumber: 200,
      buildUrl: 'https://jenkins.example.com/job/project/job/deploy/200/',
      mode: 'rebuild',
      message: '已重试并确认进入执行：project/deploy #200（连接 prod）',
    })
    expect(value).not.toHaveProperty('queueId')
    expect(value).not.toHaveProperty('queueUrl')
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ queueId: 8 }))
    expect(bed.markScheduled).toHaveBeenCalledWith('rec-1', 200)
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
      executable: { number: 300, url: 'https://jenkins.example.com/job/project/job/deploy/300/' },
    }))
    const value = (await runTool(byName.get('jenkins_build_retry')!, { jobName: 'project/deploy' })) as Record<string, unknown>
    expect(value).toMatchObject({
      jobName: 'project/deploy', connection: 'prod', status: 'running', buildNumber: 300,
      mode: 'parameters',
    })
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ params: { BRANCH: 'main' }, queueId: 12 }))
    expect(bed.markScheduled).toHaveBeenCalledWith('rec-1', 300)
  })

  it('retry 队列项消失 → not_scheduled 且不写记录', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.retryBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/13/' }))
    bed.client.getQueueItem = vi.fn(async () => undefined)
    const value = await runTool(byName.get('jenkins_build_retry')!, { jobName: 'project/deploy' }) as Record<string, unknown>
    expect(value).toMatchObject({ status: 'not_scheduled', mode: 'rebuild' })
    expect(bed.recordTrigger).toHaveBeenCalledWith(expect.objectContaining({ queueId: 13 }))
    expect(bed.removeUnscheduled).toHaveBeenCalledWith('rec-1')
    expect(bed.deleteRecord).not.toHaveBeenCalled()
  })

  it('retry 解析失败与触发同构：ambiguous 带 candidates 与 mode，not_found 不带 candidates', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => [...JOBS, { name: 'deploy', fullName: 'release/deploy', displayName: '发布部署', url: 'u3' }])
    const ambiguous = await runTool(byName.get('jenkins_build_retry')!, { jobName: 'deploy' }) as Record<string, unknown>
    expect(ambiguous).toMatchObject({
      connection: 'prod',
      status: 'ambiguous',
      mode: 'rebuild',
      candidates: [
        expect.objectContaining({ fullName: 'project/deploy' }),
        expect.objectContaining({ fullName: 'release/deploy' }),
      ],
    })
    expect(ambiguous).not.toHaveProperty('jobName')
    expect(bed.client.retryBuild).not.toHaveBeenCalled()
    expect(bed.recordTrigger).not.toHaveBeenCalled()

    const notFound = await runTool(byName.get('jenkins_build_retry')!, { jobName: 'missing-job' }) as Record<string, unknown>
    expect(notFound).toEqual({
      connection: 'prod',
      status: 'not_found',
      mode: 'rebuild',
      message: '未找到任务 "missing-job"，请核对名称或完整路径',
    })
    expect(notFound).not.toHaveProperty('candidates')
    expect(bed.client.retryBuild).not.toHaveBeenCalled()
  })

  it('retry 工具说明包含六种状态与 mode 说明', () => {
    const { byName } = tools()
    const retry = byName.get('jenkins_build_retry')!
    for (const status of ['running', 'timeout', 'not_scheduled', 'unknown', 'not_found', 'ambiguous']) {
      expect(retry.description).toContain(status)
    }
    expect(retry.description).toContain('任何状态下都不要自动重复触发或自动重试')
    expect(retry.description).toContain('candidates 列出候选')
    expect(retry.description).toContain('mode')
  })

  it('retry 未声明 wait/pollInterval/timeout 参数（硬传被忽略，按内部轮询执行）', async () => {
    const { bed, byName } = tools()
    bed.client.getAllJobsRecursive = vi.fn(async () => JOBS)
    bed.client.retryBuild = vi.fn(async () => ({ queueUrl: 'https://jenkins.example.com/queue/item/14/' }))
    bed.client.getQueueItem = vi.fn(async () => ({
      id: 14, task: { name: 'deploy', url: 'u' }, stuck: false, blocked: false, buildable: false, timestamp: 1,
      executable: { number: 400, url: 'https://jenkins.example.com/job/project/job/deploy/400/' },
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
