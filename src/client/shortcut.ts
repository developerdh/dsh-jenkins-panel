/**
 * 开始页入口的快捷键（命令 id `jenkins.panel`）
 *
 * 与开始页卡片同源：卡片只存 `commandId`，键帽由开始页从快捷键目录取
 * （GuideBody: `shortcuts.find(s => s.id === entry.commandId)`），所以一条命令同时
 * 驱动「按键打开面板」与「卡片显示键帽」；用户在设置里改键后两者一起变。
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

/** 读取右键栏服务（缺席 → undefined，不抛错） */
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
 * 命令 resolve：存在 0.3.0 主面板布局服务时直接切到 Jenkins 主面板；旧版宿主仍按右侧栏
 * 页签路径（target → openTabFromTarget）打开。
 */
export function panelOpenForContext(
  ctx: ClientContext,
  kind: string,
  element: Element | null,
): ShortcutResolutionLike {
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
  return panelOpenFor(sidebarRightOf(ctx), kind, element)
}

/**
 * 组装命令定义（按当前 ctx 求值 `resolve`，不缓存服务引用）。
 * @param ctx 客户端上下文。
 * @param kind 目标页签类型。
 */
export function panelShortcutCommand(ctx: ClientContext, kind: string): ShortcutCommandLike {
  return {
    id: JENKINS_PANEL_COMMAND,
    label: () => '打开 Jenkins 面板',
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
