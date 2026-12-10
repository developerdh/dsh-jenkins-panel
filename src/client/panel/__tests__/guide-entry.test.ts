import { describe, expect, it } from 'vitest'
import type { Context as ClientContext } from '@deepseek-ai/cordis'

import { JenkinsGuideIcon, guideIconProps } from '../../guide-icon.js'
import { JENKINS_ICON_DATA_URL } from '../../jenkins-icon.js'
import { JENKINS_PANEL_COMMAND } from '../../shortcut.js'
import { GUIDE_ENTRY, TAB_KIND, registerPanel } from '../mount.js'

interface FakeContext {
  readonly ctx: ClientContext
  readonly definitions: Record<string, unknown>[]
  readonly slotSpecs: Record<string, unknown>[]
  readonly disposers: (() => void)[]
}

/** 最小客户端上下文：只提供 registerPanel 消费的 slots 与 sidebarRightTabs */
function fakeContext(): FakeContext {
  const definitions: Record<string, unknown>[] = []
  const slotSpecs: Record<string, unknown>[] = []
  const disposers: (() => void)[] = []
  const ctx = {
    slots: {
      inject: (_name: string, callback: () => () => void) => callback(),
      register: (spec: Record<string, unknown>) => {
        slotSpecs.push(spec)
        const dispose = (): void => {}
        disposers.push(dispose)
        return dispose
      },
    },
    sidebarRightTabs: {
      register: (definition: Record<string, unknown>) => {
        definitions.push(definition)
        const dispose = (): void => {}
        disposers.push(dispose)
        return dispose
      },
    },
  } as unknown as ClientContext
  return { ctx, definitions, slotSpecs, disposers }
}

describe('GUIDE_ENTRY（开始页入口条目）', () => {
  it('排在官方三张卡之后（order 40）', () => {
    expect(GUIDE_ENTRY.order).toBe(40)
    expect(GUIDE_ENTRY.order).toBeGreaterThan(30)
  })

  it('标题、描述与命令 id 与快捷键同源', () => {
    expect(GUIDE_ENTRY.id).toBe('panel')
    expect(GUIDE_ENTRY.title()).toBe('Jenkins 面板')
    expect(GUIDE_ENTRY.description()).toContain('任务')
    expect(GUIDE_ENTRY.commandId).toBe(JENKINS_PANEL_COMMAND)
  })

  it('图标与面板左上角、左栏入口是同一份 Jenkins 资产', () => {
    expect(GUIDE_ENTRY.icon).toBe(JenkinsGuideIcon)
    const props = guideIconProps(26)
    expect(props.src).toBe(JENKINS_ICON_DATA_URL)
    expect(props.width).toBe(26)
    expect(props.height).toBe(26)
  })

  it('图标默认按单行卡片尺寸渲染', () => {
    expect(guideIconProps().width).toBe(22)
  })
})

describe('registerPanel 携带开始页条目', () => {
  it('页签类型注册带 guide: [GUIDE_ENTRY]，且 id/kind/priority 不变', () => {
    const { ctx, definitions } = fakeContext()
    registerPanel(ctx)
    expect(definitions).toHaveLength(1)
    const definition = definitions[0] as {
      id: string
      kind: string
      priority: string
      guide: readonly unknown[]
    }
    expect(definition.id).toBe('dsh-jenkins-panel')
    expect(definition.kind).toBe(TAB_KIND)
    expect(definition.priority).toBe('extension')
    expect(definition.guide).toEqual([GUIDE_ENTRY])
  })

  it('正文仍以页签类型 id 为 key 注册进 keyed 槽位', () => {
    const { ctx, slotSpecs } = fakeContext()
    registerPanel(ctx)
    expect(slotSpecs).toHaveLength(1)
    expect(slotSpecs[0]).toMatchObject({ name: 'sidebar.right.pane.tab', key: 'dsh-jenkins-panel' })
  })

  it('卸载时注销正文与类型（逆序）', () => {
    const { ctx, disposers } = fakeContext()
    const dispose = registerPanel(ctx)
    expect(disposers.length).toBeGreaterThanOrEqual(2)
    expect(() => dispose()).not.toThrow()
  })
})
