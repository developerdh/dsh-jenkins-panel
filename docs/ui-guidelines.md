# 配置界面 UI 规范

本规范规定本插件 Web 界面（设置页分区、插件管理页配置、侧边栏面板内设置及面板各视图）的布局、视觉与交互要求。文中条款对新增界面与界面改动均有约束力；确需偏离时，先修改本规范并说明理由，再改代码。

---

## 1. 布局

### 1.1 容器与列宽

```css
.page { width: 100%; max-width: 760px; margin: 0 auto; }
```

- 内容列宽不超过 **760px**；
- 容器变宽时整体**水平居中**，不得贴左；
- 相邻卡片间距 **16px**。

### 1.2 折叠块

```css
.fold       { border: 1px solid var(--dsh-border); border-radius: var(--dsh-radius-xl);
              background: var(--dsh-bg-elev); box-shadow: var(--dsh-shadow-card); overflow: hidden; }
.foldHead   { display: flex; align-items: center; gap: 10px; padding: 10px 14px; background: var(--dsh-bg-base); }
.foldToggle { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; }
.foldName   { font-weight: 600; font-size: 13.5px; }
.foldMeta   { font-size: 11px; color: var(--dsh-text-3); 单行省略; }
.foldBody   { padding: 12px 14px 14px; border-top: 1px solid var(--dsh-border); gap: 12px; }
```

- 块头结构固定为 **展开指示 + 名称 + 状态摘要（+ 徽标）**，右侧可挂动作按钮；
- 整行可点，用 `<button aria-expanded>` 承载；
- 展开指示用文本字形 `▾ / ▸`，与任务树保持一致，不引入第二套图标；
- 摘要必须是实时状态（`2 个连接 · 默认 MAIN`、`轮询 15s · 分析开 · tail 100`），收起状态下也能读到关键信息。

### 1.3 字段栅格

```css
.fields      { display: grid; grid-template-columns: 1fr 1fr; column-gap: 18px; }
.field       { display: grid; grid-template-columns: 104px 1fr; column-gap: 10px; row-gap: 4px; margin-bottom: 12px; }
.fieldWide   { grid-column: 1 / -1; }
```

- 字段默认**两列**；只有长字段（URL、说明性长文本）独占整行；
- 标签列固定 **104px**、右对齐、单行不换行（`white-space: nowrap`）；
- 标签内含图标时，图标必须与文字同处一条中线（见 1.4）。

### 1.4 标签与控件的垂直关系

- 常规输入行：标签 `padding-top: 9px`，与输入框首行对齐；
- 矮控件行（开关等）：该行 `align-items: center`，并把该行标签的顶距归零，否则控件看起来比标签"高一截"；
- 非满高控件避免行内排版（用 `display: block`），否则基线偏移会再叠加约 1px。

### 1.5 窄容器

面板内等容器宽度与视口无关，降列必须用**容器查询**，不得用媒体查询：

```css
.sheet { container-type: inline-size; }
@container (max-width: 640px) {
  .sheet .fields { grid-template-columns: 1fr; }
}
```

---

## 2. 颜色与令牌

颜色一律取自 DSH 令牌，不得写死主题色。浮层组件使用带 fallback 的 `--dsw-*` 令牌。

| 用途 | 令牌 |
|---|---|
| 主文本 / 次文本 / 弱文本 | `--dsh-text` / `--dsh-text-2` / `--dsh-text-3` |
| 描边 / 强描边 | `--dsh-border` / `--dsh-border-strong` |
| 卡片底 / 字段底 / 面板底 | `--dsh-bg-elev` / `--dsh-bg-field` / `--dsh-bg-base` |
| 强调色 / 淡底 / 描边 | `--dsh-accent` / `--dsh-accent-soft` / `--dsh-accent-border` |
| 状态 | `--dsh-st-ok` / `--dsh-st-warn` / `--dsh-st-fail` |
| 圆角 | `--dsh-radius-m`（控件）/ `--dsh-radius-xl`（卡片、浮层） |
| 阴影 | `--dsh-shadow-card` / `--dsh-shadow-card-hover` / `--dsh-shadow-pop` |
| 浮层（带 fallback） | `var(--dsw-alias-bg-layer-3, var(--dsh-bg-elev2))`、`var(--dsw-alias-border-l2, var(--dsh-border-strong))`、`var(--dsw-shadow-lv3, var(--dsh-shadow-pop))` |

浮层（下拉、气泡、弹层）的底色必须使用**不透明**令牌，不得直接使用半透明菜单令牌作为唯一底色。

---

## 3. 字号与行高

| 场景 | 字号 | 行高 |
|---|---|---|
| 块标题、表单标题 | 13.5–14px / 600 | 1.4 |
| 字段标签、输入值、主要按钮 | 12.5px | 1.4–1.5 |
| 次要按钮、列表项 | 12px | 1.4 |
| 摘要、单位、提示 | 11–11.5px | 1.4–1.6 |
| 徽标 | 10px | 1.4 |

