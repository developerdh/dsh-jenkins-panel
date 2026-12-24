/**
 * 字段说明气泡（自绘，不用浏览器原生 title）
 *
 * 为什么必须自绘 + portal：
 * - 原生 `title` 样式不可控（用户明确不要系统默认样式），也无法控制位置；
 * - 设置卡片处在设置面板的滚动容器里，**任何在卡片内部绝对定位的气泡都会被祖先
 *   `overflow: auto/hidden` 裁剪**，CSS 伪元素同样躲不过；
 * - 因此气泡经 `createPortal` 挂到 `document.body`（脱离祖先裁剪），再用
 *   `position: fixed` + `getBoundingClientRect()` 计算坐标；视口边缘由 `placeTooltip`
 *   负责翻转（上下）与夹取（左右）。
 *
 * 定位算法抽成纯函数 `placeTooltip()`：单测在 node 环境跑（无 jsdom），
 * 只覆盖几何计算，不需要 DOM。
 *
 * 交互：悬停/聚焦显示，移出/失焦/`Esc` 关闭；滚动与窗口尺寸变化时重算位置。
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/** 锚点矩形（`getBoundingClientRect()` 的必要子集，便于纯函数单测） */
export interface AnchorRect {
  top: number
  left: number
  width: number
  height: number
}

/** 气泡尺寸 */
export interface Size {
  width: number
  height: number
}

/** 视口尺寸 */
export interface ViewportSize {
  width: number
  height: number
}

/** 气泡位置：`top/left` 为视口坐标（配合 position: fixed）；箭头相对气泡左边缘 */
export interface TooltipPlacement {
  top: number
  left: number
  side: 'top' | 'bottom'
  arrowLeft: number
}

/** 箭头距气泡左右边缘的最小留白（避免箭头顶到圆角） */
const ARROW_INSET = 12

/**
 * 计算气泡位置（纯函数）：
 * 1. 默认放锚点上方；上方空间不足 → 翻到下方；
 * 2. 下方也放不下（视口极矮）→ 夹取到视口内，仍保持 `side` 用于箭头方向；
 * 3. 水平以锚点中心对齐，再夹取到 `[margin, 视口宽 - margin - 气泡宽]`；
 * 4. 箭头在气泡内跟随锚点中心，但避开圆角（`ARROW_INSET`）。
 */
export function placeTooltip(
  anchor: AnchorRect,
  tip: Size,
  viewport: ViewportSize,
  options: { gap?: number; margin?: number } = {},
): TooltipPlacement {
  const gap = options.gap ?? 8
  const margin = options.margin ?? 8
  const anchorCenterX = anchor.left + anchor.width / 2

  let side: 'top' | 'bottom' = 'top'
  let top = anchor.top - gap - tip.height
  if (top < margin) {
    side = 'bottom'
    top = anchor.top + anchor.height + gap
  }
  // 极端窄高视口：两个方向都放不下时夹取，至少保证内容在视口内
  if (top + tip.height > viewport.height - margin) {
    top = Math.max(margin, viewport.height - margin - tip.height)
  }

  const maxLeft = Math.max(margin, viewport.width - margin - tip.width)
  const left = Math.min(Math.max(margin, anchorCenterX - tip.width / 2), maxLeft)
  const arrowLeft = Math.min(
    Math.max(ARROW_INSET, anchorCenterX - left),
    Math.max(ARROW_INSET, tip.width - ARROW_INSET),
  )

  return { top, left, side, arrowLeft }
}

export interface InfoTipProps {
  /** 气泡文案（纯文本，不解析 HTML；`\n` 换行） */
  text: string
  /** 图标的无障碍名称 */
  label?: string
}

/**
 * 说明图标 + 气泡。图标可 Tab 聚焦（`aria-describedby` 指向气泡，`role="tooltip"`），
 * 键盘用户同样能读到说明。
 */
export function InfoTip({ text, label = '字段说明' }: InfoTipProps) {
  const id = useId()
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState<TooltipPlacement | null>(null)

  /** 重新量锚点/气泡并算位置（滚动、resize、首次渲染都走这里） */
  const place = () => {
    const anchorEl = buttonRef.current
    const tipEl = tipRef.current
    if (!anchorEl || !tipEl) return
    const anchor = anchorEl.getBoundingClientRect()
    const tip = tipEl.getBoundingClientRect()
    setPlacement(
      placeTooltip(
        { top: anchor.top, left: anchor.left, width: anchor.width, height: anchor.height },
        { width: tip.width, height: tip.height },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    )
  }

  // 先渲染（透明）→ 量尺寸 → 定位，避免首帧闪到左上角
  useLayoutEffect(() => {
    if (open) place()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onScrollOrResize = () => place()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    // capture：设置面板内部滚动不会冒泡到 window，必须捕获阶段监听
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // 关闭时清掉位置，下次打开重新测量（面板宽度可能已变）
  useEffect(() => {
    if (!open) setPlacement(null)
  }, [open])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="jenkins_infoTip"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        {/* 用 SVG 画「i」而不是文字：字符按基线排版会落在圆环下半部（看着像底部对齐），
            SVG 由 flex 精确居中，不受字体度量影响。 */}
        <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" focusable="false">
          <circle cx="4" cy="1.6" r="1.05" fill="currentColor" />
          <rect x="3.25" y="3.5" width="1.5" height="4" rx="0.75" fill="currentColor" />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={tipRef}
            id={id}
            role="tooltip"
            className={`jenkins_tooltip jenkins_tooltip_${placement?.side ?? 'top'}`}
            style={placement ? { top: placement.top, left: placement.left } : { top: 0, left: 0, opacity: 0 }}
          >
            {text}
            <span
              className="jenkins_tooltipArrow"
              style={placement ? { left: placement.arrowLeft } : undefined}
              aria-hidden="true"
            />
          </div>,
          document.body,
        )}
    </>
  )
}
