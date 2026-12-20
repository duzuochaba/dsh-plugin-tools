/**
 * 鲸工 · 自检（纯函数 + 清单一致性）
 *
 * 不启动 DSH、不碰网络。跑：node 自检/协议.mjs
 * 退出码即结论：0 = 全绿，1 = 有红项。
 */

import assert from 'node:assert/strict'
import { generateKeyPairSync, sign, verify } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildManifest, idOf, isIllegalOnWindows, isInside, safeSegment, sha256hex, signaturePayload } from '../lib/protocol.js'
import { cleanupPackageVersions, defaultOwnDirs, installTargetDir, isOwnDir, preferredInstallFolder, readPackageAuthor, realPathOf, sameDir, stripLongPathPrefix, validInstallFolder } from '../lib/profile.js'
import { pruneSnapshots, readSnapshot, snapshotDigest, writeSnapshot } from '../lib/snapshot.js'
import { listSkillDomains, parseFrontmatter, skillKeyOf } from '../lib/skills.js'
import { readWhaleFriends } from '../lib/whalelink.js'
import { diffManifest, editOf, quickSignature, recordManifest } from '../lib/verify.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const results = []

function check(name, run) {
  try {
    run()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error?.message || String(error) })
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

const pkg = readJson(join(ROOT, 'package.json'))