字号档位不得自行增加（如 11.8、13.2）；新场景从现有档位中取。

---

## 4. 组件

### 4.1 输入框与单位

```css
.field input {
  background: var(--dsh-bg-field); border: 1px solid var(--dsh-border);
  border-radius: var(--dsh-radius-m); padding: 8px 11px; font-size: 12.5px;
  width: 100%; box-sizing: border-box;
}
.field input:focus { border-color: var(--dsh-accent); box-shadow: 0 0 0 2px var(--dsh-accent-soft); outline: none; }
```

- 输入框高度约 **36px**；同一行内的其它控件按垂直居中处理，不要求等高；
- 单位不写进标签，用后缀 `span`：`行 / 条 / 天 / ms`（11px、`--dsh-text-3`）；
- `box-sizing: border-box` 必写，否则 `width:100%` 加内边距会撑破网格。

### 4.2 开关（布尔项）

```css
.switch      { display: block; box-sizing: border-box; width: 40px; height: 22px;
               border: 1px solid var(--dsh-border-strong); border-radius: 999px; background: var(--dsh-bg-field); }
.switchOn    { background: var(--dsh-accent); border-color: var(--dsh-accent); }
.switchKnob  { position: absolute; top: 1px; left: 1px; width: 18px; height: 18px;
               border-radius: 50%; background: #fff; transition: transform .16s ease; }
.switchOn .switchKnob { transform: translateX(18px); }
```

- 开 = 轨道整条填充强调色 + 滑块右移；关 = 中性灰轨道 + 滑块左移；过渡 160ms；
- 开关不附文字，状态由颜色与滑块位置表达；
- 语义为 `role="switch"` + `aria-checked`；禁用态 `opacity: .55`。

### 4.3 按钮与动作行

| 类型 | 样式 |
|---|---|
| 主要 | 强调色描边 + 淡底 + 强调色文字 |
| 次要 | `--dsh-border-strong` 描边、`--dsh-bg-elev` 底、12px |
| 危险 | hover 时文字与底色转向 `--dsh-st-fail` |
| 图标钮 | 26×26、透明底、hover 出现底色 |

- 按钮间距 **8px**；保存进行中禁用全部写操作，主按钮文案切「保存中…」；
- **块级动作行（折叠块底部）右对齐**：主按钮贴容器右边缘，状态回执置于按钮左侧；
- **表单动作行（新增/编辑表单底部）左对齐**：与表单内容左边缘对齐，保持"表单内操作"的层级感。两类动作行不得在同一位置混用。

### 4.4 徽标

```css
.badge        { font-size: 10px; padding: 1px 7px; border-radius: 999px;
                border: 1px solid var(--dsh-border-strong); color: var(--dsh-text-2); }
.badgePrimary { color: var(--dsh-accent); border-color: var(--dsh-accent-border); background: var(--dsh-accent-soft); }
.badgePending { color: var(--dsh-text-2); border-color: var(--dsh-border-strong); background: var(--dsh-hover-strong); }
```

用于「默认」「未保存」等短状态，不超过 4 个汉字；同一位置最多一个徽标。

### 4.5 回执与错误

- 回执：12px，跟随动作行显示；
- 错误：11.5px、`--dsh-st-fail`、位于出错控件或动作行下方，并带 `role="alert"`；
- 回执不得使用失败色；错误文案必须指明字段与合法范围，不得只说"保存失败"。

### 4.6 说明气泡

```css
.infoTip  { width: 14px; height: 14px; border-radius: 50%; flex: none;
            border: 1px solid var(--dsh-border-strong); color: var(--dsh-text-3); cursor: help; }
.tooltip  { position: fixed; z-index: 2147482000; max-width: 260px; padding: 6px 10px;
            border-radius: var(--dsh-radius-m); font-size: 11.5px; pointer-events: none;
            background-color: var(--dsw-alias-bg-layer-3, var(--dsh-bg-elev2));
            border: 1px solid var(--dsw-alias-border-l2, var(--dsh-border-strong)); }
```

要求：

1. 禁止使用浏览器原生 `title`（样式不可控）；
2. 禁止用 CSS 伪元素实现（会被祖先 `overflow` 裁剪）；
3. 经 `createPortal` 挂到 `document.body`，配合 `position: fixed` 与 `getBoundingClientRect()` 定位；
4. 上方空间不足翻转到下方，左右不足夹取进视口，箭头跟随锚点；
5. 滚动与窗口缩放时重算位置；`Esc`、失焦、指针移出即关闭；
6. 图标内的字形用 SVG 绘制，不使用文字字符（文字按基线排版，视觉重心会偏下）；
7. 触发元素可聚焦，`aria-describedby` 指向气泡，气泡 `role="tooltip"`。

### 4.7 面板内覆盖层

