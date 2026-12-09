# 贡献指南

本仓库是 DeepSeek Harness（dsh）的 Jenkins 插件。欢迎提交 Issue 与 PR。

## 环境

- Node.js ≥ 18（CI 用 22）
- pnpm 10（版本由 `package.json` 的 `packageManager` 固定，建议用 `corepack enable`）

```sh
pnpm install
```

## 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm build` | host 半（tsup）+ client 半（esbuild，产出 dsh ModuleLoader 协议产物） |
| `pnpm test` | vitest 单测（`src/**` 与 `tests/*.test.ts`） |
| `pnpm test:watch` | 单测 watch 模式 |
| `pnpm typecheck` | 双 tsconfig 类型检查 |
| `pnpm lint` | eslint |

提交前请至少跑通 `pnpm typecheck && pnpm lint && pnpm test`，CI 会重复这三个检查。

e2e（真实浏览器，需要本机已安装插件并跑着 dsh web）见 [`tests/e2e/README.md`](tests/e2e/README.md)，不纳入 CI。

## 依赖维护

不启用 Dependabot 的版本升级 PR：单人维护下批次噪声与跨大版本兼容成本高于收益，
安全类问题由仓库的 Dependabot 告警提示。

常规升级每月人工评估一次：

```sh
pnpm outdated
pnpm audit
```

升级后跑 `pnpm typecheck && pnpm lint && pnpm test`。两类容易踩的兼容问题：
`typescript` 需等 `typescript-eslint` 支持对应大版本；`@types/node` 的主版本应与
`package.json` 的 `engines` 及 CI 的 Node 版本对齐。

## 工程结构

```
src/
├─ index.ts               # host 入口：配置校验、注册表/客户端/工具/路由接线
├─ routes.ts              # host 路由 /jenkins/api/*
├─ jenkins/               # Jenkins REST 客户端、连接、凭据 ref、触发记录注册表、失败自动分析
├─ tools/                 # 24 个 jenkins_* 工具（对模型可见）
├─ client/                # 浏览器半：右侧栏面板、配置卡片、ModuleLoader 协议产物入口
└─ types/                 # 宿主类型声明
tests/                    # 契约对拍、冒烟、e2e
docs/design/              # 架构、接口与数据模型、界面规范
```

面向贡献者的设计说明见：

- [`docs/design/architecture.md`](docs/design/architecture.md)
- [`docs/design/interface-and-data-model.md`](docs/design/interface-and-data-model.md)
- [`docs/ui-guidelines.md`](docs/ui-guidelines.md)

## 提交信息

采用 Conventional Commits，标题用中文描述（沿用仓库历史风格）：

```
feat: 面板内可直接打开配置页
fix: 构建详情耗时在构建中不刷新
docs: 补充 e2e 说明
chore: 升级 devDependencies
```

- 一个提交只做一件事；重构与行为变更分开；
- 正文说明「为什么」，必要时补影响面（host / client / 配置 / 兼容）；
- 不要提交构建产物（`lib/`、`*.tgz`）与本地 profile 数据。

## PR

1. 从 `main` 切分支（`feat/xxx`、`fix/xxx`）；
2. 保证 CI 绿（lint / typecheck / test / build）；
3. PR 描述写清动机、改动点、验证方式；涉及界面改动的附截图或录屏；
4. 单一维护者会直接按 squash 或 merge 合入。

## 版本与发布（维护者）

发布说明以 [`CHANGELOG.md`](CHANGELOG.md) 为**唯一真源**；tag 只承载版本标识与流水线触发。

```sh
# ① 写 CHANGELOG：把 [Unreleased] 改成  ## [x.y.z] - YYYY-MM-DD
#    新版本段写清 新增/变更/修复/移除，面向使用者，不写内部流程与任务编号
# ② 升 package.json 的 version，与 CHANGELOG 章节号一致
git commit -am "chore(release): x.y.z"
git push origin main

# ③ 打 tag 并推送（tag message 一行即可，发布说明不在 tag 里）
git tag -a vx.y.z -m "vx.y.z"
git push origin vx.y.z
```

`v*` tag 推送后，`.github/workflows/release.yml` 会：

- 校验 **tag 版本 = package.json version = CHANGELOG 章节号**，缺章节直接失败（不会发出没有说明的 Release）；
- 跑 lint / typecheck / test / build，`npm pack` 后发布到 npm（含 `-` 的版本走 `prerelease` dist-tag，同版本已存在则跳过）；
- 调 `scripts/release-notes.mjs <version>` 生成正文（CHANGELOG 本节 + 自上个 tag 起的 feat/fix 等提交 + 安装命令），再建或更新 Release。

打 tag **之前**可以先在本地预览正文：

```sh
node scripts/release-notes.mjs x.y.z
```

- 含 `-` 的版本号自动标为 prerelease 并发布到 npm 的 `prerelease` dist-tag；
- Release 正文 = tag message + 自上个 tag 以来的提交清单 + 安装命令，全自动组装；
- 同版本重复触发幂等（npm 已存在则跳过，Release 已存在则覆盖资产）。

## 文档

设计文档改动请与代码同步：改了行为就改对应 §，不要留过期描述。
文档写作风格与代理协作约定见 [`AGENTS.md`](AGENTS.md)。
