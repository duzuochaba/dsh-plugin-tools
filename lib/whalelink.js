/**
 * 鲸工 · 鲸联好友（只读）
 *
 * 鲸工与鲸联各用一把 Ed25519：鲸联 ID 是「JL + 4 字节指纹」，鲸工节点 ID 是「YX + 4 字节指纹」。
 * 指纹算法相同，但**密钥不同**——两个指纹不一样，也没有任何签名能证明「这把鲸工密钥属于这个好友」。
 * 所以认人只能由人在面板里把好友绑到 TA 的鲸工节点上（绑定记录由调用方存进 `信任.json`）。
 * 这里只负责把本机鲸联好友列出来：不写盘、不碰网络。
 *
 * 头像单独一个出口：好友文件里的头像是 base64 data URL（一张几十 KB），
 * 塞进每 5 秒轮询的 `/plugintools/requests` 会把响应撑大；面板改为按 friendId 拉图片。
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 公开插件 dsh-whale-link 的鲸联 ID：JL + 8 位十六进制指纹。 */
const WHALE_ID = /^JL[0-9A-Fa-f]{8}$/
/** 头像只放行这几种图片类型；data URL 里出现别的（svg / html）一律不认。 */
const AVATAR_TYPES = {
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
}

/** 解析 `~` 开头的路径；其它写法原样返回。 */
function expandHome(value, home) {
  const text = String(value || '')
  if (text === '~') return home
  if (text.startsWith('~/') || text.startsWith('~\\')) return join(home, text.slice(2))
  return text
}

/**
 * 读哪个目录下的好友文件：
 *   - 设了环境变量 DSH_WHALELINK_HOME → 用它（与 dsh-whale-link 的约定一致）；
 *   - 否则读公开插件 dsh-whale-link 的唯一默认根 `~/.dsh/whale-link`。
 * 好友文件是 `<根>/好友.json`，结构为 `{ friends: [...] }`；不读任何旧根。
 */
function friendRoots({ home = homedir(), env = process.env } = {}) {
  const override = String(env?.DSH_WHALELINK_HOME || '').trim()
  if (override) return [expandHome(override, home)]
  return [join(home, '.dsh', 'whale-link')]
}

function idOf(item) {
  const id = String(item?.id || '').toUpperCase()
  return WHALE_ID.test(id) ? id : ''
}

/** 读一份好友文件；缺文件、坏 JSON 都继续试下一处。 */
function loadFriendFile({ home = homedir(), env = process.env } = {}) {
  for (const root of friendRoots({ home, env })) {
    const file = join(root, '好友.json')
    if (!existsSync(file)) continue
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      // 好友文件里也存 pending-in / pending-out；只认已经互为好友的 state === 'friend'。
      const list = Array.isArray(parsed?.friends) ? parsed.friends.filter((friend) => friend?.state === 'friend') : []
      return { available: true, root, source: 'friends', list }
    } catch {
      /* 文件在但读不了：试下一处，读不到就当作没有 */
    }
  }
  return { available: false, root: '', source: '', list: [] }
}

/**
 * 读本机鲸联好友。缺文件、坏 JSON、没装鲸联都不报错：返回 `available: false`，
 * 鲸工的信任访客照常按节点加，只是少了「鲸联好友」这一层候选。
 */
export function readWhaleFriends({ home = homedir(), env = process.env } = {}) {
  const loaded = loadFriendFile({ home, env })
  const friends = loaded.list
    .filter((item) => idOf(item))
    .map((item) => ({
      friendId: idOf(item),
      name: String(item.name || item.id).slice(0, 40),
      since: typeof item.since === 'string' ? item.since : '',
    }))
  return { available: loaded.available, root: loaded.root, source: loaded.source, friends }
}

/**
 * 取某个鲸联好友的头像（data URL 解成字节）。找不到、不是图片、解不出来都返回 null，
 * 面板回退到首字母圆标，不报错。
 */
export function readWhaleFriendAvatar(friendId, { home = homedir(), env = process.env } = {}) {
  const id = idOf({ id: friendId })
  if (!id) return null
  const friend = loadFriendFile({ home, env }).list.find((item) => idOf(item) === id)
  if (!friend) return null
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(String(friend.avatar || '').trim())
  if (!match) return null
  const mime = AVATAR_TYPES[match[1].toLowerCase()]
  if (!mime) return null
  try {
    const data = Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
    if (!data.length || data.length > 4 * 1024 * 1024) return null
    return { mime, data }
  } catch {
    return null
  }
}
