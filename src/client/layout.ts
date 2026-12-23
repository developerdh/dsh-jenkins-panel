/**
 * 宿主布局服务的最小读取面（0.3.0 全局主面板切换）。
 *
 * 服务缺席（旧版宿主）/读取抛错时返回 undefined，调用方降级到右侧栏页签路径。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'

export interface LayoutFace {
  selectPanel(id: string | null): void
}

export function layoutOf(ctx: ClientContext): LayoutFace | undefined {
  try {
    const get = (ctx as unknown as { get?: (name: string) => unknown }).get
    const service = typeof get === 'function'
      ? get.call(ctx, 'layout')
      : (ctx as unknown as { layout?: unknown }).layout
    if (service && typeof (service as { selectPanel?: unknown }).selectPanel === 'function') {
      return service as LayoutFace
    }
  } catch {
    // 服务缺席/读取抛错：退回右侧栏页签路径
  }
  return undefined
}
