# Proposal

## Why

对话触发构建有两处结构性低效：

- **名称解析每次都爬整棵任务树**：`resolveJob` 无论输入是什么都会 `getAllJobsRecursive()`，每个文件夹一次串行请求；`trigger` 与随后的 `status`、`log` 各自重复解析同一个名字，一轮对话可能爬树三次。
- **触发结果只有一个队列 id**：`jenkins_build_trigger` 返回 `{ queueId? }`，模型无法汇报"触发了哪个任务、用的哪个连接、现在什么状态"，只能补查历史或状态，有时还会 sleep 等待。
- **动作类工具不回显作用对象**：`build_cancel` / `build_delete` / `workspace_cleanup` / `connection_test` 只回 `ok` 与文案，解析后的任务路径与连接名只存在于字符串里，模型无法机器可读地汇报或衔接下一次调用。

## What Changes

- **完整路径直查**：`jobName` 含 `/` 时先做一次单任务查询；命中即为全名精确解析；仅 404 回退完整解析；403/5xx/网络错误不当作未找到；文件夹不算命中。
- **解析缓存（300 秒）**：同一查询的解析结果在 300 秒内复用；缓存命中后先用单任务查询验证，任务已消失（404）则失效并重新解析。
- **任务树缓存（300 秒）**：完整解析得到的任务树按 Jenkins 端点（连接 URL，去尾斜杠）缓存 300 秒，供指向同一 URL 的后续解析复用；命中时同样验证。
- **触发结果补足事实**：`jenkins_build_trigger` 返回 `jobName`（完整路径）、`displayName`、`connection`、`queueId`、`status`（`queued`），可选 `queueUrl`；不返回构建号、不返回参数值、不返回任何说明性文案。`jenkins_build_retry` 同构并保留 `mode`。
- **动作类工具回显作用对象**：`jenkins_build_cancel`、`jenkins_build_delete`、`jenkins_workspace_cleanup` 在结果中回显解析后的 `jobName`/`displayName`/`connection`（取消与删除另回显 `buildNumber`）；`jenkins_connection_test` 回显 `connection` 与端点 `url`。原有 `ok`/`message`/`dryRun`/`info` 字段保留；`jenkins_queue_cancel` 不回显（queueId 已是唯一身份）。
- **重试路径可判别**：`jenkins_build_retry` 的 `mode` 恒返回，取值 `rebuild`（走 `/rebuild`）或 `parameters`（回退重触发）。
- **工具描述清理**：删除触发/重试描述里"用户要求取消 wait 入口"这类内部决策措辞，只保留行为事实（立即返回、不等待）。
- **不变**：多候选停下询问的红线、错误文案映射、触发记录注册表、面板契约、失败自动分析。

## Capabilities

### New Capabilities

- `job-resolution`: Jenkins 任务名的解析行为——完整路径直查、缓存复用与失效、回退条件、深层路径支持；描述"用户/模型可观察的解析结果与时延语义"，不约束内部实现。
- `build-trigger`: 触发与重试工具的结果契约——返回哪些触发事实、字段可选性、状态语义，以及"结果只承载数据"的边界。
- `action-result`: 取消、删除、清空工作空间、连接测试这些动作类工具的结果契约——回显解析后的作用对象身份，使调用方可直接汇报与衔接。

### Modified Capabilities

（无。`panel-entry` 与 `plugin-settings-ui` 不覆盖本次行为。）

## Impact

- 代码：`src/jenkins/resolver.ts`、`src/jenkins/client.ts`（新增轻量单任务查询）、新增解析/树缓存模块、`src/tools/builds.ts`（触发、重试、取消、删除结果）、`src/tools/ops.ts`（清空工作空间、连接测试结果）、`src/tools/shared.ts`（解析入口接线）、`src/index.ts`（缓存装配）。
- 契约：`docs/design/interface-and-data-model.md` §3 的 `jenkins_build_trigger` / `jenkins_build_retry` / `jenkins_build_cancel` / `jenkins_build_delete` / `jenkins_workspace_cleanup` / `jenkins_connection_test` 返回列；`tests/contract.test.ts` 对拍。
- 测试：解析调用次数、缓存命中与失效、404 回退与非 404 不降级、深层路径、触发结果字段、动作类工具身份回显。
- 无新增配置项、无 host 路由变更、无数据模型变更；缓存 TTL 先以常量 300 秒落地。
