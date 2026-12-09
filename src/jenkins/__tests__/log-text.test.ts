/**
 * sanitizeLogText 单测（用户报障：面板日志里出现 `\x1b[8mha:////<base64>` 噪声）
 */
import { describe, expect, it } from 'vitest'

import { sanitizeLogText } from '../log-text.js'

const ESC = '\u001b'

describe('sanitizeLogText', () => {
  it('去掉完整 console note（ESC 包裹的 base64 载荷），保留正文与行数', () => {
    const raw = `[2026-12-09T02:52:12.380Z] ${ESC}[8mha:////4CfJ6yFAOWi+7AfR6el6Eq7NplGW3eI++lJy2XZy/G7TAAAAlx+LCAAAAAAAAP9b85aBtbiIQTGjNKU4P08vOT+vOD8${ESC}[0m[Pipeline] cleanWs\n`
    expect(sanitizeLogText(raw)).toBe('[2026-12-09T02:52:12.380Z] [Pipeline] cleanWs\n')
  })

  it('去掉 ESC 已被上游剥离的 note 残片', () => {
    const raw = '[WS-CLEANUP] done [8mha:////4MXyJKTekeM+lcGyO6OpnUYopojcvFe0BFbNiUVk1xNnAAAA=='
    expect(sanitizeLogText(raw)).toBe('[WS-CLEANUP] done ')
  })

  it('去掉 ANSI 颜色/光标序列，正文不变', () => {
    const raw = `${ESC}[1;34m[INFO]${ESC}[0m build ok${ESC}[K\n`
    expect(sanitizeLogText(raw)).toBe('[INFO] build ok\n')
  })

  it('去掉 OSC 8 超链接序列', () => {
    const raw = `${ESC}]8;;http://example.com${ESC}\\click here${ESC}]8;;${ESC}\\`
    expect(sanitizeLogText(raw)).toBe('click here')
  })

  it('不增删换行（分页/行号稳定）', () => {
    const raw = `a${ESC}[8mha:////AAA${ESC}[0mb\nc`
    const out = sanitizeLogText(raw)
    expect(out.split('\n')).toHaveLength(2)
    expect(out).toBe('ab\nc')
  })

  it('空串与无噪声文本原样返回', () => {
    expect(sanitizeLogText('')).toBe('')
    expect(sanitizeLogText('2026-12-09 10:52:12.410 Finished: SUCCESS')).toBe('2026-12-09 10:52:12.410 Finished: SUCCESS')
  })
})
