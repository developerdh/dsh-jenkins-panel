# Design

## Context

动机见 `proposal.md - Why`。与本设计相关的现状：

- 插件已按官方两段式把面板注册为右侧栏页签：类型注册在 [mount.tsx](../../../src/client/panel/mount.tsx)，正文注册进 keyed 槽位 `sidebar.right.pane.tab`（key = 页签类型 id）。
- 类型面是手写最小镜像 [dsh-0.2.0.d.ts](../../../src/client/types/dsh-0.2.0.d.ts)，只保留本插件消费的字段，依据宿主实际类型而非整包 import。
- 开始页（guide，`tab.guide.title` = 「开始」）的卡片来自各页签类型注册自带的 `guide` 条目；卡片数量 ≤ 4 时显示描述。官方三张卡：`files`（order 10，Ctrl+P）、`terminal`（order 20，Ctrl+`）、`browser`（order 30，Ctrl+T）。
- 快捷键服务 `ctx.shortcuts` 由宿主提供；命令注册同时进入快捷键目录与「设置 → 快捷键」列表，注册时宿主跨 profile 校验默认键位与保留组合。
- 目标宿主为 DSH 0.2.2-rc.5（`dsh-client-ui-sidebar-right` 的 README 与源码已核对）。

## Goals / Non-Goals

**Goals:**

- 开始页出现第四张卡片，位置在「浏览器」之后，观感与官方三张一致。
- 入口命令带桌面默认键位；键帽由宿主快捷键目录驱动，用户改键后自动更新。
- 零新增槽位、零 host 改动、零新增配置项；不影响既有入口（左栏底部图标、构建结果自动打开）。

**Non-Goals:**

- 不做自定义卡片（`sidebar.right.tab.guide.entry`）：默认卡片已满足「像另外三个一样」。
- 不接管官方 `files` / `terminal` / `browser` 的 kind，不改开始页正文（`sidebar.right.tab.guide` chain）。
- 不把 Jenkins 提升为中栏主面板（`main` + `sidebar.panellist`）。
- 不在 Web macOS / Web Linux 提供默认键位。

## Decisions

### 用 `guide` 数据而非自定义卡片

类型注册的 `guide` 数组是官方给「门卡」准备的纯数据席位，默认渲染已含图标位、标题、描述与键帽。自定义卡片（`sidebar.right.tab.guide.entry`）只在需要卡片内动态内容时才值得多写一个注册与一套卡片样式；本需求不需要。

图标复用面板头部与左栏入口的同一份 Jenkins 资产（`JENKINS_ICON_DATA_URL`），由 `JenkinsGuideIcon` 按开始页传入的 `size` 渲染；不引入官方 primitives 包，只消费 `size`/`className` 两个字段，避免为一张卡片多一份依赖。

备选：`sidebar.right.tab.guide.entry` 自绘卡片（可显示失败数）——留作后续增量，不阻塞本次。

### `order = 40`，紧跟官方三张

开始页按 `guide[].order` 升序渲染（同序按注册顺序）。官方占用 10/20/30，取 40 得到「浏览器之下」的固定位置，且不改变官方任何一张卡的相对顺序。

### 描述一行，依赖「≤4 张显示描述」规则

`MAX_DESCRIBED_ENTRIES = 4`；新增后恰好 4 张，描述仍显示。若后续出现第五张卡，官方会统一隐藏所有描述——这是宿主规则，不在本插件内补偿。

### 快捷键是独立命令，id 用 `jenkins.panel`

卡片通过 `commandId` 关联目录行，目录行由 `ctx.shortcuts.register` 提供。命令 id 用点分命名与官方 `browser.new`、`workspace.files` 对齐；不使用品牌前缀 `dsh-` 以免与页签 id 混淆。

### 默认键位表与取舍

| profile | 默认 | 依据 |
|---|---|---|
| `desktop:macos` / `desktop:windows` / `desktop:linux` | `primary + KeyJ` | 桌面宿主（Electron）不抢占此键；单修饰键与官方三张卡观感一致 |
| `web:windows` | `primary + alt + KeyJ` | Web 单 `primary` 字母键会与浏览器命令冲突（如 Ctrl+J 打开下载页），官方 Web 键位同样退到 `primary+alt` |
| `web:macos` | 不设 | `Cmd+Opt+J` 是 Chrome DevTools 控制台组合，宿主校验拦不住浏览器抢占 |
| `web:linux` | 不设 | 宿主 Web Linux 白名单不含该组合，且官方同类入口同样留空 |

注册前确认 `KeyJ` 未被任何命令占用（宿主已占 `KeyB`/`KeyP`/`KeyT`/`KeyK`/`Slash`/`Comma`/`KeyO`/`Backquote`）。留空的 profile 由用户在「设置 → 快捷键」自行绑定。

备选：完全不给默认键位——卡片将只剩标题与描述，不符合「像另外三个一样」。

### 打开动作走 `commandTarget` + `openTabFromTarget`

`resolve` 内先用 `ctx.sidebarRight.commandTarget(target)` 取当前焦点所在停靠格；无可见会话则返回 `blocked`（带中文原因），有则 `openTabFromTarget(kind, target)`。这与开始页卡片的点击路径同源：焦点在开始页时替换开始页，焦点在其它分栏时进入该格，且在浮窗中按官方揭示/替换规则处理。

备选用 `ctx.sidebarRight.openTab(kind)`：不感知焦点与当前分栏，会落到活动停靠格，与「像官方入口」的预期不一致。

### 输入区域与模态

`regions: ['page', 'editable', 'terminal']`、`modals: []`，与官方 `browser.new` / `workspace.files` 一致：输入框或终端内也可触发；模态界面打开时不触发（宿主拦截）。

### 注册时机与卸载

快捷键在嵌套的 `ctx.inject(['shortcuts'], ...)` 内注册，并用 `ctx.effect` 收 disposer：快捷键服务缺席时只跳过命令注册，页签类型与正文、开始页卡片不受影响（卡片仍渲染，只是无键帽）。其余注册保持既有 `ctx.effect` 逆序注销约定。

### 类型镜像只补消费到的字段

`SidebarRightTabsFace.register` 增加 `guide?`（含 `id`/`order`/`title`/`description?`/`commandId?`/`icon?`）与 `keepMounted?` 之外的最小镜像；`SidebarRightFace` 增加 `commandTarget` / `openTabFromTarget`；`ctx.shortcuts` 用最小面 `register(command)`。依据是 0.2.2-rc.5 的 `contract/slots.ts`、`service.ts`、`shortcuts/src/client/types.ts`，仍不 import 宿主包。

### 测试与文档

- 纯函数抽离：`guide` 条目常量与默认键位表放独立模块导出，单测断言 order、标题、profile 键位集合与「无 web:macos / web:linux」。
- 组件/槽位注册保持薄编排，不引入真实宿主。
- `docs/design/architecture.md` §3.1 表补一行「开始页入口 + `jenkins.panel` 快捷键」；`CHANGELOG.md` 记一条面向使用者的变化。

## Risks / Trade-offs

- [Web macOS 无默认键位] → 键帽为空，用户需自行绑定；文案与 CHANGELOG 说明，不做隐藏式补偿。
- [开始页第五张卡出现后描述被宿主统一隐藏] → 接受宿主规则；标题本身足够识别。
- [`commandTarget` 依赖焦点元素] → 无可见会话时返回 `blocked`，不会误开其它会话的面板；行为与官方入口一致。
- [Electron 桌面宿主未来若绑定 Ctrl+J] → 注册期跨 profile 校验会因冲突抛错，届时调整默认表即可，不影响页签注册（命令注册失败需保证被隔离）。
- [`KeyJ` 与用户自定义键冲突] → 宿主在设置页给出冲突提示，用户可改键；本插件不额外提示。
