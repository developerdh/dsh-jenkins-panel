/**
 * 插件设置持久化（连接 + 高级配置）
 *
 * ⚠️ 0.2.0 存储归一（插件页配置改造）：JSON 文件降级为**一次性迁移源 + configEditor
 * 不可用时的兜底**。宿主 0.2.0 起提供 ConfigEditor 服务（profile patch 的配置编辑通道，
 * 经 Loader 校验/持久化），插件页配置表单（plugins.bundle.config / plugins.row.config）
 * 绑定的就是插件 Config 条目——Config 成为唯一事实源，本文件的历史职责由
 * `adoptOrMigrateSaved` 一次性收编（见该函数头注）。
 *
 * 0.3.0 起载荷从「连接二字段」扩展为 `SettingsPayload`：连接 + `analysis` + `registry`
 * （README 记载的高级配置五项）。两条铁律：
 * - 高级字段**可以缺席**（undefined = 该字段从未持久化过，由 Config 决定），读取方
 *   必须回落到 Config 而不是补 0/补空——旧 settings.json 只有两个字段，不能被误判成
 *   “用户把高级配置清空”；
 * - 文件与 Config 的优先级仅在 editor 缺席时生效（文件覆盖 Config），editor 可用时
 *   一切以 Config 为准。
 *
 * 文件：`<profile 数据目录>/dsh-jenkins-panel/settings.json`，形状 `SettingsPayload`
 * （token 不在此；凭据仍走 dsh credential-ref，V4 方案 A）。
 */
import { dirname, join } from 'node:path'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'

import { OPTIONAL_TOOLS, type ToolSwitches } from '../tools/index.js'
import type { JenkinsConnectionMeta } from './connection.js'

/** 失败自动分析配置（Config.analysis 的持久化子集） */
export interface AnalysisSettings {
  enabled: boolean
  tailLines: number
}

/** 触发记录注册表策略（Config.registry 的持久化子集） */
export interface RegistrySettings {
  maxPerSession: number
  ttlDays: number
  pollIntervalMs: number
}

/** 插件设置载荷：连接 + 可选高级配置 + 可选工具开关（token 不在此） */
export interface SettingsPayload {
  defaultConnection: string
  connections: JenkinsConnectionMeta[]
  /** 缺席 = 未持久化过（由 Config 决定） */
  analysis?: AnalysisSettings
  /** 缺席 = 未持久化过（由 Config 决定） */
  registry?: RegistrySettings
  /** 可选工具开关；字段缺席 = 未持久化过（由 Config 决定，不视为关闭） */
  tools?: Partial<ToolSwitches>
}

/** 高级配置取值边界（与客户端校验、文档口径一致；越界由路由层钳制） */
export const ADVANCED_LIMITS = {
  tailLines: { min: 1, max: 1000 },
  pollIntervalMs: { min: 1000, max: 600_000 },
  maxPerSession: { min: 10, max: 10_000 },
  ttlDays: { min: 1, max: 3650 },
} as const

/** settings.json 文件路径（接线方注入：<profile 数据目录>/dsh-jenkins-panel/settings.json） */
export function settingsFile(dataDir: string): string {
  return join(dataDir, 'dsh-jenkins-panel', 'settings.json')
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/**
 * 数值归一：非有限数字抛错（fail-loud），小数四舍五入，越界钳制到边界。
 * @param field 字段名（错误文案用）
 */
export function clampAdvancedNumber(value: unknown, field: string, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) throw new Error(`高级配置非法：${field} 必须是数字`)
  return Math.min(max, Math.max(min, Math.round(n)))
}

/**
 * 归一请求里的高级配置与工具开关（路由层与单测共用）：
 * - 字段缺席 → 不出现在结果里（不写入、不覆盖）；
 * - 字段在场但形状非法 → 抛错（fail-loud，路由转成用户可读文案）；
 * - 数值越界 → 钳制到 `ADVANCED_LIMITS`；tools 只接受 OPTIONAL_TOOLS 中的布尔字段。
 */
