# Proposal

## Why

插件当前的 peer 依赖范围只有 `^0.2.0-rc.2`。DSH 0.3.0-rc.1 在加载插件前用该范围校验运行时版本，判定不兼容并拒绝插件，导致面板与工具在 0.3 上不可用。需要在保留 0.2.0-rc.2 支持的前提下，使插件在 0.3.0-rc.1 上可安装、可加载、可正常使用。

## What Changes

- 将 7 个 `@deepseek-ai/dsh-*` peer 依赖范围扩展为 `^0.2.0-rc.2 || ^0.3.0-rc.1`，使两个 DSH 版本的兼容性校验均通过；不声明 `engines.dsh`，避免与 peer 形成双份真源。
- 增加契约测试，锁定声明范围对两个目标版本都成立，防止后续误收窄。
- 以 0.2 依赖为开发基线完成类型检查、lint 与单测；另以 0.3 依赖做一次类型检查，并在两个 DSH 版本上验证安装、启动和核心交互。
- 保留现有 client 构建与 CSS 注入方式；0.3 的动态模块图、React 19 与样式残留风险通过双版本验证覆盖。
- 更新 README 前置版本说明与 CHANGELOG；设计文档只记录当前支持矩阵，不记录迁移过程。

## Capabilities

### New Capabilities

- `dsh-compatibility`: 定义插件声明支持的 DSH 运行时版本范围，以及在这些版本上完成安装、加载与核心功能可用性的外部可见行为。

### Modified Capabilities

无。面板入口与配置界面的需求不变。

## Impact

- `package.json` 的 peer 依赖范围与 `pnpm-lock.yaml`。
- 契约测试与验证矩阵（0.2 基线 + 0.3 类型检查 + 双版本安装/启动验证）。
- `README.md`、`CHANGELOG.md` 与 `docs/design/*` 中的当前支持版本陈述。
- 不涉及 Jenkins REST 客户端、工具契约、路由契约、凭据处理与配置持久化逻辑的改动。
