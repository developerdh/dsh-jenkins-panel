/**
 * dsh 0.2.0 client 宿主面（本地类型声明，随插件交付）
 *
 * 为什么不直接装官方包：`@deepseek-ai/dsh-api-session-controller` 等有 30+ 个
 * `^0.2.0-rc.2` peer，本工程 `.npmrc` 开着 `auto-install-peers=true`，安装会试图拉
 * 整个官方依赖图（0.1.5 升级时就曾因 `@deepseek-ai/dsh-sandbox` 无匹配版本卡死）。
 * 而这些包对本插件**只提供类型**，运行时由宿主播种（`dsh.client.inject` 的信息性
 * 清单负责模块到达顺序），故此处按公开 `.d.ts` 契约本地镜像必要面，避免把宿主实现
 * 拉进构建。
 *
 * 依据（0.2.0-rc.2 实测；全程对照 docs/reports/dsh-0.2.0-upgrade-impact.md）：
 * - `ctx.slots`：`@deepseek-ai/dsh-client-ui-renderer/lib/types/client/index.d.ts`
 * - `ctx.sidebarRight` / `ctx.sidebarRightTabs`：`@deepseek-ai/dsh-client-ui-sidebar-right/lib/types/client/index.d.ts`
 * - `ctx.sessions`：`@deepseek-ai/dsh-api-session-controller/lib/types/client/contract/sessions.d.ts`
 * - `ctx.uiConversation`：`@deepseek-ai/dsh-client-ui-conversation/lib/types/client/index.d.ts`
 *
 * 0.2.0 相对 0.1.5 的镜像面变化：
 * - 会话层改引用计数 retain 模型：`SessionListState` **删除 `current` 字段**
 *   （官方注释：navigation belongs to view owners），快照只剩 `{ ids }`；行结构里
 *   `completed` 移除、新增 `retainedBy`（本插件均不消费）。「屏幕上的会话」的官方
 *   唯一语义出口是 `ISidebarRight.mounted`（ObservableSnapshot<SessionId | undefined>，
 *   主栏为会话 Conversation 时当前选中的会话，先于 React 渲染变更）——本插件的
 *   `useSessionId` 已整体换源到它（见 panel/session.ts）。
 * - ⚠️ retain 约束（R5）：`binding(id)` 语义收紧为「借用**已 retain** 的绑定，无
 *   retained generation 返回 undefined」。本插件不绑定 Session 对象（声明面仅保留
 *   最小形状），不踩 retain 责任；未来若面板需要绑 Session，必须走 `retain/using`。
 *
 * 0.3.0-rc.1 / 0.4.0-rc.1 核对结论：本文件镜像的全部面——`ctx.slots`、右侧栏页签定义、
 * `SidebarRightTabInfo.tab.visible`、`sidebar.right.pane.tab` 的 `useTabInfo` hook、
 * 开始页入口条目、`sidebar.panellist`、`settings.section`、`plugins.bundle.config` /
 * `plugins.row.config` 的 `PluginConfigViewProps` 与配置表单面、快捷键命令面——在这两个
 * 版本逐项未变；差异均为追加式（新增槽位、可选字段与方法），故继续沿用本镜像，不按
 * 宿主版本另起声明文件。新增宿主面时先对照官方 `.d.ts` 确认上述结论仍成立。
 *
 * 来源与许可：类型面镜像自 MIT 许可的 `@deepseek-ai/dsh-*` 0.2.0 包（Copyright DeepSeek），
 * 仅保留本插件使用的最小面；随本仓库（MIT）分发。
 */
