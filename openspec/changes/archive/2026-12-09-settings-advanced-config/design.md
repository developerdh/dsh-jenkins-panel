# Design

## Context

动机见 `proposal.md`。实现前需要知道的现状约束：

- 两个入口（设置页 `settings.section`、插件管理页 `plugins.bundle.config` / `plugins.row.config`）共用同一个 `SettingsCard`，但数据通路能力不同：插件管理页在宿主 `form.status === 'ready'` 时走原生 `mutate`（整段根 set，可承载全部 Config 字段）；其余情况（含设置页）只有 `settings.get` / `settings.update` 自建路由，而该路由目前只承载 `defaultConnection` + `connections`。
- 插件 `Config`（Schemastery）是唯一事实源；宿主 `ctx.configEditor` 存在时写入 profile patch，缺失时降级为 `$DSH_HOME/dsh-jenkins-panel/settings.json`（实测环境走的就是这条）。
- `TriggerRegistry` 与失败分析 handler 都在 `apply()` 构造期用当时的值创建，`options` 为 `readonly`；`start()` 内部先 `stop()` 再挂定时器，具备“重挂”能力。
- 客户端在 `node` 环境跑单测（无 jsdom），可测的是纯函数与 CSS 文本。

## Goals / Non-Goals

**Goals**

- 两个折叠块、两列栅格的配置界面，两个入口能力对等（都能读写高级配置）。
- 高级配置保存后**立即生效**，不依赖重启或人工重载。
- tooltip 自绘、可定位、不被容器裁剪。

**Non-Goals**

- 不引入 `ctx.settings` namespace（保持 `Config` 单一真源，避免迁移）。
- 不改 `Config` 的 Schemastery 约束（数值约束在客户端与路由层钳制）。
- 不重做连接卡片的操作模型：连接仍保持“每个操作即时保存”。
- 不暴露 README 未记载的键（`panel.defaultWidth` 等）。

## Decisions

### D1 数据通路：扩展现有 `settings.*` 路由（而非仅原生通路 / 而非 settings namespace）

- **选择**：把 `settings.get` / `settings.update` 的载荷从 `SavedSettings`（连接二字段）扩展为 `SettingsPayload`（连接 + `analysis` + `registry`），两个入口共用。
- **理由**：两入口都要求可编辑；原生通路只在 `form.state.status === 'ready'` 时存在，而实测宿主 `configEditor` 缺失，恰好落在降级通路——只做原生等于功能不可见。
- **备选**：① 仅 native（覆盖不全，设置页永远看不到）；② `ctx.settings.register` 独立 namespace（dsh 官方推荐形态，但会形成 Config 之外的第二真源，且需迁移 + 新增 host 依赖，本次不划算）。
- **约束**：路由响应的语义从“连接设置”升级为“插件设置”，字段可选、向后兼容旧客户端。

### D2 持久化与生效：editor 优先、文件兜底，两条都立即生效

```
settings.update(payload)
  ├─ 校验/归一（连接唯一性 + 高级数值）
  ├─ currentSettings = merged
  ├─ editor 存在 → editor.edit(entry, current => ({...current, ...payload}))
  │                   → Loader reconcile → apply() 重放 → 新值生效（无需额外动作）
  └─ editor 缺失 → saveSettings(扩展形状) + applyRuntimeSettings(merged) → 立即生效
```

- `writeConnectionsToConfig` 泛化为 `writeSettingsToConfig`：仍以 `{...current, ...next}` 合并，保住 `panel` 等未编辑字段。
- `applyRuntimeSettings(next)`：`triggerRegistry.updateOptions({ pollIntervalMs, maxPerSession, ttlDays, watchAlways })` + `start()` 重挂定时器；重建 `handleBuildFailed`（新 `tailLines`）。`TriggerRegistry.options` 由 `readonly` 改为可合并（新增 `updateOptions`）。
- **理由**：用户要求保存即生效；`pollIntervalMs` 与 `tailLines` 都在构造期固化，不重挂就只能等下次重载。
- **备选**：仅持久化并提示“重载后生效”——改动更小，但违背需求。
- **影响点**：重挂瞬间在途轮询空一拍（毫秒级，记录已落盘不丢）；调小 `pollIntervalMs` 会线性增加 Jenkins 请求量。

### D3 保存语义：草稿 + 显式「保存」（不是“保存才生效”的另一种说法）