export function normalizeAdvanced(raw: { analysis?: unknown; registry?: unknown; tools?: unknown }): {
  analysis?: AnalysisSettings
  registry?: RegistrySettings
  tools?: Partial<ToolSwitches>
} {
  const out: { analysis?: AnalysisSettings; registry?: RegistrySettings; tools?: Partial<ToolSwitches> } = {}
  if (raw.analysis !== undefined) {
    const a = raw.analysis
    if (typeof a !== 'object' || a === null) throw new Error('高级配置非法：analysis 必须是对象')
    const source = a as Record<string, unknown>
    if (typeof source.enabled !== 'boolean') throw new Error('高级配置非法：analysis.enabled 必须是布尔值')
    out.analysis = {
      enabled: source.enabled,
      tailLines: clampAdvancedNumber(source.tailLines, 'analysis.tailLines', ADVANCED_LIMITS.tailLines.min, ADVANCED_LIMITS.tailLines.max),
    }
  }
  if (raw.registry !== undefined) {
    const r = raw.registry
    if (typeof r !== 'object' || r === null) throw new Error('高级配置非法：registry 必须是对象')
    const source = r as Record<string, unknown>
    out.registry = {
      maxPerSession: clampAdvancedNumber(
        source.maxPerSession,
        'registry.maxPerSession',
        ADVANCED_LIMITS.maxPerSession.min,
        ADVANCED_LIMITS.maxPerSession.max,
      ),
      ttlDays: clampAdvancedNumber(source.ttlDays, 'registry.ttlDays', ADVANCED_LIMITS.ttlDays.min, ADVANCED_LIMITS.ttlDays.max),
      pollIntervalMs: clampAdvancedNumber(
        source.pollIntervalMs,
        'registry.pollIntervalMs',
        ADVANCED_LIMITS.pollIntervalMs.min,
        ADVANCED_LIMITS.pollIntervalMs.max,
      ),
    }
  }
  if (raw.tools !== undefined) {
    const t = raw.tools
    if (typeof t !== 'object' || t === null) throw new Error('高级配置非法：tools 必须是对象')
    const source = t as Record<string, unknown>
    const tools: Partial<ToolSwitches> = {}
    for (const name of OPTIONAL_TOOLS) {
      const value = source[name]
      if (value === undefined) continue
      if (typeof value !== 'boolean') throw new Error(`高级配置非法：tools.${name} 必须是布尔值`)
      tools[name] = value
    }
    if (Object.keys(tools).length > 0) out.tools = tools
  }
  return out
}

/** 从任意 JSON 值里容错读取高级配置与工具开关（文件损坏/字段非法 → undefined，绝不抛错） */
function readAdvanced(parsed: Partial<SettingsPayload>): Pick<SettingsPayload, 'analysis' | 'registry' | 'tools'> {
  const out: Pick<SettingsPayload, 'analysis' | 'registry' | 'tools'> = {}
  try {
    if (parsed.analysis !== undefined) out.analysis = normalizeAdvanced({ analysis: parsed.analysis }).analysis
  } catch {
    /* 非法 → 视为未持久化，回落 Config */
  }
  try {
    if (parsed.registry !== undefined) out.registry = normalizeAdvanced({ registry: parsed.registry }).registry
  } catch {
    /* 同上 */
  }
  try {
    if (parsed.tools !== undefined) out.tools = normalizeAdvanced({ tools: parsed.tools }).tools
  } catch {
    /* 同上 */
  }
  return out
}

/** 读取 settings.json；不存在/损坏返回 null（调用方回退 Config + 备份损坏文件） */
export async function loadSettings(file: string, logger?: (m: string) => void): Promise<SettingsPayload | null> {
  let raw: string
  try {
    raw = await readFile(file, 'utf8')
  } catch (err) {
    // ENOENT = 尚无持久化设置 → 回退 Config
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    logger?.(`设置文件读取失败：${file} ${String(err)}`)
    return null
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SettingsPayload>
    return {
      defaultConnection: typeof parsed.defaultConnection === 'string' ? parsed.defaultConnection : '',
      connections: Array.isArray(parsed.connections) ? parsed.connections : [],
      ...readAdvanced(parsed),
    }
  } catch {
    const corrupt = `${file}.corrupt-${Date.now()}`
    try {
      await rename(file, corrupt)
      logger?.(`设置文件损坏，已备份至 ${corrupt} 并重置`)
    } catch {
      logger?.(`设置文件损坏且备份失败：${file}`)
    }
    return null
  }
}

/** 原子写 settings.json（.tmp + rename；不依赖存储 hub 接线；缺席字段不落盘） */
export async function saveSettings(file: string, settings: SettingsPayload, logger?: (m: string) => void): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(settings, null, 2), 'utf8')
  await rename(tmp, file)
  logger?.(`设置已保存：${file}（${settings.connections.length} 个连接）`)
}

