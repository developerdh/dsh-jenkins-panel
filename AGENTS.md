# AGENTS.md

面向在本仓库工作的 AI 代理（及人类贡献者）的操作手册。**先读本文件，再动手**。
流程性说明（发布、PR）以 [CONTRIBUTING.md](CONTRIBUTING.md) 为准，本文不重复。

## 1. 项目是什么

DeepSeek Harness（dsh）插件：把 Jenkins 的浏览、触发与排障接进 dsh。含两半：

- **host**（Node）：`jenkins_*` AI 工具 + `/jenkins/api/*` 面板路由，唯一持有 Jenkins 凭据、唯一访问 Jenkins。
- **client**（浏览器）：寄生于 dsh 官方右侧栏的面板（总览 / 任务 / 构建详情）与设置界面。

硬性约束（改动前先确认没破坏）：

- 直连 Jenkins REST API，**不引入 jenkins-mcp 或其它中间层**；
- **token 永不进 Config、模型上下文、日志、错误文案**；
- host / client 不得互相 import 运行时模块，类型可共享；
- 面板容器、宽度、层级一律交给宿主右侧栏，插件不自绘。

## 2. 快速开始

```sh
pnpm install
pnpm test          # vitest 单测
pnpm typecheck     # 双 tsconfig（host / client）
pnpm lint          # eslint
pnpm build         # lib/index.js（host）+ lib/client.js（client）
```

- 提交前至少跑通 `pnpm typecheck && pnpm lint && pnpm test`。
- e2e 需要本机已装插件且 dsh web 在跑，见 [tests/e2e/README.md](tests/e2e/README.md)，不纳入 CI。
- `lib/` 是构建产物：**不要手改、不要提交**。本地调试用 junction 把仓库挂到 profile 的 `node_modules`。

## 3. 代码地图

| 路径 | 职责 |
|---|---|
| `src/index.ts` | host 入口：Config、接线顺序、设置收编、注册表/工具/路由装配 |
| `src/routes.ts` | `/jenkins/api/*` 分发（22 个 method + 产物下载） |
| `src/jenkins/client.ts` | Jenkins REST 客户端与错误映射（`mapError`） |
| `src/jenkins/connection.ts` | 连接注册表、`clientFor`、凭据 ref 派生 |
| `src/jenkins/registry.ts` | 触发记录注册表（持久化 / 清理 / 轮询） |
| `src/jenkins/failure-analysis.ts` | 构建失败自动分析回推 |
| `src/jenkins/resolver.ts` | 任务名解析（多候选停下，不自动选） |
| `src/jenkins/settings.ts` | 设置载荷、Config 收编、文件兜底 |
| `src/tools/*` | 24 个 `jenkins_*` 工具（jobs / builds / ops / shared） |
| `src/client/` | 浏览器半：`index.tsx` 入口、`panel/` 视图、`settings-card.tsx`、`api.ts` |
| `docs/design/` | 架构与接口契约 |
| `docs/ui-guidelines.md` | 面板视觉规范 |

细节看 [docs/design/architecture.md](docs/design/architecture.md)（模块与运行时）与
[docs/design/interface-and-data-model.md](docs/design/interface-and-data-model.md)（工具/路由/数据模型契约）。

## 4. 代码约定

- TypeScript ESM；**相对导入必须带 `.js` 后缀**（NodeNext）。`verbatimModuleSyntax` 开启：
  仅类型的导入用 `import type`。
- `strict` 全开。禁止无理由 `any`、`@ts-ignore`；宿主边界类型缺失时用最小结构面 + `as never`/`try-catch` 容错，并在注释说明依据。
- 注释用中文，只写「为什么 / 约束 / 兼容依据」，不写「这里做了什么」式的复述。
- **纯函数抽出来单独导出**（解析、格式化、判定），组件与路由只做编排——单测直接打这些函数。
- 命名：工具 `jenkins_*`；data 属性与设置分区 `dsh-jenkins-panel-*`；CSS 类 `jenkins_*`；文件名 kebab-case。
- 注册即返回 disposer：工具（`ctx.tools.register`）、路由（`ctx.webServer.register`）、槽位（`ctx.slots`）
  一律收进 `ctx.effect` 并在卸载时注销，否则重载会撞重复注册。
