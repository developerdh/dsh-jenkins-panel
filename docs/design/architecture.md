# dsh-jenkins-panel 架构设计

> 状态：现行（随实现更新）
> 关联：[interface-and-data-model.md](./interface-and-data-model.md)（工具/路由契约、数据模型）、[../ui-guidelines.md](../ui-guidelines.md)（面板视觉规范）

dsh 插件：把 Jenkins 的浏览、触发与排障能力接进 DeepSeek Harness（下称 dsh）。
约束：**直连 Jenkins REST API**（不依赖 jenkins-mcp）、**配置与凭据走 dsh 体系**、**面板寄生于宿主官方右侧栏**。

---

## 1. 形态与运行模型

### 1.1 目录

单个 npm 包，含 host（Node）与 client（浏览器）两个入口，经 `cordis.patch.yml` 挂进 profile。

```
dsh-jenkins-panel/
├─ dsh.plugin.json          # 插件元信息与 client 入口声明
├─ cordis.patch.yml         # profile 挂载行（insert）
├─ package.json             # 构建产物入口：main=lib/index.js，client=lib/client.js
├─ src/
│  ├─ index.ts              # host 入口：Config、接线（客户端工厂/工具/路由/注册表/设置/分析）
│  ├─ routes.ts             # host 路由 /jenkins/api/*
│  ├─ jenkins/              # 与 UI 无关的宿主能力
│  │  ├─ client.ts          # Jenkins REST 客户端（axios）与错误映射
│  │  ├─ connection.ts      # 连接注册表、clientFor、凭据 ref 派生
│  │  ├─ resolver.ts        # 任务名解析（精确 → 唯一模糊 → 多候选停下）
│  │  ├─ registry.ts        # 触发记录注册表（持久化 / 清理 / 轮询）
│  │  ├─ failure-analysis.ts# 失败自动分析回推
│  │  ├─ settings.ts        # 设置载荷与持久化（Config 收编 / 文件兜底）
│  │  ├─ workspace-resolve.ts # 会话 → 工作区解析
│  │  ├─ all-build-history.ts # 跨 Job 构建历史归并分页
│  │  ├─ log-text.ts        # 控制台文本去噪（console note / ANSI）
│  │  └─ types.ts           # Jenkins 数据模型
│  ├─ tools/                # jenkins_* AI 工具（jobs / builds / ops / shared）
│  └─ client/               # 浏览器半：入口、面板、设置卡、样式
└─ docs/
```

命名约定：工具名 `jenkins_*`；设置分区与 data 属性 `dsh-jenkins-panel-*`；CSS 类 `jenkins_*`。

### 1.2 数据流

```
模型 ──jenkins_* 工具──┐
                      ├─→ host（连接解析 + 凭据 + JenkinsClient）──→ Jenkins REST
浏览器面板 ─/jenkins/api/*┘
```

- **host**：唯一持有 Jenkins 凭据、唯一访问 Jenkins 的一侧；对外暴露 AI 工具与面板路由两套入口，二者复用同一份 `JenkinsClient` 与解析语义。
- **client**：只经 host 路由取数，不直连 Jenkins、不接触 token。

### 1.3 注入的宿主服务

| 服务 | 用途 | 缺失时 |
|---|---|---|
| `tools` | 注册 `jenkins_*` | 插件不工作 |
| `credentials` | 取连接 token、查是否已配置 | 插件不工作 |
| `webServer` | 挂 `/jenkins/api/*` | 面板无数据 |
| `sessions` | 取会话 cwd（工作区解析、`session.cwd`） | 相关能力降级 |
| `workspaceRegistry` | 工作区 id/名解析 | 记录归到「未知工作区」 |
| `agents` | 失败分析回推触发会话 | 分析降级为跳过 |

---

## 2. Host 设计

### 2.1 入口与配置

`src/index.ts` 导出 `name`、`inject`、`Config`、`apply()`。Config 为 Schemastery Schema，非法配置启动即失败。

