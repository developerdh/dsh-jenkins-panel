# Tasks

## 1. 基础能力（客户端探测 + 缓存模块）

- [x] 1.1 `JenkinsClient` 增加只读 `endpoint`（去尾斜杠的端点 URL）与轻量 `probeJob(fullName)`（`tree=name,fullName,displayName,_class,buildable`）；验证：客户端单测断言请求路径与 tree 参数、200 返回字段、404 映射为 `not-found`、403 映射为 `forbidden`
- [x] 1.2 新增 `src/jenkins/job-cache.ts`：`createJobCache({ ttlMs = 300_000, now, maxQueries = 500 })`，提供查询缓存与树缓存、按端点分键、读取时清理过期、查询项超限淘汰；验证：注入假时钟的单测覆盖 TTL 命中/过期、失效、淘汰、端点隔离

## 2. 解析流程与接线

- [x] 2.1 `resolveJob` 增加可选 `cache` 参数并实现阶梯：完整路径直查（文件夹不算命中）→ 查询缓存命中后 `probeJob` 验证 → 树缓存或遍历 → 评分；仅 404 回退，403/5xx/网络原样抛出；解析候选排除文件夹；验证：假客户端计数单测覆盖“路径命中不遍历”“404 回退”“403 不遍历”“缓存命中不再遍历”“任务删除后失效重解析”“四五层路径”“文件夹解析为未找到”
- [x] 2.2 `searchJobs` 复用树缓存（同一端点 300 秒内第二次搜索不再遍历）；验证：单测断言 `getAllJobsRecursive` 只调用一次
- [x] 2.3 接线：`apply()` 创建 `jobCache` 并注入 `registerJenkinsTools` 与 `registerJenkinsRoutes` 的依赖，`resolveJobPath` 透传缓存；验证：接线测试断言工具与路由解析时传入缓存（可用假 cache 记录调用）
- [x] 2.4 更新 `docs/design/architecture.md` §2.3/§2.4 的解析流程：直查、缓存 300 秒、验证与失效、文件夹不作为候选；验证：文档与 `resolver.ts`/`job-cache.ts` 的实现逐条对应

## 3. 触发结果契约

- [x] 3.1 `jenkins_build_trigger` 返回 `jobName`（完整路径）、`displayName`、`connection`（解析后的连接名）、`status: 'queued'`，可选 `queueId`/`queueUrl`；不返回 `buildNumber`、参数值与任何说明文案；描述删除“用户要求取消 wait 入口”等实现史措辞；验证：工具单测断言字段集合、queueId 缺失时的降级、结果不含参数键、描述不含“用户要求”
- [x] 3.2 `jenkins_build_retry` 同构，且 `mode` 恒返回（`rebuild` / `parameters`）；验证：单测断言两条路径的字段与 `mode` 取值
- [x] 3.3 更新 `docs/design/interface-and-data-model.md` §3 中 `jenkins_build_trigger` / `jenkins_build_retry` 的返回列与 `tests/contract.test.ts` 对拍；验证：契约测试通过且文档表格与实现逐字段一致
- [x] 3.4 `CHANGELOG.md` 增加两条面向使用者的变化：触发结果包含任务路径与连接、解析加速（含“文件夹不再作为可触发任务解析”）；验证：条目符合 §6.2 句式，不写实现内幕

## 4. 动作类工具结果

- [x] 4.1 `jenkins_build_cancel` / `jenkins_build_delete` 返回 `jobName`（解析后的完整路径）、`displayName`、`connection`、`buildNumber`，保留 `ok` 与 `message`；验证：单测断言字段与解析后的连接名
- [x] 4.2 `jenkins_workspace_cleanup` 预览与执行两个分支都回显 `jobName` / `displayName` / `connection`，预览保留 `info`、执行保留 `ok` 与 `message`；验证：两个分支的单测断言
- [x] 4.3 `jenkins_connection_test` 回显解析后的 `connection` 与端点 `url`（成功含 `latencyMs`，失败保留原因），未知连接名不伪造 url；验证：成功/失败/未知连接三种单测
- [x] 4.4 更新 `docs/design/interface-and-data-model.md` §3 中 `build_cancel` / `build_delete` / `workspace_cleanup` / `connection_test` 的返回列，并在 `tests/contract.test.ts` 对拍；`CHANGELOG.md` 增加一条“取消/删除/清理/连接测试结果回显任务与连接”；验证：契约测试通过、文档与实现逐字段一致

## 5. 集成验证

- [x] 5.1 `pnpm typecheck && pnpm lint && pnpm test` 全绿；验证：命令退出码为 0
- [x] 5.2 真实 Jenkins 手工验证：完整路径（含三到四层）触发一次即命中；同一任务名连续 status/log 不再重复遍历；300 秒内重复解析复用；改名/删除后首次调用仍能得到正确结果；触发、取消、删除、清理、连接测试的结果都能直接汇报任务路径与连接；验证：观察请求次数或日志耗时与返回内容

## Workflow follow-up

- 按 CONTRIBUTING 拆分为 feat 提交；提交与推送由维护者执行。
- 评审与验收通过后归档该 change。
