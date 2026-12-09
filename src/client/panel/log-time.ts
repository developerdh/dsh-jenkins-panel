/**
 * 日志时间戳本地化（渲染层纯函数）
 *
 * 背景（用户报障）：面板日志与 Jenkins 页面「看着不一样」的另一半原因是时间戳——
 * Timestamper 插件把时间戳**写进原始日志文本**，且固定为 UTC ISO 形式：
 *
 *   [2026-12-09T02:52:12.315Z] [Pipeline] cleanWs
 *
 * 而 Jenkins Web 控制台是把它当作独立时间列、按**浏览器本地时区**渲染成
 * `2026-12-09 10:52:12.315`。我们展示原始文本时就成了 UTC，和页面差 8 小时、格式也不同。
 *
 * 本函数只改写「行首的 Timestamper 前缀」，转成本地时区 `[YYYY-MM-DD HH:mm:ss.SSS]`；
 * 其余内容（含行内其它文字、缩进）原样保留，非该格式的行不动。
 *
 * 注：仅用于**面板渲染/复制**，不影响 `jenkins_build_log` 等工具返回的原始日志
 * （工具输出必须与 Jenkins 原文一致，便于比对/二次处理）。
 */

/** Timestamper 写进文本的 UTC ISO 前缀（毫秒可有可无） */
const TS_UTC_PREFIX = /^\[(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z\]/

/** 两位补零 */
function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

/**
 * 行首 UTC 时间戳 → 本地时区时间戳（纯函数）。
 * 解析失败（非法日期）时原样返回该行，绝不吞内容。
 */
export function localizeLogTimestamp(line: string): string {
  const m = TS_UTC_PREFIX.exec(line)
  if (!m) return line
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const hour = Number(m[4])
  const minute = Number(m[5])
  const second = Number(m[6])
  const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0
  // 先做范围校验：Date.UTC 会把 13 月/45 日这类值「滚动」成合法日期，不能拿它当校验器
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return line
  const at = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms))
  // 再校验「没有滚动」：2 月 30 日这类会顺延到下月，必须原样返回
  if (Number.isNaN(at.getTime()) || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return line
  const local =
    `[${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ` +
    `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}]`
  return local + line.slice(m[0].length)
}