| 字段 | 默认 | 说明 |
|---|---|---|
| `defaultConnection` | `default` | 未指定 `connection` 时使用的连接名 |
| `connections[]` | `[]` | `{ name, url, username?, timeout=30000 }`；**不含 token** |
| `panel.defaultWidth` | `560` | 历史字段；面板几何已由宿主右侧栏承担，当前不参与渲染 |
| `registry.maxPerSession` | `200` | 每会话最多保留的触发记录条数 |
| `registry.ttlDays` | `30` | 触发记录保留天数 |
| `registry.pollIntervalMs` | `15000` | 在途记录状态轮询间隔 |
| `analysis.enabled` | `true` | 失败自动分析总开关（同时决定轮询常驻） |
| `analysis.tailLines` | `100` | 分析任务书建议的首拉日志行数 |

连接名规范：`^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$`，且**大小写不敏感唯一**。Schema 校验字符集，
`apply()` 启动时校验唯一性（重名清单 + fail-loud），设置保存走同一校验。

`apply()` 顺序：旧数据目录迁移 → 设置收编（§2.7）→ 连接名校验 → 连接注册表 →
客户端工厂 → 工作区解析接线 → 触发记录注册表 → 工具注册 → 路由注册。

### 2.2 连接与凭据

- 连接元数据（name/url/username/timeout）在 Config；token 在 dsh 凭据服务。
- 凭据 ref 派生：`refOf(name)` = `JENKINS_TOKEN_` + 连接名大写、`-`→`_`（如 `prod` → `JENKINS_TOKEN_PROD`）。
- `clientFor(registry, credentials, name?)`：解析连接（缺省走默认）→ `credentials.resolve(ref)` →
  构造 `JenkinsClient`；无 token 抛 `NoCredentialError`，连接不存在抛 `UnknownConnectionError`。
- `listConnections(registry, credentials)`：逐连接 `describe(ref)` 得 `hasToken`，**永不读值**；
  供 `conn.list` 路由与 `jenkins_connection_list` 共用。
- token 不进模型上下文、不进配置、不进日志；连接测试只回报延迟与结果。

### 2.3 工具

24 个工具，分三组注册（jobs 5 / builds 10 / ops 9），统一收在一个 `ctx.effect` 内，
卸载时逆序注销（`ctx.tools.register` 返回的 disposer 是唯一注销通道）。

- 可用性分层：`REQUIRED_TOOLS`（11 个常驻工具，含失败自动分析依赖的 `jenkins_build_log` 与 `jenkins_build_info`）恒注册；`OPTIONAL_TOOLS`（13 个可选工具）仅在 `Config.tools` 对应布尔开关为 `true` 时注册（默认 4 开、9 关，默认注入 15 个）。`registerJenkinsTools` 在注册层过滤，`define*Tools` 保持返回全量；开关随配置写入经插件重载重建工具注册表，不要求重启 dsh 或 profile。
- 依赖（`JenkinsToolsDeps`）：连接注册表、`getClient`、解析缓存、触发记录注册表、工作区解析、连接清单数据源。
- 每个工具带可选 `connection`；`jenkins_connection_list` 例外（枚举全部连接，无 `connection`）。
- 名称解析统一走 `resolver.ts`：完整路径直查 → 查询缓存命中后轻量验证 → 树缓存/遍历 → 评分；
  仅 404 回退，403/5xx/网络错误原样抛出。文件夹不作为命中或候选；多候选返回 `candidates`
  交由模型确认，**绝不自动选择**。解析与搜索在 300 秒内复用按端点分键的缓存。
- 触发类工具顺序固定：解析名称 → 现拉参数 → 合并默认值 → 触发；成功后写触发记录。
- 返回值为 lossless-JSON（`output.schema` 校验），`undefined` 统一剔除。

