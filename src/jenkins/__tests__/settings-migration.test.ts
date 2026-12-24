/**
 * 设置收编（0.2.0 存储归一 + 0.3.0 高级配置载荷）单测
 *
 * 覆盖：
 * - `adoptOrMigrateSaved` 四分支：无文件/损坏 → Config；有文件 + editor → 整段收编
 *   （只写文件里**实际存在**的字段，保留 current 其余手改字段）+ 归档（幂等）；
 *   editor 缺席/定位不到/edit 抛错 → 降级为文件优先合并；
 * - 关键口径：旧 settings.json 只有连接二字段时，高级字段必须**回落 Config**，
 *   不得被当成“用户清空”；
 * - `normalizeAdvanced`：字段缺席不产出、在场非法 fail-loud、越界钳制。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  adoptOrMigrateSaved,
  clampAdvancedNumber,
  loadSettings,
  normalizeAdvanced,
  writeSettingsToConfig,
  type ConfigEditorFace,
  type SettingsPayload,
} from '../settings.js'

/** 组合层（Config）取值：连接为空 + 高级配置默认值 */
const CONFIG: SettingsPayload = {
  defaultConnection: 'default',
  connections: [],
  analysis: { enabled: true, tailLines: 100 },
  registry: { maxPerSession: 200, ttlDays: 30, pollIntervalMs: 15_000 },
}

/** 旧格式文件内容：只有连接二字段 */
const SAVED: SettingsPayload = {
  defaultConnection: 'prod',
  connections: [{ name: 'prod', url: 'https://prod.example.com', username: 'ci', timeout: 30_000 }],
}

/** 新格式文件内容：带高级配置 */
const SAVED_FULL: SettingsPayload = {
  ...SAVED,
  analysis: { enabled: false, tailLines: 500 },
  registry: { maxPerSession: 500, ttlDays: 7, pollIntervalMs: 5_000 },
}

const dirs: string[] = []
async function tempFile(content: string | null): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'jenkins-settings-'))
  dirs.push(dir)
  const file = join(dir, 'settings.json')
  if (content !== null) await writeFile(file, content, 'utf8')
  return file
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

/** 内存 ConfigEditor 桩：记录 edit 调用；entries 按 name 定位 */
function stubEditor(options?: { entryName?: string; fail?: boolean }) {
  const edits: Array<{ current: Record<string, unknown>; written: Record<string, unknown> }> = []
  const editor: ConfigEditorFace & { edits: typeof edits } = {
    entries: () => [{ options: { name: options?.entryName ?? 'dsh-jenkins-panel' } }],
    edit: async (_entry, change) => {
      if (options?.fail) throw new Error('edit failed')
      const current = { panel: { defaultWidth: 560 }, registry: { maxPerSession: 200 } }
      const written = change(current, {})
      edits.push({ current, written })
    },
    edits,
  }
  return editor
}

