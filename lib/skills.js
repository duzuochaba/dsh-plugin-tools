/**
 * 鲸工 · 技能目录（纯读取）
 *
 * 技能不是插件：没有 package.json、没有 patch，一个「可发布的单位」是一个领域目录：
 * `SKILL.md`（frontmatter 里有 name / description / version）+ 方法体系 / 工序 / 模板 / 文档。
 * 这里只做三件事：解析 frontmatter、列本机领域、给出发布用的稳定键。
 * 不写盘、不碰网络、不做安装 —— 安装（挪到技能根）是人的动作，鲸工只负责下载与校验。
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { walkFiles } from './verify.js'

/** 发布键前缀：和插件包名区分开，数据面路由仍走 /v1/plugins/:name/:version。 */
export const SKILL_PREFIX = 'skill:'

export function skillKeyOf(slug) {
  const text = String(slug || '').trim()
  return text.startsWith(SKILL_PREFIX) ? text : `${SKILL_PREFIX}${text}`
}

export function slugOfSkillKey(name) {
  const text = String(name || '').trim()
  return text.startsWith(SKILL_PREFIX) ? text.slice(SKILL_PREFIX.length) : text
}

/** 只认 `name / description / version` 这类单层 frontmatter；`description: >` 的多行也接住。 */
export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''))
  if (!match) return {}
  const out = {}
  let key = ''
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (pair) {
      key = pair[1]
      out[key] = pair[2].trim()
      continue
    }
    if (!key || !/^\s+/.test(line)) continue
    const piece = line.trim()
    if (!piece) continue
    out[key] = out[key] ? `${out[key]} ${piece}` : piece
  }
  for (const name of Object.keys(out)) {
    // `description: >` / `|` 的块标记不留在值里
    out[name] = out[name].replace(/^[>|][+-]?\s*/, '').trim()
  }
  return out
}

const MAX_SLUG = 120

/**
 * 列本机技能根下的领域目录（只一层：`<根>/<领域>/SKILL.md`）。
 * 只 stat 不读文件哈希：面板每次轮询都跑，不能把几十个领域整包读一遍。
 */
export function listSkillDomains(root) {
  if (!existsSync(root)) return []
  const out = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = join(root, entry.name)
    const skillFile = join(dir, 'SKILL.md')
    if (!existsSync(skillFile)) continue
    let meta = {}
    try {
      meta = parseFrontmatter(readFileSync(skillFile, 'utf8'))
    } catch {
      /* SKILL.md 读不了就按没有 frontmatter 处理，让它出现在列表里由人处理 */
    }
    const slug = String(meta.name || entry.name).trim().slice(0, MAX_SLUG)
    if (!slug) continue
    let files = []
    try {
      files = walkFiles(dir)
    } catch {
      /* 目录读不了：给 0，发布时再报错 */
    }
    out.push({
      dir,
      folder: entry.name,
      slug,
      title: entry.name,
      summary: String(meta.description || '').replace(/\s+/g, ' ').trim().slice(0, 240),
      description: String(meta.description || '').replace(/\s+/g, ' ').trim().slice(0, 800),
      version: String(meta.version || '').trim(),
      files: files.length,
      totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    })
  }
  out.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-Hans-CN'))
  // 同名 slug：只让排序靠前的那一个能发布，其余在面板上标冲突（两个领域共用一个 name 会互相顶掉）。
  const seen = new Set()
  for (const domain of out) {
    domain.slugConflict = seen.has(domain.slug)
    seen.add(domain.slug)
  }
  return out
}
