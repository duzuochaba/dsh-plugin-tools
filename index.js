/**
 * 鲸工 · Host 半
 *
 * 同一网段里装了鲸工的 DSH 互相看见；每台机器把自己 profile 里的插件
 * 「发布」出来，别的机器浏览、确认后把包拉下来、装进自己的 profile。
 *
 * 边界：
 *   - 不连云：UDP 只往本网段广播；HTTP 数据面只绑 0.0.0.0 的本机端口。
 *   - 身份 = Ed25519；每条数据面请求都签名，防冒充、防重放。
 *   - 安装是「人确认」的动作：Host 只提供安装函数，面板弹层后调用；
 *     不暴露安装工具给 Agent（插件代码在 Host 进程内执行，没有沙箱）。
 *   - 发布默认关闭，显式勾选；发布的是当前目录快照，目录一变就要求重新发布。
 */

import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { hostname, homedir, networkInterfaces } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import dgram from 'node:dgram'

import { buildManifest, idOf, isIllegalOnWindows, isInside, safeSegment, sha256hex, signaturePayload } from './lib/protocol.js'
import { editOf, quickSignature, recordManifest } from './lib/verify.js'
import { cleanupPackageVersions, defaultOwnDirs, installTargetDir, isOwnDir, packageDirOf, preferredInstallFolder, readEntryKeys, readPackageAuthor, readProfileManifest, realPathOf, sameDir, scanInstalledBundles } from './lib/profile.js'
import { pruneSnapshots, writeSnapshot } from './lib/snapshot.js'
import { listSkillDomains, skillKeyOf, slugOfSkillKey, SKILL_PREFIX } from './lib/skills.js'
import { readWhaleFriendAvatar, readWhaleFriends } from './lib/whalelink.js'

const PROTOCOL = 1
/** 运行中的代码到底是哪一版：面板接口会把它带出来，线上检查靠它对版本。 */
const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || ''
  } catch {
    return ''
  }
})()
// 研发实例（独立 profile）启动时会被注入 DSH_PLUGINTOOLS_HOME，让同一插件的两份实例各用一份数据。
const ROOT = process.env.DSH_PLUGINTOOLS_HOME
  ? expandHome(String(process.env.DSH_PLUGINTOOLS_HOME))
  : join(homedir(), '.dsh', 'plugin-tools')
const IDENTITY_FILE = join(ROOT, '身份.json')
const PUBLISHED_FILE = join(ROOT, '发布.json')
/** 发布快照：发布那一刻的字节副本；数据面只从这里供文件。 */
const SNAPSHOT_ROOT = join(ROOT, '发布快照')
const INSTALL_LOG = join(ROOT, '安装记录.jsonl')
/** 谁在这份数据目录上跑：跨 profile 的并发实例只警告，不抢锁。 */
const INSTANCE_FILE = join(ROOT, '实例.json')
/** 新能力：请求体也签名。老节点不宣告就不带，保持互通。 */
const CAPABILITIES = ['body-sig']
/** 装完那一刻的逐文件清单：安装记录只存路径，明细放这里，用来判断「装完之后谁改过目录」。 */
const INSTALL_MANIFEST_DIR = join(ROOT, '安装清单')
/** 核对缓存：目录外表指纹 → 结论，避免每次开面板都重算整包哈希。 */
const VERIFY_CACHE_FILE = join(ROOT, '核对缓存.json')
/** 本机设置：面板里改的作者 / 发布目录存这里，优先于插件配置；与「身份.json」分开。 */
const SETTINGS_FILE = join(ROOT, '设置.json')
/** 左栏红点的已读位置：见过哪些可装版本 / 可更新版本。 */
const BADGE_FILE = join(ROOT, '提醒.json')
const DEFAULT_CACHE = join(ROOT, '插件库')
const REQUESTS_FILE = join(ROOT, '申请.json')
const ALIASES_FILE = join(ROOT, '别名.json')
/** 停用列表：只记「手工拷进来、没写 profile 依赖」的包，否则取消选择后它就从清单里消失了。 */
const DISABLED_FILE = join(ROOT, '停用.json')
/** 信任访客：按节点记，被信任的节点以后装任何插件、升级都不再要码。 */
const TRUST_FILE = join(ROOT, '信任.json')
/** 信任变更留痕：谁、什么时候被加进来 / 移出去（只写不读，排查用）。 */
const TRUST_LOG = join(ROOT, '信任.log')
/** 安装回执：装 / 卸的终端回报给发布者；「我发布的」靠它显示装过哪些终端。 */
const RECEIPT_LOG = join(ROOT, '安装回执.jsonl')
/** 技能发布源：共享根下的领域目录（`<领域>/SKILL.md`）。技能不做安装，下载到技能库后由人手动挪。 */
function skillRoot(core) {
  return expandHome(String(core?.config?.skillRoot || '').trim()) || join(homedir(), '.dsh', 'skills')
}
/** 技能库：只放下载并校验过的技能快照，不往技能根里写。 */
const SKILL_CACHE = join(ROOT, '技能库')
/** 技能下载记录：一版一行，给「已下载 / 有更新」用。 */
const SKILL_LOG = join(ROOT, '技能记录.jsonl')
const SELF_NAME = 'dsh-plugin-tools'
/**
 * 实验版通道的键前缀：正式包按包名走，实验版一律 `dev:<包名>`。
 *
 * 和技能用 `skill:<name>` 是同一个做法：申请 / 授权 / 快照 / 逐文件校验全部复用，
 * 但对端 index 里必须另开数组——混进 plugins 会被老客户端当正式插件装。
 */
const DEV_PREFIX = 'dev:'

function devKeyOf(name) {
  const text = String(name || '').trim()
  if (!text) return ''
  return text.startsWith(DEV_PREFIX) ? text : `${DEV_PREFIX}${text}`
}

function isDevKey(name) {
  return String(name || '').trim().startsWith(DEV_PREFIX)
}

/** 预装版：发起人从更新里定下来的一版；独立键，独立数组，只发给项目成员。 */
const STAGE_PREFIX = 'stage:'

function stageKeyOf(name) {
  const text = String(name || '').trim()
  if (!text) return ''
  return text.startsWith(STAGE_PREFIX) ? text : `${STAGE_PREFIX}${text}`
}

function isStageKey(name) {
  return String(name || '').trim().startsWith(STAGE_PREFIX)
}

/** 研发版或预装版：都按「项目成员」判可见与授权。 */
function isProjectKey(name) {
  return isDevKey(name) || isStageKey(name)
}

/**
 * 项目信息挂在发起人发布的那条研发版上（`project` 字段）：发起人节点就是项目登记处，
 * 不需要再维护一份独立的项目文件。成员发布时带上同一个 project。
 */
function projectOfEntry(entry) {
  const project = entry?.project
  if (!project || !project.owner) return null
  return {
    owner: String(project.owner),
    ownerName: String(project.ownerName || ''),
    title: String(project.title || ''),
    members: Array.isArray(project.members) ? project.members.filter(Boolean) : [],
    id: `${project.owner}:${entry.baseName || slugOfDevKey(entry.name)}`,
  }
}

function projectParticipants(project) {
  if (!project) return []
  return [project.owner, ...project.members].filter(Boolean)
}

/** 实验版键 → 真正的包名（`dev:dsh-demo` → `dsh-demo`）。 */
function slugOfDevKey(name) {
  const text = String(name || '').trim()
  return text.startsWith(DEV_PREFIX) ? text.slice(DEV_PREFIX.length) : text
}
const ACCESS_LOG = join(ROOT, '访问.log')
/** 研发实例（独立 profile）的运行记录：pid / 地址，重启鲸工后还能关掉它。 */
const DEV_INSTANCE_FILE = join(ROOT, '研发实例.json')
/**
 * 热重载不会自动跑 apply() 返回的清理函数，旧实例的 HTTP/UDP 会一直挂着：
 * 端口被占 → 新实例回退随机端口 → 对端手里还是旧端口，于是「申请」打到一个记着旧发布清单的实例上。
 * 用 process 级的登记表把上一代的 socket 关掉，保证同一时刻只有一份在跑。
 */
const LIVE_KEY = Symbol.for('dsh-plugin-tools.live')
function liveRegistry() {
  if (!globalThis[LIVE_KEY]) globalThis[LIVE_KEY] = { closers: [] }
  return globalThis[LIVE_KEY]
}

/** 数据面访问日志：对端点「申请/填码」失败时，先看这里有没有请求到达、我们回了什么。 */
function logAccess(entry) {
  try {
    appendFileSync(ACCESS_LOG, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
  } catch {
    /* 写日志失败不影响功能 */
  }
}

const SIGN_WINDOW_MS = 120_000
const NONCE_TTL_MS = 5 * 60_000
const CODE_TTL_MS = 10 * 60_000
const AUTH_TTL_MS = 30 * 60_000
/**
 * 信任访客的授权窗口：够长，让人装完一个包、再装下一个都不用再申请。
 * 每次申请都会刷新；取消信任会立刻把仍然有效的窗口掐掉。
 */
const TRUST_TTL_MS = 7 * 24 * 60 * 60_000
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 6
/** 一条申请最多试这么多次码；防止局域网里有人慢慢穷举。 */
const MAX_CODE_ATTEMPTS = 10
const DEFAULT_BEACON_MS = 1000
const DEFAULT_OFFLINE_MS = 180_000
const DEFAULT_MAX_PUBLISH_BYTES = 64 * 1024 * 1024
const MAX_MANIFEST_FILES = 4000
const MAX_FILE_BYTES = 16 * 1024 * 1024

export const inject = ['tools']

export function apply(ctx, config = {}) {
  const cfg = resolveConfig(config)
  ensureDirs()
  const core = {
    config: cfg,
    settings: {},
    identity: loadIdentity(cfg),
    published: loadPublished(),
    requests: loadRequests(),
    trust: loadTrust(),
    peers: new Map(),
    nonces: new Map(),
    disposers: [],
    manager: undefined,
    instanceWarning: '',
    /** 下载进度：包名 → { done, total, at }。面板边下载边看得到。 */
    transfers: new Map(),
    dataPort: 0,
    lastError: '',
  }

  // 装完就能用：先读本机设置，没有就按平台自动预设（作者、发布目录），再合并进 config。
  core.settings = loadSettings()
  applyLocalSettings(core)
  presetSettings(core)
  ensureRndDirs(core)
  try {
    const record = readDevInstanceRecord()
    if (record?.pid && !pidAlive(record.pid)) saveDevInstanceRecord(null)
  } catch (error) {
    warn('清理研发实例记录失败', error)
  }
  noteInstance(core)
  core.trustWarning = core.trust.corrupt
    ? '信任名单（信任.json）读不出来，已按空处理：之前的信任访客要重新添加；信任.log 里能查到谁曾在内。'
    : ''

  try {
    const dispose = ctx.inject(['pluginManager'], (child) => {
      core.manager = child.pluginManager
      return () => {
        core.manager = undefined
      }
    })
    if (typeof dispose === 'function') core.disposers.push(dispose)
  } catch (error) {
    warn('订阅 pluginManager 失败（安装会降级为手动）', error)
  }

  try {
    core.disposers.push(ctx.tools.register(nodesTool(core)))
  } catch (error) {
    warn('注册 plugintools_nodes 工具失败', error)
  }
  try {
    core.disposers.push(ctx.tools.register(pluginTool(core)))
  } catch (error) {
    warn('注册 plugintools_plugin 工具失败', error)
  }

  startDataServer(core)
  startDiscovery(core)

  // 早期发布记录只有清单没有字节快照：源码没变就补一份，变了就留给「本地已改动」。
  try {
    migratePublishedSnapshots(core)
  } catch (error) {
    warn('补发发布快照失败', error)
  }

  try {
    migratePublishedAuthors(core)
  } catch (error) {
    warn('校正发布作者失败', error)
  }

  try {
    retireDevPublished(core)
  } catch (error) {
    warn('清理研发目录里的正式发布记录失败', error)
  }

  try {
    pruneRequests(core)
  } catch (error) {
    warn('清理申请记录失败', error)
  }

  try {
    const disposeRoutes = ctx.inject(['webServer'], (child) => registerPanelRoutes(core, child.webServer))
    if (typeof disposeRoutes === 'function') core.disposers.push(disposeRoutes)
  } catch (error) {
    warn('无法订阅 webServer（面板接口不可用，工具照常）', error)
  }

  return () => {
    for (const dispose of core.disposers.splice(0)) {
      try {
        dispose()
      } catch {
        /* 卸载时忽略清理错误 */
      }
    }
  }
}

/* ------------------------------------------------------------------ 配置与目录 */

function resolveConfig(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  return {
    displayName: typeof value.displayName === 'string' ? value.displayName.trim() : '',
    discoveryPort: clampInt(value.discoveryPort, 1024, 65535, 47841),
    dataPort: clampInt(value.dataPort, 1024, 65535, 47842),
    beaconMs: clampInt(value.beaconMs, 500, 30_000, DEFAULT_BEACON_MS),
    offlineMs: clampInt(value.offlineMs, 30_000, 86_400_000, DEFAULT_OFFLINE_MS),
    maxPublishBytes: clampInt(value.maxPublishBytes, 1024 * 1024, 512 * 1024 * 1024, DEFAULT_MAX_PUBLISH_BYTES),
    pluginCache: typeof value.pluginCache === 'string' && value.pluginCache.trim() ? expandHome(value.pluginCache.trim()) : DEFAULT_CACHE,
    /** 唯一安装位：不管来源是鲸工还是别的安装器，装好的副本都在这里（按包目录名分目录）。 */
    installDir: typeof value.installDir === 'string' && value.installDir.trim() ? expandHome(value.installDir.trim()) : join(homedir(), '.dsh', 'plugins'),
    ownDirs: normalizeOwnDirs(value.ownDirs),
    /** 研发目录：这里的包 origin = 'dev'，不能正式发布；发实验版走 dev: 通道。 */
    rndDirs: normalizeRndDirs(value.rndDirs),
    /** 接收研发版共享：默认开；关掉后别人点名你也看不到（名单仍留在对方发布条目里）。 */
    showExperiments: value.showExperiments !== false,
    /** 研发实例：一个独立的 DSH profile，研发版只装那边，正式 profile 全程不碰。 */
    devProfile: typeof value.devProfile === 'string' && value.devProfile.trim() ? value.devProfile.trim() : 'rnd',
    /** dsh CLI 路径；留空就找 ~/.local/bin/dsh，再退到 PATH 里的 dsh。 */
    dshCli: typeof value.dshCli === 'string' ? value.dshCli.trim() : '',
    /** 技能发布根；留空默认 ~/.dsh/skills。 */
    skillRoot: typeof value.skillRoot === 'string' ? value.skillRoot.trim() : '',
    // 没配作者就署本节点名字，不硬写某个固定人名。
    author: typeof value.author === 'string' && value.author.trim()
      ? value.author.trim()
      : (typeof value.displayName === 'string' && value.displayName.trim() ? value.displayName.trim() : hostname()),
  }
}

/** 我们自己的插件只来自这些目录；不在其中的 profile 包算外部下载，不收录。 */
function normalizeOwnDirs(value) {
  const defaults = [join(homedir(), '.dsh', 'plugins')]
  if (!Array.isArray(value) || value.length === 0) return defaults
  const dirs = value.map((item) => expandHome(String(item || '').trim())).filter(Boolean)
  return dirs.length ? dirs : defaults
}

/**
 * 研发目录只在配置里显式写了才认；留空即 []，启动时不会预建。
 */
function normalizeRndDirs(value) {
  if (!Array.isArray(value) || value.length === 0) return []
  return value.map((item) => expandHome(String(item || '').trim())).filter(Boolean)
}

/* ------------------------------------------------------------------ 本机设置与预设 */

function loadSettings() {
  try {
    const parsed = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function saveSettings(core) {
  try {
    atomicWrite(SETTINGS_FILE, JSON.stringify(core.settings || {}, null, 2))
  } catch (error) {
    warn('写设置文件失败', error)
  }
}

/** 面板里改的设置优先于插件配置：作者、发布目录、研发目录、对端实验版开关。 */
function applyLocalSettings(core) {
  const settings = core.settings || {}
  if (typeof settings.author === 'string' && settings.author.trim()) core.config.author = settings.author.trim()
  if (Array.isArray(settings.ownDirs) && settings.ownDirs.length) core.config.ownDirs = normalizeOwnDirs(settings.ownDirs)
  if (Array.isArray(settings.rndDirs) && settings.rndDirs.length) core.config.rndDirs = normalizeRndDirs(settings.rndDirs)
  if (typeof settings.showExperiments === 'boolean') core.config.showExperiments = settings.showExperiments
  if (typeof settings.devProfile === 'string' && settings.devProfile.trim()) core.config.devProfile = settings.devProfile.trim()
}

/**
 * 首次运行自动预设，不让人先去改 YAML：
 * - 发布目录：取本机真实存在的 `~/.dsh/plugins`；一个都没有就建 `~/.dsh/plugins`；
 * - 作者：沿用配置兜底（本节点名字）。
 * 只写一次（`presetAt` 有值就不动），之后以人在面板里改的为准。
 */
function presetSettings(core) {
  if (core.settings?.presetAt) return
  const ownDirs = defaultOwnDirs({ home: homedir(), platform: process.platform })
  for (const dir of core.config.ownDirs || []) {
    if (!existsSync(dir)) continue
    if (ownDirs.some((kept) => sameDir(kept, dir))) continue
    ownDirs.push(dir)
  }
  let resolved = ownDirs
  if (!resolved.length) {
    const fallback = join(homedir(), '.dsh', 'plugins')
    try {
      mkdirSync(fallback, { recursive: true, mode: 0o700 })
    } catch (error) {
      warn('建默认发布目录失败', error)
    }
    if (existsSync(fallback)) resolved = [fallback]
  }
  core.settings = {
    ...(core.settings || {}),
    platform: process.platform,
    author: core.settings?.author || core.config.author,
    ownDirs: resolved,
    presetAt: new Date().toISOString(),
  }
  if (resolved.length) core.config.ownDirs = resolved
  saveSettings(core)
}

/**
 * 同一份数据目录被两个 DSH（不同 profile）同时用：身份、发布、申请会互相覆盖。
 * 跨进程锁太重，这里只警告（面板顶部橙条），不抢锁。
 */
function noteInstance(core) {
  try {
    const previous = JSON.parse(readFileSync(INSTANCE_FILE, 'utf8'))
    const pid = Number(previous?.pid)
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
      let alive = false
      try {
        process.kill(pid, 0)
        alive = true
      } catch (error) {
        alive = error?.code === 'EPERM'
      }
      if (alive && previous?.profile && previous.profile !== profileDir()) {
        core.instanceWarning = `另一个 DSH（profile ${previous.profile}，pid ${pid}）也在用这份鲸工数据：身份、发布、申请会互相覆盖，建议一台机器只跑一个 profile`
      }
    }
  } catch {
    /* 没有记录 / 读不了就算了 */
  }
  try {
    atomicWrite(INSTANCE_FILE, JSON.stringify({ pid: process.pid, profile: profileDir(), at: new Date().toISOString() }, null, 2))
  } catch (error) {
    warn('写实例记录失败', error)
  }
}

function settingsView(core) {
  const ownDirs = Array.isArray(core.config.ownDirs) ? core.config.ownDirs : []
  const rndDirs = Array.isArray(core.config.rndDirs) ? core.config.rndDirs : []
  return {
    version: VERSION,
    platform: process.platform,
    dataDir: ROOT,
    profileDir: profileDir(),
    settingsFile: SETTINGS_FILE,
    author: core.config.author,
    displayName: core.identity.name,
    ownDirs,
    missingOwnDirs: ownDirs.filter((dir) => !existsSync(dir)),
    rndDirs,
    missingRndDirs: rndDirs.filter((dir) => !existsSync(dir)),
    showExperiments: core.config.showExperiments === true,
    devProfile: core.config.devProfile || 'rnd',
    dshCli: core.config.dshCli || '',
    cache: cacheStats(core),
    presetAt: core.settings?.presetAt || '',
  }
}

function dirSize(dir) {
  let total = 0
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) total += dirSize(path)
      else if (entry.isFile()) total += statSync(path).size
    }
  } catch {
    /* 读不了就当 0 */
  }
  return total
}

/** 插件库里现在囤了多少个版本、占多少地方。 */
function cacheStats(core) {
  const root = core.config.pluginCache
  let bytes = 0
  let versions = 0
  try {
    for (const node of readdirSync(root, { withFileTypes: true })) {
      if (!node.isDirectory()) continue
      const nodeDir = join(root, node.name)
      for (const pkg of readdirSync(nodeDir, { withFileTypes: true })) {
        if (!pkg.isDirectory()) continue
        const pkgDir = join(nodeDir, pkg.name)
        for (const ver of readdirSync(pkgDir, { withFileTypes: true })) {
          if (!ver.isDirectory() || ver.name.endsWith('.下载中')) continue
          versions += 1
          bytes += dirSize(join(pkgDir, ver.name))
        }
      }
    }
  } catch {
    /* 没有插件库就是 0 */
  }
  return { bytes, versions }
}

/**
 * 清理下载缓存里的旧版本：旧安装仍指着的那份留着，否则留最新的一份。
 * 只动 pluginCache，不碰统一安装位（~/.dsh/plugins）、发布快照与 profile；正在下载的 `.下载中` 一律跳过。
 */
function cleanupCache(core) {
  const records = loadInstallRecords()
  const keep = new Set()
  for (const record of records.values()) {
    if (record?.dir) keep.add(realPathOf(record.dir))
  }
  const result = cleanupPackageVersions(core.config.pluginCache, keep)
  return { ...result, ...cacheStats(core) }
}

function updateSettings(core, body) {
  const next = { ...(core.settings || {}) }
  if (body.author !== undefined) {
    const author = String(body.author || '').trim().slice(0, 40)
    if (!author) throw httpError(400, '作者名不能为空')
    next.author = author
  }
  if (body.ownDirs !== undefined) {
    const raw = Array.isArray(body.ownDirs) ? body.ownDirs : String(body.ownDirs || '').split('\n')
    const list = raw
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .map((item) => expandHome(item))
    for (const dir of list) {
      if (!isAbsolute(dir)) throw httpError(400, `发布目录要写绝对路径：${dir}`)
    }
    if (!list.length) throw httpError(400, '发布目录至少留一个')
    if (list.length > 8) throw httpError(400, '发布目录最多 8 个')
    next.ownDirs = list
  }
  if (body.rndDirs !== undefined) {
    const raw = Array.isArray(body.rndDirs) ? body.rndDirs : String(body.rndDirs || '').split('\n')
    const list = raw
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .map((item) => expandHome(item))
    for (const dir of list) {
      if (!isAbsolute(dir)) throw httpError(400, `研发目录要写绝对路径：${dir}`)
    }
    if (!list.length) throw httpError(400, '研发目录至少留一个')
    if (list.length > 4) throw httpError(400, '研发目录最多 4 个')
    // 研发目录和发布目录完全重合 = 所有自己创建的包都变成不可发布，这个坑要当场拦。
    for (const dir of list) {
      const own = (Array.isArray(next.ownDirs) ? next.ownDirs : core.config.ownDirs) || []
      if (own.some((root) => sameDir(root, dir))) {
        throw httpError(400, `研发目录不能和发布目录是同一个：${dir}（研发目录要和它分开，默认 插件研发）`)
      }
    }
    next.rndDirs = list
  }
  if (body.showExperiments !== undefined) next.showExperiments = body.showExperiments === true
  if (body.devProfile !== undefined) {
    const profile = String(body.devProfile || '').trim()
    if (!profile || !/^[A-Za-z0-9._-]{1,32}$/.test(profile)) throw httpError(400, '研发实例的 profile 名不合法（字母/数字/点/下划线/中划线）')
    if (profile === (process.env.DSH_PROFILE || 'desktop')) throw httpError(400, '研发实例要用另一个 profile，不能和正式实例同名')
    next.devProfile = profile
  }
  next.updatedAt = new Date().toISOString()
  core.settings = next
  applyLocalSettings(core)
  saveSettings(core)
  return settingsView(core)
}

function clampInt(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function expandHome(path) {
  const text = String(path ?? '')
  if (text === '~') return homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return join(homedir(), text.slice(2))
  return text
}

function ensureDirs() {
  for (const dir of [ROOT, DEFAULT_CACHE, INSTALL_MANIFEST_DIR, SKILL_CACHE]) {
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
    } catch (error) {
      // 家目录只读 / 受控目录：别让建目录把整个插件弄崩，面板里会说哪一步失败。
      warn(`建目录失败：${dir}（数据将不可写）`, error)
    }
  }
}

/** 研发目录先建出来：面板一打开就能看出「把包放这儿」，不用等人先去建。建不了也不影响别的。 */
function ensureRndDirs(core) {
  for (const dir of core.config.rndDirs || []) {
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
    } catch (error) {
      warn(`建研发目录失败：${dir}`, error)
    }
  }
}

function warn(...args) {
  console.warn('[鲸工]', ...args)
}

/** 文件系统错误的中文落点：Windows 上最常见的是「文件被占用 / 权限不足 / 跨盘」。 */
function fsHint(error) {
  const code = String(error?.code || '')
  if (['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(code)) {
    return '（文件被占用或权限不足：先关掉正在加载这个插件的 DSH 窗口，必要时重启 DSH 再试）'
  }
  if (code === 'EXDEV') return '（跨盘移动失败：把插件库与 profile 放在同一个盘上再试）'
  return ''
}

/* ------------------------------------------------------------------ 基础 */

function publicKeyOf(privateKey) {
  return createPublicKey(privateKey)
}

function pickLocalized(value) {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (typeof value !== 'object') return ''
  return value.zh || value['zh-CN'] || value.en || Object.values(value).find((item) => typeof item === 'string') || ''
}

/** 从包目录的 locale 文件读中文标题与摘要；listBundles 的 meta 为空时靠它兜底。 */
function readBundleMeta(dir) {
  for (const lang of ['zh', 'zh-CN', 'en']) {
    try {
      const data = JSON.parse(readFileSync(join(dir, 'locale', `${lang}.json`), 'utf8'))
      const meta = data?.meta
      if (meta && (meta.title || meta.description)) {
        return { title: pickLocalized(meta.title), description: pickLocalized(meta.description) }
      }
    } catch {
      /* 换下一个语言文件 */
    }
  }
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const meta = pkg?.meta
    if (meta && (meta.title || meta.description)) {
      return { title: pickLocalized(meta.title), description: pickLocalized(meta.description) }
    }
  } catch {
    /* package.json 不可读就放弃 */
  }
  return { title: '', description: '' }
}

