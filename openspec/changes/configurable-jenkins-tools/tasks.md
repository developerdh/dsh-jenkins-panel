# Tasks

## 1. 工具分层与 Config 形状

- [x] 1.1 在 `src/tools/index.ts` 导出 `REQUIRED_TOOLS`（11 个）与 `OPTIONAL_TOOLS`（13 个）只读清单；新增单测断言两清单无交集、并集等于三组 `define*Tools` 返回的全部 24 个工具名，且常驻集合与失败分析依赖的工具一致
- [x] 1.2 在 `src/index.ts` 的 `ConfigShape` 与 `Config` 增加 `tools` 段，为 13 个可选工具声明布尔字段，4 个默认 `true`、9 个默认 `false`；新增单测校验 Schema 默认值与 `OPTIONAL_TOOLS` 逐项一致、字段缺席时取值回落默认

## 2. 注册层按开关过滤

- [x] 2.1 修改 `registerJenkinsTools(ctx, deps, enabled)`：常驻工具恒注册，可选工具仅在 `enabled` 含其名时注册；保持单个 `ctx.effect` 与逆序 disposer 逻辑不变；新增单测用假 `ctx.tools.register` 验证默认配置注册 15 个、全开注册 24 个、全关注册 11 个、反复开关无重复注册
- [x] 2.2 在 `src/index.ts` 的 `apply()` 中把 Config 的工具开关传给 `registerJenkinsTools`，并把开关纳入 `SettingsPayload` / `advancedOf` 的取值口径；新增单测验证旧载荷（无 tools 段）按默认生效

## 3. 载荷与持久化通路

- [x] 3.1 扩展 `src/jenkins/settings.ts` 的 `SettingsPayload`、`normalizeAdvanced`、`writeSettingsToConfig`、`mergeFileOverConfig` 与 `ADVANCED_LIMITS`（如需），使工具开关随高级配置一同归一与持久化；新增单测覆盖字段缺席、形状非法、跨入口一致三类分支
- [x] 3.2 扩展 `src/routes.ts` 的 `settings.get` / `settings.update` 载荷，使工具开关经自建路由读写；新增单测验证一次 `settings.update` 写入同时携带高级配置与工具开关

## 4. 配置界面

- [x] 4.1 在 `src/client/settings-card.tsx` 增加「AI 工具」折叠块与默认值常量、摘要、脏检测、草稿校验、`sectionSetOp` / `settingsPayloadOf` 入参扩展；新增纯函数单测覆盖默认值、摘要实时变化、未保存标记、放弃修改、单次写入载荷
- [x] 4.2 渲染 13 个开关项（中文名 + 开关 + 说明图标），每项挂 `InfoTip`：首行显示工具完整 name、次行写明关闭影响；破坏性工具补写不可逆后果，`view_jobs` 写明依赖 `view_list`；按 UI 规范 §4.2/§4.6 实现并补样式断言与像素实测
- [x] 4.3 更新 `connectionBlockState`：连接表单打开时隐藏 AI 工具区块；收起态显示开启数量摘要；新增对应纯函数单测
- [x] 4.4 将保存回执文案改为「插件重载后生效」，并在宿主 `configEditor` 缺席时如实说明需手动重载；新增文案断言

## 5. 文档与集成验证

- [x] 5.1 更新 `docs/design/architecture.md` 与 `docs/design/interface-and-data-model.md` §3，写明工具分层、开关默认值与生效方式；更新 `README.md` 配置速览表与 `CHANGELOG.md`，说明默认可见工具由 24 个降为 15 个
- [ ] 5.2 运行 `pnpm typecheck && pnpm lint && pnpm test` 全绿，并在运行中的 dsh 内确认：默认 15 个工具可见、关闭可选工具后插件重载生效、两个入口开关取值一致、工具描述文本未变化

## Workflow follow-up

- 代码评审通过并合并后归档本变更（`openspec archive configurable-jenkins-tools`），确认 `openspec/specs/tool-availability/spec.md` 与 `openspec/specs/plugin-settings-ui/spec.md` 与 delta 一致。
