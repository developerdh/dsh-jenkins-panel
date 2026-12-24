# Proposal

## Why

`jenkins_build_trigger` 与 `jenkins_build_retry` 目前在 Jenkins 接受触发请求后立即返回 `status = queued` 与 `queueId`。Agent 无法据此判断构建是否真正进入执行，通常会再调用 `history`、`info` 等工具确认；`queueId` 对模型没有实际用途。改为工具内部确认执行器分配后再返回，并直接给出构建号与明确的状态语义，可消除这次多余的确认轮次。

## What Changes

- **BREAKING** `jenkins_build_trigger` / `jenkins_build_retry` 返回契约改为 `{ jobName, displayName, connection, status, buildNumber?, message }`（重试另恒含 `mode`）：`status` 取值为 `running | timeout | not_scheduled | unknown`；不再返回 `queueId` 与 `queueUrl`；`buildNumber` 仅在 `running` 时返回。
- 触发请求被接受后，工具内部轮询 `GET /queue/item/{queueId}/api/json` 直到确认执行器分配：首次轮询在触发后 2 秒，之后每 2 秒一次，最多 30 次、最长 60 秒；单次请求超时不超过 5 秒且不超过剩余预算；确认或进入终止分支立即返回，不等待构建完成。轮询参数集中声明，预留后续配置化，本次不新增配置项。
- 各状态给出事实性 `message`：`timeout` 含等待时长与排队原因；`not_scheduled` 说明队列项进入执行前消失；`unknown` 区分缺少队列位置与轮询查询失败。
- 状态语义与后续处理引导写入工具说明：全局声明任何状态都不自动重复触发或重试；分状态给出核对方式。
- 触发记录写入规则：`running`（带 `buildNumber`）、`timeout`、`unknown` 写入触发记录，`not_scheduled` 不写入；内部保留的 `queueId` 不进入工具返回。
- 工具描述统一优化：同步触发/重试说明；为 `jenkins_queue_list`、`jenkins_queue_cancel`、`jenkins_build_status` 等补充用法引导；含 `jobName` 的工具统一多候选提示；含糊的「返回操作结果」改为列出关键返回字段；去除实现内幕措辞（如「见变更记录」「无持久缓存」）。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `build-trigger`: 触发/重试改为等待调度确认后返回；新增状态枚举、`buildNumber`、结果说明与触发记录写入规则；移除 `queueId`/`queueUrl` 暴露。

## Impact

- 代码：`src/tools/builds.ts`（触发/重试流程、描述与输出契约）、`src/tools/shared.ts`（轮询助手与状态映射）、`src/jenkins/client.ts`（队列项查询区分 404 与其它错误）、`src/tools/jobs.ts`、`src/tools/ops.ts`（工具描述优化）。
- 契约与测试：`tests/contract.test.ts`、`src/tools/__tests__/builds.test.ts`、`src/tools/__tests__/shared.test.ts`。
- 文档：`docs/design/interface-and-data-model.md` §3 触发/重试契约表、`CHANGELOG.md`。
- 使用方：Agent 不能再从触发结果获知 `queueId`；取消仍在排队的构建需先经 `jenkins_queue_list`。触发工具单次调用最长阻塞约 60 秒。
