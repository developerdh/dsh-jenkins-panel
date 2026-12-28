/**
 * 设置卡片纯函数单测
 *
 * 覆盖：连接名校验（与 host Schema.pattern + assertConnectionNamesUnique **同源规则**）、
 * 表单整体校验（URL/新增 Token 必填/timeout 回落）、凭据 ref 预览（镜像 host refOf）、
 * 删除连接的凭据清理判定与文案（方案 A：只读层不 unset、unset 后必须复核）。
 */
import { describe, expect, it } from 'vitest'

import { DEFAULT_ENABLED_TOOLS, OPTIONAL_TOOLS } from '../../tools/index.js'
import { credentialRefOf } from '../api.js'
import {
  connectionBlockState,
  connectionKeyPreview,
  credentialCleanupPlan,
  credentialPreNote,
  credentialRemovalNote,
  credentialSourceLabel,
  advancedOfSection,
  advancedSummary,
  DEFAULT_ADVANCED,
  DEFAULT_FOLD_STATE,
  DEFAULT_TOOLS,
  isAdvancedDirty,
  isToolsDirty,
  draftBadgesOf,
  OPTIONAL_TOOL_OPTIONS,
  sanitizeConnectionName,
  saveReceiptOf,
  sectionSetOp,
  settingsPayloadOf,
  toAdvancedDraft,
  toolsOfSection,
  toolsSummary,
  validateAdvanced,
  validateConnectionName,
  validateSettingsForm,
} from '../settings-card.js'

describe('validateConnectionName（与 host 双重校验同源规则）', () => {
  const existing = ['prod', 'test-env_1']

  it('accepts valid names (incl. dash/underscore)', () => {
    expect(validateConnectionName('new-conn', existing, null)).toBeNull()
    expect(validateConnectionName('test-env_2', existing, null)).toBeNull()
  })

  it('rejects empty / illegal chars / overlong', () => {
    expect(validateConnectionName('', existing, null)).toContain('请填写')
    expect(validateConnectionName('bad name', existing, null)).toContain('仅允许')
    expect(validateConnectionName('bad:name', existing, null)).toContain('仅允许')
    expect(validateConnectionName('a'.repeat(33), existing, null)).toContain('仅允许')
  })

  it('rejects case-insensitive duplicates with the dup name', () => {
    expect(validateConnectionName('PROD', existing, null)).toContain('大小写不敏感')
  })

  it('allows the editing connection itself', () => {
    expect(validateConnectionName('prod', existing, 'prod')).toBeNull()
  })
})

describe('validateSettingsForm', () => {
  const base = {
    name: 'prod',
    url: 'https://jenkins.example.com',
    username: '',
    timeout: 30_000,
    token: '',
    clearToken: false,
    editing: null as string | null,
    existingNames: ['test'],
  }

  it('new connection requires token', () => {
    const res = validateSettingsForm(base)
    expect(res.error).toContain('Token')
  })

  it('rejects non-http(s) URL and normalizes timeout (min 1000, fallback 30000)', () => {
    const withToken = { ...base, token: 'tok' }
    expect(validateSettingsForm({ ...withToken, url: 'ftp://x' }).error).toContain('http(s)')
    expect(validateSettingsForm({ ...withToken, timeout: 200 }).value?.timeout).toBe(1000)
    expect(validateSettingsForm({ ...withToken, timeout: Number.NaN }).value?.timeout).toBe(30_000)
  })

  it('passes and normalizes the value (username optional)', () => {
    const res = validateSettingsForm({ ...base, token: 'tok', username: ' ci ', timeout: 60_000 })
    expect(res.error).toBeNull()
    expect(res.value).toEqual({ name: 'prod', url: 'https://jenkins.example.com', username: 'ci', timeout: 60_000 })
  })

  it('editing allows empty token (keep unchanged)', () => {
    const res = validateSettingsForm({ ...base, editing: 'prod' })
    expect(res.error).toBeNull()
  })
})

