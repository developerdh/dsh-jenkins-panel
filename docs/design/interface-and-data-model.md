# dsh-jenkins-panel 接口与数据模型

> 状态：现行（随实现更新）
> 关联：[architecture.md](./architecture.md)（模块与运行时）、[../ui-guidelines.md](../ui-guidelines.md)（视觉规范）

本文是 `jenkins_*` 工具与 `/jenkins/api/*` 路由的**唯一契约**：入参、返回形状、Jenkins REST 映射、错误文案。
数据模型同时是 `src/jenkins/types.ts` 的依据。

---

## 1. 通用约定

- **连接参数**：工具与路由均接受可选 `connection`；缺省用 `defaultConnection`。
  唯一例外是 `jenkins_connection_list`——它枚举全部连接，不属于单连接作用域。
- **名称解析**：`job_search` / `job_resolve` 与所有接受 `jobName` 的入口共用同一套解析：
  fullName 精确（100/95）→ displayName 精确（90/85）→ 唯一模糊（80/70/60）。
  多候选时返回 `candidates` 或抛错（文案含候选清单），**绝不自动选择**。
- **返回信封**：工具返回 lossless-JSON；路由返回 `{ ok: true, value }` 或 `{ ok: false, error }`，
  HTTP 状态恒为 200，错误以 `error` 文本表达。
- **无持久缓存**：参数、任务、构建状态一律现拉。
- **日志分页**：`build_log` 必须带 `tail` 或 `limit`；路由缺省 `tail=500`，UI 按 200 行尾部 + 分段。
- **破坏性操作**：`workspace_cleanup` 的 `dryRun` 默认 `true`；构建删除仅对终态提供入口。

---

## 2. 数据模型

### 2.1 连接

```ts
interface JenkinsConnectionMeta { name: string; url: string; username?: string; timeout: number }
// token 不在连接里：存凭据服务 credential-ref（JENKINS_TOKEN_<NAME>，见 architecture.md §2.2）

interface ConnectionSummary { name: string; isDefault: boolean; hasToken: boolean }  // conn.list
```

### 2.2 Job / 构建

```ts
type BuildResult = 'SUCCESS' | 'FAILURE' | 'UNSTABLE' | 'ABORTED' | 'NOT_BUILT' | 'IN_PROGRESS'
type JobColor = 'blue' | 'red' | 'yellow' | 'grey' | 'disabled' | 'notbuilt' | 'aborted' | string
// color 带 `_anime` 后缀 = 构建中

interface JobReference {
  name: string; url: string; color?: string; _class?: string
  fullName?: string; displayName?: string; description?: string
}

interface JobInfo {
  name: string; fullName: string; url: string; description?: string
  color: JobColor; buildable: boolean; inQueue: boolean
  lastBuild?: BuildInfo; lastCompletedBuild?: BuildInfo
  lastFailedBuild?: BuildInfo; lastSuccessfulBuild?: BuildInfo
  nextBuildNumber: number; builds: BuildReference[]; property: JobProperty[]
}

interface BuildInfo {
  number: number; url: string; building?: boolean; displayName?: string; fullDisplayName?: string
  description?: string; duration?: number; estimatedDuration?: number; timestamp?: number
  result?: BuildResult; builtOn?: string
}
interface BuildReference { number: number; url: string }
interface BuildSummary { number: number; url: string; timestamp: number; duration: number; result: BuildResult; building: boolean }
interface BuildHistory { jobName: string; builds: BuildSummary[]; totalCount: number }

interface GlobalBuildSummary {
  connection: string; jobName: string; jobFullName: string; jobDisplayName?: string
  number: number; displayName?: string; fullDisplayName?: string; description?: string
  result?: BuildResult; building: boolean
  timestamp: number; timestampIso: string; duration: number; estimatedDuration?: number
  builtOn?: string; url: string
}
interface AllBuildHistoryResult {
  connection: string; builds: GlobalBuildSummary[]
  page: { page: number; pageSize: number; returned: number; hasMore: boolean }
  scan: { totalJobs: number; scannedJobs: number; failedJobs: number; buildCount: number; perJobLimit: number; windowPerJob: number; truncated: boolean }
  errors: Array<{ jobFullName: string; message: string }>
}

interface LogOutput { jobName: string; buildNumber: number; log: string; totalLines: number }
interface Artifact { displayPath: string; fileName: string; relativePath: string }
```

### 2.3 参数

