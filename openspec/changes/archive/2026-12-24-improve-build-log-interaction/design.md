# Design

## Context

现状（`src/client/panel/build-log-view.tsx`）：

- 日志视图只接收 `queued` 与 `visible`，不知道 `building` / 是否终态；`followOn` 初值恒为 `true`，已结束构建也要等流式探针返回 `moreData=false` 才翻成「关」，期间会闪「构建进行中 / 自动跟随：开」。
- 预览模式固定 `tail=200`；分页以 `totalLines - 200` 起步再 `±200` 移动，且当前实现存在边界未禁用、分页期间仍在续传追加、`totalLines` 不随追加更新等问题。
- `build.log` 支持 `tail` 与 `start + limit`；`build.log.stream`（progressiveText）返回 `text / nextStart / moreData`，不含总行数。host 无需新增接口。
- `BuildDetailView` 已通过 `deriveState(entry, info)` 得到 `building / queued / result`，但只把 `queued` 传给 `BuildLogView`。
- 当前工作区已有部分基础：进入日志默认滚到底部、右下角半透明「回到顶部」悬浮按钮，后续改动保留并扩展。

## Goals / Non-Goals

**Goals:**

- 终态构建直接进入分页模式（默认末页），不再出现跟随状态闪烁或无效按钮。
- 分页从末尾向前每 200 行切页，导航与滚动定位明确，边界按钮正确禁用。
- 构建中实时跟随与分页互斥；分页暂停追加，`实时查看` 恢复追加。
- 滚动悬浮按钮按位置与可滚动性显示：`↑` 回到顶部、`↓` 回到底部。
- 修复增量追加后的行数/行号、隐藏恢复游标与刷新重复问题。

**Non-Goals:**

- 不改 `build.log` / `build.log.stream` 路由与返回协议。
- 不展示页码/总页数（运行中总页数会变化）。
- 不改复制、失败行高亮、时间戳本地化行为。
- 不新增全量日志拉取（仍遵守 `tail` / `limit` 红线）。

## Decisions

### 1. 向日志视图传入构建阶段

`BuildDetailView` 把 `deriveState` 得到的 `building` 传入 `BuildLogView`，由视图内派生 `phase = queued | running | ended`。终态构建（`!queued && !building`）初始即按分页末页加载，不启动跟随 effect，也不渲染自动跟随按钮。

### 2. 分页窗口模型（从末尾向前 200 行）

状态使用当前窗口 `{ start, lines, totalLines }` 而不是页码乘法：

- 末页：请求 `tail=200`，`start = max(0, totalLines - lines.length)`；
- 上一页：`start' = max(0, start - 200)`，`limit' = min(200, start)`，请求 `{ start: start', limit: limit' }`；`start === 0` 禁用；
- 下一页：`start' = start + lines.length`（即当前窗口末尾），请求 `{ start: start', limit: 200 }`；`start' >= totalLines`（快照）禁用；
- 首页可能不足 200（总量 450 时末页 251–450、上一页 51–250、首页 1–50；总量 847 时末页 648–847，逐页向前为 448–647、248–447、48–247，首页按剩余行数截断为 1–47）；固定总量下每页内容由窗口边界唯一决定；
- 分页提示使用行范围 `第 start+1–start+lines.length 行 / 共 totalLines 行`，不展示页码；
- 纯函数导出：末页计算、上下页目标与禁用判定、提示文案、滚动锚点判定，单测直接覆盖。

### 3. 滚动锚点与「回到最后」

- 页面数据落地渲染后应用滚动锚点：默认末页 `bottom`；上一页 `bottom`；下一页 `top`；「回到最后」`bottom`。
- 「回到最后」：不在最后一页时请求 `tail=200` 重载末页并滚到底部；已在末页时只滚动到底部；已在末页且距底部不超过阈值时禁用。
- 构建中分页不显示「回到最后」，由「实时查看」承担回最新位置并恢复跟随的职责。

### 4. 模式与按钮矩阵

| 阶段 | 视图 | 工具栏 |
|---|---|---|
| 排队中 | 空态 | 无 |
| 构建中 | tail 跟随 | 刷新 / 分段 / 复制 / 自动跟随开·关 |
| 构建中 | 分页 | 刷新 / 上一页 / 下一页 / 实时查看 / 复制 |
| 已结束 | 分页（默认） | 刷新 / 上一页 / 下一页 / 回到最后 / 复制 |

- 「分段」仅构建中 tail 显示，`totalLines > 200` 才可点；进入分页自动暂停跟随。
- 「实时查看」切回 tail：重新拉取最新尾部快照并恢复增量追加（构建中）。
- 终态不再显示「分段」「自动跟随」「实时查看」。

### 5. 流式跟随修复

- 跟随 effect 仅在 `phase=running && view.kind==='tail' && visible` 时运行；切分页/隐藏即清理定时器并暂停。
- 字节游标保存在 ref：隐藏（`visible=false`）暂停但保留游标与已加载内容，恢复可见后直接从上次游标续传（`moreData=false` 时自然结束），不跳过隐藏期间日志。
- 刷新或 `实时查看` 重载尾部时先获取新快照并重置游标，避免新旧内容重复堆叠；追加时同步递增 `totalLines`（按新增文本行数），行号以最新总行数计算。
- 探针失败时不再从 0 全量追加造成重复；按续传失败处理（保留已有内容，下轮用游标重试）。

### 6. 滚动悬浮按钮

- 包裹层 `.jenkins_logBox` 定位两个右下角半透明圆按钮（`opacity: 0.65`，hover 为 1）：`↑` 回到顶部、`↓` 回到底部，垂直堆叠；
- `↑` 显示条件：可滚动且 `scrollTop > 24`；`↓`：可滚动且 `scrollHeight - scrollTop - clientHeight > 24`；均只滚动当前内容，不切换视图/不恢复跟随；
- 构建中 tail 下用户上滚或点 `↑` 使距底部超过 24px 后暂停自动吸底（不改 `followOn`、不打断追加），回到 24px 内或重开跟随后恢复；
- 纯函数 `shouldShowScrollButton({scrollTop, clientHeight, scrollHeight}, edge)` 统一判定并单测。

## Risks / Trade-offs

- [从末尾向前分页导致切换期间窗口边界变化] → 导航以当前窗口 `start`、`lines.length` 推导；运行中停留在当前页不自动重载，翻页/刷新才取最新快照。
- [运行中分页的「下一页」基于快照总行数禁用] → 需刷新或「实时查看」发现增长；可接受，避免静默跳页。
- [流式游标与快照存在极小竞态] → 刷新/切回实时时以新快照整体替换而非追加，隐藏恢复保留游标；测试覆盖无重复堆叠与隐藏补齐。
- [双悬浮按钮在小尺寸日志区可能遮挡内容] → 半透明 + 悬浮显示仅在滚动时出现，提供 `title`/`aria-label`。
