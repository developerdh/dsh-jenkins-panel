/**
 * 「Jenkins 配置」设置卡片（三个折叠块）
 *
 * 结构：
 * - **连接管理**（默认展开）：连接卡片列表 + 新增/编辑表单；`＋ 新增连接` 在块头右端；
 *   进入新增/编辑后本块内只留表单（其它卡片、新增按钮、高级配置与 AI 工具块全部隐藏）。
 * - **高级配置**（默认收起）：README 记载的 5 个键（analysis.enabled / analysis.tailLines /
 *   registry.pollIntervalMs / registry.maxPerSession / registry.ttlDays）。
 * - **AI 工具**（默认收起）：13 个可选工具开关，名称栏只显示中文名，说明气泡承载完整工具名与关闭影响。
 * 高级配置与 AI 工具共用草稿、未保存标记与同一次保存写入；插件重载后工具开关生效。
 *
 * 数据通路（两个入口 + 面板内入口共用同一组件）：
 * - `configForm` 存在（插件管理页原生通路）→ 读宿主 Config 快照，保存 = 整段根 `set`
 *   （一次 mutate = 一次写入，保留 panel 等未编辑字段）；
 * - 否则（设置页 / 面板内 / 降级通路）→ 走 `settings.get` / `settings.update` 自建路由，
 *   载荷同样含高级配置与工具开关。
 * 两条通路都落到插件 Config（profile patch），Config 是唯一事实源。
 *
 * 纯函数（validateConnectionName / validateSettingsForm / advancedOfSection / validateAdvanced /
 * isAdvancedDirty / advancedSummary / toolsOfSection / toolsSummary / isToolsDirty /
 * saveReceiptOf / connectionBlockState / sectionSetOp / settingsPayloadOf /
 * summaryTextOf …）导出供单测；组件本身只做编排。
 */
import { useEffect, useRef, useState } from 'react'
import type { SlotMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConfigPageFormLike } from './types/dsh-0.2.0.js'

import {
  credentialRefOf,
  fetchSettings,
  isCredConfigured,
  restartPlugin,
  testConnection,
  unwrapRemote,
  updateSettings,
  type CredentialInfo,
  type JenkinsSettings,
  type RemoteFace,
  type RemoteResultLike,
  type ToolSwitches,
} from './api.js'
import { InfoTip } from './info-tip.js'

const SETTINGS_SECTION_SLOT = 'settings.section' as keyof SlotMap & string
/** 连接名规范（与 host Config.pattern 一致）：字母/数字/下划线/中划线，首字符字母或数字，1–32 */
export const CONNECTION_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/

/* ── 连接名校验与凭据处置（纯函数，沿用既有语义） ── */

/** 连接名校验（与 host 双重校验同源规则）：返回错误文案或 null */
export function validateConnectionName(
  name: string,
  existing: readonly string[],
  editing: string | null,
): string | null {
  const trimmed = name.trim()
  if (!trimmed) return '请填写连接名称'
  if (!CONNECTION_NAME_RE.test(trimmed)) {
    return '名称仅允许字母/数字/下划线/中划线，首字符为字母或数字，长度 1-32'
  }
  if (existing.some((n) => n.toLowerCase() === trimmed.toLowerCase() && n !== editing)) {
    return `连接名已存在（大小写不敏感）：${trimmed}`
  }
  return null
}

/** 连接名输入白名单过滤（仅 [A-Za-z0-9_-]，截断 32） */
export function sanitizeConnectionName(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '').replace(/^[^A-Za-z0-9]+/, '').slice(0, 32)
}

/** 凭据 ref 实时预览（空名 → '—' 占位） */
export function connectionKeyPreview(name: string): string {
  return credentialRefOf(sanitizeConnectionName(name.trim()) || '—')
}

/**
 * 删除连接时对凭据的处置判定（纯函数）：`unset` 仅对**可写层**有意义。
 * - `configured:false` → 无凭据可清，不调用 unset；
 * - `writable:false`（启动环境变量提供）→ **不能** unset（provider 会拒绝），跳过并如实说明；
 * - 其余（插件存储 / `.env` 兜底）→ 尝试 unset 后复核。
 */
export function credentialCleanupPlan(before: CredentialInfo | undefined): 'none' | 'unset' {
  return before?.configured === true && before.writable !== false ? 'unset' : 'none'
}

/** 凭据来源层的中文名（provider 词表：`env` / `file` / `project-env` / `user-env`） */
export function credentialSourceLabel(source: string | undefined): string {
  switch (source) {
    case 'env':
      return '启动环境变量'
    case 'project-env':
      return '项目 .env'
    case 'user-env':
      return '$DSH_HOME/.env'
    default:
      return '凭据存储'
  }
}

/** 不执行 unset 时的理由文案（纯函数）；`''` = 可写层，交由 {@link credentialRemovalNote} 复核后措辞 */
export function credentialPreNote(ref: string, before: CredentialInfo | undefined): string {
  if (before === undefined) return `凭据 ${ref} 状态未知，未清理`
  if (before.configured !== true) return `凭据 ${ref} 本未设置`
  if (before.writable !== false) return ''
  return `凭据 ${ref} 由${credentialSourceLabel(before.source)}提供，插件无法删除，请自行清理`
}

/** unset **之后**的复核文案（纯函数）：provider 对不存在 ref 的 unset 是静默 no-op */
export function credentialRemovalNote(ref: string, after: CredentialInfo | undefined): string {
  if (after === undefined) return `凭据 ${ref} 已提交清理，但状态未能复核`
  if (after.configured !== true) return ''
  return `凭据 ${ref} 仍由${credentialSourceLabel(after.source)}提供，插件无法删除，请自行清理`
}

/** 单 ref 状态查询（拿不到答案 → `undefined`，视为未知，不动凭据） */
async function describeCredential(
  api: RemoteFace['credentials'],
  ref: string,
): Promise<CredentialInfo | undefined> {
  try {
    const res = await api.describe([ref])
    return res?.ok ? res.value?.[ref] : undefined
  } catch {
    return undefined
  }
}