- 破坏性操作必须显式确认（默认 dry-run）；日志接口禁止全量拉取，必须带 `tail`/`limit`。
- 错误统一走 `client.ts` 的 `mapError` 产出用户可读文案；不要在调用点另造一套。

## 5. 测试约定

- 布局：源码旁 `src/**/__tests__/*.test.ts`；跨模块契约与冒烟放 `tests/*.test.ts`。
- 新增/改动行为**必须带测试**；纯函数优先，其次用注入的假 client（不要打真实 Jenkins）。
- 修 bug 时先写一个能复现的用例，再改实现。
- 涉及契约（工具入参/返回、路由 method、数据模型）时同步更新 `tests/contract.test.ts`
  与接口文档表格。

## 6. 文档撰写风格

### 6.1 语言与结构

- 中文、书面语、结论先行；**不写 emoji、感叹号、营销形容词**（"强大/优雅/无缝"）。
- 一段只讲一件事；能用表格就不用长段落，能用一行就不用三行。
- 术语固定：任务（job）、构建（build）、触发记录（trigger record）、连接（connection）、
  面板（panel）、运行中/在途（in-flight）。字段名、工具名、路由名用反引号标出。
- 示例必须用真实字段名与真实命令，不臆造不存在的参数。
- **单一事实源**：同一内容只在一处写，其它地方给链接；发现重复即合并。

### 6.2 `CHANGELOG.md`

- 面向**使用者**写「变化了什么、影响什么」，不写实现内幕、不做技术论证、不带任务编号。
- 每条 1–2 行，句式统一为「现象/变更 + 结果」，与同节既有条目同颗粒度。
- 不带「用户报障」「实测」「勘误」等来源标记；不写 `\x1b` 转义、内部函数名等细节。
- 分类只用 `新增 / 变更 / 修复 / 移除`；同一条只归一类，按影响面排序。

### 6.3 `docs/design/*`

- 只写**当前**事实与契约：现在时、陈述句。代码是唯一依据，文档随实现更新。
- **禁止**：版本演进史、决策记录、废弃方案对比（`~~旧方案~~ → 新方案`）、实测探针表、
  迁移过程、「勘误/报障/0.1.x 实测」等来源注记。需要长期保留的理由写进代码注释，不进设计文档。
- 章节编号是外部引用锚点（代码注释、文档互链都引用 `§x.y`）：**调整结构时同步全仓引用**
  （`grep -rn "architecture.md §" src docs`），或直接保留原编号。
- 接口文档里的表格与 `src/jenkins/types.ts` 必须逐字段一致；不一致时改文档或改类型，不允许含糊。
- 新增模块时补一句职责即可，不写实现步骤；实现细节靠代码注释承载。

### 6.4 对比示例

| 场景 | 不要写 | 应当写 |
|---|---|---|
| CHANGELOG | 面板「自动跟随」走 `logText/progressiveText` 原始流，其中内嵌 Console Note（`\x1b[8mha:////…`）与 ANSI/OSC 转义……（5 行推导） | 面板日志中的 console note 与 ANSI 转义噪声已清理，与 Jenkins 控制台纯文本一致。 |
| 设计文档 | ~~0.1.1 采用自绘容器~~ → 0.1.5 迁入官方右侧栏（附实测 V1–V6） | 面板注册为官方右侧栏页签，几何与开合由宿主承担。 |
| 设计文档 | 连接名依据：V4 方案 A 实测于 dsh 0.1.1-rc.2，`get()` 不存在…… | 凭据 ref = `JENKINS_TOKEN_<NAME>`（连接名大写、`-`→`_`）。 |

### 6.5 改动纪律

- 改行为就改对应文档章节；改文档不顺带重排无关段落（避免 diff 噪声）。
- 提交前自检：新增段落是否回答了「当前是什么」，而不是「当初为什么」？
  同一信息是否已在别处出现过？标题层级是否与同级章节一致？

## 7. 提交与自检

提交信息用 Conventional Commits + 中文标题（`feat:` / `fix:` / `docs:` / `chore:` / `ci:`），
一个提交只做一件事；发布流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。

提交前检查：

- [ ] `pnpm typecheck && pnpm lint && pnpm test` 全绿
- [ ] 行为变更配了测试；契约变更同步了文档表格
- [ ] 没有提交 `lib/`、`*.tgz`、本地 profile 数据
- [ ] 文档符合 §6，没有把历史与决策写进 `docs/design/*`
