/**
 * 开始页入口的快捷键（命令 id `jenkins.panel`）
 *
 * 与开始页卡片同源：卡片只存 `commandId`，键帽由开始页从快捷键目录取
 * （GuideBody: `shortcuts.find(s => s.id === entry.commandId)`），所以一条命令同时
 * 驱动「按键打开面板」与「卡片显示键帽」；用户在设置里改键后两者一起变。
 *
 * 按键语义是开关：面板正在显示时再按一次收起右侧栏列，列已收起时再按一次重新展开；
 * 两条分支都只切换列的展开状态、不关闭页签，面板正文保持挂载（见 `panelToggleFor`）。
 *
 * 默认键位（依据宿主 0.2.2-rc.5 的 profile 表与注册校验）：
 * - 桌面三平台用单修饰键 `primary+J`，与官方三张卡（Ctrl+P / Ctrl+T / Ctrl+`）观感一致；
 *   Electron 宿主不抢占该组合。
 * - Web 单 primary 字母键会被浏览器命令占用（Chrome 的 Ctrl+J = 下载页），按官方惯例
 *   退到 `primary+alt`，且只给 Web Windows。
 * - Web macOS 的 `Cmd+Opt+J` 是 Chrome DevTools 控制台组合、Web Linux 不在宿主 Web
 *   白名单，二者不设默认，由用户在「设置 → 快捷键」自行绑定。
 *
 * 容错读法与 panel/mount.tsx 同款：ctx 代理对未 provide 的服务读取可能抛错，读不到
 * 时降级为「无快捷键」，卡片本身不受影响。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'

import { JENKINS_PANEL_ID } from './panel-id.js'
import { layoutOf } from './layout.js'
import type {
  ShortcutBindingLike,
  ShortcutCommandLike,
  ShortcutContextLike,
  ShortcutProfileLike,
  ShortcutResolutionLike,
} from './types/dsh-0.2.0.js'

/** 快捷键命令 id；开始页 guide 条目的 `commandId` 必须与它一致 */
export const JENKINS_PANEL_COMMAND = 'jenkins.panel'

/** 快捷键服务缺席或注册失败时的降级文案（只用于日志，不进模型上下文） */
const SHORTCUT_DEGRADE = '[dsh-jenkins-panel] 快捷键不可用（开始页入口保留，仅无键帽）'

/**
 * 默认键位表；缺失的 profile = 不设默认（用户可自行绑定，键帽为空）。
 * 这里的 `primary` 是逻辑修饰键：macOS 展开为 Meta，其余平台为 Control。
 */
export const SHORTCUT_DEFAULTS: Readonly<Partial<Record<ShortcutProfileLike, ShortcutBindingLike>>> = {
  'desktop:macos': { code: 'KeyJ', modifiers: ['primary'] },
  'desktop:windows': { code: 'KeyJ', modifiers: ['primary'] },
  'desktop:linux': { code: 'KeyJ', modifiers: ['primary'] },
  'web:windows': { code: 'KeyJ', modifiers: ['primary', 'alt'] },
}

/** 输入区域与官方三个入口一致：页面、输入框、终端内都可触发 */
const REGIONS: ShortcutCommandLike['regions'] = ['page', 'editable', 'terminal']

/** 读取右侧栏服务（缺席 → undefined，不抛错） */
function sidebarRightOf(ctx: ClientContext): ClientContext['sidebarRight'] | undefined {
  try {
    return ctx.sidebarRight
  } catch {
    return undefined
  }
}

/** 读取快捷键服务（缺席 → undefined，不抛错） */
function shortcutsOf(ctx: ClientContext): ClientContext['shortcuts'] | undefined {
  try {
    return ctx.shortcuts
  } catch {
    return undefined
  }
}

/**
 * 快捷键的打开判定（纯函数，供单测）：
 * 先把输入焦点捕获成停靠格目标（官方 `commandTarget` 语义），没有可见会话时拒绝；
 * 命中后走 `openTabFromTarget`——焦点在开始页时替换开始页，与卡片点击同一路径。
 * @param sidebar 右侧栏服务；缺席时视为无可见会话。
 * @param kind 目标页签类型。
 * @param element 本次按键的输入目标（宿主传入）。
 */
export function panelOpenFor(
  sidebar: ClientContext['sidebarRight'] | undefined,
  kind: string,
  element: Element | null,
): ShortcutResolutionLike {
  let target: unknown
  try {
    target = sidebar?.commandTarget(element)
  } catch {
    return { status: 'blocked', reason: '当前没有可显示的会话' }
  }
  if (target === undefined) return { status: 'blocked', reason: '当前没有可显示的会话' }
  return {
    status: 'handled',
    run: () => {
      try {
        sidebar?.openTabFromTarget(kind, target)
      } catch {
        // 目标已失效（会话关闭 / 分栏移除）→ 静默；下一次按键会重新捕获
      }
    },
  }
}

/**
 * 面板相对右侧栏的状态：
 * - `showing`：列已展开，且屏幕会话当前面板的激活页签是本面板；
 * - `hidden`：列已收起，但激活页签仍是本面板；
 * - `inactive`：激活页签不是本面板（含没有激活页签）。
 */
export type PanelPresence = 'showing' | 'hidden' | 'inactive'

