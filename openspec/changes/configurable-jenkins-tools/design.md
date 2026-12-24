# Design

## Context

`registerJenkinsTools` 当前把 `defineJobTools` / `defineBuildTools` / `defineOpsTools` 的全部结果一次性注册到 `ctx.tools`，注册动作收在单个 `ctx.effect` 中，卸载时逆序调用 disposer。配置页由 `SettingsCard` 承载，通过 `settings.section` 与插件页 slot 注入；保存依宿主是否提供 `configForm` 走两条通路（原生整段 `mutate` / 自建 `settings.update` 路由），两条通路最终都落到插件 Config（profile patch）。任意 Config 写入会触发 Loader reconcile，使插件重新 `apply`。

工具开关必须进入插件 Config，而非仅存于 `settings.json`：工具注册发生在 `apply()` 阶段，只有 Config 能让新进程与重载后的实例读到同一份开关。Config 的持久化已由 `adoptOrMigrateSaved` / `writeSettingsToConfig` 统一处理，本次扩展其载荷形状即可。

## Goals / Non-Goals

**Goals:**
- 工具集合按开关裁剪，关闭的工具从注册表中彻底消失。
- 开关配置与现有高级配置共用一次保存、同一份数据通路。
- 常驻工具与失败分析依赖不随开关变化。
- 关闭工具后的影响与工具原名在配置页就地说明。

**Non-Goals:**
- 不改写任何工具描述文本，包括指向其它工具的交叉引用。
- 不新增运行时热替换工具的通道；工具集合变化仍经插件重载。
- 不改变 `/jenkins/api/*` 路由与面板可见能力；面板功能与工具开关无关。
- 不引入工具分组预设、白名单字符串或按连接粒度的开关。

## Decisions

### 1. 常量清单 + 布尔开关，而非动态字符串列表

在 `src/tools/index.ts` 导出 `REQUIRED_TOOLS` 与 `OPTIONAL_TOOLS` 两个只读清单，Config 中为每个可选工具声明一个布尔字段。注册时按清单过滤 `define*Tools` 的结果。

- 备选：让用户在配置里填工具名列表。否决——配置页无法为每个工具单独提供说明气泡，也无法表达默认值与中文名，且非法工具名需要额外校验。
- 备选：Config 存 `disabledTools: string[]`。否决——字段缺席与空数组的语义容易混淆，且无法逐项给出默认值。

### 2. 过滤发生在注册层，不改 `define*Tools`

`defineJobTools` / `defineBuildTools` / `defineOpsTools` 继续返回各自全部工具；`registerJenkinsTools` 接收开关集合，过滤后再注册。

- 理由：契约测试直接对 `define*Tools` 的返回做 24 项对拍，过滤放在注册层可保持该测试不变；定义在业务层与注册开关解耦。
- 备选：在每个 `define*Tools` 内部按开关 return。否决——需要把 Config 透传进三个工厂，测试面被动扩大。

### 3. 常驻工具不在 Config 中出现

Config 的 `tools` 段只声明 13 个可选工具字段。常驻工具完全由代码常量决定，配置页也不渲染它们。

- 理由：避免用户关闭常驻工具导致失败分析或触发闭环失效；配置页无需为不可改项提供控件。
- 备选：常驻工具也声明字段但设为只读。否决——增加配置体积且语义误导。

### 4. 默认值由 Schema 承担，客户端只读镜像

13 个字段的默认值在 host `Config` Schema 中声明（4 个 `true`、9 个 `false`）。`SettingsPayload` 与 `JenkinsSettings` 增加同形可选字段；解析时字段缺席回落到默认值，不视为关闭。客户端 `advancedOfSection` 的同类逻辑扩展为读取工具开关，默认值常量与 host 保持一致。

- 理由：启动期 `apply()` 只读 Config，默认值必须在 Schema 层生效；客户端默认值仅用于首次渲染，不参与判定。
- 风险：两处默认值漂移。缓解：由单测对拍 Schema 默认与客户端常量。

### 5. 工具开关与高级配置共用一次保存

`sectionSetOp` 与 `settingsPayloadOf` 的入参扩展为同时携带高级配置与工具开关；块级动作行只保留一组「保存 / 放弃修改」。

- 理由：UI 规范 §5 要求多字段配置草稿式保存、单次写入；两个区块各自保存会产生两次插件重载。
- 备选：AI 工具块独立保存。否决——两次写入触发两次重载，且「未保存」状态分散在两个区块。

### 6. 关闭工具的引用保持指名文案

`build_cancel` / `queue_list` 描述中指向 `jenkins_queue_cancel`、`view_jobs` 指向 `jenkins_view_list` 的文案不改。模型读到明确工具名后调用，注册表返回工具未找到；这是可判定的失败，优于泛化描述引发的自由发挥。

- 理由：用户明确要求保留指名文案，避免模型在没有工具时自行编造替代操作。
- 代价：关闭被引用工具后，模型可能做一次无效调用。已在 spec 中固定为预期行为。

## Risks / Trade-offs

- **[工具开关保存后需插件重载]** → 保存回执写明「插件重载后生效」；不承诺立即生效。宿主 `configEditor` 缺席时降级写 `settings.json`，该路径不触发重载，需手动重载插件——在配置页保存回执中如实说明。
- **[默认值两处声明]** → host Schema 与客户端常量各一份；用单测对拍，禁止在客户端推导 host 默认。
- **[工具名清单与 24 个工具漂移]** → 新增工具时必须在 `REQUIRED_TOOLS` / `OPTIONAL_TOOLS` 二选一；契约测试断言两清单并集等于 `define*Tools` 的名字集合。
- **[面板宽度等既有配置被覆盖]** → `sectionSetOp` 以 `sectionRef.current` 为底做整段根 set，保留未编辑字段；沿用现有做法。
- **[窄面板下开关列表过高]** → 两列栅格按 UI 规范 §1.5 用容器查询降为单列；折叠块默认收起。

## Migration Plan

1. 更新 Config Schema 与载荷类型，为 13 个可选工具声明默认值；旧配置缺少字段时按默认值生效。
2. 更新客户端取值与保存路径，让两个入口读写同一份开关；缺省字段回落默认。
3. 更新注册层按开关过滤；常驻工具恒注册。
4. 更新契约测试与客户端纯函数测试，核对 24 个工具分层、默认值、保存载荷与单次写入。
5. 更新文档与 CHANGELOG，说明默认可见工具由 24 个降为 15 个、开关入口与生效方式。
6. 回滚：撤销 Config 字段与过滤逻辑即可恢复全量注入；已持久化的开关字段被旧版本忽略，不影响旧版本行为。

## Open Questions

（无）