```ts
type ParameterType =
  | 'StringParameterDefinition' | 'ChoiceParameterDefinition' | 'BooleanParameterDefinition'
  | 'PasswordParameterDefinition' | 'TextParameterDefinition' | 'RunParameterDefinition'
  | 'FileParameterDefinition' | 'ExtendedChoiceParameterDefinition'
  | 'ListedGitLabBranchesParameterDefinition' | 'GitLabMRRevisionParameterDefinition'

interface ParameterDefinition {
  name: string; description?: string; type: ParameterType
  defaultParameterValue?: { value?: unknown }
  choices?: string[]; max?: number; min?: number
}
```

### 2.4 队列 / 工作空间 / 结构 / 匹配

```ts
interface QueueItem {
  id: number; task: JobReference; why?: string; stuck: boolean; blocked: boolean
  buildable: boolean; timestamp: number; params?: string
  executable?: { number: number; url?: string }   // 已派发时存在，queue → buildNumber 解析用
}

interface WorkspaceInfo {
  jobName: string; workspacePath?: string
  lastBuildTime?: string; lastBuildNumber?: number; lastBuildResult?: string; buildable: boolean
}

interface FolderTreeNode {
  name: string; fullName: string; type: 'folder' | 'job'; url: string
  displayName?: string; description?: string; color?: string
  children?: FolderTreeNode[]          // 懒加载：缺省仅当前层
}

interface ViewInfo { name: string; url: string; description?: string; jobs: JobReference[] }

interface JobMatchInfo {
  fullName: string; name: string; displayName?: string; description?: string
  matchReason: string; score: number; url?: string; color?: string
}
interface SearchJobsResult { matches: JobMatchInfo[]; total: number; exactMatch: boolean; elapsedMs?: number }
interface ResolveJobResult { resolved: boolean; fullName?: string; candidates?: JobMatchInfo[]; message: string }
```

### 2.5 触发记录

```ts
type TriggerStatus = 'queued' | 'running' | 'ok' | 'fail' | 'aborted'
type AnalysisState = 'not_analyzed' | 'pushed' | 'analyze_failed'

interface TriggerRecord {
  id: string                      // 全局唯一（删除按 id，不按会话）
  connection: string              // 触发时使用的连接名
  jobName: string                 // 解析后的 fullName
  displayName: string
  queueId?: number
  buildNumber?: number
  params: Record<string, unknown> // 触发时实际提交的参数
  status: TriggerStatus
  triggeredAt: number             // epoch ms
  statusUpdatedAt: number
  sessionId: string               // 触发会话（失败分析回推目标）
  workspaceId?: string            // 归属工作区；解析不到为 sentinel
  workspaceName?: string          // 触发时快照，展示时实时名优先
  source: 'conversation'
  rawResult?: BuildResult         // 最近一次观察到的 Jenkins result（保留 UNSTABLE 真值）
  analysis?: AnalysisState        // 失败自动分析推送状态（缺省 = not_analyzed）
  pushedAt?: number
}
```

状态映射：`SUCCESS`/`UNSTABLE` → `ok`；`FAILURE` → `fail`；`ABORTED`/`NOT_BUILT` → `aborted`；
`building` → `running`；无 result 且非 building → 暂按 `running`。

### 2.6 设置载荷

```ts
interface SettingsPayload {
  defaultConnection: string
  connections: JenkinsConnectionMeta[]
  analysis?: { enabled: boolean; tailLines: number }          // 缺席 = 由 Config 决定
  registry?: { maxPerSession: number; ttlDays: number; pollIntervalMs: number }
  tools?: Partial<Record<OptionalToolName, boolean>>          // 缺席项 = 由 Config 决定
}
```

---

## 3. 工具契约（`jenkins_*`）

共 24 个。下表 `connection?` 均可选（`jenkins_connection_list` 除外，见下）。

按可用性分层：11 个常驻工具恒注入（`job_list`、`job_search`、`job_resolve`、`job_info`、`job_params`、`build_trigger`、`build_status`、`build_info`、`build_log`、`build_history`、`queue_list`），13 个可选工具受 `Config.tools` 布尔开关控制（默认开启 `build_retry`、`build_cancel`、`queue_cancel`、`connection_list`，默认注入 15 个，其余 9 个默认关闭）。开关保存后经插件重载生效，不要求重启 dsh 或 profile；常驻工具与失败分析依赖（`jenkins_build_log`、`jenkins_build_info`）不受开关影响。工具描述中的交叉引用保持原文，关闭被引用工具时调用返回工具未找到。

### 任务

