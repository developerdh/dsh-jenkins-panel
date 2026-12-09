/**
 * 字段说明气泡定位单测（纯函数，node 环境无 DOM）
 *
 * 覆盖 `placeTooltip` 的四个边界：上方放得下 / 上方不足翻转 / 左右贴边夹取 /
 * 视口极矮双向都放不下时的兜底；以及箭头始终落在气泡内。
 */
import { describe, expect, it } from 'vitest'

import { placeTooltip } from '../info-tip.js'

const viewport = { width: 1000, height: 700 }
const tip = { width: 200, height: 40 }

describe('placeTooltip（视口定位）', () => {
  it('上方空间充足 → 放在上方，水平以锚点中心对齐', () => {
    const p = placeTooltip({ top: 300, left: 480, width: 16, height: 16 }, tip, viewport)
    expect(p.side).toBe('top')
    expect(p.top).toBe(300 - 8 - 40)
    expect(p.left).toBe(480 + 8 - 100) // 锚点中心 488 - 半宽 100
    expect(p.arrowLeft).toBe(100)
  })

  it('上方空间不足 → 翻转到下方', () => {
    const p = placeTooltip({ top: 20, left: 480, width: 16, height: 16 }, tip, viewport)
    expect(p.side).toBe('bottom')
    expect(p.top).toBe(20 + 16 + 8)
  })

  it('贴近左/右边缘 → 水平夹取到视口内（不再溢出）', () => {
    const left = placeTooltip({ top: 300, left: 0, width: 16, height: 16 }, tip, viewport)
    expect(left.left).toBe(8)
    const right = placeTooltip({ top: 300, left: 984, width: 16, height: 16 }, tip, viewport)
    expect(right.left).toBe(1000 - 8 - 200)
    // 箭头被限制在气泡内，且避开圆角
    expect(right.arrowLeft).toBeLessThanOrEqual(200 - 12)
    expect(right.arrowLeft).toBeGreaterThanOrEqual(12)
  })

  it('视口极矮、上下都放不下 → 夹取到视口内（仍返回可视坐标）', () => {
    const tiny = { width: 320, height: 60 }
    const p = placeTooltip({ top: 30, left: 100, width: 16, height: 16 }, { width: 200, height: 40 }, tiny)
    expect(p.top).toBeGreaterThanOrEqual(8)
    expect(p.top + 40).toBeLessThanOrEqual(60 - 8 + 0.001)
  })
})