describe('adoptOrMigrateSaved（settings.json → Config 收编）', () => {
  it('无文件 → 生效值 = Config（含高级配置），不触 editor', async () => {
    const file = await tempFile(null)
    const editor = stubEditor()
    const res = await adoptOrMigrateSaved({ file, config: CONFIG, editor, ownPackageName: 'dsh-jenkins-panel' })
    expect(res).toEqual({ settings: CONFIG, migrated: false })
    expect(editor.edits).toHaveLength(0)
  })

  it('损坏文件 → 视同无文件（回退 Config）', async () => {
    const file = await tempFile('{not json')
    const res = await adoptOrMigrateSaved({ file, config: CONFIG, editor: stubEditor(), ownPackageName: 'dsh-jenkins-panel' })
    expect(res.migrated).toBe(false)
    expect(res.settings).toEqual(CONFIG)
  })

  it('旧格式文件（仅连接）+ editor → 只写连接字段、保留其余手改字段；高级字段回落 Config', async () => {
    const file = await tempFile(JSON.stringify(SAVED))
    const editor = stubEditor()
    const res = await adoptOrMigrateSaved({ file, config: CONFIG, editor, ownPackageName: 'dsh-jenkins-panel' })
    expect(res.migrated).toBe(true)
    // 生效值：连接取文件，高级配置取 Config（文件里没有，不能当作清空）
    expect(res.settings).toEqual({ ...SAVED, analysis: CONFIG.analysis, registry: CONFIG.registry })
    expect(editor.edits).toHaveLength(1)
    // 写入的 Config 变更：current 其余字段原样保留，只有连接被覆盖（高级字段没写）
    expect(editor.edits[0].written).toEqual({
      panel: { defaultWidth: 560 },
      registry: { maxPerSession: 200 },
      defaultConnection: SAVED.defaultConnection,
      connections: SAVED.connections,
    })
    // 文件已归档：再次 loadSettings = null → 再次收编不触发（幂等）
    await expect(loadSettings(file)).resolves.toBeNull()
    const again = await adoptOrMigrateSaved({ file, config: CONFIG, editor: stubEditor(), ownPackageName: 'dsh-jenkins-panel' })
    expect(again.migrated).toBe(false)
  })

  it('新格式文件（含高级配置）+ editor → 高级字段逐层合并写入 Config', async () => {
    const file = await tempFile(JSON.stringify(SAVED_FULL))
    const editor = stubEditor()
    const res = await adoptOrMigrateSaved({ file, config: CONFIG, editor, ownPackageName: 'dsh-jenkins-panel' })
    expect(res.migrated).toBe(true)
    expect(res.settings).toEqual(SAVED_FULL)
    // registry 与 current 里的同名对象浅合并（保留未编辑的键）
    expect(editor.edits[0].written).toMatchObject({
      analysis: SAVED_FULL.analysis,
      registry: SAVED_FULL.registry,
    })
    expect(editor.edits[0].written.panel).toEqual({ defaultWidth: 560 })
  })

  it('editor 缺席 → 文件优先合并（高级字段缺失回落 Config，不归档）', async () => {
    const file = await tempFile(JSON.stringify(SAVED))
    const res = await adoptOrMigrateSaved({ file, config: CONFIG, editor: undefined, ownPackageName: 'dsh-jenkins-panel' })
    expect(res).toEqual({ settings: { ...SAVED, analysis: CONFIG.analysis, registry: CONFIG.registry }, migrated: false })
    await expect(loadSettings(file)).resolves.toEqual(SAVED)
  })

  it('定位不到条目 → 降级（不归档）', async () => {
    const file = await tempFile(JSON.stringify(SAVED))
    const editor = stubEditor({ entryName: 'other-plugin' })
    const res = await adoptOrMigrateSaved({ file, config: CONFIG, editor, ownPackageName: 'dsh-jenkins-panel' })
    expect(res.migrated).toBe(false)
    expect(res.settings).toEqual({ ...SAVED, analysis: CONFIG.analysis, registry: CONFIG.registry })
    await expect(loadSettings(file)).resolves.toEqual(SAVED)
  })

  it('edit 抛错 → 降级（不归档，下次保存重试）', async () => {
    const file = await tempFile(JSON.stringify(SAVED))
    const logger = vi.fn()
    const res = await adoptOrMigrateSaved({
      file,
      config: CONFIG,
      editor: stubEditor({ fail: true }),
      ownPackageName: 'dsh-jenkins-panel',
      logger,
    })
    expect(res.migrated).toBe(false)
    expect(logger).toHaveBeenCalledWith(expect.stringContaining('收编失败'))
    await expect(loadSettings(file)).resolves.toEqual(SAVED)
  })
})