/** 停用名单：只存手工拷贝包的名字，正规包的状态在 profile 里。 */
function loadDisabled() {
  try {
    const parsed = JSON.parse(readFileSync(DISABLED_FILE, 'utf8'))
    return new Set(Array.isArray(parsed?.names) ? parsed.names.filter((item) => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveDisabled(names) {
  try {
    atomicWrite(DISABLED_FILE, JSON.stringify({ names: [...names].sort() }, null, 2))
  } catch (error) {
    warn('写停用名单失败', error)
  }
}

/** 本地别名表：不想改第三方包（会被升级覆盖）时，在这里覆盖显示名。 */
function readAliases() {
  try {
    const parsed = JSON.parse(readFileSync(ALIASES_FILE, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function atomicWrite(file, content) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, content, { mode: 0o600 })
  renameSync(tmp, file)
}

/* ------------------------------------------------------------------ 申请与授权码 */

function loadRequests() {
  try {
    const parsed = JSON.parse(readFileSync(REQUESTS_FILE, 'utf8'))
    return {
      incoming: parsed?.incoming && typeof parsed.incoming === 'object' ? parsed.incoming : {},
      outgoing: parsed?.outgoing && typeof parsed.outgoing === 'object' ? parsed.outgoing : {},
    }
  } catch {
    return { incoming: {}, outgoing: {} }
  }
}

function saveRequests(core) {
  try {
    atomicWrite(REQUESTS_FILE, JSON.stringify(core.requests, null, 2))
  } catch (error) {
    warn('写申请记录失败', error)
  }
}

/**
 * 面板接口前重读申请文件：热重载后旧实例可能还在收申请，
 * 只读内存会漏掉它写到磁盘上的那批。
 */
/**
 * 申请记录只增不减：够老又已经死掉的（拒绝 / 授权过期）就清掉，
 * 否则 申请.json 会随着年头越来越胖。待审批的不动 —— 对方可能还在等。
 */
function pruneRequests(core) {
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
  let changed = false
  for (const side of ['incoming', 'outgoing']) {
    const bucket = core.requests?.[side] || {}
    for (const [key, item] of Object.entries(bucket)) {
      if (!item) continue
      const old = Number(item.at || 0) < cutoff
      const dead = item.state === 'rejected' || (item.state === 'authorized' && !(item.authorizedUntil > Date.now()))
      if (old && dead) {
        delete bucket[key]
        changed = true
      }
    }
  }
  if (changed) saveRequests(core)
}

function syncRequests(core) {
  core.requests = loadRequests()
  return core.requests
}

/* ------------------------------------------------------------------ 信任访客 */

/**
 * 信任访客 = 「这个人 × 这台机器」，按鲸工节点 ID 记，不绑包也不绑版本。
 * 效果只有一条：受信任的节点发申请时直接给授权（`authorized`），不再生成 / 校验 6 位码。
 * 下载仍然走签名 + 清单哈希，码只是「人点头」那一步的替代，不是安全的全部。
 */
function loadTrust() {
  if (!existsSync(TRUST_FILE)) return { guests: [], corrupt: false }
  try {
    const parsed = JSON.parse(readFileSync(TRUST_FILE, 'utf8'))
    const guests = Array.isArray(parsed?.guests)
      ? parsed.guests.filter((guest) => guest && /^YX[0-9A-Fa-f]{8}$/.test(String(guest.nodeId || '')))
      : []
    return { guests, corrupt: false }
  } catch {
    // 坏文件不拦插件启动，但要在面板上说清「已按空处理」，否则信任会静默消失。
    return { guests: [], corrupt: true }
  }
}

function saveTrust(core) {
  try {
    atomicWrite(TRUST_FILE, JSON.stringify({ guests: core.trust.guests || [] }, null, 2))
    // 写成功即说明文件可读：坏文件那条橙条可以撤了。
    if (core.trust) core.trust.corrupt = false
    core.trustWarning = ''
  } catch (error) {
    warn('写信任名单失败', error)
  }
}

/** 只写不读：谁在什么时候被信任 / 取消，排查时能对上。 */
function logTrust(event, details) {
  try {
    appendFileSync(TRUST_LOG, JSON.stringify({ at: new Date().toISOString(), event, ...details }) + '\n')
  } catch {
    /* 写日志失败不影响功能 */
  }
}

function trustGuestOf(core, nodeId) {
  const key = String(nodeId || '').toUpperCase()
  return (core.trust.guests || []).find((guest) => String(guest.nodeId || '').toUpperCase() === key) || null
}

function isTrusted(core, nodeId) {
  return Boolean(trustGuestOf(core, nodeId))
}

/** 受信任的节点每次申请都刷新「最近使用」，名字变了也跟着更新。 */
function noteTrustedUse(core, nodeId, name) {
  const guest = trustGuestOf(core, nodeId)
  if (!guest) return
  guest.lastUsedAt = Date.now()
  if (name) guest.name = String(name).slice(0, 80)
  saveTrust(core)
}

function grantToTrusted(item) {
  item.state = 'authorized'
  item.authorizedUntil = Date.now() + TRUST_TTL_MS
  item.code = ''
  item.codeExpiresAt = 0
  item.trusted = true
}

/** 刚把某人加进信任名单时，TA 已经提过的申请一并放行（不用等 TA 再点一次申请）。 */
function grantTrustedRequests(core, nodeId) {
  let changed = false
  for (const item of Object.values(core.requests.incoming)) {
    if (item.nodeId !== nodeId || item.state === 'rejected') continue
    grantToTrusted(item)
    changed = true
  }
  if (changed) saveRequests(core)
}

function addTrustGuest(core, body = {}) {
  const nodeId = String(body.nodeId || '').toUpperCase()
  if (!/^YX[0-9A-F]{8}$/.test(nodeId)) throw httpError(400, '节点 ID 不对（应该是 YX 加 8 位十六进制）')
  if (nodeId === core.identity.id) throw httpError(400, '不能把自己设为信任访客')
  const friendId = String(body.friendId || '').toUpperCase()
  let friendName = ''
  if (friendId) {
    const friend = readWhaleFriends().friends.find((item) => item.friendId === friendId)
    if (!friend) throw httpError(400, '这个鲸联好友不在本机名单里')
    friendName = friend.name
  }
  const peer = core.peers.get(nodeId)
  const existing = trustGuestOf(core, nodeId)
  const name = (String(body.name || '').trim() || peer?.name || existing?.name || nodeId).slice(0, 80)
  const requestedSource = String(body.source || '')
  const source = friendId ? 'friend' : (requestedSource === 'manual' ? 'manual' : 'approval')
  const at = Date.now()
  // 一个好友只绑一个节点：换绑时把旧节点上的好友标清掉（节点信任保留，不连带撤销）。
  if (friendId) {
    for (const guest of core.trust.guests) {
      if (guest.nodeId === nodeId || guest.friendId !== friendId) continue
      guest.friendId = ''
      guest.friendName = ''
      guest.updatedAt = at
    }
  }
  if (existing) {
    existing.name = name
    existing.updatedAt = at
    // 来源只在「这次带了鲸联好友」时改写：好友绑定后，不该被下一次从审批卡加人覆盖成「申请时添加」。
    if (friendId) {
      existing.source = 'friend'
      existing.friendId = friendId
      existing.friendName = friendName
    }
  } else {
    core.trust.guests.push({
      nodeId,
      name,
      source,
      friendId: friendId || '',
      friendName,
      addedAt: at,
      lastUsedAt: 0,
    })
  }
  saveTrust(core)
  logTrust('add', { nodeId, name, friendId, friendName, source })
  grantTrustedRequests(core, nodeId)
  return trustView(core)
}

/** 解绑好友：只清好友标，不动节点信任（信任要撤请用 cancel/remove）。 */
function unbindFriend(core, friendId) {
  const id = String(friendId || '').toUpperCase()
  let found = false
  for (const guest of core.trust.guests || []) {
    if (guest.friendId !== id) continue
    guest.friendId = ''
    guest.friendName = ''
    guest.updatedAt = Date.now()
    found = true
  }
  if (!found) throw httpError(404, '这个鲸联好友没有绑定节点')
  saveTrust(core)
  logTrust('unbind', { friendId: id })
  return trustView(core)
}

function removeTrustGuest(core, nodeId) {
  const id = String(nodeId || '').toUpperCase()
  if (!trustGuestOf(core, id)) throw httpError(404, '这个节点不在信任名单里')
  core.trust.guests = (core.trust.guests || []).filter((guest) => guest.nodeId !== id)
  saveTrust(core)
  logTrust('remove', { nodeId: id })
  // 撤销信任时把仍然有效的授权一起掐掉：否则「取消」之后还能免码装到窗口结束。
  let changed = false
  for (const item of Object.values(core.requests.incoming)) {
    if (item.nodeId !== id || item.state !== 'authorized' || !(item.authorizedUntil > Date.now())) continue
    item.trusted = false
    item.authorizedUntil = Date.now() - 1
    item.revokedAt = Date.now()
    changed = true
  }
  if (changed) saveRequests(core)
  return trustView(core)
}

/** 对端能看到的「我这边已经给过你的授权」：只列这个人自己的、还有效的。 */
function grantsFor(core, peerId) {
  const now = Date.now()
  const latest = new Map()
  for (const item of Object.values(core.requests.incoming)) {
    if (item.nodeId !== peerId || item.state !== 'authorized' || !(item.authorizedUntil > now)) continue
    const current = latest.get(item.name)
    if (!current || item.authorizedUntil > current.until) {
      latest.set(item.name, {
        name: item.name,
        applyId: item.applyId,
        until: item.authorizedUntil,
        trusted: Boolean(item.trusted),
      })
    }
  }
  return [...latest.values()]
}

/**
 * 安装端自愈：拉过对端 index 后，把「对方已经授权我」的条目补回本地申请记录。
 * 场景是发布者在你申请之后才把你设成信任访客 —— 不用你再点一次申请，10 秒内按钮自己变成「安装」。
 */
function reconcileOutgoing(core) {
  const now = Date.now()
  let changed = false
  for (const peer of core.peers.values()) {
    const grants = peer.index?.grants
    if (!Array.isArray(grants)) continue
    for (const grant of grants) {
      if (!grant || typeof grant.name !== 'string' || !grant.applyId) continue
      const record = core.requests.outgoing[`${peer.id}:${grant.applyId}`]
      if (!record) continue
      const until = Number(grant.until) || 0
      if (record.state === 'authorized' && record.until === until) continue
      record.state = 'authorized'
      record.until = until
      record.trusted = Boolean(grant.trusted)
      changed = true
    }
    // 反向：对端取消信任时，grant 会从 index 里消失。只有 index 是新鲜的才敢判，
    // 否则一次没拉到 index 就会把本地仍有效的授权误判成过期。
    const fresh = Number(peer.indexAt) > 0 && now - peer.indexAt <= core.config.offlineMs
    if (!fresh) continue
    const grantedApplyIds = new Set(grants.map((grant) => String(grant?.applyId || '')).filter(Boolean))
    for (const record of Object.values(core.requests.outgoing)) {
      if (record.nodeId !== peer.id || record.state !== 'authorized') continue
      if (grantedApplyIds.has(String(record.applyId))) continue
      // 记录比这次 index 还新：可能刚申请完、对端 index 还没刷新，先别判死。
      if (Number(record.at) > Number(peer.indexAt)) continue
      // 对端已经不认这条授权（取消信任 / 授权过期）：本地也打回过期，按钮才会变回「重新申请」。
      record.state = 'expired'
      record.until = 0
      record.trusted = false
      changed = true
    }
  }
  if (changed) saveRequests(core)
}

function trustView(core) {
  syncRequests(core)
  const whale = readWhaleFriends()
  const now = Date.now()
  const peerOf = (id) => core.peers.get(String(id || ''))
  const onlineOf = (id) => {
    const peer = peerOf(id)
    return Boolean(peer && now - peer.lastSeen <= core.config.offlineMs)
  }
  const nameOf = (id) => peerOf(id)?.name || ''
  const guests = (core.trust.guests || [])
    .map((guest) => ({
      nodeId: guest.nodeId,
      name: guest.name || nameOf(guest.nodeId) || guest.nodeId,
      friendId: guest.friendId || '',
      friendName: guest.friendName || '',
      source: guest.source || 'approval',
      addedAt: Number(guest.addedAt) || 0,
      lastUsedAt: Number(guest.lastUsedAt) || 0,
      online: onlineOf(guest.nodeId),
      nodeName: nameOf(guest.nodeId),
    }))
    .sort((a, b) => (Number(b.online) - Number(a.online)) || (b.lastUsedAt - a.lastUsedAt) || (b.addedAt - a.addedAt))
  const bound = new Map(guests.filter((guest) => guest.friendId).map((guest) => [guest.friendId, guest]))
  const friends = whale.friends.map((friend) => {
    const linked = bound.get(friend.friendId)
    return {
      ...friend,
      trusted: Boolean(linked),
      nodeId: linked?.nodeId || '',
      online: linked ? linked.online : false,
    }
  })
  // 可以绑定的鲸工节点：在线节点 + 近 7 天来申请过的节点。绑定是人工动作，一次就够。
  const known = new Map()
  for (const peer of core.peers.values()) {
    known.set(peer.id, { id: peer.id, name: peer.name, online: onlineOf(peer.id), trusted: isTrusted(core, peer.id) })
  }
  const recentCutoff = now - 7 * 24 * 60 * 60 * 1000
  for (const item of Object.values(core.requests.incoming)) {
    if (!item?.nodeId || known.has(item.nodeId)) continue
    if (Number(item.at) < recentCutoff) continue
    known.set(item.nodeId, { id: item.nodeId, name: item.nodeName || item.nodeId, online: false, trusted: isTrusted(core, item.nodeId), lastAt: Number(item.at) || 0 })
  }
  // 已在信任名单但暂时不在线的节点也要能绑好友，否则「很少同时在线」的好友永远绑不上。
  for (const guest of core.trust.guests || []) {
    if (known.has(guest.nodeId)) continue
    known.set(guest.nodeId, { id: guest.nodeId, name: guest.name || guest.nodeId, online: onlineOf(guest.nodeId), trusted: true })
  }
  const nodes = [...known.values()].sort((a, b) =>
    (Number(b.online) - Number(a.online)) || String(a.name).localeCompare(String(b.name)))
  return { available: whale.available, root: whale.root, guests, friends, nodes }
}

/* ------------------------------------------------------------------ 技能 */

/**
 * 技能与插件的根本区别：技能没有 package.json，也没有「安装」这一步。
 * 鲸工只负责把整个领域目录（SKILL.md + 方法体系/工序/模板/文档）做成字节快照发出去，
 * 对端下载到 `~/.dsh/plugin-tools/技能库/` 校验完就结束；挪进技能根由人来做。
 * 这样技能根不会被远端写，升级也由人重挪一次。
 */

const SKILL_VERSION = /^\d+\.\d+\.\d+$/

function skillCandidates(core) {
  return listSkillDomains(skillRoot(core)).map((domain) => {
    const name = skillKeyOf(domain.slug)
    const entry = core.published[name]
    return {
      ...domain,
      name,
      source: 'shared',
      published: Boolean(entry),
      publishedVersion: entry?.version || '',
      // 只 stat 不读文件：面板 10 秒轮询，不能把每个领域的整包都哈希一遍。
      drift: entry ? skillDrift(entry) : null,
    }
  })
}

function skillDrift(entry) {
  try {
    const current = quickSignature(entry.dir)
    if (entry.quickSig && current.sig === entry.quickSig) return null
    return { drifted: true, files: current.count, totalBytes: current.bytes }
  } catch {
    return { drifted: true, error: '目录不可读' }
  }
}

function publishedSkills(core) {
  return Object.entries(core.published)
    .filter(([, entry]) => entry?.kind === 'skill')
    .map(([name, entry]) => ({
      ...viewOfPublished(name, entry),
      dir: entry.dir,
      drift: skillDrift(entry),
      /** 发布者自己的视图：私有名单只在本机面板出现，不进 index。 */
      recipients: privateRecipientViews(core, entry),
    }))
    .sort((a, b) => String(a.title || a.name).localeCompare(String(b.title || b.name), 'zh-Hans-CN'))
}

/** 私有名单的显示视图：节点名 / 在线 / 信任；名单里的人离线也保留。 */
function privateRecipientViews(core, entry) {
  if (!isPrivateEntry(entry)) return []
  const ids = Array.isArray(entry.recipients) ? entry.recipients : []
  return ids.map((id) => {
    const peer = core.peers.get(id)
    const guest = (core.trust.guests || []).find((item) => item.nodeId === id)
    return {
      nodeId: id,
      name: peer?.name || guest?.name || id,
      online: Boolean(peer && Date.now() - peer.lastSeen <= core.config.offlineMs),
      trusted: isTrusted(core, id),
    }
  })
}

/** 技能库记录：一版一行；同名的后一条覆盖前一条（只记最近一次下载）。 */
let skillRecordsCache = { key: '', map: new Map() }
function loadSkillRecords() {
  let stat
  try {
    stat = statSync(SKILL_LOG)
  } catch {
    return new Map()
  }
  const key = `${stat.mtimeMs}:${stat.size}`
  if (skillRecordsCache.key === key) return skillRecordsCache.map
  const map = new Map()
  let text = ''
  try {
    text = readFileSync(SKILL_LOG, 'utf8')
  } catch {
    return map
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let record
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    if (!record?.name) continue
    map.set(record.name, record)
  }
  skillRecordsCache = { key, map }
  return map
}

function appendSkillRecord(entry) {
  try {
    appendFileSync(SKILL_LOG, JSON.stringify({ ...entry, at: new Date().toISOString() }) + '\n')
  } catch (error) {
    warn('写技能记录失败', error)
  }
}

function skillDownloadsView(core) {
  const now = Date.now()
  return [...loadSkillRecords().values()]
    .map((record) => {
      const peer = core.peers.get(record.nodeId)
      const online = Boolean(peer && now - peer.lastSeen <= core.config.offlineMs)
      const published = peer ? peerPublishedSkills(peer.index).find((skill) => skill.name === record.name) : null
      const update = online && published && compareVersions(published.version, record.version) > 0
        ? {
            version: published.version,
            nodeId: peer.id,
            nodeName: peer.name,
            files: published.files,
            totalBytes: published.totalBytes,
            private: published.visibility === 'private',
            request: outgoingStateFor(core, peer.id, record.name),
          }
        : null
      return {
        ...record,
        nodeName: peer?.name || record.nodeName || record.nodeId,
        online,
        update,
      }
    })
    .sort((a, b) => String(a.title || a.name).localeCompare(String(b.title || b.name), 'zh-Hans-CN'))
}

/** 对端 index 里的技能：公开 + 只发给我的私有技能，与插件 `peerFormalPlugins` 同一做法。 */
function peerPublishedSkills(index) {
  return [...(index?.skills || []), ...(index?.privateSkills || [])]
}

/** 其他节点发布、本机技能库还没有同版或更新版的技能。 */
function availableSkills(core) {
  const downloads = loadSkillRecords()
  const byName = new Map()
  for (const peer of core.peers.values()) {
    if (Date.now() - peer.lastSeen > core.config.offlineMs || !peer.index) continue
    for (const skill of peerPublishedSkills(peer.index)) {
      if (!skill?.name) continue
      const existing = byName.get(skill.name)
      if (!existing || compareVersions(skill.version, existing.version) > 0) {
        byName.set(skill.name, {
          ...skill,
          nodeId: peer.id,
          nodeName: peer.name,
          private: skill.visibility === 'private',
          request: outgoingStateFor(core, peer.id, skill.name),
          downloaded: downloads.get(skill.name) || null,
        })
      }
    }
  }
  return [...byName.values()]
    .filter((skill) => !skill.downloaded || compareVersions(skill.downloaded.version, skill.version) < 0)
    .sort((a, b) => String(a.title || a.name).localeCompare(String(b.title || b.name), 'zh-Hans-CN'))
}

function skillsOverview(core) {
  return {
    root: skillRoot(core),
    cache: SKILL_CACHE,
    rootExists: existsSync(skillRoot(core)),
    candidates: skillCandidates(core),
    published: publishedSkills(core),
    downloads: skillDownloadsView(core),
    available: availableSkills(core),
  }
}

async function publishSkill(core, body = {}) {
  const name = skillKeyOf(body.name || '')
  const slug = slugOfSkillKey(name)
  if (!slug) throw httpError(400, '缺少技能 name')
  if (body.published === false) {
    delete core.published[name]
    savePublished(core)
    pruneSnapshots(SNAPSHOT_ROOT, name, 0)
    return { published: false, name }
  }
  const domain = listSkillDomains(skillRoot(core)).find((item) => item.slug === slug && !item.slugConflict)
  if (!domain) throw httpError(404, '共享根里没有这个技能，或它的 name 与别的领域重了')
  const version = String(body.version || domain.version || '').trim().replace(/^v/, '')
  if (!SKILL_VERSION.test(version)) throw httpError(400, '版本要写成 0.1.0 这样的三段')
  const manifest = buildManifest(domain.dir)
  if (manifest.totalBytes > core.config.maxPublishBytes) {
    throw httpError(413, `技能太大：${formatBytes(manifest.totalBytes)}，上限 ${formatBytes(core.config.maxPublishBytes)}`)
  }
  if (manifest.files.length > MAX_MANIFEST_FILES) {
    throw httpError(413, `文件太多：${manifest.files.length}，上限 ${MAX_MANIFEST_FILES}`)
  }
  const oversized = manifest.files.find((file) => Number(file.size) > MAX_FILE_BYTES)
  if (oversized) {
    throw httpError(413, `单个文件太大：${oversized.path}（${formatBytes(oversized.size)}，上限 ${formatBytes(MAX_FILE_BYTES)}）`)
  }
  const quick = quickSignature(domain.dir)
  let snapshot
  try {
    snapshot = writeSnapshot({ root: SNAPSHOT_ROOT, name, version, srcDir: domain.dir, files: manifest.files })
  } catch (error) {
    throw httpError(500, `发布技能失败：${error?.message || error}${fsHint(error)}`)
  }
  const previous = core.published[name]
  const notes = []
  if (previous) {
    if (compareVersions(version, previous.version) < 0) {
      notes.push(`这次发的 v${version} 比已发布的 v${previous.version} 旧：已下载的人不会降级`)
    } else if (version === previous.version && previous.digest !== snapshot.digest) {
      notes.push('同版本内容变了：已下载的人不会看到更新，要让他们拿到请先升 version')
    }
  }
  const badNames = manifest.files.filter((file) => isIllegalOnWindows(file.path)).map((file) => file.path).slice(0, 3)
  if (badNames.length) notes.push(`这些文件名 Windows 上不合法：${badNames.join('、')}`)
  // 技能的发布范围与插件同一套：公开 = 同网段可见；私有 = 只发给名单里的节点。
  // 重新发布没给范围时沿用上一次——不该因为一次重发把私有名单冲成公开。
  const visibility = String(body.visibility ?? previous?.visibility ?? 'public') === 'private' ? 'private' : 'public'
  const recipients = visibility === 'private'
    ? normalizePrivateRecipients(body.recipients ?? previous?.recipients, core)
    : []
  if (visibility === 'private') {
    const added = recipients.filter((id) => !(previous?.recipients || []).includes(id))
    const removed = (previous?.recipients || []).filter((id) => !recipients.includes(id))
    notes.push(`私有发布：只有名单里的 ${recipients.length} 个节点能看到；名单内下载与更新免申请码`)
    if (added.length) notes.push(`新加入 ${added.length} 人`)
    if (removed.length) notes.push(`移出 ${removed.length} 人`)
  }
  core.published[name] = {
    name,
    kind: 'skill',
    slug,
    version,
    title: domain.title,
    summary: domain.summary,
    description: domain.description,
    // 技能没有 package.json.author：署名取本机设置（发布时由人负责）。
    author: core.config.author,
    authorFrom: 'config',
    visibility,
    recipients,
    entries: [],
    rows: [],
    dir: domain.dir,
    snapshotDir: snapshot.dir,
    files: manifest.files,
    totalBytes: manifest.totalBytes,
    digest: snapshot.digest,
    quickSig: quick.sig,
    at: new Date().toISOString(),
  }
  savePublished(core)
  return {
    published: true,
    skill: { ...viewOfPublished(name, core.published[name]), recipients: privateRecipientViews(core, core.published[name]), drift: null },
    message: notes.join('；'),
  }
}

/**
 * 下载技能到技能库：和插件下载走同一套签名 / 清单 / 逐文件哈希，但**不 installBundle、不碰技能根**。
 * 下载完只写「技能记录」，面板告诉人目标路径。
 */
async function downloadSkillFromPeer(core, nodeId, name, version, applyId) {
  const peer = core.peers.get(String(nodeId))
  if (!peer) throw httpError(404, '这个节点不在线')
  const record = core.requests.outgoing[`${nodeId}:${applyId}`]
  if (!record || record.state !== 'authorized' || !(record.until > Date.now())) {
    throw httpError(403, '还没有拿到授权码，或授权已过期；先在鲸工里申请并填入对方发来的码')
  }
  if (record.name !== name) throw httpError(409, '授权与要下载的技能对不上')
  const index = await fetchIndex(core, nodeId)
  const skill = peerPublishedSkills(index).find((item) => item.name === name && item.version === version)
  if (!skill) throw httpError(404, '对端没有发布这个技能的这个版本')
  const authHeaders = { 'x-ct-apply': String(applyId) }
  const revokeLocalGrant = () => {
    if (record.state === 'expired' && !record.until && !record.trusted) return
    record.state = 'expired'
    record.until = 0
    record.trusted = false
    saveRequests(core)
  }
  const manifestRes = await signedGet(core, peer, `/v1/plugins/${encodeURIComponent(name)}/${encodeURIComponent(version)}/manifest`, authHeaders)
  if (manifestRes.status === 403) {
    revokeLocalGrant()
    throw httpError(403, isDevKey(name)
      ? '发布者不再把这条研发版共享给你（或已经撤下）；想要回来，让对方在「研发」里重新点你的名'
      : '对方取消了授权（或取消了你的信任访客身份）；点「重新申请」再来一次')
  }
  if (manifestRes.status !== 200) throw httpError(502, `清单读取失败（${manifestRes.status}${peerErrorText(manifestRes)}）`)
  let manifest
  try {
    manifest = JSON.parse(manifestRes.body.toString('utf8'))
  } catch {
    throw httpError(502, '清单不是 JSON')
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) throw httpError(502, '清单为空')
  if (manifest.files.length > MAX_MANIFEST_FILES) throw httpError(413, '文件数超过上限')
  const totalBytes = manifest.files.reduce((sum, file) => sum + (Number(file.size) || 0), 0)
  if (totalBytes > core.config.maxPublishBytes) throw httpError(413, '技能超过大小上限')

  const finalDir = join(SKILL_CACHE, safeSegment(nodeId), safeSegment(name), safeSegment(version))
  const workDir = `${finalDir}.下载中`
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(workDir, { recursive: true })
  try {
    for (const file of manifest.files) {
      const rel = String(file.path || '')
      if (!rel || rel.startsWith('/') || rel.includes('..') || rel.includes('\\')) throw httpError(400, `非法文件路径：${rel}`)
      if (Number(file.size) > MAX_FILE_BYTES) throw httpError(413, `单文件过大：${rel}`)
      const response = await signedGet(core, peer, `/v1/plugins/${encodeURIComponent(name)}/${encodeURIComponent(version)}/file?path=${encodeURIComponent(rel)}`, authHeaders)
      if (response.status === 403) {
        revokeLocalGrant()
        throw httpError(403, isDevKey(name)
          ? '发布者在中途收回了共享；下一个请求就是 403，想要回来让对方重新点你的名'
          : '对方取消了授权（或取消了你的信任访客身份）；点「重新申请」再来一次')
      }
      if (response.status !== 200) throw httpError(502, `下载失败 ${rel}（${response.status}${peerErrorText(response)}）`)
      const buffer = response.body
      if (buffer.length !== Number(file.size) || sha256hex(buffer) !== file.sha256) throw httpError(409, `校验失败：${rel}`)
      const dest = join(workDir, rel)
      if (!isInside(workDir, dest)) throw httpError(400, `路径越界：${rel}`)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, buffer)
    }
    if (!existsSync(join(workDir, 'SKILL.md'))) throw httpError(422, '这个技能包里没有 SKILL.md')
    rmSync(finalDir, { recursive: true, force: true })
    mkdirSync(dirname(finalDir), { recursive: true })
    renameSync(workDir, finalDir)
  } catch (error) {
    rmSync(workDir, { recursive: true, force: true })
    throw error
  }
  appendSkillRecord({
    name,
    slug: skill.slug || '',
    title: skill.title || name,
    version,
    nodeId: String(nodeId),
    nodeName: peer.name || String(nodeId),
    dir: finalDir,
    files: manifest.files.length,
    totalBytes,
  })
  record.version = version
  saveRequests(core)
  return {
    ok: true,
    dir: finalDir,
    message: `已下载到 ${finalDir}。技能不会自动生效：把整个目录挪到 ~/.dsh/skills/ 或挂载目录，再重跑该模式的 build.py。`,
  }
}

function newApplyId() {
  return randomBytes(8).toString('hex')
}

/** 去掉 0/O/1/I 这类易抄错的字符，6 位够用。 */
function newCode() {
  const bytes = randomBytes(CODE_LENGTH)
  let code = ''
  for (let index = 0; index < CODE_LENGTH; index += 1) code += CODE_ALPHABET[bytes[index] % CODE_ALPHABET.length]
  return code
}

function requestView(core, request, peerName) {
  // 授权过了 30 分钟就不再是「已授权」：面板照实说，别让人以为还能装。
  const state = request.state === 'authorized' && !(request.authorizedUntil > Date.now()) ? 'expired' : request.state
  const entry = core.published[request.name]
  return {
    applyId: request.applyId,
    name: request.name,
    kind: request.kind || entry?.kind || 'plugin',
    /** 实验版申请：审批卡上要标出来，别把半成品当正式包放行。 */
    channel: isDevKey(request.name) ? 'dev' : '',
    title: entry?.title || request.name,
    version: request.version,
    nodeId: request.nodeId,
    nodeName: peerName || request.nodeName || request.nodeId,
    at: request.at,
    state,
    trusted: !isDevKey(request.name) && state !== 'rejected' && state !== 'expired' && (Boolean(request.trusted) || isTrusted(core, request.nodeId)),
    code: state === 'coded' ? request.code : '',
    codeExpiresAt: request.codeExpiresAt || 0,
    authorizedUntil: request.authorizedUntil || 0,
    lastRedeem: request.lastRedeem || null,
    lastDownload: request.lastDownload || null,
  }
}

function outgoingView(record) {
  return {
    applyId: record.applyId,
    nodeId: record.nodeId,
    nodeName: record.nodeName || record.nodeId,
    name: record.name,
    version: record.version,
    at: record.at,
    state: record.state,
    until: record.until || 0,
    trusted: Boolean(record.trusted),
  }
}

/* ------------------------------------------------------------------ 身份 */

function loadIdentity(cfg) {
  try {
    const parsed = JSON.parse(readFileSync(IDENTITY_FILE, 'utf8'))
    if (parsed && parsed.privateKey) {
      const privateKey = createPrivateKey({ key: Buffer.from(parsed.privateKey, 'base64'), format: 'der', type: 'pkcs8' })
      const publicKey = publicKeyOf(privateKey)
      const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : cfg.displayName || hostname()
      return {
        id: idOf(publicKey),
        name,
        privateKey,
        publicKey,
        publicKeyB64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
      }
    }
  } catch {
    /* 首次运行或文件损坏：重建 */
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const name = cfg.displayName || hostname()
  const identity = {
    id: idOf(publicKey),
    name,
    privateKey,
    publicKey,
    publicKeyB64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  }
  try {
    atomicWrite(IDENTITY_FILE, JSON.stringify({
      privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
      name,
      createdAt: new Date().toISOString(),
    }, null, 2))
  } catch (error) {
    warn('写身份文件失败', error)
  }
  return identity
}

function renameIdentity(name) {
  const clean = String(name || '').trim().slice(0, 60)
  if (!clean) throw httpError(400, '名字不能为空')
  return clean
}

function saveIdentityName(core, name) {
  const clean = renameIdentity(name)
  core.identity.name = clean
  try {
    const parsed = JSON.parse(readFileSync(IDENTITY_FILE, 'utf8'))
    atomicWrite(IDENTITY_FILE, JSON.stringify({ ...parsed, name: clean }, null, 2))
  } catch (error) {
    warn('保存名字失败', error)
  }
  return { id: core.identity.id, name: clean }
}

/* ------------------------------------------------------------------ 发布 */

function loadPublished() {
  try {
    const parsed = JSON.parse(readFileSync(PUBLISHED_FILE, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function savePublished(core) {
  try {
    atomicWrite(PUBLISHED_FILE, JSON.stringify(core.published, null, 2))
  } catch (error) {
    warn('写发布清单失败', error)
  }
}

let profileDirCache = ''

/**
 * 本机 profile 目录。
 *
 * 优先环境变量（DSH 自己设的）；没有或指错时，扫 `~/.dsh/profiles/*`，挑声明了鲸工的那个 ——
 * 安装者可能用别的 profile 名（不是 desktop），照着默认值算会读错 package.json，
 * 表现是「插件都装不上 / 看不到自己」。
 */
function profileDir() {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR
  if (profileDirCache) return profileDirCache
  const profile = process.env.DSH_PROFILE || 'desktop'
  const direct = join(dshHomeDir(), 'profiles', profile)
  if (existsSync(join(direct, 'package.json'))) {
    profileDirCache = direct
    return direct
  }
  try {
    const root = join(dshHomeDir(), 'profiles')
    for (const name of readdirSync(root)) {
      const dir = join(root, name)
      try {
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
        if (pkg?.dependencies && Object.prototype.hasOwnProperty.call(pkg.dependencies, SELF_NAME)) {
          profileDirCache = dir
          return dir
        }
      } catch {
        /* 跳过读不了的 profile */
      }
    }
  } catch {
    /* 没有 profiles 目录就用默认值 */
  }
  // 找不到就别缓存：profile 可能在这次启动之后才建好。
  return direct
}

/** 本机某个包名对应的目录现在是什么状态：真实目录、软链（link: 装的）、还是没有。 */
/**
 * exports 是白名单：漏 "./package.json" 后，宿主用 require.resolve('<包名>/package.json')
 * 定位入口会 ERR_PACKAGE_PATH_NOT_EXPORTED，有的宿主 catch 后静默跳过 → 插件列表正常、客户端入口不加载。
 * 安装期统一补这一条（只加子路径，不动其它字段），不让发布者的遗漏变成装不上的插件。
 */
function ensurePackageJsonExport(dir) {
  const manifest = join(dir, 'package.json')
  try {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    const exported = pkg.exports
    if (!exported || typeof exported !== 'object' || Array.isArray(exported)) return false
    if (Object.prototype.hasOwnProperty.call(exported, './package.json')) return false
    pkg.exports = { './package.json': './package.json', ...exported }
    writeFileSync(manifest, `${JSON.stringify(pkg, null, 2)}\n`)
    return true
  } catch {
    return false
  }
}

function inspectLocalCopy(dir) {
  let stat
  try {
    stat = lstatSync(dir)
  } catch {
    return { exists: false, symlink: false, version: '' }
  }
  const symlink = stat.isSymbolicLink()
  if (!symlink && !stat.isDirectory()) return { exists: false, symlink: false, version: '' }
  let version = ''
  try {
    version = String(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version || '')
  } catch {
    /* 没有可读的 package.json 就当版本未知 */
  }
  return { exists: true, symlink, version }
}

async function candidateBundles(core) {
  const manager = core.manager
  if (!manager || typeof manager.listBundles !== 'function') return { available: false, reason: 'pluginManager 不可用', bundles: [] }
  let bundles = []
  try {
    bundles = await manager.listBundles()
  } catch (error) {
    return { available: false, reason: `读取插件清单失败：${error?.message || error}`, bundles: [] }
  }
  const dir = profileDir()
  const out = []
  const aliases = readAliases()
  const records = loadInstallRecords()
  for (const bundle of bundles) {
    if (!bundle || bundle.availability !== 'profile' || !bundle.installed) continue
    const source = String(bundle.source || '')
    let abs = ''
    if (source.startsWith('link:')) abs = source.slice(5)
    else if (dir) abs = join(dir, 'node_modules', bundle.name)
    if (!abs || !existsSync(join(abs, 'package.json'))) continue
    const record = records.get(bundle.name)
    // 研发目录必须先判：它曾放在发布目录里面，现在虽独立成单独目录，判据顺序不变。
    const dev = isOwnDir(abs, core.config.rndDirs)
    const own = !dev && isOwnDir(abs, core.config.ownDirs)
    let fromCloud = false
    let trial = false
    try {
      const recorded = Boolean(record?.dir) && sameDir(abs, record.dir)
      // 统一安装后副本落在 插件/<目录>/（与源码同一棵树）：先认安装记录，再认旧缓存路径，
      // 否则会被 ownDirs 误判成「我创建的」并可被再次发布。
      fromCloud = recorded || isInside(core.config.pluginCache, abs)
      // 从对端「实验版 / 预装版」装下来的：来源仍是鲸工，但通道在安装记录里，单独标出来。
      trial = fromCloud && (record?.channel === 'dev' || record?.channel === 'stage') && recorded
    } catch {
      fromCloud = false
      trial = false
    }
    const origin = dev ? 'dev' : fromCloud ? 'plugintools' : own ? 'own' : 'other'
    const meta = readBundleMeta(abs)
    const alias = aliases[bundle.name] || {}
    const title = alias.title || pickLocalized(bundle.meta?.title) || meta.title || bundle.name
    const summary = alias.summary || pickLocalized(bundle.meta?.description) || meta.description || bundle.description || ''
    out.push({
      name: bundle.name,
      version: bundle.version || '',
      /** link: 进 profile 的本机源码目录：能发布，只是要看在不在发布目录下。 */
      localSource: source.startsWith('link:'),
      title,
      summary,
      description: bundle.description || summary,
      entries: readEntryKeys(abs),
      rows: (bundle.rows || []).map((row) => row.rowId),
      dir: abs,
      origin,
      channel: dev || trial ? 'dev' : '',
      // 作者只认包里的声明；装来的用发布者登记的作者兜底。本机配置的作者不参与显示。
      author: fromCloud ? (record?.publisherAuthor || readPackageAuthor(abs)) : readPackageAuthor(abs),
      authorFrom: fromCloud && record?.publisherAuthor ? 'publisher' : 'package',
      installedFrom: fromCloud && record
        ? { nodeId: record.nodeId, nodeName: core.peers.get(record.nodeId)?.name || record.nodeId, version: record.version, at: record.at }
        : null,
      published: Boolean(core.published[bundle.name]),
      enabled: bundle.enabled !== false,
      removable: bundle.removable !== false,
      readOnlyReason: bundle.readOnlyReason || '',
      self: bundle.name === SELF_NAME,
    })
  }

  // 手工拷进 node_modules 的包：listBundles 不认（没写进 profile 依赖），但它真在磁盘上、
  // 也可能正被加载。不收录的话，鲸工会把它当「没装」继续提醒安装，而安装又会撞目录。
  const added = new Set(out.map((item) => item.name))
  // DSH 随应用发布的官方包（listBundles 标 availability === 'installation'）不是「手工拷进来的插件」。
  const shipped = new Set((bundles || []).filter((item) => item?.availability === 'installation').map((item) => item.name))
  const disabled = loadDisabled()
  for (const local of scanInstalledBundles(dir)) {
    if (added.has(local.name)) continue
    if (shipped.has(local.name) || local.name.startsWith('@deepseek-ai/')) continue
    // 手工包的「停用」= 从 profile 选择里拿掉，它就不再是 selected；靠停用名单把它留在面板上。
    if (!local.selected && !disabled.has(local.name)) continue
    added.add(local.name)
    const found = records.get(local.name)
    let record = null
    try {
      if (found?.dir && sameDir(found.dir, local.dir)) record = found
    } catch {
      record = null
    }
    const meta = readBundleMeta(local.dir)
    const alias = aliases[local.name] || {}
    const title = alias.title || meta.title || local.name
    const summary = alias.summary || meta.description || ''
    const dev = isOwnDir(local.dir, core.config.rndDirs)
    out.push({
      name: local.name,
      version: local.version,
      title,
      summary,
      description: summary,
      entries: readEntryKeys(local.dir),
      rows: [],
      dir: local.dir,
      localSource: false,
      origin: dev ? 'dev' : record ? 'plugintools' : 'other',
      channel: dev || record?.channel === 'dev' ? 'dev' : '',
      author: record?.publisherAuthor || readPackageAuthor(local.dir),
      authorFrom: record?.publisherAuthor ? 'publisher' : 'package',
      installedFrom: record
        ? { nodeId: record.nodeId, nodeName: core.peers.get(record.nodeId)?.name || record.nodeId, version: record.version, at: record.at }
        : null,
      published: Boolean(core.published[local.name]),
      undeclared: true,
      enabled: local.selected && !disabled.has(local.name),
      removable: true,
      readOnlyReason: '',
      self: local.name === SELF_NAME,
    })
  }
  return { available: true, reason: '', bundles: out }
}

/** 停用 / 启用：交给 pluginManager 改 profile 的选择，鲸工不自己写 package.json。 */
async function setBundleState(core, name, enabled) {
  const key = String(name || '').trim()
  if (!key) throw httpError(400, '缺少包名')
  const manager = core.manager
  if (!manager || typeof manager.setBundleEnabled !== 'function') throw httpError(503, 'pluginManager 不可用，停用/启用只能去 DSH 插件页')
  if (key === SELF_NAME && !enabled) throw httpError(400, '不能在鲸工自己的面板里停用鲸工；要停用请去 DSH 插件页')
  const candidates = await candidateBundles(core)
  if (!candidates.available) throw httpError(503, candidates.reason)
  const bundle = candidates.bundles.find((item) => item.name === key)
  if (!bundle) throw httpError(404, '本机 profile 里没有这个插件')
  let result = {}
  try {
    result = await manager.setBundleEnabled(key, Boolean(enabled)) || {}
  } catch (error) {
    throw httpError(502, `停用失败：${error?.message || error}`)
  }
  // 手工拷进来的包没有 profile 依赖记录，取消选择后就查不到它了，用停用名单留住。
  if (bundle.undeclared) {
    const disabled = loadDisabled()
    if (enabled) disabled.delete(key)
    else disabled.add(key)
    saveDisabled(disabled)
  }
  const application = result.application || 'applied'
  return {
    ok: application !== 'failed' && application !== 'cancelled',
    application,
    enabled: Boolean(enabled),
    name: key,
    message: application === 'failed'
      ? '停用/启用没有生效，去 DSH 插件页看具体报错'
      : enabled ? `已启用 ${bundle.title || key}` : `已停用 ${bundle.title || key}`,
  }
}

/** 卸载：正规包走 pluginManager.removeBundle；手工包先取消选择，再把目录挪进备份（可恢复）。 */
async function removeBundleFromProfile(core, name) {
  const key = String(name || '').trim()
  if (!key) throw httpError(400, '缺少包名')
  if (key === SELF_NAME) throw httpError(400, '不能卸掉正在用的鲸工；要卸请去 DSH 插件页')
  const manager = core.manager
  if (!manager) throw httpError(503, 'pluginManager 不可用，卸载只能去 DSH 插件页')
  const candidates = await candidateBundles(core)
  if (!candidates.available) throw httpError(503, candidates.reason)
  const bundle = candidates.bundles.find((item) => item.name === key)
  if (!bundle) throw httpError(404, '本机 profile 里没有这个插件')
  if (bundle.readOnlyReason) throw httpError(403, 'DSH 不允许卸这个包（管理必需）')
  if (!bundle.removable) throw httpError(403, '这个包不是卸得掉的那种（安装自带或管理必需）')
  /** 从鲸工装的正式包：卸掉之后告诉发布者一声，别让「已安装终端」一直挂着。 */
  const uninstalled = () => {
    if (bundle.channel || !bundle.installedFrom?.nodeId) return
    void reportReceipt(core, bundle.installedFrom.nodeId, key, bundle.version, 'removed')
  }

  // 卸了就别再挂在发布列表上，免得同网段的人还能看到一个已经不存在的包。
  if (core.published[key]) {
    delete core.published[key]
    savePublished(core)
  }
  // 实验版同理：包都没了，还挂在索引里就成了幽灵。
  const devKey = isDevKey(key) ? key : devKeyOf(key)
  if (core.published[devKey]) {
    delete core.published[devKey]
    savePublished(core)
    pruneSnapshots(SNAPSHOT_ROOT, devKey, 0)
  }

  if (bundle.undeclared) {
    if (bundle.enabled && typeof manager.setBundleEnabled === 'function') {
      try {
        await manager.setBundleEnabled(key, false)
      } catch (error) {
        throw httpError(502, `取消加载失败：${error?.message || error}`)
      }
    }
    const backup = join(profileDir(), '.plugintools-backup', `uninstall-${safeSegment(key)}-${Date.now()}`)
    try {
      mkdirSync(dirname(backup), { recursive: true, mode: 0o700 })
      renameSync(bundle.dir, backup)
    } catch (error) {
      throw httpError(502, `挪走目录失败：${error?.message || error}（目录还在 ${bundle.dir}）`)
    }
    const disabled = loadDisabled()
    disabled.delete(key)
    saveDisabled(disabled)
    uninstalled()
    return {
      ok: true,
      removed: true,
      backup,
      message: `已卸载 ${bundle.title || key}：目录挪到了 ${backup}，重启 DSH 后彻底消失`,
    }
  }

  if (typeof manager.removeBundle !== 'function') throw httpError(503, 'pluginManager 不支持卸载')
  let result = {}
  try {
    result = await manager.removeBundle(key) || {}
  } catch (error) {
    throw httpError(502, `卸载失败：${error?.message || error}`)
  }
  const application = result.application || 'applied'
  if (application !== 'failed' && application !== 'cancelled') uninstalled()
  return {
    ok: application !== 'failed' && application !== 'cancelled',
    application,
    removed: true,
    name: key,
    message: application === 'failed'
      ? '卸载没有完成，去 DSH 插件页看具体报错'
      : application === 'restart-required'
        ? `已卸载，重启 DSH 后彻底消失`
        : `已卸载 ${bundle.title || key}`,
  }
}

async function setPublished(core, name, on, options = {}) {
  const key = String(name || '').trim()
  if (!key) throw httpError(400, '缺少包名')
  if (!on) {
    delete core.published[key]
    savePublished(core)
    pruneSnapshots(SNAPSHOT_ROOT, key, 0)
    return { published: false, name: key }
  }
  const candidates = await candidateBundles(core)
  if (!candidates.available) throw httpError(503, candidates.reason)
  const bundle = candidates.bundles.find((item) => item.name === key)
  if (!bundle) throw httpError(404, '本机 profile 里没有这个可发布的插件')
  if (bundle.origin === 'dev') {
    throw httpError(403, '研发目录里的包不能正式发布：要么「转正」（把目录挪进发布目录），要么发一条实验版给同事试')
  }
  if (bundle.origin !== 'own') throw httpError(403, '只能发布自己创建的插件；从鲸工下载的包请到发布者那里更新')
  const previous = core.published[key]
  // 可见性跟着这一次的勾选走；没给就沿用上一次（重新发布不该把人从私有改成公开）。
  const visibility = String(options.visibility ?? previous?.visibility ?? 'public') === 'private' ? 'private' : 'public'
  const recipients = visibility === 'private'
    ? normalizePrivateRecipients(options.recipients ?? previous?.recipients, core)
    : []
  const manifest = manifestForPublish(core, bundle.dir, '包')
  // 包名以 profile 依赖为准；package.json 写错名会在对端装成另一个包。
  let declared = ''
  try {
    declared = String(JSON.parse(readFileSync(join(bundle.dir, 'package.json'), 'utf8')).name || '')
  } catch (error) {
    throw httpError(422, `读不了 ${key} 的 package.json：${error?.message || error}`)
  }
  if (declared && declared !== key) throw httpError(409, `package.json 的 name（${declared}）与包名（${key}）不一致，先改一致再发布`)
  // 发布 = 存一份字节快照，之后数据面只从快照供文件：再改源码也不影响别人装。
  let snapshot
  try {
    snapshot = writeSnapshot({
      root: SNAPSHOT_ROOT,
      name: key,
      version: bundle.version,
      srcDir: bundle.dir,
      files: manifest.files,
    })
  } catch (error) {
    throw httpError(500, `发布失败：${error?.message || error}${fsHint(error)}`)
  }
  const notes = []
  if (previous) {
    if (compareVersions(bundle.version, previous.version) < 0) {
      notes.push(`这次发的 v${bundle.version} 比已发布的 v${previous.version} 旧：已安装的人不会降级`)
    } else if (bundle.version === previous.version && previous.digest !== snapshot.digest) {
      notes.push('同版本内容变了：已安装的人不会看到更新，要让他们拿到请先升 version')
    }
  }
  const badNames = manifest.files.filter((file) => isIllegalOnWindows(file.path)).map((file) => file.path).slice(0, 3)
  if (badNames.length) {
    notes.push(`这些文件名 Windows 上不合法：${badNames.join('、')}（macOS/Linux 能装，Windows 端会失败）`)
  }
  if (visibility === 'private') {
    const added = recipients.filter((id) => !(previous?.recipients || []).includes(id))
    const removed = (previous?.recipients || []).filter((id) => !recipients.includes(id))
    notes.push(`私有发布：只有名单里的 ${recipients.length} 个节点能看到；名单内安装 / 更新免申请码`)
    if (added.length) notes.push(`新加入 ${added.length} 人`)
    if (removed.length) notes.push(`移出 ${removed.length} 人`)
  }

  core.published[key] = {
    name: key,
    kind: 'plugin',
    slug: '',
    version: bundle.version,
    title: bundle.title || key,
    summary: bundle.summary || bundle.description || '',
    description: bundle.description || bundle.summary || '',
    // 发布署名：包自己写了就照包的（不冒名、也不改写别人的作品）；没写才用本机配置兜底。
    author: readPackageAuthor(bundle.dir) || core.config.author,
    authorFrom: readPackageAuthor(bundle.dir) ? 'package' : 'config',
    visibility,
    recipients,
    entries: Array.isArray(bundle.entries) ? bundle.entries : [],
    rows: bundle.rows,
    dir: bundle.dir,
    snapshotDir: snapshot.dir,
    digest: snapshot.digest,
    files: manifest.files,
    totalBytes: manifest.totalBytes,
    at: new Date().toISOString(),
  }
  savePublished(core)
  pruneSnapshots(SNAPSHOT_ROOT, key, 3, snapshot.dir)
  return { published: true, plugin: viewOfPublished(key, core.published[key]), message: notes.join('；') }
}

/** 发布前的四道校验（与安装端同一组上限）：发布时放过去、对端装的时候才炸，是最难查的一类问题。 */
function manifestForPublish(core, dir, label) {
  const manifest = buildManifest(dir)
  if (manifest.totalBytes > core.config.maxPublishBytes) {
    throw httpError(413, `${label}太大：${formatBytes(manifest.totalBytes)}，上限 ${formatBytes(core.config.maxPublishBytes)}`)
  }
  if (manifest.files.length > MAX_MANIFEST_FILES) {
    throw httpError(413, `文件太多：${manifest.files.length}，上限 ${MAX_MANIFEST_FILES}`)
  }
  const oversized = manifest.files.find((file) => Number(file.size) > MAX_FILE_BYTES)
  if (oversized) {
    throw httpError(413, `单个文件太大：${oversized.path}（${formatBytes(oversized.size)}，上限 ${formatBytes(MAX_FILE_BYTES)}）`)
  }
  return manifest
}

/**
 * 扫研发目录：**不依赖「装没装」**。
 * 研发中的包常常还没进 profile，面板要先把它们列出来，人才能一键装进本机看效果。
 * 只读 package.json 与入口，不哈希整包（面板每 10 秒轮询一次）。
 */
function scanDevBundles(core) {
  const roots = Array.isArray(core.config.rndDirs) ? core.config.rndDirs : []
  const aliases = readAliases()
  const out = []
  const seen = new Set()
  for (const root of roots) {
    if (!existsSync(root)) continue
    let entries = []
    try {
      entries = readdirSync(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const dir = join(root, entry.name)
      let pkg
      try {
        pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      } catch {
        continue
      }
      const name = String(pkg?.name || '').trim()
      if (!name || seen.has(name)) continue
      seen.add(name)
      const meta = readBundleMeta(dir)
      const alias = aliases[name] || {}
      out.push({
        name,
        version: String(pkg.version || ''),
        dir,
        title: alias.title || meta.title || name,
        summary: alias.summary || meta.description || String(pkg.description || ''),
        entries: readEntryKeys(dir),
        rows: [],
        bundle: Boolean(pkg?.dsh?.bundle?.patch),
      })
    }
  }
  return out.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-Hans-CN'))
}

/**
 * 实验版只发给点名的人：收件人名单是唯一的可见判据，也是授权判据（点名 = 点头）。
 * 名单存在发布条目里；取消点名 = 下一条 index 就看不见、正在下载的下一个请求就 403。
 */
function experimentSharedWith(entry, peerId) {
  return Boolean(peerId) && Array.isArray(entry?.recipients) && entry.recipients.includes(peerId)
}

/** 点名即授权：不走「申请 → 发码」，但每次申请都刷新窗口，跟信任访客同一个时长。 */
function grantToRecipient(item) {
  item.state = 'authorized'
  item.authorizedUntil = Date.now() + TRUST_TTL_MS
  item.code = ''
  item.codeExpiresAt = 0
  item.trusted = false
  item.shared = true
}

/** 收件人名单：只收本机之外的节点 ID；空名单直接拒绝——不点名就自己装，不用发。 */
function normalizeRecipients(value, core) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\s,，]+/)
  const out = []
  for (const raw of list) {
    const id = String(raw || '').trim()
    if (!id || id === core.identity.id) continue
    if (!/^[A-Za-z0-9]{4,32}$/.test(id)) throw httpError(400, `节点 ID 不合法：${id}`)
    if (!out.includes(id)) out.push(id)
  }
  if (!out.length) throw httpError(400, '实验版要指名接收人：一个都不选就只是自己装，不用发实验版')
  if (out.length > 20) throw httpError(400, '实验版一次最多点名 20 人')
  return out
}

/**
 * 私有发布：正式插件的一种可见性。
 *
 * 和实验版的区别只有一条：它还是正式版本线（升版本、可更新），只是 index 里
 * 单开 `privatePlugins` 数组、只发给名单里的节点——名单外连存在都看不到。
 * 名单同时是授权判据：点名 = 点头，安装与更新都不用再申请、填码。
 */
function isPrivateEntry(entry) {
  return entry?.visibility === 'private'
}

function privateSharedWith(entry, peerId) {
  if (!peerId || !isPrivateEntry(entry) || !Array.isArray(entry.recipients)) return false
  const target = String(peerId).toUpperCase()
  return entry.recipients.some((id) => String(id).toUpperCase() === target)
}

/** 私有名单：只收本机之外的节点 ID；空名单直接拒绝——不点名就选公开。 */
function normalizePrivateRecipients(value, core) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\s,，]+/)
  const out = []
  for (const raw of list) {
    const id = String(raw || '').trim().toUpperCase()
    if (!id || id === String(core.identity.id).toUpperCase()) continue
    if (!/^[A-Za-z0-9]{4,32}$/.test(id)) throw httpError(400, `节点 ID 不合法：${id}`)
    if (!out.includes(id)) out.push(id)
  }
  if (!out.length) throw httpError(400, '私有发布要至少选一个接收人；谁都不选就选「公开」')
  if (out.length > 50) throw httpError(400, '私有名单一次最多 50 人')
  return out
}

/**
 * 发布 / 更新一条实验版：键是 `dev:<包名>`，快照与正式发布同一套。
 * 研发期不要求升版本——更新判据走内容摘要（digest），重新发一次对端就能看到。
 */
/** 项目：发起人是登记处；成员发布时带同一个 project（从发起人的研发版里读出来）。 */
function normalizeProject(body, core) {
  const owner = String(body.ownerId || core.identity.id).trim()
  if (!/^[A-Za-z0-9]{4,32}$/.test(owner)) throw httpError(400, '项目发起人的节点 ID 不合法')
  const ownerName = String(body.ownerName || (owner === core.identity.id ? core.identity.name : owner)).slice(0, 60)
  const title = String(body.title || '').slice(0, 80)
  const raw = Array.isArray(body.members) ? body.members : []
  const members = []
  for (const value of raw) {
    const id = String(value || '').trim()
    if (!id || id === owner) continue
    if (!/^[A-Za-z0-9]{4,32}$/.test(id)) throw httpError(400, `成员节点 ID 不合法：${id}`)
    if (!members.includes(id)) members.push(id)
  }
  return { owner, ownerName, title, members }
}

async function publishExperiment(core, body = {}) {
  const name = String(body.name || '').trim()
  if (!name) throw httpError(400, '缺少包名')
  const key = devKeyOf(name)
  if (body.published === false) {
    delete core.published[key]
    savePublished(core)
    pruneSnapshots(SNAPSHOT_ROOT, key, 0)
    return { published: false, name: key }
  }
  const dev = scanDevBundles(core).find((item) => item.name === name)
  if (!dev) throw httpError(404, '研发目录里没有这个插件（先看设置里的研发目录）')
  if (!dev.bundle) throw httpError(422, '这个包缺 dsh.bundle.patch，DSH 装不了；先在 package.json 里补上')
  // 研发是项目制：更新发给项目成员；单人的调试直接装研发实例，不往局域网上发。
  const project = normalizeProject(body, core)
  const recipients = projectParticipants(project).filter((id) => id && id !== core.identity.id)
  if (!recipients.length) throw httpError(400, '先邀请至少一个成员：单人调试直接装进研发实例，不用发更新')
  const note = String(body.note || '').trim().slice(0, 200)
  const manifest = manifestForPublish(core, dev.dir, '研发版')
  const quick = quickSignature(dev.dir)
  let snapshot
  try {
    snapshot = writeSnapshot({ root: SNAPSHOT_ROOT, name: key, version: dev.version || '0.0.0', srcDir: dev.dir, files: manifest.files })
  } catch (error) {
    throw httpError(500, `发布更新失败：${error?.message || error}${fsHint(error)}`)
  }
  const previous = core.published[key]
  const author = readPackageAuthor(dev.dir)
  core.published[key] = {
    name: key,
    baseName: name,
    channel: 'dev',
    kind: 'plugin',
    slug: '',
    version: dev.version || '0.0.0',
    title: dev.title || name,
    summary: dev.summary || '',
    description: dev.summary || '',
    author: author || core.config.author,
    authorFrom: author ? 'package' : 'config',
    by: core.identity.name,
    project,
    note,
    entries: Array.isArray(dev.entries) ? dev.entries : [],
    rows: [],
    dir: dev.dir,
    snapshotDir: snapshot.dir,
    digest: snapshot.digest,
    quickSig: quick.sig,
    files: manifest.files,
    totalBytes: manifest.totalBytes,
    recipients,
    at: new Date().toISOString(),
  }
  savePublished(core)
  pruneSnapshots(SNAPSHOT_ROOT, key, 3, snapshot.dir)
  const added = recipients.filter((id) => !(previous?.recipients || []).includes(id))
  const removed = (previous?.recipients || []).filter((id) => !recipients.includes(id))
  const notes = []
  if (previous && previous.digest === snapshot.digest) notes.push('内容没变：成员不会看到更新（改了文件再发一次）')
  if (added.length) notes.push(`新加入 ${added.length} 人`)
  if (removed.length) notes.push(`移出 ${removed.length} 人`)
  notes.push(`已发给 ${recipients.length} 位项目成员`)
  return { published: true, experiment: viewOfPublished(key, core.published[key]), message: notes.join('；') }
}

/** 定预装版（只有发起人）：把选中的那条更新落成发起人节点上的一份自包含快照。 */
async function publishStaging(core, body = {}) {
  const name = String(body.name || '').trim()
  if (!name) throw httpError(400, '缺少包名')
  const devEntry = core.published[devKeyOf(name)]
  const project = projectOfEntry(devEntry)
  if (!project) throw httpError(400, '先发一条带成员的研发版，再定预装版')
  if (project.owner !== core.identity.id) throw httpError(403, '只有发起人能定预装版')
  const sourceNodeId = String(body.sourceNodeId || core.identity.id).trim()
  const sourceVersion = String(body.version || '').trim()
  const note = String(body.note || '').trim().slice(0, 200)
  let dir = ''
  let sourceInfo = null
  if (sourceNodeId === core.identity.id) {
    const dev = scanDevBundles(core).find((item) => item.name === name)
    if (!dev) throw httpError(404, '研发目录里没有这个插件')
    dir = dev.dir
    sourceInfo = { nodeId: core.identity.id, nodeName: core.identity.name, version: dev.version || '', digest: '', author: core.identity.name }
  } else {
    const state = outgoingStateFor(core, sourceNodeId, name)
    const applied = state.state === 'authorized' && state.applyId
      ? { applyId: state.applyId }
      : await applyToPeer(core, sourceNodeId, name, sourceVersion)
    const fetched = await installFromPeer(core, sourceNodeId, name, sourceVersion, applied.applyId, 'dev', { fetchOnly: true })
    dir = fetched.dir
    sourceInfo = {
      nodeId: sourceNodeId,
      nodeName: core.peers.get(sourceNodeId)?.name || sourceNodeId,
      version: sourceVersion,
      digest: fetched.digest || '',
      author: core.peers.get(sourceNodeId)?.name || sourceNodeId,
    }
  }
  const manifest = manifestForPublish(core, dir, '预装版')
  const quick = quickSignature(dir)
  const version = sourceVersion || '0.0.0'
  const key = stageKeyOf(name)
  let snapshot
  try {
    snapshot = writeSnapshot({ root: SNAPSHOT_ROOT, name: key, version, srcDir: dir, files: manifest.files })
  } catch (error) {
    throw httpError(500, `定预装版失败：${error?.message || error}${fsHint(error)}`)
  }
  const recipients = projectParticipants(project).filter((id) => id && id !== core.identity.id)
  core.published[key] = {
    name: key,
    baseName: name,
    channel: 'stage',
    kind: 'plugin',
    slug: '',
    version,
    title: devEntry?.title || name,
    summary: devEntry?.summary || '',
    description: devEntry?.description || devEntry?.summary || '',
    author: devEntry?.author || core.config.author,
    authorFrom: devEntry?.authorFrom || 'config',
    by: core.identity.name,
    project,
    note,
    source: sourceInfo,
    entries: Array.isArray(devEntry?.entries) ? devEntry.entries : [],
    rows: [],
    dir,
    snapshotDir: snapshot.dir,
    digest: snapshot.digest,
    quickSig: quick.sig,
    files: manifest.files,
    totalBytes: manifest.totalBytes,
    recipients,
    at: new Date().toISOString(),
  }
  savePublished(core)
  pruneSnapshots(SNAPSHOT_ROOT, key, 3, snapshot.dir)
  return { published: true, staging: viewOfPublished(key, core.published[key]), message: `已定为预装版：${recipients.length} 位成员可以自愿顶掉正式版试用` }
}

function removeStaging(core, name) {
  const key = stageKeyOf(name)
  if (!core.published[key]) throw httpError(404, '没有这条预装版')
  const project = projectOfEntry(core.published[key])
  if (project?.owner !== core.identity.id) throw httpError(403, '只有发起人能撤下预装版')
  delete core.published[key]
  savePublished(core)
  pruneSnapshots(SNAPSHOT_ROOT, key, 0)
  return { removed: true, message: '预装版已撤下（已经装过的人不受影响）' }
}

/** 转正（只有发起人）：预装版的字节直接落成正式发布，版本号必须更高。 */
function releaseStaging(core, body = {}) {
  const name = String(body.name || '').trim()
  const version = String(body.version || '').trim().replace(/^v/, '')
  if (!name) throw httpError(400, '缺少包名')
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw httpError(400, '正式版本号要写成 1.2.3 这样的三段')
  const key = stageKeyOf(name)
  const entry = core.published[key]
  if (!entry) throw httpError(404, '没有这条预装版')
  const project = projectOfEntry(entry)
  if (project?.owner !== core.identity.id) throw httpError(403, '只有发起人能把预装版转为正式版')
  const previous = core.published[name]
  if (previous && compareVersions(version, previous.version) <= 0) {
    throw httpError(409, `正式线已经发到 v${previous.version}，转正版本要高于它（否则对端不会更新）`)
  }
  core.published[name] = {
    name,
    kind: 'plugin',
    slug: '',
    version,
    title: entry.title || name,
    summary: entry.summary || '',
    description: entry.description || entry.summary || '',
    author: entry.author || core.config.author,
    authorFrom: entry.authorFrom || 'config',
    entries: entry.entries || [],
    rows: [],
    dir: entry.dir,
    snapshotDir: entry.snapshotDir,
    digest: entry.digest,
    files: entry.files,
    totalBytes: entry.totalBytes,
    at: new Date().toISOString(),
  }
  delete core.published[key]
  savePublished(core)
  return {
    published: true,
    plugin: viewOfPublished(name, core.published[name]),
    message: `预装版已转为正式版 v${version}：同网段的人现在能看到更新；已装预装版的人可换回正式版`,
  }
}

/** 启动时扫一遍：以前发布过、后来目录被挪进研发目录的包，自动下架——否则快照还挂在对端索引里。 */
function retireDevPublished(core) {
  let changed = false
  for (const [name, entry] of Object.entries(core.published)) {
    if (!entry?.dir || isDevKey(name)) continue
    try {
      if (!isOwnDir(entry.dir, core.config.rndDirs)) continue
    } catch {
      continue
    }
    delete core.published[name]
    pruneSnapshots(SNAPSHOT_ROOT, name, 0)
    changed = true
    warn(`发布记录 ${name} 的目录已在研发目录里，已自动下架（研发版要发就发实验版）`)
  }
  if (changed) savePublished(core)
}

/**
 * 早期发布记录只有清单哈希、没有字节副本，数据面读的是实时目录。
 * 启动时对「源码与清单仍一致」的包补一份快照；内容已经变了的包不补，
 * 留给「我发布的」列的「本地已改动」提示，由人决定要不要重新发布。
 */
function migratePublishedSnapshots(core) {
  let changed = false
  for (const [name, entry] of Object.entries(core.published)) {
    if (!entry || entry.snapshotDir) continue
    let manifest
    try {
      manifest = buildManifest(entry.dir)
    } catch (error) {
      warn(`补发快照前读目录失败 ${name}`, error)
      continue
    }
    const cached = Array.isArray(entry.files) ? entry.files : []
    const same = manifest.files.length === cached.length
      && manifest.totalBytes === entry.totalBytes
      && manifest.files.every((file, index) => cached[index]?.path === file.path && cached[index]?.sha256 === file.sha256)
    if (!same) continue
    try {
      const snapshot = writeSnapshot({ root: SNAPSHOT_ROOT, name, version: entry.version, srcDir: entry.dir, files: manifest.files })
      entry.snapshotDir = snapshot.dir
      entry.digest = snapshot.digest
      changed = true
      pruneSnapshots(SNAPSHOT_ROOT, name, 3, snapshot.dir)
    } catch (error) {
      warn(`补发快照失败 ${name}`, error)
    }
  }
  if (changed) savePublished(core)
}

/**
 * 早期发布记录里的作者取自本机配置：别人的包被重新发布时会被署成发布者。
 * 启动时按快照里的 package.json 校正一次；快照没有作者就保留原值（那本来就是发布者兜底的署名）。
 */
function migratePublishedAuthors(core) {
  let changed = false
  for (const [name, entry] of Object.entries(core.published)) {
    if (!entry) continue
    const dir = entry.snapshotDir || entry.dir
    if (!dir) continue
    let author = ''
    try {
      author = readPackageAuthor(dir)
    } catch {
      author = ''
    }
    if (!author) continue
    if (entry.author !== author) {
      entry.author = author
      entry.authorFrom = 'package'
      changed = true
    } else if (entry.authorFrom !== 'package') {
      entry.authorFrom = 'package'
      changed = true
    }
  }
  if (changed) savePublished(core)
}

function viewOfPublished(name, entry) {
  return {
    name,
    kind: entry?.kind === 'skill' ? 'skill' : 'plugin',
    /** 正式线为空；实验版是 'dev'。对端按它分数组、按它换安装按钮。 */
    channel: entry?.channel === 'dev' ? 'dev' : entry?.channel === 'stage' ? 'stage' : '',
    /** 正式包：public / private；研发线与预装版为空（它们只按项目名单发）。 */
    visibility: entry?.channel ? '' : (entry?.visibility === 'private' ? 'private' : 'public'),
    baseName: entry?.baseName || slugOfDevKey(name),
    slug: entry?.slug || '',
    version: entry?.version || '',
    title: entry?.title || name,
    summary: entry?.summary || entry?.description || '',
    description: entry?.description || '',
    author: entry?.author || '',
    authorFrom: entry?.authorFrom || '',
    /** 实验版按内容摘要判更新；正式线仍按版本，这里只在 dev 上有意义。 */
    digest: entry?.channel === 'dev' || entry?.channel === 'stage' ? (entry?.digest || '') : '',
    project: projectOfEntry(entry),
    note: entry?.note || '',
    source: entry?.source || null,
    entries: Array.isArray(entry?.entries) ? entry.entries : [],
    rows: Array.isArray(entry?.rows) ? entry.rows : [],
    files: Array.isArray(entry?.files) ? entry.files.length : 0,
    totalBytes: Number(entry?.totalBytes) || 0,
    at: entry?.at || '',
  }
}

function indexView(core, peerId) {
  const assets = Object.entries(core.published).map(([name, entry]) => viewOfPublished(name, entry))
  return {
    protocol: PROTOCOL,
    node: { id: core.identity.id, name: core.identity.name, port: core.dataPort || core.config.dataPort, at: Date.now() },
    // plugins 保持只放正式插件：旧客户端只读这个字段，技能或实验版混进去会被它们当正式插件「安装」。
    plugins: assets.filter((asset) => asset.kind !== 'skill' && asset.channel !== 'dev' && asset.visibility !== 'private'),
    /**
     * 私有发布：只发给名单里的节点，名单外连这个数组都是空的。
     * 单开数组而不是混进 plugins，是为了让老客户端「完全看不见」，而不是看见后被服务端拒绝。
     */
    privatePlugins: assets.filter((asset) => asset.kind === 'plugin' && !asset.channel
      && asset.visibility === 'private' && privateSharedWith(core.published[asset.name], peerId)),
    // 实验版另开数组，而且只发给点名的人：名单之外的人连它存在都看不到。
    experiments: core.config.showExperiments === false
      ? []
      : assets.filter((asset) => asset.kind === 'plugin' && asset.channel === 'dev'
        && experimentSharedWith(core.published[asset.name], peerId)),
    // 预装版：发起人定下来的一版，只发给项目成员。
    staging: core.config.showExperiments === false
      ? []
      : assets.filter((asset) => asset.kind === 'plugin' && asset.channel === 'stage'
        && experimentSharedWith(core.published[asset.name], peerId)),
    /**
     * 技能沿用同一套可见性：公开的技能放 `skills`，私有的单开 `privateSkills` 只发名单内节点。
     * 老客户端只读 `skills`，看不见私有技能（不会误下载），也不会因为多出一个数组而报错。
     */
    skills: assets.filter((asset) => asset.kind === 'skill' && asset.visibility !== 'private'),
    privateSkills: assets.filter((asset) => asset.kind === 'skill' && !asset.channel
      && asset.visibility === 'private' && privateSharedWith(core.published[asset.name], peerId)),
    /**
     * 只发给请求者本人的授权：对端拿到后能把「申请中」自动翻成「可安装」。
     * 没带请求者（理论上不会）就返回空数组，不影响老客户端。
     */
    grants: peerId ? grantsFor(core, peerId) : [],
  }
}

/* ------------------------------------------------------------------ 签名与数据面 */

/**
 * 签名头。带 body 时（且对方宣告支持 body-sig）连请求体哈希一起签：
 * 局域网是明文 HTTP，不签 body 的话，POST 的 {name}/{code} 可以被中途改掉。
 */
function signHeaders(core, method, path, body) {
  const timestamp = String(Date.now())
  const nonce = randomBytes(8).toString('hex')
  const bodyHash = body && body.length ? sha256hex(body) : ''
  const payload = signaturePayload(core.identity.id, timestamp, nonce, method, path, bodyHash || undefined)
  const signature = cryptoSign(null, Buffer.from(payload), core.identity.privateKey).toString('base64')
  const headers = {
    'x-ct-id': core.identity.id,
    'x-ct-pub': core.identity.publicKeyB64,
    'x-ct-ts': timestamp,
    'x-ct-nonce': nonce,
    'x-ct-sig': signature,
  }
  if (bodyHash) headers['x-ct-body'] = bodyHash
  return headers
}

function verifyIncoming(core, request, body) {
  const id = String(request.headers['x-ct-id'] || '')
  const pub = String(request.headers['x-ct-pub'] || '')
  const timestamp = Number(request.headers['x-ct-ts'])
  const nonce = String(request.headers['x-ct-nonce'] || '')
  const signature = String(request.headers['x-ct-sig'] || '')
  const bodyHash = String(request.headers['x-ct-body'] || '')
  if (!id || !pub || !Number.isFinite(timestamp) || !nonce || !signature) return { ok: false, reason: 'missing' }
  if (Math.abs(Date.now() - timestamp) > SIGN_WINDOW_MS) return { ok: false, reason: 'stale' }
  if (core.nonces.has(nonce)) return { ok: false, reason: 'replay' }
  // 带了 body 哈希就必须对上：拆掉这个头不会退回老规则——签名串里已经含着它。
  if (bodyHash && sha256hex(body || Buffer.alloc(0)) !== bodyHash) return { ok: false, reason: 'body' }
  let publicKey
  try {
    publicKey = createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' })
  } catch {
    return { ok: false, reason: 'bad-pub' }
  }
  if (idOf(publicKey) !== id) return { ok: false, reason: 'id-mismatch' }
  const payload = signaturePayload(id, timestamp, nonce, request.method, request.url, bodyHash || undefined)
  const ok = cryptoVerify(null, Buffer.from(payload), publicKey, Buffer.from(signature, 'base64'))
  if (!ok) return { ok: false, reason: 'bad-sig' }
  core.nonces.set(nonce, Date.now())
  return { ok: true, peerId: id, peerPub: pub }
}

function startDataServer(core) {
  const preferred = core.config.dataPort
  let server = null
  let disposed = false
  const registry = liveRegistry()
  for (const closer of registry.closers.splice(0)) {
    try {
      closer()
    } catch {
      /* 上一代的残留，关不掉就算了 */
    }
  }

  const tryListen = (port, fallback) => {
    if (disposed) return
    const next = createHttpServer((request, response) => {
      handleDataRequest(core, request, response).catch((error) => {
        warn('数据面请求失败', error)
        try {
          sendJson(response, 500, { error: 'internal' })
        } catch {
          /* 响应已经发出去就忽略 */
        }
      })
    })
    next.once('error', (error) => {
      try {
        next.close()
      } catch {
        /* ignore */
      }
      if (disposed) return
      if (error?.code === 'EADDRINUSE' && fallback) {
        warn(`数据面端口 ${port} 已被占用，回退到随机端口`)
        tryListen(0, false)
        return
      }
      core.lastError = `数据面端口 ${port} 异常：${error?.message || error}`
      warn(core.lastError)
    })
    next.listen(port, '0.0.0.0', () => {
      if (disposed) {
        try {
          next.close()
        } catch {
          /* ignore */
        }
        return
      }
      server = next
      core.dataPort = next.address()?.port || port
    })
  }

  tryListen(preferred, true)
  const closer = () => {
    disposed = true
    if (server) {
      try {
        server.closeAllConnections?.()
      } catch {
        /* ignore */
      }
      try {
        server.close()
      } catch {
        /* ignore */
      }
    }
  }
  registry.closers.push(closer)
  core.disposers.push(closer)
}

async function handleDataRequest(core, request, response) {
  const url = new URL(typeof request.url === 'string' ? request.url : '/', 'http://localhost')
  const method = (request.method || 'GET').toUpperCase()
  // POST 先把原始字节读出来：验签要连 body 一起验，读完再交给 handler。
  let body = { raw: Buffer.alloc(0), json: {} }
  if (method === 'POST') {
    try {
      body = await readBody(request)
    } catch (error) {
      return sendJson(response, 400, { error: 'bad-body', hint: error?.message || '' })
    }
  }
  const auth = verifyIncoming(core, request, body.raw)
  // 只记「不普通」的请求：失败的、申请、兑换。正常下载文件不写，免得刷屏。
  response.on('finish', () => {
    const interesting = !auth.ok || response.statusCode !== 200 || url.pathname === '/v1/apply' || url.pathname === '/v1/redeem'
    if (!interesting) return
    logAccess({
      peer: auth.ok ? auth.peerId : '',
      method,
      path: url.pathname,
      status: response.statusCode,
      reason: auth.ok ? '' : auth.reason,
      apply: String(request.headers['x-ct-apply'] || ''),
    })
  })
  if (!auth.ok) return sendJson(response, 403, { error: 'unauthorized', reason: auth.reason })

  if (method === 'POST' && url.pathname === '/v1/apply') {
    handleApply(core, auth, request, response, body.json).catch((error) => sendJson(response, 500, { error: error?.message || 'apply-failed' }))
    return
  }
  if (method === 'POST' && url.pathname === '/v1/redeem') {
    handleRedeem(core, auth, request, response, body.json).catch((error) => sendJson(response, 500, { error: error?.message || 'redeem-failed' }))
    return
  }
  // 安装回执：装完 / 卸掉之后由安装端回报，只给发布者看「哪些终端装着哪一版」。
  if (method === 'POST' && url.pathname === '/v1/receipt') {
    try {
      const accepted = noteReceipt(core, auth, body.json)
      return sendJson(response, 200, { ok: accepted })
    } catch (error) {
      return sendJson(response, 500, { error: error?.message || 'receipt-failed' })
    }
  }
  if (method !== 'GET') return sendJson(response, 405, { error: 'method-not-allowed' })

  if (url.pathname === '/v1/index') return sendJson(response, 200, indexView(core, auth.peerId))

  const match = url.pathname.match(/^\/v1\/plugins\/([^/]+)\/([^/]+)\/(manifest|file)$/)
  if (!match) return sendJson(response, 404, { error: 'not-found' })
  const name = decodeURIComponent(match[1])
  const version = decodeURIComponent(match[2])
  /**
   * 失败也记一笔到「这个申请」上：发布者打开「待审批」就能看到对方卡在哪个文件、什么状态。
   * 只有带 x-ct-apply 的请求才有对应申请，其余照旧只写 访问.log。
   */
  const failWith = (status, payload, file = '') => {
    recordDownloadFailure(core, request, { status, file, error: payload.error || '', message: payload.hint || payload.reason || '' })
    return sendJson(response, status, payload)
  }

  const entry = core.published[name]
  if (!entry || entry.version !== version) {
    return failWith(404, { error: 'plugin-not-found', hint: '发布者已经换成别的版本，刷新鲸工后再申请一次' })
  }

  const granted = requestAuthorized(core, auth, name, version, request)
  if (!granted.ok) return failWith(403, { error: 'not-authorized', reason: granted.reason })

  if (match[3] === 'manifest') {
    clearDownloadFailure(core, request)
    return sendJson(response, 200, { name, version, files: entry.files, totalBytes: entry.totalBytes })
  }

  const rel = url.searchParams.get('path')
  if (!rel) return failWith(400, { error: 'path-required' })
  const file = (entry.files || []).find((item) => item.path === rel)
  if (!file) return failWith(404, { error: 'file-not-in-manifest' }, rel)
  // 有快照只从快照出；早期老记录没有快照，仍读实时目录（可能撞上 409）。
  const sourceDir = entry.snapshotDir || entry.dir
  if (!isInside(sourceDir, join(sourceDir, rel))) return failWith(403, { error: 'outside' }, rel)
  let buffer
  try {
    buffer = readFileSync(join(sourceDir, rel))
  } catch {
    return failWith(410, { error: 'gone', hint: '发布者那边的包文件不见了，请让对方在鲸工里点「重新发布」' }, rel)
  }
  if (buffer.length !== file.size || sha256hex(buffer) !== file.sha256) {
    return entry.snapshotDir
      ? failWith(410, { error: 'snapshot-broken', hint: '发布快照损坏，请发布者重新发布' }, rel)
      : failWith(409, { error: 'changed', hint: '发布者发布后又改过这个包，请让对方点「重新发布」' }, rel)
  }
  clearDownloadFailure(core, request)
  response.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': buffer.length,
    'cache-control': 'no-store',
  })
  response.end(buffer)
}

/** 把这个申请最近一次下载失败写到申请记录里；成功下载（清单/文件）时清掉。 */
function recordDownloadFailure(core, request, details) {
  const applyId = String(request.headers['x-ct-apply'] || '')
  if (!applyId) return
  const item = core.requests.incoming[applyId]
  if (!item) return
  item.lastDownload = { at: Date.now(), ...details }
  saveRequests(core)
}

function clearDownloadFailure(core, request) {
  const applyId = String(request.headers['x-ct-apply'] || '')
  if (!applyId) return
  const item = core.requests.incoming[applyId]
  if (!item?.lastDownload) return
  item.lastDownload = null
  saveRequests(core)
}

/* ------------------------------------------------------------------ 安装回执 */

/**
 * 安装回执：一台终端装完 / 卸掉之后，把「我这边现在装着哪一版」回报给发布者。
 *
 * 不经过申请授权：回执不是下载，发布者只需要知道事实；但每条都带签名（auth.peerId
 * 来自验签后的请求），所以「谁报的」是可信的，节点名只是显示用。
 * 只收已经发布过的包名，避免别人往你的回执里塞垃圾。
 */
function noteReceipt(core, auth, body = {}) {
  const name = String(body.name || '').trim()
  if (!name || !core.published[name]) return false
  // 私有包只收名单内节点的回执；名单外既装不到，也别让他们往记录里塞行。
  if (isPrivateEntry(core.published[name]) && !privateSharedWith(core.published[name], auth.peerId)) return false
  const version = String(body.version || '').trim()
  const state = body.state === 'removed' ? 'removed' : 'installed'
  const peer = core.peers.get(auth.peerId)
  const record = {
    name,
    version,
    state,
    nodeId: auth.peerId,
    nodeName: String(body.nodeName || peer?.name || '').slice(0, 60) || auth.peerId,
    at: new Date().toISOString(),
  }
  try {
    appendFileSync(RECEIPT_LOG, JSON.stringify(record) + '\n')
  } catch (error) {
    warn('写安装回执失败', error)
    return false
  }
  return true
}

/** 安装端装 / 卸完成后回报发布者；失败只记日志，不打断安装。 */
async function reportReceipt(core, nodeId, name, version, state) {
  const peer = core.peers.get(String(nodeId))
  if (!peer?.port) return
  try {
    await signedPost(core, peer, '/v1/receipt', {
      name,
      version,
      state,
      nodeName: core.identity.name,
    })
  } catch (error) {
    warn(`回报安装记录失败：${name}@${version}`, error)
  }
}

let receiptCache = { key: '', list: [] }

/** 回执只增不改；按文件指纹缓存，面板 10 秒轮询不用每次重解析。 */
function loadReceipts() {
  let stat
  try {
    stat = statSync(RECEIPT_LOG)
  } catch {
    return []
  }
  const key = `${stat.mtimeMs}:${stat.size}`
  if (receiptCache.key === key) return receiptCache.list
  let text = ''
  try {
    text = readFileSync(RECEIPT_LOG, 'utf8')
  } catch {
    return []
  }
  const list = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const item = JSON.parse(line)
      if (item?.name && item?.nodeId) list.push(item)
    } catch {
      /* 坏行跳过 */
    }
  }
  receiptCache = { key, list }
  return list
}

/** 一个包「现在装着它的终端」：每个终端只留最近一条回执，已卸载的不算。 */
function installationsOf(core, name) {
  const latest = new Map()
  for (const item of loadReceipts()) {
    if (item.name !== name) continue
    const previous = latest.get(item.nodeId)
    if (!previous || String(item.at) >= String(previous.at)) latest.set(item.nodeId, item)
  }
  const now = Date.now()
  return [...latest.values()]
    .filter((item) => item.state !== 'removed')
    .map((item) => {
      const peer = core.peers.get(item.nodeId)
      return {
        nodeId: item.nodeId,
        nodeName: peer?.name || item.nodeName || item.nodeId,
        version: item.version || '',
        at: item.at || '',
        online: Boolean(peer && now - peer.lastSeen <= core.config.offlineMs),
      }
    })
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

/* ------------------------------------------------------------------ 授权检查 */

/** 下载前的授权检查：请求必须带 x-ct-apply，且这个申请已由发布者发码、申请者兑换成功、未过期；信任访客直接放行。 */
function requestAuthorized(core, auth, name, version, request) {
  const applyId = String(request.headers['x-ct-apply'] || '')
  if (!applyId) return { ok: false, reason: 'need-apply' }
  const item = core.requests.incoming[applyId]
  if (!item) return { ok: false, reason: 'no-request' }
  if (item.nodeId !== auth.peerId) return { ok: false, reason: 'not-yours' }
  // 授权按「这个人的这个插件」发：发布新版本后不需要重新要码。
  if (item.name !== name) return { ok: false, reason: 'wrong-plugin' }
  // 实验版：只认**当前**收件人名单。点名即授权；名字被划掉，正在下载的下一个请求就是 403。
  if (isProjectKey(name)) {
    if (!experimentSharedWith(core.published[name], auth.peerId)) return { ok: false, reason: 'not-shared' }
    return { ok: true }
  }
  // 私有正式包：同样只认当前名单，而且走的是正式版本线（可更新）。
  const entry = core.published[name]
  if (isPrivateEntry(entry)) {
    if (!privateSharedWith(entry, auth.peerId)) return { ok: false, reason: 'not-shared' }
    return { ok: true, shared: true }
  }
  // 被拒绝过的申请不算信任放行：重新申请会另起一条，那条才会走到下面。
  // 实验版不吃信任短路：信任一个人是「同意装 TA 的正式包」，不是「同意装半成品」。
  if (isTrusted(core, auth.peerId) && item.state !== 'rejected') return { ok: true, trusted: true }
  if (item.state !== 'authorized' || !(item.authorizedUntil > Date.now())) return { ok: false, reason: 'not-authorized' }
  return { ok: true }
}

async function handleApply(core, auth, request, response, body) {
  const name = String(body.name || '')
  const version = String(body.version || '')
  const entry = core.published[name]
  if (!entry) return sendJson(response, 404, { error: 'plugin-not-found' })
  const isDev = isProjectKey(name)
  const isPrivate = !isDev && isPrivateEntry(entry)
  // 不在名单里的人，看到的应该跟「没有这个包」一模一样（连存在都不该知道）。
  // 私有正式包（含技能）按发布名单判，实验版按项目名单判；两者都大小写不敏感。
  if (isDev && !experimentSharedWith(entry, auth.peerId)) return sendJson(response, 404, { error: 'plugin-not-found' })
  if (isPrivate && !privateSharedWith(entry, auth.peerId)) return sendJson(response, 404, { error: 'plugin-not-found' })
  // 点名即授权：实验版按项目名单，私有正式包按发布名单；两者都不用再发码。
  const shared = isDev || isPrivate
  // 正式包走信任免码；实验版 / 私有包不走信任，只看点名名单。
  const trusted = !shared && isTrusted(core, auth.peerId)
  if (trusted) noteTrustedUse(core, auth.peerId, core.peers.get(auth.peerId)?.name)
  // 一条申请管「这个人 × 这个插件」：发布新版本不另开一条，版本号跟着当前发布版走。
  const existing = Object.values(core.requests.incoming).find((item) =>
    item.nodeId === auth.peerId
    && item.name === name
    && item.state !== 'rejected'
    && (!item.authorizedUntil || item.authorizedUntil > Date.now())
    && (item.state !== 'coded' || (item.codeExpiresAt || 0) > Date.now()))
  if (existing) {
    const kind = entry.kind === 'skill' ? 'skill' : 'plugin'
    const versionChanged = existing.version !== entry.version || existing.kind !== kind
    if (existing.version !== entry.version) existing.version = entry.version
    existing.kind = kind
    if (shared) {
      grantToRecipient(existing)
      saveRequests(core)
    } else if (trusted) {
      grantToTrusted(existing)
      saveRequests(core)
    } else if (versionChanged) {
      saveRequests(core)
    }
    return sendJson(response, 200, {
      applyId: existing.applyId,
      state: existing.state,
      until: existing.authorizedUntil || 0,
      version: entry.version,
      trusted,
      shared,
    })
  }
  const applyId = newApplyId()
  const item = {
    applyId,
    name,
    kind: entry.kind === 'skill' ? 'skill' : 'plugin',
    version: entry.version,
    requestedVersion: version,
    nodeId: auth.peerId,
    nodeName: core.peers.get(auth.peerId)?.name || auth.peerId,
    at: Date.now(),
    state: 'pending',
  }
  // 信任访客 / 实验版收件人：申请即授权，不再走「生成码 → 经鲸联发码 → 兑换」。
  if (shared) grantToRecipient(item)
  else if (trusted) grantToTrusted(item)
  core.requests.incoming[applyId] = item
  saveRequests(core)
  return sendJson(response, 200, { applyId, state: item.state, until: item.authorizedUntil || 0, version: entry.version, trusted, shared })
}

async function handleRedeem(core, auth, request, response, body) {
  const applyId = String(body.applyId || '')
  const code = String(body.code || '').toUpperCase().replace(/\s+/g, '')
  const item = core.requests.incoming[applyId]
  // 每次兑换都留痕：面板上能看出「成功 / 码不对 / 过期 / 对不上号」，不用靠猜。
  const note = (target, result) => {
    if (!target) return
    target.lastRedeem = { at: Date.now(), code: code ? `${code.slice(0, 2)}**` : '', length: code.length, result }
    saveRequests(core)
  }
  if (!item || item.nodeId !== auth.peerId) return sendJson(response, 404, { error: 'request-not-found' })
  const grant = (target) => {
    target.state = 'authorized'
    target.authorizedUntil = Date.now() + AUTH_TTL_MS
    target.code = ''
    note(target, 'ok')
    return sendJson(response, 200, { ok: true, until: target.authorizedUntil, applyId: target.applyId })
  }
  if (item.state === 'rejected') {
    note(item, 'rejected')
    return sendJson(response, 410, { error: 'rejected' })
  }
  if (item.state === 'authorized') {
    if (item.authorizedUntil > Date.now()) return grant(item)
    note(item, 'authorized-expired')
    return sendJson(response, 409, { error: 'authorized-expired' })
  }
  if (item.state === 'coded') {
    if (Date.now() > (item.codeExpiresAt || 0)) {
      note(item, 'code-expired')
      return sendJson(response, 410, { error: 'code-expired' })
    }
    if (code && code === item.code) return grant(item)
  }
  // 兜底：码可能是发给这条同人同插件的另一条申请的（发布新版本、重新申请都会换编号）。
  const sibling = Object.values(core.requests.incoming).find((candidate) =>
    candidate !== item
    && candidate.nodeId === auth.peerId
    && candidate.name === item.name
    && candidate.state === 'coded'
    && (candidate.codeExpiresAt || 0) > Date.now()
    && code
    && candidate.code === code)
  if (sibling) {
    sibling.version = item.version
    note(item, 'rebound')
    return grant(sibling)
  }
  if (item.state === 'coded') {
    item.attempts = Number(item.attempts || 0) + 1
    if (item.attempts >= MAX_CODE_ATTEMPTS) {
      item.state = 'rejected'
      item.code = ''
      item.attempts = 0
      note(item, 'too-many')
      return sendJson(response, 429, { error: 'too-many-attempts' })
    }
  }
  const result = item.state === 'coded' ? 'bad-code' : 'not-coded'
  note(item, result)
  return sendJson(response, item.state === 'coded' ? 403 : 409, { error: result })
}

function readBody(request) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > 64 * 1024) {
        rejectPromise(new Error('请求体过大'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      const raw = Buffer.concat(chunks)
      try {
        resolvePromise({ raw, json: raw.length ? JSON.parse(raw.toString('utf8')) : {} })
      } catch {
        rejectPromise(new Error('请求体不是 JSON'))
      }
    })
    request.on('error', rejectPromise)
  })
}

