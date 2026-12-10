# panel-entry Specification

## Purpose

定义 Jenkins 面板在宿主右侧栏「开始」页的入口卡片与快捷键行为：卡片出现的位置与点击结果、默认键位、键帽与改键同步、不可用条件下的拒绝语义，以及与官方入口共存时的边界。

## Requirements

### Requirement: 开始页提供 Jenkins 面板入口卡片

右侧栏开始页 SHALL 显示一张 Jenkins 面板入口卡片，位置在官方「浏览器」卡片之后；卡片 MUST 以标题「Jenkins 面板」与一行描述标识自己。点击该卡片 SHALL 打开 Jenkins 页签并让开始页为之让位。

#### Scenario: 开始页显示卡片
- **WHEN** 用户展开右侧栏并停留在开始页
- **THEN** 卡片列表依次为工作区文件、新建终端、浏览器、Jenkins 面板
- **AND** Jenkins 面板卡片显示标题与描述

#### Scenario: 点击卡片打开面板
- **WHEN** 用户点击 Jenkins 面板卡片
- **THEN** 右侧栏显示 Jenkins 页签，开始页不再占据该格

#### Scenario: 官方入口不受影响
- **WHEN** 插件注册了该卡片
- **THEN** 官方三张卡片的标题、顺序、描述与各自快捷键保持不变

### Requirement: 快捷键的默认键位

入口命令 SHALL 提供以下默认键位：桌面三平台为 `primary + J`；Web Windows 为 `primary + alt + J`；Web macOS 与 Web Linux MUST NOT 设默认键位。

#### Scenario: 桌面按默认键打开
- **WHEN** 用户在桌面应用内按下 `Ctrl+J`（macOS 为 `Cmd+J`）且存在可见会话
- **THEN** 右侧栏打开 Jenkins 页签

#### Scenario: Web Windows 按默认键打开
- **WHEN** 用户在以 Web 形态运行的 Windows 浏览器内按下 `Ctrl+Alt+J`
- **THEN** 右侧栏打开 Jenkins 页签

#### Scenario: Web 未绑定默认键
- **WHEN** 用户在 Web macOS 或 Web Linux 形态下查看开始页卡片
- **THEN** 卡片不显示键帽，按键不会打开面板

### Requirement: 键帽与改键同步

卡片 SHALL 显示当前生效的键位提示；用户调整该命令的键位后，卡片键帽 MUST 随新的生效键位更新，无需重载插件。

#### Scenario: 卡片显示生效键位
- **WHEN** 入口命令存在生效绑定
- **THEN** 卡片右侧显示对应键帽

#### Scenario: 改键后键帽更新
- **WHEN** 用户在快捷键设置中为入口命令绑定新组合
- **THEN** 开始页卡片的键帽变为新组合

#### Scenario: 清除绑定后不再显示键帽
- **WHEN** 用户清除入口命令的绑定
- **THEN** 卡片不再显示键帽

### Requirement: 快捷键的不可用条件

在快捷键不可用或输入应被其它处理者消费的情形下，入口命令 MUST NOT 打开面板。

#### Scenario: 无可见会话
- **WHEN** 用户按下默认键但宿主没有可见会话
- **THEN** 右侧栏不打开 Jenkins 页签

#### Scenario: 模态界面打开
- **WHEN** 设置等模态界面处于打开状态且用户按下默认键
- **THEN** 不要打开 Jenkins 页签

### Requirement: 快捷键服务缺席时降级

宿主未提供快捷键服务时，插件 MUST 保持开始页卡片可见且可点击，并且不因快捷键注册失败而放弃页签注册。

#### Scenario: 无快捷键服务
- **WHEN** 宿主未提供快捷键服务
- **THEN** 开始页卡片照常显示与打开面板
- **AND** 卡片不显示键帽

### Requirement: 既有打开路径保持有效

入口卡片与快捷键 SHALL 与既有打开路径并存：左栏底部的面板入口与构建结果触发的自动打开 MUST 继续有效。

#### Scenario: 左栏入口仍可用
- **WHEN** 用户点击左栏底部的 Jenkins 入口
- **THEN** 右侧栏打开 Jenkins 页签
