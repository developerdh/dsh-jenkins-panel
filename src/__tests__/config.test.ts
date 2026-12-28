/**
 * 配置 Schema 与 apply 双重校验单测
 *
 * 覆盖：assertConnectionNamesUnique（大小写不敏感唯一，重名清单）、Config 默认值、
 * Schema .pattern() 字符集校验（非法字符/超长）、apply() fail-loud（重名抛错且不注册工具）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Readable } from 'node:stream'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply, assertConnectionNamesUnique, Config, type ConfigShape } from '../index.js'
import { DEFAULT_ENABLED_TOOLS, OPTIONAL_TOOLS, toolSwitchesOf } from '../tools/index.js'

const VALID_CONFIG: ConfigShape = {
  defaultConnection: 'prod',
  connections: [
    { name: 'prod', url: 'https://jenkins.example.com', timeout: 30_000 },
    { name: 'test-env_1', url: 'https://test.example.com', username: 'ci', timeout: 30_000 },
  ],
  panel: { defaultWidth: 560 },
  registry: { maxPerSession: 200, ttlDays: 30, pollIntervalMs: 15_000 },
  analysis: { enabled: true, tailLines: 100 },
  tools: toolSwitchesOf(undefined),
}

function mockCtx() {
  return {
    tools: { register: vi.fn() },
    credentials: { resolve: vi.fn(async () => ({ value: 'tok' })) },
    webServer: { register: vi.fn() },
    sessions: { get: vi.fn(() => undefined) },
    effect: vi.fn((fn: () => void) => { fn() }),
    // installSettingsSection 内部 ctx.inject(['settings'], cb)——settings 服务未挂载时静默跳过
    inject: vi.fn(() => () => {}),
  } as unknown as Parameters<typeof apply>[0]
}

describe('assertConnectionNamesUnique（大小写不敏感唯一，fail-loud）', () => {
  it('passes when names are unique (case-sensitive distinct)', () => {
    expect(() =>
      assertConnectionNamesUnique([
        { name: 'prod', url: 'u', timeout: 30_000 },
        { name: 'test', url: 'u', timeout: 30_000 },
      ]),
    ).not.toThrow()
  })

  it('throws with the duplicate list for case-insensitive dupes (prod/Prod)', () => {
    expect(() =>
      assertConnectionNamesUnique([
        { name: 'prod', url: 'u', timeout: 30_000 },
        { name: 'Prod', url: 'u', timeout: 30_000 },
      ]),
    ).toThrow(/大小写不敏感重复/)
  })

  it('lists every duplicate group', () => {
    try {
      assertConnectionNamesUnique([
        { name: 'prod', url: 'u', timeout: 30_000 },
        { name: 'PROD', url: 'u', timeout: 30_000 },
        { name: 'dev', url: 'u', timeout: 30_000 },
        { name: 'Dev', url: 'u', timeout: 30_000 },
        { name: 'DEV', url: 'u', timeout: 30_000 },
      ])
      expect.unreachable()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      expect(message).toContain('[prod / PROD]')
      expect(message).toContain('[dev / Dev / DEV]')
      expect(message).toContain('fail-loud')
    }
  })

  it('passes for empty connections', () => {
    expect(() => assertConnectionNamesUnique([])).not.toThrow()
  })
})

describe('Config（Schemastery Schema：默认值与字符集 pattern）', () => {
  it('fills defaults for all four sections (no token field)', () => {
    const config = Config({} as ConfigShape)
    expect(config.defaultConnection).toBe('default')
    expect(config.connections).toEqual([])
    expect(config.panel.defaultWidth).toBe(560)
    expect(config.registry.maxPerSession).toBe(200)
    expect(config.registry.ttlDays).toBe(30)
    expect(config.registry.pollIntervalMs).toBe(15_000)
    // 失败自动分析：默认开 + 首拉日志 100 行
    expect(config.analysis.enabled).toBe(true)
    expect(config.analysis.tailLines).toBe(100)
    expect('token' in config).toBe(false)
  })

  it('tools 段逐项声明 13 个可选工具默认值（4 开 9 关）', () => {
    const config = Config({} as ConfigShape)
    expect(Object.keys(config.tools).sort()).toEqual([...OPTIONAL_TOOLS].sort())
    expect(config.tools).toEqual(toolSwitchesOf(undefined))
    expect(OPTIONAL_TOOLS.filter((name) => config.tools[name])).toEqual([...DEFAULT_ENABLED_TOOLS])
    expect(Config({ ...VALID_CONFIG, tools: { build_delete: true } } as ConfigShape).tools.build_delete).toBe(true)
  })

  it('fills timeout default and keeps valid names (incl. dash/underscore)', () => {
    const config = Config(VALID_CONFIG)
    expect(config.connections[0].timeout).toBe(30_000)
    expect(config.connections[1].name).toBe('test-env_1')
    expect(config.connections[1].timeout).toBe(30_000)
  })

  it('rejects names with illegal characters (fail-loud via .pattern())', () => {
    expect(() => Config({ ...VALID_CONFIG, connections: [{ name: 'bad name', url: 'u', timeout: 30_000 }] } as ConfigShape)).toThrow()
    expect(() => Config({ ...VALID_CONFIG, connections: [{ name: 'bad:name', url: 'u', timeout: 30_000 }] } as ConfigShape)).toThrow()
    expect(() => Config({ ...VALID_CONFIG, connections: [{ name: '/lead', url: 'u', timeout: 30_000 }] } as ConfigShape)).toThrow()
  })

  it('rejects names exceeding 32 chars', () => {
    const long = 'a'.repeat(33)
    expect(() => Config({ ...VALID_CONFIG, connections: [{ name: long, url: 'u', timeout: 30_000 }] } as ConfigShape)).toThrow()
    // 32 字符边界合法
    expect(() => Config({ ...VALID_CONFIG, connections: [{ name: 'a'.repeat(32), url: 'u', timeout: 30_000 }] } as ConfigShape)).not.toThrow()
  })
})

describe('apply()（双重校验 + 完整接线）', () => {
  let dir: string
  beforeEach(async () => {
    // 隔离 DSH_HOME，避免读到真实环境已持久化的 settings.json 影响校验结果
    dir = await mkdtemp(join(tmpdir(), 'dsh-jenkins-panel-cfg-'))
    vi.stubEnv('DSH_HOME', dir)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('accepts valid config and registers tools + routes', async () => {
    const ctx = mockCtx()
    await expect(apply(ctx, VALID_CONFIG)).resolves.toBeUndefined()
    expect(ctx.tools.register).toHaveBeenCalledTimes(15)
    expect(ctx.webServer.register).toHaveBeenCalled()
  })

  it('旧载荷（无 tools 段）按默认注册 15 个；settings.get 回传工具开关与重载提示', async () => {
    const ctx = mockCtx()
    const legacy = { ...VALID_CONFIG, tools: undefined } as unknown as ConfigShape
    await apply(ctx, legacy)
    expect(ctx.tools.register).toHaveBeenCalledTimes(15)
    const route = (ctx.webServer.register as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      handler: (req: unknown, res: unknown) => Promise<void>
    }
    let payload: Record<string, unknown> = {}
    const res = {
      setHeader() {},
      end(text: string) { payload = JSON.parse(text) as Record<string, unknown> },
    }
    const req = Object.assign(Readable.from([JSON.stringify({})]), { method: 'POST', url: '/jenkins/api/settings.get' })
    await route.handler(req, res)
    expect(payload.ok).toBe(true)
    expect((payload.value as { tools?: unknown }).tools).toEqual(toolSwitchesOf(undefined))
    expect((payload.value as { requiresManualReload?: boolean }).requiresManualReload).toBe(true)
  })

  it('关闭默认开启的工具后按开关裁剪注册集合', async () => {
    const ctx = mockCtx()
    await apply(ctx, { ...VALID_CONFIG, tools: { ...VALID_CONFIG.tools, build_retry: false, connection_list: false } })
    expect(ctx.tools.register).toHaveBeenCalledTimes(13)
  })

  it('fails loud on case-insensitive duplicate names before registering tools', async () => {
    const ctx = mockCtx()
    const dupConfig: ConfigShape = {
      ...VALID_CONFIG,
      connections: [
        { name: 'prod', url: 'u', timeout: 30_000 },
        { name: 'Prod', url: 'u', timeout: 30_000 },
      ],
    }
    await expect(apply(ctx, dupConfig)).rejects.toThrow(/大小写不敏感重复/)
    expect(ctx.tools.register).not.toHaveBeenCalled()
    expect(ctx.webServer.register).not.toHaveBeenCalled()
  })

  it('plugin.restart 等待在途 Config 写入完成后再重启，避免读到旧工具开关', async () => {
    let finishWrite!: () => void
    const writeGate = new Promise<void>((resolve) => { finishWrite = resolve })
    const edit = vi.fn(async () => { await writeGate })
    const restart = vi.fn(async () => {})
    const ctx = mockCtx()
    Object.assign(ctx, {
      configEditor: { entries: () => [{ options: { name: 'dsh-jenkins-panel' } }], edit },
      fiber: { restart },
    })
    await apply(ctx, VALID_CONFIG)
    const route = (ctx.webServer.register as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      handler: (req: unknown, res: unknown) => Promise<void>
    }
    const call = async (method: string, body: Record<string, unknown>) => {
      let payload: Record<string, unknown> = {}
      const res = { setHeader() {}, end(text: string) { payload = JSON.parse(text) as Record<string, unknown> } }
      const req = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST', url: `/jenkins/api/${method}` })
      await route.handler(req, res)
      return payload
    }
    expect((await call('settings.update', {
      defaultConnection: 'prod',
      connections: [{ name: 'prod', url: 'u', timeout: 30_000 }],
      tools: { build_delete: true },
    })).ok).toBe(true)
    expect(edit).toHaveBeenCalledTimes(1)
    expect((await call('plugin.restart', {})).ok).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(restart).not.toHaveBeenCalled()
    finishWrite()
    await vi.waitFor(() => expect(restart).toHaveBeenCalledTimes(1), { timeout: 1000 })
  })
})
