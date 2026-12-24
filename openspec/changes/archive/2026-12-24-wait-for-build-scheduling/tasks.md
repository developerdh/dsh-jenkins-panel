# Tasks

## 1. 队列项查询与轮询基础

- [x] 1.1 在 `src/jenkins/client.ts` 区分队列项 404 与其它错误（404 返回 `undefined`，其它错误经 `mapError` 抛出），并确保注册表既有调用与单测仍通过；新增用例验证 404、5xx/网络错误两类分支
- [x] 1.2 在 `src/tools/shared.ts` 实现轮询函数（入参含 `intervalMs`/`maxAttempts`/`waitMs` 默认取常量 2000/30/60000，单次请求超时 `min(5s, 剩余预算)`，依赖可注入的 client 与 sleep），返回 `running`/`timeout`/`not_scheduled`/`unknown` 及 `buildNumber`；单测覆盖首轮在 2 秒、确认即返回、404 立即返回、401/403 立即返回、5xx 预算内重试后成功/耗尽、超时含 `why`、缺队列位置等分支

## 2. 触发与重试改造

- [x] 2.1 `jenkins_build_trigger` 接入轮询与状态映射，返回 `{ jobName, displayName, connection, status, buildNumber?, message }`，移除输出中的 `queueId`/`queueUrl`；按规则写触发记录（`running` 带 `buildNumber`、`timeout`/`unknown` 内部带 `queueId`、`not_scheduled` 不写）；更新 `src/tools/__tests__/builds.test.ts` 覆盖四种状态与记录写入
- [x] 2.2 `jenkins_build_retry` 接入同一轮询与状态映射，保留恒返回的 `mode` 并移除 `queueId`/`queueUrl`；更新对应单测覆盖 `rebuild`/`parameters` 与状态分支
- [x] 2.3 更新 `tests/contract.test.ts` 的触发/重试返回断言与 `src/tools/__tests__/shared.test.ts`，并核对 `docs/design/interface-and-data-model.md` §3 两行契约与实现字段逐字段一致
- [x] 2.4 在 `CHANGELOG.md` 按 §6.2 记录触发/重试改为确认进入执行后返回、返回构建号与状态、不暴露队列编号，以及调用耗时最长约 60 秒的变化

## 3. 工具说明优化

- [x] 3.1 更新 `jenkins_build_trigger` / `jenkins_build_retry` 工具说明：不写内部顺序；全局声明任何状态不自动重复触发或重试；四状态语义与核对动作；重试附 `mode` 一行解释；通过测试或断言核对说明包含四状态与全局规则
- [x] 3.2 按约定优化其余工具说明（`queue_list`/`queue_cancel`/`build_status`/`build_log`/`build_info`/`build_artifacts`/`build_cancel`/`build_delete`/`build_history_all`/`workspace_cleanup`/`view_jobs`/`connection_list`/`connection_test`/`job_info`/`job_params`/`job_search` 等）：统一多候选提示、列关键返回字段、去实现内幕措辞；核对无入参/返回契约变更且测试通过

## 4. 集成验证

- [x] 4.1 运行 `pnpm typecheck && pnpm lint && pnpm test` 全绿，并核对工具返回与契约断言中无残留 `queueId`/`queueUrl`

## Workflow follow-up

- 代码评审通过并合并后归档本变更（`openspec archive wait-for-build-scheduling`），确认 `openspec/specs/build-trigger/spec.md` 与 delta 一致。