工具契约见 [interface-and-data-model.md §3](./interface-and-data-model.md#3-工具契约jenkins_)。

### 2.4 面板路由

`POST /jenkins/api/<method>`：body `{ sessionId?, connection?, ...params }`，返回信封
`{ ok: true, value }` 或 `{ ok: false, error }`。另有 `GET /jenkins/api/file` 用于产物下载
（白名单校验相对路径，防路径穿越）。

- 方法与数据模型见 [interface-and-data-model.md §5](./interface-and-data-model.md#5-面板-host-路由)。
- 与工具同源：同样解析连接与任务名、复用同一解析缓存、同样做错误映射；面板不享受额外权限。
- 日志强制分页：`build.log` 缺省 `tail=500`，面板按 200 行分页（已结束构建默认末页、构建中默认尾部实时跟随）；实时跟随走 `build.log.stream` 增量续传。
- 路由注册同样经 `ctx.effect` 注销（同层重复注册会直接失败，重载后不得残留）。

### 2.5 触发记录注册表

「总览」的数据源：记录**对话内触发过的构建**，跨连接混合、按工作区聚合。

- 写入：`jenkins_build_trigger` / `jenkins_build_retry` 在请求被接受时立即写一条 `queued` 元数据（不含日志/产物），轮询确认后补 `buildNumber` 并推进状态；`not_scheduled` 仅在该记录仍为 `queued` 且无 `buildNumber` 时删除（已被轮询推进的记录保留）。`jenkins_build_cancel` 确认终态后按构建身份同步记录状态，`jenkins_build_delete` 成功后移除对应记录。
- 持久化：`$DSH_HOME/dsh-jenkins-panel/registry.json`；原子写（tmp + fsync + rename），
  单写链串行化；文件损坏备份为 `.corrupt-<ts>` 后重建空表。
- 清理：超 TTL 全清；每会话超限时优先淘汰最旧**终态**记录（在途永不淘汰）；写入时、启动时、
  每日 sweep 时执行。
- 轮询：仅在途记录（`queued`/`running`）。`queued` 先经 `/queue/item/<id>` 取
  `executable.number` 解析构建号（队列项派发后会离开 `/queue/api/json`），取不到时用该任务
  最新构建兜底（需晚于触发时刻且未被其它在途记录占用）。状态流转
  `queued → running → ok / fail / aborted`，变更即落盘。
- 门控：面板可见时轮询；`analysis.enabled` 打开时 `watchAlways` 常驻（面板关闭也能发现失败）。
  详情页打开或手动刷新会即时拉一轮。
- 在途 → fail 的瞬间回调失败分析（仅本进程观察到的流转；重启加载到的历史终态不回调）。

### 2.6 失败自动分析

构建由在途转为 `FAILURE` 时，向**触发该构建的会话**注入一条分析任务书（`ctx.agents` 的
`followup`，消息 source 为插件私有 kind `jenkins-panel`），由会话内模型自行取日志、
输出结构化结论。

- 任务书只带元数据（任务/构建号/连接/参数）与只读要求，日志由模型用 `jenkins_build_log` 现拉。
- 只读约束：禁止 `build_trigger` / `build_retry` / `build_cancel` / `build_delete`，防止成环。
- 防重：记录上的 `analysis` 状态（`not_analyzed → pushed / analyze_failed`）持久防重，
  进程内再有一层去重。
- 降级：会话不在线（拿不到 agent）则跳过，记录保持 `not_analyzed`，不补推；
  面板总览的失败记录是人工兜底入口。

### 2.7 设置持久化

**唯一事实源 = 插件 Config（profile patch）**。`settings.json` 只在两种场景出现：

1. 一次性迁移：启动时若存在旧 `settings.json`，经 ConfigEditor 收编进 Config，成功后归档；
2. 兜底：宿主未提供 ConfigEditor 时，退化为「文件优先」的内存合并与写盘。

- 路径：`$DSH_HOME/dsh-jenkins-panel/settings.json`；旧包名目录 `dsh-jenkins/` 启动时一次性搬迁。
- 载荷：`defaultConnection`、`connections`、可选 `analysis`、可选 `registry`、可选 `tools`；缺席
  表示从未持久化（由 Config 决定），不得补 0/补空或视为关闭。
- 运行时生效：`settings.update` 保存后立即 reload 连接注册表，并按新值重挂轮询定时器与
  失败分析 handler，无需重载插件；工具开关在带 ConfigEditor 时随宿主以 Config 为准再 apply 一次生效（幂等），
  ConfigEditor 缺席时写 `settings.json` 需手动重载插件，保存回执据实说明。

---

## 3. Client 设计

### 3.1 入口与宿主槽位

`src/client/index.tsx` 注册以下 effect（随插件生命周期可逆）：

| effect | 宿主槽位/服务 | 作用 |
|---|---|---|
| `registerPanel` | `sidebarRightTabs.register` + `sidebar.right.pane.tab`（keyed，key=插件 id） | 右侧栏页签类型与正文；类型注册带开始页入口条目 `guide`（order 40） |
| `registerPanelEntry` | `main`（keyed，key=`dsh-jenkins-panel`）+ `sidebar.panellist`（id 同上，order 50） | 左侧栏全局面板列表入口（复用 Jenkins 官方图标，与面板头部同源）；入口对应的 `main` 页面是启动器：挂载后立即 `layout.selectPanel(null)` 回到会话并打开右侧栏 Jenkins 页签；两槽就绪才注册入口，旧版宿主无槽位时降级为无入口 |
| `trackCurrentSession` | `ctx.sidebarRight.mounted` | 持续记忆最近一次有效屏幕会话，供主面板激活时（mounted 为空）回退会话 id |
| `registerPanelShortcut` | `ctx.shortcuts.register`（命令 `jenkins.panel`） | 面板快捷键（开关）：Jenkins 页签为激活页签时切换右侧栏列的展开状态；否则布局服务可用时选择 `main` 主面板，旧版宿主打开右侧栏页签；键帽由开始页从快捷键目录解析 |
| `registerSettingsCard` | `settings.section` | 设置页「Jenkins」分区 |
| `registerPluginPageConfig` | `plugins.bundle.config` / `plugins.row.config`（keyed） | 插件页直接查看/配置 |

client 侧服务守卫：`slots`、`sessions`、`uiConversation`、`sidebarRight`、`sidebarRightTabs`、
`remote`、`remote.credentials`。`shortcuts` 用嵌套 `ctx.inject` 可选接入：宿主未提供时只跳过
快捷键，开始页入口保留。

### 3.2 面板挂载与生命周期

- 页签两段式注册：先登记页签类型（id/kind = `dsh-jenkins-panel`），再以同一 id 为 key 注册正文；
  正文通过闭包拿到 `ctx`（槽位不传 ctx）。
- 主面板入口：注册 `main` keyed 槽位（key = 插件 id）与 `sidebar.panellist` 入口（id 相同、
  order 50）；`sidebar.panellist` 的 id 必须绑定 `main` 页面，因此该页面是**启动器**：挂载后
  立即 `layout.selectPanel(null)` 返回当前会话，待 `sidebarRight.mounted` 恢复后打开右侧栏
  Jenkins 页签。面板本体始终在右侧栏展开，不占用中央会话主区域。
- 开合与几何全部由宿主列承担：右侧栏打开 `openTab(kind)`、收起 `toggleExpanded()`、
  状态 `isExpanded()`；插件不自绘面板容器、不干预宿主布局。
- 可见性：右侧栏读槽位注入的 `useTabInfo().tab.visible`（列展开且本页签激活），作为面板内轮询门控
  （总览刷新、日志跟随）；列收起不卸载页签正文，视图与已加载内容保留。
- 会话：`ctx.sidebarRight.mounted` 是「屏幕上会话」的官方出口，面板经单一 hook 跟随；
  主面板激活时宿主将 `mounted` 置空，hook 回退到根级 effect 记忆的最近一次有效会话 id；
  会话切换后总览按会话重取。
- 开始页入口：页签类型注册里的 `guide` 纯数据（order 40，紧跟官方三张卡），点击按
  `replaceTab` 打开本页签；快捷键命令 `jenkins.panel` 默认桌面 `primary+J`、Web Windows
  `primary+alt+J`，Web macOS/Linux 留空由用户在快捷键设置中绑定。
- 快捷键是开关：判定只读宿主 `isExpanded()` 与 `active()?.kind`——Jenkins 页签为激活页签时
  `toggleExpanded()`（展开则收起、收起则展开），否则走打开路径；不经 `close(tabId)`，页签正文不销毁。
- 宿主未提供对应服务时降级为 no-op，不抛错。

### 3.3 视图结构

```
JenkinsPanel               头部（状态更新时间 / 设置入口）
├─ 总览 OverviewView        触发记录 + 状态过滤（全部/排队/构建中/成功/失败/取消）+ 分页
├─ 任务 JobsView            连接切换器 + 多层级文件夹树（懒加载、搜索展开）
│   └─ JobDetailView        任务信息 + 只读参数 + 构建历史
└─ BuildDetailView          日志 / 产物 / 工作空间 / 重试 / 取消 / 删除
```

- 总览与任务为两个常驻视图，进入详情为栈式导航（任务 → 构建），返回逐层回退。
- 日志视图：已结束构建默认分页显示末页（从末尾向前每 200 行一页，上一页/下一页/回到最后）；构建中默认尾部 200 行自动跟随，切到分页暂停追加，「实时查看」恢复；右下角半透明悬浮按钮 `↑` 回到顶部 / `↓` 回到底部（构建中 tail 上滚或点 `↑` 离开底部后暂停自动吸底，回到底部附近恢复）；复制、失败行高亮；时间戳按本地时区显示，控制台噪声（console note / ANSI）在 host 侧已清理。
- 记录失效（构建或任务已不存在）时不再展示原始 404，而是给出归因与「删除该记录」入口。

### 3.4 触发联动

`registerTriggerListener` 注册一个 Conversation Definition，同时匹配 `tool/call`（记录工具名）
与 `tool/result`（按 callId 比对）：仅 `jenkins_build_trigger` / `jenkins_build_retry` 的
**成功**结果、且为挂载后新到达的结果，才刷新总览并展开右侧栏；挂载前的历史结果只记账不动作。

### 3.5 设置界面

- 设置卡三个折叠块：**连接管理**（默认展开：连接列表 + 新增/编辑表单）、
  **高级配置**（默认收起：`analysis.*`、`registry.*` 五项）与
  **AI 工具**（默认收起：13 个可选工具开关，头部显示「N 个可选 · M 开」摘要，气泡说明完整工具名与关闭影响）。
  高级配置与 AI 工具共用草稿、未保存标记与同一次写入。
- 连接卡片的 Token 只显示「已设置/未设置」，写入走凭据服务 credential-ref；删除连接时尝试
  清理对应凭据（不可写层跳过并提示）。
- 插件页配置与设置卡片复用同一组件，两条数据通路：宿主 `form` 就绪时原生提交；
  否则退回 `settings.get` / `settings.update` 自建路由（宿主侧同样落 Config）。

---

## 4. 配置与凭据模型

```
Config（配置，非敏感）                    credentials（凭据，host only）
├─ defaultConnection                    ├─ JENKINS_TOKEN_PROD → ****
├─ connections[]: {name,url,username,timeout}
├─ registry / analysis / tools          └─ JENKINS_TOKEN_TEST → ****
└─ panel（历史字段）
```

规则：

- 连接以 `name` 为主键，凭据以 ref 对齐；改名视为新连接（需重新配置 Token）。
- 连接名限定字符集且大小写不敏感唯一——它参与 ref 派生与 URL/列表展示。
- 凭据只在 host 侧按需解析，任何返回值、日志、错误文案都不含 token 值。

---

## 5. 打包与发布

- 构建：`tsup` 产出 `lib/index.js`（host），`scripts/build-client.mjs` 产出 `lib/client.js`（client）。
- `dsh.plugin.json` 声明 host/client 入口；`dsh.client` 声明平台 `web`、需要注入的官方客户端包、
  以及 `external`（react 等由宿主提供）。
- `package.json` 的 `icon` 与 `./icon` 导出指向随包发布的 Jenkins 图标；插件管理页在加载插件前读取该资源。
- 安装：`dsh plugin add dsh-jenkins-panel@<version>`（本地开发用 junction 挂到 profile 的
  `node_modules`）。
- 依赖面：`axios`（HTTP）、`@deepseek-ai/schemastery`（Config）；cordis 与 dsh 各包走 peerDependencies。

---

## 6. 设计约束

| 约束 | 含义 |
|---|---|
| 单点访问 Jenkins | 仅 host 访问 Jenkins；client 只经 `/jenkins/api/*` |
| 凭据不外泄 | token 不进 Config、模型上下文、日志、错误文案 |
| 解析不越权 | 名称多候选一律交模型/用户确认，不自动选第一个 |
| 破坏性操作显式确认 | 工作空间清理 dry-run 默认 true；构建删除仅终态可见 |
| 日志不全量拉取 | `build.log` 必带 `tail`/`limit`；实时走增量续传 |
| 配置非法即失败 | Schema 与启动校验 fail-loud，不静默纠正 |
| 生命周期可逆 | 工具/路由/槽位注册均返回 disposer，重载不残留 |
