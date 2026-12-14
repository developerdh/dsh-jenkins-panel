/**
 * 任务解析缓存（docs/design/architecture.md §2.3）
 *
 * 缓存由接线层持有，按 Jenkins 端点分键；连接改名不影响命中，端点变化自然隔离。
 * 查询缓存保存「任务名 → 完整路径」，树缓存供同一端点后续解析/搜索复用。
 * 不传 cache 的调用点行为与未缓存时一致。
 */
import type { JobReference } from './types.js'

/** 查询缓存条目：解析后的任务身份 + 写入时刻 */
export interface CachedJob {
  fullName: string
  displayName?: string
  at: number
}

/** 树缓存条目：递归任务列表 + 写入时刻 */
export interface CachedJobTree {
  jobs: JobReference[]
  at: number
}

export interface JobCacheOptions {
  /** 缓存有效期（ms），默认 300_000 */
  ttlMs?: number
  /** 注入时钟，便于测试过期 */
  now?: () => number
  /** 查询缓存最大条目数，默认 500；超出按写入最早淘汰 */
  maxQueries?: number
}

export type CachedJobResult = Omit<CachedJob, 'at'>
export type CachedTreeResult = JobReference[]

/**
 * 创建任务解析缓存。
 * 过期项在读取时惰性清理；树缓存不设条目上限，由 TTL 控制。
 */
export function createJobCache(options: JobCacheOptions = {}) {
  const ttlMs = options.ttlMs ?? 300_000
  const now = options.now ?? Date.now
  const maxQueries = options.maxQueries ?? 500
  const queryCache = new Map<string, CachedJob>()
  const treeCache = new Map<string, CachedJobTree>()

  const keyOf = (endpoint: string, query: string): string => JSON.stringify([endpoint, query])

  const freshQuery = (key: string): boolean => {
    const entry = queryCache.get(key)
    if (!entry) return false
    if (now() - entry.at < ttlMs) return true
    queryCache.delete(key)
    return false
  }

  const freshTree = (endpoint: string): boolean => {
    const entry = treeCache.get(endpoint)
    if (!entry) return false
    if (now() - entry.at < ttlMs) return true
    treeCache.delete(endpoint)
    return false
  }

  return {
    getQuery(endpoint: string, query: string): CachedJobResult | undefined {
      const key = keyOf(endpoint, query)
      if (!freshQuery(key)) return undefined
      const entry = queryCache.get(key)!
      return { fullName: entry.fullName, ...(entry.displayName === undefined ? {} : { displayName: entry.displayName }) }
    },
    putQuery(endpoint: string, query: string, value: CachedJobResult): void {
      const key = keyOf(endpoint, query)
      queryCache.delete(key)
      queryCache.set(key, { ...value, at: now() })
      while (queryCache.size > maxQueries) {
        const oldest = queryCache.keys().next()
        if (oldest.done) break
        queryCache.delete(oldest.value)
      }
    },
    invalidateQuery(endpoint: string, query: string): void {
      queryCache.delete(keyOf(endpoint, query))
    },
    getTree(endpoint: string): CachedTreeResult | undefined {
      if (!freshTree(endpoint)) return undefined
      return treeCache.get(endpoint)!.jobs
    },
    putTree(endpoint: string, jobs: JobReference[]): void {
      treeCache.set(endpoint, { jobs, at: now() })
    },
    invalidateTree(endpoint: string): void {
      treeCache.delete(endpoint)
    },
  }
}

export type JobCache = ReturnType<typeof createJobCache>