| 工具 | 入参 | 返回 |
|---|---|---|
| `jenkins_job_list` | `connection?`, `pattern?`, `folder?`, `recursive?` | `JobReference[]`（`recursive` 展开整棵树；否则根或指定文件夹单层，`pattern` 按 name/displayName/fullName 子串过滤） |
| `jenkins_job_search` | `connection?`, `query`, `limit?`（默认 20） | `SearchJobsResult` |
| `jenkins_job_resolve` | `connection?`, `path`, `fuzzy?`（默认 true） | `ResolveJobResult`（多候选 `resolved=false` + `candidates`） |
| `jenkins_job_info` | `connection?`, `jobName` | `JobInfo` |
| `jenkins_job_params` | `connection?`, `jobName` | `ParameterDefinition[]`（现拉，无缓存） |

### 构建

| 工具 | 入参 | 返回 |
|---|---|---|
| `jenkins_build_trigger` | `connection?`, `jobName`, `parameters?`, `delay?` | `{ jobName?, connection, status, buildNumber?, buildUrl?, candidates?, message }`；`status = running\|timeout\|not_scheduled\|unknown\|not_found\|ambiguous`；`jobName` 仅解析成功后返回；`buildNumber` 与 `buildUrl` 仅 `running` 返回（`buildUrl` 优先取队列项 `executable.url`，缺失时按连接端点与任务路径拼接）；`candidates`（`JobMatchInfo[]`，最多 10 条）仅 `ambiguous` 返回；解析失败（`not_found`/`ambiguous`）不触发、不写记录；触发后轮询队列项至确认执行器分配（首轮 2 秒，间隔 2 秒，最多 30 次 / 60 秒），不等待构建完成；不暴露 `queueId`/`queueUrl`；工具说明要求 `running` 时默认用 Markdown 列表结构化汇报任务、连接、构建号与构建链接 |
| `jenkins_build_status` | `connection?`, `jobName`, `buildNumber?` | `BuildInfo`（缺省最新） |
| `jenkins_build_info` | `connection?`, `jobName`, `buildNumber?` | `BuildInfo` 原始 JSON（含 `actions`/`changeSet`） |
| `jenkins_build_log` | `connection?`, `jobName`, `buildNumber?`, `startLine?`, `limit?`, `tail?` | `LogOutput`；`tail`/`limit` 必带其一，超限追加分页提示 |
| `jenkins_build_history` | `connection?`, `jobName`, `limit?`, `status?` | `BuildHistory`（`totalCount` 为状态过滤后总数） |
| `jenkins_build_history_all` | `connection?`, `page?`, `pageSize?`, `perJobLimit?` | `AllBuildHistoryResult`（当前连接全部 Job，按构建时间倒序归并分页） |
| `jenkins_build_retry` | `connection?`, `jobName` | `{ jobName?, connection, status, buildNumber?, buildUrl?, candidates?, mode, message }`；等待语义、`status` 取值、解析失败结果与字段出现条件同 `jenkins_build_trigger`，不暴露 `queueId`/`queueUrl`；`mode` 恒返回（解析失败时取 `rebuild`）：`rebuild` 表示经重建入口触发，`parameters` 表示 `/rebuild` 不可用（未装 Rebuilder 插件）时按上次构建参数重新触发 |
| `jenkins_build_cancel` | `connection?`, `jobName`, `buildNumber` | `{ status, jobName, connection, buildNumber, result?, message }`；`status = canceled\|finished\|timeout\|unknown`；停止请求提交后轮询构建状态（与触发同一节奏：首轮 2 秒，间隔 2 秒，最多 30 次 / 60 秒；终态判定要求 `building=false`，遇 401/403/404 立即返回 `unknown`）；`result` 仅 `finished` 返回 |
| `jenkins_build_delete` | `connection?`, `jobName`, `buildNumber` | `{ ok, jobName, connection, buildNumber, message }` |
| `jenkins_build_artifacts` | `connection?`, `jobName`, `buildNumber?` | `Artifact[]` |

### 队列 / 工作空间 / 结构 / 连接

| 工具 | 入参 | 返回 |
|---|---|---|
| `jenkins_queue_list` | `connection?` | `QueueItem[]` |
| `jenkins_queue_cancel` | `connection?`, `queueId` | `{ ok, message }` |
| `jenkins_workspace_info` | `connection?`, `jobName` | `WorkspaceInfo` |
| `jenkins_workspace_cleanup` | `connection?`, `jobName`, `days?`, `dryRun?`（默认 true） | `{ dryRun: true, jobName, connection, info }` 或 `{ dryRun: false, ok, jobName, connection, message }`；`days` 当前不生效 |
| `jenkins_folder_list` | `connection?`, `folder?`, `depth?`（默认 1） | `FolderTreeNode[]`；folder 节点带 `children` |
| `jenkins_view_list` | `connection?` | `ViewInfo[]` |
| `jenkins_view_jobs` | `connection?`, `viewName` | `JobReference[]` |
| `jenkins_connection_test` | `connection?` | `{ ok, connection?, url?, message, latencyMs? }`（不发凭据文本；未知连接不伪造 `connection`/`url`） |
| `jenkins_connection_list` | **无 `connection`** | `{ name, url, isDefault, hasToken }[]`（含端点 URL 便于判别环境，不含凭据） |

