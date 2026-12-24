/**
 * 工具分层清单与注册开关单测
 *
 * 覆盖：REQUIRED_TOOLS / OPTIONAL_TOOLS 无交集且并集等于 define*Tools 全量 24 个、
 * 常驻集合含失败自动分析依赖、registerJenkinsTools 按开关过滤与 effect 逆序注销。
 */
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_ENABLED_TOOLS,
  enabledToolNames,
  OPTIONAL_TOOLS,
  REQUIRED_TOOLS,
  registerJenkinsTools,
  toolSwitchesOf,
} from '../index.js'
import { defineBuildTools } from '../builds.js'
import { defineJobTools } from '../jobs.js'
import { defineOpsTools } from '../ops.js'
import { createBed } from './helpers.js'

/** 全部 24 个工具短名（去掉 jenkins_ 前缀） */
function allToolNames(): string[] {
  const bed = createBed()
  return [...defineJobTools(bed.deps), ...defineBuildTools(bed.deps), ...defineOpsTools(bed.deps)].map((t) =>
    t.name.replace(/^jenkins_/, ''),
  )
}

function fakeToolCtx() {
  const register = vi.fn(() => vi.fn())
  const cleanups: Array<(() => void) | void> = []
  const ctx = {
    tools: { register },
    effect: (fn: () => (() => void) | void) => {
      const cleanup = fn()
      cleanups.push(cleanup)
      return cleanup
    },
  } as unknown as Context
  return { ctx, register, cleanups }
}

function registeredNames(register: ReturnType<typeof vi.fn>): string[] {
  return register.mock.calls.map(([tool]) => (tool.name as string).replace(/^jenkins_/, ''))
}

describe('工具分层清单（REQUIRED_TOOLS / OPTIONAL_TOOLS）', () => {
  it('无交集、并集等于全部 24 个工具', () => {
    expect(REQUIRED_TOOLS).toHaveLength(11)
    expect(OPTIONAL_TOOLS).toHaveLength(13)
    const required = new Set<string>(REQUIRED_TOOLS)
    const optional = new Set<string>(OPTIONAL_TOOLS)
    for (const name of OPTIONAL_TOOLS) expect(required.has(name)).toBe(false)
    expect([...required, ...optional].sort()).toEqual(allToolNames().sort())
  })

  it('常驻集合包含失败自动分析依赖的 build_log / build_info', () => {
    expect(REQUIRED_TOOLS).toContain('build_log')
    expect(REQUIRED_TOOLS).toContain('build_info')
  })

  it('默认开启的 4 个可选工具均属于 OPTIONAL_TOOLS', () => {
    expect(DEFAULT_ENABLED_TOOLS).toHaveLength(4)
    for (const name of DEFAULT_ENABLED_TOOLS) expect(OPTIONAL_TOOLS).toContain(name)
    expect(toolSwitchesOf(undefined)).toEqual(
      Object.fromEntries(OPTIONAL_TOOLS.map((name) => [name, (DEFAULT_ENABLED_TOOLS as readonly string[]).includes(name)])),
    )
    expect(enabledToolNames().size).toBe(15)
  })
})

describe('registerJenkinsTools（按开关过滤 + 生命周期可逆）', () => {
  it('默认 15 个、全开 24 个、全关 11 个', () => {
    const bed = createBed()
    const def = fakeToolCtx()
    registerJenkinsTools(def.ctx, bed.deps)
    expect(registeredNames(def.register)).toHaveLength(15)
    expect(registeredNames(def.register).sort()).toEqual([...enabledToolNames()].sort())

    const all = fakeToolCtx()
    registerJenkinsTools(all.ctx, bed.deps, enabledToolNames(Object.fromEntries(OPTIONAL_TOOLS.map((n) => [n, true]))))
    expect(registeredNames(all.register)).toHaveLength(24)

    const none = fakeToolCtx()
    registerJenkinsTools(none.ctx, bed.deps, new Set<string>(REQUIRED_TOOLS))
    expect(registeredNames(none.register)).toHaveLength(11)
    expect(registeredNames(none.register).sort()).toEqual([...REQUIRED_TOOLS].sort())
  })

  it('卸载时逆序注销全部已注册工具，反复开关无重复注册', () => {
    const bed = createBed()
    const { ctx, register, cleanups } = fakeToolCtx()
    const dispose = vi.fn()
    register.mockImplementation(() => dispose)
    for (const enabled of [enabledToolNames(), new Set<string>(REQUIRED_TOOLS), enabledToolNames()]) {
      registerJenkinsTools(ctx, bed.deps, enabled)
      expect(registeredNames(register)).toHaveLength(enabled.size)
      const cleanup = cleanups[cleanups.length - 1] as () => void
      cleanup()
      expect(dispose).toHaveBeenCalledTimes(register.mock.calls.length)
      dispose.mockClear()
      register.mockClear()
    }
  })
})
