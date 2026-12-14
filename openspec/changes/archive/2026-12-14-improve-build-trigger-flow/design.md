# Design

## Context

现状与约束（详见 `proposal.md - Why`）：

- [resolver.ts](../../../src/jenkins/resolver.ts) 的 `resolveJob` / `searchJobs` 每次都 `client.getAllJobsRecursive()`；[client.ts:284](../../../src/jenkins/client.ts#L284) 逐文件夹串行请求，请求数 = 文件夹数。
- `clientFor` 每次调用新建 `JenkinsClient`，缓存不能挂在客户端实例上，必须由接线层持有。
- `resolveJobPath` 同时被 20 余处工具与 `src/routes.ts` 复用（路由与工具同源），改造不能破坏这个共用面。
- [getJobInfo](../../../src/jenkins/client.ts#L239) 是 `depth=1` 的重查询，不适合做“探测任务是否存在”；需要轻量单任务查询。
- `getAllJobsRecursive` 同时返回文件夹；现有评分把文件夹也当候选，触发文件夹必然失败。
- 触发结果契约目前是 `{ queueId? }`（[interface-and-data-model.md:191](../../../docs/design/interface-and-data-model.md#L191)）。

## Goals / Non-Goals

**Goals:**

- 完整路径（任意层数）一次查询命中；解析失败只在 404 时回退。
- 300 秒内重复解析与同连接后续解析复用缓存，且缓存命中不返回已删除任务。
- 触发/重试结果足以让调用方直接汇报“哪个任务、哪个连接、什么状态”。
- 行为与错误语义的既有红线不变（多候选停下、错误映射、注册表、面板）。

**Non-Goals:**

- 不做并发遍历、多层 `tree` 拉取、Jenkins `/search/suggest`（本轮之后另行评估）。
- 不做结果文案层面的行为指令（已确认不加）。
- 不做完成通知。
- 不改只读工具与透传 Jenkins 原始 JSON 的工具（`build_status` / `build_info` / `job_params` / `build_artifacts`）：`BuildInfo.url` 已含任务路径，包一层属于破坏性契约变更。
- 不改 `jenkins_queue_cancel`：`queueId` 本身就是唯一身份，文案里也已回显。
- 不新增配置项；TTL 先以常量 300 秒落地。
- 不改触发记录注册表结构与面板契约。

## Decisions

### 直查用轻量单任务查询，且只在 404 时回退

新增客户端方法（`probeJob`）：`GET <jobPath>/api/json?tree=name,fullName,displayName,_class,buildable`，比 `getJobInfo` 轻。命中条件：HTTP 200 且 `_class` 不含 `Folder` / `MultiBranch`。

- 为什么只在 404 回退：输入含 `/` 不保证是真实路径（可能是含斜杠的显示名、半截路径、大小写不一致）。403/5xx/网络错误不能伪装成“未找到”，否则会把权限问题变成“任务不存在”。
- 为什么拒绝文件夹：文件夹 200 会伪造“命中”，随后触发必然失败；这与分辨率语义冲突。

完整解析同样把文件夹排除出候选（复用同一 `isFolderLike` 判定），避免“解析成功但触发失败”。

### 缓存由接线层持有，作为可选参数下沉

新增 `src/jenkins/job-cache.ts`：

- `createJobCache({ ttlMs = 300_000, now = Date.now, maxQueries = 500 })`
- 两张表：`queries: Map<key, { fullName, displayName, at }>`、`trees: Map<identity, { jobs, at }>`
- 方法：`getQuery` / `putQuery` / `getTree` / `putTree` / `invalidateQuery` / `invalidateTree`
- 读取时惰性清理过期项；`queries` 超过上限按最早写入淘汰

`resolveJob(client, path, fuzzy?, cache?)` 与 `searchJobs(client, query, limit?, cache?)` 增加可选 `cache` 参数；**不传即与现状完全相同**（不缓存），这样工具、路由、单测可以按需接入，未接线的调用点不会行为漂移。

接线：`apply()` 创建一个 `jobCache`，同时注入 `registerJenkinsTools` 的 deps 与 `registerJenkinsRoutes` 的 deps。

### 缓存键用端点而不是连接名

`clientFor` 每次新建客户端、且连接可改名，缓存键取 **Jenkins 端点 URL**（客户端新增只读 `endpoint`）。这样：

- 连接改名不影响缓存命中；
- 改 URL 自然换键（旧键由 TTL 自然过期）；
- 指向同一 Jenkins 的两个连接共享缓存（同一棵树，语义正确）。

### 命中后验证，404 失效

缓存命中不直接返回：先用 `probeJob` 确认任务仍存在。

- 200 → 返回缓存结果（`fullName` 以验证结果为准）；
- 404 → 失效该查询并重新完整解析；
- 其它错误 → 原样抛出。

这样把“改名/删除”类硬错误压缩为“最多错一次”，300 秒窗口只剩下“新增同名任务”这一软风险（已与需求方确认接受）。

### 任务树缓存同样 300 秒

完整解析前先查树缓存；未命中才 `getAllJobsRecursive()` 并写缓存。搜索工具复用同一棵树。树缓存不做过期验证（树里没有“某一个任务”的概念），由 TTL 控制；解析出结果后，查询缓存再过一层 `probeJob` 验证。

### 触发/重试结果只加数据字段

返回：

```ts
{ jobName, displayName, connection, queueId?, queueUrl?, status: 'queued' }
```

- `jobName` 是完整路径，`displayName` 缺省回退 `jobName`；
- `connection` 是解析后的连接名（用户省略参数时回显默认连接），便于后续调用显式带上；
- `queueId` / `queueUrl` 可缺失，`asJson` 会剔除 `undefined`；
- 不加 `buildNumber`（触发时队列项还没有 `executable.number`，查它需要额外请求且多半查不到）；
- 不加 `params`（合并后的默认参数可能含敏感值，且模型已知道自己传了什么）。

`jenkins_build_retry` 返回同一组字段并保留 `mode`。

### 动作类工具统一回显解析身份

取消、删除、清空工作空间都在内部调用 `resolveJobPath`，解析后的 `fullName` / `displayName` 已经在手；连接名用 `deps.registry.resolve(args.connection).name` 取解析后的默认值。把这些回显到结果里，规则与触发一致：

- `build_cancel` / `build_delete`：`{ ok, jobName, displayName, connection, buildNumber, message }`；
- `workspace_cleanup`：预览与执行两个分支都带 `jobName` / `displayName` / `connection`，预览保留 `info`、执行保留 `ok` 与 `message`；
- `connection_test`：先解析连接元数据再 ping，成功与失败都回显 `connection` 与端点 `url`（`connection_list` 已公开 url，非敏感）；未知连接名属于接线/输入错误，退回只回 `ok: false` 与原因文案，不伪造 url。

`message` 保留：字段面向程序与汇报，message 面向人；两者并存不冲突。`queue_cancel` 不在此列。

### 重试路径用 mode 恒暴露

`retryBuild` 本来就返回走了哪条路径；`mode` 改为恒出现在结果里（`rebuild` 或 `parameters`），避免"走 `/rebuild` 成功时看不出回退是否发生"。这是对既有 `{ queueId?, mode? }` 的加性变更（mode 由可选变恒在）。

### 描述清理属于文案层，不进结果

触发/重试工具的 `description` 删除“用户要求取消 wait 入口”这类实现史措辞，改为行为事实：内部完成解析与参数合并、立即返回、不等待。结果文本仍用 `textContent(value)` 输出 JSON，不写任何操作说明。

## Risks / Trade-offs

- [缓存命中多一次探测请求] → 相比爬树仍是数量级下降；探测同时承担“失效检测”。
- [300 秒内新增同名任务不可见] → 已确认接受的窗口；解析候选仍来自同一棵树，不会与直查结论矛盾。
- [未接线的调用点静默不缓存] → 行为仍正确，只是慢；在契约测试中断言工具与路由都传入了 cache。
- [文件夹被排除出解析候选] → 之前"解析到文件夹再触发失败"的路径变为"未找到"，属于修正；需在 CHANGELOG 记一条。
- [端点作为键 + 凭据变化] → 同一端点不同权限可能看到不同任务集，缓存可能偏旧；由 TTL 与 404 验证兜底，本轮不细分。
- [动作类工具字段与 message 重复] → 接受：字段给程序与后续调用，message 给人；文档表格按字段更新。

## Migration

无数据迁移。缓存为进程内内存，重启即清空；无需清理旧数据。
