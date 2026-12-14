import { describe, expect, it } from 'vitest'

import { createJobCache } from '../job-cache.js'

describe('createJobCache', () => {
  it('TTL 命中与过期', () => {
    let clock = 1_000
    const cache = createJobCache({ ttlMs: 100, now: () => clock })
    cache.putQuery('https://jenkins.example.com', 'deploy', { fullName: 'project/deploy', displayName: '部署' })
    clock += 99
    expect(cache.getQuery('https://jenkins.example.com', 'deploy')?.fullName).toBe('project/deploy')
    clock += 1
    expect(cache.getQuery('https://jenkins.example.com', 'deploy')).toBeUndefined()
  })

  it('失效与端点隔离', () => {
    const cache = createJobCache({ now: () => 1 })
    cache.putQuery('https://a', 'deploy', { fullName: 'a/deploy' })
    cache.putQuery('https://b', 'deploy', { fullName: 'b/deploy' })
    expect(cache.getQuery('https://a', 'deploy')?.fullName).toBe('a/deploy')
    expect(cache.getQuery('https://b', 'deploy')?.fullName).toBe('b/deploy')
    cache.invalidateQuery('https://a', 'deploy')
    expect(cache.getQuery('https://a', 'deploy')).toBeUndefined()
    expect(cache.getQuery('https://b', 'deploy')?.fullName).toBe('b/deploy')
  })

  it('查询项超限按最早写入淘汰', () => {
    const cache = createJobCache({ now: () => 1, maxQueries: 2 })
    cache.putQuery('https://a', 'one', { fullName: 'one' })
    cache.putQuery('https://a', 'two', { fullName: 'two' })
    cache.putQuery('https://a', 'three', { fullName: 'three' })
    expect(cache.getQuery('https://a', 'one')).toBeUndefined()
    expect(cache.getQuery('https://a', 'two')?.fullName).toBe('two')
    expect(cache.getQuery('https://a', 'three')?.fullName).toBe('three')
  })

  it('树缓存命中、过期与失效', () => {
    let clock = 1
    const cache = createJobCache({ ttlMs: 10, now: () => clock })
    const jobs = [{ name: 'deploy', fullName: 'project/deploy', url: 'u' }]
    cache.putTree('https://a', jobs)
    expect(cache.getTree('https://a')).toBe(jobs)
    clock += 10
    expect(cache.getTree('https://a')).toBeUndefined()
    cache.putTree('https://a', jobs)
    cache.invalidateTree('https://a')
    expect(cache.getTree('https://a')).toBeUndefined()
  })
})