export interface ConnectionFormInput {
  name: string
  url: string
  username: string
  /** 超时 ms（原始输入；非有限值回落 30000） */
  timeout: number
  token: string
  clearToken: boolean
  editing: string | null
  existingNames: string[]
}

/** 表单整体校验：返回错误文案或规范化值（纯函数） */
export function validateSettingsForm(
  input: ConnectionFormInput,
): { error: string | null; value?: { name: string; url: string; username?: string; timeout: number } } {
  const nameErr = validateConnectionName(input.name, input.existingNames, input.editing)
  if (nameErr) return { error: nameErr }
  const url = input.url.trim()
  if (!url) return { error: '请填写 URL' }
  if (!/^https?:\/\/.+/.test(url)) return { error: 'URL 需以 http(s):// 开头' }
  const timeout = Math.max(1000, Number.isFinite(input.timeout) && input.timeout > 0 ? Math.round(input.timeout) : 30_000)
  const username = input.username.trim()
  if (!input.editing && !input.token) return { error: '新增连接必须填写 Token（存 dsh 凭据服务）' }
  return {
    error: null,
    value: { name: input.name.trim(), url, username: username || undefined, timeout },
  }
}

/* ── 连接设置 / Config section 的容错提取 ── */

/** 连接设置形状（Config section 的连接子集；与 SettingsPayload/JenkinsSettings 同形） */
interface SectionSettings {
  defaultConnection: string
  connections: ConnRow[]
}