function signedGet(core, peer, path, extraHeaders) {
  return new Promise((resolvePromise, rejectPromise) => {
    const request = httpRequest({
      host: peer.addr,
      port: peer.port,
      path,
      method: 'GET',
      agent: false,
      headers: { ...signHeaders(core, 'GET', path), ...(extraHeaders || {}) },
      timeout: 15_000,
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => resolvePromise({ status: response.statusCode || 0, body: Buffer.concat(chunks) }))
    })
    request.on('error', rejectPromise)
    request.on('timeout', () => request.destroy(new Error('请求超时')))
    request.end()
  })
}

function signedPost(core, peer, path, body) {
  return new Promise((resolvePromise, rejectPromise) => {
    const payload = JSON.stringify(body || {})
    const request = httpRequest({
      host: peer.addr,
      port: peer.port,
      path,
      method: 'POST',
      agent: false,
      headers: {
        ...signHeaders(core, 'POST', path, Array.isArray(peer.caps) && peer.caps.includes('body-sig') ? Buffer.from(payload) : null),
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
      },
      timeout: 15_000,
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => resolvePromise({ status: response.statusCode || 0, body: Buffer.concat(chunks) }))
    })
    request.on('error', rejectPromise)
    request.on('timeout', () => request.destroy(new Error('请求超时')))
    request.write(payload)
    request.end()
  })
}