---

## 4. Jenkins REST 映射（`client.ts`）

| 能力 | Jenkins API |
|---|---|
| job_list | `GET /api/json?tree=jobs[name,url,color,_class,fullName,displayName,description]` |
| job_info | `GET /job/<fullName>/api/json?depth=1` |
| job_params | `GET /job/<fullName>/api/json?tree=property[parameterDefinitions[...]]` |
| build_trigger | `POST /job/<fullName>/build`；带参数时 `POST /job/<fullName>/buildWithParameters`（form-urlencoded） |
| build_status / info | `GET /job/<fullName>/<n>/api/json`（缺省 `lastBuild`） |
| build_log | `GET /job/<fullName>/<n>/consoleText`，客户端切片 |
| build_log 增量 | `GET /job/<fullName>/<n>/logText/progressiveText?start=<byte>`，头 `X-Text-Size`（下次 start）/`X-More-Data`（是否结束）；**原始流**，返回前过 `sanitizeLogText` 去 console note 与 ANSI，字节偏移仍取原始值 |
| build_history | `GET /job/<fullName>/api/json?tree=builds[...]{0,N}`，客户端状态过滤 |
| build_history_all | 逐 Job `GET /job/<fullName>/api/json?tree=allBuilds[...]{0,N}`，客户端归并分页 |
| build_retry | 优先 `POST /job/<fullName>/<n>/rebuild`；404（未装 Rebuilder 插件）时读该构建 `actions.parameters` 后 `buildWithParameters` 重新触发 |
| build_cancel / delete | `POST /job/<fullName>/<n>/stop`；`POST /job/<fullName>/<n>/doDelete` |
| build_artifacts | `GET /job/<fullName>/<n>/api/json?tree=artifacts[displayPath,fileName,relativePath]` |
| 产物下载 | `GET /job/<fullName>/<n>/artifact/<relativePath>`（逐段编码，调用前用产物清单校验路径） |
| queue_list / cancel | `GET /queue/api/json`；`POST /queue/cancelItem?id=<id>`；按 id 取项 `GET /queue/item/<id>/api/json` |
| workspace_info / cleanup | workspace_info = job 信息 + 探测 `<job>/ws`；cleanup = `POST /job/<fullName>/doWipeOutWorkspace` |
| folder.tree | `GET /job/<folderPath>/api/json?tree=jobs[name,fullName,url,color,_class,displayName]`（单层，展开时懒加载） |
| jobs.search | `getAllJobsRecursive()` 递归取全量后按 displayName/fullName 过滤 |
| view_list / view_jobs | `GET /api/json?tree=views[...]`；`GET /view/<name>/api/json` |
| 连接自检 | `GET /api/json?tree=jobs[name]{0,1}`（`ping`，返回延迟） |

---

## 5. 面板 host 路由

`POST /jenkins/api/<method>`，body `{ sessionId?, connection?, ...params }`。
除下表标注必填者，`sessionId` 与 `connection` 均可选。

