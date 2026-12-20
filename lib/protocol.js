/**
 * 鲸工 · 协议纯函数（Host 与自检共用）
 *
 * 这里只放「换一个插件也成立」的算法：哈希、指纹、路径越界、签名串、目录清单。
 * 不碰网络、不碰配置、不碰 DSH 服务。
 */

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

export const SKIP_NAMES = new Set(['node_modules', '.git', '.DS_Store', '.cache', '.turbo'])

export function sha256hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function fingerprintOf(publicKey) {
  return createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest()
    .subarray(0, 4)
    .toString('hex')
    .toUpperCase()
}

export function idOf(publicKey) {
  return `YX${fingerprintOf(publicKey)}`
}

export function isInside(root, target) {
  const base = resolve(root)
  const full = resolve(target)
  return full === base || full.startsWith(base + sep)
}

/** 把包名 / 版本 / 节点 ID 变成安全的目录名；安装缓存与发布快照必须同一条规则。 */
export function safeSegment(value) {
  const text = String(value || '').trim()
  if (!text) return '_'
  const cleaned = text.replace(/[^A-Za-z0-9._@+-]/g, '_').slice(0, 160)
  if (!cleaned || cleaned === '.' || cleaned === '..') return '_'
  return cleaned
}

/**
 * 签名串的顺序是协议的一部分，收发两端必须逐字一致。
 * 第六段是可选的请求体哈希：老版本不带它（5 段），新版本对支持的节点带（6 段），两端都认。
 */
export function signaturePayload(id, timestamp, nonce, method, url, bodyHash) {
  const parts = [String(id), String(timestamp), String(nonce), String(method), String(url)]
  if (bodyHash) parts.push(String(bodyHash))
  return parts.join('\n')
}

/**
 * 打包白名单：package.json 的 files 字段（npm 语义）。
 * 有它就只发声明过的文件；没有才退回全目录。目录条目收整目录，`*` 只匹配一段。
 */
function declaredFiles(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    return Array.isArray(pkg.files) ? pkg.files.filter((item) => typeof item === 'string' && item.trim()) : null
  } catch {
    return null
  }
}

function globToRegExp(pattern) {
  const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')
  return new RegExp(`^${escaped}$`)
}

/**
 * 遍历一个包目录，生成发布清单。
 * 优先按 package.json 的 files 白名单（目录 / 具体文件 / 单段通配）：发布物里不该出现
 * 打包产物、宣传素材这类「放进插件目录顺手」的东西。没有白名单才全量遍历。
 * 两种模式都跳过 SKIP_NAMES。
 */
export function buildManifest(dir) {
  const files = []
  const seen = new Set()
  const add = (rel) => {
    if (seen.has(rel)) return
    seen.add(rel)
    const buffer = readFileSync(join(dir, rel))
    files.push({ path: rel, size: buffer.length, sha256: sha256hex(buffer) })
  }
  const walk = (rel) => {
    const abs = rel ? join(dir, rel) : dir
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (SKIP_NAMES.has(entry.name)) continue
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(childRel)
      else if (entry.isFile()) add(childRel)
    }
  }

  const declared = declaredFiles(dir)
  if (!declared) {
    walk('')
  } else {
    const all = []
    const collectAll = (rel) => {
      const abs = rel ? join(dir, rel) : dir
      for (const entry of readdirSync(abs, { withFileTypes: true })) {
        if (SKIP_NAMES.has(entry.name)) continue
        const childRel = rel ? `${rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) collectAll(childRel)
        else if (entry.isFile()) all.push(childRel)
      }
    }
    collectAll('')
    for (const entry of declared) {
      const pattern = entry.replace(/^\.\//, '').replace(/\/+$/, '')
      if (!pattern) continue
      if (pattern.includes('*')) {
        const regex = globToRegExp(pattern)
        for (const rel of all) if (regex.test(rel)) add(rel)
        continue
      }
      let stat
      try {
        stat = statSync(join(dir, pattern))
      } catch {
        continue
      }
      if (stat.isDirectory()) walk(pattern)
      else if (stat.isFile()) add(pattern)
    }
    // package.json 是包的身份，白名单再怎么写也要带上。
    if (!seen.has('package.json')) {
      try { add('package.json') } catch { /* 没有就不发 */ }
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path))
  return { files, totalBytes: files.reduce((sum, file) => sum + file.size, 0) }
}

const WINDOWS_RESERVED_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
])

/**
 * 这个相对路径在 Windows 上能不能落盘：非法字符、结尾的点/空格、设备保留名。
 * 发布端先查一遍，免得「macOS 发得出去、Windows 装不进来」。
 */
export function isIllegalOnWindows(rel) {
  for (const part of String(rel || '').split('/')) {
    if (!part) continue
    if (/[<>:"|?*]/.test(part)) return true
    if (/[. ]$/.test(part)) return true
    if (WINDOWS_RESERVED_NAMES.has(part.replace(/\.[^.]*$/, '').toLowerCase())) return true
  }
  return false
}