describe('credentialRefOf / connectionKeyPreview（镜像 host refOf，V4 方案 A）', () => {
  it('derives ref: uppercase + dash to underscore', () => {
    expect(credentialRefOf('prod')).toBe('JENKINS_TOKEN_PROD')
    expect(credentialRefOf('test-env')).toBe('JENKINS_TOKEN_TEST_ENV')
  })

  it('key preview falls back to placeholder for empty name', () => {
    expect(connectionKeyPreview('')).toBe('JENKINS_TOKEN_—')
    expect(connectionKeyPreview('test-env')).toBe('JENKINS_TOKEN_TEST_ENV')
  })
})

describe('sanitizeConnectionName（修复：名称输入白名单 + 截断）', () => {
  it('strips characters outside [A-Za-z0-9_-] and caps at 32', () => {
    expect(sanitizeConnectionName('prod')).toBe('prod')
    expect(sanitizeConnectionName('业务说明：-- ID,PID... SQL 脚本')).toBe('IDPIDSQL')
    expect(sanitizeConnectionName('A'.repeat(40))).toHaveLength(32)
    expect(sanitizeConnectionName('my-conn_1')).toBe('my-conn_1')
  })

  it('connectionKeyPreview stays single-line & capped for junk input', () => {
    const preview = connectionKeyPreview('业务说明：-- ID,PID\nSQL 脚本 内容很长')
    expect(preview).not.toMatch(/\n/)
    expect(preview.startsWith('JENKINS_TOKEN_')).toBe(true)
  })
})

describe('credentialCleanupPlan（删除连接时的凭据处置判定，方案 A）', () => {
  it('未配置 → none（provider 对不存在 ref 的 unset 本身就是 no-op）', () => {
    expect(credentialCleanupPlan(undefined)).toBe('none')
    expect(credentialCleanupPlan({ configured: false, writable: true })).toBe('none')
  })

  it('启动环境变量提供（writable:false）→ none：对该层 unset 会被 provider 拒绝，不能调用', () => {
    expect(credentialCleanupPlan({ configured: true, source: 'env', writable: false })).toBe('none')
  })

  it('可写层（存储/.env 兜底）→ unset：是否真删由 unset 后的 describe 复核决定', () => {
    expect(credentialCleanupPlan({ configured: true, source: 'file', writable: true })).toBe('unset')
    expect(credentialCleanupPlan({ configured: true, source: 'project-env', writable: true })).toBe('unset')
  })
})

describe('credentialSourceLabel（provider 来源词表 → 中文层名）', () => {
  it('maps env / project-env / user-env and falls back to the managed store', () => {
    expect(credentialSourceLabel('env')).toBe('启动环境变量')
    expect(credentialSourceLabel('project-env')).toBe('项目 .env')
    expect(credentialSourceLabel('user-env')).toBe('$DSH_HOME/.env')
    expect(credentialSourceLabel('file')).toBe('凭据存储')
    expect(credentialSourceLabel(undefined)).toBe('凭据存储')
  })
})

describe('credentialPreNote（不执行 unset 时的理由；空串 = 交给复核措辞）', () => {
  it('状态未知 / 本未设置 / 只读层各说各话', () => {
    expect(credentialPreNote('JENKINS_TOKEN_PROD', undefined)).toContain('状态未知')
    expect(credentialPreNote('JENKINS_TOKEN_PROD', { configured: false, writable: true })).toContain('本未设置')
    const envNote = credentialPreNote('JENKINS_TOKEN_PROD', { configured: true, source: 'env', writable: false })
    expect(envNote).toContain('启动环境变量')
    expect(envNote).toContain('请自行清理')
  })

  it('可写层 → 空串（先 unset 再按复核结果措辞，不得提前宣称成功）', () => {
    expect(credentialPreNote('JENKINS_TOKEN_PROD', { configured: true, source: 'file', writable: true })).toBe('')
  })
})

