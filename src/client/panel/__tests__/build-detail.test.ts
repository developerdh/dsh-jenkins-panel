/**
 * 构建详情单测
 *
 * 覆盖：状态→操作按钮显隐（opButtonsFor）、日志请求参数契约（logQueryFor，红线：
 * tail/limit 必带）、失败行判定（isErrorLine）、耗时/时间格式化、产物下载 URL、
 * entry.status 兜底（deriveState）；构建参数区的默认收起态用静态渲染首屏断言
 * （effects 不执行，参数只来自 entry.params）。
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { artifactDownloadUrl } from '../../api.js'
import {
  BuildDetailView,
  buildJobLink,
  buildStatusDotClass,
  buildStatusDotTitle,
  deriveState,
  entryParams,
  extractBuildParams,
  formatDuration,
  formatTime,
  GONE_NOTICE_ACTION_LEAD,
  goneNotice,
  goneNoticeReason,
  isSelfHandledClick,
  opButtonsFor,
  selectPreviewParams,
  type BuildDetailEntry,
} from '../build-detail-view.js'
import {
  appendLogChunk,
  canNextPage,
  canPrevPage,
  displayedLogView,
  isErrorLine,
  isFollowing,
  isLastPage,
  isNearLogBottom,
  LAST_PAGE_ANCHOR,
  lastPageStart,
  LOG_PAGE_SIZE,
  logQueryFor,
  nextPageStart,
  pageRangeText,
  phaseOf,
  prevPageLimit,
  prevPageStart,
  SCROLL_EDGE_THRESHOLD,
  shouldShowScrollButton,
  shouldStickOnAppend,
  splitLogLines,
  stripLogHint,
} from '../build-log-view.js'

describe('buildStatusDotClass / buildStatusDotTitle（标题头状态点映射）', () => {
  it('queued → queued（黄），building → run（蓝，CSS 自带闪烁）', () => {
    expect(buildStatusDotClass({ building: false, queued: true })).toBe('jenkins_stQueued')
    expect(buildStatusDotClass({ building: true, queued: false })).toBe('jenkins_stRun')
    expect(buildStatusDotTitle({ building: true, queued: false })).toBe('构建中')
  })

  it('terminal results map to ok/fail/aborted/warn', () => {
    expect(buildStatusDotClass({ building: false, queued: false, result: 'SUCCESS' })).toBe('jenkins_stOk')
    expect(buildStatusDotClass({ building: false, queued: false, result: 'FAILURE' })).toBe('jenkins_stFail')
    expect(buildStatusDotClass({ building: false, queued: false, result: 'ABORTED' })).toBe('jenkins_stAborted')
    expect(buildStatusDotClass({ building: false, queued: false, result: 'UNSTABLE' })).toBe('jenkins_stWarn')
    expect(buildStatusDotClass({ building: false, queued: false })).toBe('jenkins_stWarn')
  })
})

describe('opButtonsFor（状态 → 操作按钮显隐，ui-button-states.md 矩阵）', () => {
  it('running build: cancel only（运行中不能重试/删除）', () => {
    expect(opButtonsFor({ building: true, queued: false })).toEqual({ retry: false, cancel: true, delete: false })
  })

  it('queued build: cancel only', () => {
    expect(opButtonsFor({ building: false, queued: true })).toEqual({ retry: false, cancel: true, delete: false })
  })

  it('terminal build: retry + delete（含 unstable），no cancel', () => {
    expect(opButtonsFor({ building: false, queued: false, result: 'SUCCESS' })).toEqual({ retry: true, cancel: false, delete: true })
    expect(opButtonsFor({ building: false, queued: false, result: 'FAILURE' })).toMatchObject({ retry: true, delete: true, cancel: false })
    expect(opButtonsFor({ building: false, queued: false, result: 'UNSTABLE' })).toMatchObject({ retry: true, delete: true, cancel: false })
    expect(opButtonsFor({ building: false, queued: false, result: 'ABORTED' })).toMatchObject({ retry: true, delete: true, cancel: false })
  })

  it('unknown state: no ops（无终态 result 不显示重试/删除）', () => {
    expect(opButtonsFor({ building: false, queued: false, result: undefined })).toEqual({ retry: false, cancel: false, delete: false })
  })
})

describe('logQueryFor（日志请求参数契约：tail/limit 必带，禁全量）', () => {
  it('tail mode always carries tail', () => {
    expect(logQueryFor({ kind: 'tail' }, { buildNumber: 3 })).toEqual({ buildNumber: 3, tail: LOG_PAGE_SIZE })
    expect(logQueryFor({ kind: 'tail' }, { pageSize: 100 })).toEqual({ tail: 100 })
  })

  it('page mode always carries start + limit', () => {
    expect(logQueryFor({ kind: 'page', start: 400 }, { buildNumber: 3 })).toEqual({ buildNumber: 3, start: 400, limit: LOG_PAGE_SIZE })
    expect(logQueryFor({ kind: 'page', start: 0, limit: 47 }, { buildNumber: 3 })).toEqual({ buildNumber: 3, start: 0, limit: 47 })
  })

  it('last-page anchor requests tail snapshot', () => {
    expect(logQueryFor({ kind: 'page', start: LAST_PAGE_ANCHOR }, { buildNumber: 3 })).toEqual({ buildNumber: 3, tail: LOG_PAGE_SIZE })
  })

  it('never omits both tail and limit (red line: no unbounded fetch)', () => {
    const tail = logQueryFor({ kind: 'tail' })
    const page = logQueryFor({ kind: 'page', start: 0 })
    expect(tail.tail ?? tail.limit).toBeDefined()
    expect(page.tail ?? page.limit).toBeDefined()
    expect(page.limit).toBeDefined()
  })
})

describe('phaseOf（阶段派生：排队 > 构建中 > 结束）', () => {
  it('maps queued/building to phases', () => {
    expect(phaseOf(true, false)).toBe('queued')
    expect(phaseOf(true, true)).toBe('queued')
    expect(phaseOf(false, true)).toBe('running')
    expect(phaseOf(false, false)).toBe('ended')
  })
})

describe('分页窗口纯函数（从末尾向前 200 行）', () => {
  it('450 行：末页 251–450，上一页依次 51–250、1–50，下一页回 251–450', () => {
    const total = 450
    const count = 200
    const last = lastPageStart(total, count)
    expect(last).toBe(250)
    expect(pageRangeText(last, count, total)).toBe('第 251–450 行 / 共 450 行')
    expect(isLastPage(last, count, total)).toBe(true)
    expect(canPrevPage(last)).toBe(true)
    expect(canNextPage(last, count, total)).toBe(false)

    const p2 = prevPageStart(last)
    expect(p2).toBe(50)
    expect(pageRangeText(p2, count, total)).toBe('第 51–250 行 / 共 450 行')
    expect(isLastPage(p2, count, total)).toBe(false)
    expect(canNextPage(p2, count, total)).toBe(true)
    expect(nextPageStart(p2, count)).toBe(250)

    const p1 = prevPageStart(p2)
    expect(p1).toBe(0)
    expect(canPrevPage(p1)).toBe(false)
    expect(isLastPage(p1, count, total)).toBe(false)

    const back1 = nextPageStart(p1, 50)
    expect(back1).toBe(50)
    expect(pageRangeText(back1, count, total)).toBe('第 51–250 行 / 共 450 行')
    expect(nextPageStart(back1, count)).toBe(250)
  })

  it('120 行：唯一一页 1–120，三个导航均禁用', () => {
    const start = lastPageStart(120, 120)
    expect(start).toBe(0)
    expect(pageRangeText(start, 120, 120)).toBe('第 1–120 行 / 共 120 行')
    expect(canPrevPage(start)).toBe(false)
    expect(canNextPage(start, 120, 120)).toBe(false)
    expect(isLastPage(start, 120, 120)).toBe(true)
  })

  it('200 行整页：单页且无下一页', () => {
    const start = lastPageStart(200, 200)
    expect(start).toBe(0)
    expect(canPrevPage(start)).toBe(false)
    expect(canNextPage(start, 200, 200)).toBe(false)
    expect(isLastPage(start, 200, 200)).toBe(true)
  })

  it('847 行（非 200 整倍）：首页按剩余行数截断为 1–47，且与下一页互为逆操作', () => {
    const total = 847
    const count = 200
    const last = lastPageStart(total, count)
    expect(last).toBe(647)
    expect(pageRangeText(last, count, total)).toBe('第 648–847 行 / 共 847 行')

    const p2 = prevPageStart(last)
    expect(p2).toBe(447)
    const p3 = prevPageStart(p2)
    expect(p3).toBe(247)
    const p4 = prevPageStart(p3)
    expect(p4).toBe(47)
    expect(pageRangeText(p4, count, total)).toBe('第 48–247 行 / 共 847 行')

    // 再翻上一页：起点 0，行数截断为 47（不是 200，避免 48–200 与当前页重叠）
    const p1 = prevPageStart(p4)
    const p1Limit = prevPageLimit(p4)
    expect(p1).toBe(0)
    expect(p1Limit).toBe(47)
    expect(pageRangeText(p1, p1Limit, total)).toBe('第 1–47 行 / 共 847 行')
    expect(isLastPage(p1, p1Limit, total)).toBe(false)
    expect(canPrevPage(p1)).toBe(false)
    expect(canNextPage(p1, p1Limit, total)).toBe(true)

    // 下一页从首页末尾回到第 48–247 行
    expect(nextPageStart(p1, p1Limit)).toBe(47)
  })

  it('prevPageLimit：非首页为 200，首页按起点截断', () => {
    expect(prevPageLimit(647)).toBe(200)
    expect(prevPageLimit(250)).toBe(200)
    expect(prevPageLimit(47)).toBe(47)
    expect(prevPageLimit(0)).toBe(0)
  })
})

describe('displayedLogView（切换加载期间沿用旧视图解释旧内容）', () => {
  it('新视图数据未落地时返回已加载视图，落地后返回当前视图', () => {
    const oldView = { kind: 'page' as const, start: 47, limit: 200 }
    const newView = { kind: 'page' as const, start: 0, limit: 47 }
    expect(displayedLogView(newView, 'page:47:200', 'page:0:47', oldView)).toEqual(oldView)
    expect(displayedLogView(newView, 'page:0:47', 'page:0:47', oldView)).toEqual(newView)
    expect(displayedLogView(newView, null, 'page:0:47', null)).toEqual(newView)
  })
})

describe('stripLogHint / splitLogLines（分页提示剥离与行数口径）', () => {
  it('strips route pagination hint line', () => {
    const log = 'l1\nl2\n…（日志共 500 行，已显示 2 行；可用 start/limit 分页查看更多）'
    expect(stripLogHint(log)).toBe('l1\nl2')
    expect(splitLogLines(log)).toEqual(['l1', 'l2'])
  })

  it('drops trailing newline empty line', () => {
    expect(splitLogLines('l1\nl2\n')).toEqual(['l1', 'l2'])
    expect(splitLogLines('l1\nl2')).toEqual(['l1', 'l2'])
    expect(splitLogLines('')).toEqual([])
  })
})

describe('appendLogChunk（增量追加：连续行号与总行数更新）', () => {
  const base = (totalLines: number, count: number) => {
    const start = totalLines - count
    const log = Array.from({ length: count }, (_, i) => `line${start + i + 1}`).join('\n')
    return { jobName: 'job', buildNumber: 1, log, totalLines }
  }

  it('初始尾部 200 行（共 500 行）+ 追加 30 行 → 总行数 530、行号连续', () => {
    const chunk = Array.from({ length: 30 }, (_, i) => `line${501 + i}`).join('\n') + '\n'
    const out = appendLogChunk(base(500, 200), chunk)
    expect(out.totalLines).toBe(530)
    const lines = splitLogLines(out.log)
    expect(lines).toHaveLength(230)
    expect(lines[0]).toBe('line301')
    expect(lines[229]).toBe('line530')
  })

  it('剥离旧快照分页提示后再追加，不把提示留在日志中间', () => {
    const prev = {
      jobName: 'job',
      buildNumber: 1,
      log: 'line301\nline302\nline303\n…（日志共 500 行，已显示 3 行；可用 start/limit 分页查看更多）',
      totalLines: 500,
    }
    const out = appendLogChunk(prev, 'line304\n')
    expect(out.totalLines).toBe(501)
    expect(out.log).toBe('line301\nline302\nline303\nline304\n')
  })

  it('空块保持原输出不变', () => {
    const prev = base(500, 200)
    expect(appendLogChunk(prev, '')).toBe(prev)
  })

  it('同行续写（continuing）：不补换行、不再新增行号，总行数只按完整换行增长', () => {
    const prev = { jobName: 'job', buildNumber: 1, log: 'Running tests', totalLines: 500 }
    const out = appendLogChunk(prev, ' 50%\nstep 2\n', { continuing: true })
    expect(out.log).toBe('Running tests 50%\nstep 2\n')
    expect(splitLogLines(out.log)).toEqual(['Running tests 50%', 'step 2'])
    expect(out.totalLines).toBe(501)

    // 连续两块都在半行处切分：拼回同一行，不产生额外行
    const mid = appendLogChunk(prev, ' 2', { continuing: true })
    expect(mid.log).toBe('Running tests 2')
    expect(mid.totalLines).toBe(500)
    const done = appendLogChunk(mid, '5%\n', { continuing: true })
    expect(done.log).toBe('Running tests 25%\n')
    expect(done.totalLines).toBe(500)
  })
})

describe('shouldShowScrollButton（滚动悬浮按钮显隐）', () => {
  const metrics = (scrollTop: number, clientHeight = 400, scrollHeight = 1000) => ({ scrollTop, clientHeight, scrollHeight })

  it('不可滚动时两个按钮都不显示', () => {
    const m = { scrollTop: 0, clientHeight: 400, scrollHeight: 400 }
    expect(shouldShowScrollButton(m, 'top')).toBe(false)
    expect(shouldShowScrollButton(m, 'bottom')).toBe(false)
  })

  it('顶部只显示 ↓、底部只显示 ↑、中间两个都显示', () => {
    expect(shouldShowScrollButton(metrics(0), 'top')).toBe(false)
    expect(shouldShowScrollButton(metrics(0), 'bottom')).toBe(true)
    expect(shouldShowScrollButton(metrics(300), 'top')).toBe(true)
    expect(shouldShowScrollButton(metrics(300), 'bottom')).toBe(true)
    expect(shouldShowScrollButton(metrics(600), 'top')).toBe(true)
    expect(shouldShowScrollButton(metrics(600), 'bottom')).toBe(false)
  })

  it('阈值边界：超过 24 才显示', () => {
    expect(shouldShowScrollButton(metrics(SCROLL_EDGE_THRESHOLD), 'top')).toBe(false)
    expect(shouldShowScrollButton(metrics(SCROLL_EDGE_THRESHOLD + 1), 'top')).toBe(true)
    expect(shouldShowScrollButton(metrics(600 - SCROLL_EDGE_THRESHOLD), 'bottom')).toBe(false)
    expect(shouldShowScrollButton(metrics(600 - SCROLL_EDGE_THRESHOLD - 1), 'bottom')).toBe(true)
  })
})

describe('自动吸底与「回到顶部」互斥（shouldStickOnAppend / isNearLogBottom）', () => {
  const metrics = (scrollTop: number, clientHeight = 400, scrollHeight = 1000) => ({ scrollTop, clientHeight, scrollHeight })

  it('贴近底部阈值内（含不可滚动）才算贴近底部', () => {
    expect(isNearLogBottom({ scrollTop: 0, clientHeight: 400, scrollHeight: 400 })).toBe(true)
    expect(isNearLogBottom(metrics(600))).toBe(true)
    expect(isNearLogBottom(metrics(600 - SCROLL_EDGE_THRESHOLD))).toBe(true)
    expect(isNearLogBottom(metrics(600 - SCROLL_EDGE_THRESHOLD - 1))).toBe(false)
    expect(isNearLogBottom(metrics(0))).toBe(false)
  })

  it('followOn 仍开但用户上滚/点 ↑ 脱离底部时不再吸底；回到贴近底部或重开跟随后恢复', () => {
    expect(shouldStickOnAppend(true, true)).toBe(true)
    expect(shouldStickOnAppend(true, false)).toBe(false)
    expect(shouldStickOnAppend(false, true)).toBe(false)
  })
})

describe('isErrorLine（失败高亮判定）', () => {
  it('flags [ERROR] and error lines, ignores normal lines', () => {
    expect(isErrorLine('[ERROR] image pull backoff')).toBe(true)
    expect(isErrorLine('Error from server: timeout')).toBe(true)
    expect(isErrorLine('error: command not found')).toBe(true)
    expect(isErrorLine('  12  [Pipeline] stage: Deploy')).toBe(false)
    expect(isErrorLine('SUCCESS — build finished')).toBe(false)
  })
})

describe('isFollowing（跟随实际状态：开关开且流未结束才视为跟随中）', () => {
  it('followOn 开 + 流未结束（true/null）→ 跟随中', () => {
    expect(isFollowing(true, true)).toBe(true)
    expect(isFollowing(true, null)).toBe(true)
    expect(isFollowing(true, undefined)).toBe(true)
  })

  it('开关关 → 不跟随（无论流状态）', () => {
    expect(isFollowing(false, true)).toBe(false)
    expect(isFollowing(false, null)).toBe(false)
    expect(isFollowing(false, false)).toBe(false)
  })

  it('开关开但流已结束（moreData=false）→ 不再视为跟随中（按钮「开」也不误报进行中）', () => {
    expect(isFollowing(true, false)).toBe(false)
  })
})

describe('formatDuration / formatTime', () => {
  it('formats durations and defaults', () => {
    expect(formatDuration(undefined)).toBe('—')
    expect(formatDuration(5_000)).toBe('5s')
    expect(formatDuration(184_000)).toBe('3m 4s')
    expect(formatDuration(3_720_000)).toBe('1h 2m')
  })

  it('formatTime returns local HH:MM:SS or empty', () => {
    expect(formatTime(undefined)).toBe('')
    expect(formatTime(1_700_000_000_000)).toMatch(/^\d{2}:\d{2}:\d{2}$/)
  })
})

describe('artifactDownloadUrl（/jenkins/api/file 媒体路由参数）', () => {
  it('encodes jobName/relativePath and passes connection', () => {
    const url = artifactDownloadUrl('prod', 'project/deploy', 12, 'dist/app.jar')
    expect(url).toBe('/jenkins/api/file?jobName=project%2Fdeploy&buildNumber=12&relativePath=dist%2Fapp.jar&connection=prod')
  })

  it('handles special characters in paths (URLSearchParams: space → +)', () => {
    const url = artifactDownloadUrl('test env', 'a/b', 1, 'x y#1.txt')
    expect(url).toContain('relativePath=x+y%231.txt')
    expect(url).toContain('connection=test+env')
  })
})

describe('deriveState（entry.status 装载前兜底）', () => {
  const entry: BuildDetailEntry = { connection: 'prod', jobName: 'deploy' }

  it('build.status info wins when loaded', () => {
    expect(deriveState(entry, { number: 5, url: 'u', building: true })).toEqual({ building: true, queued: false, result: undefined })
    expect(deriveState(entry, { number: 5, url: 'u', building: false, result: 'SUCCESS' })).toEqual({
      building: false,
      queued: false,
      result: 'SUCCESS',
    })
  })

  it('maps trigger-record statuses before info loads', () => {
    expect(deriveState({ ...entry, status: 'queued', buildNumber: 0 }, null)).toEqual({ building: false, queued: true, result: undefined })
    expect(deriveState({ ...entry, status: 'running' }, null)).toEqual({ building: true, queued: false, result: undefined })
    expect(deriveState({ ...entry, status: 'ok' }, null)).toMatchObject({ result: 'SUCCESS' })
    expect(deriveState({ ...entry, status: 'fail' }, null)).toMatchObject({ result: 'FAILURE' })
    expect(deriveState({ ...entry, status: 'aborted' }, null)).toMatchObject({ result: 'ABORTED' })
  })

  it('buildNumber 0 implies queued', () => {
    expect(deriveState({ ...entry, buildNumber: 0 }, null)).toMatchObject({ queued: true })
  })
})

describe('extractBuildParams / entryParams（构建参数提取，每行一个）', () => {
  const paramAction = {
    _class: 'hudson.model.ParametersAction',
    parameters: [
      { name: 'BRANCH', value: 'main' },
      { name: 'ENV', value: 'prod' },
    ],
  }

  it('extracts actual parameters from build.status actions.parameters', () => {
    const info = {
      number: 1060,
      url: 'u',
      actions: [
        { _class: 'hudson.model.CauseAction' },
        paramAction,
      ],
    }
    expect(extractBuildParams(info)).toEqual([
      { name: 'BRANCH', value: 'main' },
      { name: 'ENV', value: 'prod' },
    ])
  })

  it('returns empty when no actions/parameters', () => {
    expect(extractBuildParams(null)).toEqual([])
    expect(extractBuildParams({ number: 1, url: 'u' })).toEqual([])
    expect(extractBuildParams({ number: 1, url: 'u', actions: [{ _class: 'CauseAction' }] })).toEqual([])
  })

  it('maps entry.params (trigger record) one per line; empty/missing value → dash', () => {
    const entry: BuildDetailEntry = { connection: 'prod', jobName: 'deploy', params: { BRANCH: 'main', ENV: '' } }
    expect(entryParams(entry)).toEqual([
      { name: 'BRANCH', value: 'main' },
      { name: 'ENV', value: '—' },
    ])
    expect(entryParams({ connection: 'prod', jobName: 'deploy' })).toEqual([])
  })

  it('stringifies object/boolean values', () => {
    const entry: BuildDetailEntry = { connection: 'prod', jobName: 'deploy', params: { flags: ['a', 'b'], dry: true } }
    expect(entryParams(entry)).toEqual([
      { name: 'flags', value: JSON.stringify(['a', 'b']) },
      { name: 'dry', value: 'true' },
    ])
  })
})

describe('buildJobLink（任务名链接：由构建 URL 派生任务页地址）', () => {
  it('strips the trailing build-number segment to get the job page URL', () => {
    expect(buildJobLink('https://jenkins.example/job/devops/console/162/')).toBe('https://jenkins.example/job/devops/console/')
    expect(buildJobLink('https://jenkins.example/job/devops/console/162')).toBe('https://jenkins.example/job/devops/console/')
    expect(buildJobLink('https://jenkins.example/job/folder/job/myjob/42/')).toBe('https://jenkins.example/job/folder/job/myjob/')
  })

  it('returns undefined when no build URL is available', () => {
    expect(buildJobLink(undefined)).toBeUndefined()
    expect(buildJobLink('')).toBeUndefined()
  })
})

describe('goneNotice / goneNoticeReason（记录失效：一句话覆盖改名与过期清理两种归因）', () => {
  it('一句话同时给出两种归因（文案与探测结果无关，404 当下即可渲染）', () => {
    const text = goneNoticeReason({ jobName: 'eap5-portal/adp', buildNumber: 236 })
    expect(text).toContain('构建 #236')
    expect(text).toContain('eap5-portal/adp')
    expect(text).toContain('改名或删除')
    expect(text).toContain('过期清理')
    expect(text).toMatch(/。$/)
  })

  it('缺构建号（最新构建/排队中）时用「该构建」兜底，不出现 #0 / #undefined', () => {
    expect(goneNoticeReason({ jobName: 'deploy' })).toContain('该构建')
    expect(goneNoticeReason({ jobName: 'deploy', buildNumber: 0 })).not.toContain('#0')
    expect(goneNoticeReason({ jobName: 'deploy', buildNumber: 0 })).not.toContain('#undefined')
  })

  it('完整兜底文案两行：第一行归因、第二行提醒（无可删记录时给文字动作）', () => {
    const info = { jobName: 'eap5-portal/adp', buildNumber: 236 }
    const lines = goneNotice(info).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe(goneNoticeReason(info))
    expect(lines[1]).toBe(`${GONE_NOTICE_ACTION_LEAD}请到总览删除它。`)
  })
})

describe('selectPreviewParams（收起态预览条参数挑选）', () => {
  it('优先挑选前 2 个非空参数并计算剩余条数', () => {
    const res = selectPreviewParams([
      { name: 'idea_git_branch', value: 'feature/kingbase-support' },
      { name: 'idea_git_credential', value: '—' },
      { name: 'target', value: 'test' },
      { name: 'publishModel', value: 'docker' },
      { name: 'overrideConfig', value: '—' },
    ])
    expect(res.items).toEqual([
      { name: 'idea_git_branch', value: 'feature/kingbase-support' },
      { name: 'target', value: 'test' },
    ])
    expect(res.remaining).toBe(3)
  })

  it('非空参数不足 max 时按原顺序用占位项补齐', () => {
    const res = selectPreviewParams([
      { name: 'a', value: '—' },
      { name: 'b', value: 'test' },
      { name: 'c', value: '—' },
    ])
    expect(res.items).toEqual([
      { name: 'b', value: 'test' },
      { name: 'a', value: '—' },
    ])
    expect(res.remaining).toBe(1)
  })

  it('参数不超过 2 项时 remaining 为 0', () => {
    const res = selectPreviewParams([{ name: 'target', value: 'test' }])
    expect(res.items).toEqual([{ name: 'target', value: 'test' }])
    expect(res.remaining).toBe(0)
  })
})

describe('构建参数区（卡片底部内嵌紧凑预览条，默认收起）', () => {
  const entry: BuildDetailEntry = {
    connection: 'MAIN',
    jobName: 'eap4-project/eap403omztzy/plan',
    buildNumber: 12,
    displayName: 'plan',
    status: 'ok',
    params: {
      idea_git_branch: 'feature/kingbase-support',
      idea_git_credential: '',
      target: 'test',
      publishModel: 'docker',
    },
  }
  /** 静态渲染首屏（effects 不执行：`build.status` 未装载，参数只来自 entry.params） */
  const renderFirstPaint = (e: BuildDetailEntry) =>
    renderToStaticMarkup(createElement(BuildDetailView, { entry: e, sessionId: 's1', visible: true, onBack: () => {} }))

  it('默认收起：首屏不渲染完整参数表，只渲染底部紧凑预览条（前 2 个非空参数 + 剩余计数）', () => {
    const html = renderFirstPaint(entry)
    expect(html).not.toContain('class="jenkins_params"')
    expect(html).not.toContain('jenkins_paramsTitle')
    expect(html).toContain('jenkins_paramsBar')
    expect(html).toContain('idea_git_branch:')
    expect(html).toContain('feature/kingbase-support')
    expect(html).toContain('target:')
    expect(html).toContain('>test<')
    expect(html).toContain('+2')
    expect(html).not.toContain('publishModel')
  })

  it('有参数：底部预览条带完整无障碍属性与 SVG 箭头（不用设置页 ▸ / ▾ 字形）', () => {
    const html = renderFirstPaint(entry)
    expect(html).toContain('data-params-toggle')
    expect(html).toContain('jenkins_paramsBar')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('aria-label="展开构建参数"')
    expect(html).toContain('展开')
    expect(html).toContain('<svg')
    expect(html).not.toContain('jenkins_paramsToggle')
    expect(html).not.toContain('▸')
    expect(html).not.toContain('▾')
  })

  it('没有参数：标题行不是开关，也不渲染底部预览条', () => {
    const html = renderFirstPaint({ ...entry, params: undefined })
    expect(html).not.toContain('data-params-toggle')
    expect(html).not.toContain('jenkins_paramsBar')
    expect(html).not.toContain('jenkins_params')
  })
})

describe('isSelfHandledClick（标题行点击过滤：控件内的点击不切换折叠）', () => {
  /** 模拟事件目标：insideControl = 落在任务链接 / 操作按钮 / 展开指示内 */
  const target = (insideControl: boolean) => ({
    closest: (selectors: string) => (insideControl && selectors === 'a, button' ? {} : null),
  })

  it('控件内的点击 → true', () => {
    expect(isSelfHandledClick(target(true))).toBe(true)
  })

  it('标题文本与行内空白处的点击 → false', () => {
    expect(isSelfHandledClick(target(false))).toBe(false)
  })

  it('目标无法查询（null / 无 closest）→ false', () => {
    expect(isSelfHandledClick(null)).toBe(false)
    expect(isSelfHandledClick({})).toBe(false)
  })
})
