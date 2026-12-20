/**
 * 鲸工 · profile 目录的纯函数（Host 与自检共用）
 *
 * 这里只回答三个问题：profile 声明了什么、node_modules 里实际躺着哪些 bundle、
 * 以及「把一个目录换到另一个位置」怎么做才回得去。不碰网络、不碰 DSH 服务。
 *
 * 为什么要扫磁盘，而不是只信 pluginManager.listBundles：
 * listBundles 只认 profile package.json 里声明过的依赖与 dsh.profile.bundles 里的选择。
 * 手工拷贝进来的包（`cp -R` 到 node_modules、或只加了 bundles 选择没加依赖）能照常加载，
 * 却不在清单里 —— 于是鲸工既看不见它「已装」，装它又会撞上已经存在的目录。
 */

import { cpSync, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'

/** profile 的 package.json：依赖表与「要加载哪些 bundle」的选择。读不到就是空的。 */
export function readProfileManifest(profileDir) {
  const empty = { dependencies: {}, bundles: [] }
  try {
    const pkg = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
    const dependencies = pkg?.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
    const raw = pkg?.dsh?.profile?.bundles
    const bundles = Array.isArray(raw) ? raw.filter((item) => typeof item === 'string') : []
    return { dependencies, bundles }
  } catch {
    return empty
  }
}

/**
 * 扫 profile/node_modules 一层（含 @scope/*），列出所有「带 dsh.bundle.patch 的包」。
 * 返回 { name, version, dir, symlink, declared, selected }：
 *   declared —— package.json 依赖里有它（正规安装的包）；
 *   selected —— dsh.profile.bundles 里点了它（会被 DSH 加载）。
 * 两者都为 false 也算：它躺在磁盘上，装同名包照样会撞目录。
 */
export function scanInstalledBundles(profileDir) {
  const manifest = readProfileManifest(profileDir)
  const nodesDir = join(profileDir, 'node_modules')
  const out = []
  if (!existsSync(nodesDir)) return out

  const add = (dir) => {
    let pkg
    try {
      pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    } catch {
      return
    }
    const name = typeof pkg?.name === 'string' ? pkg.name.trim() : ''
    if (!name || !pkg?.dsh?.bundle?.patch) return
    // 目录名必须就是包名（@scope/name 取最后一段）：排除备份目录、改名副本这类「同名包的第二份」。
    if (basename(dir) !== name.split('/').pop()) return
    let symlink = false
    try {
      symlink = lstatSync(dir).isSymbolicLink()
    } catch {
      return
    }
    out.push({
      name,
      version: typeof pkg.version === 'string' ? pkg.version : String(pkg.version || ''),
      dir: resolve(dir),
      symlink,
      declared: Object.hasOwn(manifest.dependencies, name),
      selected: manifest.bundles.includes(name),
    })
  }

  let entries = []
  try {
    entries = readdirSync(nodesDir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const abs = join(nodesDir, entry.name)
    if (entry.name.startsWith('@')) {
      let children = []
      try {
        children = readdirSync(abs, { withFileTypes: true })
      } catch {
        continue
      }
      for (const child of children) if (!child.name.startsWith('.')) add(join(abs, child.name))
      continue
    }
    add(abs)
  }
  return out
}

/** node_modules 里某个包名对应的目录（不判断存不存在）。 */
export function packageDirOf(profileDir, name) {
  return join(profileDir, 'node_modules', ...String(name).split('/'))
}

/** 统一安装根下的第一层目录名是否合法。 */
export function validInstallFolder(value) {
  const name = String(value || '')
  return /^[A-Za-z0-9\u4e00-\u9fa5._-]{1,60}$/.test(name) && name !== '.' && name !== '..'
}

/**
 * 安装目录名：取包名最后一段（`@scope/name` → `name`），不合法的字符替换掉。
 */
export function preferredInstallFolder(sourceDir, packageName) {
  const short = String(packageName || '').split('/').pop() || ''
  if (validInstallFolder(short)) return short
  return String(short).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60) || '_'
}

/**
 * 规则：不管从哪里下载，安装副本只在 `~/.dsh/plugins/<目录名>/`（以 `installDir` 为准）。
 * 实验版 / 预装版要能一键切回正式版，不能覆盖正式副本，所以另放 `.试装/<目录名>/`（仍在同一安装根下）。
 */
export function installTargetDir(installRoot, folder, channel = '') {
  const safe = validInstallFolder(folder) ? folder : 'invalid-folder'
  const root = resolve(String(installRoot || ''))
  return channel === 'dev' || channel === 'stage'
    ? join(root, '.试装', safe)
    : join(root, safe)
}

/**
 * 把一个目录换到 target：旧的先改名备份，新的搬进来；搬失败就把备份改回去。
 * 跨盘（rename EXDEV）退化为整棵复制，源目录保留。
 * @returns {{ target: string, backup: string }}
 */
export function swapDir(target, source, backupPath) {
  const backup = backupPath || `${target}.plugintools-bak-${Date.now()}`
  renameSync(target, backup)
  try {
    try {
      renameSync(source, target)
    } catch (error) {
      if (error?.code !== 'EXDEV') throw error
      cpSync(source, target, { recursive: true, dereference: true })
    }
    return { target, backup }
  } catch (error) {
    try {
      rmSync(target, { recursive: true, force: true })
      renameSync(backup, target)
    } catch {
      /* 回滚失败就保留备份，交给用户 */
    }
    throw error
  }
}

/* ------------------------------------------------------------------ 路径判据 */

/**
 * 展开目录联接 / 软链，拿到真实路径。
 *
 * Windows 上用户目录常常是指向另一个盘的目录联接，
 * macOS 上 `~/…` 也可能挂在软链后面：resolve() 只做字符串规范化，
 * 两边写法不同就被判成两个目录（「装了但不可发布」就是这么来的）。
 * 取不到（路径还不存在）就退回 resolve。
 */
/** Windows 长路径前缀（`\\?\` 与 `\\?\UNC\`）去掉，统一成普通写法；其他平台原样返回。 */
export function stripLongPathPrefix(value) {
  const text = String(value || '')
  if (/^\\\\\?\\UNC\\/i.test(text)) return `\\\\${text.slice(8)}`
  if (/^\\\\\?\\/i.test(text)) return text.slice(4)
  return text
}

export function realPathOf(target) {
  const text = String(target || '')
  try {
    return stripLongPathPrefix(realpathSync.native ? realpathSync.native(text) : realpathSync(text))
  } catch {
    return stripLongPathPrefix(resolve(text))
  }
}

/** 比较键：真实路径；Windows 路径不区分大小写。 */
export function pathKey(target) {
  const real = realPathOf(target)
  return process.platform === 'win32' ? real.toLowerCase() : real
}

/** 两个目录是不是同一份（联接 / 软链 / 大小写都算同一份）。 */
export function sameDir(left, right) {
  if (!left || !right) return false
  return pathKey(left) === pathKey(right)
}

/** 目录是否落在发布目录（ownDirs）里；比较前先展开联接。 */
export function isOwnDir(dir, ownDirs) {
  const abs = pathKey(dir)
  return (Array.isArray(ownDirs) ? ownDirs : []).some((root) => {
    const base = pathKey(root)
    // 发布目录正好是盘根（C:\）时，base 已经以分隔符结尾，不能再拼一个。
    return abs === base || abs.startsWith(base.endsWith(sep) ? base : base + sep)
  })
}

/**
 * 首次运行要预设的发布目录：只收本机真实存在的 `~/.dsh/plugins`，按真实路径去重。
 * 一个都不存在就返回空数组，由调用方建默认目录。
 */
export function defaultOwnDirs({ home, platform, exists = existsSync }) {
  const candidates = [join(home, '.dsh', 'plugins')]
  const out = []
  for (const dir of candidates) {
    if (!exists(dir)) continue
    if (out.some((kept) => sameDir(kept, dir))) continue
    out.push(dir)
  }
  return out
}

/**
 * 研发目录：本机正在迭代、还不能正式发布的插件住在里面。
 *
 * 为什么用目录而不是状态字段：鲸工发布资格的判据一直是「目录」（见 isOwnDir），
 * 再加一个 `status: dev` 就变成两套真话——目录改了、字段忘了，判定就会漂。
 * 研发目录里的包 origin = 'dev'，天然过不了正式发布门禁；转正 = 把目录挪进发布目录。
 */
export function defaultRndDirs({ home, platform }) {
  // 独立于发布目录：`~/.dsh/plugin-tools/dev-plugins/<插件名>/`，和 `~/.dsh/plugins/<插件名>/` 并列。
  // 正式版是干活用的，研发版是另一个空间，不混在发布目录里（也就不会误发出去）。
  return [join(home, '.dsh', 'plugin-tools', 'dev-plugins')]
}

/**
 * 包自己声明的作者：字符串或 { name }；读不到就空。
 * 作者只认包里的声明——不能用本机配置去覆盖别人写的包（那是冒名）。
 */
export function readPackageAuthor(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const author = pkg?.author
    if (typeof author === 'string') return author.trim()
    if (author && typeof author === 'object' && author.name) return String(author.name).trim()
  } catch {
    /* 读不到就留空 */
  }
  return ''
}

