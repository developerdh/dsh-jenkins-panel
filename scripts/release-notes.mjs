#!/usr/bin/env node
/**
 * Release 正文生成：以 CHANGELOG.md 为唯一真源。
 *
 * 用法：
 *   node scripts/release-notes.mjs <version> [--out <file>]
 *   node scripts/release-notes.mjs 0.2.2-rc.1
 *   node scripts/release-notes.mjs 0.2.2-rc.1 --out /tmp/release-notes.md
 *
 * 做三件事：
 *   1. 校验 package.json 的 version 与传入版本（= tag 去掉前缀 v）一致；
 *   2. 从 CHANGELOG.md 摘出 `## [<version>]` 那一节；
 *   3. 拼装 Release 正文 = 该节 + 「更新内容」（自上个 tag 起的 feat/fix/perf 等提交）+ 安装方式。
 *
 * 缺 CHANGELOG 节时**直接失败**：宁可发布流水线红一次，也不要发出没有版本说明的 Release。
 * 因此在打 tag 之前，必须先把 CHANGELOG 的 [Unreleased] 改成 `## [<version>] - YYYY-MM-DD`。
 *
 * 失败信息一律打印到 stderr 并以非 0 退出，便于在 Actions 日志里直接定位。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

/* ── 参数 ──────────────────────────────────────────────────────────── */
const argv = process.argv.slice(2)
let version
let outFile
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--out') outFile = argv[++i]
  else if (a.startsWith('-')) fail(`未知参数：${a}`)
  else if (!version) version = a
  else fail(`多余的参数：${a}`)
}
if (!version) fail('用法：node scripts/release-notes.mjs <version> [--out <file>]')
version = version.replace(/^v/, '')

function fail(message) {
  process.stderr.write(`[release-notes] ✗ ${message}\n`)
  process.exit(1)
}

function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : ''
}

/* ── 1. 版本一致性 ─────────────────────────────────────────────────── */
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
if (pkg.version !== version) {
  fail(`package.json 的 version 是 ${pkg.version}，与 tag 版本 ${version} 不一致`)
}

/* ── 2. 从 CHANGELOG 摘取本节 ──────────────────────────────────────── */
const changelog = readFileSync('CHANGELOG.md', 'utf8')
const lines = changelog.split(/\r?\n/)
const heading = new RegExp(`^##\\s+\\[${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`)
const start = lines.findIndex((line) => heading.test(line))
if (start < 0) {
  fail(
    `CHANGELOG.md 中找不到 ${version} 的章节。\n` +
      `  打 tag 前请把 [Unreleased] 改成：## [${version}] - <YYYY-MM-DD>\n` +
      `  当前 CHANGELOG 顶部章节：${(lines.find((line) => /^##\s+/.test(line)) || '').trim()}`,
  )
}
let end = lines.length
for (let i = start + 1; i < lines.length; i++) {
  if (/^##\s+/.test(lines[i])) {
    end = i
    break
  }
}
const section = lines
  .slice(start + 1, end)
  .join('\n')
  .trim()
if (!section) fail(`CHANGELOG.md 中 ${version} 的章节是空的`)

/* ── 3. 更新内容：自上个 tag 起，过滤非面向用户的提交 ──────────────── */
const NOISE = /^(chore|ci|docs|test|tests|style|build|release)(\(|:|！|!|：)/i
const KEEP = /^(feat|fix|perf|refactor|revert)(\(|:|！|!|：)/i
const prevTag = git(['describe', '--tags', '--abbrev=0', 'HEAD^'])
const range = prevTag ? `${prevTag}..HEAD` : 'HEAD'
const commits = git(['log', '--no-merges', '--format=%s', range])
  .split('\n')
  .filter(Boolean)
  .filter((subject) => KEEP.test(subject) && !NOISE.test(subject))
  .map((subject) => `- ${subject}`)

/* ── 4. 组装正文 ──────────────────────────────────────────────────── */
const parts = [section]
if (commits.length > 0) {
  parts.push(['## 更新内容', '', ...commits].join('\n'))
}
parts.push(
  [
    '## 安装',
    '',
    '前置：dsh 0.2.0-rc.2、0.3.0-rc.1 或 0.4.0-rc.1 及更高的 0.4.x 版本（web profile）。',
    '',
    '```sh',
    `dsh plugin --profile <name> add dsh-jenkins-panel@${version}`,
    '```',
  ].join('\n'),
)
const body = `${parts.join('\n\n')}\n`

if (outFile) {
  writeFileSync(outFile, body)
  process.stdout.write(`[release-notes] ✓ ${version} → ${outFile}（${body.length} 字符）\n`)
} else {
  process.stdout.write(body)
}