import type { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'

/** `ctx.slots`（SlotRegistry 是 SlotCore 的 Service 包装；本插件只用 register/inject） */
interface SlotsFace {
  register: SlotCore['register']
  inject: SlotCore['inject']
}

/**
 * 开始页图标组件（官方 `IconProps` 子集）：开始页按卡片密度传入 size（单行 22 / 双行 26）
 * 与可选 className；未注册图标的条目由开始页画立方体占位。
 */
type SidebarRightGuideIconFace = (props: {
  readonly size?: number
  readonly className?: string
}) => unknown

/**
 * 开始页入口条目（`SidebarRightTabDefinition.guide` 的必要子集）。
 *
 * 开始页把各类型 `guide` 条目按 `order` 升序渲染成通用卡片；`commandId` 用来
 * 从快捷键目录取生效键帽（GuideBody: `shortcuts.find(s => s.id === commandId)`）。
 */
interface SidebarRightGuideEntryFace {
  readonly id: string
  readonly order: number
  readonly title: () => string
  readonly description?: () => string
  readonly commandId?: string
  /** 卡片图标；缺席时用开始页的立方体占位 */
  readonly icon?: SidebarRightGuideIconFace
}

/** 右侧栏页签类型注册面（stage 1） */
interface SidebarRightTabsFace {
  register: (definition: {
    readonly id: string
    readonly kind: string
    readonly priority?: 'extension' | 'builtin' | 'fallback'
    readonly title: (address: string) => string
    readonly patterns?: readonly string[]
    /** 开始页入口条目；不声明则不会出现在开始页。 */
    readonly guide?: readonly SidebarRightGuideEntryFace[]
  }) => () => void
  get: (kind: string) => { readonly id: string; readonly kind: string } | undefined
}

/** ObservableSnapshot 最小面（0.2.0 `ISidebarRight.mounted` 的载体类型） */
interface ObservableSnapshotLike<T> {
  getSnapshot: () => T
  subscribe: (listener: () => void) => () => void
}

/** 右侧栏导航/呈现面（`ctx.sidebarRight`，ISidebarRight 必要子集） */
interface SidebarRightFace {
  openTab: (kind: string, options?: { readonly paneId?: unknown; readonly params?: unknown }) => void
  close: (tabId: unknown) => void
  active: () => { readonly id: unknown; readonly kind: string } | undefined
  isExpanded: () => boolean
  toggleExpanded: () => void
  /**
   * 「屏幕上的会话」：主栏为会话 Conversation 时当前选中的会话 id（0.2.0 新增）。
   * 0.2.0 起 `sessions.list.current` 已删除，这是官方唯一的当前会话语义出口，
   * 也是本插件 `useSessionId` 的快照源。
   */
  readonly mounted: ObservableSnapshotLike<string | undefined>
  /**
   * 取输入焦点所在的停靠格（快捷键入口用）：焦点在右侧栏内用该格，否则用屏幕会话的
   * 活动停靠格；没有可见会话返回 undefined。官方「捕获目标」语义，不缓存旧标记。
   */
  commandTarget: (element?: Element | null) => unknown
  /**
   * 以 `commandTarget` 的结果打开页签：焦点在开始页时替换开始页（与开始页卡片点击
   * 同一路径），在其它分栏时进入该格，浮窗按官方揭示/替换规则处理。
   */
  openTabFromTarget: (kind: string, target: unknown) => void
}

/** 会话列表面（`ctx.sessions.list`，0.2.0 SessionListState 的必要子集：无 `current`） */
interface SessionsListFace {
  getSnapshot: () => { readonly ids: readonly string[] }
  subscribe: (fn: () => void) => () => void
}

/** 会话服务面（`ctx.sessions`；0.2.0 retain 模型下本插件只保留最小读面） */
interface SessionsFace {
  readonly list: SessionsListFace
  /**
   * 0.2.0 语义收紧：仅返回**已 retain** 的绑定（无 retained generation → undefined）。
   * 本插件 client 代码不调用（仅声明面保留形状，供未来评估 retain/using）。
   */
  binding: (id: string) => { readonly session: { getSnapshot: () => unknown; subscribe: (fn: () => void) => () => void } } | undefined
}

/** Conversation Definition（`ctx.uiConversation.events.register` 的入参） */
interface ConversationNodeDefinitionLike {
  readonly kind: string
  readonly target?: string
  match: (event: never) => { readonly id: string; readonly role: 'start' | 'update' } | null
  start: (...args: never[]) => unknown
  update: (...args: never[]) => unknown
}

/** Conversation 装配面（`ctx.uiConversation`） */
interface UiConversationFace {
  readonly events: { register: (definition: ConversationNodeDefinitionLike) => () => void }
}

/**
 * 页签正文信息（`SidebarRightTabInfo` 必要子集）。
 *
 * keyed 槽位 `sidebar.right.pane.tab` 声明了槽位级 inject hooks
 * `{ hooks: { tabInfo: SlotHookFactory } }`（contract/slots.d.ts，0.2.0-rc.2 合同未变）；
 * 渲染器把 hooks 成员合成为 `use<Name>` 组件 prop（本例 `useTabInfo`），调用即得本面。
 * `tab.visible`：停靠 = 列展开且本页签激活；浮出恒 true（0.2.0 已文档化，语义不变）。
 * 0.2.0 的 `tab` 变为 `TabRecord & {...}`（新增 signal/actions 等字段，纯增量）。
 */
export interface SidebarRightTabInfoFace {
  readonly sidebar: { readonly expanded: boolean; readonly fullscreen: boolean }
  readonly tab: { readonly visible: boolean }
}

/* ── 插件页配置槽位（@deepseek-ai/dsh-client-ui-plugin-manager client/slot-contract 最小镜像；
 *    依据 0.2.0-rc.2 官方类型，仅保留本插件消费的面；注册经 ctx.slots，不 import 该包） ── */

/** settings 路径操作（`SettingsPathOpView` 最小镜像：空 path 寻址 section 根） */
export type SettingsPathOpLike =
  | { readonly op: 'set'; readonly path: string[]; readonly value: unknown }
  | { readonly op: 'unset'; readonly path: string[] }

/** 配置表单快照（`ConfigFormSnapshot` 最小镜像：本插件只消费 status/value/writable） */
export interface ConfigFormSnapshotLike {
  /** `loading` 到首个已接受段为止；`unavailable` = 命名空间对本客户端不可写/不可见（memory 模式） */
  readonly status: 'loading' | 'ready' | 'unavailable'
  /** 最近一次 schema 解析后的 section 值（= 插件 Config 形状，含默认值） */
  readonly value: Record<string, unknown> | undefined
  /** 宿主文档是否接受写入 */
  readonly writable: boolean
}

/** 宿主配置表单（`ConfigPageForm` 最小镜像：页面级快照 + 整段原子写，修订围栏由宿主承担） */
export interface ConfigPageFormLike {
  readonly state: ConfigFormSnapshotLike
  mutate: (ops: readonly SettingsPathOpLike[]) => Promise<boolean>
}

/** 插件页配置槽位 owner props（`PluginConfigViewProps` 最小镜像） */
export interface PluginConfigViewProps {
  /** `summary` = 行描述回退的一行摘要；`page` = 带保存控件的完整表单（bundle.config 只收到 page） */
  readonly view: 'summary' | 'page'
  /** 宿主持有的配置值与写入通道；缺席/不可写 = 本环境不可编辑（memory 模式等） */
  readonly form?: ConfigPageFormLike | undefined
}

/** 快捷键 profile（`ShortcutProfile`：运行时 × 平台，决定取哪条默认键位） */
export type ShortcutProfileLike = `${'desktop' | 'web'}:${'macos' | 'windows' | 'linux'}`

/** 默认键位（`ShortcutBinding` 最小镜像；`primary` 在 macOS 展开为 Meta，其余为 Control） */
export interface ShortcutBindingLike {
  readonly code: string
  readonly modifiers: readonly ShortcutModifierLike[]
}

/** 逻辑修饰键（`ShortcutModifier`） */
export type ShortcutModifierLike = 'primary' | 'control' | 'alt' | 'shift' | 'meta'

/** 输入区域（`ShortcutRegion`）：焦点在页面、输入框还是终端 */
export type ShortcutRegionLike = 'page' | 'editable' | 'terminal'

/** 解析上下文（`ShortcutContext` 最小镜像） */
export interface ShortcutContextLike {
  readonly source?: 'keyboard' | 'menu' | 'iframe' | 'webview'
  readonly region: ShortcutRegionLike
  readonly modal: string | null
  readonly target: Element | null
}

/** 命令解析结果（`ShortcutResolution`） */
export type ShortcutResolutionLike =
  | { readonly status: 'handled'; run: () => void }
  | { readonly status: 'blocked'; readonly reason: string }
  | { readonly status: 'pass' }

/** 快捷键命令（`ctx.shortcuts.register` 入参的最小镜像） */
export interface ShortcutCommandLike {
  readonly id: string
  readonly label: () => string
  readonly aliases: readonly string[]
  readonly defaults: Readonly<Partial<Record<ShortcutProfileLike, ShortcutBindingLike>>>
  readonly regions: readonly ShortcutRegionLike[]
  readonly modals: readonly string[]
  resolve: (context: ShortcutContextLike) => ShortcutResolutionLike
}

/** 快捷键服务面（`ctx.shortcuts`，只消费 register） */
interface ShortcutsFace {
  register: (command: ShortcutCommandLike) => () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 渲染器拥有的 UI 组合注册表（`@deepseek-ai/dsh-client-ui-renderer`）。 */
    slots: SlotsFace
    /** 右侧栏页签类型注册表（`@deepseek-ai/dsh-client-ui-sidebar-right`）。 */
    sidebarRightTabs: SidebarRightTabsFace
    /** 右侧栏导航与呈现面（`@deepseek-ai/dsh-client-ui-sidebar-right`）。 */
    sidebarRight: SidebarRightFace
    /** Client Session 对象层（`@deepseek-ai/dsh-api-session-controller`）。 */
    sessions: SessionsFace
    /** 目标中立的 Conversation 注册表（`@deepseek-ai/dsh-client-ui-conversation`）。 */
    uiConversation: UiConversationFace
    /** 快捷键注册表（`@deepseek-ai/dsh-client-shortcuts`）；缺席时入口不提供快捷键。 */
    shortcuts: ShortcutsFace
  }
}

export {}
