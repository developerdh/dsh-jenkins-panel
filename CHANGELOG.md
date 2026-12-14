# 更新日志

本文件记录本项目的所有重要变更，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.2.2-rc.1] - 2026-12-14

### 变更

- 同时支持 dsh 0.2.0-rc.2 与 0.3.0-rc.1；旧版本上的连接方式与配置保持不变。

### 新增

- 右侧栏「开始」页新增 Jenkins 面板入口，位于「浏览器」之下；点开即打开面板，卡片图标与面板左上角一致。
- 入口支持快捷键：桌面应用 `Ctrl+J`（macOS `Cmd+J`）、Web Windows `Ctrl+Alt+J`；键帽显示在开始页卡片上，可在「设置 → 快捷键」改键。
- 插件管理页显示 Jenkins 图标，与侧栏入口及开始页卡片一致。

## [0.2.1-rc.1] - 2026-12-09

### 新增

- 配置界面重构为两个可折叠块：**连接管理**（默认展开）与**高级配置**（默认收起）。
- 高级配置暴露 `analysis.enabled`、`analysis.tailLines`、`registry.maxPerSession`、
  `registry.ttlDays`、`registry.pollIntervalMs` 五项；保存后**立即生效**（重建轮询定时器与
  失败分析 handler），无需重启 profile。
- 侧边栏面板头部新增设置入口，在面板内以覆盖层打开同一份配置，无需跳转宿主设置页；
  窄面板下字段经容器查询降为单列。
- 「分析首拉行数」等字段增加自绘说明气泡（portal + fixed 定位，边界翻转与水平夹取）。

### 变更

- `settings.get` / `settings.update` 扩展承载高级配置，设置页分区与插件管理页配置两个入口
  能力对等。
- 连接表单改为两列栅格（URL 独占整行）；新增/编辑连接时块内只保留表单。
- 删除原「失败自动分析」独立卡片，其开关并入高级配置块。

### 修复

- 面板日志中 `[8mha:////<base64>` 噪声与 ANSI 转义：`progressiveText` 原始流现统一经
  `sanitizeLogText` 清理，与 Jenkins 控制台纯文本视图一致。
- 面板日志时间戳改为按本地时区显示（`[YYYY-MM-DD HH:mm:ss.SSS]`），与 Jenkins 控制台一致；
  展示与「复制」同源。
- 未安装 Rebuilder 插件的 Jenkins 上「重试」必失败并误报「任务名可能是路径」：`/rebuild` 返回
  404 时改为读取上次构建参数、经 `buildWithParameters` 重新触发。

## [0.2.0-rc.1] - 2026-09-30

### 新增

- 适配 DeepSeek Harness 0.2.0（`@deepseek-ai/dsh-* ^0.2.0-rc.2`，不再兼容 0.1.x）。
- 插件管理页配置入口（`plugins.bundle.config` / `plugins.row.config` 槽位），与设置页卡片同源。

### 变更

- 面板迁入 dsh 官方右侧栏，宽度与多页签协调交由官方列几何承担。
- Jenkins 商标与版权合规调整：插件图标改为本地打包并附归属声明，品牌用语修正。

### 修复

- 连接下拉底板样式与面板内滚动容器裁剪问题。

## [0.1.0-rc.1] - 2026-09-16

### 新增

- 首个公开版本：24 个 `jenkins_*` AI 工具（构建触发/状态/日志/历史/产物、任务搜索与解析、
  队列/工作空间/连接测试）、dsh 官方右侧栏面板（总览/任务/构建详情）、连接与 Token 配置卡片、
  构建失败自动分析回推触发会话。
- `v*` tag 触发自动构建与 Release 产物发布。
