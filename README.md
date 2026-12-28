# dsh-jenkins-panel

[![CI](https://github.com/developerdh/dsh-jenkins-panel/actions/workflows/ci.yml/badge.svg)](https://github.com/developerdh/dsh-jenkins-panel/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-jenkins-panel.svg)](https://www.npmjs.com/package/dsh-jenkins-panel)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

面向 Jenkins 的 [DeepSeek Harness](https://www.deepseek.com) (dsh) 插件：让 dsh 里的 AI 直接触发、跟踪、排查 Jenkins 构建，并提供一个 dsh 官方右侧栏可视化面板。

> DeepSeek Harness (dsh) plugin for Jenkins: AI-invocable `jenkins_*` tools, a panel on the dsh official right-sidebar, connection & token settings card, and automatic build-failure analysis pushed back into the triggering session.

## 功能

- **AI 工具（host 半）**：24 个 `jenkins_*` 工具按用途分层，默认向模型提供 15 个（构建触发/状态/日志/历史、任务搜索与智能解析、队列、重试/取消与连接清单），其余 9 个低频或破坏性工具可在配置页按需开启；触发成功自动写入触发记录注册表（持久化，跨重启保留）。
- **右侧栏面板（client 半）**：接入 dsh 官方右侧栏，含总览（对话触发的构建记录 + 状态过滤实时刷新）、任务（多连接切换 + 多层级折叠树 + 搜索）、构建详情（日志 tail/分段/自动跟随、产物下载、工作空间清理）；桌面应用 `Ctrl+J`（Web Windows `Ctrl+Alt+J`）打开或收起面板，收起不丢失浏览状态。
- **失败自动分析**：对话触发的构建失败（FAILURE）后，自动向触发会话回推一条分析任务书，由会话内 AI 只读排查日志并输出结构化失败总结（结论 / 关键报错 / 可能原因 / 修复建议）。可在配置页关闭。
- **连接与凭据**：多 Jenkins 连接管理走 dsh 官方设置页分区；每连接 Token 存 dsh 凭据服务（credential-ref），明文不落配置。
- **配置页（dsh 0.2.0+，三处入口同源）**：① 设置页「Jenkins 连接」分区；② 插件管理页的插件配置（`plugins.bundle.config` / `plugins.row.config` 槽位）；③ 侧边栏面板头部的设置齿轮（在面板内以覆盖层打开，不用跳转设置页）。配置页由三个折叠块组成——**连接管理**（默认展开）、**高级配置**（默认收起，含失败自动分析与 `registry.*` 三项）与 **AI 工具**（默认收起，13 个可选工具逐项开关）；连接与高级配置改动保存后立即生效，工具开关保存后插件重载生效；配置持久化到 profile patch（经宿主 ConfigEditor 校验/持久化），宿主无 ConfigEditor 时降级本地文件。

## 安装

前置：dsh 0.2.0-rc.2、0.3.0-rc.1 或 0.4.0-rc.1 及更高的 0.4.x 版本（web profile）。本插件 peer 依赖 `@deepseek-ai/dsh-* ^0.2.0-rc.2 || ^0.3.0-rc.1 || ^0.4.0-rc.1`，**不兼容 0.1.x**。

```sh
# npm 发布版（推荐，构建产物随包分发）
dsh plugin --profile <name> add dsh-jenkins-panel@<version>
```

`<version>` 取 [npm](https://www.npmjs.com/package/dsh-jenkins-panel) 或
[Releases](https://github.com/developerdh/dsh-jenkins-panel/releases) 上的版本号（例如 `0.2.4`）；
正式版发布在 npm 的 `latest` dist-tag 上，`-rc.N` 预发布版发布在 `prerelease` dist-tag 上。

也可以直接从 GitHub 安装（仓库内 `prepare` 脚本会在安装时自动构建）：

```sh
npm install github:developerdh/dsh-jenkins-panel
```

每次版本发布（`v*` tag）会由 CI 自动构建并挂到 [Releases](https://github.com/developerdh/dsh-jenkins-panel/releases)，可下载 `dsh-jenkins-panel-<版本>.tgz` 后 `npm install <tgz 路径>` 安装。

安装后在 dsh 设置页「Jenkins 连接」分区配置连接（URL/用户名/超时）与每连接 Token，重载页面即可在左侧栏全局面板列表与右侧栏入口看到面板。

## 配置速览

| 配置段 | 默认值 | 界面入口 | 说明 |
|---|---|---|---|
| `defaultConnection` | `default` | 连接管理 | 缺省连接名 |
| `connections` | `[]` | 连接管理 | 连接清单（name/url/username/timeout；name 参与凭据 ref 派生，需唯一） |
| `registry.maxPerSession` | `200` | 高级配置 | 每会话保留的触发记录条数（10–10000） |
| `registry.ttlDays` | `30` | 高级配置 | 触发记录保留天数（1–3650） |
| `registry.pollIntervalMs` | `15000` | 高级配置 | 在途构建状态轮询间隔（1000–600000） |
| `analysis.enabled` | `true` | 高级配置 | 构建失败自动分析总开关（含常驻轮询） |
| `analysis.tailLines` | `100` | 高级配置 | 分析任务书建议的首拉日志行数（1–1000） |
| `tools.*` | 4 开 / 9 关 | AI 工具 | 13 个可选 AI 工具的开关（默认开：`build_retry`、`build_cancel`、`queue_cancel`、`connection_list`） |

> 高级配置项的改动保存后立即生效（重建轮询定时器与分析 handler），无需重载插件；`tools.*` 改动保存后经插件重载生效，无需重启 dsh 或 profile。

## 本地开发

> 界面规范（配置页的布局/组件/交互/文案条款，含提交前检查清单）见 [docs/ui-guidelines.md](./docs/ui-guidelines.md)。

```sh
pnpm install
pnpm build      # host 半（tsup）+ client 半（esbuild → ModuleLoader 协议产物）
pnpm test       # vitest 单测
pnpm lint       # eslint
pnpm typecheck  # tsc 双 tsconfig
```

挂载调试：`cordis.patch.yml` 向 profile 组合插入本插件（`dsh web --patch ./cordis.patch.yml`）。

## 文档

| 文档 | 内容 |
|---|---|
| [docs/design/architecture.md](./docs/design/architecture.md) | 架构：host/client 双半结构、工具、配置与凭据、右侧栏面板、关键实测结论与决策记录 |
| [docs/design/interface-and-data-model.md](./docs/design/interface-and-data-model.md) | 工具契约、数据模型、Jenkins REST 映射、面板 host 路由 |
| [docs/ui-guidelines.md](./docs/ui-guidelines.md) | 界面规范：布局、组件、交互与文案条款 |
| [CHANGELOG.md](./CHANGELOG.md) | 版本更新日志 |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | 开发环境、提交规范、PR 与发布流程 |

## 参与贡献

Issue 与 PR 都欢迎：缺陷请用 [Bug 模板](https://github.com/developerdh/dsh-jenkins-panel/issues/new?template=bug.yml)，
功能建议用 [Feature 模板](https://github.com/developerdh/dsh-jenkins-panel/issues/new?template=feature.yml)。
安全漏洞请按 [SECURITY.md](./SECURITY.md) 私密报告，不要开公开 Issue。

## 兼容性

| 插件版本 | dsh 版本 | 说明 |
|---|---|---|
| 0.2.4 | `^0.2.0-rc.2` 或 `^0.3.0-rc.1` 或 `^0.4.0-rc.1` | 正式版；新增 dsh 0.4.x 支持、AI 工具开关与面板快捷键开关、构建参数默认收起 |
| 0.2.3 | `^0.2.0-rc.2` 或 `^0.3.0-rc.1` | 正式版；触发/重试/取消等待执行确认并返回构建号；入口迁至左侧栏全局面板列表 |
| 0.2.2（rc） | `^0.2.0-rc.2` 或 `^0.3.0-rc.1` | 同时支持 dsh 0.2.0 与 0.3.0；插件管理页显示 Jenkins 图标 |
| 0.2.1（rc） | `^0.2.0-rc.2` | 配置页两折叠块、面板内设置入口 |
| 0.2.0（rc） | `^0.2.0-rc.2` | 适配 dsh 0.2.0，插件管理页配置入口 |
| 0.1.x（rc） | `^0.1.5-rc.1` | 首个公开版本，**已不再支持** |

## 商标与归属

- **Jenkins®** 是 [LF Charities, Inc.](https://www.linuxfoundation.org/)（Linux Foundation 关联非营利机构）的注册商标。
- 本插件为独立的第三方工具，与 Jenkins 官方项目及 LF Charities 无隶属或背书关系；名称与图标仅用于指示对 Jenkins 的兼容与集成。
- 插件内使用的 Jenkins 图标取自 [jenkins.io](https://www.jenkins.io/) 官方资产，依据 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) 许可分发，署名 Jenkins 项目（来源：https://jenkins.io/ ）。

## License

[MIT](./LICENSE)
