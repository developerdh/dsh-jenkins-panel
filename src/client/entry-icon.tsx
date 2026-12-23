/**
 * 面板入口（宿主全局侧栏面板列表 `sidebar.panellist` 启动器）
 *
 * 位置：左侧栏全局面板导航列表（与官方插件/插件市场/自动化任务/代码评审/技能库/Jira 同列）。
 * 交互保留原右侧栏形态：`sidebar.panellist` 的 id 必须绑定一个 `main` keyed 页面，因此入口
 * 对应的主页面是一个**启动器**——挂载后立即把中央主栏切回会话（`layout.selectPanel(null)`），
 * 并等右侧栏的屏幕会话恢复后打开右侧栏 Jenkins 页签；面板仍在右侧栏展开，不占会话主区域。
 *
 * 图标：沿用插件原有 Jenkins 官方图标（`JENKINS_ICON_DATA_URL`，与面板头部、开始页卡片同源），
 * 直接作为侧栏面板行的图标子元素渲染，保留品牌识别度。
 *
 * 两个槽均就绪才注册入口：任一槽离开时撤销入口，避免点击无效入口。
 */
import { createElement, useLayoutEffect, type ReactElement } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'

import {
  JENKINS_ENTRY_LABEL,
  JENKINS_ENTRY_ORDER,
  JENKINS_PANEL_ID,
} from './panel-id.js'
import { JENKINS_ICON_DATA_URL } from './jenkins-icon.js'
import { layoutOf } from './layout.js'
import { openJenkinsPanel } from './panel/mount.js'

export interface PanelIconProps {
  /** 侧栏要求边长（宽栏 16 / 窄栏 18） */
  readonly size?: number
  /** 当前面板是否选中（由侧栏注入） */
  readonly active?: boolean
}

/** Jenkins 官方图标（侧栏全局面板列表入口；与面板头部同源） */
export function JenkinsPanelIcon({ size = 19 }: PanelIconProps): ReactElement {
  return createElement('img', {
    src: JENKINS_ICON_DATA_URL,
    width: size,
    height: size,
    alt: '',
    draggable: false,
    className: 'jenkins_panelEntryIcon',
  })
}

/**
 * 注册全局面板入口（主面板 + 侧栏图标）。
 *
 * 两个槽都就绪后才注册 `sidebar.panellist`：主面板未注册时点击入口会触发宿主
 * `layout.selectPanel` 抛错。槽位不可用（如旧版宿主无 `main`/`sidebar.panellist`）
 * 时静默降级为无入口；返回 disposer 逆序撤销。
 */
export function registerPanelEntry(ctx: ClientContext): () => void {
  const slots = ctx.slots as unknown as {
    inject: (name: never, callback: () => () => void) => () => void
    register: (options: never, component: never) => () => void
  }
  let mainReady = false
  let sidebarReady = false
  let disposeEntry: (() => void) | null = null

  const syncEntry = () => {
    if (mainReady && sidebarReady && disposeEntry === null) {
      try {
        disposeEntry = slots.register(
          {
            name: 'sidebar.panellist',
            id: JENKINS_PANEL_ID,
            order: JENKINS_ENTRY_ORDER,
            label: JENKINS_ENTRY_LABEL,
          } as never,
          JenkinsPanelIcon as never,
        )
      } catch {
        console.warn('[dsh-jenkins-panel] sidebar.panellist 槽位注册失败（入口降级为无）')
        disposeEntry = null
      }
      return
    }
    if ((!mainReady || !sidebarReady) && disposeEntry !== null) {
      disposeEntry()
      disposeEntry = null
    }
  }

  let disposeMain: () => void = () => {}
  let disposeSidebarInject: () => void = () => {}
  try {
    disposeMain = slots.inject('main' as never, () => {
      /**
       * 入口主页面：不作为内容页使用，只负责把交互转回右侧栏。
       * 先回到当前会话（恢复 sidebarRight.mounted），待屏幕会话就绪后再打开右侧栏页签；
       * 定时器不随组件卸载清理：切回会话会立即卸载本组件，打开动作必须在卸载后完成。
       */
      function PanelLauncher() {
        useLayoutEffect(() => {
          const layout = layoutOf(ctx)
          try {
            layout?.selectPanel(null)
          } catch {
            // 布局切换失败：仍尝试直接打开右侧栏页签
          }
          let attempts = 0
          const tryOpen = () => {
            attempts += 1
            let mounted: { getSnapshot?: () => unknown } | undefined
            try {
              mounted = ctx.sidebarRight?.mounted
            } catch {
              mounted = undefined
            }
            const sessionReady = mounted === undefined || mounted.getSnapshot?.() !== undefined
            if (sessionReady || attempts > 40) {
              openJenkinsPanel(ctx)
              return
            }
            window.setTimeout(tryOpen, 16)
          }
          window.setTimeout(tryOpen, 0)
        }, [])
        return null
      }
      const dispose = slots.register(
        { name: 'main', key: JENKINS_PANEL_ID } as never,
        PanelLauncher as never,
      )
      mainReady = true
      syncEntry()
      return () => {
        mainReady = false
        syncEntry()
        dispose()
      }
    })
    disposeSidebarInject = slots.inject('sidebar.panellist' as never, () => {
      sidebarReady = true
      syncEntry()
      return () => {
        sidebarReady = false
        syncEntry()
      }
    })
  } catch {
    console.warn('[dsh-jenkins-panel] main 槽位注册失败（入口降级为无）')
  }

  return () => {
    disposeSidebarInject()
    disposeMain()
    if (disposeEntry !== null) {
      disposeEntry()
      disposeEntry = null
    }
  }
}
