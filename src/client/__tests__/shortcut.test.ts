import { describe, expect, it, vi } from 'vitest'
import type { Context as ClientContext } from '@deepseek-ai/cordis'

import {
  JENKINS_PANEL_COMMAND,
  SHORTCUT_DEFAULTS,
  panelOpenFor,
  panelPresenceFor,
  panelShortcutCommand,
  panelToggleFor,
  registerPanelShortcut,
} from '../shortcut.js'
import { JENKINS_PANEL_ID } from '../panel-id.js'

/** 与 mount.tsx 的 TAB_KIND 一致；这里显式写死，避免测试通过 import 自证 */
const KIND = 'dsh-jenkins-panel'

/** 节点环境没有 DOM：Element 只作为不透明输入传递 */
const ELEMENT = { tagName: 'BODY' } as unknown as Element

/** 右侧栏假实现的可变状态：模拟宿主在 resolve 与 run 之间改变列的展开状态 */
interface FakeSidebarState {
  expanded: boolean
  activeKind: string | undefined
}

interface FakeSidebarOptions {
  /** `commandTarget` 的返回值；undefined = 无可见会话 */
  readonly target?: unknown
  /** `commandTarget` 是否抛错（服务未装配） */
  readonly throws?: boolean
  /** `isExpanded()` 的初值；缺省 false（列已收起） */
  readonly expanded?: boolean
  /** `active()` 返回的激活页签类型；缺省 undefined（无激活页签） */
  readonly activeKind?: string
  /** `isExpanded` / `active` 是否抛错（服务未装配） */
  readonly stateThrows?: boolean
  /** `toggleExpanded` 是否抛错（列未挂载） */
  readonly toggleThrows?: boolean
}

