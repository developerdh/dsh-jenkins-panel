# action-result Specification

## Purpose

定义取消构建、删除构建、清空工作空间与连接测试这些动作类工具的结果契约：结果必须回显解析后的作用对象身份（任务完整路径、显示名、连接名、构建号或端点），使调用方可以直接汇报，并在后续调用中复用同一标识。

## Requirements

### Requirement: 取消构建回显作用对象

`jenkins_build_cancel` 成功请求停止构建后 SHALL 返回 `ok`、`jobName`（解析后的完整路径）、`displayName`、`connection`（解析后的连接名）、`buildNumber`（实际停止的构建号）与人类可读的 `message`。

#### Scenario: 停止指定构建
- **WHEN** 在连接 `prod` 上停止 `deploy` 的第 12 号构建
- **THEN** 结果包含 `jobName` 为解析后的完整路径、`displayName`、`connection = prod`、`buildNumber = 12`、`ok = true`
- **AND** 保留原有 `message`

### Requirement: 删除构建回显作用对象

`jenkins_build_delete` 成功删除构建记录后 SHALL 返回与取消构建相同的一组身份字段：`ok`、`jobName`、`displayName`、`connection`、`buildNumber` 与 `message`。

#### Scenario: 删除指定构建
- **WHEN** 删除 `project/deploy` 的第 12 号构建
- **THEN** 结果包含 `jobName = project/deploy`、`displayName`、`connection`、`buildNumber = 12`
- **AND** 保留原有 `message`

### Requirement: 清空工作空间两个分支都回显作用对象

`jenkins_workspace_cleanup` 在预览与执行两个分支 SHALL 都返回 `jobName`、`displayName` 与 `connection`。预览分支保留 `dryRun = true` 与 `info`；执行分支保留 `dryRun = false`、`ok` 与 `message`。

#### Scenario: 预览清理
- **WHEN** 以默认 dry-run 调用清理 `deploy` 的工作空间
- **THEN** 结果包含 `dryRun = true`、`jobName`、`displayName`、`connection` 与 `info`
- **AND** 不执行实际清理

#### Scenario: 执行清理
- **WHEN** 以 `dryRun = false` 调用清理 `deploy` 的工作空间
- **THEN** 结果包含 `dryRun = false`、`ok = true`、`jobName`、`displayName`、`connection` 与 `message`

### Requirement: 连接测试回显连接身份

`jenkins_connection_test` SHALL 在结果中返回 `connection`（解析后的连接名）与 `url`（该连接的端点地址，非敏感信息）。成功时保留 `latencyMs`，失败时保留可读的 `message`。

#### Scenario: 默认连接测试成功
- **WHEN** 省略 `connection` 参数测试连接且请求成功
- **THEN** 结果包含 `ok = true`、解析后的 `connection`、对应 `url` 与 `latencyMs`

#### Scenario: 已知连接测试失败
- **WHEN** 测试某个已配置的连接但请求失败
- **THEN** 结果包含 `ok = false`、该连接的 `connection` 与 `url`
- **AND** 保留失败原因文案
