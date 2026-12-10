# Proposal

## Why

右侧栏「开始」页（guide 页签）目前只有官方三张卡片：工作区文件、新建终端、浏览器。Jenkins 面板只能从左栏底部图标或触发联动打开，在「开始」页没有任何入口，用户无法像官方面板那样从同一列表进入，也无法用键盘直接打开。

## What Changes

- 页签类型注册增加 `guide` 条目：`order = 40`（排在浏览器之后）、标题「Jenkins 面板」、一行描述；开始页随即出现第四张卡片，点开即打开现有 Jenkins 页签。
- 注册客户端快捷键命令 `jenkins.panel`，默认键位：
  - `desktop:macos` / `desktop:windows` / `desktop:linux`：`primary + KeyJ`
  - `web:windows`：`primary + alt + KeyJ`
  - `web:macos` / `web:linux`：不设默认（浏览器/系统保留组合风险），由用户在「设置 → 快捷键」自行绑定
- 开始页卡片通过 `commandId` 读取快捷键目录，显示有效键帽；用户改键后键帽随目录更新，无需重新注册。
- 本地最小类型镜像补齐 `guide`、`commandId` 与 `ctx.sidebarRight.commandTarget` / `openTabFromTarget` 面。
- 同步 `docs/design/architecture.md` §3.1 槽位表与 `CHANGELOG.md`。

## Capabilities

### New Capabilities

- `panel-entry`: Jenkins 面板在宿主导航中的入口行为——开始页卡片的存在与顺序、快捷键的默认键位与可用性、无宿主服务时的降级。

### Modified Capabilities

（无。现有 `plugin-settings-ui` 不含面板入口行为。）

## Impact

- 客户端代码：`src/client/panel/mount.tsx`（guide 数据）、`src/client/index.tsx`（快捷键接线）、`src/client/types/dsh-0.2.0.d.ts`（类型镜像），可能新增 `src/client/shortcut.ts`。
- 测试：`src/client/__tests__/`（guide 数据与快捷键默认表的纯函数断言）、`tests/contract.test.ts`（如有契约面变化）。
- 宿主依赖：`ctx.sidebarRightTabs.register({ guide })`、`ctx.shortcuts.register`、`ctx.sidebarRight.commandTarget/openTabFromTarget`（DSH 0.2.2-rc.5 已具备，README「扩展席位」「引导页」章节有记载）。
- 无 host 侧改动、无新增配置项、无数据模型变更。