describe('credentialRemovalNote（unset 后复核：静默 no-op 不得说成已删除）', () => {
  it('复核为未配置 → 空串（唯一可以说「已一并清理」的情形）', () => {
    expect(credentialRemovalNote('JENKINS_TOKEN_PROD', { configured: false, writable: true })).toBe('')
  })

  it('复核失败 → 如实说「未能复核」，不假定已删', () => {
    expect(credentialRemovalNote('JENKINS_TOKEN_PROD', undefined)).toContain('未能复核')
  })

  it('仍 configured → 必须给出「仍在、需自行清理」，任何来源层都不例外', () => {
    for (const source of ['env', 'file', 'project-env', 'user-env', undefined]) {
      const note = credentialRemovalNote('JENKINS_TOKEN_TEST_ENV', { configured: true, source, writable: true })
      expect(note, `source=${String(source)}`).toContain('请自行清理')
      expect(note).toContain('JENKINS_TOKEN_TEST_ENV')
    }
  })
})

/* ── 0.3.0 高级配置（两折叠块 + 草稿保存） ── */

describe('advancedOfSection（容错取值：缺失回落 Schema 默认）', () => {
  it('undefined / 非对象字段 → 全默认', () => {
    expect(advancedOfSection(undefined)).toEqual(DEFAULT_ADVANCED)
    expect(advancedOfSection({ analysis: 'x', registry: 42 })).toEqual(DEFAULT_ADVANCED)
  })

  it('逐项容错：合法取值生效，非法项各自回落默认', () => {
    expect(
      advancedOfSection({
        analysis: { enabled: false, tailLines: 500 },
        registry: { maxPerSession: 500, ttlDays: Number.NaN, pollIntervalMs: 5_000 },
      }),
    ).toEqual({ enabled: false, tailLines: 500, pollIntervalMs: 5_000, maxPerSession: 500, ttlDays: DEFAULT_ADVANCED.ttlDays })
  })

  it('旧 settings.json（只有连接字段）→ 全部默认，不会被误判为 0', () => {
    const legacy = { defaultConnection: 'prod', connections: [] }
    expect(advancedOfSection(legacy)).toEqual(DEFAULT_ADVANCED)
  })
})

describe('validateAdvanced（整数 + 范围）', () => {
  it('合法草稿 → 解析为数值', () => {
    const res = validateAdvanced({ enabled: false, tailLines: '500', pollIntervalMs: '5000', maxPerSession: '500', ttlDays: '7' })
    expect(res.error).toBeNull()
    expect(res.value).toEqual({ enabled: false, tailLines: 500, pollIntervalMs: 5_000, maxPerSession: 500, ttlDays: 7 })
  })

  it('空值 / 小数 / 越界 → 阻止并给出字段名', () => {
    const base = toAdvancedDraft(DEFAULT_ADVANCED)
    expect(validateAdvanced({ ...base, tailLines: '' }).error).toContain('分析首拉行数')
    expect(validateAdvanced({ ...base, pollIntervalMs: '12.5' }).error).toContain('整数')
    expect(validateAdvanced({ ...base, ttlDays: '0' }).error).toContain('1–3650')
    expect(validateAdvanced({ ...base, maxPerSession: '5' }).error).toContain('10–10000')
    expect(validateAdvanced({ ...base, tailLines: '20000' }).error).toContain('1–1000')
  })
})

describe('isAdvancedDirty（逐字段比较）', () => {
  it('草稿 = 已保存 → 不脏', () => {
    expect(isAdvancedDirty(toAdvancedDraft(DEFAULT_ADVANCED), DEFAULT_ADVANCED)).toBe(false)
  })

  it('任一字段（含开关）变化 → 脏', () => {
    const draft = toAdvancedDraft(DEFAULT_ADVANCED)
    expect(isAdvancedDirty({ ...draft, enabled: false }, DEFAULT_ADVANCED)).toBe(true)
    expect(isAdvancedDirty({ ...draft, tailLines: '101' }, DEFAULT_ADVANCED)).toBe(true)
    expect(isAdvancedDirty({ ...draft, ttlDays: '31' }, DEFAULT_ADVANCED)).toBe(true)
  })

  it('数字与字符串等价（"100" vs 100）不误判', () => {
    expect(isAdvancedDirty({ ...toAdvancedDraft(DEFAULT_ADVANCED), tailLines: ' 100 ' }, DEFAULT_ADVANCED)).toBe(false)
  })
})

