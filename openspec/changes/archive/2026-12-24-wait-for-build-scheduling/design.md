# Design

## Context

现状与约束（动机见 `proposal.md - Why`）：

- 触发/重试现返回 `{ jobName, displayName, connection, status: 'queued', queueId?, queueUrl? }`，触发即返回。
- Jenkins 队列项接口 `GET /queue/item/{queueId}/api/json`：仍在排队时返回 `blocked`/`why` 等字段而无 `executable`；被 executor 领取、构建创建后带 `executable.number`；项被取消或失效后返回 404。
- `JenkinsClient.getQueueItem` 现捕获所有错误并返回 `undefined`，会把网络/5xx/鉴权错误与「队列项不存在」混为一谈，轮询需要区分。
- 触发记录注册表 `recordTrigger` 已支持 `buildNumber`（有则状态直接记为 `running`）与内部 `queueId`；`not_scheduled` 无对应记录状态。
- 现有 `openspec/specs/build-trigger/spec.md` 的方向与本次相反（立即返回、不轮询、禁止构建号与文案），已按决策改为等待调度确认语义，本变更的 delta 与该版本一致。
- 面板触发联动监听只看工具名与 `isError`，失败自动分析读注册表记录，均不解析触发返回字段。

## Goals / Non-Goals

**Goals:**

- 触发/重试在确认执行器分配后返回，带 `buildNumber`，调用方无需再用 `history`/`info` 判断是否开始执行。
- 执行确认、超时、未调度、无法确认四种结果可区分且有事实性说明；工具说明承载状态语义与后续处理引导。
- 不破坏触发记录注册表、面板轮询与失败自动分析。
- 工具说明统一清理，降低模型误读。

**Non-Goals:**

- 不等待构建完成、不做完成通知。
- 不新增配置项；轮询参数本次以常量落地，仅预留参数化接口。
- 不新增路由、不改面板与注册表数据结构。
- 不改变其他工具的入参/返回契约（仅工具说明调整）。

## Decisions

### 以 `executable.number` 作为唯一执行确认信号

轮询只看 `executable.number` 是否为整数：出现即 `running`；200 无 `executable` 视为仍在排队；404 即 `not_scheduled`。不以 `buildable`、`blocked`、`stuck` 判断——它们只描述排队原因；也不在 `running` 后继续查构建结果。

### 轮询参数集中声明并支持注入

触发后首次轮询在 2 秒，之后每 2 秒一次，最多 30 次、最长等待 60 秒（含单次请求耗时）；单次请求超时取 `min(5s, 剩余预算)`。任一轮观测到 `executable.number`、404、401/403 或不可重试错误即立即返回，不消耗剩余预算。轮询实现接收 `{ intervalMs, maxAttempts, waitMs }` 入参、默认值取同一组常量，工具层不暴露参数；未来配置化只在接线层注入，不改工具逻辑。

### 四种状态由终止条件唯一映射

| 终止条件 | status | 附加字段 |
|---|---|---|
| `executable.number` 出现 | `running` | `buildNumber` |
| HTTP 404 | `not_scheduled` | — |
| 截止仍无 `executable` | `timeout` | — |
| 无队列位置 / 401/403 / 轮询持续失败耗尽预算 | `unknown` | — |

5xx、网络错误、请求超时在预算内继续轮询；401/403 立即终止为 `unknown`（重试无意义且不空转）。

### 结果字段精简：`why` 并入 `message`

`message` 恒存在且只陈述事实：`timeout` 写等待时长与 `why` 原文（缺失时说明未给出原因）；`not_scheduled` 说明队列项在执行前消失（可能被取消或队列项失效）；`unknown` 区分缺队列位置与查询失败并保留 mapError 文案；`running` 写已确认进入执行的简短说明。不再单设 `why`：消费方是读 JSON 的模型，`message` 已能表达原因，双字段会产生同步与冗余问题。

返回不暴露 `queueId`/`queueUrl`；`buildNumber` 仅在 `running` 存在。`buildNumber` 来自轮询响应，无额外请求，可作为后续 `build_status`/`build_log` 等工具的精确入参，避免并发时取错「最新构建」。

### 队列项查询区分 404 与其它错误

轮询使用新的客户端方法（或调整 `getQueueItem` 语义）：404 返回 `undefined`，其它错误经 `mapError` 抛出。注册表轮询对 `getQueueItem` 的调用位于 try/catch 内，改动不会破坏其行为。

### 触发记录写入规则

- `running`：写入并携带 `buildNumber`（注册表自动记为 `running`）；
- `timeout` / `unknown`：写入；取得队列编号时内部记录 `queueId`（不进工具返回）；`unknown` 缺 `queueId` 时沿用注册表的「最新构建」兜底链路；
- `not_scheduled`：不写入，避免总览留下未进入执行的排队记录。

### 工具说明：全局规则 + 状态语义，不写内部顺序

- 触发/重试说明不写「解析名称 → 现拉参数 → 触发 → 轮询」的内部步骤，只保留行为事实（自动解析任务名与合并默认参数、最长等待 60 秒、不等待完成）。
- 全局规则只在主说明出现一次：触发请求被接受后任何状态都不自动重复触发或重试，确需重试须先核对状态并得到用户确认。
- 分状态只写语义与核对动作；`running` 强调直接汇报，`buildNumber` 供后续用户主动调用状态/日志工具使用。
- 重试说明重复同一组状态语义并保留 `mode` 一行解释；不描述 `/rebuild` 失败回退插件的实现细节。
- 其他工具描述同步优化：`queue_list`/`queue_cancel` 补充 `queueId` 获取与取消引导、`build_status` 优先显式 `buildNumber`、含 `jobName` 工具统一多候选提示、含糊的「返回操作结果」改为列出关键返回字段、去除「见变更记录」「无持久缓存」等实现内幕。

## Risks / Trade-offs

- [触发调用最长阻塞约 60 秒] → 已确认接受；轮询参数预留注入，后续可配短。
- [移除 `queueId` 后无法从触发结果直接取消排队项] → 工具说明引导经 `jenkins_queue_list` 取 id 再 `jenkins_queue_cancel`；面板取消走既有 `build.cancel`（按 `jobName`）。
- [404 无法区分取消、队列项清理与 Jenkins 重启] → `message` 用「队列项在进入执行前消失」的中性表述，工具说明要求先核对再决定是否重试。
- [把网络错误误判为未调度] → 客户端层严格区分 404 与其它错误，测试覆盖。
- [轮询失败返回 `unknown` 时用户误以为触发失败] → 全局规则禁止自动重试，`message` 明确「触发请求已被接受」。
- [调用方仍依赖旧 `status = queued` / `queueId`] → 属破坏性契约变更，同步契约测试、接口文档与 CHANGELOG。

## Migration

无数据迁移。为破坏性工具返回契约变更：发布说明在 CHANGELOG 记录触发/重试返回值与状态枚举变化；现有触发记录中历史 `queued` 数据继续由注册表既有轮询链路处理，无需转换。
