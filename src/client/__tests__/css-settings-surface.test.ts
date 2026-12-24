/**
 * 设置界面视觉口径回归单测（读 CSS 源码文本，同 `css-menu-surface.test.ts` 手法）
 *
 * 锁死三条约束，避免后续改动悄悄破坏需求：
 * 1. 说明气泡必须 `position: fixed` + 顶层 z-index（否则会被设置面板的滚动容器裁剪或压住）；
 * 2. 折叠块主体/头部存在（两个折叠块的样式地基）；
 * 3. 面板内设置覆盖层必须用容器查询（面板宽度 ≠ 视口宽度，媒体查询在这里不成立）。
 */
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const CSS_URL = new URL('../jenkins.module.css', import.meta.url)

/** 截取某条选择器的声明块（从 `.名字 {` 到配对的 `}`） */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`未找到选择器：${selector}`)
  const end = css.indexOf('}', start)
  return css.slice(start, end)
}

describe('字段说明气泡（不被裁剪 + 不透明浮层）', () => {
  const css = readFileSync(CSS_URL, 'utf8')
  const tooltip = ruleBody(css, '.jenkins_tooltip')

  it('position: fixed（脱离卡片内滚动容器）', () => {
    expect(tooltip).toContain('position: fixed')
  })

  it('顶层 z-index（高于宿主浮层档位）', () => {
    expect(tooltip).toMatch(/z-index:\s*21\d{8}/)
  })

  it('底色用不透明层级令牌（与下拉菜单同口径，绝不退回半透明）', () => {
    expect(tooltip).toContain('background-color: var(--dsw-alias-bg-layer-3, var(--dsh-bg-elev2))')
    expect(tooltip).not.toMatch(/background(-color)?:\s*var\(--dsw-specific-menu/)
  })

  it('箭头分上下两种朝向（翻转后箭头跟着换边）', () => {
    expect(ruleBody(css, '.jenkins_tooltip_top .jenkins_tooltipArrow')).toContain('border-bottom')
    expect(ruleBody(css, '.jenkins_tooltip_bottom .jenkins_tooltipArrow')).toContain('border-top')
  })
})

describe('失败自动分析开关（胶囊轨道 + 圆形滑块）', () => {
  const css = readFileSync(CSS_URL, 'utf8')
  const track = ruleBody(css, '.jenkins_switch')
  const knob = ruleBody(css, '.jenkins_switchKnob')
  // 组合选择器（`.jenkins_switchOn,` + hover 变体）单独截取
  const onRule = (() => {
    const start = css.indexOf('.jenkins_switchOn,')
    return css.slice(start, css.indexOf('}', start) + 1)
  })()

  it('轨道是胶囊（999px 圆角）且尺寸固定 40×22', () => {
    expect(track).toContain('border-radius: 999px')
    expect(track).toContain('width: 40px')
    expect(track).toContain('height: 22px')
    expect(track).toContain('box-sizing: border-box')
  })

  it('开启态用强调色填充轨道（"有颜色" = 开）', () => {
    expect(onRule).toContain('background: var(--dsh-accent)')
    expect(onRule).toContain('border-color: var(--dsh-accent)')
  })

  it('滑块是圆形并在开启态右移 18px（两态位置不同）', () => {
    expect(knob).toContain('border-radius: 50%')
    expect(knob).toContain('left: 1px')
    expect(ruleBody(css, '.jenkins_switchOn .jenkins_switchKnob')).toContain('translateX(18px)')
  })

  it('与标签垂直居中对齐：开关行 align-items: center，按钮 block 排版避开行内基线偏移', () => {
    expect(ruleBody(css, '.jenkins_fieldSwitch')).toContain('align-items: center')
    expect(ruleBody(css, '.jenkins_fieldSwitch > label:not(.jenkins_checkRow)')).toContain('padding-top: 0')
    expect(track).toContain('display: block')
  })
})

describe('折叠块与覆盖层', () => {
  const css = readFileSync(CSS_URL, 'utf8')

  it('纵向/横向结构', () => {
    expect(() => ruleBody(css, '.jenkins_fold')).not.toThrow()
    expect(() => ruleBody(css, '.jenkins_foldToggle')).not.toThrow()
    expect(() => ruleBody(css, '.jenkins_foldBody')).not.toThrow()
  })

  it('折叠块动作行右对齐（保存/放弃贴右，状态提示在按钮左侧）', () => {
    expect(ruleBody(css, '.jenkins_foldOps')).toContain('justify-content: flex-end')
  })

  it('两列字段栅格 + 整行字段', () => {
    expect(ruleBody(css, '.jenkins_fields')).toContain('grid-template-columns: 1fr 1fr')
    expect(ruleBody(css, '.jenkins_fieldWide')).toContain('grid-column: 1 / -1')
  })

  it('面板内覆盖层：绝对定位 + 容器查询（非媒体查询）', () => {
    const sheet = ruleBody(css, '.jenkins_settingsSheet')
    expect(sheet).toContain('position: absolute')
    expect(sheet).toContain('container-type: inline-size')
    expect(css).toContain('@container (max-width: 640px)')
    expect(css).not.toMatch(/@media[^{]*max-width:\s*640px[^{]*\{\s*\.jenkins_settingsSheet/)
  })

  it('AI 工具栅格在设置页保持两列，仅容器极窄（240px）才降单列', () => {
    expect(ruleBody(css, '.jenkins_settingsCard')).toContain('container-type: inline-size')
    expect(() => ruleBody(css, '.jenkins_toolGrid')).not.toThrow()
    expect(css).toContain('@container (max-width: 240px)')
    expect(css).toMatch(/@container \(max-width: 240px\)\s*\{[^}]*\.jenkins_settingsCard \.jenkins_toolGrid/)
    expect(css).toMatch(/@container \(max-width: 240px\)\s*\{[^}]*\.jenkins_settingsSheet \.jenkins_toolGrid/)
    expect(css).not.toMatch(/@container \(max-width: 640px\)\s*\{[^}]*\.jenkins_settingsSheet \.jenkins_fields\s*\{/s)
    expect(css).toMatch(/@container \(max-width: 640px\)\s*\{[^}]*\.jenkins_settingsSheet \.jenkins_fields:not\(\.jenkins_toolGrid\)/)
  })

  it('工具说明气泡按 \n 分行显示工具名与关闭影响', () => {
    expect(ruleBody(css, '.jenkins_tooltip')).toContain('white-space: pre-line')
  })
})
