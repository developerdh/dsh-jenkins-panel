/**
 * dsh-jenkins-panel host 入口（docs/design/architecture.md §2.1/§4）
 *
 * - `Config`：Schemastery Schema（defaultConnection/connections/panel/registry/analysis/tools 六段，
 * 落地；连接名字符集由 `.pattern()` 校验，fail-loud）；
 * - `assertConnectionNamesUnique`：连接名**大小写不敏感唯一**校验（fail-loud，重名清单）；
 * - `apply()`（完整接线）：① 唯一性校验 → ② `createConnectionRegistry`
 *   → ③ `clientFor` 绑定 → ④ 触发记录注册表（createTriggerRegistry，数据目录 = `$DSH_HOME`，
 * 见变更记录：ctx.baseDir 非标准键，profile 数据目录经 DSH_HOME 计算）
 *   → ⑤ `registerJenkinsTools`（triggerRegistry 接线：build_trigger/retry 写总览记录）
 *   → ⑥ `registerJenkinsRoutes`（/jenkins/api/*：面板取数 + session.cwd 最佳努力接线）
 *   → ⑦ 设置持久化（0.2.0 存储归一：Config（profile patch）为唯一事实源，settings.json
 *   一次性收编/兜底，见 jenkins/settings.ts adoptOrMigrateSaved）；
 *   失败自动分析（analysis.enabled 默认开）：ctx.agents 回推触发会话，注册表 onBuildFailed
 *   → failure-analysis.handle → agent.followup 注入分析任务书（见 jenkins/failure-analysis.ts）。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import {
  adoptOrMigrateSaved,
  archiveSettings,
  saveSettings,
  settingsFile,
  writeSettingsToConfig,
  type ConfigEditorFace,
  type SettingsPayload,
} from './jenkins/settings.js'

import { clientFor, createConnectionRegistry, listConnections, type JenkinsConnectionMeta } from './jenkins/connection.js'
import { createFailureAnalysis, type AnalysisAgentLike } from './jenkins/failure-analysis.js'
import { createJobCache } from './jenkins/job-cache.js'
import { migrateLegacyDataDir } from './jenkins/legacy-migration.js'
import { createTriggerRegistry, registryFile, type TriggerRecord } from './jenkins/registry.js'
import { resolveWorkspaceIdOfSession, type WorkspaceRegistryLike } from './jenkins/workspace-resolve.js'
import { registerJenkinsRoutes } from './routes.js'
import { enabledToolNames, registerJenkinsTools, toolSwitchesOf, type ToolSwitches } from './tools/index.js'

export const name = 'dsh-jenkins-panel'

/**
 * host 依赖注入（服务键均已在 dsh 0.1.1-rc.2 实测存在）：
 * - tools：@deepseek-ai/dsh-tools 提供的 ctx.tools（defineTool 注册表）
 * - credentials：@deepseek-ai/dsh-credentials 提供的 ctx.credentials（V4 方案 A：resolve(ref) 取 token）
 * - webServer：@deepseek-ai/dsh-host-webserver 提供的 ctx.webServer（/jenkins/api/* 路由；
 * architecture §2.1 记 'http' 不存在，实测键为 webServer—— 勘误）
 * - sessions：@deepseek-ai/dsh-session 提供的 ctx.sessions（session.cwd 取当前会话工作目录）
 * - workspaceRegistry：@deepseek-ai/dsh-workspace 提供的 ctx.workspaceRegistry（工作区 id/名解析）
 * - agents：dsh core agent 注册表 ctx.agents（失败自动分析回推触发会话用；
 *   服务缺失时分析功能降级为跳过，不影响插件其余能力）
 */
export const inject = ['tools', 'credentials', 'webServer', 'sessions', 'workspaceRegistry', 'agents']

/** profile 数据目录（口径：ctx.baseDir 非标准键；经 DSH_HOME 计算，与 dsh-home-paths 默认一致） */
function profileDataDir(): string {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh')
}