- 输入期间只改本地草稿；点一次「保存」提交一次整段 set / 一次路由请求。
- **理由**：若逐字段即时提交，插件管理页每次 `mutate` 都会触发宿主重载，调 5 个数字框会闪 5 次；且数值输入中途的半成品值会被提交。
- **备选**：即时保存（与连接卡片一致）——在原生通路上代价是多次重载，不采纳。
- 交互细节：有未保存修改时块头显示「未保存」徽标并自动展开；`放弃修改` 仅在脏时可用；保存中禁用所有写操作；保存失败在块内以 `role="alert"` 呈现，不静默。

### D4 表单态显隐：进入新增/编辑后只留表单（方案 A）

| 元素 | 空闲 | 新增态 | 编辑态 |
|---|---|---|---|
| 块头 | `N 个连接 · 默认 X` | `新增中` | `编辑 X` |
| `＋ 新增连接` | 显示 | 隐藏 | 隐藏 |
| 表单 | 不渲染 | 列表首位 | 原位替换该卡片 |
| 其它连接卡片 | 显示 | 隐藏 | 隐藏 |
| 高级配置块 | 折叠显示 | 隐藏 | 隐藏 |

- **理由**：表单期间只有一件事可做，避免在列表里反复判断“哪些按钮现在能点”；也避免高级配置被误操作。
- **备选**：保留其它卡片但禁用按钮（用户已否）。

### D5 布局：两列栅格

- `.jenkins_field` 的 label 列由 110px 收窄到 88–92px；`.jenkins_fields`（新增）为 `grid-template-columns: 1fr 1fr; column-gap: 20px`。
- URL 用 `grid-column: 1 / -1` 独占整行；高级配置 5 个字段按 2 列排布（分析两项一列、注册表三项跨两列自然流动）。
- **理由**：760px 栅格下单列会让每行只有标签+输入，纵向过长；两列在 760px 下每列约 370px，label 88px + 输入 260px 仍可读。

### D6 文案精简

- 删除：顶部整段说明、名称/Token 字段下 hint、连接卡片底部 note、失败自动分析卡说明句。
- 保留：必填星号、单位后缀（ms/行/条/天）、校验错误、操作回执、块头状态摘要、`window.confirm` 的删除后果说明。
- **理由**：这些信息要么在控件本身可推断，要么已在确认弹窗里重复出现；产品界面以自解释优先。

### D7 tooltip：portal + fixed 定位（而非 `title` / CSS 伪元素 / Popover API）

```
hover/focus on (i)
   ├─ 测量 anchor rect 与 tip 尺寸
   ├─ placeTooltip(anchor, tip, viewport, {gap:8, margin:8})
   │     side = 上方够不够 → 'top' : 'bottom'
   │     left = clamp(anchor.centerX - w/2, margin, vw - margin - w)
   │     arrowLeft = clamp(anchor.centerX - left, 10, w - 10)
   └─ createPortal(tip, document.body)  ← 脱离卡片，免疫祖先 overflow 裁剪
```

- **为什么不用 `title`**：样式不可控（用户明确要求）。
- **为什么不用 CSS `::after`**：伪元素在卡片内，会被设置面板的滚动容器 `overflow` 裁剪。
- **为什么不用 Popover API**：能进 top layer，但仍需手算坐标，且依赖较新 Chromium；收益与 portal 方案接近，portal 兼容性更好（已安装的 `dsh-mp-press` 就在用 `react-dom` 的 `createPortal`，说明宿主模块表提供该模块）。
- 定位逻辑抽成纯函数 `placeTooltip()`（node 环境可测）；`useLayoutEffect` 先量后定，首帧 `opacity: 0` 防闪。
- 监听 `scroll`（capture）与 `resize` 重算；anchor 移出视口则隐藏。
- a11y：触发元素是 `<button type="button">`（可 Tab 聚焦），`aria-describedby` 指向气泡，气泡 `role="tooltip"`，`Esc` 关闭。
- 样式复用 `.jenkins_selectMenu` 已验证的浮层口径（不透明 `--dsw-alias-bg-layer-3` 底座、`--dsw-alias-border-l2` 描边、`--dsw-shadow-lv3` 阴影），字号 11.5px、`max-width: 260px`；`z-index` 取顶层层级（高于宿主浮层的 1049/1099 档）。

### D8 数值归一与校验（前后端同规则）

| 字段 | 规则 | 非法时 |
|---|---|---|
| `analysis.tailLines` | 整数 1–1000 | 前端标红阻止保存；路由层钳制到边界 |
| `registry.pollIntervalMs` | 整数 1000–600000 | 同上 |
| `registry.maxPerSession` | 整数 10–10000 | 同上 |
| `registry.ttlDays` | 整数 1–3650 | 同上 |

