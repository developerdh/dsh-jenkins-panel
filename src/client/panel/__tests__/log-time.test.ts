/**
 * localizeLogTimestamp 单测（时区无关写法：断言「本地串 ↔ UTC 时刻」等价，而非固定 +08 字面量）
 */
import { describe, expect, it } from 'vitest'

import { localizeLogTimestamp } from '../log-time.js'

const LOCAL_TS = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\]/

describe('localizeLogTimestamp', () => {
  it('行首 UTC 前缀改成本地时区，正文字节不变', () => {
    const out = localizeLogTimestamp('[2026-12-09T02:52:12.315Z] [Pipeline] cleanWs')
    expect(out.endsWith(' [Pipeline] cleanWs')).toBe(true)
    expect(out).toMatch(LOCAL_TS)
  })

  it('本地化后与原始 UTC 时刻等价（不受运行机器时区影响）', () => {
    const out = localizeLogTimestamp('[2026-12-09T02:52:12.315Z] x')
    const m = LOCAL_TS.exec(out)
    expect(m).toBeTruthy()
    // 本地串按本地时区解析，应与原 UTC 时刻相同
    expect(new Date(m![1].replace(' ', 'T')).getTime()).toBe(Date.UTC(2026, 11, 9, 2, 52, 12, 315))
  })

  it('毫秒不足三位补零（.5 → .500）', () => {
    const out = localizeLogTimestamp('[2026-12-09T02:52:12.5Z] x')
    expect(out).toMatch(/\.500\]/)
    const m = LOCAL_TS.exec(out)
    expect(new Date(m![1].replace(' ', 'T')).getTime()).toBe(Date.UTC(2026, 11, 9, 2, 52, 12, 500))
  })

  it('无毫秒按 000 处理', () => {
    const out = localizeLogTimestamp('[2026-12-09T02:52:12Z] x')
    expect(out).toMatch(/\.000\]/)
  })

  it('不含该前缀的行原样返回（含行内时间戳、空行）', () => {
    const plain = '2026-12-09 10:52:12.410 Finished: SUCCESS'
    expect(localizeLogTimestamp(plain)).toBe(plain)
    expect(localizeLogTimestamp('')).toBe('')
    expect(localizeLogTimestamp('info [2026-12-09T02:52:12.315Z] mid')).toBe('info [2026-12-09T02:52:12.315Z] mid')
  })

  it('非法日期不抛错、原样返回', () => {
    const bad = '[2026-13-45T99:99:99.999Z] x'
    expect(localizeLogTimestamp(bad)).toBe(bad)
  })
})