/** 插件配置形状（token 不入 Config；凭据走 ctx.credentials，见 architecture §4） */
export interface ConfigShape {
  defaultConnection: string
  connections: JenkinsConnectionMeta[]
  panel: {
    defaultWidth: number
  }
  registry: {
    maxPerSession: number
    ttlDays: number
    pollIntervalMs: number
  }
  analysis: {
    /** 失败自动分析总开关（默认开；同时控制注册表轮询常驻 watchAlways） */
    enabled: boolean
    /** 初始拉取日志的行数提示（注入会话的分析任务书带给模型） */
    tailLines: number
  }
  /** 可选 AI 工具开关（常驻工具不在此；字段缺席由 Schema 默认兜底） */
  tools: ToolSwitches
}

/** 配置即 Schemastery Schema：非法配置 fail-loud（architecture §2.1/§6 双重校验之一：字符集） */
export const Config: Schema<ConfigShape> = Schema.object({
  defaultConnection: Schema.string().default('default'),
  connections: Schema.array(
    Schema.object({
      // 连接名 = 凭据 ref 名派生的一部分（JENKINS_TOKEN_<NAME>，V4 方案 A），必须符合命名规范。
      // 注：schemastery 3.18.1 的 .pattern() 仅接受 RegExp（无自定义 message 参数），
      // fail-loud 文案由 assertConnectionNamesUnique 与 Schema 校验共同承担（勘误）。
      name: Schema.string()
        .pattern(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/)
        .required(),
      url: Schema.string().required(),
      username: Schema.string(),
      timeout: Schema.number().default(30_000),
    }),
  ).default([]),
  // 面板（client 半读取）；对象字段默认值由 schemastery 自动填充（无需 .default({})）
  panel: Schema.object({
    defaultWidth: Schema.number().default(560), // 面板默认宽度 px（可拖动调宽并持久化）
  }),
  // 触发记录注册表（host 半）
  registry: Schema.object({
    maxPerSession: Schema.number().default(200), // 每会话最多保留的触发记录条数
    ttlDays: Schema.number().default(30), // 记录保留天数（超期清理）
    pollIntervalMs: Schema.number().default(15_000), // 在途记录（排队/构建中）状态轮询间隔
  }),
  // 构建失败自动分析（host 半：回推触发会话，见 jenkins/failure-analysis.ts）
  analysis: Schema.object({
    enabled: Schema.boolean().default(true), // 默认开：失败后自动在触发会话里分析原因
    tailLines: Schema.number().default(100), // 分析任务书建议的首拉日志行数
  }),
  // 可选 AI 工具开关（4 默认开、9 默认关；常驻工具由 REQUIRED_TOOLS 固定，不进 Config）
  tools: Schema.object({
    build_retry: Schema.boolean().default(true),
    build_cancel: Schema.boolean().default(true),
    queue_cancel: Schema.boolean().default(true),
    connection_list: Schema.boolean().default(true),
    build_history_all: Schema.boolean().default(false),
    build_delete: Schema.boolean().default(false),
    build_artifacts: Schema.boolean().default(false),
    workspace_info: Schema.boolean().default(false),
    workspace_cleanup: Schema.boolean().default(false),
    folder_list: Schema.boolean().default(false),
    view_list: Schema.boolean().default(false),
    view_jobs: Schema.boolean().default(false),
    connection_test: Schema.boolean().default(false),
  }),
})

/**
 * 连接名大小写不敏感唯一校验（双重校验之二；architecture §4）。
 * `prod` 与 `Prod` 视为重名（大小写不敏感唯一）——连接名参与凭据 ref 派生
 * （`JENKINS_TOKEN_<NAME>`，V4 方案 A）与 URL/conn.list，必须唯一。
 * @throws 发现重名时抛错，文案含全部重名清单（fail-loud，供用户修正）
 */