describe('advancedSummary（块头摘要）', () => {
  it('轮询按秒显示，分析开/关与 tail 一并呈现', () => {
    expect(advancedSummary({ ...DEFAULT_ADVANCED })).toBe('轮询 15s · 分析开 · tail 100')
    expect(advancedSummary({ ...DEFAULT_ADVANCED, enabled: false, pollIntervalMs: 2_500 })).toBe('轮询 2500ms · 分析关 · tail 100')
  })
})

describe('connectionBlockState（表单态显隐：方案 A）', () => {
  const connections = [{ name: 'MAIN' }, { name: 'WH-02' }]

  it('空闲态：显示列表、新增按钮与高级配置/AI 工具块', () => {
    expect(connectionBlockState({ connections, defaultConnection: 'MAIN', formOpen: false, editing: null, tools: DEFAULT_TOOLS })).toEqual({
      meta: '2 个连接 · 默认 MAIN',
      showList: true,
      showAdd: true,
      showAdvanced: true,
      showTools: true,
      toolsMeta: '13 个可选 · 4 开',
    })
  })

  it('未设默认连接 → 摘要显示「未设」', () => {
    expect(connectionBlockState({ connections: [], defaultConnection: '', formOpen: false, editing: null, tools: DEFAULT_TOOLS }).meta).toBe('0 个连接 · 默认 未设')
  })

  it('新增态：只留表单（列表/新增按钮/高级配置与 AI 工具全部隐藏）', () => {
    expect(connectionBlockState({ connections, defaultConnection: 'MAIN', formOpen: true, editing: null, tools: DEFAULT_TOOLS })).toEqual({
      meta: '新增中',
      showList: false,
      showAdd: false,
      showAdvanced: false,
      showTools: false,
      toolsMeta: '13 个可选 · 4 开',
    })
  })

  it('编辑态：块头显示正在编辑的连接', () => {
    expect(connectionBlockState({ connections, defaultConnection: 'MAIN', formOpen: true, editing: 'WH-02', tools: DEFAULT_TOOLS }).meta).toBe('编辑 WH-02')
  })

  it('收起态摘要随草稿开关实时变化', () => {
    const state = connectionBlockState({
      connections, defaultConnection: 'MAIN', formOpen: false, editing: null,
      tools: { ...DEFAULT_TOOLS, build_artifacts: true },
    })
    expect(state.toolsMeta).toBe('13 个可选 · 5 开')
  })
})

describe('settingsPayloadOf（路由载荷）', () => {
  it('连接 + 完整高级配置 + 工具开关', () => {
    const payload = settingsPayloadOf({
      defaultConnection: 'MAIN',
      connections: [{ name: 'MAIN', url: 'https://j', timeout: 30_000 }],
      advanced: DEFAULT_ADVANCED,
      tools: DEFAULT_TOOLS,
    })
    expect(payload).toEqual({
      defaultConnection: 'MAIN',
      connections: [{ name: 'MAIN', url: 'https://j', timeout: 30_000 }],
      analysis: { enabled: true, tailLines: 100 },
      registry: { maxPerSession: 200, ttlDays: 30, pollIntervalMs: 15_000 },
      tools: DEFAULT_TOOLS,
    })
  })

  it('未传 tools 时不写入 tools 段（旧调用兼容）', () => {
    expect(settingsPayloadOf({ defaultConnection: '', connections: [], advanced: DEFAULT_ADVANCED })).not.toHaveProperty('tools')
  })
})

describe('DEFAULT_FOLD_STATE（折叠块默认状态）', () => {
  it('连接管理默认展开、高级配置与 AI 工具默认收起', () => {
    expect(DEFAULT_FOLD_STATE).toEqual({ connections: true, advanced: false, tools: false })
  })
})

/* ── AI 工具区块（13 个可选工具，默认值与 host 对拍） ── */