- 前端给出可读单位提示；路由层做同样的归一（防手改 YAML / 旧客户端）。
- 不改 `Config` schema：避免既有配置因新增约束在启动期 fail-loud。

### D9 面板内设置：覆盖层（而非 body 弹窗 / 设置视图）

- **选择**：面板头部右侧加设置图标；打开后在同一面板内用**覆盖层**渲染同一个 `SettingsCard`，只覆盖内容区、保留头部。
- **理由**：宿主没有“打开设置面板”的公开客户端 API——已安装插件里 `dshmarket` 只能靠 `document.querySelector('[role="dialog"] nav button')` 给设置导航贴图标，反证了这一点。覆盖层挂在 `.jenkins_panelInner`（`overflow: hidden`、定高）内部，天然有裁剪边界与层叠上下文，不需要猜宿主 z-index；关闭即恢复，不打断面板上下文。
- **备选**：① body 居中弹窗（720px 密度更好，但要自备 z-index / 焦点陷阱 / 页面滚动锁）；② 面板内设置视图（走已有详情栈，最稳但不“弹出”）。
- **交互**：图标承载 16×16 线性 SVG，宿主规格复用现有**未被使用**的 `.jenkins_iconBtn`（26×26、hover 底色）；`aria-label="设置"` + `aria-expanded`；Esc、点击遮罩、再次点击图标均可关闭；底层视图不卸载，滚动位置自然保留。
- **空态**：图标在无连接时同样可用；空态文案由「请到设置 → Jenkins 连接」改为指向面板内入口。

### D10 窄面板用容器查询降列

- 面板宽度由官方 rightbar 决定（默认 560px），不是视口宽度，媒体查询在这种场景会失效。覆盖层容器声明 `container-type: inline-size`，`@container (max-width: 640px)` 时把字段栅格降为单列。
- **备选**：ResizeObserver 切类（多一份状态与抖动风险），不采纳。

### D11 保存成功回调

- `SettingsCard` 增加可选 `onChanged?: () => void`，在持久化成功（native mutate 或路由 update）后调用；面板据此递增 `refreshToken`，复用现有 effect 重拉连接数并驱动视图刷新。
- **理由**：否则新增连接要等 15s 周期刷新或重开面板才可见。
- **兼容**：设置页与插件页不传该参数，行为不变。

### D12 实施顺序依赖

- 面板内设置走路由通路（无 `configForm`），因此“高级配置可编辑”依赖 D1/D2。实施顺序：host 载荷与运行时重配 → 配置卡片改造 → 面板入口。若只做面板入口而路由未扩展，面板内只会出现连接管理。

## Risks / Trade-offs

- [原生通路保存会触发宿主重载，面板闪一下] → 只在 `configEditor` 可用的环境发生；保存成功后卡片本就重置，可接受；错误在重载前返回。
- [扩展后的 `settings.json` 形状与 `Config` 出现漂移] → 仅在没有 `configEditor` 时写入；读取时以 `Config` 为默认底、文件覆盖；补优先级单测。
- [回滚到旧版本后高级配置丢失] → 旧版 `settings.update` 只写两字段会覆盖文件。迁移说明中注明“回滚前先记录高级配置”。
- [tooltip 顶层 `z-index` 可能盖住宿主弹窗] → 只在 hover/focus 期间存在，移开即销毁；若宿主提供层级令牌再替换。
- [高级配置收起后看不到“分析已关闭”] → 块头摘要常显 `分析开/关`、轮询间隔、tail 值。
- [覆盖层打开期间面板 15s 周期刷新引发无谓重渲染] → 覆盖层打开时暂缓递增 `refreshToken`，关闭后补一次刷新；`SettingsCard` 的草稿状态挂在自身组件上，不随父组件重渲染丢失。
- [520px 内容宽下两列仍偏挤] → 容器查询阈值 640px 为初值，实测后微调；高级配置字段本身较短，必要时只让连接表单降单列。

## Migration Plan

1. 无数据迁移：旧 `settings.json` 读取时高级字段缺省回落 `Config`，不写回。
2. 发布即生效：新版本启动即以 `Config` 值为初值；首次保存才写 `settings.json` / profile patch。
3. 回滚：直接 revert；若已保存过高级配置，回滚前先记录（旧版会忽略并在下次保存时丢弃）。

## Open Questions

- tooltip 是否推广到其它字段（如轮询间隔）——按需再加，不影响本次结构。
- 数值上下限以后是否上升为 `Config` schema 约束——本次不做，留待有“手改 YAML 保护”需求时统一处理。