export function assertConnectionNamesUnique(connections: readonly JenkinsConnectionMeta[]): void {
  const seen = new Map<string, string[]>()
  for (const conn of connections) {
    const key = conn.name.toLowerCase()
    const list = seen.get(key) ?? []
    list.push(conn.name)
    seen.set(key, list)
  }
  const dupes = [...seen.values()].filter((list) => list.length > 1)
  if (dupes.length > 0) {
    const detail = dupes.map((list) => `[${list.join(' / ')}]`).join('、')
    throw new Error(
      `连接名大小写不敏感重复：${detail}。连接名参与凭据 ref 派生（JENKINS_TOKEN_<NAME>）与 URL/conn.list，必须唯一（fail-loud）`,
    )
  }
}

/** 宿主 ConfigEditor 宽松读取（dsh-base 提供；不进 inject——服务缺失时降级为 JSON 文件持久化） */
function configEditorOf(ctx: Context): ConfigEditorFace | undefined {
  try {
    return (ctx as unknown as { configEditor?: ConfigEditorFace }).configEditor
  } catch {
    return undefined
  }
}

/** 错误信息归一（日志口径） */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export async function apply(ctx: Context, config: ConfigShape): Promise<void> {
  // ⓪ 旧数据目录一次性迁移（包名 dsh-jenkins → dsh-jenkins-panel；必须在任何读盘之前，
  //   把 $DSH_HOME/dsh-jenkins/{settings,registry}.json 整体搬到 $DSH_HOME/dsh-jenkins-panel/）
  await migrateLegacyDataDir(profileDataDir())
  const file = settingsFile(profileDataDir())
  // ① 启动设置收编（0.2.0 存储归一）：settings.json → 插件 Config（profile patch）。
  //    configEditor 可用 → 一次性收编（edit 覆盖连接字段、保留其余手改字段）并归档文件
  //    （写入经 Loader reconcile 会触发本插件重载，文件已归档故幂等）；不可用/失败 →
  //    降级为 0.1.x 文件优先内存合并。之后 Config（form.state.value 同源）是唯一事实源。
  const editor = configEditorOf(ctx)
  const { settings: adopted } = await adoptOrMigrateSaved({
    file,
    config,
    editor,
    ownPackageName: name,
    logger: (m) => console.log(`[dsh-jenkins-panel] ${m}`),
  })
  let currentSettings: SettingsPayload = adopted
  /** 在途 Config 写入：settings.update 为不中断 HTTP 响应不 await，手动重启前必须等其落盘 */
  let pendingConfigWrite: Promise<void> | undefined
  // ① 连接名双重校验：字符集（Config.pattern）+ 大小写不敏感唯一（均 fail-loud）
  assertConnectionNamesUnique(currentSettings.connections)
  // ② 连接注册表构造：只含端点元数据（无 token），提供 resolve/has/reload
  const registry = createConnectionRegistry(currentSettings)
  // ③ 客户端工厂绑定（签名：clientFor(registry, credentials, name?)；无 token 抛 NoCredentialError）
  const getClient = (name?: string) => clientFor(registry, ctx.credentials, name)
  // ③-a 任务解析缓存（进程内；工具与路由共用，TTL 300 秒由 createJobCache 默认值承担）
  const jobCache = createJobCache()
  // ④ 工作区解析接线（V7 决策：工具/路由共用同一解析。P0-a 起不再依赖内存会话，见 jenkins/workspace-resolve.ts）
  const getSessionCwd = async (sessionId: string): Promise<string | undefined> => {
    try {
      const session = ctx.sessions.get(sessionId as never) as { cwd?: string; header?: { cwd?: string } } | undefined
      const cwd = session?.cwd ?? session?.header?.cwd
      return typeof cwd === 'string' ? cwd : undefined
    } catch {
      return undefined
    }
  }
  const workspaceRegistry = (ctx as unknown as {
    workspaceRegistry?: WorkspaceRegistryLike & {
      get: (id: string) => { title: string } | undefined
    }
  }).workspaceRegistry
  /**
   * 会话 → 工作区 id（工具写记录 + 路由过滤共用同一口径）。
   * P0-a：两级解析——① 会话 cwd → resolveByPath（既有）；② workspace.sessionIds 索引兜底
   * （来自持久会话头投影，**不依赖会话在本进程内存里**，即"重启后"场景）。两级都解析不到
   * 返回 undefined，由调用方如实呈现（路由置 workspaceResolved=false，不再静默放宽为"全部"）。
   */
  const resolveWorkspaceId = (sessionId: string): Promise<string | undefined> =>
    resolveWorkspaceIdOfSession(sessionId, { getSessionCwd, workspaceRegistry })
  const workspaceNameOf = (workspaceId: string | undefined, fallback?: string): string | undefined => {
    if (!workspaceId) return undefined
    try {
      return workspaceRegistry?.get(workspaceId)?.title ?? fallback
    } catch {
      return fallback
    }
  }
  const workspaceOf = async (sessionId: string): Promise<{ id: string; name: string } | undefined> => {
    const id = await resolveWorkspaceId(sessionId)
    if (!id) return undefined
    return { id, name: workspaceNameOf(id) ?? '' }
  }
  // ⑤ 失败自动分析的回推通道（dsh core ctx.agents 服务键；服务缺失/异常时降级为跳过：
  //   记录保持 not_analyzed，面板总览的 fail 记录兜底——见 jenkins/failure-analysis.ts 头注）
  const agentsRegistry = (ctx as unknown as { agents?: { get: (id: string) => AnalysisAgentLike | undefined } }).agents
  const getAgent = (sessionId: string): AnalysisAgentLike | undefined => {
    try {
      return agentsRegistry?.get(sessionId)
    } catch {
      return undefined
    }
  }
  // ⑥ 触发记录注册表：数据目录 = $DSH_HOME（口径），file = $DSH_HOME/dsh-jenkins-panel/registry.json
  //   analysis.enabled（默认开）双职责：注册表 watchAlways 常驻轮询（面板关闭也能发现失败）
  //   + 在途→fail 流转瞬间回调分析推送器（handleBuildFailed 指向后置赋值，轮询定时器晚于此生效）
  let handleBuildFailed: ((record: TriggerRecord) => Promise<void>) | undefined
  const triggerRegistry = await createTriggerRegistry({
    file: registryFile(profileDataDir()),
    maxPerSession: config.registry.maxPerSession,
    ttlDays: config.registry.ttlDays,
    pollIntervalMs: config.registry.pollIntervalMs,
    getClient,
    watchAlways: config.analysis.enabled,
    onBuildFailed: (record) => (handleBuildFailed ? handleBuildFailed(record) : undefined),
  })
  /** 高级配置与工具开关的生效值：持久化里缺席的字段回落 Config（旧设置没有这些字段） */
  const advancedOf = (settings: SettingsPayload) => ({
    analysis: settings.analysis ?? config.analysis,
    registry: settings.registry ?? config.registry,
    tools: toolSwitchesOf(settings.tools ?? config.tools),
  })
  /**
   * 高级配置保存后**立即生效**（不等插件重载）：
   * ① 按新 `tailLines` 重建失败分析 handler；② 更新注册表选项并按新 `pollIntervalMs`
   * 重挂定时器（`start()` 内部先 `stop()`，在途记录与落盘数据不受影响）。
   * 唯一代价：调小轮询间隔会让 Jenkins 请求量线性上升。
   */
  const applyRuntimeSettings = (settings: SettingsPayload): void => {
    const advanced = advancedOf(settings)
    handleBuildFailed = advanced.analysis.enabled
      ? createFailureAnalysis(triggerRegistry, { getAgent, tailLines: advanced.analysis.tailLines }).handle
      : undefined
    triggerRegistry.updateOptions({
      maxPerSession: advanced.registry.maxPerSession,
      ttlDays: advanced.registry.ttlDays,
      pollIntervalMs: advanced.registry.pollIntervalMs,
      watchAlways: advanced.analysis.enabled,
      onBuildFailed: (record) => (handleBuildFailed ? handleBuildFailed(record) : undefined),
    })
    triggerRegistry.start()
  }
  // 初始生效值 = 收编后的设置（文件兜底模式下可能覆盖 Config 的高级配置）
  applyRuntimeSettings(currentSettings)
  // ⑦ 轮询（在途记录状态流转）+ 每日 sweep；卸载时释放定时器
  ctx.effect(() => {
    triggerRegistry.start()
    return () => triggerRegistry.dispose()
  }, 'dsh-jenkins-panel: trigger registry lifecycle')
  // ⑧ 工具注册（triggerRegistry 接线：build_trigger/retry 成功时写总览记录 + 工作区解析；
  //   listConnections 接线：jenkins_connection_list 枚举连接清单，与 conn.list 路由同源）
  registerJenkinsTools(
    ctx,
    {
      registry,
      getClient,
      jobCache,
      triggerRegistry,
      workspaceOf,
      listConnections: () => listConnections(registry, ctx.credentials),
    },
    enabledToolNames(advancedOf(currentSettings).tools),
  )
  // ⑨ /jenkins/api/* 路由：面板取数；workspace='current' 解析当前工作区，conn.list 数据源 = listConnections 绑定
  registerJenkinsRoutes(ctx, {
    registry,
    getClient,
    jobCache,
    triggerRegistry,
    listConnections: () => listConnections(registry, ctx.credentials),
    getSessionCwd,
    resolveWorkspaceId,
    workspaceNameOf,
    settings: {
      // editor 缺席时降级写 settings.json，不触发插件重载；如实告知客户端
      get: async () => ({
        ...currentSettings,
        tools: advancedOf(currentSettings).tools,
        requiresManualReload: !editor,
      }),
      update: async (next) => {
        assertConnectionNamesUnique(next.connections)
        currentSettings = next
        registry.reload(next)
        // 立即生效：连接注册表已 reload；高级配置按新值重挂轮询定时器与失败分析 handler。
        // editor 可用时，随后的 Loader reconcile 会以 Config 为准再 apply 一次（幂等）。
        applyRuntimeSettings(next)
        if (editor) {
          // 0.2.0 存储归一：持久化目标 = 插件 Config 条目（profile patch；经 ConfigEditor
          // 校验/持久化，普通字段会触发本插件重载重放 apply，新实例从 Config 读到 next）。
          // 不 await：路由响应先回、重载随后发生（重载会卸载本路由，await 可能中断 HTTP 响应）；
          // 写入失败兜底回写 JSON 文件（下次启动 adoptOrMigrateSaved 重试收编）。
          const write = writeSettingsToConfig(editor, name, next)
            .then(() => archiveSettings(file, (m) => console.log(`[dsh-jenkins-panel] ${m}`)))
            .catch(async (err) => {
              console.log(`[dsh-jenkins-panel] 配置写入 profile patch 失败（${messageOf(err)}），已内存生效；回退 JSON 文件持久化`)
              await saveSettings(file, next, (m) => console.log(`[dsh-jenkins-panel] ${m}`)).catch(() => {})
            })
            .finally(() => {
              if (pendingConfigWrite === write) pendingConfigWrite = undefined
            })
          pendingConfigWrite = write
        } else {
          await saveSettings(file, next)
        }
      },
    },
    restartPlugin: () => {
      // 先等在途 Config 写入落盘，再延迟到当前 HTTP 响应刷出后触发 fiber.restart()，
      // 避免重启读到旧 Config（工具开关回落）或卸载本路由时中断响应
      void (pendingConfigWrite ?? Promise.resolve())
        .catch(() => {})
        .then(() => new Promise((resolve) => setTimeout(resolve, 50)))
        .then(() => ctx.fiber.restart())
        .catch((err) => {
          console.error(`[dsh-jenkins-panel] 手动重启插件失败：${messageOf(err)}`)
        })
    },
  })
}
