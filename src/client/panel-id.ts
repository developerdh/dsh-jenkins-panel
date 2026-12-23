/**
 * Jenkins 面板在宿主中的身份常量（主面板 key / 侧栏入口 id 共用）。
 *
 * 分离成常量模块避免循环依赖：mount、入口图标与快捷键都引用同一 id。
 */
export const JENKINS_PANEL_ID = 'dsh-jenkins-panel'
export const JENKINS_TAB_KIND = 'dsh-jenkins-panel'
export const JENKINS_ENTRY_LABEL = 'Jenkins面板'
/** 侧栏全局面板入口排序：排在官方插件(0)/自动化任务(10)/代码评审(20)/技能库(35)/Jira(40) 之后，More 之前 */
export const JENKINS_ENTRY_ORDER = 50