check('清单：包名与公开版本', () => {
  assert.equal(pkg.name, 'dsh-plugin-tools')
  assert.equal(pkg.version, '0.1.0')
  assert.equal(pkg.license, 'MIT')
})
check('清单：patch 指向存在', () => {
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.ok(existsSync(join(ROOT, 'cordis.patch.yml')))
})
check('清单：files 覆盖运行时与文档', () => {
  for (const item of ['index.js', 'client.js', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md', 'README.zh.md', 'LICENSE', 'docs', 'lib', '自检']) {
    assert.ok(pkg.files.includes(item), `files 缺 ${item}`)
  }
})
check('清单：exports 暴露入口与资源', () => {
  for (const key of ['.', './client', './locale/*.json', './icon']) {
    assert.ok(pkg.exports[key], `exports 缺 ${key}`)
  }
})
check('patch：id 与 name 和包一致', () => {
  const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id:\s*plugintools/)
  assert.match(patch, /name:\s*'dsh-plugin-tools'/)
})
check('Host：导出 inject / apply，且走 installBundle 与授权码', () => {
  const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(source, /export const inject = \['tools'\]/)
  assert.match(source, /export function apply\(/)
  assert.match(source, /installBundle\(/)
  assert.match(source, /\/v1\/index/)
  assert.match(source, /\/v1\/apply/)
  assert.match(source, /\/v1\/redeem/)
  assert.match(source, /x-ct-apply/)
  assert.match(source, /plugintools\/state/)
})
check('Client：模块加载器 id、主面板与右栏座位', () => {
  const source = readFileSync(join(ROOT, 'client.js'), 'utf8')
  assert.match(source, /__ModuleLoader__\.load\(/)
  assert.match(source, /id: 'dsh-plugin-tools'/)
  assert.match(source, /sidebar\.panellist/)
  assert.match(source, /name: 'main'/)
  // 右栏页签是 0.10.0 加的审批入口；引用 sidebarRightTabs 就必须声明注入，否则启动即挂。
  if (source.includes('sidebarRightTabs')) {
    assert.match(source, /inject: \[[^\]]*'sidebarRightTabs'/)
    assert.match(source, /name: 'sidebar\.right\.pane\.tab'/)
  }
})

check('protocol：sha256 稳定', () => {
  assert.equal(sha256hex(Buffer.from('鲸工')), sha256hex(Buffer.from('鲸工')))
  assert.equal(sha256hex(Buffer.from('a')).length, 64)
})

check('protocol：指纹与 ID 由公钥派生', () => {
  const { publicKey } = generateKeyPairSync('ed25519')
  const id = idOf(publicKey)
  assert.match(id, /^YX[0-9A-F]{8}$/)
  assert.equal(idOf(publicKey), id)
})

check('protocol：签名往返 + 篡改必败', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const id = idOf(publicKey)
  const payload = signaturePayload(id, 1700000000000, 'nonce', 'GET', '/v1/index')
  const signature = sign(null, Buffer.from(payload), privateKey)
  assert.ok(verify(null, Buffer.from(payload), publicKey, signature))
  const tampered = signaturePayload(id, 1700000000001, 'nonce', 'GET', '/v1/index')
  assert.equal(verify(null, Buffer.from(tampered), publicKey, signature), false)
})

check('protocol：路径越界判断', () => {
  assert.ok(isInside('/a/b', '/a/b/c'))
  assert.ok(isInside('/a/b', '/a/b'))
  assert.equal(isInside('/a/b', '/a/bc'), false)
  assert.equal(isInside('/a/b', '/a/../c'), false)
})

check('protocol：清单跳过 node_modules / .DS_Store 并排序', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ct-selftest-'))
  try {
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}')
    writeFileSync(join(dir, 'index.js'), 'export const a = 1')
    writeFileSync(join(dir, '.DS_Store'), 'junk')
    mkdirSync(join(dir, 'node_modules'))
    writeFileSync(join(dir, 'node_modules', 'dep.js'), 'ignored')
    mkdirSync(join(dir, 'locale'))
    writeFileSync(join(dir, 'locale', 'zh.json'), '{}')
    const manifest = buildManifest(dir)
    assert.deepEqual(manifest.files.map((file) => file.path), ['index.js', 'locale/zh.json', 'package.json'])
    assert.equal(manifest.totalBytes, 32)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

check('protocol：目录段过滤越界字符', () => {
  assert.equal(safeSegment('a/b'), 'a_b')
  assert.equal(safeSegment('..'), '_')
  assert.equal(safeSegment('../../etc'), '.._.._etc')
  assert.equal(safeSegment('@scope/dsh-plugin-tools'), '@scope_dsh-plugin-tools')
  assert.equal(safeSegment(''), '_')
})

check('快照：发布后改源码，快照字节不变、同清单复用', () => {
  const src = mkdtempSync(join(tmpdir(), 'ct-src-'))
  const root = mkdtempSync(join(tmpdir(), 'ct-snap-'))
  try {
    writeFileSync(join(src, 'package.json'), '{"name":"x","version":"1.0.0"}')
    writeFileSync(join(src, 'index.js'), 'export const a = 1')
    const manifest = buildManifest(src)
    const first = writeSnapshot({ root, name: '@scope/x', version: '1.0.0', srcDir: src, files: manifest.files })
    assert.equal(first.reused, false)
    assert.equal(readSnapshot(first.dir)?.digest, snapshotDigest(manifest.files))
    // 发布之后继续改源码：快照里还是发布时的字节
    writeFileSync(join(src, 'index.js'), 'export const a = 2')
    assert.equal(readFileSync(join(first.dir, 'index.js'), 'utf8'), 'export const a = 1')
    // 同一份清单再发布：复用同一目录，不复制第二份
    const again = writeSnapshot({ root, name: '@scope/x', version: '1.0.0', srcDir: src, files: manifest.files })
    assert.equal(again.reused, true)
    assert.equal(again.dir, first.dir)
  } finally {
    rmSync(src, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

check('快照：源文件在复制前已变，拒绝发布且不留临时目录', () => {
  const src = mkdtempSync(join(tmpdir(), 'ct-src-'))
  const root = mkdtempSync(join(tmpdir(), 'ct-snap-'))
  try {
    writeFileSync(join(src, 'package.json'), '{"name":"x"}')
    writeFileSync(join(src, 'index.js'), 'v1')
    const manifest = buildManifest(src)
    writeFileSync(join(src, 'index.js'), 'v2')
    assert.throws(() => writeSnapshot({ root, name: '@scope/x', version: '1.0.0', srcDir: src, files: manifest.files }), /复制校验失败/)
    const base = join(root, '@scope_x')
    const leftovers = existsSync(base) ? readdirSync(base).filter((name) => name.includes('.tmp-')) : []
    assert.deepEqual(leftovers, [])
  } finally {
    rmSync(src, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

check('快照：清理只留最近 N 份，keep=0 清空', () => {
  const root = mkdtempSync(join(tmpdir(), 'ct-snap-'))
  try {
    const dirs = []
    for (let index = 0; index < 3; index += 1) {
      const src = mkdtempSync(join(tmpdir(), 'ct-src-'))
      writeFileSync(join(src, 'package.json'), `{"name":"x","v":${index}}`)
      const manifest = buildManifest(src)
      const snap = writeSnapshot({ root, name: '@scope/x', version: '1.0.0', srcDir: src, files: manifest.files })
      dirs.push(snap.dir)
      rmSync(src, { recursive: true, force: true })
      // mtime 分辨率：隔开一点，保证「最近」可判
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15)
    }
    const removed = pruneSnapshots(root, '@scope/x', 1, dirs[2])
    assert.equal(removed.length, 2)
    assert.ok(existsSync(dirs[2]), '正在用的那份必须保留')
    assert.equal(readdirSync(join(root, '@scope_x')).length, 1)
    pruneSnapshots(root, '@scope/x', 0)
    assert.deepEqual(readdirSync(join(root, '@scope_x')), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('静态：index.js / client.js 用到的全大写常量都有定义', () => {
  // 去掉注释与字符串，再比「用到的全大写标识」和「声明过的全大写标识」。
  const strip = (text) => text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    // 单/双引号字符串不跨行；跨行的匹配一律不认，免得一个落单的引号把后面整段代码吃掉。
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`[^`]*`/g, '``')
  // DSH_PLUGINTOOLS_HOME 是环境变量名（研发实例的数据目录覆盖），不是模块常量。
  const allow = new Set(['JSON', 'URL', 'Buffer', 'Math', 'Date', 'Promise', 'Object', 'Array', 'Map', 'Set', 'NaN', 'Infinity', 'DSH_PLUGINTOOLS_HOME'])
  for (const file of ['index.js', 'client.js', 'lib/protocol.js', 'lib/profile.js', 'lib/snapshot.js', 'lib/verify.js', 'lib/whalelink.js', 'lib/skills.js']) {
    const code = strip(readFileSync(join(ROOT, file), 'utf8'))
    const defined = new Set()
    for (const match of code.matchAll(/\b(?:const|let|var|function)\s+([A-Z][A-Z0-9_]{2,})\b/g)) defined.add(match[1])
    for (const match of code.matchAll(/^\s*([A-Z][A-Z0-9_]{2,})\s*[:=]/gm)) defined.add(match[1])
    // import 进来的名字也算「有定义」
    for (const match of code.matchAll(/import\s*\{([^}]*)\}/g)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop()
        if (name) defined.add(name)
      }
    }
    // 只认「带下划线」的全大写标识：ENTRY_RULES / MAX_FILE_BYTES 这类才可能是被删掉的常量；
    // GET / POST / EADDRINUSE 这种协议词在字符串与日志里到处都是，不参与判断。
    const used = new Set(
      [...code.matchAll(/(?<![\w.])\b([A-Z][A-Z0-9]*_[A-Z0-9_]+)\b/g)].map((match) => match[1]),
    )
    const missing = [...used].filter((name) => !defined.has(name) && !allow.has(name))
    assert.deepEqual(missing, [], `${file} 里有全大写标识没有定义：${missing.join('、')}`)
  }
})

check('签名：第六段 body 哈希可加可不加，改 body 就验不过', () => {
  const five = signaturePayload('YX1', 1, 'n', 'POST', '/v1/apply')
  const six = signaturePayload('YX1', 1, 'n', 'POST', '/v1/apply', 'abc')
  assert.equal(five.split('\n').length, 5)
  assert.equal(six.split('\n').length, 6)
  assert.notEqual(five, six, '带不带 body 哈希必须是两个签名串')
  // 模拟：对 body 签名，拿另一个 body 去验，必须对不上
  const kp = generateKeyPairSync('ed25519')
  const body = Buffer.from('{"name":"x"}')
  const hash = sha256hex(body)
  const payload = signaturePayload('YX1', 1, 'n', 'POST', '/v1/apply', hash)
  const sig = sign(null, Buffer.from(payload), kp.privateKey)
  assert.ok(verify(null, Buffer.from(payload), kp.publicKey, sig))
  const tampered = signaturePayload('YX1', 1, 'n', 'POST', '/v1/apply', sha256hex(Buffer.from('{"name":"y"}')))
  assert.equal(verify(null, Buffer.from(tampered), kp.publicKey, sig), false, '换 body 必须验不过')
})

check('发布：Windows 非法文件名能提前认出来', () => {
  assert.equal(isIllegalOnWindows('src/index.js'), false)
  assert.equal(isIllegalOnWindows('docs/说明.md'), false)
  assert.equal(isIllegalOnWindows('src/a:b.js'), true)
  assert.equal(isIllegalOnWindows('src/what?.js'), true)
  assert.equal(isIllegalOnWindows('CON/readme.md'), true)
  assert.equal(isIllegalOnWindows('src/nul.txt'), true)
  assert.equal(isIllegalOnWindows('src/trailing.'), true)
  assert.equal(isIllegalOnWindows('src/trailing '), true)
})

check('路径：Windows 长路径前缀归一；盘根当发布目录也能用', () => {
  assert.equal(stripLongPathPrefix('\\\\?\\C:\\demo\\plugins'), 'C:\\demo\\plugins')
  assert.equal(stripLongPathPrefix('\\\\?\\UNC\\srv\\share\\x'), '\\\\srv\\share\\x')
  assert.equal(stripLongPathPrefix('/opt/demo/x'), '/opt/demo/x')
  const box = mkdtempSync(join(tmpdir(), 'ct-root-'))
  try {
    const inner = join(box, '插件', 'x')
    mkdirSync(inner, { recursive: true })
    assert.equal(isOwnDir(inner, ['/']), true, '发布目录是盘根时子目录都算')
    assert.equal(isOwnDir(inner, [join(box, '插件')]), true)
    assert.equal(isOwnDir(inner, [join(box, '别处')]), false)
  } finally {
    rmSync(box, { recursive: true, force: true })
  }
})

check('缓存：每个包只留正在用的那份，没有记录就留最新', () => {
  const root = mkdtempSync(join(tmpdir(), 'ct-cache-'))
  try {
    const base = join(root, 'YX1', '@scope_x')
    for (const version of ['1.0.0', '1.1.0', '2.0.0']) {
      mkdirSync(join(base, version), { recursive: true })
      writeFileSync(join(base, version, 'index.js'), version)
    }
    const keepDir = join(base, '1.1.0')
    const result = cleanupPackageVersions(root, new Set([realPathOf(keepDir)]))
    assert.equal(result.removed, 2)
    assert.ok(existsSync(keepDir), '在用的那份必须留下')
    assert.equal(readdirSync(base).length, 1)
    // 没有在用的：留最新的一份
    mkdirSync(join(base, '3.0.0'), { recursive: true })
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15)
    mkdirSync(join(base, '3.1.0'), { recursive: true })
    cleanupPackageVersions(root, new Set())
    assert.deepEqual(readdirSync(base), ['3.1.0'], '没有记录时留最新')
    // 下载中的目录不碰
    mkdirSync(join(base, '4.0.0.下载中'), { recursive: true })
    cleanupPackageVersions(root, new Set())
    assert.ok(existsSync(join(base, '4.0.0.下载中')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('作者：只认包自己的声明（字符串 / {name} / 没写）', () => {
  const root = mkdtempSync(join(tmpdir(), 'ct-author-'))
  try {
    const dir = join(root, 'pkg')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo-x', author: 'Demo Author' }))
    assert.equal(readPackageAuthor(dir), 'Demo Author')
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo-x', author: { name: 'Another Author' } }))
    assert.equal(readPackageAuthor(dir), 'Another Author')
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo-x' }))
    assert.equal(readPackageAuthor(dir), '', '没写作者就是空，不拿本机配置顶替')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('预设：发布目录只收存在的 ~/.dsh/plugins，空则返回空', () => {
  const root = mkdtempSync(join(tmpdir(), 'ct-preset-'))
  try {
    const home = join(root, 'home')
    const plugins = join(home, '.dsh', 'plugins')
    mkdirSync(plugins, { recursive: true })
    const darwin = defaultOwnDirs({ home, platform: 'darwin', exists: existsSync })
    assert.deepEqual(darwin, [plugins], '只收 ~/.dsh/plugins')
    const win = defaultOwnDirs({ home, platform: 'win32', exists: existsSync })
    assert.deepEqual(win, [plugins], 'Windows 走同一份默认目录')
    rmSync(join(home, '.dsh'), { recursive: true, force: true })
    assert.deepEqual(defaultOwnDirs({ home, platform: 'darwin', exists: existsSync }), [], '都没有就交调用方建')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('路径：目录联接 / 软链指向同一份，也算发布目录', () => {
  const root = mkdtempSync(join(tmpdir(), 'ct-path-'))
  try {
    const real = join(root, '真实')
    mkdirSync(join(real, '插件', 'demo-plugin'), { recursive: true })
    const link = join(root, '联接')
    symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir')
    // 插件在真实路径，发布目录登记成联接路径（Windows 上 ~ 常见这种形态）
    assert.equal(isOwnDir(join(real, '插件', 'demo-plugin'), [join(link, '插件')]), true, '真实路径 vs 联接发布目录')
    assert.equal(isOwnDir(join(link, '插件', 'demo-plugin'), [join(real, '插件')]), true, '联接路径 vs 真实发布目录')
    assert.equal(sameDir(join(link, '插件', 'demo-plugin'), join(real, '插件', 'demo-plugin')), true)
    assert.equal(sameDir(join(link, '插件', 'demo-plugin'), join(real, '插件')), false)
    assert.equal(isOwnDir(join(root, '别处', 'demo-plugin'), [join(real, '插件')]), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('核对：quickSignature 认得出改动，diffManifest 分得清增/删/改', () => {
  const root = mkdtempSync(join(tmpdir(), 'ct-verify-'))
  try {
    mkdirSync(join(root, 'extensions', 'usage'), { recursive: true })
    writeFileSync(join(root, 'index.js'), 'a')
    writeFileSync(join(root, 'package.json'), '{"name":"x"}')
    const ref = buildManifest(root).files
    const before = quickSignature(root).sig
    // 真实案例：往安装快照里加一个目录
    writeFileSync(join(root, 'extensions', 'usage', 'index.html'), '<p>hi</p>')
    assert.notEqual(quickSignature(root).sig, before, '新增文件后外表指纹必须变')
    const added = diffManifest(ref, buildManifest(root).files)
    assert.ok(added?.changed, '新增文件必须被认成改过')
    assert.deepEqual(added.counts, { added: 1, removed: 0, modified: 0 })
    assert.deepEqual(added.added, ['extensions/usage/index.html'])
    // 同大小改内容：大小一样，只能靠哈希
    writeFileSync(join(root, 'index.js'), 'b')
    const changed = diffManifest(ref, buildManifest(root).files)
    assert.deepEqual(changed.counts, { added: 1, removed: 0, modified: 1 })
    // 删文件
    rmSync(join(root, 'package.json'))
    const removed = diffManifest(ref, buildManifest(root).files)
    assert.equal(removed.counts.removed, 1)
    // node_modules 不算改动（不然装完依赖就一直红）
    mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true })
    writeFileSync(join(root, 'node_modules', 'dep', 'index.js'), 'x')
    // 恢复原样 → 一致
    writeFileSync(join(root, 'index.js'), 'a')
    writeFileSync(join(root, 'package.json'), '{"name":"x"}')
    rmSync(join(root, 'extensions'), { recursive: true, force: true })
    assert.equal(diffManifest(ref, buildManifest(root).files), null, '原样必须返回 null')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('核对：装完拍照 → 改目录 → 认得出；原样不误报；第二次吃缓存', () => {
  const root = mkdtempSync(join(tmpdir(), 'ct-record-'))
  try {
    const dir = join(root, 'pkg')
    const manifests = join(root, 'manifests')
    mkdirSync(join(dir, 'extensions'), { recursive: true })
    writeFileSync(join(dir, 'index.js'), 'a')
    const recorded = recordManifest({ dir, manifestDir: manifests, name: 'demo-x', version: '1.0.0', nodeId: 'YX1', publisher: 'demo-node', author: 'Demo Author', publishedAt: '2026-12-04T00:00:00Z' })
    assert.ok(existsSync(recorded.file), '装完必须落一份清单')
    const cache = {}
    assert.equal(editOf({ dir, manifestFile: recorded.file, cache }).edit, null, '刚装完必须判原样')
    assert.ok(cache[dir], '原样也要落缓存')
    // 真实案例：往安装快照里塞一个目录
    mkdirSync(join(dir, 'extensions', 'usage'), { recursive: true })
    writeFileSync(join(dir, 'extensions', 'usage', 'index.html'), '<p>hi</p>')
    const hit = editOf({ dir, manifestFile: recorded.file, cache })
    assert.equal(hit.edit?.changed, true)
    assert.equal(hit.edit?.counts.added, 1)
    assert.equal(hit.edit?.added?.[0], 'extensions/usage/index.html')
    assert.equal(hit.dirty, true, '第一次查出来要回写缓存')
    // 第二次：指纹没变，吃缓存不重算
    const again = editOf({ dir, manifestFile: recorded.file, cache })
    assert.equal(again.dirty, false)
    assert.equal(again.edit?.counts.added, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('Host：安装落清单、开面板核对本地改动、没有发布清单就报从未发布', () => {
  const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(source, /recordInstalledManifest\(/)
  assert.match(source, /recordManifest\(\{ dir, manifestDir: INSTALL_MANIFEST_DIR/)
  assert.match(source, /manifestFile: manifest\.file/)
  assert.match(source, /localEditOf\(item\.dir, record, verifyCache\)/)
  assert.match(source, /neverPublished: !existsSync\(PUBLISHED_FILE\)/)
  assert.match(source, /publishRoots:/)
})

check('Host：发布走字节快照、数据面读快照、失败原因透出', () => {
  const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(source, /writeSnapshot\(/)
  assert.match(source, /entry\.snapshotDir \|\| entry\.dir/)
  assert.match(source, /peerErrorText\(response\)/)
  assert.match(source, /recordDownloadFailure\(/)
})

check('信任访客：名单落盘、申请即授权、取消即失效、index 带授权', () => {
  const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(source, /const TRUST_FILE = join\(ROOT, '信任\.json'\)/)
  assert.match(source, /const TRUST_TTL_MS =/)
  assert.match(source, /function addTrustGuest\(/)
  assert.match(source, /function removeTrustGuest\(/)
  assert.match(source, /grantToTrusted\(item\)/)
  assert.match(source, /grants: peerId \? grantsFor\(core, peerId\) : \[\]/)
  assert.match(source, /reconcileOutgoing\(core\)/)
  assert.match(source, /TRUST_FILE, JSON\.stringify\(\{ guests: core\.trust\.guests/)
  assert.match(source, /path: '\/plugintools\/trust'/)
  // 免码只绕过「人点头」，下载仍要签名与哈希：不能把 requestAuthorized 整个删掉。
  // 实验版（dev: 键）在信任分支之前就按点名名单判掉了：信任是同意装正式包，不是同意装半成品。
  assert.match(source, /if \(isProjectKey\(name\)\) \{\s*if \(!experimentSharedWith\(core\.published\[name\], auth\.peerId\)\) return \{ ok: false, reason: 'not-shared' \}/)
  assert.match(source, /if \(isTrusted\(core, auth\.peerId\) && item\.state !== 'rejected'\) return \{ ok: true, trusted: true \}/)
})

check('研发：目录即状态、不可正式发布、实验版独立键与通道', () => {
  const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
  const profile = readFileSync(join(ROOT, 'lib/profile.js'), 'utf8')
  // 研发目录是判据，不是状态字段：默认落在发布目录里面，必须先于 ownDirs 判。
  assert.match(profile, /export function defaultRndDirs/)
  assert.match(source, /const DEV_PREFIX = 'dev:'/)
  assert.match(source, /function devKeyOf\(name\)/)
  assert.match(source, /const dev = isOwnDir\(abs, core\.config\.rndDirs\)/)
  assert.match(source, /const own = !dev && isOwnDir\(abs, core\.config\.ownDirs\)/)
  assert.match(source, /研发目录里的包不能正式发布/)
  assert.match(source, /async function publishExperiment\(/)
  assert.match(source, /function retireDevPublished\(/)
  assert.match(source, /function devView\(core, candidates\)/)
  // 实验版装进本机 = 接管；必须留下被顶掉的那份，才谈得上「切回正式」。
  assert.match(source, /replaces: savedSpec/)
  assert.match(source, /async function revertInstall\(/)
  assert.match(source, /async function promoteDev\(/)
  assert.match(source, /path: '\/plugintools\/experiment\/publish'/)
  assert.match(source, /path: '\/plugintools\/experiment\/install'/)
  assert.match(source, /path: '\/plugintools\/rnd\/install'/)
  assert.match(source, /path: '\/plugintools\/rnd\/revert'/)
  assert.match(source, /path: '\/plugintools\/rnd\/promote'/)
  // 实验版按内容摘要判更新：研发期不该被迫升版本。
  assert.match(source, /sourceDigest/)
  // 研发实例：独立 profile，用 DSH 自己的 plugin 命令装，不手写 profile 文件。
  assert.match(source, /function devInstanceView\(core\)/)
  assert.match(source, /\['plugin', '--profile', profile, 'add', dev\.dir\]/)
  assert.match(source, /--from-default-profile', 'web'/)
  assert.match(source, /path: '\/plugintools\/dev\/instance'/)
  assert.match(source, /DSH_PLUGINTOOLS_HOME/)
  // 定点发送：收件人是可见与授权判据；不点名不让发；名单外申请与不存在的包同形。
  assert.match(source, /function experimentSharedWith\(entry, peerId\)/)
  // 项目制：成员在发起人的研发版里登记；更新发给项目成员。
  assert.match(source, /function normalizeProject\(body, core\)/)
  assert.match(source, /const project = normalizeProject\(body, core\)/)
  assert.match(source, /const recipients = projectParticipants\(project\)/)
  // 预装版：独立键与数组；只有发起人能定版 / 转正。
  assert.match(source, /const STAGE_PREFIX = 'stage:'/)
  assert.match(source, /async function publishStaging\(core, body = \{\}\)/)
  assert.match(source, /if \(project\.owner !== core\.identity\.id\) throw httpError\(403, '只有发起人能定预装版'\)/)
  assert.match(source, /function releaseStaging\(core, body = \{\}\)/)
  assert.match(source, /staging: core\.config\.showExperiments === false/)
  assert.match(source, /path: '\/plugintools\/staging\/publish'/)
  assert.match(source, /path: '\/plugintools\/staging\/release'/)
  assert.match(source, /recipients,\n\s*at: new Date\(\)\.toISOString\(\),/)
  assert.match(source, /function grantToRecipient\(item\)/)
  assert.match(source, /if \(isDev && !experimentSharedWith\(entry, auth\.peerId\)\) return sendJson\(response, 404/)
  assert.match(source, /if \(isPrivate && !privateSharedWith\(entry, auth\.peerId\)\) return sendJson\(response, 404/)
})

check('鲸联好友：只读 ~/.dsh/whale-link/好友.json（或 DSH_WHALELINK_HOME），只列 state === friend；缺文件不报错', () => {
  const home = mkdtempSync(join(tmpdir(), 'ct-whale-'))
  try {
    const dir = join(home, '.dsh', 'whale-link')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, '好友.json'), JSON.stringify({
      friends: [
        { id: 'JL124DC9CF', name: 'Demo Friend', state: 'friend' },
        { id: 'JL8E803C9D', name: '等待通过', state: 'pending-out' },
        { id: 'JL2FAAB5BB', name: '等待对方通过', state: 'pending-in' },
        { id: 'bad-id', name: '不是鲸联 ID', state: 'friend' },
        { id: 'JL1FAAB5BB', name: '另一位好友', state: 'friend' },
        { id: 'JL3FAAB5BB', name: '没有状态', },
      ],
    }))
    const seen = readWhaleFriends({ home })
    assert.equal(seen.available, true)
    assert.deepEqual(seen.friends.map((friend) => friend.name), ['Demo Friend', '另一位好友'], '只留合法 ID 的已互为好友')
    assert.equal(seen.friends[0].friendId, 'JL124DC9CF')
    // 设了 DSH_WHALELINK_HOME 就只读那个根，与 dsh-whale-link 的约定一致
    const custom = join(home, 'custom-link')
    mkdirSync(custom, { recursive: true })
    writeFileSync(join(custom, '好友.json'), JSON.stringify({ friends: [{ id: 'JLAA11BB22', name: '自定义根好友', state: 'friend' }] }))
    const customSeen = readWhaleFriends({ home, env: { DSH_WHALELINK_HOME: custom } })
    assert.equal(customSeen.available, true)
    assert.deepEqual(customSeen.friends.map((friend) => friend.name), ['自定义根好友'])
    // 旧的中性目录 `~/.dsh/鲸联` 不再读取
    const legacyHome = mkdtempSync(join(tmpdir(), 'ct-whale-legacy-'))
    try {
      mkdirSync(join(legacyHome, '.dsh', '鲸联'), { recursive: true })
      writeFileSync(join(legacyHome, '.dsh', '鲸联', '好友.json'), JSON.stringify({ friends: [{ id: 'JLCC33DD44', name: '旧根好友', state: 'friend' }] }))
      assert.equal(readWhaleFriends({ home: legacyHome, env: {} }).available, false, '旧根不再兼容')
    } finally {
      rmSync(legacyHome, { recursive: true, force: true })
    }
    // 坏 JSON 不抛错，按没有处理
    writeFileSync(join(dir, '好友.json'), '{oops')
    assert.equal(readWhaleFriends({ home, env: {} }).available, false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})


check('技能：frontmatter 解析、整领域列目录、同名 slug 标冲突', () => {
  const meta = parseFrontmatter(['---', 'name: demo-skill', 'description: >', '  第一行', '  第二行', 'version: 0.1.0', '---', '# 标题'].join('\n'))
  assert.equal(meta.name, 'demo-skill')
  assert.equal(meta.version, '0.1.0')
  assert.equal(meta.description, '第一行 第二行')
  assert.equal(skillKeyOf('demo-skill'), 'skill:demo-skill')
  assert.equal(skillKeyOf('skill:demo-skill'), 'skill:demo-skill')

  const root = mkdtempSync(join(tmpdir(), 'ct-skills-'))
  try {
    for (const folder of ['甲', '乙', '丙']) {
      const dir = join(root, folder)
      mkdirSync(join(dir, '工序'), { recursive: true })
      writeFileSync(join(dir, 'SKILL.md'), ['---', `name: ${folder === '乙' ? '甲' : folder}`, 'description: 测试', 'version: 0.1.0', '---'].join('\n'))
      writeFileSync(join(dir, '工序', 'a.md'), 'x')
    }
    const domains = listSkillDomains(root)
    assert.equal(domains.length, 3)
    const byTitle = new Map(domains.map((item) => [item.title, item]))
    assert.equal(byTitle.get('甲').files, 2, 'SKILL.md 与工序文件都要算进清单')
    const sameSlug = domains.filter((item) => item.slug === '甲')
    assert.equal(sameSlug.length, 2, '两个领域用了同一个 name')
    assert.equal(sameSlug.filter((item) => item.slugConflict).length, 1, '只让排序靠前的一个能发布')
    assert.equal(listSkillDomains(join(root, '不存在')).length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('Host：技能走独立发布/下载路径，不碰技能根', () => {
  const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(source, /function skillRoot\(core\)/)
  assert.match(source, /const SKILL_CACHE = join\(ROOT, '技能库'\)/)
  assert.match(source, /async function publishSkill\(/)
  assert.match(source, /async function downloadSkillFromPeer\(/)
  assert.match(source, /path: '\/plugintools\/skill\/publish'/)
  assert.match(source, /path: '\/plugintools\/skill\/download'/)
  // index 必须把技能分出去：旧客户端只读 plugins，混进去会被当插件装。实验版、私有发布同理。
  assert.match(source, /plugins: assets\.filter\(\(asset\) => asset\.kind !== 'skill' && asset\.channel !== 'dev' && asset\.visibility !== 'private'\)/)
  assert.match(source, /privatePlugins: assets\.filter\(\(asset\) => asset\.kind === 'plugin' && !asset\.channel/)
  assert.match(source, /experiments: core\.config\.showExperiments === false/)
  assert.match(source, /\&\& experimentSharedWith\(core\.published\[asset\.name\], peerId\)\)?/i)
  // 技能与插件同一套可见性：公开的进 skills，私有的单开 privateSkills（旧客户端完全看不见）。
  assert.match(source, /skills: assets\.filter\(\(asset\) => asset\.kind === 'skill' && asset\.visibility !== 'private'\)/)
  assert.match(source, /privateSkills: assets\.filter\(\(asset\) => asset\.kind === 'skill' && !asset\.channel/)
  assert.match(source, /const visibility = String\(body\.visibility \?\? previous\?\.visibility \?\? 'public'\)/)
  assert.match(source, /function peerPublishedSkills\(index\)/)
  assert.match(source, /if \(isPrivate && !privateSharedWith\(entry, auth\.peerId\)\)/)
  // 下载只写技能库，不能调 installBundle
  assert.match(source, /const finalDir = join\(SKILL_CACHE, safeSegment\(nodeId\), safeSegment\(name\), safeSegment\(version\)\)/)
})

check('Host：私有发布只发给名单；安装回执回报发布者', () => {
  const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(source, /const RECEIPT_LOG = join\(ROOT, '安装回执\.jsonl'\)/)
  assert.match(source, /function privateSharedWith\(entry, peerId\)/)
  assert.match(source, /function normalizePrivateRecipients\(value, core\)/)
  assert.match(source, /const visibility = String\(options\.visibility \?\? previous\?\.visibility \?\? 'public'\)/)
  assert.match(source, /if \(!applyId\) \{\n\s*const applied = await applyToPeer\(core, nodeId, name, version\)/)
  assert.match(source, /url\.pathname === '\/v1\/receipt'/)
  assert.match(source, /function installationsOf\(core, name\)/)
  assert.match(source, /void reportReceipt\(core, nodeId, baseName, version, 'installed'\)/)
  assert.match(source, /void reportReceipt\(core, bundle\.installedFrom\.nodeId, key, bundle\.version, 'removed'\)/)
})

check('安装位：所有来源统一装到 ~/.dsh/plugins；目录名取包名短名；试装另放 .试装；不再直接把下载缓存装进 profile', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ct-install-layout-'))
  try {
    assert.equal(validInstallFolder('demo-plugin'), true, '合法目录名')
    assert.equal(validInstallFolder('../逃逸'), false, '路径分隔的目录名不合法')
    assert.equal(preferredInstallFolder(tmp, 'dsh-demo'), 'dsh-demo', '无 scope 的包名直接作目录名')
    assert.equal(preferredInstallFolder(tmp, '@scope/dsh-demo'), 'dsh-demo', '有 scope 的包取短名')
    const root = join(tmp, '.dsh', 'plugins')
    assert.equal(installTargetDir(root, 'dsh-demo', ''), join(root, 'dsh-demo'), '正式安装位在 plugins/<目录名>')
    assert.equal(installTargetDir(root, 'dsh-demo', 'dev'), join(root, '.试装', 'dsh-demo'), '研发版另放 .试装，正式副本保留')
    assert.equal(installTargetDir(root, 'dsh-demo', 'stage'), join(root, '.试装', 'dsh-demo'), '预装版同样不覆盖正式副本')
    const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
    assert.match(source, /installDir: typeof value\.installDir === 'string'/, '配置要有 installDir')
    assert.match(source, /const targetDir = installTargetDir\(installRoot, folder, channel\)/, '安装落点必须经 installTargetDir')
    assert.match(source, /cpSync\(finalDir, staging, \{ recursive: true, dereference: true \}\)/, '缓存快照先复制到安装位旁的临时目录')
    assert.match(source, /return await manager\.installBundle\(targetDir, \{ enabled: true \}\)/, 'profile 装的是统一安装位，不是缓存目录')
    assert.equal(/await manager\.installBundle\(finalDir/.test(source), false, '不能再把鲸工库快照直接装进 profile')
    assert.match(source, /fromCloud = recorded \|\| isInside\(core\.config\.pluginCache, abs\)/, '统一安装位里的副本先认安装记录')
    assert.match(source, /const origin = dev \? 'dev' : fromCloud \? 'plugintools' : own \? 'own' : 'other'/, '安装副本不能被误判成我创建的源码')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

const failed = results.filter((item) => !item.ok)
for (const item of results) console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.ok ? '' : `：${item.message}`}`)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
process.exit(failed.length === 0 ? 0 : 1)