interface ConnRow {
  name: string
  url: string
  username?: string
  timeout: number
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/** 从 Config section / settings 载荷提取连接设置（容错：字段缺失/形状不符逐项回默认；token 不在其中） */
export function settingsOfSection(section: Record<string, unknown> | undefined): SectionSettings {
  const value = section ?? {}
  const rawConns = Array.isArray(value.connections) ? value.connections : []
  const connections: ConnRow[] = []
  for (const raw of rawConns) {
    if (typeof raw !== 'object' || raw === null) continue
    const c = raw as Record<string, unknown>
    if (typeof c.name !== 'string' || c.name === '' || typeof c.url !== 'string' || c.url === '') continue
    connections.push({
      name: c.name,
      url: c.url,
      username: typeof c.username === 'string' ? c.username : undefined,
      timeout: typeof c.timeout === 'number' && Number.isFinite(c.timeout) ? c.timeout : 30_000,
    })
  }
  return {
    defaultConnection: typeof value.defaultConnection === 'string' ? value.defaultConnection : '',
    connections,
  }
}

/** 读 Config section 的 analysis.enabled（缺省 true，与 host Schema 默认一致） */
export function analysisEnabledOf(section: Record<string, unknown> | undefined): boolean {
  const analysis = section?.analysis
  if (typeof analysis !== 'object' || analysis === null) return true
  const enabled = (analysis as Record<string, unknown>).enabled
  return typeof enabled === 'boolean' ? enabled : true
}

/* ── 高级配置（analysis + registry 五项） ── */

/** 高级配置的生效值（数字已归一为数值） */
export interface AdvancedValues {
  enabled: boolean
  tailLines: number
  pollIntervalMs: number
  maxPerSession: number
  ttlDays: number
}

/** 高级配置的草稿（输入框是字符串，保存时才解析校验） */
export interface AdvancedDraft {
  enabled: boolean
  tailLines: string
  pollIntervalMs: string
  maxPerSession: string
  ttlDays: string
}

/** 默认值 = host Config 的 Schema 默认（README 配置速览同口径） */
export const DEFAULT_ADVANCED: AdvancedValues = {
  enabled: true,
  tailLines: 100,
  pollIntervalMs: 15_000,
  maxPerSession: 200,
  ttlDays: 30,
}

/** 数值项规则（标签/边界/单位；客户端校验与提示共用，越界由 host 路由二次钳制） */
export const ADVANCED_RULES = {
  tailLines: { label: '分析首拉行数', min: 1, max: 1000, unit: '行' },
  pollIntervalMs: { label: '状态轮询间隔', min: 1000, max: 600_000, unit: 'ms' },
  maxPerSession: { label: '每会话保留记录', min: 10, max: 10_000, unit: '条' },
  ttlDays: { label: '记录保留天数', min: 1, max: 3650, unit: '天' },
} as const

/** 数值项键（顺序即界面顺序） */
export const ADVANCED_NUMBER_KEYS = ['tailLines', 'pollIntervalMs', 'maxPerSession', 'ttlDays'] as const

function readFinite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * 从 Config section / settings 载荷提取高级配置：逐项容错，缺失回落 Schema 默认值。
 * 旧 `settings.json` 只有连接二字段 → `analysis` / `registry` 缺席 → 全部走默认，
 * 不会被误判成 0。
 */
export function advancedOfSection(section: Record<string, unknown> | undefined): AdvancedValues {
  const analysis = asRecord(section?.analysis)
  const registry = asRecord(section?.registry)
  return {
    enabled: typeof analysis.enabled === 'boolean' ? analysis.enabled : DEFAULT_ADVANCED.enabled,
    tailLines: readFinite(analysis.tailLines, DEFAULT_ADVANCED.tailLines),
    pollIntervalMs: readFinite(registry.pollIntervalMs, DEFAULT_ADVANCED.pollIntervalMs),
    maxPerSession: readFinite(registry.maxPerSession, DEFAULT_ADVANCED.maxPerSession),
    ttlDays: readFinite(registry.ttlDays, DEFAULT_ADVANCED.ttlDays),
  }
}

/** 生效值 → 草稿字符串 */
export function toAdvancedDraft(values: AdvancedValues): AdvancedDraft {
  return {
    enabled: values.enabled,
    tailLines: String(values.tailLines),
    pollIntervalMs: String(values.pollIntervalMs),
    maxPerSession: String(values.maxPerSession),
    ttlDays: String(values.ttlDays),
  }
}

/** 草稿校验（纯函数）：整数 + 范围；返回首个错误文案或解析后的数值 */
export function validateAdvanced(draft: AdvancedDraft): { error: string | null; value?: AdvancedValues } {
  const numbers: Record<string, number> = {}
  for (const key of ADVANCED_NUMBER_KEYS) {
    const rule = ADVANCED_RULES[key]
    const raw = draft[key].trim()
    if (!raw) return { error: `${rule.label}不能为空` }
    if (!/^\d+$/.test(raw)) return { error: `${rule.label}需为整数（${rule.min}–${rule.max}）` }
    const n = Number(raw)
    if (n < rule.min || n > rule.max) return { error: `${rule.label}需在 ${rule.min}–${rule.max} 之间` }
    numbers[key] = n
  }
  return {
    error: null,
    value: {
      enabled: draft.enabled,
      tailLines: numbers.tailLines,
      pollIntervalMs: numbers.pollIntervalMs,
      maxPerSession: numbers.maxPerSession,
      ttlDays: numbers.ttlDays,
    },
  }
}

/** 脏检测（纯函数）：逐字段比较字符串与已保存数值，不做整片字符串比较 */
export function isAdvancedDirty(draft: AdvancedDraft, saved: AdvancedValues): boolean {
  return (
    draft.enabled !== saved.enabled ||
    draft.tailLines.trim() !== String(saved.tailLines) ||
    draft.pollIntervalMs.trim() !== String(saved.pollIntervalMs) ||
    draft.maxPerSession.trim() !== String(saved.maxPerSession) ||
    draft.ttlDays.trim() !== String(saved.ttlDays)
  )
}

/** 块头摘要（收起时也能看到关键状态）：`轮询 15s · 分析开 · tail 100` */
export function advancedSummary(values: AdvancedValues): string {
  const poll = values.pollIntervalMs % 1000 === 0 ? `${values.pollIntervalMs / 1000}s` : `${values.pollIntervalMs}ms`
  return `轮询 ${poll} · 分析${values.enabled ? '开' : '关'} · tail ${values.tailLines}`
}

/* ── AI 工具开关（13 个可选工具；默认值镜像 host Config.tools Schema） ── */

export interface ToolOption {
  /** 对应 Config.tools 的字段名（= 工具短名） */
  key: string
  /** 名称栏中文名（不展示工具原名） */
  label: string
  /** 气泡文案：首行完整 jenkins_* 名，次行关闭影响；破坏性补不可逆后果 */
  tip: string
}

/** 默认值镜像 host Config.tools：4 个 true、9 个 false；由单测对拍 Schema 防止漂移 */
export const DEFAULT_TOOLS: ToolSwitches = {
  build_retry: true,
  build_cancel: true,
  queue_cancel: true,
  connection_list: true,
  build_history_all: false,
  build_delete: false,
  build_artifacts: false,
  workspace_info: false,
  workspace_cleanup: false,
  folder_list: false,
  view_list: false,
  view_jobs: false,
  connection_test: false,
}

/** 13 个可选工具的界面元数据（顺序即界面顺序；常驻工具不出现） */
export const OPTIONAL_TOOL_OPTIONS: readonly ToolOption[] = [
  { key: 'build_retry', label: '重试构建', tip: 'jenkins_build_retry\n关闭后 AI 无法按上次参数重跑构建' },
  { key: 'build_cancel', label: '取消构建', tip: 'jenkins_build_cancel\n关闭后 AI 无法停止运行中的构建或取消排队' },
  { key: 'queue_cancel', label: '取消排队', tip: 'jenkins_queue_cancel\n关闭后 AI 无法按队列编号取消排队项' },
  { key: 'connection_list', label: '连接列表', tip: 'jenkins_connection_list\n关闭后 AI 无法列出已配置的 Jenkins 连接' },
  { key: 'build_history_all', label: '全局构建历史', tip: 'jenkins_build_history_all\n关闭后 AI 无法跨任务查询构建历史' },
  { key: 'build_delete', label: '删除构建记录', tip: 'jenkins_build_delete\n关闭后 AI 无法删除构建记录；开启后删除操作不可恢复' },
  { key: 'build_artifacts', label: '构建产物', tip: 'jenkins_build_artifacts\n关闭后 AI 无法列出构建产物' },
  { key: 'workspace_info', label: '工作空间信息', tip: 'jenkins_workspace_info\n关闭后 AI 无法查看工作空间路径与状态' },
  { key: 'workspace_cleanup', label: '清空工作空间', tip: 'jenkins_workspace_cleanup\n关闭后 AI 无法清空工作空间；开启后清空操作不可恢复' },
  { key: 'folder_list', label: '文件夹列表', tip: 'jenkins_folder_list\n关闭后 AI 无法浏览 Jenkins 文件夹结构' },
  { key: 'view_list', label: '视图列表', tip: 'jenkins_view_list\n关闭后 AI 无法列出 Jenkins 视图；同时影响「视图任务列表」' },
  { key: 'view_jobs', label: '视图任务列表', tip: 'jenkins_view_jobs\n关闭后 AI 无法列出视图内任务；需同时开启「视图列表」（view_list）' },
  { key: 'connection_test', label: '连接测试', tip: 'jenkins_connection_test\n关闭后 AI 无法测试 Jenkins 连接可用性' },
]

/** 从 Config section / settings 载荷提取工具开关：逐项容错，缺失回落 Schema 默认值 */
export function toolsOfSection(section: Record<string, unknown> | undefined): ToolSwitches {
  const raw = asRecord(section?.tools)
  const out: ToolSwitches = {}
  for (const { key } of OPTIONAL_TOOL_OPTIONS) {
    const value = raw[key]
    out[key] = typeof value === 'boolean' ? value : DEFAULT_TOOLS[key]
  }
  return out
}

/** 块头摘要（收起时可见）：`13 个可选 · 4 开` */
export function toolsSummary(tools: ToolSwitches): string {
  const on = OPTIONAL_TOOL_OPTIONS.filter(({ key }) => tools[key] === true).length
  return `${OPTIONAL_TOOL_OPTIONS.length} 个可选 · ${on} 开`
}

/** 工具开关脏检测 */
export function isToolsDirty(draft: ToolSwitches, saved: ToolSwitches): boolean {
  return OPTIONAL_TOOL_OPTIONS.some(({ key }) => draft[key] !== saved[key])
}

/** 两个折叠块各自的「未保存」徽标：共用保存动作，但脏标记互不影响 */
export function draftBadgesOf(
  advancedDraft: AdvancedDraft,
  advancedSaved: AdvancedValues,
  toolsDraft: ToolSwitches,
  toolsSaved: ToolSwitches,
): { advanced: boolean; tools: boolean } {
  return {
    advanced: isAdvancedDirty(advancedDraft, advancedSaved),
    tools: isToolsDirty(toolsDraft, toolsSaved),
  }
}

/** 保存回执：configEditor 缺席时如实说明需手动重载（该路径写 settings.json 不触发 reconcile） */
export function saveReceiptOf(requiresManualReload?: boolean): string {
  return requiresManualReload ? '已保存，需手动重载插件后生效' : '已保存，插件重载后生效'
}

/**
 * 连接管理块的状态归约（纯函数）：表单打开时块内只留表单，
 * 其它连接卡片 / 新增按钮 / 高级配置与 AI 工具块全部隐藏（用户在 A/B 中选 A）。
 */
export interface ConnectionBlockState {
  /** 块头摘要：空闲 = 连接数 + 默认连接；表单态 = 当前操作 */
  meta: string
  showList: boolean
  showAdd: boolean
  showAdvanced: boolean
  showTools: boolean
  /** AI 工具块收起态摘要（随草稿开关实时变化） */
  toolsMeta: string
}

export function connectionBlockState(input: {
  connections: readonly { name: string }[]
  defaultConnection: string
  formOpen: boolean
  editing: string | null
  tools: ToolSwitches
}): ConnectionBlockState {
  if (input.formOpen) {
    return {
      meta: input.editing ? `编辑 ${input.editing}` : '新增中',
      showList: false,
      showAdd: false,
      showAdvanced: false,
      showTools: false,
      toolsMeta: toolsSummary(input.tools),
    }
  }
  return {
    meta: `${input.connections.length} 个连接 · 默认 ${input.defaultConnection || '未设'}`,
    showList: true,
    showAdd: true,
    showAdvanced: true,
    showTools: true,
    toolsMeta: toolsSummary(input.tools),
  }
}

/* ── 持久化载荷（两条通路共用同一份取值） ── */

/**
 * 构建「整段根 set」op（插件管理页原生通路）：以宿主给出的当前 section 值为底，
 * 覆盖连接、高级配置与工具开关，保留 `panel` 等未编辑字段；空 path = section 根，单 op 原子提交。
 */
export function sectionSetOp(
  section: Record<string, unknown> | undefined,
  next: SectionSettings & { advanced: AdvancedValues; tools?: ToolSwitches },
): { op: 'set'; path: string[]; value: Record<string, unknown> } {
  const base = section ?? {}
  const value: Record<string, unknown> = {
    ...base,
    defaultConnection: next.defaultConnection,
    connections: next.connections,
    analysis: { ...asRecord(base.analysis), enabled: next.advanced.enabled, tailLines: next.advanced.tailLines },
    registry: {
      ...asRecord(base.registry),
      maxPerSession: next.advanced.maxPerSession,
      ttlDays: next.advanced.ttlDays,
      pollIntervalMs: next.advanced.pollIntervalMs,
    },
  }
  if (next.tools) value.tools = { ...asRecord(base.tools), ...next.tools }
  return { op: 'set', path: [], value }
}

/** 构建 `settings.update` 载荷（设置页 / 面板内 / 降级通路） */
export function settingsPayloadOf(
  next: SectionSettings & { advanced: AdvancedValues; tools?: ToolSwitches },
): JenkinsSettings {
  const payload: JenkinsSettings = {
    defaultConnection: next.defaultConnection,
    connections: next.connections,
    analysis: { enabled: next.advanced.enabled, tailLines: next.advanced.tailLines },
    registry: {
      maxPerSession: next.advanced.maxPerSession,
      ttlDays: next.advanced.ttlDays,
      pollIntervalMs: next.advanced.pollIntervalMs,
    },
  }
  if (next.tools) payload.tools = { ...next.tools }
  return payload
}

/** 插件页摘要一行（view: 'summary' 用）；section 未知（form 缺席）时给中性能力描述 */
export function summaryTextOf(section: Record<string, unknown> | undefined): string {
  if (section === undefined) return '管理 Jenkins 连接、默认连接与高级配置'
  const s = settingsOfSection(section)
  const connPart = s.connections.length === 0 ? '尚未配置连接' : `${s.connections.length} 个连接（默认 ${s.defaultConnection || '未设'}）`
  return `Jenkins 连接 · ${connPart} · 失败自动分析${analysisEnabledOf(section) ? '开' : '关'}`
}

export interface SettingsCardProps {
  /** framework 注入（settings.section 分区标准 props；宽松声明） */
  sessionId?: string
  /** 凭据远端面（无 = 只读提示） */
  api?: RemoteFace['credentials'] | null
  /**
   * 插件页通路（plugins.bundle.config / plugins.row.config 的宿主表单）：
   * 提供时数据源 = 宿主 Config 快照、保存 = 整段根 set（mutate，含修订围栏）；
   * 缺省 = 走 settings.get/update 自建路由。
   */
  configForm?: ConfigPageFormLike
  /** 保存成功回调（面板内入口用它回刷连接数与视图数据；设置页/插件页不传） */
  onChanged?: () => void
}

/** 折叠块默认展开状态（连接管理展开、高级配置与 AI 工具收起） */
export const DEFAULT_FOLD_STATE: { connections: boolean; advanced: boolean; tools: boolean } = {
  connections: true,
  advanced: false,
  tools: false,
}

export function SettingsCard({ api, configForm, onChanged }: SettingsCardProps) {
  const [conns, setConns] = useState<ConnRow[]>([])
  const [defaultConn, setDefaultConn] = useState('')
  /** 高级配置与工具开关：已保存值 + 草稿（草稿只在点「保存」时提交） */
  const [advancedSaved, setAdvancedSaved] = useState<AdvancedValues>(DEFAULT_ADVANCED)
  const [advancedDraft, setAdvancedDraft] = useState<AdvancedDraft>(() => toAdvancedDraft(DEFAULT_ADVANCED))
  const [toolsSaved, setToolsSaved] = useState<ToolSwitches>(DEFAULT_TOOLS)
  const [toolsDraft, setToolsDraft] = useState<ToolSwitches>(DEFAULT_TOOLS)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [draftMessage, setDraftMessage] = useState<string | null>(null)
  const [requiresManualReload, setRequiresManualReload] = useState(false)
  /** 折叠状态：连接管理默认展开、高级配置与 AI 工具默认收起 */
  const [connOpen, setConnOpen] = useState(DEFAULT_FOLD_STATE.connections)
  const [advancedOpen, setAdvancedOpen] = useState(DEFAULT_FOLD_STATE.advanced)
  const [toolsOpen, setToolsOpen] = useState(DEFAULT_FOLD_STATE.tools)
  const [tokenStatus, setTokenStatus] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [opMessage, setOpMessage] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', url: '', username: '', timeout: '30000', token: '', clearToken: false })
  const [formError, setFormError] = useState<string | null>(null)
  const [formTest, setFormTest] = useState<string | null>(null)
  // 插件页通路：宿主给出的 Config section 原值（根 set 时保留 panel 等未编辑字段）
  const sectionRef = useRef<Record<string, unknown> | undefined>(undefined)
  // 宿主文档是否接受写入（memory 模式 false → 保存禁用）
  const writable = configForm ? configForm.state.writable !== false : true

  const applyDraft = (values: AdvancedValues, tools: ToolSwitches) => {
    setAdvancedSaved(values)
    setAdvancedDraft(toAdvancedDraft(values))
    setToolsSaved(tools)
    setToolsDraft(tools)
    setDraftError(null)
  }

  const load = async () => {
    try {
      const value = await fetchSettings()
      const list = value.connections ?? []
      setConns(list)
      setDefaultConn(value.defaultConnection ?? '')
      const section = value as unknown as Record<string, unknown>
      applyDraft(advancedOfSection(section), toolsOfSection(section))
      setRequiresManualReload(value.requiresManualReload === true)
      // Token 状态：仅当运行时提供 credentials API 时查询（无则视为未设置）
      if (api) {
        const refs = list.map((c) => credentialRefOf(c.name))
        const status: Record<string, boolean> = {}
        try {
          const res: RemoteResultLike<Record<string, CredentialInfo>> | undefined =
            refs.length > 0 ? await api.describe(refs) : undefined
          const credValue = res?.ok ? res.value : undefined
          for (const c of list) status[credentialRefOf(c.name)] = isCredConfigured(credValue, credentialRefOf(c.name))
        } catch {
          for (const c of list) status[credentialRefOf(c.name)] = false
        }
        setTokenStatus(status)
      } else {
        setTokenStatus({})
      }
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    // 插件页通路：数据源 = 宿主 Config 快照（settings.get 路由不参与；原生写入必触发重载）
    if (configForm) {
      const snap = configForm.state
      sectionRef.current = snap.value
      setRequiresManualReload(false)
      if (snap.status === 'ready' && snap.value) {
        const s = settingsOfSection(snap.value)
        setConns(s.connections)
        setDefaultConn(s.defaultConnection)
        applyDraft(advancedOfSection(snap.value), toolsOfSection(snap.value))
      }
      return
    }
    void load()
  }, [api, configForm])

  /**
   * 统一持久化通路：插件页 = 宿主 mutate（整段根 set）；其余 = settings.update 路由。
   * 两处都带**完整**高级配置与工具开关，避免整段写入把未编辑的字段覆盖掉。
   */
  const persistSettings = async (next: SectionSettings & { advanced: AdvancedValues; tools: ToolSwitches }): Promise<void> => {
    if (!writable) throw new Error('当前环境不可写配置（宿主未开放该命名空间）')
    if (configForm) {
      const ok = await configForm.mutate([sectionSetOp(sectionRef.current, next)])
      if (!ok) throw new Error('宿主拒绝了配置写入（可能已被他人修改，请重试）')
    } else {
      await updateSettings(settingsPayloadOf(next))
    }
    onChanged?.()
  }

  const draftBadges = draftBadgesOf(advancedDraft, advancedSaved, toolsDraft, toolsSaved)
  const draftDirty = draftBadges.advanced || draftBadges.tools

  /** 高级配置 + AI 工具共用一次校验、一次写入（原生通路一次 mutate = 一次插件重载） */
  const saveDraft = async () => {
    const result = validateAdvanced(advancedDraft)
    if (result.error || !result.value) {
      setDraftError(result.error ?? '高级配置校验失败')
      return
    }
    setBusy(true)
    setDraftError(null)
    setDraftMessage(null)
    try {
      await persistSettings({
        defaultConnection: defaultConn,
        connections: conns,
        advanced: result.value,
        tools: toolsDraft,
      })
      applyDraft(result.value, toolsDraft)
      setDraftMessage(saveReceiptOf(requiresManualReload))
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  /** 放弃修改：两组草稿同时回到已保存值 */
  const resetDraft = () => {
    setAdvancedDraft(toAdvancedDraft(advancedSaved))
    setToolsDraft(toolsSaved)
    setDraftError(null)
    setDraftMessage(null)
  }

  /** 手动重启插件：先触发后端 fiber.restart，再短轮询确认路由就绪后刷新状态 */
  const handleRestartPlugin = async () => {
    setRestarting(true)
    setDraftError(null)
    setDraftMessage('正在重启插件…')
    try {
      await restartPlugin()
      let ready = false
      let fresh: JenkinsSettings | undefined
      for (let i = 0; i < 12; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        try {
          fresh = await fetchSettings()
          ready = true
          break
        } catch {
          /* 重启期间路由短暂不可用，继续等待就绪 */
        }
      }
      if (ready) {
        if (configForm && fresh) {
          // 原生 Config 通路的 useEffect 不随宿主快照变化重跑：重启后主动回写生效值
          const section = fresh as unknown as Record<string, unknown>
          applyDraft(advancedOfSection(section), toolsOfSection(section))
        } else {
          await load()
        }
        onChanged?.()
        setDraftMessage('插件已重启，配置已生效')
      } else {
        setDraftMessage('已发送重启请求，请稍后刷新确认')
      }
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : String(err))
      setDraftMessage(null)
    } finally {
      setRestarting(false)
    }
  }

  const openForm = (name: string | null) => {
    setEditing(name)
    setFormOpen(true)
    const target = name ? conns.find((c) => c.name === name) : null
    setForm({
      name: target?.name ?? '',
      url: target?.url ?? '',
      username: target?.username ?? '',
      timeout: String(target?.timeout ?? 30_000),
      token: '',
      clearToken: false,
    })
    setFormError(null)
    setFormTest(null)
  }

  const closeForm = () => {
    setFormOpen(false)
    setEditing(null)
    setFormError(null)
    setFormTest(null)
  }

  const save = async () => {
    if (!api) return
    const result = validateSettingsForm({
      name: form.name,
      url: form.url,
      username: form.username,
      timeout: Number(form.timeout),
      token: form.token,
      clearToken: form.clearToken,
      editing,
      existingNames: conns.map((c) => c.name),
    })
    if (result.error || !result.value) {
      setFormError(result.error ?? '表单校验失败')
      return
    }
    setBusy(true)
    setOpMessage(null)
    setFormError(null)
    try {
      const value = result.value
      // 列表顺序 = 配置数组顺序；新增置顶（列表首位 = 表单出现的位置），编辑保持原位
      const nextConns = editing
        ? conns.map((c) => (c.name === editing ? { ...value, name: value.name } : c))
        : [value, ...conns]
      const nextDefault = editing === defaultConn ? value.name : defaultConn
      await persistSettings({ defaultConnection: nextDefault, connections: nextConns, advanced: advancedSaved, tools: toolsSaved })
      // Token 写入（V4 方案 A）：新增必填；编辑留空=保持不变；清除=unset
      const ref = credentialRefOf(value.name)
      if (editing) {
        if (form.clearToken) unwrapRemote(await api.unset(ref), `清除凭据 ${ref} 失败`)
        else if (form.token) unwrapRemote(await api.set(ref, form.token), `写入凭据 ${ref} 失败`)
      } else {
        unwrapRemote(await api.set(ref, form.token), `写入凭据 ${ref} 失败`)
      }
      closeForm()
      setOpMessage(editing ? `已保存连接 ${value.name}` : `已新增连接 ${value.name}`)
      await load()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const setDefault = async (name: string) => {
    if (!api) return
    setBusy(true)
    setOpMessage(null)
    try {
      await persistSettings({ defaultConnection: name, connections: conns, advanced: advancedSaved, tools: toolsSaved })
      setDefaultConn(name)
      setOpMessage(`已将 ${name} 设为默认连接`)
    } catch (err) {
      setOpMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (name: string) => {
    if (!api) return
    const ref = credentialRefOf(name)
    if (!window.confirm(`删除连接 ${name}？（将同时清理插件保存的凭据 ${ref}）`)) return
    setBusy(true)
    setOpMessage(null)
    try {
      // 顺序固定：先删元数据（连接消失是本次操作的主体），再清理凭据。
      const nextConns = conns.filter((c) => c.name !== name)
      await persistSettings({
        defaultConnection: defaultConn === name ? '' : defaultConn,
        connections: nextConns,
        advanced: advancedSaved,
        tools: toolsSaved,
      })
      if (editing === name) setEditing(null)
      // 凭据清理（方案 A）：describe 判定可写性 → unset → 复核；失败不回滚已完成的删除
      let note = ''
      try {
        const before = await describeCredential(api, ref)
        if (credentialCleanupPlan(before) === 'unset') {
          unwrapRemote(await api.unset(ref), `清除凭据 ${ref} 失败`)
          note = credentialRemovalNote(ref, await describeCredential(api, ref))
        } else {
          note = credentialPreNote(ref, before)
        }
      } catch (err) {
        note = `凭据 ${ref} 清理失败：${err instanceof Error ? err.message : String(err)}`
      }
      setOpMessage(note ? `已删除连接 ${name}（${note}）` : `已删除连接 ${name}`)
      await load()
    } catch (err) {
      setOpMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const runCardTest = async (name: string) => {
    setFormTest(null)
    try {
      const res = await testConnection(name)
      setOpMessage(res.ok ? `连接测试：${res.message}` : `连接测试失败：${res.message}`)
    } catch (err) {
      setOpMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const runFormTest = async () => {
    const url = form.url.trim()
    if (!url) {
      setFormTest('请先填写 URL')
      return
    }
    if (!/^https?:\/\//.test(url)) {
      setFormTest('URL 需以 http(s):// 开头')
      return
    }
    const token = form.token
    if (!token) {
      // 编辑连接且未改 Token → 用已保存连接按名测试
      if (editing) {
        await runCardTest(editing)
      } else {
        setFormTest('新增连接需填写 Token 才能测试')
      }
      return
    }
    setFormTest(null)
    try {
      const res = await testConnection(undefined, {
        name: form.name.trim() || '未命名连接',
        url,
        username: form.username.trim() || undefined,
        token,
        timeout: Math.max(1000, Number(form.timeout) > 0 ? Math.round(Number(form.timeout)) : 30_000),
      })
      setFormTest(res.ok ? `连接测试：${res.message}` : `连接测试失败：${res.message}`)
    } catch (err) {
      setFormTest(err instanceof Error ? err.message : String(err))
    }
  }

  /** 连接表单（两列栅格；URL 独占整行） */
  const renderForm = (isEdit: boolean) => (
    <div className={`jenkins_formPanel${isEdit ? ' jenkins_formPanelEdit' : ''}`} data-dsh-jenkins-panel-conn-form="">
      <div className="jenkins_formTitle">{isEdit ? `编辑连接 · ${editing}` : '新增连接'}</div>
      <div className="jenkins_fields">
        <div className="jenkins_field">
          <label>名称 <span className="jenkins_req">*</span></label>
          <div>
            <input
              value={form.name}
              placeholder="prod"
              maxLength={32}
              disabled={isEdit}
              onChange={(e) => setForm({ ...form, name: sanitizeConnectionName(e.target.value) })}
            />
          </div>
        </div>
        <div className="jenkins_field">
          <label>超时（ms）</label>
          <div><input type="number" value={form.timeout} onChange={(e) => setForm({ ...form, timeout: e.target.value })} /></div>
        </div>
        <div className="jenkins_field jenkins_fieldWide">
          <label>URL <span className="jenkins_req">*</span></label>
          <div><input value={form.url} placeholder="https://jenkins.example.com" maxLength={2048} onChange={(e) => setForm({ ...form, url: e.target.value })} /></div>
        </div>
        <div className="jenkins_field">
          <label>用户名</label>
          <div><input value={form.username} placeholder="可选" maxLength={128} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
        </div>
        <div className="jenkins_field">
          <label>Token</label>
          <div>
            <input
              type="password"
              value={form.token}
              placeholder={isEdit ? '留空 = 保持不变' : '必填'}
              maxLength={2048}
              onChange={(e) => setForm({ ...form, token: e.target.value })}
            />
          </div>
        </div>
        {isEdit && (
          <div className="jenkins_field jenkins_fieldWide">
            <label />
            <label className="jenkins_checkRow">
              <input type="checkbox" checked={form.clearToken} onChange={(e) => setForm({ ...form, clearToken: e.target.checked })} /> 清除已保存的 Token
            </label>
          </div>
        )}
      </div>
      <div className="jenkins_formOps">
        <button type="button" className="jenkins_pillBtn jenkins_pillBtnPrimary" onClick={save} disabled={busy || !writable}>{busy ? '保存中…' : '保存'}</button>
        <button type="button" className="jenkins_pillBtn" onClick={closeForm} disabled={busy}>取消</button>
        <button type="button" className="jenkins_pillBtn" onClick={runFormTest} disabled={busy}>测试连接</button>
        {formTest && <span className="jenkins_opMessage" style={{ marginTop: 0 }}>{formTest}</span>}
      </div>
      {formError && <div className="jenkins_formErr">{formError}</div>}
    </div>
  )

  /** 共享动作行：高级配置与 AI 工具共用一次写入，只渲染一组重启/放弃/保存（报错与提示均在按钮左侧） */
  const renderDraftActions = () => (
    <div className="jenkins_formOps jenkins_foldOps">
      {draftError && <span className="jenkins_formErr" role="alert" style={{ marginTop: 0 }}>{draftError}</span>}
      {draftMessage && <span className="jenkins_opMessage" style={{ marginTop: 0 }}>{draftMessage}</span>}
      {!writable && <span className="jenkins_opMessage" style={{ marginTop: 0 }}>当前环境不可写配置</span>}
      <button
        type="button"
        className="jenkins_pillBtn"
        onClick={handleRestartPlugin}
        disabled={busy || restarting || draftDirty}
        title={draftDirty ? '请先保存修改后再重启插件' : '手动重启插件以使已保存的 AI 工具开关生效'}
      >
        {restarting ? '重启中…' : '重启插件'}
      </button>
      <button type="button" className="jenkins_pillBtn" onClick={resetDraft} disabled={busy || restarting || !draftDirty}>
        放弃修改
      </button>
      <button
        type="button"
        className="jenkins_pillBtn jenkins_pillBtnPrimary"
        onClick={saveDraft}
        disabled={busy || restarting || !writable || !draftDirty}
      >
        {busy ? '保存中…' : '保存'}
      </button>
    </div>
  )

  /** 高级配置区块（数值项两列栅格；动作行按展开位置统一渲染一次） */
  const renderAdvanced = (showActions: boolean) => (
    <div className="jenkins_advPanel" data-dsh-jenkins-panel-advanced="">
      <div className="jenkins_fields">
        <div className="jenkins_field jenkins_fieldSwitch">
          <label>
            <span className="jenkins_fieldLabelText">失败自动分析</span>
          </label>
          <div>
            <button
              type="button"
              className={advancedDraft.enabled ? 'jenkins_switch jenkins_switchOn' : 'jenkins_switch'}
              role="switch"
              aria-checked={advancedDraft.enabled}
              aria-label="失败自动分析"
              onClick={() => setAdvancedDraft({ ...advancedDraft, enabled: !advancedDraft.enabled })}
              disabled={busy || !writable}
            >
              <span className="jenkins_switchKnob" aria-hidden="true" />
            </button>
          </div>
        </div>
        {ADVANCED_NUMBER_KEYS.map((key) => {
          const rule = ADVANCED_RULES[key]
          return (
            <div className="jenkins_field" key={key}>
              <label>
                <span className="jenkins_fieldLabelText">{rule.label}</span>
                {key === 'tailLines' && <InfoTip text="分析失败构建时首次拉取日志行数" />}
              </label>
              <div className="jenkins_inputRow">
                <input
                  type="number"
                  min={rule.min}
                  max={rule.max}
                  step={1}
                  value={advancedDraft[key]}
                  onChange={(e) => setAdvancedDraft({ ...advancedDraft, [key]: e.target.value })}
                  disabled={busy || !writable}
                />
                <span className="jenkins_unit">{rule.unit}</span>
              </div>
            </div>
          )
        })}
      </div>
      {showActions && renderDraftActions()}
    </div>
  )

  /** AI 工具区块（13 个开关项：中文名 + 开关 + 说明气泡；名称栏不展示工具原名） */
  const renderTools = (showActions: boolean) => (
    <div className="jenkins_advPanel" data-dsh-jenkins-panel-tools="">
      <div className="jenkins_fields jenkins_toolGrid">
        {OPTIONAL_TOOL_OPTIONS.map(({ key, label, tip }) => (
          <div className="jenkins_field jenkins_fieldSwitch" key={key}>
            <label>
              <span className="jenkins_fieldLabelText">{label}</span>
              <InfoTip text={tip} label="工具说明" />
            </label>
            <div>
              <button
                type="button"
                className={toolsDraft[key] ? 'jenkins_switch jenkins_switchOn' : 'jenkins_switch'}
                role="switch"
                aria-checked={toolsDraft[key]}
                aria-label={label}
                onClick={() => setToolsDraft({ ...toolsDraft, [key]: !toolsDraft[key] })}
                disabled={busy || !writable}
              >
                <span className="jenkins_switchKnob" aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {showActions && renderDraftActions()}
    </div>
  )

  const block = connectionBlockState({
    connections: conns,
    defaultConnection: defaultConn,
    formOpen,
    editing,
    tools: toolsDraft,
  })
  const actionsInTools = toolsOpen

  if (loadError && conns.length === 0) {
    return (
      <div className="jenkins_settingsCard">
        <div className="jenkins_settingEmpty">{loadError}</div>
      </div>
    )
  }

  return (
    <div className="jenkins_settingsCard" data-dsh-jenkins-panel-settings="">
      {/* ── 块 1：连接管理（默认展开；表单态只留表单） ── */}
      <section className="jenkins_fold" data-open={connOpen || undefined} data-dsh-jenkins-panel-conn-block="">
        <div className="jenkins_foldHead">
          <button
            type="button"
            className="jenkins_foldToggle"
            aria-expanded={connOpen}
            onClick={() => setConnOpen((open) => !open)}
          >
            <span className="jenkins_twist" aria-hidden="true">{connOpen ? '▾' : '▸'}</span>
            <span className="jenkins_foldName">连接管理</span>
            <span className="jenkins_foldMeta">{block.meta}</span>
          </button>
          {connOpen && block.showAdd && (
            <button
              type="button"
              className="jenkins_pillBtn jenkins_pillBtnPrimary"
              onClick={() => openForm(null)}
              disabled={busy}
            >
              ＋ 新增连接
            </button>
          )}
        </div>
        {connOpen && (
          <div className="jenkins_foldBody">
            {formOpen && renderForm(editing !== null)}
            {block.showList &&
              conns.map((c) => {
                const ref = credentialRefOf(c.name)
                const tokenSet = tokenStatus[ref] === true
                return (
                  <div key={c.name} className="jenkins_connCard">
                    <div className="jenkins_connCardTop">
                      <span className="jenkins_connCardName">{c.name}</span>
                      {c.name === defaultConn && <span className="jenkins_badge jenkins_badgeDefault">默认</span>}
                      <span className={tokenSet ? 'jenkins_testResult jenkins_testOk' : 'jenkins_testResult jenkins_testFail'}>
                        <span className="jenkins_testDot" />
                        {tokenSet ? 'Token 已设置' : 'Token 未设置'}
                      </span>
                    </div>
                    <div className="jenkins_connCardKv">
                      <span className="jenkins_kvKey">URL</span><span className="jenkins_connCardV">{c.url}</span>
                      <span className="jenkins_kvKey">用户名</span><span className="jenkins_connCardV">{c.username || '—'}</span>
                      <span className="jenkins_kvKey">超时</span><span className="jenkins_connCardV">{(c.timeout / 1000).toFixed(0)}s</span>
                    </div>
                    <div className="jenkins_ops">
                      <button type="button" className="jenkins_pillBtn" onClick={() => runCardTest(c.name)} disabled={busy}>测试</button>
                      <button type="button" className="jenkins_pillBtn" onClick={() => openForm(c.name)} disabled={busy}>编辑</button>
                      {c.name !== defaultConn && (
                        <button type="button" className="jenkins_pillBtn" onClick={() => setDefault(c.name)} disabled={busy || !writable}>设为默认</button>
                      )}
                      <button type="button" className="jenkins_pillBtn jenkins_pillBtnDanger" onClick={() => remove(c.name)} disabled={busy || !writable}>删除</button>
                    </div>
                  </div>
                )
              })}
            {opMessage && <div className="jenkins_opMessage">{opMessage}</div>}
            {loadError && <div className="jenkins_tnodeError">{loadError}</div>}
          </div>
        )}
      </section>

      {/* ── 块 2：高级配置（默认收起；连接表单打开时整块隐藏） ── */}
      {block.showAdvanced && (
        <section className="jenkins_fold" data-open={advancedOpen || undefined} data-dsh-jenkins-panel-advanced-block="">
          <div className="jenkins_foldHead">
            <button
              type="button"
              className="jenkins_foldToggle"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((open) => !open)}
            >
              <span className="jenkins_twist" aria-hidden="true">{advancedOpen ? '▾' : '▸'}</span>
              <span className="jenkins_foldName">高级配置</span>
              <span className="jenkins_foldMeta">{advancedSummary(advancedSaved)}</span>
              {draftBadges.advanced && <span className="jenkins_badge jenkins_badgePending">未保存</span>}
            </button>
          </div>
          {advancedOpen && <div className="jenkins_foldBody">{renderAdvanced(!actionsInTools)}</div>}
        </section>
      )}

      {/* ── 块 3：AI 工具（默认收起；连接表单打开时整块隐藏；摘要随草稿实时变化） ── */}
      {block.showTools && (
        <section className="jenkins_fold" data-open={toolsOpen || undefined} data-dsh-jenkins-panel-tools-block="">
          <div className="jenkins_foldHead">
            <button
              type="button"
              className="jenkins_foldToggle"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((open) => !open)}
            >
              <span className="jenkins_twist" aria-hidden="true">{toolsOpen ? '▾' : '▸'}</span>
              <span className="jenkins_foldName">AI 工具</span>
              <span className="jenkins_foldMeta">{block.toolsMeta}</span>
              {draftBadges.tools && <span className="jenkins_badge jenkins_badgePending">未保存</span>}
            </button>
          </div>
          {toolsOpen && <div className="jenkins_foldBody">{renderTools(actionsInTools)}</div>}
        </section>
      )}
    </div>
  )
}

/**
 * 注册设置卡片：settings.section 分区（id=dsh-jenkins-panel、order 200、label「Jenkins 连接」），
 * inject 注入凭据 api 面；slot 类型面未装 → key 断言 + 参数放宽（as never），行为以实页验证为准。
 */
export function registerSettingsCard(ctx: ClientContext): () => void {
  // 0.1.5：凭据面在 ctx.remote.credentials（ctx.connection.api 已移除）。
  const api = (ctx as unknown as { remote?: RemoteFace }).remote?.credentials ?? null
  return ctx.slots.inject(SETTINGS_SECTION_SLOT, () =>
    ctx.slots.register(
      {
        name: SETTINGS_SECTION_SLOT,
        id: 'dsh-jenkins-panel',
        order: 200,
        label: () => 'Jenkins 连接',
        inject: () => ({ api }),
      } as never,
      SettingsCard as never,
    ),
  )
}
