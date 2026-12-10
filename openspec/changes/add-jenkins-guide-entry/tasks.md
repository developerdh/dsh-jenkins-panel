# Tasks

## 1. 分支与前置

- [x] 1.1 从 `main` 创建 `feat/jenkins-guide-entry` 分支并确认工作区干净；验证：`git branch --show-current` 输出该分支、`git status --porcelain` 为空

## 2. 类型镜像

- [x] 2.1 在 `src/client/types/dsh-0.2.0.d.ts` 的 `SidebarRightTabsFace.register` 入参补 `guide`（`id`/`order`/`title`/`description?`/`commandId?`/`icon?`）与 `multiple?`/`keepMounted?` 最小面，`SidebarRightFace` 补 `commandTarget(target)` 与 `openTabFromTarget(kind, target)`，并声明 `ctx.shortcuts.register(command)` 最小面；验证：`pnpm typecheck` 通过

## 3. 开始页卡片

- [x] 3.1 抽出导出的 `GUIDE_ENTRY` 常量（`id: 'panel'`、`order: 40`、标题「Jenkins 面板」、一行描述、`commandId: 'jenkins.panel'`），在 `src/client/panel/mount.tsx` 的页签类型注册中作为 `guide: [GUIDE_ENTRY]` 传入；验证：新增单测断言 order 为 40、标题与描述文案、commandId，且注册调用包含该数组
- [x] 3.2 确认卡片打开路径仍走既有 kind/title（不带 `patterns`、不改 `TAB_KIND`），卡片点击后打开现有页签；验证：现有 `src/client/__tests__/entry-contract.test.ts` 与 `panel/__tests__/mount.test.ts` 通过
- [x] 3.3 卡片图标复用面板头部/左栏入口的同一份 Jenkins 资产（`JenkinsGuideIcon` 渲染 `JENKINS_ICON_DATA_URL`，只消费 `size`/`className`）；验证：单测断言 `GUIDE_ENTRY.icon` 即该组件、`src` 与资产一致、默认 22 / 传入 26

## 4. 快捷键

- [x] 4.1 新增 `src/client/shortcut.ts`，导出 `JENKINS_PANEL_COMMAND = 'jenkins.panel'`、`SHORTCUT_DEFAULTS`（`desktop:macos`/`desktop:windows`/`desktop:linux` = `primary+KeyJ`，`web:windows` = `primary+alt+KeyJ`，不含 `web:macos`/`web:linux`）与 `createPanelShortcut(ctx)`（`resolve` 用 `commandTarget` + `openTabFromTarget`，无可见会话返回 `blocked`）；验证：单测断言 profile 集合、键位、`regions`/`modals`，以及 `resolve` 在 target 缺失/存在时的两种返回值
- [x] 4.2 在 `src/client/index.tsx` 用嵌套 `ctx.inject(['shortcuts'], ...)` + `ctx.effect` 注册该命令，disposer 随插件卸载注销；验证：单测用假 ctx 断言注册一次、卸载时调用 disposer，且快捷键服务缺席时不抛错

## 5. 降级与集成

- [x] 5.1 补齐降级：`shortcuts` 缺席时跳过命令注册但保留卡片（卡片无键帽），`sidebarRightTabs` 缺席时保持既有 no-op；验证：单测覆盖两条降级路径
- [x] 5.2 全量校验：`pnpm typecheck && pnpm lint && pnpm test` 全绿；验证：命令退出码为 0

## 6. 文档

- [x] 6.1 `docs/design/architecture.md` §3.1 槽位表补一行「开始页入口（`guide` 条目）+ `jenkins.panel` 快捷键」，与代码一致，不写决策史；验证：表格行与 `mount.tsx`/`shortcut.ts` 的 id、order、键位逐项核对
- [x] 6.2 `CHANGELOG.md` 增一条面向使用者的变化（开始页新增 Jenkins 入口，桌面 Ctrl+J 打开，可在快捷键设置中改键）；验证：条目符合 §6.2 句式，不出现实现细节

## 7. 运行验证

- [ ] 7.1 `pnpm build` 产出新的 `lib/client.js`，重启或重载插件后刷新 GUI；验证：右侧栏开始页出现第四张卡片「Jenkins 面板」，位于「浏览器」之下，描述可见
- [ ] 7.2 手工验证交互：点击卡片打开 Jenkins 页签；桌面按 `Ctrl+J`（macOS `Cmd+J`）打开；在「设置 → 快捷键」改键后卡片键帽同步；清空绑定后键帽消失；验证：四项逐一观察通过

## Workflow follow-up

- 按 CONTRIBUTING 的提交规范拆分为单个 feat 提交（中文标题），提交前跑通 `pnpm typecheck && pnpm lint && pnpm test`。
- 评审与验收通过后归档该 change。
