/**
 * 鲸工 · 发布快照（Host 与自检共用）
 *
 * 发布动作 = 把清单里的字节复制进一个不可变目录；数据面只从快照供文件。
 * 目录名带内容摘要：同一份内容复用，不同内容各占一份，
 * 所以发布之后继续改源码，不会再把正在安装的人卡在「文件已变」。
 *
 * 这里只放文件搬运与目录清理，不碰网络、不碰配置。
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { isInside, safeSegment, sha256hex } from './protocol.js'

/** 快照根目录里每个包自己的说明文件；不在发布清单里，也不对外提供。 */
export const SNAPSHOT_MARKER = '快照.json'

/** 清单的内容摘要：路径 + 大小 + 哈希，任何字节变化都会换目录名。 */
export function snapshotDigest(files) {
  const text = (Array.isArray(files) ? files : [])
    .map((file) => `${file.path}\0${file.size}\0${file.sha256}`)
    .join('\n')
  return sha256hex(Buffer.from(text)).slice(0, 12)
}

/** 某份清单对应的快照目录：<root>/<包名>/<版本>-<摘要>。 */
export function snapshotDirOf(root, name, version, files) {
  return join(root, safeSegment(name), `${safeSegment(version)}-${snapshotDigest(files)}`)
}

export function readSnapshot(dir) {
  try {
    const marker = JSON.parse(readFileSync(join(dir, SNAPSHOT_MARKER), 'utf8'))
    return marker && typeof marker === 'object' ? marker : null
  } catch {
    return null
  }
}

/**
 * 把清单里的文件复制一份，返回 { dir, digest, reused }。
 * - 同摘要目录已存在且 marker 对得上 → 直接复用；
 * - 每个文件复制后回读校验，防止「拷的瞬间源文件正好被改」；
 * - 先写临时目录再改名，进程中途挂掉不会留下半个快照。
 */
export function writeSnapshot({ root, name, version, srcDir, files }) {
  const list = Array.isArray(files) ? files : []
  if (list.length === 0) throw new Error('清单为空')
  const digest = snapshotDigest(list)
  const dir = snapshotDirOf(root, name, version, list)
  const existing = readSnapshot(dir)
  if (existing?.digest === digest && existsSync(join(dir, 'package.json'))) return { dir, digest, reused: true }

  const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true, mode: 0o700 })
  try {
    for (const file of list) {
      const rel = String(file.path || '')
      const from = join(srcDir, rel)
      const to = join(tmp, rel)
      if (!isInside(srcDir, from) || !isInside(tmp, to)) throw new Error(`路径越界：${rel}`)
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
      copyFileSync(from, to)
      const copied = readFileSync(to)
      if (copied.length !== Number(file.size) || sha256hex(copied) !== file.sha256) {
        throw new Error(`复制校验失败：${rel}（源文件正在变？）`)
      }
    }
    writeFileSync(
      join(tmp, SNAPSHOT_MARKER),
      JSON.stringify({ name, version, digest, at: new Date().toISOString(), files: list }, null, 2),
      { mode: 0o600 },
    )
    rmSync(dir, { recursive: true, force: true })
    renameSync(tmp, dir)
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true })
    throw error
  }
  return { dir, digest, reused: false }
}

/** 一个包只留最近 keep 份快照；正在用的那份永远保留。 */
export function pruneSnapshots(root, name, keep = 3, protectDir = '') {
  const base = join(root, safeSegment(name))
  let entries
  try {
    entries = readdirSync(base, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.includes('.tmp-'))
      .map((entry) => ({ path: join(base, entry.name), at: statSync(join(base, entry.name)).mtimeMs }))
  } catch {
    return []
  }
  entries.sort((a, b) => b.at - a.at)
  const limit = Math.max(0, Number(keep) || 0)
  const keepSet = new Set(
    entries
      .filter((entry) => !protectDir || entry.path !== protectDir)
      .slice(0, Math.max(0, limit - (protectDir ? 1 : 0)))
      .map((entry) => entry.path),
  )
  if (protectDir) keepSet.add(protectDir)
  const removed = []
  for (const entry of entries) {
    if (keepSet.has(entry.path)) continue
    rmSync(entry.path, { recursive: true, force: true })
    removed.push(entry.path)
  }
  return removed
}
