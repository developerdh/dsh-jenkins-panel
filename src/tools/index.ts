/**
 * jenkins_* 工具注册汇总
 *
 * `registerJenkinsTools(ctx, deps, enabled)`（architecture §2.1/§2.3 调用形态）：
 * 用 @deepseek-ai/dsh-tools 的 defineTool 注册 24 个工具（job 5 + build 10 + ops 9），
 * 常驻 11 个恒注册，可选 13 个按 `enabled` 过滤；工具名前缀统一 `jenkins_*`
 * （与 better-sidebar `sidebar_*` 命名隔离）。
 * deps 由接线方（apply）组装：registry（连接注册表）、
 * getClient（clientFor 绑定）、listConnections（连接清单，jenkins_connection_list 用）、
 * triggerRegistry（触发记录）、sessionIdOf（可选）。
 *
 * 分层清单以短名（去掉 `jenkins_` 前缀）声明，与 Config.tools / SettingsPayload.tools 的键一一对应；
 * 过滤放在注册层，define*Tools 保持返回全量 24 个，契约测试无需随开关变化。
 */
import type { Context } from '@deepseek-ai/cordis'

import { defineBuildTools } from './builds.js'
import { defineJobTools } from './jobs.js'
import { defineOpsTools } from './ops.js'
import { type JenkinsToolsDeps } from './shared.js'

export type { JenkinsToolsDeps }

/** 常驻工具（11 个）：含失败自动分析依赖的 build_log / build_info，不受开关影响 */
export const REQUIRED_TOOLS = [
  'job_list',
  'job_search',
  'job_resolve',
  'job_info',
  'job_params',
  'build_trigger',
  'build_status',
  'build_info',
  'build_log',
  'build_history',
  'queue_list',
] as const

/** 可选工具（13 个）：逐项对应 Config.tools 的一个布尔字段 */
export const OPTIONAL_TOOLS = [
  'build_retry',
  'build_cancel',
  'queue_cancel',
  'connection_list',
  'build_history_all',
  'build_delete',
  'build_artifacts',
  'workspace_info',
  'workspace_cleanup',
  'folder_list',
  'view_list',
  'view_jobs',
  'connection_test',
] as const

/** 默认开启的 4 个可选工具；其余 9 个默认关闭 */
export const DEFAULT_ENABLED_TOOLS = [
  'build_retry',
  'build_cancel',
  'queue_cancel',
  'connection_list',
] as const

export type RequiredToolName = (typeof REQUIRED_TOOLS)[number]
export type OptionalToolName = (typeof OPTIONAL_TOOLS)[number]
export type ToolSwitches = Record<OptionalToolName, boolean>

/** 任意来源的开关对象归一为全量 13 项：字段缺席回落 Config 默认，不视为关闭 */
export function toolSwitchesOf(raw: Partial<ToolSwitches> | undefined): ToolSwitches {
  const out = {} as ToolSwitches
  for (const name of OPTIONAL_TOOLS) {
    const value = raw?.[name]
    out[name] = typeof value === 'boolean' ? value : (DEFAULT_ENABLED_TOOLS as readonly string[]).includes(name)
  }
  return out
}

/** 由开关集合派生应注册的工具名（短名）：常驻 11 个 + 开启的可选工具 */
export function enabledToolNames(raw?: Partial<ToolSwitches>): Set<string> {
  const switches = toolSwitchesOf(raw)
  return new Set<string>([...REQUIRED_TOOLS, ...OPTIONAL_TOOLS.filter((name) => switches[name])])
}

/**
 * 按开关注册 jenkins_* 工具（job 5 + build 10 + ops 9 -> 常驻 11 + 可选 13）。
 *
 * ⚠️ 生命周期（0.2.0 实测勘误）：`ctx.tools.register` 返回的 disposer 是工具唯一的注销
 * 通道（同层重复注册直接失败），不能依赖「随 fiber 卸载自动清理」——插件重载/重装时
 * 残留工具会让下次激活撞重复。故全部注册收进一个 `ctx.effect`：collect 全部 disposer、
 * 卸载时逆序注销（与 routes.ts 的修法同款）；开关变化经 Config 写入触发插件重载重建。
 */
export function registerJenkinsTools(
  ctx: Context,
  deps: JenkinsToolsDeps,
  enabled: ReadonlySet<string> = enabledToolNames(),
): void {
  ctx.effect(() => {
    const tools = [...defineJobTools(deps), ...defineBuildTools(deps), ...defineOpsTools(deps)].filter((tool) => {
      const shortName = tool.name.replace(/^jenkins_/, '')
      return (REQUIRED_TOOLS as readonly string[]).includes(shortName) || enabled.has(shortName)
    })
    const disposers = tools.map((tool) => ctx.tools.register(tool))
    return () => {
      for (const dispose of [...disposers].reverse()) dispose()
    }
  }, 'dsh-jenkins-panel: jenkins_* tools')
}