/**
 * 把对端返回的 JSON 错误折叠成一句人话：error / hint / reason 去重后拼起来。
 * 以前只显示状态码，同一个「下载失败（409）」盖住了七八种原因。
 */
function peerErrorText(response) {
  let data
  try {
    data = JSON.parse(response.body.toString('utf8'))
  } catch {
    return ''
  }
  if (!data || typeof data !== 'object') return ''
  const parts = [data.error, data.hint, data.reason]
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.trim())
  const unique = [...new Set(parts)]
  return unique.length ? `：${unique.join('；')}` : ''
}

/* ------------------------------------------------------------------ 发现 */

function startDiscovery(core) {
  const port = core.config.discoveryPort
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
  socket.on('error', (error) => {
    core.lastError = `发现端口 ${port} 异常：${error?.message || error}${error?.code === 'EADDRINUSE' ? '。同机可能开了第二个 DSH，或在 cordis.patch.yml 里给鲸工换一个 discoveryPort' : ''}`
    warn(core.lastError)
  })
  socket.on('message', (buffer, rinfo) => {
    let message
    try {
      message = JSON.parse(buffer.toString('utf8'))
    } catch {
      return
    }
    if (!message || message.t !== 'hello' || message.v !== PROTOCOL) return
    if (!message.id || message.id === core.identity.id) return
    let publicKey
    try {
      publicKey = createPublicKey({ key: Buffer.from(String(message.pub || ''), 'base64'), format: 'der', type: 'spki' })
    } catch {
      return
    }
    if (idOf(publicKey) !== message.id) return
    const existing = core.peers.get(message.id) || {}
    core.peers.set(message.id, {
      id: message.id,
      name: String(message.name || message.id).slice(0, 80),
      pub: String(message.pub),
      addr: rinfo.address,
      port: Number(message.port) || 0,
      count: Number(message.count) || 0,
      caps: Array.isArray(message.cap) ? message.cap.map(String) : [],
      lastSeen: Date.now(),
      index: existing.index || null,
      indexAt: existing.indexAt || 0,
    })
  })
  try {
    socket.bind(port, () => {
      core.lastError = ''
      try {
        socket.setBroadcast(true)
      } catch {
        /* 某些网卡禁止广播 */
      }
    })
  } catch (error) {
    warn('绑定发现端口失败', error)
  }

  const sendBeacon = () => {
    const frame = Buffer.from(JSON.stringify({
      t: 'hello',
      v: PROTOCOL,
      id: core.identity.id,
      name: core.identity.name,
      pub: core.identity.publicKeyB64,
      cap: CAPABILITIES,
      port: core.dataPort || core.config.dataPort,
      count: Object.keys(core.published).length,
      at: Date.now(),
    }))
    for (const target of broadcastTargets()) {
      try {
        socket.send(frame, port, target, () => {})
      } catch {
        /* 单个网卡失败不影响其他 */
      }
    }
  }
  const beaconTimer = setInterval(sendBeacon, core.config.beaconMs)
  beaconTimer.unref?.()
  const sweepTimer = setInterval(() => sweep(core), 15_000)
  sweepTimer.unref?.()
  setTimeout(sendBeacon, 200).unref?.()

  const closeDiscovery = () => {
    clearInterval(beaconTimer)
    clearInterval(sweepTimer)
    try {
      socket.close()
    } catch {
      /* ignore */
    }
  }
  liveRegistry().closers.push(closeDiscovery)
  core.disposers.push(closeDiscovery)
}

