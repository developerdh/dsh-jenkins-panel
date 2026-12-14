# build-trigger Specification

## Purpose

定义对话触发 Jenkins 构建时，触发与重试工具返回给调用方的事实集合：包含哪些任务与队列信息、哪些字段可缺失、状态语义，以及结果只承载数据、不承载行为指令的边界。

## Requirements

### Requirement: 触发成功返回完整触发事实

`jenkins_build_trigger` 成功触发后 SHALL 返回解析后的完整路径（`jobName`）、显示名（`displayName`）、解析后的连接名（`connection`）与状态（`status`，取值为 `queued`）。队列编号（`queueId`）与队列地址（`queueUrl`）为可选字段，Jenkins 未返回队列位置时允许缺失。

#### Scenario: 正常触发
- **WHEN** 在连接 `prod` 上成功触发 `project/deploy`
- **THEN** 结果包含 `jobName = project/deploy`、`displayName`、`connection = prod`、`status = queued`
- **AND** 结果包含队列编号

#### Scenario: 未取得队列位置
- **WHEN** 触发成功但响应中没有可解析的队列位置
- **THEN** 结果仍包含完整路径、显示名、连接与状态
- **AND** 队列编号与队列地址缺失，调用不因此失败

### Requirement: 触发结果只承载数据

触发结果 MUST NOT 包含构建参数值、构建号，也不包含任何面向模型的行为指令或说明性文案。参数与构建号分别由任务参数、构建状态工具按需获取。

#### Scenario: 结果不含参数值
- **WHEN** 触发时使用了带默认值的构建参数
- **THEN** 结果中不出现任何参数名或参数值
- **AND** 调用方可另行查询任务参数

#### Scenario: 结果不含指令文案
- **WHEN** 任意一次成功触发
- **THEN** 结果只包含数据字段
- **AND** 不包含"不要等待""请汇报"之类的操作说明

### Requirement: 重试结果与触发同构

`jenkins_build_retry` 成功重试后 SHALL 返回与触发相同的字段集合。`mode` MUST 恒出现：`rebuild` 表示走 `/rebuild`，`parameters` 表示回退为读取上次参数后重新触发。

#### Scenario: 重试成功
- **WHEN** 对 `project/deploy` 执行重试且 Jenkins 支持 `/rebuild`
- **THEN** 结果包含 `jobName`、`displayName`、`connection`、`status`、`mode = rebuild`
- **AND** 队列编号在可取时一并返回

#### Scenario: 回退重触发
- **WHEN** 目标 Jenkins 未安装 Rebuilder 插件，重试回退为读取上次参数后重新触发
- **THEN** 结果包含 `mode = parameters`
- **AND** 其余字段与正常重试一致

### Requirement: 触发与重试立即返回

`jenkins_build_trigger` 与 `jenkins_build_retry` MUST 在触发请求被 Jenkins 接受后立即返回，不等待构建完成，也不轮询构建状态。

#### Scenario: 构建未完成即返回
- **WHEN** 触发一个需要数分钟完成的构建
- **THEN** 工具在触发被接受后立即返回
- **AND** 不因构建仍在进行而继续等待