/** 右侧栏假实现：记录打开与切换展开的调用，便于断言 */
function fakeSidebar(options: FakeSidebarOptions = {}): {
  sidebar: ClientContext['sidebarRight']
  opened: { kind: string; target: unknown }[]
  toggled: number
  state: FakeSidebarState
} {
  const opened: { kind: string; target: unknown }[] = []
  let toggled = 0
  const state: FakeSidebarState = { expanded: options.expanded ?? false, activeKind: options.activeKind }
  const sidebar = {
    commandTarget: () => {
      if (options.throws === true) throw new Error('not mounted')
      return options.target
    },
    openTabFromTarget: (kind: string, target: unknown) => { opened.push({ kind, target }) },
    isExpanded: () => {
      if (options.stateThrows === true) throw new Error('not mounted')
      return state.expanded
    },
    active: () => {
      if (options.stateThrows === true) throw new Error('not mounted')
      return state.activeKind === undefined ? undefined : { id: `tab-${state.activeKind}`, kind: state.activeKind }
    },
    toggleExpanded: () => {
      if (options.toggleThrows === true) throw new Error('not mounted')
      toggled += 1
    },
  } as unknown as ClientContext['sidebarRight']
  return { sidebar, opened, get toggled() { return toggled }, state }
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
    expect(command.label()).toBe('打开或收起 Jenkins 面板')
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

describe('panelPresenceFor（面板相对右侧栏的状态）', () => {
  it('列已展开且激活页签是本面板 → showing', () => {
    expect(panelPresenceFor(true, KIND, KIND)).toBe('showing')
  })

  it('列已收起但激活页签仍是本面板 → hidden', () => {
    expect(panelPresenceFor(false, KIND, KIND)).toBe('hidden')
  })

  it('激活页签不是本面板或没有激活页签 → inactive，与列是否展开无关', () => {
    expect(panelPresenceFor(true, 'dsh-browser', KIND)).toBe('inactive')
    expect(panelPresenceFor(false, 'dsh-browser', KIND)).toBe('inactive')
    expect(panelPresenceFor(true, undefined, KIND)).toBe('inactive')
  })
})

describe('panelToggleFor（快捷键的收起 / 展开判定）', () => {
  it('面板正在显示 → handled，run 收起右侧栏列（不关闭页签）', () => {
    const fake = fakeSidebar({ expanded: true, activeKind: KIND })
    const result = panelToggleFor(fake.sidebar, KIND)
    expect(result?.status).toBe('handled')
    if (result?.status !== 'handled') return
    result.run()
    expect(fake.toggled).toBe(1)
  })

  it('列已收起、本面板仍是激活页签 → handled，run 重新展开', () => {
    const fake = fakeSidebar({ expanded: false, activeKind: KIND })
    const result = panelToggleFor(fake.sidebar, KIND)
    expect(result?.status).toBe('handled')
    if (result?.status !== 'handled') return
    result.run()
    expect(fake.toggled).toBe(1)
  })

  it('激活页签不是本面板 / 服务缺席 → undefined，交给打开路径', () => {
    expect(panelToggleFor(fakeSidebar({ expanded: true, activeKind: 'dsh-browser' }).sidebar, KIND)).toBeUndefined()
    expect(panelToggleFor(fakeSidebar({ expanded: true }).sidebar, KIND)).toBeUndefined()
    expect(panelToggleFor(undefined, KIND)).toBeUndefined()
  })

  it('状态读取抛错（服务未装配）→ undefined，不冒泡', () => {
    const fake = fakeSidebar({ expanded: true, activeKind: KIND, stateThrows: true })
    expect(panelToggleFor(fake.sidebar, KIND)).toBeUndefined()
    expect(fake.toggled).toBe(0)
  })

  it('resolve 之后列的展开状态已被改变 → run 不再切换，避免反向操作', () => {
    const resolvedShowing = fakeSidebar({ expanded: true, activeKind: KIND })
    const collapse = panelToggleFor(resolvedShowing.sidebar, KIND)
    resolvedShowing.state.expanded = false
    if (collapse?.status === 'handled') collapse.run()
    expect(resolvedShowing.toggled).toBe(0)

    const resolvedHidden = fakeSidebar({ expanded: false, activeKind: KIND })
    const reveal = panelToggleFor(resolvedHidden.sidebar, KIND)
    resolvedHidden.state.expanded = true
    if (reveal?.status === 'handled') reveal.run()
    expect(resolvedHidden.toggled).toBe(0)
  })

  it('resolve 之后激活页签已切走 → run 不碰列的展开状态', () => {
    const fake = fakeSidebar({ expanded: true, activeKind: KIND })
    const result = panelToggleFor(fake.sidebar, KIND)
    fake.state.activeKind = 'dsh-browser'
    if (result?.status === 'handled') result.run()
    expect(fake.toggled).toBe(0)
  })

  it('toggleExpanded 抛错（列未挂载）→ run 不冒泡', () => {
    const { sidebar } = fakeSidebar({ expanded: true, activeKind: KIND, toggleThrows: true })
    const result = panelToggleFor(sidebar, KIND)
    expect(() => {
      if (result?.status === 'handled') result.run()
    }).not.toThrow()
  })
})

describe('命令 resolve 的开关分发', () => {
  const RESOLVE = { region: 'page', modal: null, target: ELEMENT } as const

  /** 带主面板布局服务（0.3.0+）的上下文；sidebar 省略时表示宿主未提供右侧栏服务 */
  function layoutCtx(layout: unknown, sidebar?: unknown): ClientContext {
    const ctx: Record<string, unknown> = {
      get: (name: string) => (name === 'layout' ? layout : undefined),
    }
    if (sidebar !== undefined) ctx.sidebarRight = sidebar
    return ctx as unknown as ClientContext
  }

  it('面板正在显示时收起，优先于主面板布局打开路径', () => {
    const selected: Array<string | null> = []
    const layout = { selectPanel: (id: string | null) => selected.push(id) }
    const fake = fakeSidebar({ expanded: true, activeKind: KIND })
    const result = panelShortcutCommand(layoutCtx(layout, fake.sidebar), KIND).resolve(RESOLVE)
    expect(result.status).toBe('handled')
    if (result.status !== 'handled') return
    result.run()
    expect(fake.toggled).toBe(1)
    expect(selected).toEqual([])
  })

  it('列已收起时再按一次重新展开，不经主面板启动器', () => {
    const selected: Array<string | null> = []
    const layout = { selectPanel: (id: string | null) => selected.push(id) }
    const fake = fakeSidebar({ expanded: false, activeKind: KIND })
    const result = panelShortcutCommand(layoutCtx(layout, fake.sidebar), KIND).resolve(RESOLVE)
    expect(result.status).toBe('handled')
    if (result.status !== 'handled') return
    result.run()
    expect(fake.toggled).toBe(1)
    expect(selected).toEqual([])
  })

  it('激活页签不是本面板 → 走主面板布局打开路径，不碰列的展开状态', () => {
    const selected: Array<string | null> = []
    const layout = { selectPanel: (id: string | null) => selected.push(id) }
    const fake = fakeSidebar({
      expanded: false,
      activeKind: 'dsh-browser',
      target: { sessionId: 's1' },
    })
    const result = panelShortcutCommand(layoutCtx(layout, fake.sidebar), KIND).resolve(RESOLVE)
    expect(result.status).toBe('handled')
    if (result.status !== 'handled') return
    result.run()
    expect(selected).toEqual([JENKINS_PANEL_ID])
    expect(fake.toggled).toBe(0)
  })

  it('旧版宿主（无布局服务）：面板正在显示时收起，而不是再次打开页签', () => {
    const fake = fakeSidebar({
      expanded: true,
      activeKind: KIND,
      target: { sessionId: 's1' },
    })
    const ctx = { sidebarRight: fake.sidebar } as unknown as ClientContext
    const result = panelShortcutCommand(ctx, KIND).resolve(RESOLVE)
    expect(result.status).toBe('handled')
    if (result.status !== 'handled') return
    result.run()
    expect(fake.toggled).toBe(1)
    expect(fake.opened).toEqual([])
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
