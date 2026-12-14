# Tasks

## 1. 声明与依赖基线

- [x] 1.1 将 `package.json` 中 7 个 `@deepseek-ai/dsh-*` peer 范围改为 `^0.2.0-rc.2 || ^0.3.0-rc.1`，且不新增 `engines.dsh`；验证方式为读取 `package.json` 确认七个范围一致且无 `engines.dsh` 字段。
- [x] 1.2 更新 `pnpm-lock.yaml` 并添加测试所需的 `semver` 开发依赖；验证方式为 `pnpm install --frozen-lockfile` 成功且锁文件与清单一致。

## 2. 版本范围契约测试

- [x] 2.1 新增测试读取插件包元数据，用宿主相同的 semver 规则断言两个目标版本通过、`0.3.0-alpha.1` 与 `0.4.0-rc.1` 失败；验证方式为新增测试在 `pnpm test` 中通过。
- [x] 2.2 在 `tests/contract.test.ts` 或对应契约测试中覆盖该范围断言；验证方式为 `pnpm test` 全绿且测试不依赖真实 Jenkins 或 DSH 运行环境。

## 3. 双版本运行时验证

- [x] 3.1 以 0.2 依赖基线执行 `pnpm typecheck && pnpm lint && pnpm test`；验证方式为三条命令全部退出码为 0。
- [x] 3.2 临时切换依赖到 0.3.0-rc.1、`cordis ~4.2.0`、`schemastery ~3.20.0` 后执行类型检查，再恢复 0.2 基线；验证方式为 0.3 类型检查通过，恢复后工作区只保留本变更预期文件改动。
- [x] 3.3 在 DSH 0.2.0-rc.2 上安装并启动插件，验证工具与面板路由注册成功；验证方式为启动日志无兼容性拒绝，`jenkins_job_list` 返回任务列表，面板可打开。
- [x] 3.4 在 DSH 0.3.0-rc.1 上安装并启动插件，验证 client 模块解析、面板挂载、配置读写与只读工具调用；验证方式为启动无兼容性拒绝，浏览器控制台无 React 或模块解析错误，保存连接后面板显示新连接。

## 4. 文档当前事实同步

- [x] 4.1 更新 `README.md` 前置版本说明为同时支持 DSH 0.2.0-rc.2 与 0.3.0-rc.1；验证方式为文档中不再出现仅支持 0.2 的陈述。
- [x] 4.2 在 `CHANGELOG.md` 增加一条面向使用者的兼容变更说明；验证方式为条目符合仓库约定，未写入实现细节或版本豁免操作。
- [x] 4.3 检查 `docs/design/*` 中与 DSH 支持版本相关的陈述；验证方式为文档只描述当前支持矩阵，未加入迁移史或探索过程。

## 5. 集成检查

- [x] 5.1 执行 `pnpm typecheck && pnpm lint && pnpm test && pnpm build`；验证方式为全部命令退出码为 0，构建产物只供本地验证且未提交。
- [x] 5.2 执行 `openspec validate support-dsh-03-dual-compat --strict`；验证方式为无错误与警告，四个 artifact 均存在且结构有效。
