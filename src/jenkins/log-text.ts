/**
 * Jenkins 控制台文本清理（服务端向，纯函数）
 *
 * 背景（用户报障）：面板「自动跟随」走 `logText/progressiveText` 增量续传，拿到的是**原始流**，
 * 里面混着两类只对 Jenkins Web 控制台有意义的控制字符：
 *
 * 1. **Console Note**：`\x1b[8mha:////<base64>\x1b[0m`（`hudson.console.ConsoleNote`）——pipeline
 *    步骤的节点/超链接载荷，base64 后内嵌在文本里。Web 控制台（以及 `/consoleText` 的纯文本
 *    视图）会把它解码/丢弃，原始流里则是一长串噪声，直接把行撑爆。
 * 2. **ANSI/OSC 转义**：`\x1b[1;34m` 之类的着色序列、`\x1b]8;;url\x07` 超链接——Web 控制台
 *    渲染成样式，纯文本里是不可见控制符（复制出去是乱码）。
 *
 * 本函数只做「去噪声」：**不增删换行**，保证 tail/start 分页与行号稳定（游离字节偏移 `X-Text-Size`
 * 仍按原始流计算，与清理无关）。
 */

/** ESC 开头的 CSI 序列（颜色/光标等）：\x1b[ 参数 中间字节 终止字节 */
const ANSI_CSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g
/** OSC 序列（如 8;;url 超链接）：\x1b] ... (BEL | ST) */
const ANSI_OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g
/** 完整 console note（含 ESC 包裹） */
const CONSOLE_NOTE_ESC = /\u001b\[8mha:\/\/\/\/[A-Za-z0-9+/=]*\u001b\[0m/g
/** 被上游剥离过 ESC 的 console note 残片：`[8mha:////<base64>` */
const CONSOLE_NOTE_BARE = /\[8mha:\/\/\/\/[A-Za-z0-9+/=]+/g

export function sanitizeLogText(text: string): string {
  if (!text) return text
  return text
    // 先处理最长的完整 note，避免被 ANSI 规则拆散后残留 base64
    .replace(CONSOLE_NOTE_ESC, '')
    .replace(CONSOLE_NOTE_BARE, '')
    .replace(ANSI_OSC, '')
    .replace(ANSI_CSI, '')
}