/**
 * 清理插件库里的旧版本：每个 `<节点>/<包>` 只留一份。
 * keep 是「现在真的在用」的真实路径集合（安装记录指着的那份）；都不在里面就留最新的。
 * 只动 root 下面的版本目录，`.下载中` 一律跳过；返回删了几个、腾出多少字节。
 */
export function cleanupPackageVersions(root, keep = new Set()) {
  let removed = 0
  let freed = 0
  const sizeOf = (dir) => {
    let total = 0
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) total += sizeOf(path)
        else if (entry.isFile()) total += statSync(path).size
      }
    } catch {
      /* 读不了就当 0 */
    }
    return total
  }
  try {
    for (const node of readdirSync(root, { withFileTypes: true })) {
      if (!node.isDirectory()) continue
      const nodeDir = join(root, node.name)
      for (const pkg of readdirSync(nodeDir, { withFileTypes: true })) {
        if (!pkg.isDirectory()) continue
        const pkgDir = join(nodeDir, pkg.name)
        const versions = readdirSync(pkgDir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && !entry.name.endsWith('.下载中'))
          .map((entry) => join(pkgDir, entry.name))
        if (versions.length <= 1) continue
        let keeper = versions.find((dir) => keep.has(realPathOf(dir)))
        if (!keeper) {
          keeper = versions
            .map((dir) => ({ dir, at: statSync(dir).mtimeMs }))
            .sort((a, b) => b.at - a.at)[0]?.dir
        }
        for (const dir of versions) {
          if (dir === keeper) continue
          if (keep.has(realPathOf(dir))) continue
          freed += sizeOf(dir)
          try {
            rmSync(dir, { recursive: true, force: true })
            removed += 1
          } catch {
            /* 删不掉的留着，下次再说 */
          }
        }
      }
    }
  } catch {
    /* 插件库不存在或不完整 */
  }
  return { removed, freed }
}

/**
 * 入口标识规则：扫包内 client.js 的座位注册，命中哪个标哪个（宁可漏标不误标）。
 * 之前这段在 index.js 里被误删过，导致面板一开就 ReferenceError——挪到这里，自检能直接跑。
 */
export const ENTRY_RULES = [
  { key: 'left', test: /sidebar\.panellist/ },
  { key: 'main', test: /name:\s*'main'/ },
  { key: 'right', test: /sidebar\.right\.pane\.tab/ },
  { key: 'menu', test: /sidebarRightTabs|sidebar\.right\.tab\.guide/ },
  { key: 'header', test: /conversation\.session\.header\.(utilities|actions|corner)/ },
  { key: 'inputTop', test: /conversation\.input\.dock/ },
  { key: 'inputBottom', test: /conversation\.composer\.dock/ },
  { key: 'sideFoot', test: /sidebar\.footer\.action/ },
  { key: 'bottom', test: /shell\.bottom/ },
]

export function readEntryKeys(dir) {
  let source = ''
  try {
    source = readFileSync(join(dir, 'client.js'), 'utf8')
  } catch {
    return []
  }
  return ENTRY_RULES.filter((rule) => rule.test.test(source)).map((rule) => rule.key)
}
