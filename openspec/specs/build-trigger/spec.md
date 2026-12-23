# build-trigger Specification

## Purpose

定义对话触发或重试 Jenkins 构建时工具的行为与返回契约：触发请求被接受后，工具内部轮询队列项直到确认构建进入执行或出现终止条件，返回状态、构建号与结果说明；不向调用方暴露队列标识。工具说明承载状态语义与后续处理引导，返回结果只承载数据与事实性说明。

## Requirements

### Requirement: 触发结果返回调度状态

`jenkins_build_trigger` 触发请求被 Jenkins 接受后 SHALL 返回 `jobName`（解析后的完整路径）、`connection`（解析后的连接名）、`status` 与 `message`。`status` 取值为 `running`、`timeout`、`not_scheduled`、`unknown`。结果 MUST NOT 包含 `queueId` 或 `queueUrl`。`status` 为 `running` 时结果 SHALL 包含 `buildNumber`（整数）与 `buildUrl`（完整构建页 URL，优先取队列项 `executable.url`，缺失时按连接端点与任务路径拼接）；其余状态 MUST NOT 包含 `buildNumber` 或 `buildUrl`。

#### Scenario: 确认进入执行
- **WHEN** 在连接 `prod` 上触发 `project/deploy` 且队列项已分配执行器
- **THEN** 结果包含 `jobName = project/deploy`、`connection = prod`、`status = running`、`buildNumber` 与 `buildUrl`
- **AND** 结果不包含 `queueId`、`queueUrl`

#### Scenario: 等待超时
- **WHEN** 触发后队列项在等待上限内始终未出现执行器分配
- **THEN** 结果包含 `status = timeout`、`message`（含等待时长与排队原因）
- **AND** 结果不包含 `buildNumber`

#### Scenario: 队列项提前消失
- **WHEN** 轮询期间队列项在执行前失效或被取消
- **THEN** 结果包含 `status = not_scheduled` 与说明队列项消失的 `message`

#### Scenario: 无法确认调度
- **WHEN** 触发响应没有可解析的队列位置，或轮询无法得出确定结论
- **THEN** 结果包含 `status = unknown` 与说明原因的 `message`
- **AND** 调用不因未确认调度而抛错

### Requirement: 任务解析失败正常返回

`jenkins_build_trigger` 与 `jenkins_build_retry` 对任务名解析失败 SHALL 作为正常结果返回而非抛错：未匹配任务返回 `status = not_found` 与 `message`；匹配多个返回 `status = ambiguous`、`candidates`（`JobMatchInfo[]`，最多 10 条）与 `message`。两类结果 SHALL 包含 `connection` 与 `status`，MUST NOT 包含 `jobName`、`buildNumber`（重试仍恒含 `mode`），且 MUST NOT 调用触发接口或写入触发记录。`jobName` 为空或纯空白、连接解析错误、解析阶段 401/403/5xx/网络错误 MUST 保持抛错。

#### Scenario: 未找到任务
- **WHEN** 在连接 `prod` 上以 `jobName = no-such-job` 触发且无匹配任务
- **THEN** 结果包含 `connection = prod`、`status = not_found` 与未找到任务的 `message`
- **AND** 不调用触发接口、不写入触发记录

#### Scenario: 多候选停下询问
- **WHEN** 触发时任务名匹配到多个任务
- **THEN** 结果包含 `status = ambiguous`、`candidates`（最多 10 条）与 `message`
- **AND** 结果不包含 `jobName`、`buildNumber`，不自动选择任一候选

#### Scenario: 空任务名仍抛错
- **WHEN** `jobName` 为空或纯空白
- **THEN** 工具调用以「任务名不能为空」失败，不触发、不写记录

### Requirement: 等待调度确认的轮询语义

触发请求被接受后，工具 SHALL 轮询 `GET /queue/item/{queueId}/api/json` 确认执行器分配：首次轮询在触发后 2 秒执行，之后每 2 秒一次，最多 30 次，最长等待 60 秒。单次请求超时 SHALL 不超过 5 秒且不超过剩余等待预算。观测到 `executable.number` 或进入任一终止分支后 SHALL 立即返回，不等待剩余预算。工具 MUST NOT 等待构建完成。轮询参数以常量声明并集中在轮询函数入参，工具不暴露参数、不新增配置项。

#### Scenario: 首轮即确认
- **WHEN** 触发后第 2 秒的首次轮询即看到队列项带有 `executable.number`
- **THEN** 工具立即返回 `running` 与 `buildNumber`，不继续后续轮询

#### Scenario: 排队中确认
- **WHEN** 前几轮轮询队列项无 `executable`，后续某轮出现 `executable.number`
- **THEN** 工具在该轮立即返回 `running` 与 `buildNumber`

#### Scenario: 轮询截止
- **WHEN** 30 次轮询或 60 秒等待上限到达时队列项仍无 `executable`
- **THEN** 工具返回 `timeout`
- **AND** 不因构建尚未完成而继续等待

### Requirement: 状态判定规则