describe('AI 工具默认值与元数据', () => {
  it('客户端 DEFAULT_TOOLS 与 host OPTIONAL_TOOLS / 默认开启集合逐项一致', () => {
    expect(Object.keys(DEFAULT_TOOLS).sort()).toEqual([...OPTIONAL_TOOLS].sort())
    expect(OPTIONAL_TOOLS.filter((name) => DEFAULT_TOOLS[name])).toEqual([...DEFAULT_ENABLED_TOOLS])
  })

  it('13 个开关项中文名唯一、气泡首行是完整 jenkins_* 名、次行是关闭影响', () => {
    expect(OPTIONAL_TOOL_OPTIONS).toHaveLength(13)
    expect(new Set(OPTIONAL_TOOL_OPTIONS.map((o) => o.key)).size).toBe(13)
    expect(new Set(OPTIONAL_TOOL_OPTIONS.map((o) => o.label)).size).toBe(13)
    for (const opt of OPTIONAL_TOOL_OPTIONS) {
      const [first, second] = opt.tip.split('\n')
      expect(first).toBe(`jenkins_${opt.key}`)
      expect(second).toContain('关闭后')
      expect(opt.label).not.toContain('jenkins_')
    }
  })

  it('破坏性工具说明不可逆后果；view_jobs 指出需同时开启 view_list', () => {
    expect(OPTIONAL_TOOL_OPTIONS.find((o) => o.key === 'build_delete')?.tip).toContain('不可恢复')
    expect(OPTIONAL_TOOL_OPTIONS.find((o) => o.key === 'workspace_cleanup')?.tip).toContain('不可恢复')
    expect(OPTIONAL_TOOL_OPTIONS.find((o) => o.key === 'view_jobs')?.tip).toContain('view_list')
  })
})

describe('toolsOfSection / toolsSummary / isToolsDirty（草稿与摘要）', () => {
  it('字段缺席/非法逐项回落默认', () => {
    expect(toolsOfSection(undefined)).toEqual(DEFAULT_TOOLS)
    expect(toolsOfSection({ tools: { build_delete: true, view_list: 'yes' } })).toEqual({
      ...DEFAULT_TOOLS, build_delete: true,
    })
  })

  it('摘要实时反映开启数量', () => {
    expect(toolsSummary(DEFAULT_TOOLS)).toBe('13 个可选 · 4 开')
    expect(toolsSummary({ ...DEFAULT_TOOLS, build_delete: true, build_retry: false })).toBe('13 个可选 · 4 开')
  })

  it('脏检测只比较工具开关', () => {
    expect(isToolsDirty(DEFAULT_TOOLS, DEFAULT_TOOLS)).toBe(false)
    expect(isToolsDirty({ ...DEFAULT_TOOLS, build_delete: true }, DEFAULT_TOOLS)).toBe(true)
  })

  it('折叠块未保存徽标按各自草稿独立判定', () => {
    const cleanAdvanced = toAdvancedDraft(DEFAULT_ADVANCED)
    expect(draftBadgesOf(cleanAdvanced, DEFAULT_ADVANCED, DEFAULT_TOOLS, DEFAULT_TOOLS)).toEqual({ advanced: false, tools: false })
    expect(draftBadgesOf(cleanAdvanced, DEFAULT_ADVANCED, { ...DEFAULT_TOOLS, build_delete: true }, DEFAULT_TOOLS)).toEqual({ advanced: false, tools: true })
    expect(draftBadgesOf({ ...cleanAdvanced, tailLines: '120' }, DEFAULT_ADVANCED, DEFAULT_TOOLS, DEFAULT_TOOLS)).toEqual({ advanced: true, tools: false })
  })
})

describe('sectionSetOp + saveReceiptOf（单次写入与回执）', () => {
  it('整段根 set 保留未编辑字段并写入工具开关', () => {
    const op = sectionSetOp({ panel: { defaultWidth: 560 }, tools: { build_retry: false } }, {
      defaultConnection: 'MAIN', connections: [], advanced: DEFAULT_ADVANCED,
      tools: { ...DEFAULT_TOOLS, build_delete: true },
    })
    expect(op.value.panel).toEqual({ defaultWidth: 560 })
    expect((op.value.tools as Record<string, boolean>).build_delete).toBe(true)
    expect((op.value.tools as Record<string, boolean>).view_jobs).toBe(false)
  })

  it('宿主 configEditor 缺席时回执明确需手动重载', () => {
    expect(saveReceiptOf(false)).toBe('已保存，插件重载后生效')
    expect(saveReceiptOf(true)).toBe('已保存，需手动重载插件后生效')
  })
})