function broadcastTargets() {
  const targets = new Set(['255.255.255.255'])
  for (const list of Object.values(networkInterfaces())) {
    for (const iface of list || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue
      try {
        const ip = iface.address.split('.').map(Number)
        const mask = iface.netmask.split('.').map(Number)
        targets.add(ip.map((byte, index) => byte | (~mask[index] & 255)).join('.'))
      } catch {
        /* 跳过异常网卡 */
      }
    }
  }
  return [...targets]
}

function sweep(core) {
  const stale = Date.now() - 24 * 60 * 60 * 1000
  for (const [id, peer] of core.peers) if (peer.lastSeen < stale) core.peers.delete(id)
  const nonceCutoff = Date.now() - NONCE_TTL_MS
  for (const [nonce, at] of core.nonces) if (at < nonceCutoff) core.nonces.delete(nonce)
}

async function fetchIndex(core, nodeId) {
  sweep(core)
  const peer = core.peers.get(String(nodeId))
  if (!peer) throw httpError(404, '这个节点不在线（或还没广播）')
  if (!peer.port) throw httpError(503, '这个节点没有公布数据端口')
  const response = await signedGet(core, peer, '/v1/index')
  if (response.status !== 200) throw httpError(502, `对端返回 ${response.status}${peerErrorText(response)}`)
  let data
  try {
    data = JSON.parse(response.body.toString('utf8'))
  } catch {
    throw httpError(502, '对端返回的清单不是 JSON')
  }
  if (!data || !Array.isArray(data.plugins)) throw httpError(502, '对端清单格式不对')
  peer.index = data
  peer.indexAt = Date.now()
  peer.name = String(data.node?.name || peer.name)
  const port = Number(data.node?.port)
  if (Number.isInteger(port) && port > 0 && port !== peer.port) peer.port = port
  return data
}

/* ------------------------------------------------------------------ 安装 */

/**
 * 一个节点发布的正式插件：公开 + 私有。
 * 私有条目只会出现在名单内节点的 index 里，所以这里合并使用是安全的；
 * 混进 `index.plugins` 会泄漏给老客户端，因此协议上仍分两个数组。
 */
function peerFormalPlugins(peerOrIndex) {
  const index = peerOrIndex?.index || peerOrIndex
  if (!index) return []
  return [...(index.plugins || []), ...(index.privatePlugins || [])]
}

async function installFromPeer(core, nodeId, name, version, applyId, channel = '', options = {}) {
  const peer = core.peers.get(String(nodeId))
  if (!peer) throw httpError(404, '这个节点不在线')
  const record = core.requests.outgoing[`${nodeId}:${applyId}`]
  if (!record || record.state !== 'authorized' || !(record.until > Date.now())) {
    throw httpError(403, '还没有拿到授权码，或授权已过期；先在鲸工里申请并填入对方发来的码')
  }
  if (record.name !== name) throw httpError(409, '授权与要装的包对不上')
  // 授权是按包名发的，装的版本可能比申请时更新：跟着这次装的版本走。
  record.version = version
  const authHeaders = { 'x-ct-apply': String(applyId) }
  const index = await fetchIndex(core, nodeId)
  const pool = channel === 'dev' ? (index.experiments || [])
    : channel === 'stage' ? (index.staging || [])
      : peerFormalPlugins({ index })
  const plugin = pool.find((item) => item.name === name && item.version === version)
  if (!plugin) throw httpError(404, channel === 'dev' ? '对端已经撤下这条更新' : channel === 'stage' ? '对端已经撤下这条预装版' : '对端没有发布这个包的这个版本')
  /** 实验版 / 预装版的键是 `dev:` / `stage:<包名>`；落到 profile 的是真包名，记录里也按真包名存。 */
  const baseName = channel === 'dev' || channel === 'stage' ? String(plugin.baseName || slugOfDevKey(name)) : name
  // 发布者与作者分开记：发布者 = 把包供出来的这台节点，作者 = 包自己声明的作者。
  const publisher = {
    nodeId: String(nodeId),
    name: peer.name || String(nodeId),
    author: plugin.author || '',
    publishedAt: plugin.at || '',
  }

  /** 对端在下载途中取消了授权：立刻把本地这条打回「过期」，面板下次刷新就是「重新申请」。 */
  const revokeLocalGrant = () => {
    if (record.state === 'expired' && !record.until && !record.trusted) return
    record.state = 'expired'
    record.until = 0
    record.trusted = false
    saveRequests(core)
  }
  const manifestRes = await signedGet(core, peer, `/v1/plugins/${encodeURIComponent(name)}/${encodeURIComponent(version)}/manifest`, authHeaders)
  if (manifestRes.status === 403) {
    revokeLocalGrant()
    throw httpError(403, isDevKey(name)
      ? '发布者不再把这条研发版共享给你（或已经撤下）；想要回来，让对方在「研发」里重新点你的名'
      : '对方取消了授权（或取消了你的信任访客身份）；点「重新申请」再来一次')
  }
  if (manifestRes.status !== 200) throw httpError(502, `清单读取失败（${manifestRes.status}${peerErrorText(manifestRes)}）`)
  let manifest
  try {
    manifest = JSON.parse(manifestRes.body.toString('utf8'))
  } catch {
    throw httpError(502, '清单不是 JSON')
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) throw httpError(502, '清单为空')
  if (manifest.files.length > MAX_MANIFEST_FILES) throw httpError(413, '文件数超过上限')
  const totalBytes = manifest.files.reduce((sum, file) => sum + (Number(file.size) || 0), 0)
  if (totalBytes > core.config.maxPublishBytes) throw httpError(413, '包超过大小上限')

  // 下载与安装整体包一层：不管成功、失败还是提前 return，finally 都把进度清掉。
  core.transfers.set(name, { done: 0, total: manifest.files.length, at: Date.now() })
  try {
  const finalDir = join(core.config.pluginCache, safeSegment(nodeId), safeSegment(name), safeSegment(version))
  const workDir = `${finalDir}.下载中`
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(workDir, { recursive: true })
  try {
    for (const file of manifest.files) {
      const rel = String(file.path || '')
      if (!rel || rel.startsWith('/') || rel.includes('..') || rel.includes('\\')) throw httpError(400, `非法文件路径：${rel}`)
      if (Number(file.size) > MAX_FILE_BYTES) throw httpError(413, `单文件过大：${rel}`)
      const response = await signedGet(core, peer, `/v1/plugins/${encodeURIComponent(name)}/${encodeURIComponent(version)}/file?path=${encodeURIComponent(rel)}`, authHeaders)
      if (response.status === 403) {
        revokeLocalGrant()
        throw httpError(403, isDevKey(name)
          ? '发布者在中途收回了共享；下一个请求就是 403，想要回来让对方重新点你的名'
          : '对方取消了授权（或取消了你的信任访客身份）；点「重新申请」再来一次')
      }
      if (response.status !== 200) throw httpError(502, `下载失败 ${rel}（${response.status}${peerErrorText(response)}）`)
      const buffer = response.body
      if (buffer.length !== Number(file.size) || sha256hex(buffer) !== file.sha256) throw httpError(409, `校验失败：${rel}`)
      const dest = join(workDir, rel)
      if (!isInside(workDir, dest)) throw httpError(400, `路径越界：${rel}`)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, buffer)
      const transfer = core.transfers.get(name)
      if (transfer) transfer.done = (transfer.done || 0) + 1
    }
    let manifestPackage
    try {
      manifestPackage = JSON.parse(readFileSync(join(workDir, 'package.json'), 'utf8'))
    } catch {
      throw httpError(422, '包里没有可读的 package.json')
    }
    if (!manifestPackage?.dsh?.bundle?.patch) throw httpError(422, '不是 DSH bundle：package.json 缺 dsh.bundle.patch')
    ensurePackageJsonExport(workDir)
    rmSync(finalDir, { recursive: true, force: true })
    mkdirSync(dirname(finalDir), { recursive: true })
    renameSync(workDir, finalDir)
  } catch (error) {
    rmSync(workDir, { recursive: true, force: true })
    throw error
  }
  // 只取字节、不装进 profile：定预装版 / 把更新装进研发实例用。
  if (options?.fetchOnly) {
    return { ok: true, dir: finalDir, digest: plugin.digest || '', files: manifest.files, totalBytes }
  }

  // 统一规则：下载快照只在鲸工库（缓存）；装进 profile 前复制到唯一安装位
  // `~/.dsh/plugins/<目录名>/`。来源只记在安装记录里，不再决定目录。
  const manager = core.manager
  const history = installHistoryFor(baseName)
  const installRoot = core.config.installDir
  const trial = channel === 'dev' || channel === 'stage'
  const folder = [...history].reverse().map((item) => item.folder).find(Boolean) || preferredInstallFolder(finalDir, baseName)
  const targetDir = installTargetDir(installRoot, folder, channel)
  if (existsSync(targetDir) && !history.some((item) => item?.dir && sameDir(item.dir, targetDir))) {
    throw httpError(409, `统一安装位已有同名目录：${targetDir}（不是鲸工登记的安装副本）。为保护本机源码，不覆盖；请改名或先处理这个目录`)
  }
  /** 装实验版 / 预装版时把正式记在安装记录里，面板上的「切回正式」才知道该装回哪一份。 */
  const extra = trial
    ? { channel, baseName, experimentKey: name, sourceDigest: plugin.digest || '', folder }
    : { folder }
  /** 正式线装完回报发布者；研发线 / 预装版不进「我发布的」安装记录，不报。 */
  const receipt = () => {
    if (trial) return
    void reportReceipt(core, nodeId, baseName, version, 'installed')
  }
  if (!manager || typeof manager.installBundle !== 'function') {
    appendInstallLog(core, installEntry({ name: baseName, version, nodeId, dir: finalDir, application: 'manual', publisher, extra }))
    return {
      ok: false,
      manual: true,
      dir: finalDir,
      targetDir,
      message: `包已下载并校验（缓存在 ${finalDir}）；pluginManager 不可用，未装入统一安装位 ${targetDir}。`,
    }
  }
  const localDir = packageDirOf(profileDir(), baseName)
  const local = inspectLocalCopy(localDir)
  if (local.exists && !local.symlink) {
    throw httpError(409, `profile 里已是真实目录 ${localDir}（不是安装器登记的软链安装）。按统一安装位规则不接管、不覆盖；请先把它挪到 ${installRoot} 或从 DSH 插件页移除后再装。`)
  }
  if (typeof manager.inspect === 'function') {
    try {
      const inspection = await manager.inspect(finalDir)
      if (inspection?.status === 'refused' && inspection.problem !== 'already-installed') {
        throw httpError(422, `DSH 不接受这个包：${inspection.reason || inspection.problem || '原因未知'}`)
      }
    } catch (error) {
      if (error instanceof HttpError) throw error
      /* inspect 自身失败不阻断；installBundle 还会再判断一次 */
    }
  }
  // 已经装过的包不能再 installBundle 一次：hmr 在的时候，DSH 看到包名已在 profile 依赖里，
  // 直接以 already-installed 拒绝 —— 这就是「更新失败」的真原因。
  // 走 DSH 自己更新插件的老路：先 remove，再装；失败就把原来的 spec 装回去。
  const profileManifest = readProfileManifest(profileDir())
  const savedSpec = typeof profileManifest.dependencies[baseName] === 'string' ? profileManifest.dependencies[baseName] : ''
  const declared = Boolean(savedSpec) || profileManifest.bundles.includes(baseName)
  let installedBackup = ''
  const installFresh = async () => {
    // 1) 先把缓存快照复制到安装位旁边的临时目录，复制成功后，再动旧副本。
    const staging = `${targetDir}.installing-${process.pid}-${Date.now()}`
    rmSync(staging, { recursive: true, force: true })
    mkdirSync(dirname(targetDir), { recursive: true, mode: 0o700 })
    try {
      cpSync(finalDir, staging, { recursive: true, dereference: true })
    } catch (error) {
      rmSync(staging, { recursive: true, force: true })
      throw httpError(502, `复制到统一安装位失败：${error?.message || error}${fsHint(error)}（目标 ${targetDir}）`)
    }
    // 2) 先卸旧（DSH 不允许同包重复 installBundle）。
    if (declared && typeof manager.removeBundle === 'function') {
      try {
        await manager.removeBundle(baseName)
      } catch (error) {
        rmSync(staging, { recursive: true, force: true })
        throw httpError(502, `卸载旧版失败：${error?.message || error}${fsHint(error)}（可以先去 DSH 插件页手动卸）`)
      }
    }
    // 3) 旧安装副本备份，换入新副本。备份在安装根下，不进 profile。
    if (existsSync(targetDir)) {
      installedBackup = join(installRoot, '.plugintools-backup', `${safeSegment(folder)}-${Date.now()}`)
      try {
        mkdirSync(dirname(installedBackup), { recursive: true, mode: 0o700 })
        renameSync(targetDir, installedBackup)
      } catch (error) {
        rmSync(staging, { recursive: true, force: true })
        throw httpError(502, `备份旧安装副本失败：${error?.message || error}${fsHint(error)}（原目录还在 ${targetDir}）`)
      }
    }
    try {
      renameSync(staging, targetDir)
    } catch (error) {
      if (installedBackup && existsSync(installedBackup) && !existsSync(targetDir)) {
        try { renameSync(installedBackup, targetDir) } catch { /* 回滚失败就留着备份，交给用户 */ }
      }
      rmSync(staging, { recursive: true, force: true })
      throw httpError(502, `把新版本放进安装位失败：${error?.message || error}${fsHint(error)}（目标 ${targetDir}）`)
    }
    // 4) 重新装进 profile：DSH 把依赖指到统一安装位。
    try {
      return await manager.installBundle(targetDir, { enabled: true })
    } catch (error) {
      try {
        rmSync(targetDir, { recursive: true, force: true })
        if (installedBackup && existsSync(installedBackup)) renameSync(installedBackup, targetDir)
      } catch (restoreError) {
        warn('回滚安装位旧副本失败', restoreError)
      }
      if (declared && savedSpec) {
        try {
          await manager.installBundle(savedSpec.startsWith('link:') ? savedSpec.slice(5) : savedSpec, { enabled: true })
        } catch (restoreError) {
          warn('回滚旧版失败', restoreError)
        }
      }
      throw error
    }
  }

  // 更新鲸工自己：remove + install 会把正在响应这次请求的面板卸掉，响应就发不回去。
  // 先把话说清楚，再让它后台装；用户刷新页面即可。装鲸工的实验版同样走这条。
  if (baseName === SELF_NAME) {
    appendInstallLog(core, installEntry({ name: baseName, version, nodeId, dir: targetDir, application: 'self-update', publisher, extra: { ...extra, replaces: savedSpec, cacheDir: finalDir } }))
    setTimeout(() => {
      Promise.resolve(installFresh())
        .then((outcome) => {
          warn(`自更新结果：${outcome?.application || 'unknown'}`)
          if (outcome?.application !== 'failed' && outcome?.application !== 'cancelled') receipt()
        })
        .catch((error) => warn('自更新失败', error))
    }, 800)
    return {
      ok: true,
      selfUpdate: true,
      dir: targetDir,
      message: `正在更新鲸工自己（v${version}）：面板会重载，约 10 秒后刷新页面`,
    }
  }

  let result
  try {
    result = await installFresh()
  } catch (error) {
    throw httpError(502, `下载完成但安装失败：${error?.message || error}${fsHint(error)}（下载在 ${finalDir}；安装位 ${targetDir}）`)
  }
  const application = result?.application || 'unknown'
  appendInstallLog(core, installEntry({ name: baseName, version, nodeId, dir: targetDir, application, publisher, extra: { ...extra, replaces: savedSpec, cacheDir: finalDir, backup: installedBackup || '' } }))
  if (application !== 'failed' && application !== 'cancelled') receipt()
  return {
    ok: application === 'applied',
    application,
    dir: targetDir,
    result,
    message: trial
      ? (application === 'restart-required'
        ? `${channel === 'stage' ? '预装版' : '研发版'}已装好（${targetDir}），重启 DSH 后生效；要回正式版点「切回正式」`
        : `已装上${channel === 'stage' ? '预装版' : '研发版'}（${targetDir}；正式副本保留，可切回）`)
      : application === 'applied'
        ? `已安装到 ${targetDir} 并生效`
        : application === 'restart-required'
          ? `已安装到 ${targetDir}，重启 DSH 后生效`
          : `安装结果：${application}`,
  }
  } finally {
    core.transfers.delete(name)
  }
}

