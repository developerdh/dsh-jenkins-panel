/**
 * 当前会话跟踪（0.2.0 换源；0.3.0 主面板模式补充回退）
 *
 * 0.2.0：会话层改引用计数 retain 模型，`SessionListState` 删除 `current`，
 * 「屏幕上的会话」的官方出口是 `ctx.sidebarRight.mounted`（主栏为会话 Conversation 时
 * 当前选中的会话 id）。本 hook 的快照源保持它，仍是全插件唯一的会话源单点。
 *
 * 0.3.0：切换到全局主面板（`main` keyed 槽位）时，`sidebarRight.mounted` 会被宿主置为
 * undefined（官方只在 Conversation 为当前主栏时上报屏幕会话）。主面板内的总览/构建详情
 * 仍需当前会话 id（按会话隔离触发记录），因此额外保留「最近一次有效会话 id」：
 * 插件根 effect 持续订阅 mounted 并记忆；主面板挂载时 current 为 undefined 则回退到它。
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'

/** 最近一次有效的屏幕会话 id（主面板打开时 sidebarRight.mounted 为空，回退到此值） */
let lastSessionId: string | undefined

/** 记忆有效会话 id（纯记录；空值不覆盖） */
export function rememberSessionId(id: string | undefined): void {
  if (typeof id === 'string' && id !== '') lastSessionId = id
}

/** 读取最近记忆的会话 id（供单测/调试） */
export function lastRememberedSessionId(): string | undefined {
  return lastSessionId
}

/** 清空记忆（仅单测重置用） */
export function resetRememberedSessionId(): void {
  lastSessionId = undefined
}

/**
 * 根级会话跟踪（index.tsx effect 调用）：订阅 sidebarRight.mounted 并记住有效值。
 * 宿主未提供 sidebarRight 或 mounted 时降级为 no-op；返回 disposer。
 */
export function trackCurrentSession(ctx: ClientContext): () => void {
  let mounted: { getSnapshot: () => string | undefined; subscribe: (fn: () => void) => () => void } | undefined
  try {
    mounted = ctx.sidebarRight?.mounted
  } catch {
    mounted = undefined
  }
  if (!mounted) return () => {}
  const update = () => rememberSessionId(mounted.getSnapshot())
  update()
  return mounted.subscribe(update)
}

/** 读当前会话 id：优先 sidebarRight.mounted；为空时回退最近一次有效会话 */
export function useSessionId(ctx: ClientContext): string | undefined {
  let mounted: { getSnapshot: () => string | undefined; subscribe: (fn: () => void) => () => void } | undefined
  try {
    mounted = ctx.sidebarRight?.mounted
  } catch {
    mounted = undefined
  }
  const subscribe = (onChange: () => void) => (mounted ? mounted.subscribe(onChange) : () => {})
  const getSnapshot = () => (mounted ? mounted.getSnapshot() : undefined)
  const current = useSyncExternalStore(subscribe, getSnapshot)
  // 记忆写入放在提交后的 effect 中：渲染阶段不得产生副作用（可能被丢弃的渲染不得污染回退值）
  useEffect(() => {
    if (current !== undefined) rememberSessionId(current)
  }, [current])
  return current ?? lastSessionId
}