describe('normalizeAdvanced（高级配置归一）', () => {
  it('字段缺席 → 不产出（不覆盖已有值）', () => {
    expect(normalizeAdvanced({})).toEqual({})
    expect(normalizeAdvanced({ analysis: undefined, registry: undefined })).toEqual({})
  })

  it('越界钳制、小数四舍五入', () => {
    expect(clampAdvancedNumber(0, 'x', 1, 1000)).toBe(1)
    expect(clampAdvancedNumber(99999, 'x', 1, 1000)).toBe(1000)
    expect(clampAdvancedNumber(12.6, 'x', 1, 100)).toBe(13)
    expect(
      normalizeAdvanced({
        analysis: { enabled: true, tailLines: 0 },
        registry: { maxPerSession: 1, ttlDays: 99999, pollIntervalMs: 10 },
      }),
    ).toEqual({
      analysis: { enabled: true, tailLines: 1 },
      registry: { maxPerSession: 10, ttlDays: 3650, pollIntervalMs: 1000 },
    })
  })

  it('形状非法 → fail-loud', () => {
    expect(() => normalizeAdvanced({ analysis: 'x' })).toThrow(/analysis 必须是对象/)
    expect(() => normalizeAdvanced({ analysis: { enabled: 'yes', tailLines: 1 } })).toThrow(/enabled 必须是布尔值/)
    expect(() => normalizeAdvanced({ registry: { maxPerSession: 'x', ttlDays: 1, pollIntervalMs: 15_000 } })).toThrow(
      /maxPerSession 必须是数字/,
    )
  })

  it('tools 字段缺席不产出；合法布尔项逐项归一；形状/取值非法 fail-loud', () => {
    expect(normalizeAdvanced({ tools: undefined })).toEqual({})
    expect(normalizeAdvanced({ tools: {} })).toEqual({})
    expect(normalizeAdvanced({ tools: { build_delete: true, view_list: false } })).toEqual({
      tools: { build_delete: true, view_list: false },
    })
    expect(() => normalizeAdvanced({ tools: 'x' })).toThrow(/tools 必须是对象/)
    expect(() => normalizeAdvanced({ tools: { build_delete: 'yes' } })).toThrow(/tools\.build_delete 必须是布尔值/)
  })
})

describe('writeSettingsToConfig（整段写入）', () => {
  it('缺省高级字段时不写入它们（保留 Config 现有值）', async () => {
    const editor = stubEditor()
    await writeSettingsToConfig(editor, 'dsh-jenkins-panel', SAVED)
    expect(editor.edits[0].written).toEqual({
      panel: { defaultWidth: 560 },
      registry: { maxPerSession: 200 },
      defaultConnection: 'prod',
      connections: SAVED.connections,
    })
  })

  it('载有高级字段时浅合并到同名对象上', async () => {
    const editor = stubEditor()
    await writeSettingsToConfig(editor, 'dsh-jenkins-panel', { ...SAVED, registry: { ttlDays: 7 } as never })
    expect(editor.edits[0].written.registry).toEqual({ maxPerSession: 200, ttlDays: 7 })
  })

  it('定位不到插件条目 → 抛错（调用方降级）', async () => {
    const editor = stubEditor({ entryName: 'other' })
    await expect(writeSettingsToConfig(editor, 'dsh-jenkins-panel', SAVED)).rejects.toThrow(/未在 profile patch/)
  })

  it('载有工具开关时逐项合并进 Config.tools，保留未编辑字段', async () => {
    const editor = stubEditor()
    await writeSettingsToConfig(editor, 'dsh-jenkins-panel', {
      ...SAVED,
      tools: { build_delete: true, build_artifacts: false },
    })
    expect(editor.edits[0].written.tools).toEqual({ build_delete: true, build_artifacts: false })
  })
})

describe('工具开关的收编与跨入口一致（字段缺席回落 Config）', () => {
  it('文件里 tools 缺席 → 回落 Config.tools，且不写入 Config.tools', async () => {
    const config: SettingsPayload = { ...CONFIG, tools: { build_delete: false } }
    const file = await tempFile(JSON.stringify(SAVED))
    const editor = stubEditor()
    const res = await adoptOrMigrateSaved({ file, config, editor, ownPackageName: 'dsh-jenkins-panel' })
    expect(res.settings.tools).toEqual(config.tools)
    expect(editor.edits[0].written).not.toHaveProperty('tools')
  })

  it('文件里 tools 合法/非法 → 合法写入 Config；非法视为未持久化回落 Config', async () => {
    const config: SettingsPayload = { ...CONFIG, tools: { build_delete: false } }
    const savedTools = { ...SAVED, tools: { build_delete: true } }
    const file = await tempFile(JSON.stringify(savedTools))
    const editor = stubEditor()
    const res = await adoptOrMigrateSaved({ file, config, editor, ownPackageName: 'dsh-jenkins-panel' })
    expect(res.settings.tools).toEqual({ build_delete: true })
    expect(editor.edits[0].written.tools).toEqual({ build_delete: true })

    const bad = await tempFile(JSON.stringify({ ...SAVED, tools: { build_delete: 'yes' } }))
    const fallback = await adoptOrMigrateSaved({ file: bad, config, editor: undefined, ownPackageName: 'dsh-jenkins-panel' })
    expect(fallback.settings.tools).toEqual(config.tools)
  })
})
