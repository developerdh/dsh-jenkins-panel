/**
 * 开始页入口卡片的图标（与面板左上角、左栏入口同一份 Jenkins 图标资产）
 *
 * 为什么单独成组件：开始页 guide 条目的 `icon` 是组件（`ComponentType<IconProps>`），
 * 由开始页按卡片密度传入 `size`（单行 22 / 双行 26）与 `className`；这里只把
 * `JENKINS_ICON_DATA_URL` 渲染成同尺寸 `<img>`，与面板头部/入口图标视觉一致，
 * 不引入官方 primitives 包（本仓库不依赖它），只消费 size/className 两个字段。
 */
import type { ReactElement } from 'react'

import { JENKINS_ICON_DATA_URL } from './jenkins-icon.js'

/** 开始页图标组件的最小 props（官方 `IconProps` 的子集） */
export interface GuideIconProps {
  /** 方形边长（像素）；开始页按卡片密度传入 */
  readonly size?: number
  /** 附加类名；开始页对自定义图标默认不传 */
  readonly className?: string
}

/** 图标元素属性（纯函数，供单测断言尺寸与资产来源） */
export function guideIconProps(size = 22, className?: string): {
  readonly src: string
  readonly alt: string
  readonly className: string | undefined
  readonly width: number
  readonly height: number
  readonly draggable: false
} {
  return { src: JENKINS_ICON_DATA_URL, alt: '', className, width: size, height: size, draggable: false }
}

/** Jenkins 图标（开始页入口卡片用） */
export function JenkinsGuideIcon({ size, className }: GuideIconProps): ReactElement {
  return <img {...guideIconProps(size, className)} />
}
