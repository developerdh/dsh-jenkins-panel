# Tasks

## 1. host 持久化形状（settings.ts）

- [x] 1.1 把 `SavedSettings` 扩展为 `SettingsPayload`（连接 + 可选 `analysis` / `registry`），读旧文件时高级字段留空而非补 0，验证：`src/jenkins/__tests__/settings-migration.test.ts` 新增“旧两字段文件读入后高级字段为 undefined”用例并跑通
- [x] 1.2 `writeConnectionsToConfig` 改为 `writeSettingsToConfig`：以 `{...current, ...next}` 合并写入，保留 `panel` 等未编辑字段，验证：单测断言合并后 `current.panel` 未被覆盖
- [x] 1.3 `adoptOrMigrateSaved` 适配新形状（写入仍只包含文件里真实存在的字段），验证：迁移单测覆盖“文件含高级字段 / 不含高级字段”两条路径

## 2. host 运行时重配（registry.ts / index.ts）

- [x] 2.1 `TriggerRegistry` 支持 `updateOptions(partial)` 并在 `start()` 时按最新 options 重挂定时器（`options` 由 readonly 改为可合并），验证：registry 单测断言改小 `pollIntervalMs` 后定时器按新间隔触发
- [x] 2.2 在 `apply()` 中抽出 `applyRuntimeSettings(next)`：`triggerRegistry.updateOptions` + `start()` + 用新 `tailLines` 重建失败分析 handler，验证：单测 + 本地 `dsh` 手测保存后间隔变化
- [x] 2.3 `settings.update` 接线：有 `configEditor` 走整段写（重载生效），无 `configEditor` 走 `saveSettings` + `applyRuntimeSettings`，验证：typecheck 通过，并在本机（无 editor）手测保存后立即生效

## 3. 路由载荷与校验（routes.ts / api.ts）

- [x] 3.1 `settings.get` 返回扩展载荷（连接 + `analysis` + `registry`），验证：`src/__tests__/routes.test.ts` 新增断言
- [x] 3.2 `settings.update` 接受可选 `analysis` / `registry`，越界与小数按设计钳制或拒绝，连接唯一性校验行为不变，验证：routes 单测覆盖合法值、越界值、非整数、连接重名四种情况
- [x] 3.3 `src/client/api.ts` 的 `JenkinsSettings` 增加可选高级字段并复用为请求类型，验证：`pnpm typecheck` 通过

## 4. 折叠块与两列布局（settings-card.tsx / jenkins.module.css）

- [x] 4.1 新增折叠块组件：`▾/▸` 头部按钮 + `aria-expanded` + 主体按状态隐藏；连接管理默认展开、高级配置默认收起，验证：`defaultOpen` 纯函数单测 + `pnpm` 手测键盘可切换
- [x] 4.2 连接表单改两列栅格（名称/超时、用户名/Token 同排，URL 独占整行）并把字段 label 列收窄，验证：浏览器实测 760px 宽下不换行错位，CSS 文本断言包含 `grid-template-columns: 1fr 1fr`
- [x] 4.3 实现表单态显隐：新增/编辑时隐藏其它连接卡片、新增按钮与高级配置块，块头显示“新增中/编辑 X”，验证：`viewStateOf()` 纯函数单测覆盖空闲/新增/编辑三态 + 手测取消后恢复

## 5. 高级配置表单与保存

- [x] 5.1 抽出纯函数：`advancedOfSection`（容错取值）、`validateAdvanced`（整数与范围）、`advancedSetOp`（native 整段 set）、`advancedPayload`（路由载荷）、`advancedSummary`（块头摘要）、`isAdvancedDirty`，验证：新增单测覆盖默认值、边界值、非法值、脏检测
- [x] 5.2 实现高级配置区块 UI：五个控件 + 保存/放弃 + 未保存徽标 + 错误提示（`role="alert"`），验证：手测脏状态与错误呈现，保存中禁用写操作
- [x] 5.3 接线保存：native 通路走 `advancedSetOp`（一次 mutate），设置页/降级通路走 `settings.update`（一次请求），验证：单测断言两种载荷形状 + 两入口手测保存
- [x] 5.4 删除原「失败自动分析」独立卡片，其状态并入高级配置块头摘要，验证：`plugin-page-config.test.ts` 的 `summaryTextOf` 用例更新后通过，界面不再出现独立卡片

