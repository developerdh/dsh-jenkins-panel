# Proposal

## Why

配置界面目前只能管理连接：README「配置速览」里承诺可配的 `registry.maxPerSession`、`registry.ttlDays`、`registry.pollIntervalMs`、`analysis.tailLines` 在所有入口都没有输入口，`analysis.enabled` 也只在插件管理页的原生通路（宿主 `form.status === 'ready'`）下才渲染。结果是调失败自动分析的行为只能手改 `cordis.patch.yml` 再重启，而设置页与降级通路下连开关都看不到。

## What Changes

- 配置卡片重构为两个可折叠块：**连接管理**（默认展开）、**高级配置**（默认收起，点击展开）。
- 高级配置暴露 README 已记载的 5 个键：`analysis.enabled`、`analysis.tailLines`、`registry.pollIntervalMs`、`registry.maxPerSession`、`registry.ttlDays`；README 未记载的键（如 `panel.defaultWidth`）**不提供**界面入口。
- 删除现有的「失败自动分析」独立卡片，其开关并入高级配置。
- 表单改为两列栅格（URL 独占整行），并删除页面上不必要的解释性文案，只保留必填标记、单位后缀、校验与结果反馈。
- 新增/编辑连接时，连接管理块内**只保留表单**：其它连接卡片、`＋ 新增连接` 按钮、高级配置块全部隐藏，保存/取消后恢复。
- 数据通路：`settings.get` / `settings.update` 扩展承载高级配置，使**设置页分区**与**插件管理页配置**两个入口都能读写；宿主缺少 `configEditor` 时沿用既有 `settings.json` 兜底语义。
- **保存即生效**：宿主提供运行时重配（按新值重建轮询定时器与失败分析 handler），不需要等插件重载或重启 profile。
- 「分析首拉行数」标签增加 `i` 图标与自绘 tooltip（portal + fixed 定位 + 边界翻转/夹取），不使用浏览器原生 `title` 气泡。
- 侧边栏面板头部右侧新增**设置图标入口**：点击在面板内以覆盖层打开同一份配置界面（连接管理 + 高级配置），无需绕到宿主设置页；覆盖层保留面板头部，关闭后回到原视图；窄面板下字段自动降为单列。
- 面板空态提示改为指向面板内设置入口；面板内设置保存成功后回刷面板数据（连接数量与当前视图）。

## Capabilities

### New Capabilities

- `plugin-settings-ui`: 插件配置界面的分块结构、字段与取值校验、两入口数据通路、保存与生效语义，以及字段说明提示（tooltip）的可访问性约定。

### Modified Capabilities

（无——本仓库此前没有已归档的 capability spec）

## Impact

- **host 半**：`src/index.ts`（`apply()` 读取完整配置 + 运行时重配）、`src/jenkins/settings.ts`（持久化形状与整段写入）、`src/routes.ts`（`settings.get` / `settings.update` 载荷与校验）。
- **client 半**：`src/client/settings-card.tsx`（折叠块、两列布局、草稿保存、表单态显隐、保存成功回调）、新增 `src/client/info-tip.tsx`（tooltip 组件与定位纯函数）、`src/client/panel/panel-host.tsx`（面板头设置入口与面板内覆盖层）、`src/client/api.ts`（设置类型）、`src/client/jenkins.module.css`（折叠块、tooltip、覆盖层与容器查询）。
- **测试**：`src/__tests__/config.test.ts`、`src/__tests__/routes.test.ts`、`src/client/__tests__/settings-card.test.ts`、`src/client/__tests__/plugin-page-config.test.ts` 补充；新增 tooltip 定位纯函数与 CSS 口径断言。
- **文档**：README「插件页配置」一行补充高级配置能力。
- **兼容**：旧 `settings.json`（仅 `defaultConnection` / `connections`）读取时，高级键回落到插件 `Config`，不写回、不误判为“已清空”；`Config` 的 Schemastery 约束本次不改。
- **不影响**：面板、工具、触发记录等既有能力；`panel.defaultWidth` 仍无界面入口。
