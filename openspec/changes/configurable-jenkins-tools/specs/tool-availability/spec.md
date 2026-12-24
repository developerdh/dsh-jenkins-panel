# Spec Delta

## Purpose

定义 `jenkins_*` 工具对模型可见性的分层规则：核心工具恒注入，其余工具由配置开关决定；描述哪些能力依赖特定工具以及在工具关闭时的行为。

## ADDED Requirements

### Requirement: 工具分为常驻与可选两类

24 个工具中，11 个常驻工具 MUST 无条件注入模型上下文，13 个可选工具 MUST 仅在对应配置开关开启时注入。常驻工具集合固定为 `job_list`、`job_search`、`job_resolve`、`job_info`、`job_params`、`build_trigger`、`build_status`、`build_info`、`build_log`、`build_history`、`queue_list`。可选工具集合固定为 `build_retry`、`build_cancel`、`queue_cancel`、`connection_list`、`build_history_all`、`build_delete`、`build_artifacts`、`workspace_info`、`workspace_cleanup`、`folder_list`、`view_list`、`view_jobs`、`connection_test`。任一工具 MUST NOT 同时属于两类，两类并集 MUST 覆盖全部 24 个工具。

#### Scenario: 默认配置下的工具集合
- **WHEN** 插件以默认配置启动，且未持久化任何工具开关
- **THEN** 模型可见 15 个工具：11 个常驻工具加 4 个默认开启的可选工具（`build_retry`、`build_cancel`、`queue_cancel`、`connection_list`）
- **AND** 9 个默认关闭的可选工具对模型不可见

#### Scenario: 开启一个默认关闭的工具
- **WHEN** 用户开启 `build_artifacts` 并使配置生效
- **THEN** 模型可见工具集合增加 `jenkins_build_artifacts`
- **AND** 其余工具的可见性不变

#### Scenario: 关闭一个默认开启的工具
- **WHEN** 用户关闭 `build_retry` 并使配置生效
- **THEN** 模型可见工具集合移除 `jenkins_build_retry`
- **AND** 该工具在工具注册表中不存在，调用返回工具未找到

#### Scenario: 常驻工具不可关闭
- **WHEN** 用户尝试通过配置关闭任一常驻工具
- **THEN** 配置中不存在该工具的开关
- **AND** 该工具在任意配置下均对模型可见

### Requirement: 可选工具开关的默认值

四个可选工具默认开启：`build_retry`、`build_cancel`、`queue_cancel`、`connection_list`。其余九个可选工具默认关闭：`build_history_all`、`build_delete`、`build_artifacts`、`workspace_info`、`workspace_cleanup`、`folder_list`、`view_list`、`view_jobs`、`connection_test`。默认值 MUST 在配置未提供对应字段时生效，不得把字段缺席视为关闭或报错。

#### Scenario: 配置缺少工具开关字段
- **WHEN** 配置文件或插件配置中不存在工具开关段
- **THEN** 四个默认开启的可选工具仍对模型可见
- **AND** 九个默认关闭的可选工具仍不可见

#### Scenario: 部分字段存在
- **WHEN** 配置只提供 `build_delete = true`，其余开关字段缺席
- **THEN** `jenkins_build_delete` 对模型可见
- **AND** 其余可选工具按各自默认值决定可见性

### Requirement: 开关生效不要求重启宿主

工具开关保存后 MUST 经插件重载使新的工具集合生效，MUST NOT 要求重启 dsh 或重启 profile。重载期间旧的工具注册 MUST 先注销再按新配置注册，避免重复注册。

#### Scenario: 保存后工具集合更新
- **WHEN** 用户开启 `view_list` 并保存配置
- **THEN** 插件重载后模型可见 `jenkins_view_list`
- **AND** 用户未重启 dsh 或 profile

#### Scenario: 反复开关不产生重复工具
- **WHEN** 用户连续开启、关闭、再开启同一工具并逐次保存
- **THEN** 工具注册表中该工具始终最多出现一次

### Requirement: 失败自动分析不受工具开关影响

失败自动分析所依赖的 `jenkins_build_log` 与 `jenkins_build_info` MUST 属于常驻工具集合。分析任务书的生成 MUST NOT 读取工具开关配置，关闭任何可选工具 MUST NOT 使分析任务书失效。

#### Scenario: 全部可选工具关闭时的自动分析
- **WHEN** 用户关闭全部 13 个可选工具，随后发生构建失败
- **THEN** 分析任务书仍引用 `jenkins_build_log` 与 `jenkins_build_info`
- **AND** 这两个工具对模型可见

### Requirement: 工具描述中的交叉引用保持原样

工具描述中指向其它 `jenkins_*` 工具名的引用 MUST 保持原文，MUST NOT 因这些工具变为可关闭而改写为泛化描述。当被引用的工具被关闭时，模型 MUST 收到工具未找到的结果，而不是收到泛化后的自由文本指令。

#### Scenario: 引用工具被关闭
- **WHEN** 用户关闭 `queue_cancel`，模型在 `build_cancel` 描述中读到 `jenkins_queue_cancel` 并尝试调用
- **THEN** 调用返回工具未找到
- **AND** 描述文本仍保留 `jenkins_queue_cancel` 这一明确工具名

#### Scenario: 描述文本不因开关变化
- **WHEN** 用户切换任意工具开关并使配置生效
- **THEN** 全部 24 个工具的描述文本与切换前逐字一致