## 6. 字段说明气泡

- [x] 6.1 实现 `placeTooltip(anchor, tip, viewport, opts)` 纯函数：优先上方、空间不足翻转下方、水平夹取、箭头在气泡内对齐，验证：node 单测覆盖“上方放得下 / 上方不足 / 左右贴边 / 双向都紧张”四种边界
- [x] 6.2 实现 `InfoTip` 组件：`createPortal` 到 `document.body` + `position: fixed` + `useLayoutEffect` 先量后定 + `scroll`/`resize` 重算 + `Esc` 关闭 + `aria-describedby`，验证：手测悬停、键盘聚焦、面板内滚动、窗口缩放
- [x] 6.3 气泡样式：复用不透明底座 `--dsw-alias-bg-layer-3`、描边 `--dsw-alias-border-l2`、阴影 `--dsw-shadow-lv3`、11.5px 字号、`max-width: 260px`、顶层 `z-index`，验证：新增 CSS 文本断言（同 `css-menu-surface.test.ts` 手法）锁死“不透明 + fixed + 顶层”

## 7. 文案精简与文档

- [x] 7.1 删除顶部说明段、名称/Token 字段 hint、连接卡片底部 note、分析卡说明句，保留必填标记/单位/错误/回执，验证：界面检查确认这些文案不再渲染，`grep` 源码中对应字符串仅剩注释
- [x] 7.2 更新 README：插件页配置一行补充“高级配置”，配置速览表标注哪些项可在界面修改，验证：README 表格与 `Config` schema、UI 字段三方对照一致

## 8. 面板内设置入口（panel-host.tsx）

- [x] 8.1 面板头部右侧新增设置图标按钮：16×16 线性 SVG + `.jenkins_iconBtn` 命中区 + `margin-left:auto`，带 `aria-label="设置"` 与 `aria-expanded` 激活态，验证：手测鼠标点击与键盘 Enter 均可开合，无连接时按钮仍可见
- [x] 8.2 实现面板内覆盖层：内容区覆盖、头部保留、内部独立滚动，`Esc` / 点击遮罩 / 再点图标均可关闭，底层视图（总览/任务/详情）与滚动位置不重置，验证：三种视图各开合一次并核对返回状态
- [x] 8.3 覆盖层容器声明 `container-type: inline-size`，`@container (max-width: 640px)` 时字段降为单列，验证：把面板拖窄到约 520px 无横向溢出，CSS 文本断言包含 `@container`
- [x] 8.4 `SettingsCard` 增加可选 `onChanged` 回调并在 native mutate 与路由 update 成功路径各调用一次；面板接入后递增 `refreshToken`，验证：单测断言回调被调用且失败路径不调用，手测新增连接后面板数量即时刷新
- [x] 8.5 空态文案改为指向面板内设置入口（不再出现「设置 → Jenkins 连接」），验证：无连接时文案与图标位置一致，`grep` 源码确认旧文案仅存在于注释

## 9. 集成验证

- [ ] 9.1 三处入口端到端手测：设置页改分析开关 → 插件页与面板内读到相同值；改轮询间隔保存 → 观察立即生效；连接表单态显隐；气泡贴边不被裁剪；面板内新增连接后面板即时刷新，验证：逐项记录实测结果
- [x] 9.2 `pnpm test`、`pnpm typecheck`、`pnpm lint` 全部通过，验证：三条命令均为绿色

## Workflow follow-up

- 实现完成并通过评审后归档 change：`openspec archive settings-advanced-config`，归档后确认 `openspec/specs/plugin-settings-ui/spec.md` 已生成且 Purpose 完整。
