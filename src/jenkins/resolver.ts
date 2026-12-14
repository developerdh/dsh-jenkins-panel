/**
 * 任务名称智能解析（docs/design/architecture.md §2.3、interface-and-data-model.md §2.4/§3）
 *
 * 语义：**严格「多候选停下询问」**——绝不自动选第一个；任何多候选场景返回 `candidates`
 * 由 Agent 二次确认（`resolved=false` + 引导性 message）。
 *
 * 评分器（scoreJob，纯函数）：fullName 严格等值 100 > fullName 大小写不敏感等值 95 >
 * displayName 严格等值 90 > displayName 大小写不敏感等值 85 > 路径前缀 80 >
 * displayName 包含 70 > fullName/路径包含 60；无命中 null。
 *
 * 解析阶梯：完整路径直查（仅 404 回退）→ 查询缓存命中后轻量验证 → 树缓存/遍历 → 评分。
 * 文件夹不作为命中或候选；403/5xx/网络等错误原样抛出，不伪装为未找到。
 */
import { JenkinsApiError, type JenkinsClient, type JobProbe } from './client.js'
import type { JobCache } from './job-cache.js'
import type { JobMatchInfo, JobReference, ResolveJobResult, SearchJobsResult } from './types.js'

/** 评分档位（scoreJob 输出；分越高越精确） */
export type MatchScore = 100 | 95 | 90 | 85 | 80 | 70 | 60

export interface ScoreDetail {
  score: MatchScore
  reason: string
}

/** 文件夹判定（folder / multibranch）：不进入解析候选，也不能被完整路径直查命中 */
export function isFolderLikeJob(job: { _class?: string }): boolean {
  const cls = job._class ?? ''
  return cls.includes('Folder') || cls.includes('MultiBranch')
}

/** Job → JobMatchInfo（search/resolve 候选） */
export function jobToMatch(job: JobReference, matchReason: string, score: number): JobMatchInfo {
  return {
    fullName: job.fullName ?? job.name,
    name: job.name,
    displayName: job.displayName,
    description: job.description,
    matchReason,
    score,
    url: job.url,
    color: job.color,
  }
}

/**
 * 评分器（纯函数）：fullName 等值 > displayName 等值 > 路径前缀 > 包含；中文走 displayName。
 * 档位：fullName 严格 100 / 大小写不敏感 95 / displayName 严格 90 / 大小写不敏感 85 /
 * 路径前缀 80 / displayName 包含 70 / fullName/路径包含 60。
 * @returns 命中档位与原因；无命中返回 null
 */
export function scoreJob(
  query: string,
  job: { fullName?: string; name: string; displayName?: string },
): ScoreDetail | null {
  const raw = query.trim()
  const q = raw.toLowerCase()
  if (!q) return null
  const fullName = job.fullName ?? job.name
  const displayName = job.displayName ?? job.name
  const fullLower = fullName.toLowerCase()
  const displayLower = displayName.toLowerCase()

  if (fullName === raw) return { score: 100, reason: 'fullName 精确匹配' }
  if (fullLower === q) return { score: 95, reason: 'fullName 匹配（大小写不敏感）' }
  if (displayName === raw) return { score: 90, reason: 'displayName 精确匹配' }
  if (displayLower === q) return { score: 85, reason: 'displayName 匹配（大小写不敏感）' }
  if (fullLower.startsWith(`${q}/`)) return { score: 80, reason: '路径前缀匹配' }
  if (displayLower.includes(q)) return { score: 70, reason: 'displayName 包含' }
  if (fullLower.includes(q)) return { score: 60, reason: '路径包含' }
  return null
}

/** 对任务列表评分并按档位降序（searchJobs / resolveJob 共用；文件夹不参与） */
function scoreJobs(jobs: JobReference[], query: string): JobMatchInfo[] {
  const scored: JobMatchInfo[] = []
  for (const job of jobs) {
    if (isFolderLikeJob(job)) continue
    const hit = scoreJob(query, job)
    if (hit) scored.push(jobToMatch(job, hit.reason, hit.score))
  }
  scored.sort((a, b) => b.score - a.score)
  return scored
}

/** 读取树缓存；未命中则递归遍历并写缓存（不传 cache 时每次遍历） */
async function allJobs(client: JenkinsClient, cache?: JobCache): Promise<JobReference[]> {
  if (!cache) return client.getAllJobsRecursive()
  const cached = cache.getTree(client.endpoint)
  if (cached) return cached
  const jobs = await client.getAllJobsRecursive()
  cache.putTree(client.endpoint, jobs)
  return jobs
}

/** probe 结果 → 解析命中（fullName 以探测结果为准） */
function resolvedFromProbe(target: string, probe: JobProbe, reason: string): ResolveJobResult {
  const fullName = probe.fullName ?? target
  const candidate: JobMatchInfo = {
    fullName,
    name: probe.name || fullName.split('/').pop() || fullName,
    displayName: probe.displayName,
    matchReason: reason,
    score: 100,
  }
  return { resolved: true, fullName, candidates: [candidate], message: `已解析：${fullName}` }
}

/** 404 → 可继续回退；其它错误原样抛出 */
function isNotFound(err: unknown): boolean {
  return err instanceof JenkinsApiError && err.kind === 'not-found'
}