/** 归档已迁移的 settings.json（固定改名 `.migrated`；Node rename 在 Windows 上覆盖同名） */
export async function archiveSettings(file: string, logger?: (m: string) => void): Promise<void> {
  const archived = `${file}.migrated`
  await rename(file, archived)
  logger?.(`旧设置文件已归档：${archived}`)
}

/**
 * 宿主 ConfigEditor 最小结构面（@deepseek-ai/dsh-config-editor 的必要子集；类型面不装）。
 * `edit` = 校验→持久化到 profile patch→Loader reconcile（普通字段会触发插件重载）。
 */
export interface ConfigEditorFace {
  entries(): Array<{ options: { name: string } }>
  edit(entry: unknown, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<void>
}

/** 迁移结果：生效设置 + 是否已完成「文件 → Config」收编 */
export interface AdoptResult {
  settings: SettingsPayload
  /** true = settings.json 已写入 Config 并归档；false = 降级为文件优先内存合并（下次保存重试） */
  migrated: boolean
}

/**
 * 把整段设置写入本插件 Config 条目（覆盖 defaultConnection/connections，
 * 高级字段仅在载荷里存在时逐层合并，保留 `panel` 等未编辑字段）；无条目时抛错。
 */
export async function writeSettingsToConfig(
  editor: ConfigEditorFace,
  packageName: string,
  next: SettingsPayload,
): Promise<void> {
  const entry = editor.entries().find((e) => e.options.name === packageName)
  if (!entry) throw new Error('未在 profile patch 中定位到本插件条目')
  await editor.edit(entry, (current) => {
    const merged: Record<string, unknown> = {
      ...current,
      defaultConnection: next.defaultConnection,
      connections: next.connections,
    }
    if (next.analysis) merged.analysis = { ...asObject(current.analysis), ...next.analysis }
    if (next.registry) merged.registry = { ...asObject(current.registry), ...next.registry }
    if (next.tools) merged.tools = { ...asObject(current.tools), ...next.tools }
    return merged
  })
}

/** 文件值优先、Config 兜底（仅在 editor 缺席时使用）：高级字段与工具开关缺席时回落 Config */
function mergeFileOverConfig(saved: SettingsPayload, fallback: SettingsPayload): SettingsPayload {
  return {
    defaultConnection: saved.defaultConnection,
    connections: saved.connections,
    analysis: saved.analysis ?? fallback.analysis,
    registry: saved.registry ?? fallback.registry,
    tools: saved.tools ?? fallback.tools,
  }
}

/**
 * 启动期设置收编（0.2.0 存储归一，幂等）：
 * - 无文件（或损坏）→ 生效值 = Config，直接返回；
 * - 有文件 + configEditor 可用 → 把文件里**实际存在的字段**写入本插件 Config 条目
 *   （edit 保留 current 其余字段），成功后归档文件；写入会触发 Loader reconcile
 *   （插件重载），文件已归档故再次 apply 不再进入本分支；
 * - 有文件 + configEditor 不可用/写入失败 → 降级：文件优先内存合并（0.1.x 行为），
 *   高级字段缺席时回落 Config，下次保存时重试收编。
 */
export async function adoptOrMigrateSaved(options: {
  file: string
  /** 组合层（Config）取值：连接与高级配置的兜底源 */
  config: SettingsPayload
  /** 宿主 ConfigEditor（宽松读取；undefined = 服务不存在，直接降级） */
  editor: ConfigEditorFace | undefined
  /** 本插件包名（用于在 entries() 里定位自己的 profile patch 条目） */
  ownPackageName: string
  logger?: (m: string) => void
}): Promise<AdoptResult> {
  const { file, config, editor, ownPackageName, logger } = options
  const saved = await loadSettings(file, logger)
  if (!saved) {
    return { settings: { ...config }, migrated: false }
  }
  if (!editor) {
    logger?.('configEditor 服务不可用：settings.json 保持文件优先合并（保存时将重试收编）')
    return { settings: mergeFileOverConfig(saved, config), migrated: false }
  }
  try {
    await writeSettingsToConfig(editor, ownPackageName, saved)
  } catch (err) {
    logger?.(`settings.json 收编失败（${err instanceof Error ? err.message : String(err)}）：保持文件优先合并，保存时将重试`)
    return { settings: mergeFileOverConfig(saved, config), migrated: false }
  }
  await archiveSettings(file, logger)
  logger?.(`settings.json 已收编进插件配置（profile patch）：${saved.connections.length} 个连接`)
  return { settings: mergeFileOverConfig(saved, config), migrated: true }
}
