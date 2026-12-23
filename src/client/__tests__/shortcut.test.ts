import { describe, expect, it, vi } from 'vitest'
import type { Context as ClientContext } from '@deepseek-ai/cordis'

import {
  JENKINS_PANEL_COMMAND,
  SHORTCUT_DEFAULTS,
  panelOpenFor,
  panelShortcutCommand,
  registerPanelShortcut,
} from '../shortcut.js'
import { JENKINS_PANEL_ID } from '../panel-id.js'

/** 与 mount.tsx 的 TAB_KIND 一致；这里显式写死，避免测试通过 import 自证 */
const KIND = 'dsh-jenkins-panel'

/** 节点环境没有 DOM：Element 只作为不透明输入传递 */
const ELEMENT = { tagName: 'BODY' } as unknown as Element

interface FakeSidebarOptions {
  /** `commandTarget` 的返回值；undefined = 无可见会话 */
  readonly target?: unknown
  /** `commandTarget` 是否抛错（服务未装配） */
  readonly throws?: boolean
}

/** 右侧栏假实现：记录打开调用，便于断言 */
function fakeSidebar(options: FakeSidebarOptions = {}): {
  sidebar: ClientContext['sidebarRight']
  opened: { kind: string; target: unknown }[]
} {
  const opened: { kind: string; target: unknown }[] = []
  const sidebar = {
    commandTarget: () => {
      if (options.throws === true) throw new Error('not mounted')
      return options.target
    },
    openTabFromTarget: (kind: string, target: unknown) => { opened.push({ kind, target }) },
  } as unknown as ClientContext['sidebarRight']
  return { sidebar, opened }
}

describe('SHORTCUT_DEFAULTS（默认键位表）', () => {
  it('只覆盖四个 profile：桌面三平台 + Web Windows', () => {
    expect(Object.keys(SHORTCUT_DEFAULTS).sort()).toEqual([
      'desktop:linux',
      'desktop:macos',
      'desktop:windows',
      'web:windows',
    ])
  })

  it('桌面用单 primary + KeyJ，Web Windows 用 primary + alt + KeyJ', () => {
    expect(SHORTCUT_DEFAULTS['desktop:macos']).toEqual({ code: 'KeyJ', modifiers: ['primary'] })
    expect(SHORTCUT_DEFAULTS['desktop:windows']).toEqual({ code: 'KeyJ', modifiers: ['primary'] })
    expect(SHORTCUT_DEFAULTS['desktop:linux']).toEqual({ code: 'KeyJ', modifiers: ['primary'] })
    expect(SHORTCUT_DEFAULTS['web:windows']).toEqual({ code: 'KeyJ', modifiers: ['primary', 'alt'] })
  })

  it('Web macOS / Web Linux 不设默认（留给用户绑定）', () => {
    expect(SHORTCUT_DEFAULTS['web:macos']).toBeUndefined()
    expect(SHORTCUT_DEFAULTS['web:linux']).toBeUndefined()
  })
})

describe('panelShortcutCommand（命令定义）', () => {
  it('id 与开始页卡片的 commandId 同源', () => {
    const command = panelShortcutCommand({} as ClientContext, KIND)
    expect(command.id).toBe(JENKINS_PANEL_COMMAND)
    expect(JENKINS_PANEL_COMMAND).toBe('jenkins.panel')
    expect(command.label()).toBe('打开 Jenkins 面板')
    expect(command.aliases).toContain('jenkins')
  })

  it('输入区域与官方三个入口一致，模态不额外放行', () => {
    const command = panelShortcutCommand({} as ClientContext, KIND)
    expect([...command.regions]).toEqual(['page', 'editable', 'terminal'])
    expect(command.modals).toEqual([])
  })

  it('resolve 读取按键发生时的目标元素', () => {
    const { sidebar, opened } = fakeSidebar({ target: { sessionId: 's1' } })
    const ctx = { sidebarRight: sidebar } as unknown as ClientContext
    const command = panelShortcutCommand(ctx, KIND)
    const result = command.resolve({ region: 'page', modal: null, target: ELEMENT })
    expect(result.status).toBe('handled')
    if (result.status !== 'handled') return
    result.run()
    expect(opened).toEqual([{ kind: KIND, target: { sessionId: 's1' } }])
  })

  it('全局主面板布局服务存在时，快捷键选择 main 主面板而不是右侧栏页签', () => {
    const selected: Array<string | null> = []
    const layout = { selectPanel: (id: string | null) => selected.push(id) }
    const ctx = { get: (name: string) => (name === 'layout' ? layout : undefined) } as unknown as ClientContext
    const command = panelShortcutCommand(ctx, KIND)
    const result = command.resolve({ region: 'page', modal: null, target: ELEMENT })
    expect(result.status).toBe('handled')
    if (result.status !== 'handled') return
    result.run()
    expect(selected).toEqual([JENKINS_PANEL_ID])
  })
})

describe('panelOpenFor（打开判定）', () => {
  it('服务缺席 → blocked，不打开面板', () => {
    expect(panelOpenFor(undefined, KIND, null)).toEqual({ status: 'blocked', reason: '当前没有可显示的会话' })
  })

  it('没有可见会话（commandTarget 返回 undefined）→ blocked', () => {
    const { sidebar, opened } = fakeSidebar({})
    const result = panelOpenFor(sidebar, KIND, ELEMENT)
    expect(result.status).toBe('blocked')
    expect(opened).toHaveLength(0)
  })

  it('commandTarget 抛错 → blocked（降级不冒泡）', () => {
    const { sidebar } = fakeSidebar({ throws: true })
    expect(panelOpenFor(sidebar, KIND, ELEMENT).status).toBe('blocked')
  })

  it('命中目标 → handled，run 用捕获的目标打开同类页签', () => {
    const target = { sessionId: 's2', paneId: 'p1' }
    const { sidebar, opened } = fakeSidebar({ target })
    const result = panelOpenFor(sidebar, KIND, ELEMENT)
    expect(result.status).toBe('handled')
    if (result.status !== 'handled') return
    result.run()
    expect(opened).toEqual([{ kind: KIND, target }])
  })
})

describe('registerPanelShortcut（注册与降级）', () => {
  it('注册一条命令并返回宿主 disposer', () => {
    const dispose = vi.fn()
    const register = vi.fn((_command: unknown) => dispose)
    const ctx = { shortcuts: { register } } as unknown as ClientContext
    const result = registerPanelShortcut(ctx, KIND)
    expect(register).toHaveBeenCalledTimes(1)
    const command = register.mock.calls[0]?.[0] as { id: string; defaults: unknown } | undefined
    expect(command?.id).toBe(JENKINS_PANEL_COMMAND)
    expect(command?.defaults).toBe(SHORTCUT_DEFAULTS)
    result()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('快捷键服务缺席 → 不抛错、返回 no-op（卡片仍由页签注册提供）', () => {
    const ctx = {} as ClientContext
    const result = registerPanelShortcut(ctx, KIND)
    expect(typeof result).toBe('function')
    expect(() => result()).not.toThrow()
  })

  it('宿主拒绝默认键位 → 吞掉异常并返回 no-op', () => {
    const register = vi.fn(() => { throw new Error('Conflicting shortcut defaults') })
    const ctx = { shortcuts: { register } } as unknown as ClientContext
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = registerPanelShortcut(ctx, KIND)
    expect(register).toHaveBeenCalledTimes(1)
    expect(() => result()).not.toThrow()
    warn.mockRestore()
  })
})
