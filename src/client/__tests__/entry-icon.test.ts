/**
 * 全局侧栏面板入口单测
 *
 * 覆盖：图标几何/侧栏风格常量、两槽就绪后才注册入口、槽位撤销与卸载清理。
 */
import { describe, expect, it, vi } from 'vitest'
import type { Context as ClientContext } from '@deepseek-ai/cordis'

import {
  JENKINS_ENTRY_LABEL,
  JENKINS_ENTRY_ORDER,
  JENKINS_PANEL_ID,
} from '../panel-id.js'
import { JenkinsPanelIcon, registerPanelEntry } from '../entry-icon.js'
import { JENKINS_ICON_DATA_URL } from '../jenkins-icon.js'

describe('JenkinsPanelIcon（复用 Jenkins 官方图标）', () => {
  it('渲染原有 Jenkins 图标资产，尺寸跟随侧栏要求', () => {
    const element = JenkinsPanelIcon({ size: 16 })
    const props = element.props as Record<string, unknown>
    expect(element.type).toBe('img')
    expect(props.src).toBe(JENKINS_ICON_DATA_URL)
    expect(props.width).toBe(16)
    expect(props.height).toBe(16)
    expect(props.className).toBe('jenkins_panelEntryIcon')
  })

  it('默认尺寸 19', () => {
    const props = JenkinsPanelIcon({}).props as Record<string, unknown>
    expect(props.width).toBe(19)
    expect(props.height).toBe(19)
  })
})

describe('registerPanelEntry（main + sidebar.panellist 两槽协调注册）', () => {
  function fakeCtx() {
    const callbacks = new Map<string, () => () => void>()
    const register = vi.fn((_options: unknown, _component: unknown) => vi.fn())
    const inject = vi.fn((name: string, callback: () => () => void) => {
      callbacks.set(name, callback)
      return vi.fn()
    })
    const ctx = { slots: { inject, register } } as unknown as ClientContext
    return { ctx, callbacks, register, inject }
  }

  it('只有槽位就绪后才注册入口；main 注册 key 与入口 id 一致', () => {
    const { ctx, callbacks, register } = fakeCtx()
    const dispose = registerPanelEntry(ctx)
    expect(callbacks.has('main')).toBe(true)
    expect(callbacks.has('sidebar.panellist')).toBe(true)
    expect(register).not.toHaveBeenCalled()

    const disposeMain = callbacks.get('main')!()
    expect(register).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenLastCalledWith({ name: 'main', key: JENKINS_PANEL_ID }, expect.anything())
    expect(disposeMain).toBeTypeOf('function')

    const disposeSidebar = callbacks.get('sidebar.panellist')!()
    expect(register).toHaveBeenCalledTimes(2)
    expect(register).toHaveBeenLastCalledWith(
      {
        name: 'sidebar.panellist',
        id: JENKINS_PANEL_ID,
        order: JENKINS_ENTRY_ORDER,
        label: JENKINS_ENTRY_LABEL,
      },
      expect.anything(),
    )

    disposeSidebar()
    disposeMain()
    dispose()
  })

  it('main 槽撤销时撤销侧栏入口，避免入口指向不存在的主面板', () => {
    const { ctx, callbacks, register } = fakeCtx()
    const dispose = registerPanelEntry(ctx)
    const disposeMain = callbacks.get('main')!()
    const disposeSidebar = callbacks.get('sidebar.panellist')!()
    expect(register).toHaveBeenCalledTimes(2)
    const entryDisposer = register.mock.results[1]?.value as ReturnType<typeof vi.fn>

    disposeMain()
    expect(entryDisposer).toHaveBeenCalledTimes(1)

    disposeSidebar()
    dispose()
  })

  it('slot inject 抛错时降级为 no-op（不拖累其他功能）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = {
      slots: {
        inject: vi.fn(() => { throw new Error('slot missing') }),
        register: vi.fn(),
      },
    } as unknown as ClientContext
    const result = registerPanelEntry(ctx)
    expect(typeof result).toBe('function')
    expect(() => result()).not.toThrow()
    warn.mockRestore()
  })
})