/** 轻量验证缓存项：返回命中结果；404 返回 undefined（调用方负责失效），其它错误抛出 */
async function verifyCached(
  client: JenkinsClient,
  target: string,
  cached: { fullName: string; displayName?: string },
): Promise<ResolveJobResult | undefined> {
  const probe = await client.probeJob(cached.fullName)
  if (isFolderLikeJob(probe)) return undefined
  return resolvedFromProbe(target, { ...probe, displayName: probe.displayName ?? cached.displayName }, '缓存命中后验证')
}

/** searchJobs：智能搜索（多候选返回 matches 数组，绝不自动选择） */
export async function searchJobs(
  client: JenkinsClient,
  query: string,
  limit = 20,
  cache?: JobCache,
): Promise<SearchJobsResult> {
  const started = Date.now()
  const scored = scoreJobs(await allJobs(client, cache), query)
  return {
    matches: scored.slice(0, Math.max(0, limit)),
    total: scored.length,
    // exactMatch = 存在完全一致（模大小写）命中：fullName 等值(≥95) 或 displayName 等值(≥85)
    exactMatch: scored.some((m) => m.score >= 85),
    elapsedMs: Date.now() - started,
  }
}

/**
 * resolveJob：任务名解析（完整路径直查 → 缓存验证 → 树遍历评分）。
 * @param fuzzy 允许模糊匹配（缺省 true）；false 时只做精确（fullName/displayName 等值）
 * @param cache 可选解析缓存；不传时无缓存，行为与既有调用一致
 */
export async function resolveJob(
  client: JenkinsClient,
  path: string,
  fuzzy = true,
  cache?: JobCache,
): Promise<ResolveJobResult> {
  const target = path.trim()
  if (!target) {
    return { resolved: false, candidates: [], message: '任务名不能为空' }
  }

  // ① 完整路径直查（含 / 才视为路径输入）；仅 404 回退，403/5xx/网络原样抛出
  if (target.includes('/') && typeof client.probeJob === 'function') {
    try {
      const probe = await client.probeJob(target)
      if (!isFolderLikeJob(probe)) {
        const hit = resolvedFromProbe(target, probe, '完整路径直查')
        cache?.putQuery(client.endpoint, target, { fullName: hit.fullName!, displayName: probe.displayName })
        return hit
      }
    } catch (err) {
      if (!isNotFound(err)) throw err
    }
  }

  // ② 查询缓存命中后轻量验证；任务已删除 → 失效查询与树并重新完整解析
  if (cache) {
    const cached = cache.getQuery(client.endpoint, target)
    if (cached) {
      try {
        const hit = await verifyCached(client, target, cached)
        if (hit) return hit
        cache.invalidateQuery(client.endpoint, target)
        cache.invalidateTree(client.endpoint)
      } catch (err) {
        if (!isNotFound(err)) throw err
        cache.invalidateQuery(client.endpoint, target)
        cache.invalidateTree(client.endpoint)
      }
    }
  }

  // ③ 树缓存/遍历 + 评分（文件夹不进入候选）
  const scored = scoreJobs(await allJobs(client, cache), target)
  if (scored.length === 0) {
    return { resolved: false, candidates: [], message: `未找到任务 "${target}"，请核对名称或完整路径` }
  }

  const topScore = scored[0].score
  const topHits = scored.filter((m) => m.score === topScore)

  // fullName 等值（100/95）→ 唯一（fullName 唯一）
  if (topScore >= 95) {
    const hit = topHits[0]
    cache?.putQuery(client.endpoint, target, { fullName: hit.fullName, displayName: hit.displayName })
    return { resolved: true, fullName: hit.fullName, candidates: topHits, message: `已解析：${hit.fullName}` }
  }
  // displayName 等值（90/85）：唯一 → 解析；同 displayName 多 job → 多候选消歧
  if (topScore >= 85) {
    if (topHits.length === 1) {
      const hit = topHits[0]
      cache?.putQuery(client.endpoint, target, { fullName: hit.fullName, displayName: hit.displayName })
      return { resolved: true, fullName: hit.fullName, candidates: topHits, message: `已解析：${hit.fullName}` }
    }
    const list = topHits.map((m) => m.fullName).join('、')
    return {
      resolved: false,
      candidates: topHits,
      message: `任务名 "${target}" 有 ${topHits.length} 个同名任务（${list}），请指定完整路径（多候选停下询问，绝不自动选择）`,
    }
  }
  // 模糊（80/70/60）：fuzzy 允许 + 唯一 → 解析；多候选 → 停下询问；fuzzy 关闭 → 未找到
  if (fuzzy) {
    if (topHits.length === 1) {
      const hit = topHits[0]
      cache?.putQuery(client.endpoint, target, { fullName: hit.fullName, displayName: hit.displayName })
      return { resolved: true, fullName: hit.fullName, candidates: topHits, message: `已解析（模糊匹配）：${hit.fullName}` }
    }
    const list = topHits.slice(0, 10).map((m) => m.fullName).join('、')
    return {
      resolved: false,
      candidates: topHits.slice(0, 10),
      message: `任务名 "${target}" 有 ${topHits.length} 个匹配（${list}…），请指定完整路径（多候选停下询问，绝不自动选择）`,
    }
  }
  return { resolved: false, candidates: [], message: `未找到任务 "${target}"（fuzzy 已关闭，不做模糊匹配）` }
}