/**
 * 状态判定（纯函数，供单测）。只看宿主右侧栏的两个官方状态，不在插件侧另存开合：
 * 用户经宿主收起列、切换或关闭页签、拖拽分栏都会改变它们，插件自存的状态必然漂移。
 * @param expanded `sidebarRight.isExpanded()` 的返回值。
 * @param activeKind `sidebarRight.active()?.kind`。
 * @param kind 目标页签类型。
 */
export function panelPresenceFor(
  expanded: boolean | undefined,
  activeKind: string | undefined,
  kind: string,
): PanelPresence {
  if (activeKind !== kind) return 'inactive'
  return expanded === true ? 'showing' : 'hidden'
}

/** 读取当前状态；服务未装配或读取抛错按 `inactive` 处理（不拦截按键，走打开路径） */
function panelPresenceOf(
  sidebar: ClientContext['sidebarRight'] | undefined,
  kind: string,
): PanelPresence {
  try {
    return panelPresenceFor(sidebar?.isExpanded() === true, sidebar?.active()?.kind, kind)
  } catch {
    return 'inactive'
  }
}

/**
 * 快捷键的开关判定（纯函数，供单测）：本面板已是当前面板的激活页签时接管本次按键，
 * 由 run 切换列的展开状态（显示中 → 收起，已收起 → 展开）；否则返回 undefined，走打开路径。
 *
 * 只切换展开状态、不关闭页签：`close(tabId)` 会销毁页签与正文，再打开即重新加载；宿主 dockkit
 * 只要页签仍是所在面板的选中页签就保持正文挂载，与列是否展开无关，因此收起只是隐藏，
 * 视图、详情栈、已加载日志与跟随游标全部保留。重新展开也不绕主面板启动器，避免多切一次主面板。
 * 这与宿主自身对停靠页签的隐藏语义一致（0.4 的 `hide(tabId)` 在列展开时即 `toggleExpanded()`）。
 * @param sidebar 右侧栏服务；缺席时不接管。
 * @param kind 目标页签类型。
 */
export function panelToggleFor(
  sidebar: ClientContext['sidebarRight'] | undefined,
  kind: string,
): ShortcutResolutionLike | undefined {
  const presence = panelPresenceOf(sidebar, kind)
  if (presence === 'inactive') return undefined
  return {
    status: 'handled',
    run: () => {
      // resolve 与 run 之间状态可能已被宿主其它入口改变（用户刚点了收起/展开按钮、切了页签）：
      // 与判定时不一致就不再切换，避免把刚收起的列反向展开
      if (panelPresenceOf(sidebar, kind) !== presence) return
      try {
        sidebar?.toggleExpanded()
      } catch {
        // 列未挂载 → 静默；下一次按键重新判定
      }
    },
  }
}

/**
 * 命令 resolve：面板已是激活页签时切换列的展开状态（见 `panelToggleFor`）；否则打开——
 * 存在 0.3.0 主面板布局服务时直接切到 Jenkins 主面板，旧版宿主仍按右侧栏页签路径
 * （target → openTabFromTarget）打开。
 */
export function panelOpenForContext(
  ctx: ClientContext,
  kind: string,
  element: Element | null,
): ShortcutResolutionLike {
  const sidebar = sidebarRightOf(ctx)
  const toggle = panelToggleFor(sidebar, kind)
  if (toggle) return toggle
  const layout = layoutOf(ctx)
  if (layout) {
    return {
      status: 'handled',
      run: () => {
        try {
          layout.selectPanel(JENKINS_PANEL_ID)
        } catch {
          // 主面板未注册/宿主拒绝：静默，下一次按键重试
        }
      },
    }
  }
  return panelOpenFor(sidebar, kind, element)
}

/**
 * 组装命令定义（按当前 ctx 求值 `resolve`，不缓存服务引用）。
 * @param ctx 客户端上下文。
 * @param kind 目标页签类型。
 */
export function panelShortcutCommand(ctx: ClientContext, kind: string): ShortcutCommandLike {
  return {
    id: JENKINS_PANEL_COMMAND,
    label: () => '打开或收起 Jenkins 面板',
    aliases: ['jenkins', 'jenkins panel'],
    defaults: SHORTCUT_DEFAULTS,
    regions: REGIONS,
    // 与官方入口一致：模态界面（设置等）打开时不触发，由宿主在 dispatch 阶段拦截
    modals: [],
    resolve: (context: ShortcutContextLike) => panelOpenForContext(ctx, kind, context.target),
  }
}

/**
 * 注册入口快捷键；返回 disposer（随插件卸载注销）。
 * 快捷键服务缺席或宿主拒绝默认键位时不抛错：入口卡片仍由页签注册提供，只是没有键帽。
 * @param ctx 客户端上下文。
 * @param kind 目标页签类型。
 */
export function registerPanelShortcut(ctx: ClientContext, kind: string): () => void {
  const shortcuts = shortcutsOf(ctx)
  if (!shortcuts) {
    console.warn(SHORTCUT_DEGRADE)
    return () => {}
  }
  try {
    return shortcuts.register(panelShortcutCommand(ctx, kind))
  } catch (error) {
    console.warn(SHORTCUT_DEGRADE, error)
    return () => {}
  }
}