/* ------------------------------------------------------------------ 研发实例（独立 profile） */

/**
 * 正式版是干活用的，研发版要另开一个 DSH 实例看效果。
 *
 * 做法：给研发版准备一个独立 profile（默认 `rnd`），用 DSH 自己的
 * `dsh plugin --profile rnd add <目录>` 装进去——它同时写依赖与 bundles 选择，
 * 不手写 profile 文件。正式 profile 一个字节都不动。
 * 打开时用 `dsh --profile rnd` 起一个 web 实例，从 stdout 抓地址。
 */

function dshHomeDir() {
  return process.env.DSH_HOME ? expandHome(String(process.env.DSH_HOME)) : join(homedir(), '.dsh')
}

function devProfileName(core) {
  return String(core.config.devProfile || 'rnd').trim() || 'rnd'
}

function devProfileDirOf(core) {
  return join(dshHomeDir(), 'profiles', devProfileName(core))
}

/** dsh CLI：先看配置，再看 ~/.local/bin/dsh，最后 PATH；Windows 认 dsh.cmd / dsh.exe。 */
function dshCliPath(core) {
  const configured = String(core.config.dshCli || '').trim()
  if (configured) return expandHome(configured)
  const exts = process.platform === 'win32' ? ['.cmd', '.exe', '.bat', ''] : ['']
  for (const ext of exts) {
    const local = join(homedir(), '.local', 'bin', 'dsh' + ext)
    if (existsSync(local)) return local
  }
  const dirs = String(process.env.PATH || '').split(delimiter).filter(Boolean)
  for (const dir of dirs) {
    const clean = dir.replace(/^"|"$/g, '')
    for (const ext of exts) {
      const candidate = join(clean, 'dsh' + ext)
      if (existsSync(candidate)) return candidate
    }
  }
  return process.platform === 'win32' ? 'dsh.cmd' : 'dsh'
}

/** Windows 的 .cmd/.bat 不能直接 spawn：用 cmd.exe 包装并转义参数。 */
function cliSpawnPlan(command, args) {
  if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(String(command))) {
    return { command, args, windowsVerbatimArguments: false }
  }
  const escape = (arg) => {
    let out = String(arg)
    out = out.replace(/(\\*)"/g, '$1$1\\"')
    out = out.replace(/(\\*)$/, '$1$1')
    out = `"${out}"`
    out = out.replace(/[&|<>^]/g, '^$&')
    return out
  }
  const line = [command, ...args].map(escape).join(' ')
  return { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true }
}

function readDevInstanceRecord() {
  try {
    const record = JSON.parse(readFileSync(DEV_INSTANCE_FILE, 'utf8'))
    return record && typeof record === 'object' ? record : {}
  } catch {
    return {}
  }
}

function saveDevInstanceRecord(record) {
  try {
    if (!record) {
      rmSync(DEV_INSTANCE_FILE, { force: true })
      return
    }
    writeFileSync(DEV_INSTANCE_FILE, JSON.stringify(record, null, 2))
  } catch (error) {
    warn('写研发实例记录失败', error)
  }
}

function pidAlive(pid) {
  const value = Number(pid)
  if (!Number.isInteger(value) || value <= 0) return false
  try {
    process.kill(value, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/** 确认这个 pid 还是 dsh（防 pid 复用后杀错进程）；查不到命令时不认，宁可不杀。 */
function looksLikeDsh(pid) {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`],
        { encoding: 'utf8', timeout: 8000, windowsHide: true },
      )
      return /dsh|DeepSeek Harness/i.test(String(out || ''))
    }
    const out = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 8000 })
    return /dsh|DeepSeek Harness/.test(out)
  } catch {
    return false
  }
}

function devProfilePackage(core) {
  try {
    return JSON.parse(readFileSync(join(devProfileDirOf(core), 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

function devInstanceView(core) {
  const profile = devProfileName(core)
  const dir = devProfileDirOf(core)
  const pkg = devProfilePackage(core)
  const packages = pkg && pkg.dependencies && typeof pkg.dependencies === 'object' ? Object.keys(pkg.dependencies) : []
  const record = readDevInstanceRecord()
  let running = null
  if (record?.pid && pidAlive(record.pid)) {
    running = { pid: Number(record.pid), url: record.url || '', at: record.at || '' }
  } else if (record?.pid) {
    saveDevInstanceRecord(null)
  }
  return {
    profile,
    dir,
    ready: Boolean(pkg),
    packages,
    running,
    url: running?.url || '',
    cli: dshCliPath(core),
    error: core.devInstanceError || '',
  }
}

/** 跑一次 dsh 并收输出；超时杀进程。 */
function runDsh(core, args, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    let child
    try {
      const plan = cliSpawnPlan(dshCliPath(core), args)
      child = spawn(plan.command, plan.args, { cwd: homedir(), env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: plan.windowsVerbatimArguments })
    } catch (error) {
      resolve({ ok: false, code: -1, output: String(error?.message || error) })
      return
    }
    let output = ''
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM')
      } catch {
        /* 已经退了 */
      }
    }, timeoutMs)
    const collect = (buf) => {
      output += buf.toString('utf8')
      if (output.length > 200_000) output = output.slice(-100_000)
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, code: -1, output: `${output}${error?.message || error}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, code, output })
    })
  })
}

/** 出错时只回最后几行，别把整棵配置树贴进面板。 */
function tailLines(text, count = 4) {
  return String(text || '').trim().split('\n').slice(-count).join('\n').slice(0, 600)
}

/** 准备研发实例：没有 profile 就按 DSH 自带的 web 模板建一个（不手写 profile 文件）。 */
async function prepareDevInstance(core) {
  const dir = devProfileDirOf(core)
  if (existsSync(join(dir, 'package.json'))) return devInstanceView(core)
  const profile = devProfileName(core)
  const result = await runDsh(core, ['--profile', profile, '--from-default-profile', 'web', '--dump-config'], 120_000)
  if (!existsSync(join(dir, 'package.json'))) {
    core.devInstanceError = `准备研发实例失败：${tailLines(result.output)}`
    throw httpError(502, `准备研发实例失败：${tailLines(result.output)}`)
  }
  core.devInstanceError = ''
  return devInstanceView(core)
}

/** 装一个研发版进研发实例：走 DSH 自己的 plugin 命令，依赖与 bundles 选择一起写。 */
async function installDevToInstance(core, name) {
  const dev = scanDevBundles(core).find((item) => item.name === name)
  if (!dev) throw httpError(404, '研发目录里没有这个插件')
  if (!dev.bundle) throw httpError(422, '这个包缺 dsh.bundle.patch，DSH 装不进来')
  await prepareDevInstance(core)
  const profile = devProfileName(core)
  const result = await runDsh(core, ['plugin', '--profile', profile, 'add', dev.dir], 180_000)
  if (!result.ok) {
    throw httpError(502, `装进研发实例失败：${tailLines(result.output)}`)
  }
  return {
    ...devInstanceView(core),
    message: `已装进研发实例（${profile}）：点「打开研发实例」看效果，本机的正式版不受影响`,
  }
}

/** 把某条更新（对方的快照）装进研发实例：只取字节、不碰本机正式版。 */
async function installUpdateToInstance(core, body = {}) {
  const nodeId = String(body.nodeId || '').trim()
  const name = String(body.name || '').trim()
  const version = String(body.version || '').trim()
  if (!nodeId || !name) throw httpError(400, '缺少来源节点或包名')
  await prepareDevInstance(core)
  const state = outgoingStateFor(core, nodeId, name)
  const applied = state.state === 'authorized' && state.applyId
    ? { applyId: state.applyId }
    : await applyToPeer(core, nodeId, name, version)
  const fetched = await installFromPeer(core, nodeId, name, version, applied.applyId, 'dev', { fetchOnly: true })
  const profile = devProfileName(core)
  const result = await runDsh(core, ['plugin', '--profile', profile, 'add', fetched.dir], 180_000)
  if (!result.ok) throw httpError(502, `装进研发实例失败：${tailLines(result.output)}`)
  return { ...devInstanceView(core), message: `已把这条更新装进研发实例（${profile}）：点「打开研发实例」看效果` }
}

async function removeDevFromInstance(core, name) {
  const profile = devProfileName(core)
  const result = await runDsh(core, ['plugin', '--profile', profile, 'remove', name], 120_000)
  if (!result.ok) throw httpError(502, `从研发实例移除失败：${tailLines(result.output)}`)
  return { ...devInstanceView(core), message: `已从研发实例移除 ${name}` }
}

/** 打开研发实例：起一个 web 实例，从 stdout 抓地址；数据目录单独一份，避免和正式实例抢。 */
async function openDevInstance(core) {
  const state = devInstanceView(core)
  if (state.running) return { ...state, message: '研发实例已经在跑' }
  if (!state.ready) await prepareDevInstance(core)
  const profile = devProfileName(core)
  const env = { ...process.env, DSH_PLUGINTOOLS_HOME: join(ROOT, '实例', profile) }
  let child
  try {
    // --no-open：不抢浏览器，地址显示在面板上，点开就在浏览器。
    const plan = cliSpawnPlan(dshCliPath(core), ['--profile', profile, '--no-open'])
    child = spawn(plan.command, plan.args, {
      cwd: homedir(),
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsVerbatimArguments: plan.windowsVerbatimArguments,
    })
  } catch (error) {
    throw httpError(502, `启动研发实例失败：${error?.message || error}`)
  }
  let output = ''
  const url = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(''), 30_000)
    const onData = (buf) => {
      output += buf.toString('utf8')
      const match = output.match(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/\?\S+/)
      if (match) {
        clearTimeout(timer)
        resolve(match[0])
      }
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    child.on('exit', () => {
      clearTimeout(timer)
      resolve('')
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve('')
    })
  })
  if (!url) {
    try {
      child.kill('SIGTERM')
    } catch {
      /* ignore */
    }
    core.devInstanceError = `研发实例没起来：${tailLines(output)}`
    throw httpError(502, `研发实例没起来：${tailLines(output)}`)
  }
  // 抓完地址就继续把管道读空，避免实例因为写满 stdout 卡住；实例本身已 detach。
  child.stdout?.resume()
  child.stderr?.resume()
  child.unref()
  saveDevInstanceRecord({ pid: child.pid, url, at: new Date().toISOString(), profile })
  return { ...devInstanceView(core), message: `研发实例已启动：${url}` }
}

function closeDevInstance(core) {
  const record = readDevInstanceRecord()
  const pid = Number(record?.pid)
  if (!pid || !pidAlive(pid)) {
    saveDevInstanceRecord(null)
    return { ...devInstanceView(core), message: '研发实例没在跑' }
  }
  try {
    if (looksLikeDsh(pid)) process.kill(pid, 'SIGTERM')
    else throw new Error('这个 pid 不是 dsh，先不动它')
  } catch (error) {
    throw httpError(502, `关闭研发实例失败：${error?.message || error}`)
  }
  saveDevInstanceRecord(null)
  return { ...devInstanceView(core), message: '研发实例已关闭' }
}

/* ------------------------------------------------------------------ 研发 */

/**
 * 研发目录里的包：可以装进本机看效果，但不能正式发布。
 *
 * 装进本机 = 把研发目录 link 进 profile（不是拷快照）：改完重启 DSH 就是新代码，
 * 这也是「研发必须装到 DSH 才看得到」的代价——同名包一台机器只有一个位置，
 * 装研发版就是临时接管正式版，所以安装记录里要留住被顶掉的那份（`replaces`）。
 */

/** 实验版条目跟当前研发目录比有没有改过：只比外表指纹，不哈希整包。 */
function devDrift(entry) {
  try {
    const current = quickSignature(entry.dir)
    if (entry.quickSig && current.sig === entry.quickSig) return null
    return { drifted: true, files: current.count, totalBytes: current.bytes }
  } catch {
    return { drifted: true, error: '目录不可读' }
  }
}

function experimentStateOf(core, name) {
  const key = devKeyOf(name)
  const entry = core.published[key]
  if (!entry) return { key, published: false, version: '', at: '', digest: '', drift: null, recipients: [] }
  return {
    key,
    published: true,
    version: entry.version || '',
    at: entry.at || '',
    digest: entry.digest || '',
    drift: devDrift(entry),
    recipients: Array.isArray(entry.recipients) ? entry.recipients : [],
    project: projectOfEntry(entry),
    note: entry.note || '',
  }
}

/** 装研发版进本机。已经跑着这一份就直接说清楚，不重复装。 */
async function installDev(core, name) {
  const dev = scanDevBundles(core).find((item) => item.name === name)
  if (!dev) throw httpError(404, '研发目录里没有这个插件')
  if (!dev.bundle) throw httpError(422, '这个包缺 dsh.bundle.patch，DSH 装不进来')
  const manager = core.manager
  if (!manager || typeof manager.installBundle !== 'function') {
    throw httpError(503, 'pluginManager 不可用：研发版要靠它 link 进 profile，只能去 DSH 插件页手动装')
  }
  const candidates = await candidateBundles(core)
  const running = (candidates.bundles || []).find((item) => item.name === name)
  try {
    if (running && sameDir(running.dir, dev.dir)) {
      return { ok: true, message: `已经在本机运行这一份（${dev.dir}）；改完重启 DSH 就是新代码` }
    }
  } catch {
    /* 目录比不了就按没装在跑处理 */
  }
  const profileManifest = readProfileManifest(profileDir())
  const savedSpec = typeof profileManifest.dependencies[name] === 'string' ? profileManifest.dependencies[name] : ''
  const declared = Boolean(savedSpec) || profileManifest.bundles.includes(name)
  const swapIn = async () => {
    if (declared) {
      await manager.removeBundle(name)
    }
    return manager.installBundle(dev.dir, { enabled: true })
  }
  // 研发版鲸工：装它等于换掉正在响应这次请求的面板，响应发不回去。先回话，再后台装。
  if (name === SELF_NAME) {
    // 自装也要留安装记录：别人顶装正式版时记 replaces，切回正式要靠它；
    // 自己走这条路不记，回滚就会变成只有手工命令可走。
    appendInstallLog(core, installEntry({
      name,
      version: dev.version || '',
      nodeId: '',
      dir: dev.dir,
      application: 'dev-install',
      publisher: { nodeId: '', name: core.identity.name, author: readPackageAuthor(dev.dir), publishedAt: '' },
      extra: { channel: 'dev', baseName: name, experimentKey: devKeyOf(name), replaces: savedSpec },
    }))
    setTimeout(() => {
      Promise.resolve(swapIn())
        .then(() => warn('研发版鲸工已装进本机（重启后生效）'))
        .catch((error) => warn('装研发版鲸工失败', error))
    }, 800)
    return { ok: true, selfUpdate: true, dir: dev.dir, message: '正在把研发版鲸工装进本机：面板会重载，约 10 秒后刷新页面' }
  }
  let result
  try {
    result = await swapIn()
  } catch (error) {
    if (declared && savedSpec) {
      try {
        await manager.installBundle(savedSpec.startsWith('link:') ? savedSpec.slice(5) : savedSpec, { enabled: true })
      } catch (restoreError) {
        warn('装研发版失败后回滚旧版也失败', restoreError)
      }
    }
    throw httpError(502, `装研发版失败：${error?.message || error}${fsHint(error)}`)
  }
  appendInstallLog(core, installEntry({
    name,
    version: dev.version,
    nodeId: '',
    dir: dev.dir,
    application: 'dev-install',
    publisher: { nodeId: '', name: core.identity.name, author: readPackageAuthor(dev.dir), publishedAt: '' },
    extra: { channel: 'dev', baseName: name, experimentKey: devKeyOf(name), replaces: savedSpec },
  }))
  return {
    ok: true,
    application: result?.application || 'unknown',
    dir: dev.dir,
    message: '已把研发版装进本机：它是从研发目录 link 进来的，改完重启 DSH 就是新代码',
  }
}

/** 复制既有插件到研发目录：只复制源码，不动本机正式版；研发是另一个空间。 */
async function copyPluginToDev(core, name) {
  const key = String(name || '').trim()
  if (!key) throw httpError(400, '缺少包名')
  const candidates = await candidateBundles(core)
  if (!candidates.available) throw httpError(503, candidates.reason)
  const bundle = candidates.bundles.find((item) => item.name === key)
  if (!bundle) throw httpError(404, '本机 profile 里没有这个插件')
  if (bundle.origin !== 'own') {
    throw httpError(403, '只能复制发布目录里你自己的源码；从鲸工下载的包是快照，要改请去发布者那里')
  }
  const roots = Array.isArray(core.config.rndDirs) ? core.config.rndDirs : []
  const root = roots[0]
  if (!root) throw httpError(500, '没有配置研发目录')
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 })
  } catch (error) {
    throw httpError(500, `建研发目录失败：${error?.message || error}`)
  }
  const target = join(root, basename(bundle.dir))
  if (existsSync(target)) throw httpError(409, `研发目录里已经有同名目录：${target}`)
  const skip = new Set(['node_modules', '.git', '.DS_Store'])
  try {
    cpSync(bundle.dir, target, {
      recursive: true,
      filter: (from) => !skip.has(basename(from)),
    })
  } catch (error) {
    throw httpError(500, `复制失败：${error?.message || error}${fsHint(error)}`)
  }
  return {
    ok: true,
    name: key,
    dir: target,
    message: `已复制到 ${target}：改那一份，本机的正式版照常跑；再点「装进实例」就能在研发实例里看效果`,
  }
}

/** 切回正式：按安装记录里的 replaces 装回被顶掉的那一份（link: 目录或换装备份）。 */
async function revertInstall(core, name) {
  const record = loadInstallRecords().get(name)
  if (!record || (record.channel !== 'dev' && record.channel !== 'stage')) throw httpError(400, '这个包不在试装状态，没有可切回的正式版记录')
  const spec = String(record.replaces || '')
  const target = spec.startsWith('link:') ? spec.slice(5) : spec.startsWith('backup:') ? spec.slice(7) : ''
  if (!target) {
    throw httpError(409, '安装记录里没有正式版的落点（多半是手工装的）；去 DSH 插件页把正式版装回来')
  }
  if (!existsSync(target)) throw httpError(404, `正式版目录不在了：${target}`)
  const manager = core.manager
  if (!manager || typeof manager.installBundle !== 'function') throw httpError(503, 'pluginManager 不可用，切不回去')
  try {
    if (typeof manager.removeBundle === 'function') await manager.removeBundle(name)
  } catch (error) {
    throw httpError(502, `先卸掉实验版失败：${error?.message || error}${fsHint(error)}`)
  }
  try {
    await manager.installBundle(target, { enabled: true })
  } catch (error) {
    throw httpError(502, `装回正式版失败：${error?.message || error}${fsHint(error)}（正式版目录还在 ${target}）`)
  }
  let restoredVersion = record.version
  try {
    restoredVersion = String(JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')).version || record.version)
  } catch {
    /* 读不到就沿用记录里的版本 */
  }
  appendInstallLog(core, installEntry({
    name,
    version: restoredVersion,
    nodeId: record.nodeId || '',
    dir: target,
    application: 'revert',
    publisher: { nodeId: record.nodeId || '', name: record.publisher || core.identity.name, author: record.publisherAuthor || '', publishedAt: record.publishedAt || '' },
    extra: { channel: '', ...(record.folder ? { folder: record.folder } : (isInside(core.config.installDir, target) ? { folder: basename(target) } : {})) },
  }))
  return { ok: true, dir: target, message: `已切回正式版（${target}）；重启 DSH 后生效` }
}

/**
 * 用一条「试装的实验版」开研发副本：把对方发来的快照复制成我的源码目录，
 * 之后我改、我点名发回去——这样 A→B→A 的来回才闭合。
 * 同名研发目录已存在时，必须显式 overwrite（旧目录进 .备份/）。
 */
async function devFromTrial(core, body = {}) {
  const name = String(body.name || '').trim()
  if (!name) throw httpError(400, '缺少包名')
  const record = loadInstallRecords().get(name)
  if (record?.dir && isOwnDir(record.dir, core.config.rndDirs)) throw httpError(400, '它已经是研发目录里的源码了，直接改就行')
  let src = record?.channel === 'dev' ? String(record.dir || '') : ''
  // 还没试装过也能拿源码：直接从那条更新所在节点取一份快照。
  const nodeId = String(body.nodeId || '').trim()
  const version = String(body.version || '').trim()
  if ((!src || !existsSync(join(src, 'package.json'))) && nodeId && nodeId !== core.identity.id && version) {
    const state = outgoingStateFor(core, nodeId, name)
    const applied = state.state === 'authorized' && state.applyId
      ? { applyId: state.applyId }
      : await applyToPeer(core, nodeId, name, version)
    const fetched = await installFromPeer(core, nodeId, name, version, applied.applyId, 'dev', { fetchOnly: true })
    src = fetched.dir
  }
  if (!src || !existsSync(join(src, 'package.json'))) {
    throw httpError(404, '拿不到这条更新的快照：让对方重新发一次，或先在实例里试一次再开副本')
  }
  const root = (core.config.rndDirs || [])[0]
  if (!root) throw httpError(500, '没有配置研发目录')
  const existing = scanDevBundles(core).find((item) => item.name === name)
  const dirName = existing ? basename(existing.dir) : String(name.split('/').pop() || name)
  const target = existing ? existing.dir : join(root, dirName)
  const overwrite = body.overwrite === true
  if (existing && !overwrite) {
    throw httpError(409, `研发目录里已有同名目录 ${dirName}；覆盖会把旧目录备份到 .备份/`)
  }
  if (!existing && existsSync(target)) {
    throw httpError(409, `研发目录里已经有 ${dirName}（装的是别的包）；换个目录名再来`)
  }
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 })
  } catch (error) {
    throw httpError(500, `建研发目录失败：${error?.message || error}`)
  }
  let backup = ''
  if (existsSync(target)) {
    backup = join(root, '.备份', `${basename(target)}-${Date.now()}`)
    try {
      mkdirSync(dirname(backup), { recursive: true, mode: 0o700 })
      renameSync(target, backup)
    } catch (error) {
      throw httpError(500, `备份旧研发目录失败：${error?.message || error}${fsHint(error)}`)
    }
  }
  const skip = new Set(['node_modules', '.git', '.DS_Store'])
  try {
    cpSync(src, target, { recursive: true, filter: (from) => !skip.has(basename(from)) })
  } catch (error) {
    throw httpError(500, `复制实验版失败：${error?.message || error}${fsHint(error)}`)
  }
  return {
    ok: true,
    dir: target,
    backup,
    message: `已开研发副本：${target}${backup ? `（旧目录备份在 ${backup}）` : ''}。改完在「我的研发」里点名发回去`,
  }
}