队列项响应带整数 `executable.number` 时 SHALL 判定为 `running`；请求返回 404 时 SHALL 判定为 `not_scheduled`；轮询截止仍无 `executable` 时 SHALL 判定为 `timeout`；触发响应缺少可解析的队列位置、遇到不可重试错误或等待预算内持续失败时 SHALL 判定为 `unknown`。200 且无 `executable` MUST 视为仍在排队；5xx、网络错误与超时 MUST 在等待预算内继续轮询；401/403 MUST NOT 重试，立即返回 `unknown`。

#### Scenario: 404 判定为未调度
- **WHEN** 轮询队列项返回 404
- **THEN** 工具立即返回 `not_scheduled`

#### Scenario: 瞬时失败继续轮询
- **WHEN** 某轮轮询遇到 5xx 或网络错误且预算未耗尽
- **THEN** 工具在下一轮继续轮询
- **AND** 若预算耗尽仍未成功则返回 `unknown`

#### Scenario: 权限错误不空转
- **WHEN** 轮询遇到 401 或 403
- **THEN** 工具立即返回 `unknown`，不继续轮询

### Requirement: 各状态结果可解释

`timeout` 的 `message` SHALL 包含等待时长与排队原因（Jenkins 返回 `why` 时引用其原文，缺失时说明未给出原因）。`not_scheduled` 的 `message` SHALL 说明队列项在进入执行前消失，可能被取消或队列项失效。`unknown` 的 `message` SHALL 区分缺少队列位置与轮询查询失败，并在查询失败时保留错误原因。所有状态的 `message` MUST NOT 包含凭据文本。

#### Scenario: 超时附带排队原因
- **WHEN** 队列项持续返回 `why = Waiting for next available executor` 直至等待上限
- **THEN** `message` 包含等待时长与该原因原文

### Requirement: 触发结果只承载数据

触发结果 MUST NOT 包含构建参数值，MUST NOT 包含面向模型的行为指令（如「不要重试」「请核对」）；状态语义与后续处理引导只出现在工具说明中。结果 MAY 包含事实性的 `message` 与 `buildNumber`。

#### Scenario: 结果不含参数值
- **WHEN** 触发时使用了带默认值的构建参数
- **THEN** 结果中不出现任何参数名或参数值

#### Scenario: 行为引导不进结果
- **WHEN** 任意一次触发返回
- **THEN** 结果不含操作指令文案，相关引导在工具说明中给出

### Requirement: 重试结果与触发同构

`jenkins_build_retry` SHALL 采用与触发相同的等待语义、状态判定、解析失败结果与字段集合，并恒返回 `mode`：`rebuild` 表示走 `/rebuild`，`parameters` 表示回退为读取上次参数后重新触发；未进入重试路径（解析失败）时 `mode` 取 `rebuild`。

#### Scenario: 重试确认进入执行
- **WHEN** 对 `project/deploy` 执行重试且队列项已分配执行器
- **THEN** 结果包含 `jobName`、`connection`、`status = running`、`buildNumber`、`buildUrl` 与 `mode = rebuild`
- **AND** 结果不包含 `queueId`、`queueUrl`

#### Scenario: 重试解析失败
- **WHEN** 重试的任务名匹配到多个任务
- **THEN** 结果包含 `connection`、`status = ambiguous`、`candidates`、`mode` 与 `message`
- **AND** 不调用重试接口、不写入触发记录

#### Scenario: 回退重触发
- **WHEN** 目标 Jenkins 未安装 Rebuilder 插件，重试回退为读取上次参数后重新触发
- **THEN** `mode = parameters`
- **AND** 其余字段与状态语义与正常重试一致

### Requirement: 触发记录写入规则

触发或重试请求被接受后，工具 SHALL 立即写入状态为 `queued` 的触发记录（取得队列编号时内部记录 `queueId`，不进入工具返回），随后按轮询结果更新：`running` 分支补 `buildNumber` 并推进为 `running`；`timeout` 与 `unknown` 分支保留 `queued` 记录；`not_scheduled` 分支 SHALL 在该记录仍为 `queued` 且无 `buildNumber` 时删除该记录（若已被轮询推进则保留）；解析失败（`not_found`/`ambiguous`）MUST NOT 写入触发记录。状态更新 SHALL 幂等且不回退既有终态。

#### Scenario: 接受即写排队记录
- **WHEN** Jenkins 接受触发请求且轮询尚未结束
- **THEN** 触发记录已存在且状态为 `queued`，包含 `jobName`、`connection` 与内部 `queueId`

#### Scenario: 成功调度写入记录
- **WHEN** 触发返回 `running`
- **THEN** 触发记录包含 `jobName`、`connection`、`buildNumber` 且状态为 `running`

#### Scenario: 未调度移除记录
- **WHEN** 触发返回 `not_scheduled`
- **THEN** 接受请求时创建的记录被删除，最终不保留该记录

#### Scenario: 超时保留记录
- **WHEN** 触发返回 `timeout` 且取得队列编号
- **THEN** 触发记录包含 `queueId` 且状态为 `queued`
- **AND** 工具返回不包含 `queueId`

#### Scenario: 解析失败不写记录
- **WHEN** 触发返回 `not_found` 或 `ambiguous`
- **THEN** 不产生触发记录
