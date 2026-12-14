# dsh-compatibility Specification

## Purpose

定义插件对 DSH 运行时版本的声明范围，以及在受支持版本上的安装、加载与核心功能可用性。该能力只约束版本兼容边界，不改变面板入口与配置界面已有行为。

## Requirements

### Requirement: 声明支持两个 DSH 版本

插件包元数据 SHALL 声明对 DSH 0.2.0-rc.2 与 0.3.0-rc.1 的支持，且不得声明会收窄该范围的 `engines.dsh`。

#### Scenario: 两个目标版本均落在声明范围内

- **WHEN** 兼容性检查以 DSH 0.2.0-rc.2 或 0.3.0-rc.1 作为运行时版本读取插件元数据
- **THEN** 版本要求判定为通过
- **AND** 不需要用户授予版本豁免

#### Scenario: 不在目标集合中的版本不被误纳

- **WHEN** 兼容性检查以 DSH 0.3.0-alpha.1 或 0.4.0-rc.1 作为运行时版本读取插件元数据
- **THEN** 版本要求判定为不通过

### Requirement: 两个版本上均可安装与加载

插件 SHALL 在 DSH 0.2.0-rc.2 与 0.3.0-rc.1 上完成安装并成功加载 host 与 client 两半，不因兼容性闸门或宿主 API 差异而失败。

#### Scenario: 在 0.2 上启动

- **WHEN** 在 DSH 0.2.0-rc.2 的 profile 中安装插件并启动
- **THEN** 插件被加载且工具与面板路由完成注册

#### Scenario: 在 0.3 上启动

- **WHEN** 在 DSH 0.3.0-rc.1 的 profile 中安装插件并启动
- **THEN** 插件被加载且工具与面板路由完成注册
- **AND** 启动过程不出现兼容性拒绝或 client 模块解析失败

### Requirement: 两个版本上核心能力保持可用

在两个受支持版本上，插件 MUST 保持既有工具、面板入口、配置读写与失败分析能力可用，且行为与既有能力规格一致。

#### Scenario: 0.3 上打开面板并读写配置

- **WHEN** 用户在 DSH 0.3.0-rc.1 中打开 Jenkins 面板并通过配置界面保存连接
- **THEN** 面板显示保存后的连接
- **AND** 配置读写结果与该能力在 0.2 上一致

#### Scenario: 0.3 上执行只读工具

- **WHEN** 用户在 DSH 0.3.0-rc.1 中调用 `jenkins_job_list`
- **THEN** 工具返回任务列表
- **AND** 返回结构与既有工具契约一致
