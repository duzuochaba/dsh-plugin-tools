/**
 * 鲸工 · 安装后核对（Host 与自检共用）
 *
 * 从鲸工装的包，是「插件库快照」软链进 profile 的：它既是装好的包，
 * 也长得像一个可以随手改的源码目录。这里只回答一个问题：
 * 这份目录，跟装完那一刻的字节还一样吗？
 *
 * 两层：
 *   - quickSignature：只 stat 不读文件（路径 / 大小 / 修改时间），用来决定要不要重算；
 *   - diffManifest：逐文件哈希，回答多了什么、少了什么、改了哪些。
 * 只做判断，不写盘、不碰网络。
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { buildManifest, SKIP_NAMES, safeSegment, sha256hex } from './protocol.js'
import { snapshotDigest } from './snapshot.js'

/** 列目录里参与发布的文件（规则与 buildManifest 一致：跳过 node_modules 等）。 */
export function walkFiles(dir) {
  const out = []
  const walk = (rel) => {
    const abs = rel ? join(dir, rel) : dir
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (SKIP_NAMES.has(entry.name)) continue
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      const childAbs = join(dir, childRel)
      if (entry.isDirectory()) walk(childRel)
      else if (entry.isFile()) {
        const stat = statSync(childAbs)
        out.push({ path: childRel, size: stat.size, mtimeMs: Math.round(stat.mtimeMs) })
      }
    }
  }
  walk('')
  out.sort((a, b) => a.path.localeCompare(b.path))
  return out
}

/**
 * 目录的「外表指纹」：路径、大小、修改时间。
 * 它会在文件被 touch（内容没变）时也变，所以只拿来当「要不要重算」的开关，
 * 不能单独当成「改过」的证据。
 */
export function quickSignature(dir) {
  const entries = walkFiles(dir)
  const text = entries.map((entry) => `${entry.path}\0${entry.size}\0${entry.mtimeMs}`).join('\n')
  return {
    sig: sha256hex(Buffer.from(text)).slice(0, 16),
    count: entries.length,
    bytes: entries.reduce((sum, entry) => sum + entry.size, 0),
  }
}

/**
 * 拿安装时记下的清单比当前目录；一致返回 null。
 * 返回的 added / removed / modified 各自截到 limit 条，counts 是真实条数。
 */
export function diffManifest(refFiles, dirFiles, limit = 5) {
  const ref = new Map((Array.isArray(refFiles) ? refFiles : []).map((file) => [String(file.path), file]))
  const cur = new Map((Array.isArray(dirFiles) ? dirFiles : []).map((file) => [String(file.path), file]))
  const added = []
  const removed = []
  const modified = []
  for (const [path, file] of cur) {
    const old = ref.get(path)
    if (!old) added.push(path)
    else if (String(old.sha256) !== String(file.sha256) || Number(old.size) !== Number(file.size)) modified.push(path)
  }
  for (const path of ref.keys()) if (!cur.has(path)) removed.push(path)
  if (!added.length && !removed.length && !modified.length) return null
  const head = (list) => list.slice(0, limit)
  return {
    changed: true,
    added: head(added),
    removed: head(removed),
    modified: head(modified),
    counts: { added: added.length, removed: removed.length, modified: modified.length },
  }
}

/**
 * 装完那一刻给目录拍一张照：逐文件 sha256 写进清单文件。
 * 放在安装完成之后（含鲸工自己补的 exports），之后出现的差异才都算人改的。
 */
export function recordManifest({ dir, manifestDir, name, version = '', nodeId = '', publisher = '', author = '', publishedAt = '' }) {
  const manifest = buildManifest(dir)
  const digest = snapshotDigest(manifest.files)
  mkdirSync(manifestDir, { recursive: true, mode: 0o700 })
  const file = join(manifestDir, `${safeSegment(name)}@${safeSegment(version)}@${safeSegment(nodeId)}.json`)
  writeFileSync(
    file,
    JSON.stringify({ name, version, nodeId, dir, publisher, author, publishedAt, digest, files: manifest.files, at: new Date().toISOString() }, null, 2),
    { mode: 0o600 },
  )
  return { file, digest, fileCount: manifest.files.length }
}

export function readManifestFile(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * 这份目录跟装完那一刻比，还是不是原样。
 * 一致 → { edit: null }；改过 → { edit: { changed, counts, ... } }；没法核对 → { edit: null }。
 *
 * 先用外表指纹判断要不要重算：没动过就吃缓存，动过（含 touch）才逐文件哈希，
 * 所以「同大小改内容」也跑不掉，而 touch 只换指纹、不会误报。
 */
export function editOf({ dir, manifestFile, cache = {} }) {
  if (!manifestFile) return { edit: null, dirty: false }
  const reference = readManifestFile(manifestFile)
  if (!Array.isArray(reference?.files) || reference.files.length === 0) return { edit: null, dirty: false }
  let quick
  try {
    quick = quickSignature(dir)
  } catch {
    return { edit: null, dirty: false }
  }
  const cached = cache[dir]
  if (cached && cached.sig === quick.sig) return { edit: cached.edit || null, dirty: false }
  let current
  try {
    current = buildManifest(dir).files
  } catch {
    return { edit: null, dirty: false }
  }
  const edit = diffManifest(reference.files, current)
  cache[dir] = { sig: quick.sig, edit: edit || null, at: Date.now() }
  return { edit, dirty: true }
}