- 覆盖层只覆盖内容区，头部保持可见可点；点击头部开关即关闭覆盖层；
- 结构为"`position: relative` 的内容外层 + `position: absolute; inset: 0` 的覆盖层"，依靠祖先裁剪边界，不自建高 z-index 层；
- 覆盖层内部独立滚动（`flex: 1; min-height: 0; overflow: auto`）；
- 覆盖层打开期间暂缓父级周期刷新，关闭后补一次刷新。

---

## 5. 交互与状态

| 规则 | 要求 |
|---|---|
| 折叠默认态 | 由业务明确声明并集中定义，不在组件内散落字面量 |
| 表单态显隐 | 进入新增/编辑后，块内只保留表单：其它条目、新增按钮、无关折叠块全部隐藏；取消后恢复且原值不变 |
| 块头状态 | 表单态块头显示 `新增中` / `编辑 X`，不显示数量摘要 |
| 草稿保存 | 多字段配置使用**草稿 + 显式保存**，不得在输入过程中逐字段提交 |
| 未保存提示 | 存在脏数据时块头显示「未保存」徽标；「放弃修改」仅在脏时可用 |
| 保存即生效 | 连接与高级配置保存后立即生效；工具开关保存后经插件重载生效，不要求重启宿主；宿主未提供原生配置表单时回执说明需手动重载插件 |
| 多入口一致 | 同一配置在设置页 / 插件页 / 面板内读写同一份数据，控件形态与文案一致 |
| 禁用态 | 忙碌或不可写时禁用写操作，并给出原因文案 |
| 键盘 | 折叠头、开关、按钮、说明图标均可 Tab 聚焦；`Esc` 关闭浮层 |

---

## 6. 文案

- 不写解释性正文：卡片顶部不写功能说明，字段下不写用途说明，底部不写注意事项；
- 仅保留：必填标记、单位后缀、校验错误、操作回执、删除确认（在确认框中写清后果）；
- 字段标签用名词短语（`分析首拉行数`、`状态轮询间隔`），不写成句子；
- 摘要用 `·` 分隔的短句（`轮询 15s · 分析开 · tail 100`）；
- 无法用标签表达的复杂语义，用说明气泡承载，不铺正文。

---

## 7. 可访问性

| 元素 | 要求 |
|---|---|
| 折叠头 | `<button aria-expanded>` |
| 开关 | `role="switch" aria-checked` |
| 错误提示 | `role="alert"` |
| 说明气泡 | `role="tooltip"` + 触发元素 `aria-describedby` |
| 图标按钮 | 必须带 `aria-label` |
| 焦点 | `focus-visible` 时 `outline: 2px solid var(--dsh-accent); outline-offset: 1px`，不改变鼠标态 |

---

## 8. 实现约定

- 类名统一使用 `jenkins_` 前缀；样式集中在 `src/client/jenkins.module.css`，按「骨架 → 组件 → 浮层」分区并注明取舍；
- 尺寸、列宽、阈值等视觉常量只写在 CSS，TSX 内不写内联尺寸；
- 视觉约束尽量落在可断言的结构上（类名、属性、组合选择器），以便第 9 节自动校验。

---

## 9. 验证

提交前必须完成：

1. **样式口径断言**：对关键约束加 CSS 文本断言，防止回归。

   ```ts
   expect(ruleBody(css, '.tooltip')).toContain('position: fixed')
   expect(ruleBody(css, '.fields')).toContain('grid-template-columns: 1fr 1fr')
   expect(ruleBody(css, '.foldOps')).toContain('justify-content: flex-end')
   ```

2. **像素实测**：对齐、居中、换行等判断用本地 Chrome 渲染真实 CSS 后测量，不靠肉眼。

   ```js
   const d = (el.y + el.height / 2) - (ref.y + ref.height / 2)   // 期望 |d| ≤ 1px
   ```

3. **实机确认**：`pnpm test`、`pnpm typecheck`、`pnpm lint`、`pnpm build` 全绿后在运行中的 dsh 内确认（客户端改动刷新页面，涉及宿主代码需重启）。

---

## 10. 提交前检查清单

- [ ] 容器居中（`margin: 0 auto`）且宽度 ≤ 760px？
- [ ] 字段两列，长字段独占整行，窄容器降单列（容器查询而非媒体查询）？
- [ ] 标签列 104px、右对齐、不换行，带图标时与文字同一中线？
- [ ] 输入框约 36px，同行控件垂直居中？
- [ ] 开关为胶囊 + 圆形滑块，开态整条填充强调色？
- [ ] 块级动作行右对齐、回执在按钮左侧；表单动作行左对齐？
- [ ] 说明气泡经 portal + fixed 定位，有翻转/夹取，未使用 `title` 或伪元素？
- [ ] 新增解释性文案已删除？
- [ ] 表单态只留表单，取消后恢复原值？
- [ ] 草稿式字段有「未保存」徽标与「放弃修改」？
- [ ] 三处入口读写同一份数据、形态一致？
- [ ] 已补样式断言或像素实测，且测试与构建全绿？
- [ ] `aria-expanded` / `role="switch"` / `role="alert"` / `aria-describedby` 齐备？
