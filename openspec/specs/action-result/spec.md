# action-result Specification

## Purpose

定义取消构建、删除构建、清空工作空间与连接测试这些动作类工具的结果契约：结果必须回显解析后的作用对象身份（任务完整路径、连接名、构建号或端点），使调用方可以直接汇报，并在后续调用中复用同一标识。

## Requirements

### Requirement: 取消构建等待停止结果并回显作用对象

`jenkins_build_cancel` 提交停止请求后 SHALL 轮询构建状态直至停止生效或到达等待上限（与触发同一节奏：首次 2 秒、间隔 2 秒、最多 30 次、最长 60 秒，单次请求超时不超过 5 秒且不超过剩余预算），并返回 `status`、`jobName`（解析后的完整路径）、`connection`（解析后的连接名）、`buildNumber`（实际停止的构建号）与 `message`。`status` 取值：`canceled`（构建 `building=false` 且终态为 `ABORTED`）、`finished`（停止生效前已自行结束，`building=false` 并附带 `result`）、`timeout`（等待上限内仍运行）、`unknown`（停止请求已接受但查询构建状态失败，或构建已不存在（404））。结果 MUST NOT 包含 `ok` 或 `displayName`；`result` 仅 `finished` 时返回。确认 `canceled` 或 `finished` 后 SHALL 按 `connection + jobName + buildNumber` 同步对应触发记录（存在时）：`canceled` 记为 `aborted`，`finished` 按 `result` 映射状态；无匹配记录不影响返回。

#### Scenario: 停止指定构建
- **WHEN** 在连接 `prod` 上停止 `deploy` 的第 12 号构建且构建终态为 `ABORTED`
- **THEN** 结果包含 `status = canceled`、`jobName` 为解析后的完整路径、`connection = prod`、`buildNumber = 12` 与 `message`

#### Scenario: 停止生效前构建已结束
- **WHEN** 提交停止请求后构建在生效前以 `SUCCESS` 结束
- **THEN** 结果包含 `status = finished`、`result = SUCCESS` 与身份字段

#### Scenario: 等待上限内仍未停止
- **WHEN** 等待上限到达时构建仍在运行
- **THEN** 结果包含 `status = timeout` 与说明尚未停止的 `message`
- **AND** 结果不包含 `result`

#### Scenario: 同步触发记录
- **WHEN** 取消 `project/deploy` 第 12 号构建并确认 `ABORTED`，且总览存在该构建的触发记录
- **THEN** 该记录状态更新为 `aborted` 并记录 `rawResult = ABORTED`

### Requirement: 删除构建回显作用对象

`jenkins_build_delete` 成功删除构建记录后 SHALL 返回 `ok`、`jobName`、`connection`、`buildNumber` 与 `message`。删除成功后 SHALL 移除匹配的触发记录（`connection + jobName + buildNumber`，存在时）；结果 MUST NOT 包含 `displayName`。

#### Scenario: 删除指定构建
- **WHEN** 删除 `project/deploy` 的第 12 号构建
- **THEN** 结果包含 `jobName = project/deploy`、`ok = true`、`connection`、`buildNumber = 12`
- **AND** 保留原有 `message`

### Requirement: 清空工作空间两个分支都回显作用对象

`jenkins_workspace_cleanup` 在预览与执行两个分支 SHALL 都返回 `jobName` 与 `connection`，MUST NOT 包含 `displayName`。预览分支保留 `dryRun = true` 与 `info`；执行分支保留 `dryRun = false`、`ok` 与 `message`。

#### Scenario: 预览清理
- **WHEN** 以默认 dry-run 调用清理 `deploy` 的工作空间
- **THEN** 结果包含 `dryRun = true`、`jobName`、`connection` 与 `info`
- **AND** 不执行实际清理

#### Scenario: 执行清理
- **WHEN** 以 `dryRun = false` 调用清理 `deploy` 的工作空间
- **THEN** 结果包含 `dryRun = false`、`ok = true`、`jobName`、`connection` 与 `message`

### Requirement: 连接测试回显连接身份

`jenkins_connection_test` SHALL 在结果中返回 `connection`（解析后的连接名）与 `url`（该连接的端点地址，非敏感信息）。成功时保留 `latencyMs`，失败时保留可读的 `message`。

#### Scenario: 默认连接测试成功
- **WHEN** 省略 `connection` 参数测试连接且请求成功
- **THEN** 结果包含 `ok = true`、解析后的 `connection`、对应 `url` 与 `latencyMs`

#### Scenario: 已知连接测试失败
- **WHEN** 测试某个已配置的连接但请求失败
- **THEN** 结果包含 `ok = false`、该连接的 `connection` 与 `url`
- **AND** 保留失败原因文案
