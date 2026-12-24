# Proposal

## Why

24 个 `jenkins_*` 工具全部注入模型上下文，其中多数为低频能力（全局历史、产物、结构浏览、工作空间管理等），挤占上下文并扩大误调用面。当前无法按使用场景收敛工具集合。需要把非核心工具改为默认关闭、按需开启，同时保留核心闭环不受影响。

## What Changes

- 工具分为「常驻」与「可选」两类。常驻工具恒注入且不出现在配置中；可选工具在插件配置中逐项提供开关。
- 常驻 11 个：`job_list`、`job_search`、`job_resolve`、`job_info`、`job_params`、`build_trigger`、`build_status`、`build_info`、`build_log`、`build_history`、`queue_list`。
- 可选 13 个：默认开 4 个（`build_retry`、`build_cancel`、`queue_cancel`、`connection_list`），默认关 9 个（`build_history_all`、`build_delete`、`build_artifacts`、`workspace_info`、`workspace_cleanup`、`folder_list`、`view_list`、`view_jobs`、`connection_test`）。
- 配置页新增「AI 工具」折叠块，逐项列出 13 个可选工具，采用草稿 + 显式保存，块头显示已开启数量摘要。
- 每个开关旁提供说明气泡，首行显示工具原名称，次行写明关闭后 AI 无法执行的操作；破坏性工具补写开启后的不可逆后果。
- 开关取值进入插件 Config，保存后经插件重载重建工具注册表；不要求重启 dsh 或 profile。
- 工具描述中指向其它工具的引用保持原样，不做改写。模型看到明确工具名比看到泛化描述更符合预期行为。
- 失败自动分析所依赖的 `build_log` 与 `build_info` 属于常驻集合，分析能力不受开关影响。

## Capabilities

### New Capabilities

- `tool-availability`: 定义工具常驻/可选分层、可选工具的默认开关、配置生效范围，以及关闭工具后对模型可见性与相关能力的影响。

### Modified Capabilities

- `plugin-settings-ui`: 配置页新增「AI 工具」折叠块，扩展字段集、草稿保存范围、说明气泡与多个入口的一致性要求。

## Impact

- 代码：`src/index.ts`（Config 形状与 Schema、工具注册接线）、`src/tools/index.ts`（按开关过滤注册）、`src/client/settings-card.tsx`（新增折叠块与取值读写）、`src/client/api.ts` 与 `src/jenkins/settings.ts`（载荷扩展）、`src/client/jenkins.module.css`（折叠块样式）。
- 测试：`tests/contract.test.ts`（常驻工具恒在、可选工具按开关注册）、客户端纯函数单测（默认值、摘要、脏检测、保存载荷）。
- 文档：`docs/design/architecture.md`、`docs/design/interface-and-data-model.md` §3、`README.md` 配置速览、`CHANGELOG.md`。
- 使用方：升级后默认注入 15 个工具（原 24 个）；曾通过关闭工具所在配置位自定义环境的用户需重新确认开关。
