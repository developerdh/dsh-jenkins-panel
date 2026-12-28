/**
 * dsh-jenkins-panel client 入口
 *
 * apply() 注册生命周期 effect（按插件生命周期可逆、卸载逆序清理）：
 *   - registerPanel       0.1.5 挂载改造：注册官方右侧栏页签类型
 *                         （`ctx.sidebarRightTabs.register`）+ 正文
 *                         （keyed 槽位 `sidebar.right.pane.tab`）。
 *                         替代 0.1.1 的 body 级自绘容器（mountPanel）。
 *   - registerPanelEntry  0.3.0 全局侧栏入口：`main`（keyed，key=dsh-jenkins-panel）
 *                         + `sidebar.panellist`（id 同上）线性图标入口；
 *                         两槽就绪才注册入口，旧版宿主无槽位时静默降级。
 *   - registerPanelShortcut 开始页入口的快捷键（`jenkins.panel`）：嵌套
 *                         `ctx.inject(['shortcuts'])`，服务缺席时只跳过本项。
 *   - registerSettingsCard 设置卡片（settings.section 注册 id=dsh-jenkins-panel 分区）
 *   - registerPluginPageConfig 插件页配置（0.2.0 plugins.bundle.config + plugins.row.config：
 *                         插件页直接查看并配置插件设置，与设置卡片共用 SettingsCard）
 *
 * 0.1.5 移除项（随自绘容器一并删除，非用户可见功能）：
 *   - push.ts（推挤 #root）：官方右侧栏自己管列几何，插件不再写宿主布局；
 *   - exclusivity.ts（与 better-sidebar 的点击折叠/恢复互斥）：自绘容器与它争同一块
 *     右侧空间的产物，在官方列体系里语义消失。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'

import { TAB_KIND, registerPanel } from './panel/mount.js'
import { registerPanelShortcut } from './shortcut.js'
import { registerPanelEntry } from './entry-icon.js'
import { registerSettingsCard } from './settings-card.js'
import { registerPluginPageConfig } from './plugin-page-config.js'
import { trackCurrentSession } from './panel/session.js'

export const name = 'dsh-jenkins-panel'

/**
 * client 半需要访问的服务（Cordis client fiber 服务守卫）。
 *
 * 消费点：slots（panel/entry-icon/settings-card 的 ctx.slots）、sessions（面板会话跟踪）、
 * uiConversation（触发联动 definition）、sidebarRight / sidebarRightTabs（面板开关与注册）。
 *
 * 注意与 package.json `dsh.client.inject` 的区别（0.1.5 实测，影响报告 §3.1 修正）：
 * 后者是**信息性模块到达依赖**（包名），本数组是**Cordis 服务名**——两者不是一回事。
 * sidebarRight / sidebarRightTabs / uiConversation 由官方插件 provide，不 require 也可达，
 * 故不在模块清单里生效；本数组只声明服务守卫。
 *
 * `remote.credentials` 必须保持**点号**写法，不要改成 0.4 的 `remote:credentials`：
 * - 0.2 / 0.3（cordis 4.0 / 4.2）：远程服务的键名就是点号形式，`ctx.remote.credentials`
 *   由 associate 以 `.` 组合出同一个键；
 * - 0.4（cordis 4.3 + dsh-api-gateway）：键名改为冒号形式，同时 cordis 在 inject 解析、
 *   属性读写等所有服务键入口把旧的点号名归一化为冒号名（P19 过渡兼容）。
 * 所以点号写法在三个版本都能命中；反过来写成冒号会让 0.2 / 0.3 的 client fiber
 * 永远等不到该服务而不激活。
 */
export const inject = ['slots', 'sessions', 'uiConversation', 'sidebarRight', 'sidebarRightTabs', 'remote', 'remote.credentials']

export function apply(ctx: ClientContext): void {
  // 0.1.5 挂载改造：注册官方右侧栏页签类型 + 正文（替代 body 级自绘容器）
  ctx.effect(() => registerPanel(ctx), 'dsh-jenkins-panel: panel register')

  // 0.3.0 全局侧栏入口：main 面板 + sidebar.panellist 图标入口
  ctx.effect(() => registerPanelEntry(ctx), 'dsh-jenkins-panel: panel entry')

  // 持续记忆当前会话（主面板激活时 sidebarRight.mounted 为空，会话回退依赖此值）
  ctx.effect(() => trackCurrentSession(ctx), 'dsh-jenkins-panel: session tracker')

  // 开始页入口的快捷键（可选服务：嵌套 inject 让快捷键缺席时只跳过本项，不拖累页签注册）
  ctx.inject(['shortcuts'], (scope) => {
    scope.effect(() => registerPanelShortcut(scope, TAB_KIND), 'dsh-jenkins-panel: panel shortcut')
  })

  // 设置卡片
  ctx.effect(() => registerSettingsCard(ctx), 'dsh-jenkins-panel: settings card')

  // 插件页配置（0.2.0 plugins.bundle.config / plugins.row.config：插件页直接查看并配置插件设置）
  ctx.effect(() => registerPluginPageConfig(ctx), 'dsh-jenkins-panel: plugin page config')
}