/** 转正：挪进发布目录、写正式版本号、重新装一次，之后就按正式包走（发布仍要人点一下）。 */
async function promoteDev(core, body = {}) {
  const name = String(body.name || '').trim()
  if (!name) throw httpError(400, '缺少包名')
  const dev = scanDevBundles(core).find((item) => item.name === name)
  if (!dev) throw httpError(404, '研发目录里没有这个插件')
  const version = String(body.version || dev.version || '').trim().replace(/^v/, '')
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw httpError(400, '转正要把版本写成 1.2.3 这样的三段')
  const previous = core.published[name]
  if (previous && compareVersions(version, previous.version) <= 0) {
    throw httpError(409, `正式线已经发到 v${previous.version}，转正版本要高于它（否则对端不会更新）`)
  }
  const roots = (core.config.ownDirs || []).filter((dir) => existsSync(dir))
  if (!roots.length) throw httpError(400, '没有可用的发布目录：先在设置里配一个再转正')
  const targetDir = join(roots[0], basename(dev.dir))
  // 从已装插件复制出来的研发副本，转正时发布目录里本来就有同名目录：
  // 先把旧源码挪进备份，再把研发目录换到这个路径（profile 的 link: 指向同一路径，不用改）。
  let backupDir = ''
  if (existsSync(targetDir)) {
    backupDir = join(roots[0], '.plugintools-backup', `${basename(dev.dir)}-${Date.now()}`)
    try {
      mkdirSync(dirname(backupDir), { recursive: true, mode: 0o700 })
      renameSync(targetDir, backupDir)
    } catch (error) {
      throw httpError(502, `备份旧源码失败：${error?.message || error}${fsHint(error)}（原目录还在 ${targetDir}）`)
    }
  }
  const manager = core.manager
  const profileManifest = readProfileManifest(profileDir())
  const declared = Boolean(profileManifest.dependencies[name]) || profileManifest.bundles.includes(name)
  // 先解绑：profile 的 link: 指着研发目录，挪走之后那个链接就断了。
  if (declared && manager && typeof manager.removeBundle === 'function') {
    try {
      await manager.removeBundle(name)
    } catch (error) {
      throw httpError(502, `先卸掉研发版失败：${error?.message || error}${fsHint(error)}`)
    }
  }
  // 写版本号：转正是正式线的起点，版本必须落进 package.json。
  try {
    const pkgFile = join(dev.dir, 'package.json')
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
    pkg.version = version
    writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`)
  } catch (error) {
    throw httpError(422, `改 package.json 版本失败：${error?.message || error}`)
  }
  try {
    renameSync(dev.dir, targetDir)
  } catch (error) {
    throw httpError(502, `挪目录失败：${error?.message || error}${fsHint(error)}（研发目录还在 ${dev.dir}）`)
  }
  // 挪走了，实验版条目必须撤下，否则对端还能拉到一份已经不存在的源码快照。
  const key = devKeyOf(name)
  if (core.published[key]) {
    delete core.published[key]
    savePublished(core)
    pruneSnapshots(SNAPSHOT_ROOT, key, 0)
  }
  let application = ''
  if (manager && typeof manager.installBundle === 'function') {
    try {
      const result = await manager.installBundle(targetDir, { enabled: true })
      application = result?.application || ''
    } catch (error) {
      throw httpError(502, `已挪到 ${targetDir}，但重新装进 profile 失败：${error?.message || error}${fsHint(error)}；去 DSH 插件页装这个目录`)
    }
  }
  return {
    ok: true,
    dir: targetDir,
    version,
    application,
    backup: backupDir,
    message: `已转正到 ${targetDir}（v${version}）${backupDir ? `，旧源码备份在 ${backupDir}` : ''}：它现在是正式包，去「插件」页点发布`,
  }
}

/** 打开目录：研发时最常用的动作是把源码目录扔到 Finder / 资源管理器。 */
async function openDirectory(core, name) {
  const dev = scanDevBundles(core).find((item) => item.name === name)
  const record = loadInstallRecords().get(name)
  const dir = dev?.dir || record?.dir || ''
  if (!dir || !existsSync(dir)) throw httpError(404, '找不到这个包的目录')
  const [command, args] = process.platform === 'darwin'
    ? ['open', [dir]]
    : process.platform === 'win32'
      ? ['explorer', [dir]]
      : ['xdg-open', [dir]]
  await new Promise((resolvePromise, reject) => {
    let child
    try {
      child = spawn(command, args, { detached: true, stdio: 'ignore' })
    } catch (error) {
      reject(httpError(502, `打不开目录：${error?.message || error}（${dir}）`))
      return
    }
    child.once('error', (error) => reject(httpError(502, `打不开目录：${error?.message || error}（${dir}）`)))
    child.once('spawn', () => {
      child.unref()
      resolvePromise()
    })
  })
  return { ok: true, dir, message: `已打开 ${dir}` }
}

/** 对端实验版：每个包只留最近发布的一条；键是 `dev:<包名>`。 */
function availableExperiments(core) {
  const records = loadInstallRecords()
  const by = new Map()
  for (const peer of core.peers.values()) {
    if (Date.now() - peer.lastSeen > core.config.offlineMs || !peer.index) continue
    for (const item of peer.index.experiments || []) {
      if (!item?.name) continue
      const base = item.baseName || slugOfDevKey(item.name)
      const record = records.get(base)
      const candidate = {
        ...item,
        baseName: base,
        nodeId: peer.id,
        nodeName: peer.name,
        addr: peer.addr,
        request: outgoingStateFor(core, peer.id, item.name),
        installedKey: record?.channel === 'dev' ? record.experimentKey || '' : '',
        installedDigest: record?.channel === 'dev' ? record.sourceDigest || '' : '',
      }
      const previous = by.get(base)
      if (!previous || String(candidate.at) > String(previous.at)) by.set(base, candidate)
    }
  }
  const list = [...by.values()]
  for (const item of list) item.update = Boolean(item.installedKey) && item.installedDigest !== item.digest
  return list.sort((a, b) => String(a.title || a.baseName).localeCompare(String(b.title || b.baseName), 'zh-Hans-CN'))
}

/** 别人定下来、发给我的预装版：每个包留最近一条，带来源与说明。 */
function availableStaging(core) {
  const records = loadInstallRecords()
  const by = new Map()
  for (const peer of core.peers.values()) {
    if (Date.now() - peer.lastSeen > core.config.offlineMs || !peer.index) continue
    for (const item of peer.index.staging || []) {
      if (!item?.name) continue
      const base = item.baseName || slugOfDevKey(item.name)
      const record = records.get(base)
      const candidate = {
        ...item,
        baseName: base,
        nodeId: peer.id,
        nodeName: peer.name,
        request: outgoingStateFor(core, peer.id, item.name),
        installedKey: record?.channel === 'stage' ? record.experimentKey || '' : '',
        installedDigest: record?.channel === 'stage' ? record.sourceDigest || '' : '',
      }
      const previous = by.get(base)
      if (!previous || String(candidate.at) > String(previous.at)) by.set(base, candidate)
    }
  }
  const list = [...by.values()]
  for (const item of list) item.update = Boolean(item.installedKey) && item.installedDigest !== item.digest
  return list.sort((a, b) => String(a.title || a.baseName).localeCompare(String(b.title || b.baseName), 'zh-Hans-CN'))
}

/** 主面板「研发」页的数据：我的研发、试装的实验版、对端实验版。 */
function devView(core, candidates) {
  const roots = Array.isArray(core.config.rndDirs) ? core.config.rndDirs : []
  const instance = devInstanceView(core)
  const inInstance = new Set(instance.packages)
  const records = loadInstallRecords()
  const bundles = candidates.bundles || []
  const experiments = availableExperiments(core)
  // 可点名的人：在线节点 + 近 7 天申请过的 + 已信任的，与审批页同一份候选（带鲸联好友名）。
  const guests = core.trust.guests || []
  const recipientCandidates = trustView(core).nodes.map((node) => ({
    id: node.id,
    name: node.name || node.id,
    online: Boolean(node.online),
    trusted: Boolean(node.trusted),
    // 鲸联好友名在信任名单里记着：点名时优先显示「人」，节点尾号做佐证。
    friendName: guests.find((guest) => guest.nodeId === node.id)?.friendName || '',
  }))
  const items = scanDevBundles(core).map((dev) => {
    const bundle = bundles.find((item) => item.name === dev.name)
    let same = false
    try {
      same = Boolean(bundle && sameDir(bundle.dir, dev.dir))
    } catch {
      same = false
    }
    // 研发目录这份源码是基于哪一版正式版改的：版本比较给界面一个「落后多少」的判据。
    // 不看运行中那一份（可能就是研发版自己），只认发布目录里的源码（origin=own）。
    // 正式版版本：优先读本机发布记录（装研发版后 profile 里就不再有那份源码，候选会缺它）；
    // 没发布过（只在本机跑）再退回发布目录里的源码版本。
    const publishedVersion = String(core.published?.[dev.name]?.version || '')
    const formal = bundles.find((item) => item.name === dev.name && item.origin === 'own')
    const formalVersion = publishedVersion || String(formal?.version || '')
    const devVersion = String(dev.version || '')
    const cmp = formalVersion && devVersion ? compareVersions(devVersion, formalVersion) : 0
    return {
      ...dev,
      installed: Boolean(bundle),
      formalVersion,
      versionGap: !formalVersion ? 'none' : !devVersion ? 'behind' : cmp < 0 ? 'behind' : cmp > 0 ? 'ahead' : 'same',
      running: same,
      runningDir: bundle?.dir || '',
      runningVersion: bundle?.version || '',
      enabled: bundle ? bundle.enabled !== false : false,
      removable: bundle ? bundle.removable !== false : false,
      self: dev.name === SELF_NAME,
      inInstance: inInstance.has(dev.name),
      transfer: core.transfers.get(devKeyOf(dev.name)) || null,
      experiment: experimentStateOf(core, dev.name),
    }
  })
  const trials = []
  for (const [name, record] of records) {
    if (record?.channel !== 'dev') continue
    if (record.dir && isOwnDir(record.dir, core.config.rndDirs)) continue
    const bundle = bundles.find((item) => item.name === name)
    if (!bundle) continue
    // 对端那条实验版现在是什么内容：拿它的 digest 与安装时记下的 sourceDigest 比。
    const remote = experiments.find((item) => item.baseName === name) || null
    trials.push({
      name,
      title: bundle.title || name,
      version: record.version || bundle.version || '',
      dir: record.dir,
      enabled: bundle.enabled !== false,
      expKey: record.experimentKey || devKeyOf(name),
      publisher: record.publisher || '',
      publisherAuthor: record.publisherAuthor || '',
      publishedAt: record.publishedAt || '',
      at: record.at || '',
      sourceDigest: record.sourceDigest || '',
      revertable: Boolean(record.replaces),
      experiment: experimentStateOf(core, name),
      remote,
      update: Boolean(remote && remote.digest !== record.sourceDigest),
    })
  }
  return {
    roots,
    missingRoots: roots.filter((dir) => !existsSync(dir)),
    candidates: recipientCandidates,
    instance,
    items,
    trials: trials.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-Hans-CN')),
    // 只列「点名到我」的实验版；接收开关关掉就一条都没有（对方名单不动）。
    experiments: core.config.showExperiments === false ? [] : experiments,
    // 预装版：我定的 + 别人发给我的一起列；项目：我发起的那些。
    staging: [
      ...Object.entries(core.published)
        .filter(([, entry]) => entry?.channel === 'stage')
        .map(([key, entry]) => ({
          ...viewOfPublished(key, entry),
          mine: true,
          nodeId: core.identity.id,
          nodeName: core.identity.name,
          request: { state: 'authorized', applyId: '', self: true },
          update: false,
        })),
      ...availableStaging(core),
    ],
    projects: Object.values(core.published)
      .filter((entry) => entry?.channel === 'dev' && entry.project?.owner === core.identity.id)
      .map((entry) => projectOfEntry(entry))
      .filter(Boolean),
  }
}

async function applyToPeer(core, nodeId, name, version) {
  const peer = core.peers.get(String(nodeId))
  if (!peer) throw httpError(404, '这个节点不在线')
  const index = await fetchIndex(core, nodeId)
  // 实验版在 experiments 数组里，申请与授权仍走同一套（键是 dev:<包名>）。
  // 技能在 skills / privateSkills 数组里（键是 skill:<name>），也不能拿插件的池子找。
  const pool = isDevKey(name)
    ? (index.experiments || [])
    : (String(name).startsWith(SKILL_PREFIX) ? peerPublishedSkills(index) : peerFormalPlugins(index))
  const plugin = pool.find((item) => item.name === name && item.version === version)
  if (!plugin) {
    throw httpError(404, isDevKey(name)
      ? '对端没有这条实验版（可能已经撤下）'
      : String(name).startsWith(SKILL_PREFIX)
        ? '对端没有发布这个技能的这个版本'
        : '对端没有发布这个包的这个版本')
  }
  const response = await signedPost(core, peer, '/v1/apply', { name, version })
  if (response.status !== 200) throw httpError(502, `申请失败（${response.status}${peerErrorText(response)}）`)
  let data
  try {
    data = JSON.parse(response.body.toString('utf8'))
  } catch {
    throw httpError(502, '申请返回不是 JSON')
  }
  if (!data?.applyId) throw httpError(502, '申请没有拿到编号')
  const record = {
    applyId: data.applyId,
    nodeId,
    nodeName: peer.name,
    name,
    // 申请时的版本可能已经被发布者更新了；以对端返回的当前发布版为准。
    version: typeof data.version === 'string' && data.version ? data.version : version,
    requestedVersion: version,
    at: Date.now(),
    state: data.state === 'authorized' ? 'authorized' : 'pending',
    until: Number(data.until) || 0,
    trusted: Boolean(data.trusted),
  }
  core.requests.outgoing[`${nodeId}:${data.applyId}`] = record
  saveRequests(core)
  return outgoingView(record)
}

async function redeemToPeer(core, nodeId, applyId, code) {
  const peer = core.peers.get(String(nodeId))
  if (!peer) throw httpError(404, '这个节点不在线')
  const response = await signedPost(core, peer, '/v1/redeem', { applyId, code })
  let data
  try {
    data = JSON.parse(response.body.toString('utf8'))
  } catch {
    data = {}
  }
  if (response.status !== 200 || !data.ok) {
    const reason = String(data.error || '')
    const message = reason === 'bad-code'
      ? '码不对：核对字母和数字（不分大小写），别把空格带进去'
      : reason === 'code-expired'
        ? '码过期了（10 分钟），让对方在「待审批」里重新生成'
        : reason === 'authorized-expired'
          ? '授权过期了（30 分钟），重新申请一次'
          : reason === 'rejected'
            ? '对方拒绝了这次申请'
            : reason === 'not-coded'
              ? '这条申请还没生成码；码可能发给了另一次申请，让对方按这条重新生成'
              : reason === 'request-not-found'
                ? '这条申请对不上号（对方重启或重新生成过），在对面点「重新申请」'
                : reason || `验证失败（${response.status}）`
    throw httpError(403, message)
  }
  const record = core.requests.outgoing[`${nodeId}:${applyId}`]
  if (record) {
    record.state = 'authorized'
    record.until = Number(data.until) || Date.now() + AUTH_TTL_MS
    // 对方把授权记到另一条申请上时，本地也跟着换编号，后面安装才对得上。
    if (data.applyId && data.applyId !== applyId) {
      delete core.requests.outgoing[`${nodeId}:${applyId}`]
      record.applyId = String(data.applyId)
      core.requests.outgoing[`${nodeId}:${record.applyId}`] = record
    }
    saveRequests(core)
  }
  return { ok: true, until: record?.until || 0 }
}

function approveRequest(core, applyId) {
  syncRequests(core)
  const item = core.requests.incoming[String(applyId)]
  if (!item) throw httpError(404, '没有这条申请')
  if (item.state === 'rejected') throw httpError(409, '这条申请已经被拒绝')
  if (item.state === 'authorized' && item.authorizedUntil > Date.now()) throw httpError(409, '这条申请已经授权过了')
  item.code = newCode()
  item.codeExpiresAt = Date.now() + CODE_TTL_MS
  item.state = 'coded'
  saveRequests(core)
  return { applyId: item.applyId, code: item.code, expiresAt: item.codeExpiresAt }
}

function rejectRequest(core, applyId) {
  syncRequests(core)
  const item = core.requests.incoming[String(applyId)]
  if (!item) throw httpError(404, '没有这条申请')
  item.state = 'rejected'
  item.code = ''
  saveRequests(core)
  return { applyId: item.applyId, state: 'rejected' }
}

function requestsView(core) {
  syncRequests(core)
  const incoming = Object.values(core.requests.incoming)
    .sort((a, b) => b.at - a.at)
    .map((item) => requestView(core, item, core.peers.get(item.nodeId)?.name))
  const outgoing = Object.values(core.requests.outgoing)
    .sort((a, b) => b.at - a.at)
    .map(outgoingView)
  return { incoming, outgoing, trust: trustView(core) }
}

/** 安装者侧：对某个节点某个包，最近一次申请处于什么状态。 */
function outgoingStateFor(core, nodeId, name) {
  const records = Object.values(core.requests.outgoing)
    .filter((item) => item.nodeId === nodeId && item.name === name)
    .sort((a, b) => b.at - a.at)
  const record = records[0]
  if (!record) return { state: 'none', applyId: '' }
  if (record.state === 'authorized' && !(record.until > Date.now())) return { state: 'expired', applyId: record.applyId, trusted: Boolean(record.trusted) }
  return { state: record.state, applyId: record.applyId, until: record.until || 0, trusted: Boolean(record.trusted) }
}

/** 一次成功安装的登记：带发布者、发布时间，以及「装完那一刻」的逐文件清单。 */
function installEntry({ name, version, nodeId, dir, application, publisher, extra = {} }) {
  const manifest = recordInstalledManifest({
    name, version, nodeId, dir,
    publisher: publisher.name,
    author: publisher.author,
    publishedAt: publisher.publishedAt,
  })
  return {
    name, version, nodeId, dir, application,
    publisher: publisher.name,
    publisherAuthor: publisher.author,
    publishedAt: publisher.publishedAt,
    digest: manifest.digest,
    manifestFile: manifest.file,
    fileCount: manifest.fileCount,
    // 实验版：channel / baseName / experimentKey / sourceDigest；接管时还有 replaces（切回正式要装回的那份）。
    ...extra,
  }
}

function appendInstallLog(core, entry) {
  try {
    appendFileSync(INSTALL_LOG, JSON.stringify({ ...entry, at: new Date().toISOString() }) + '\n')
  } catch (error) {
    warn('写安装记录失败', error)
  }
}

/** 每个包最后一次「装成功」的记录；用来区分「我开发的」与「从鲸工下载的」。 */
let installRecordsCache = { key: '', map: new Map() }

function loadInstallRecords() {
  // 面板 10 秒轮询一次，记录文件只增不改：没变就别重复解析。
  let stat
  try {
    stat = statSync(INSTALL_LOG)
  } catch {
    return new Map()
  }
  const key = `${stat.mtimeMs}:${stat.size}`
  if (installRecordsCache.key === key) return installRecordsCache.map
  const records = new Map()
  let text = ''
  try {
    text = readFileSync(INSTALL_LOG, 'utf8')
  } catch {
    return records
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let record
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    if (!record?.name) continue
    // 只有「没装成」的记录不算；adopted / replaced 是接管与换装，也算一次成功的来源登记。
    if (record.application === 'failed' || record.application === 'cancelled') continue
    records.set(record.name, record)
  }
  installRecordsCache = { key, map: records }
  return records
}

/** 某个包的全部成功安装记录（按时间顺序）。用来判断一个目录是不是鲸工登记的安装副本。 */
function installHistoryFor(name) {
  const out = []
  try {
    for (const line of readFileSync(INSTALL_LOG, 'utf8').split('\n')) {
      if (!line.trim()) continue
      const record = JSON.parse(line)
      if (record?.name !== name) continue
      if (record.application === 'failed' || record.application === 'cancelled') continue
      out.push(record)
    }
  } catch {
    /* 没有安装记录：这里不是鲸工管的目录 */
  }
  return out
}

/* ------------------------------------------------------------------ 安装后核对 */

/**
 * 装完那一刻给目录拍一张照：逐文件 sha256 写进「安装清单」。
 *
 * 拍照放在安装完成之后（包括 ensurePackageJsonExport 这类鲸工自己的补丁），
 * 所以之后出现的任何差异都只能是人改的。安装记录只存清单路径与摘要，明细在这里。
 */
function recordInstalledManifest({ name, version, nodeId, dir, publisher, author, publishedAt }) {
  try {
    return recordManifest({ dir, manifestDir: INSTALL_MANIFEST_DIR, name, version, nodeId, publisher, author, publishedAt })
  } catch (error) {
    warn(`记录安装清单失败：${name}`, error)
    return { file: '', digest: '', fileCount: 0 }
  }
}

function loadVerifyCache() {
  try {
    const parsed = JSON.parse(readFileSync(VERIFY_CACHE_FILE, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function saveVerifyCache(cache) {
  try {
    const entries = Object.entries(cache).sort((a, b) => (Number(b[1]?.at) || 0) - (Number(a[1]?.at) || 0))
    const kept = Object.fromEntries(entries.slice(0, 300))
    atomicWrite(VERIFY_CACHE_FILE, JSON.stringify(kept, null, 2))
  } catch (error) {
    warn('写核对缓存失败', error)
  }
}

/**
 * 这份安装目录跟装完那一刻比，还是不是原样。
 * 一致 → null；改过 → { changed, added, removed, modified, counts }；没法核对（旧安装、清单丢了）→ null。
 *
 * 先用外表指纹（路径/大小/mtime）判断要不要重算：没动过就直接吃缓存，
 * 动过（包括 touch）才逐文件哈希，所以「同大小改内容」也跑不掉。
 */
function localEditOf(dir, record, cache) {
  try {
    return editOf({ dir, manifestFile: record?.manifestFile, cache })
  } catch (error) {
    warn(`核对安装目录失败：${dir}`, error)
    return { edit: null, dirty: false }
  }
}

/* ------------------------------------------------------------------ 面板接口 */

function registerPanelRoutes(core, webServer) {
  const disposers = []
  const add = (route) => {
    try {
      disposers.push(webServer.register(route))
    } catch (error) {
      warn(`注册面板接口 ${route.path} 失败`, error)
    }
  }

  add({ kind: 'exact', path: '/plugintools/state', handler: (req, res) => jsonRoute(req, res, 'GET', async () => stateView(core)) })
  add({ kind: 'exact', path: '/plugintools/overview', handler: (req, res) => jsonRoute(req, res, 'GET', async () => overviewView(core)) })
  add({ kind: 'exact', path: '/plugintools/candidates', handler: (req, res) => jsonRoute(req, res, 'GET', async () => candidateBundles(core)) })
  add({
    kind: 'exact',
    path: '/plugintools/settings/detect',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => ({
      ownDirs: defaultOwnDirs({ home: homedir(), platform: process.platform }),
    })),
  })
  add({
    kind: 'exact',
    path: '/plugintools/cache/cleanup',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => cleanupCache(core)),
  })
  add({
    kind: 'exact',
    path: '/plugintools/settings',
    handler: (req, res) => {
      if ((req.method || 'GET').toUpperCase() === 'GET') return jsonRoute(req, res, 'GET', async () => settingsView(core))
      return jsonRoute(req, res, 'POST', async () => updateSettings(core, await bodyOf(req)))
    },
  })
  add({
    kind: 'exact',
    path: '/plugintools/publish',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return setPublished(core, body.name, Boolean(body.published), {
        visibility: body.visibility,
        recipients: body.recipients,
      })
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/badge',
    handler: (req, res) => jsonRoute(req, res, 'GET', async () => badgeView(core)),
  })
  add({
    kind: 'exact',
    path: '/plugintools/badge/seen',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => markBadgeSeen(core)),
  })
  add({
    kind: 'exact',
    path: '/plugintools/bundle/enabled',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return setBundleState(core, body.name, Boolean(body.enabled))
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/bundle/remove',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return removeBundleFromProfile(core, body.name)
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/install',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      const nodeId = String(body.nodeId || '')
      const name = String(body.name || '')
      const version = String(body.version || '')
      let applyId = String(body.applyId || '')
      // 私有发布对名单内节点是「点名即授权」：面板不给申请按钮，这里替它走一次申请。
      // 拿回来的仍是普通 applyId，后面的下载 / 逐文件校验 / 授权窗口完全复用原来那套。
      if (!applyId) {
        const applied = await applyToPeer(core, nodeId, name, version)
        if (applied.state !== 'authorized') {
          throw httpError(403, '还没拿到授权：先申请，等发布者在「待审批」里通过')
        }
        applyId = applied.applyId
      }
      return installFromPeer(core, nodeId, name, version, applyId)
    }),
  })
  /* 研发：本机研发版 / 实验版通道。键是 dev:<包名>，动作与正式包分开。 */
  add({
    kind: 'exact',
    path: '/plugintools/rnd/install',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return installDev(core, String(body.name || ''))
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/rnd/revert',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return revertInstall(core, String(body.name || ''))
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/rnd/promote',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => promoteDev(core, await bodyOf(req))),
  })
  add({
    kind: 'exact',
    path: '/plugintools/rnd/open',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return openDirectory(core, String(body.name || ''))
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/dev/from-trial',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return devFromTrial(core, body)
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/dev/copy',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return copyPluginToDev(core, String(body.name || ''))
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/dev/instance',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      const action = String(body.action || 'state')
      if (action === 'prepare') return prepareDevInstance(core)
      if (action === 'open') return openDevInstance(core)
      if (action === 'close') return closeDevInstance(core)
      if (action === 'install') return installDevToInstance(core, String(body.name || ''))
      if (action === 'installSnapshot') return installUpdateToInstance(core, body)
      if (action === 'remove') return removeDevFromInstance(core, String(body.name || ''))
      return devInstanceView(core)
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/staging/publish',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => publishStaging(core, await bodyOf(req))),
  })
  add({
    kind: 'exact',
    path: '/plugintools/staging/release',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => releaseStaging(core, await bodyOf(req))),
  })
  add({
    kind: 'exact',
    path: '/plugintools/staging/remove',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => removeStaging(core, String((await bodyOf(req)).name || ''))),
  })
  add({
    kind: 'exact',
    path: '/plugintools/experiment/publish',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => publishExperiment(core, await bodyOf(req))),
  })
  add({
    kind: 'exact',
    path: '/plugintools/experiment/install',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return installFromPeer(core, body.nodeId, String(body.name || ''), String(body.version || ''), String(body.applyId || ''), String(body.channel || 'dev'))
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/skill/publish',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => publishSkill(core, await bodyOf(req))),
  })
  add({
    kind: 'exact',
    path: '/plugintools/skill/download',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return downloadSkillFromPeer(core, body.nodeId, String(body.name || ''), String(body.version || ''), String(body.applyId || ''))
    }),
  })
  add({ kind: 'exact', path: '/plugintools/requests', handler: (req, res) => jsonRoute(req, res, 'GET', async () => requestsView(core)) })
  add({
    kind: 'exact',
    path: '/plugintools/requests/approve',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return approveRequest(core, body.applyId)
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/requests/reject',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return rejectRequest(core, body.applyId)
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/trust',
    handler: (req, res) => {
      if ((req.method || 'GET').toUpperCase() === 'GET') return jsonRoute(req, res, 'GET', async () => trustView(core))
      return jsonRoute(req, res, 'POST', async () => {
        const body = await bodyOf(req)
        const action = String(body.action || 'add')
        if (action === 'remove') return removeTrustGuest(core, body.nodeId)
        if (action === 'unbind') return unbindFriend(core, body.friendId)
        return addTrustGuest(core, body)
      })
    },
  })
  // 鲸联好友的头像：data URL 解成图片按需返回，不塞进 requests 的 JSON（每 5 秒轮询一次）。
  add({
    kind: 'exact',
    path: '/plugintools/trust/avatar',
    handler: (request, response) => {
      if ((request.method || 'GET').toUpperCase() !== 'GET') {
        response.writeHead(405, { allow: 'GET' })
        response.end()
        return
      }
      try {
        const url = new URL(request.url || '/', 'http://localhost')
        const avatar = readWhaleFriendAvatar(url.searchParams.get('friendId') || '')
        if (!avatar) {
          response.writeHead(404, { 'cache-control': 'no-store' })
          response.end()
          return
        }
        response.writeHead(200, {
          'content-type': avatar.mime,
          'content-length': avatar.data.length,
          'cache-control': 'private, max-age=600',
        })
        response.end(avatar.data)
      } catch (error) {
        warn('读鲸联好友头像失败', error)
        response.writeHead(500, { 'cache-control': 'no-store' })
        response.end()
      }
    },
  })
  add({
    kind: 'exact',
    path: '/plugintools/outgoing/apply',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return applyToPeer(core, body.nodeId, String(body.name || ''), String(body.version || ''))
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/outgoing/redeem',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return redeemToPeer(core, body.nodeId, String(body.applyId || ''), String(body.code || ''))
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/rename',
    handler: (req, res) => jsonRoute(req, res, 'POST', async () => {
      const body = await bodyOf(req)
      return saveIdentityName(core, body.name)
    }),
  })
  add({
    kind: 'exact',
    path: '/plugintools/node',
    handler: (req, res) => jsonRoute(req, res, 'GET', async () => {
      const url = new URL(req.url || '/', 'http://localhost')
      return fetchIndex(core, url.searchParams.get('id') || '')
    }),
  })

  return () => {
    for (const dispose of disposers.splice(0)) {
      try {
        dispose()
      } catch {
        /* ignore */
      }
    }
  }
}

function stateView(core) {
  sweep(core)
  return {
    identity: { id: core.identity.id, name: core.identity.name },
    version: VERSION,
    protocol: PROTOCOL,
    dataPort: core.dataPort || core.config.dataPort,
    published: Object.entries(core.published).map(([name, entry]) => viewOfPublished(name, entry)),
    nodes: [...core.peers.values()]
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .map((peer) => ({
        id: peer.id,
        name: peer.name,
        addr: peer.addr,
        port: peer.port,
        count: peer.count,
        lastSeen: peer.lastSeen,
        online: Date.now() - peer.lastSeen <= core.config.offlineMs,
      })),
  }
}

const MAX_INDEX_NODES = 12

/** 粗略语义版本：只比 major.minor.patch，忽略 prerelease。够做「有没有新版」。 */
function compareVersions(left, right) {
  const normalize = (value) => String(value || '0').replace(/^v/, '').split('-')[0].split('.').map((part) => parseInt(part, 10) || 0)
  const a = normalize(left)
  const b = normalize(right)
  for (let index = 0; index < 3; index += 1) {
    const diff = (a[index] || 0) - (b[index] || 0)
    if (diff) return diff > 0 ? 1 : -1
  }
  return 0
}

/** 已发布快照与本地目录是否已经不一致。 */
function publishDrift(core, entry) {
  try {
    const current = buildManifest(entry.dir)
    const cached = Array.isArray(entry.files) ? entry.files : []
    const same = current.files.length === cached.length
      && current.totalBytes === entry.totalBytes
      && current.files.every((file, index) => cached[index]?.path === file.path && cached[index]?.sha256 === file.sha256)
    return same ? null : { drifted: true, files: current.files.length, totalBytes: current.totalBytes }
  } catch {
    return { drifted: true, error: '目录不可读' }
  }
}

/** 刷新在线节点的发布清单，给「可安装」和「更新」提供数据。 */
async function refreshNodeIndexes(core) {
  const now = Date.now()
  const online = [...core.peers.values()]
    .filter((peer) => now - peer.lastSeen <= core.config.offlineMs && peer.port)
    .slice(0, MAX_INDEX_NODES)
  await Promise.allSettled(online.map((peer) => fetchIndex(core, peer.id)))
}

/** 「从鲸工下载的」有没有新版本：发布者在线、还挂着这个包、版本更高。 */
function updateOf(core, source, installed) {
  if (!source?.nodeId) return null
  const peer = core.peers.get(source.nodeId)
  if (!peer) return { available: false, reason: '发布者不在线' }
  if (!peer.index) return { available: false, reason: '还没读到它的发布清单' }
  const plugin = peerFormalPlugins(peer).find((item) => item.name === (source.name || installed.name))
  if (!plugin) return { available: false, reason: '发布者已下架这个包（或不再把你列在发布名单里）' }
  if (compareVersions(plugin.version, installed.version) <= 0) return { available: false, reason: '' }
  return {
    available: true,
    version: plugin.version,
    nodeId: peer.id,
    nodeName: peer.name,
    files: plugin.files,
    totalBytes: plugin.totalBytes,
    /** 私有发布且我在名单里：更新按钮直接走安装（服务端自动申请），不再要码。 */
    private: plugin.visibility === 'private',
  }
}

/** 主面板三列的数据：已安装（分来源）/ 我发布的 / 局域网可安装（未安装）。 */
async function overviewView(core) {
  sweep(core)
  syncRequests(core)
  await refreshNodeIndexes(core)
  // 发布者可能刚把我设成信任访客：拉完 index 先把「已授权」补回本地申请记录，按钮才不会还停在「填码」。
  reconcileOutgoing(core)
  const candidates = await candidateBundles(core)
  const records = loadInstallRecords()
  const installedNames = new Set()
  const installed = []
  // 磁盘上真实存在的包名：不管声明没声明，都不该再提示「安装」（装了只会撞目录）。
  const onDisk = scanInstalledBundles(profileDir())
  for (const local of onDisk) if (local.declared || local.selected) installedNames.add(local.name)

  // 在线节点发布过的包名 → 认领用：本机那份没走过鲸工，但只要对方挂着同名包，
  // 它就是「我们发布出去的插件」，归到「从鲸工下载的」，后续更新也走这条线。
  const publishedByPeer = new Map()
  for (const peer of core.peers.values()) {
    if (Date.now() - peer.lastSeen > core.config.offlineMs || !peer.index) continue
    for (const plugin of peerFormalPlugins(peer)) {
      if (!plugin?.name) continue
      const existing = publishedByPeer.get(plugin.name)
      if (!existing || compareVersions(plugin.version, existing.version) > 0) {
        publishedByPeer.set(plugin.name, { nodeId: peer.id, nodeName: peer.name, name: plugin.name, version: plugin.version })
      }
    }
  }

  if (candidates.available) {
    for (const bundle of candidates.bundles) {
      installedNames.add(bundle.name)
      // 研发版（link 自研发目录）也列进「已安装」：它确实是装着的，从列表里消失比两列各有一种身份更糟。
      // 身份靠 origin=dev 区分，前端归到「本机源码」并标「研发版」。
      const record = records.get(bundle.name)
      let origin = bundle.origin
      let installedFrom = bundle.installedFrom || null
      let source = record
      let author = bundle.author
      let authorFrom = bundle.authorFrom || 'package'
      if (origin === 'other') {
        const peerPlugin = publishedByPeer.get(bundle.name)
        if (peerPlugin) {
          origin = 'plugintools'
          source = peerPlugin
          installedFrom = {
            nodeId: peerPlugin.nodeId,
            nodeName: peerPlugin.nodeName,
            version: peerPlugin.version,
            at: null,
            adopted: true,
          }
          // 认领到某个节点发布的同名包：作者也跟着发布清单走，不据为本机所有。
          if (peerPlugin.author) {
            author = peerPlugin.author
            authorFrom = 'publisher'
          }
        }
      }
      const entry = core.published[bundle.name]
      // 更新能力只看「对端有没有更高的版本」，跟这条归到哪一组无关：
      // 手工装在 ownDirs 里、或者落在「其他」的包，同样能申请升级。
      const peerCopy = publishedByPeer.get(bundle.name)
      const updateSource = source || peerCopy
      installed.push({
        name: bundle.name,
        version: bundle.version,
        dir: bundle.dir,
        title: bundle.title,
        summary: bundle.summary,
        description: bundle.description,
        entries: Array.isArray(bundle.entries) ? bundle.entries : [],
        rows: bundle.rows,
        origin,
        localSource: Boolean(bundle.localSource),
        author,
        authorFrom,
        transfer: core.transfers.get(bundle.name) || null,
        published: Boolean(entry),
        drift: entry ? publishDrift(core, entry) : null,
        update: updateSource ? updateOf(core, updateSource, bundle) : null,
        updateRequest: updateSource ? outgoingStateFor(core, updateSource.nodeId || '', bundle.name) : null,
        installedFrom,
        adopted: Boolean(installedFrom?.adopted),
        undeclared: Boolean(bundle.undeclared),
        enabled: bundle.enabled !== false,
        removable: bundle.removable !== false,
        readOnlyReason: bundle.readOnlyReason || '',
        self: Boolean(bundle.self),
      })
    }
  }

  // 装来的包是快照，不是源码：跟「装完那一刻」的清单比，改过就标出来。
  // 旧安装没有清单（这个机制之前装的），不猜、不标，等重装一次自然有。
  const verifyCache = loadVerifyCache()
  let verifyDirty = false
  for (const item of installed) {
    const record = records.get(item.name)
    if (!record) continue
    item.publisher = record.publisher || ''
    item.publisherAuthor = record.publisherAuthor || record.author || ''
    item.publishedAt = record.publishedAt || ''
    if (!record.dir || !record.manifestFile) continue
    try {
      if (!sameDir(record.dir, item.dir)) continue
    } catch {
      continue
    }
    const checked = localEditOf(item.dir, record, verifyCache)
    item.localEdit = checked.edit
    if (checked.dirty) verifyDirty = true
  }
  if (verifyDirty) saveVerifyCache(verifyCache)

  // 「我发布的」只列正式条目：dev: / stage: 是研发线自己的东西，归研发页。
  // 不滤掉的话同一个包会在这个列表里出现两次（正式一条、研发一条），而且每次开面板
  // 都要给研发目录算一遍全量摘要。
  const published = Object.entries(core.published)
    .filter(([, entry]) => !entry?.channel)
    .map(([name, entry]) => {
      const installs = installationsOf(core, name)
      return {
        ...viewOfPublished(name, entry),
        drift: publishDrift(core, entry),
        /** 发布者自己的视图：名单与安装终端只在本机面板出现，不进 index。 */
        recipients: privateRecipientViews(core, entry),
        installs: installs.map((installed) => ({
          ...installed,
          /** 终端装的版本落后当前发布版：面板上标「待更新」，不用自己比版本号。 */
          behind: compareVersions(entry.version, installed.version) > 0,
        })),
        installCount: installs.length,
      }
    })

  const availableMap = new Map()
  for (const peer of core.peers.values()) {
    if (Date.now() - peer.lastSeen > core.config.offlineMs || !peer.index) continue
    for (const plugin of peerFormalPlugins(peer)) {
      if (!plugin?.name || installedNames.has(plugin.name)) continue
      const candidate = {
        name: plugin.name,
        version: plugin.version,
        title: plugin.title || plugin.name,
        summary: plugin.summary || plugin.description || '',
        description: plugin.description || '',
        author: plugin.author || '',
        /** 私有发布：我是名单内的人，安装 / 更新不用再申请、填码（见 install 路由的自动申请）。 */
        private: plugin.visibility === 'private',
        entries: Array.isArray(plugin.entries) ? plugin.entries : [],
        files: plugin.files,
        totalBytes: plugin.totalBytes,
        rows: Array.isArray(plugin.rows) ? plugin.rows : [],
        nodeId: peer.id,
        nodeName: peer.name,
        addr: peer.addr,
        request: outgoingStateFor(core, peer.id, plugin.name),
        transfer: core.transfers.get(plugin.name) || null,
      }
      const existing = availableMap.get(plugin.name)
      if (!existing || compareVersions(candidate.version, existing.version) > 0) availableMap.set(plugin.name, candidate)
    }
  }

  return {
    identity: { id: core.identity.id, name: core.identity.name },
    protocol: PROTOCOL,
    dataPort: core.dataPort || core.config.dataPort,
    version: VERSION,
    available: candidates.available,
    availableReason: candidates.reason,
    warning: core.trustWarning || core.instanceWarning || core.lastError || '',
    nodes: [...core.peers.values()]
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .map((peer) => ({
        id: peer.id,
        name: peer.name,
        addr: peer.addr,
        online: Date.now() - peer.lastSeen <= core.config.offlineMs,
        count: peer.count,
        trusted: isTrusted(core, peer.id),
      })),
    installed,
    published,
    /** 私有发布时可选的人：信任访客 + 在线节点 + 近 7 天来申请过的节点（与审批页同一份候选）。 */
    publishCandidates: trustView(core).nodes.map((node) => ({
      id: node.id,
      name: node.name || node.id,
      online: Boolean(node.online),
      trusted: Boolean(node.trusted),
      friendName: (core.trust.guests || []).find((guest) => guest.nodeId === node.id)?.friendName || '',
    })),
    /** 这台机器有没有发布过任何东西：发不出去的人最该看到的一句真话。 */
    neverPublished: !existsSync(PUBLISHED_FILE),
    publishRoots: (Array.isArray(core.config.ownDirs) ? core.config.ownDirs : [])
      .map((dir) => (dir.startsWith(homedir()) ? `~${dir.slice(homedir().length)}` : dir)),
    incomingCount: Object.values(core.requests.incoming).filter((item) => item.state === 'pending' || item.state === 'coded').length,
    availablePlugins: [...availableMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
    /** 技能是另一类资产：本机领域、我发布的、技能库、局域网可下载。 */
    skills: skillsOverview(core),
    /** 研发是第三条通道：我的研发、试装的实验版、共享给我的研发版（只列点名到我的人）。 */
    dev: devView(core, candidates),
  }
}

/* ------------------------------------------------------------------ 左栏提醒 */

function loadBadgeSeen() {
  try {
    const value = JSON.parse(readFileSync(BADGE_FILE, 'utf8'))
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

function saveBadgeSeen(snapshot) {
  atomicWrite(BADGE_FILE, JSON.stringify({
    available: snapshot.available,
    updates: snapshot.updates,
    at: new Date().toISOString(),
  }, null, 2))
}

function badgeSnapshotOf(overview) {
  const available = {}
  for (const item of overview.availablePlugins || []) {
    if (item?.name) available[item.name] = String(item.version || '')
  }
  const updates = {}
  for (const item of overview.installed || []) {
    if (item?.name && item.update) updates[item.name] = String(item.update.version || '')
  }
  return { available, updates, incoming: Number(overview.incomingCount) || 0 }
}

function diffBadge(seen, snapshot) {
  const fresh = Object.entries(snapshot.available).filter(([name, version]) => seen.available?.[name] !== version).length
  const updates = Object.entries(snapshot.updates).filter(([name, version]) => seen.updates?.[name] !== version).length
  return { incoming: snapshot.incoming, fresh, updates, total: snapshot.incoming + fresh + updates }
}

/** 左栏红点：待审批 + 新发布 + 可更新；首次没有已读位置时把眼前这批当已知。 */
async function badgeView(core) {
  const overview = await overviewView(core)
  const snapshot = badgeSnapshotOf(overview)
  const seen = loadBadgeSeen()
  if (!seen) {
    saveBadgeSeen(snapshot)
    return { incoming: snapshot.incoming, fresh: 0, updates: 0, total: snapshot.incoming, initialized: true }
  }
  return diffBadge(seen, snapshot)
}

/** 打开面板即把「可装 / 可更新」记为已见；待审批不清，那是要去处理的待办。 */
async function markBadgeSeen(core) {
  const overview = await overviewView(core)
  const snapshot = badgeSnapshotOf(overview)
  saveBadgeSeen(snapshot)
  return { incoming: snapshot.incoming, total: snapshot.incoming }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function httpError(status, message) {
  return new HttpError(status, message)
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

async function jsonRoute(request, response, method, run) {
  if ((request.method || 'GET').toUpperCase() !== method) {
    response.writeHead(405, { allow: method })
    response.end()
    return
  }
  try {
    const value = await run()
    sendJson(response, 200, value)
  } catch (error) {
    sendJson(response, error instanceof HttpError ? error.status : 500, { error: error?.message || 'unknown' })
  }
}

function bodyOf(request) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > 64 * 1024) {
        rejectPromise(httpError(413, '请求体过大'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      try {
        resolvePromise(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
      } catch {
        rejectPromise(httpError(400, '请求体不是 JSON'))
      }
    })
    request.on('error', rejectPromise)
  })
}

/* ------------------------------------------------------------------ 工具（只读） */

function nodesTool(core) {
  return {
    name: 'plugintools_nodes',
    description:
      '看同一网段里装了鲸工的 DSH 节点，以及各自发布了哪些插件（名称、版本、大小、包含几行）、只发给你的私有插件、实验版（研发中的半成品，装它会顶掉本机正式版）与技能（标题、版本、文件数，含只发给你的私有技能）。只读；安装/下载要人在「鲸工」面板里确认，Agent 不能替用户装。用户问「局域网里有什么插件可装 / 有什么技能可下载 / 谁发布了什么 / 有哪些实验版」时用。',
    parameters: {
      type: 'object',
      properties: {
        includePlugins: { type: 'boolean', description: '是否顺带拉取每个在线节点的插件清单，默认 true。' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: renderNodes(value) }] },
    async execute(args) {
      const includePlugins = args?.includePlugins !== false
      const nodes = [...core.peers.values()]
        .sort((a, b) => b.lastSeen - a.lastSeen)
        .map((peer) => ({ id: peer.id, name: peer.name, addr: peer.addr, online: Date.now() - peer.lastSeen <= core.config.offlineMs }))
      if (includePlugins) {
        for (const node of nodes) {
          if (!node.online) continue
          try {
            const index = await fetchIndex(core, node.id)
            node.plugins = (index.plugins || []).map((plugin) => ({
              name: plugin.name,
              version: plugin.version,
              description: plugin.description,
              files: plugin.files,
              totalBytes: plugin.totalBytes,
            }))
            node.privatePlugins = (index.privatePlugins || []).map((plugin) => ({
              name: plugin.name,
              version: plugin.version,
              description: plugin.description,
              files: plugin.files,
              totalBytes: plugin.totalBytes,
            }))
            node.skills = (index.skills || []).map((skill) => ({
              name: skill.name,
              title: skill.title,
              version: skill.version,
              description: skill.description,
              files: skill.files,
              totalBytes: skill.totalBytes,
            }))
            node.privateSkills = (index.privateSkills || []).map((skill) => ({
              name: skill.name,
              title: skill.title,
              version: skill.version,
              description: skill.description,
              files: skill.files,
              totalBytes: skill.totalBytes,
            }))
            node.experiments = (index.experiments || []).map((item) => ({
              name: item.name,
              baseName: item.baseName || item.name,
              title: item.title,
              version: item.version,
              digest: item.digest,
              description: item.description,
              files: item.files,
              totalBytes: item.totalBytes,
            }))
          } catch (error) {
            node.pluginsError = error?.message || String(error)
          }
        }
      }
      return { identity: { id: core.identity.id, name: core.identity.name }, nodes }
    },
  }
}

function pluginTool(core) {
  return {
    name: 'plugintools_plugin',
    description:
      '读鲸工里某个节点发布的插件详情：版本、包含哪些插件行、文件数、大小、发布者。只读。安装仍要人在面板里确认。',
    parameters: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', description: '节点 ID（plugintools_nodes 返回的 id）。' },
        name: { type: 'string', description: '插件包名，如 dsh-notes-kit。' },
      },
      required: ['nodeId', 'name'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: renderPlugin(value) }] },
    async execute(args) {
      const nodeId = String(args?.nodeId || '')
      const name = String(args?.name || '')
      if (!nodeId || !name) throw httpError(400, '需要 nodeId 和 name')
      const index = await fetchIndex(core, nodeId)
      // 实验版也能查：键是 dev:<包名>，给 Agent 读详情用。
      const plugin = (index.plugins || []).find((item) => item.name === name)
        || (index.privatePlugins || []).find((item) => item.name === name)
        || (index.experiments || []).find((item) => item.name === name || item.baseName === name)
      if (!plugin) throw httpError(404, '这个节点没有发布这个包')
      return { node: { id: index.node?.id || nodeId, name: index.node?.name || '' }, plugin }
    },
  }
}

function renderNodes(value) {
  const lines = [`鲸工 · ${value.identity?.name || ''}（${value.identity?.id || ''}）`]
  const nodes = Array.isArray(value.nodes) ? value.nodes : []
  if (nodes.length === 0) {
    lines.push('本网段还没有发现其他装了鲸工的节点。')
    return lines.join('\n')
  }
  for (const node of nodes) {
    lines.push(`\n${node.name}（${node.id} · ${node.online ? '在线' : '离线'} · ${node.addr || ''}）`)
    if (node.pluginsError) {
      lines.push(`  清单读取失败：${node.pluginsError}`)
      continue
    }
    const plugins = Array.isArray(node.plugins) ? node.plugins : []
    const privatePlugins = Array.isArray(node.privatePlugins) ? node.privatePlugins : []
    const skills = Array.isArray(node.skills) ? node.skills : []
    const privateSkills = Array.isArray(node.privateSkills) ? node.privateSkills : []
    const experiments = Array.isArray(node.experiments) ? node.experiments : []
    if (plugins.length === 0 && privatePlugins.length === 0 && skills.length === 0 && privateSkills.length === 0 && experiments.length === 0) {
      lines.push('  （没有发布任何插件或技能）')
      continue
    }
    for (const plugin of plugins) {
      lines.push(`  · 插件 ${plugin.name}@${plugin.version}（${formatBytes(plugin.totalBytes || 0)}，${plugin.files || 0} 个文件）`)
    }
    for (const plugin of privatePlugins) {
      lines.push(`  · 私有插件 ${plugin.name}@${plugin.version}（${formatBytes(plugin.totalBytes || 0)}，${plugin.files || 0} 个文件）· 只有被点名的人能看到`)
    }
    for (const item of experiments) {
      lines.push(`  · 实验版 ${item.baseName || item.name}@${item.version}（${formatBytes(item.totalBytes || 0)}，${item.files || 0} 个文件）· 装它会顶掉本机的正式版，要有人的确认`)
    }
    for (const skill of skills) {
      lines.push(`  · 技能 ${skill.title || skill.name}@${skill.version}（${formatBytes(skill.totalBytes || 0)}，${skill.files || 0} 个文件）`)
    }
    for (const skill of privateSkills) {
      lines.push(`  · 私有技能 ${skill.title || skill.name}@${skill.version}（${formatBytes(skill.totalBytes || 0)}，${skill.files || 0} 个文件）· 只有被点名的人能看到`)
    }
  }
  return lines.join('\n')
}

function renderPlugin(value) {
  const plugin = value?.plugin || {}
  return [
    `${value?.node?.name || ''} 发布的 ${plugin.name}@${plugin.version}`,
    `文件 ${plugin.files} 个，共 ${formatBytes(plugin.totalBytes || 0)}`,
    plugin.description ? `说明：${plugin.description}` : '',
    '安装：打开「鲸工」面板，选中这个节点，点安装并在确认弹层里核对。',
  ].filter(Boolean).join('\n')
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}