| method | body 附加 | 返回 |
|---|---|---|
| `triggered.list` | `workspace?`（`'current'` 缺省 / `'all'`）、`status?[]`、`limit?`、`offset?` | `{ records, total, counts{all,queued,running,ok,fail,aborted}, workspaceResolved }`；`workspaceResolved=false` 表示要求按当前工作区过滤但未解析出（此时回退全部记录，面板须显式提示） |
| `triggered.delete` | `sessionId` 必填；`id?`（缺省 = 清空该会话） | `{ deleted }` |
| `job.info` | `jobName` | `JobInfo` |
| `job.params` | `jobName` | `ParameterDefinition[]` |
| `build.status` | `jobName`, `buildNumber?` | `BuildInfo` |
| `build.history` | `jobName`, `limit?`, `status?` | `BuildHistory` |
| `build.log` | `jobName`, `buildNumber?`, `tail?` / `start?` + `limit?` | `LogOutput`（缺省 `tail=500`） |
| `build.log.stream` | `jobName`, `buildNumber?`, `startByte?` | `{ text, nextStart, moreData }`；`nextStart` 取 `X-Text-Size` |
| `build.retry` | `jobName`, `buildNumber?` | `{ ok, message }`（走 `/rebuild`；回退触发时 message 说明插件缺失） |
| `build.cancel` | `jobName`, `buildNumber?` / `queueId?` | `{ ok, message }`（排队 = 取消队列项，运行 = stop） |
| `build.delete` | `jobName`, `buildNumber` | `{ ok, message }` |
| `build.artifacts` | `jobName`, `buildNumber?` | `Artifact[]` |
| `queue.list` | — | `QueueItem[]` |
| `workspace.info` | `jobName` | `WorkspaceInfo` |
| `workspace.cleanup` | `jobName`, `days?`, `dryRun?`（默认 true） | `{ dryRun: true, info }` 或 `{ dryRun: false, ok, message }` |
| `folder.tree` | `folder?`（缺省根） | `FolderTreeNode[]`（单层） |
| `jobs.search` | `q` | `JobReference[]`（递归扁平过滤，供树内搜索） |
| `conn.list` | — | `ConnectionSummary[]` |
| `conn.test` | `connection?` 或内联 `url/name/username/token/timeout` | `{ ok, message }` |
| `session.cwd` | `sessionId` 必填 | `{ cwd? }` |
| `settings.get` | — | `SettingsPayload & { requiresManualReload?: boolean }`（`true` = 宿主 `configEditor` 缺席，工具开关需手动重载插件） |
| `settings.update` | `defaultConnection`, `connections[]`, `analysis?`, `registry?`, `tools?` | `{ ok, message }`；连接、高级配置立即生效，工具开关经插件重载生效 |
| `plugin.restart` | — | `{ ok, message }`；等待在途配置写入后重启本插件，使工具开关生效 |

`GET /jenkins/api/file`：query `jobName`、`buildNumber`、`relativePath`、`connection?`。
以 `Content-Disposition: attachment` 流式返回产物；`relativePath` 必须命中该构建的产物清单。

路由信封示例：

```ts
const res = await fetch('/jenkins/api/build.log', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sessionId, connection: 'MAIN', jobName, buildNumber, tail: 200 }),
})
const { ok, value, error } = await res.json()
```

---

## 6. 视图 → 数据来源

| 视图 | 调用 | 说明 |
|---|---|---|
| 总览 | `triggered.list` + host 轮询 `build.status` | 触发记录，跨连接混合，按工作区过滤；状态过滤 chips 与分页 |
| 任务浏览 | `folder.tree` + `jobs.search` | 顶部连接切换器；多层级树懒加载，搜索展开命中 |
| 任务详情 | `job.info` + `job.params` + `build.history` | 参数只读展示 |
| 构建详情 · 头部 | `build.status` | 状态点/时间/耗时；操作按钮按状态显隐 |
| 构建详情 · 日志 | `build.log` + `build.log.stream` | 尾部/分段 + 自动跟随；时间戳本地化展示 |
| 构建详情 · 产物 | `build.artifacts` + `/jenkins/api/file` | 列表 + 下载 |
| 构建详情 · 工作空间 | `workspace.info` + `workspace.cleanup` | 清理需确认（dry-run 先预览） |
| 设置 | `settings.get` / `settings.update` + 凭据服务 | 连接管理、高级配置与 AI 工具开关 |

---

## 7. 错误模型

错误文案由 `client.ts` 的 `mapError` 统一映射，工具与路由共用。

| 来源 | 文案 |
|---|---|
| 401 | 认证失败：检查该连接 API Token；提示去设置卡片测试 |
| 403 | 权限不足：当前用户无此操作权限 |
| 404 | 资源未找到（含 URL）——任务名可能是路径，尝试验证 |
| 5xx | Jenkins 服务器内部错误，稍后重试 |
| 网络（超时/拒绝/DNS） | 无法连接：检查 URL/网络/防火墙 |
| 未配置 Token | 连接 "x" 未配置 API Token：请到设置页配置 `JENKINS_TOKEN_X` |
| 连接不存在 | 未找到连接 "x"：检查 connection 参数或插件配置 |
| 名称无法解析/多候选 | 返回候选清单等待选择，不自动决定 |

补充约定：

- 构建/任务已被删除或改名导致的 404，面板按「记录失效」处理：给出归因与删除入口，不再透传原始文案。
- `jenkins_build_retry` 在 `/rebuild` 不存在时不算失败（回退重触发）；`mode` 恒返回，`parameters` 标记回退来源。
