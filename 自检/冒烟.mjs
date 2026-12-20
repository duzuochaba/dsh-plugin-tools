/**
 * 鲸工 · 冒烟（真的把 Host 跑起来）
 *
 * 为什么要有它：自检/协议.mjs 只做静态检查，抓不到「函数体里引用了一个不存在的常量」——
 * 0.9.11 就是因为 `ENTRY_RULES` 被误删，面板一开就 ReferenceError，而静态自检全绿。
 *
 * 这里用临时 HOME 起一份真插件、建一个假 profile，直接调面板接口；
 * 任何 ReferenceError / 500 都会当场失败。
 *
 * 跑：node 自检/冒烟.mjs        退出码 0 = 通过
 */

import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { idOf, signaturePayload } from '../lib/protocol.js'

const home = mkdtempSync(join(tmpdir(), 'ct-smoke-'))
// 先把 HOME 指到临时目录，再 import —— ROOT / 身份 / 设置都落在临时目录里，不碰真数据。
process.env.HOME = home
process.env.USERPROFILE = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR
delete process.env.DSH_PROFILE

const profile = join(home, '.dsh', 'profiles', 'desktop')
const pluginDir = join(home, '.dsh', 'plugins', 'demo')

mkdirSync(join(profile, 'node_modules'), { recursive: true })
writeFileSync(join(profile, 'package.json'), JSON.stringify({
  dependencies: { 'dsh-demo': `link:${pluginDir}` },
  dsh: { profile: { bundles: ['dsh-demo'] } },
}, null, 2))
mkdirSync(pluginDir, { recursive: true })
writeFileSync(join(pluginDir, 'package.json'), JSON.stringify({
  name: 'dsh-demo',
  version: '0.1.0',
  author: 'Demo Author',
  dsh: { bundle: { patch: './cordis.patch.yml' } },
}))
// 一个座位注册，用来验证「扫入口」这条链真的跑得通（ENTRY_RULES 就是在这条链上炸的）。
writeFileSync(join(pluginDir, 'client.js'), "ctx.slots.register({ name: 'sidebar.panellist', id: 'demo' })\n")

// 研发目录里的包：装在本机、但 origin = dev，不能正式发布；实验版走 dev: 通道。
const devDir = join(home, '.dsh', 'plugin-tools', 'dev-plugins', 'demo-dev')
mkdirSync(devDir, { recursive: true })
writeFileSync(join(devDir, 'package.json'), JSON.stringify({
  name: 'dsh-dev',
  version: '0.2.0',
  author: 'Demo Author',
  dsh: { bundle: { patch: './cordis.patch.yml' } },
}))
writeFileSync(join(devDir, 'client.js'), "ctx.slots.register({ name: 'main', id: 'demo-dev' })\n")

// 扮演一个对端节点：它有一条「向我申请」的旧记录，设为信任访客后应当免码。
const peer = generateKeyPairSync('ed25519')
const peerId = idOf(peer.publicKey)
const peerPub = peer.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
// 第二个节点：不在研发版名单里，应该连「有这条实验版」都看不到。
const other = generateKeyPairSync('ed25519')
const otherId = idOf(other.publicKey)
const otherPub = other.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

// 一个技能领域：鲸工只负责发布/下载，不往技能根里写。
const skillDir = join(home, '.dsh', 'skills', '示例技能')
mkdirSync(join(skillDir, '工序'), { recursive: true })
writeFileSync(join(skillDir, 'SKILL.md'), [
  '---',
  'name: demo-skill',
  'description: 冒烟用的示例技能：说明整个领域可以一起发布。',
  'version: 0.1.0',
  '---',
  '',
  '# 示例技能',
  '',
  '这是入口，工序在 `工序/`。',
].join('\n'))
writeFileSync(join(skillDir, '工序', '做.mjs'), "console.log('step')\n")

mkdirSync(join(home, '.dsh', 'plugin-tools'), { recursive: true })
// 鲸联好友：头像是一张 1×1 PNG 的 data URL，用来验证头像路由只回图片字节。
mkdirSync(join(home, '.dsh', 'whale-link'), { recursive: true })
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
writeFileSync(join(home, '.dsh', 'whale-link', '好友.json'), JSON.stringify({
  friends: [{ id: 'JL1234ABCD', name: '演示用户', state: 'friend', avatar: `data:image/png;base64,${TINY_PNG}` }],
}, null, 2))
writeFileSync(join(home, '.dsh', 'plugin-tools', '申请.json'), JSON.stringify({
  incoming: {
    'apply-smoke': {
      applyId: 'apply-smoke',
      name: 'dsh-demo',
      version: '0.1.0',
      requestedVersion: '0.1.0',
      nodeId: peerId,
      nodeName: '演示用户',
      at: Date.now(),
      state: 'pending',
    },
  },
  outgoing: {},
}, null, 2))

const routes = []
const fakeManager = {
  bundles: [
    {
      name: 'dsh-demo',
      version: '0.1.0',
      availability: 'profile',
      installed: true,
      source: `link:${pluginDir}`,
      enabled: true,
      meta: {},
      rows: [],
    },
    {
      name: 'dsh-dev',
      version: '0.2.0',
      availability: 'profile',
      installed: true,
      source: `link:${devDir}`,
      enabled: true,
      meta: {},
      rows: [],
    },
  ],
  async listBundles() {
    return this.bundles
  },
  async setBundleEnabled() { return { enabled: true } },
  async removeBundle() { return {} },
  async installBundle() { return { application: 'applied' } },
  async inspect() { return { status: 'ok' } },
}

const ctx = {
  inject(deps, fn) {
    const child = {}
    if (deps.includes('pluginManager')) child.pluginManager = fakeManager
    if (deps.includes('webServer')) {
      child.webServer = {
        register(route) {
          routes.push(route)
          return () => {}
        },
      }
    }
    return fn(child)
  },
  tools: { register: () => () => {} },
}

/** 用任意一把对端密钥签一条 GET，直接打数据面；带 x-ct-apply 时就是「带着授权去下载」。 */
async function signedGetAs(id, pub, privateKey, path, applyId) {
  const timestamp = String(Date.now())
  const nonce = randomBytes(8).toString('hex')
  const payload = signaturePayload(id, timestamp, nonce, 'GET', path)
  const headers = {
    'x-ct-id': id,
    'x-ct-pub': pub,
    'x-ct-ts': timestamp,
    'x-ct-nonce': nonce,
    'x-ct-sig': cryptoSign(null, Buffer.from(payload), privateKey).toString('base64'),
  }
  if (applyId) headers['x-ct-apply'] = applyId
  let lastError
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:47998${path}`, { headers })
      return { status: response.status, body: await response.text() }
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  throw lastError || new Error('数据面连不上')
}

async function signedGet(path, applyId) {
  return signedGetAs(peerId, peerPub, peer.privateKey, path, applyId)
}

/** 用任意一把对端密钥签一条 POST（5 段签名，不签 body）。 */
async function signedPostAs(id, pub, privateKey, path, body) {
  const timestamp = String(Date.now())
  const nonce = randomBytes(8).toString('hex')
  const payload = signaturePayload(id, timestamp, nonce, 'POST', path)
  const headers = {
    'x-ct-id': id,
    'x-ct-pub': pub,
    'x-ct-ts': timestamp,
    'x-ct-nonce': nonce,
    'x-ct-sig': cryptoSign(null, Buffer.from(payload), privateKey).toString('base64'),
    'content-type': 'application/json',
  }
  const response = await fetch(`http://127.0.0.1:47998${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  return { status: response.status, body: await response.text() }
}

async function signedPost(path, body) {
  return signedPostAs(peerId, peerPub, peer.privateKey, path, body)
}

async function callRoute(path, method = 'GET', body = null) {
  const route = routes.find((item) => item.path === path.split('?')[0])
  assert.ok(route, `没有注册路由 ${path}`)
  let status = 0
  let payload = ''
  const response = {
    writeHead(code) { status = code },
    end(text) { payload = String(text || '') },
    setHeader() {},
  }
  const request = Readable.from(body == null ? [] : [Buffer.from(JSON.stringify(body))])
  request.method = method
  request.url = path
  request.headers = {}
  await route.handler(request, response)
  return { status, data: payload ? JSON.parse(payload) : null }
}

/** 图片路由回的是字节，不是 JSON；单独读 status / headers / body。 */
async function callRawRoute(path, method = 'GET') {
  const route = routes.find((item) => item.path === path.split('?')[0])
  assert.ok(route, `没有注册路由 ${path}`)
  let status = 0
  let headers = {}
  let payload = Buffer.alloc(0)
  const response = {
    writeHead(code, extra) { status = code; headers = extra || {} },
    end(body) { payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body || '')) },
    setHeader() {},
  }
  const request = Readable.from([])
  request.method = method
  request.url = path
  request.headers = {}
  await route.handler(request, response)
  return { status, headers, body: payload }
}

const { apply } = await import('../index.js')
const dispose = apply(ctx, {
  ownDirs: [join(home, '.dsh', 'plugins')],
  // 0.17.1 起不再预置研发目录；冒烟要测研发通道，就在临时 HOME 里显式给一份。
  rndDirs: [join(home, '.dsh', 'plugin-tools', 'dev-plugins')],
  discoveryPort: 47999,
  dataPort: 47998,
  pluginCache: join(home, '.dsh', 'plugin-tools', '插件库'),
})

let failed = null
try {
  const overview = await callRoute('/plugintools/overview')
  assert.equal(overview.status, 200, `overview 返回 ${overview.status}`)
  assert.ok(Array.isArray(overview.data.installed), 'overview.installed 要是数组')
  assert.equal(overview.data.installed.length, 2, '假 profile 里两个插件都要认出来：正式目录一份、研发目录一份')
  const demoInstalled = overview.data.installed.find((item) => item.name === 'dsh-demo')
  assert.deepEqual(demoInstalled.entries, ['left'], '入口扫描要能认出 sidebar.panellist')
  assert.equal(demoInstalled.author, 'Demo Author', '作者要来自包自己的 package.json')
  assert.equal(demoInstalled.origin, 'own', '发布目录里的源码是 origin=own')

  const settings = await callRoute('/plugintools/settings')
  assert.equal(settings.status, 200, `settings 返回 ${settings.status}`)
  assert.ok(Array.isArray(settings.data.ownDirs), 'settings.ownDirs 要是数组')

  const requests = await callRoute('/plugintools/requests')
  assert.equal(requests.status, 200, `requests 返回 ${requests.status}`)
  assert.ok(requests.data.trust, 'requests 要带 trust（审批 Tab 与右栏共用这一份数据）')
  assert.equal(requests.data.trust.guests.length, 0, '一开始不该有信任访客')
  assert.equal(requests.data.trust.friends.length, 1, '好友文件里的演示用户要被读出来')
  assert.equal(requests.data.trust.friends[0].name, '演示用户', '好友名要带出来')
  const avatar = await callRawRoute('/plugintools/trust/avatar?friendId=JL1234ABCD')
  assert.equal(avatar.status, 200, `好友头像应 200，实际 ${avatar.status}`)
  assert.equal(avatar.headers['content-type'], 'image/png', '头像 content-type 要是图片')
  assert.ok(avatar.body.length > 0, '头像要有字节')
  const noAvatar = await callRawRoute('/plugintools/trust/avatar?friendId=JLFFFFFFFF')
  assert.equal(noAvatar.status, 404, '不存在的头像要回 404，不能把 HTML 当图片')

  // 信任访客：发布一个包 → 加信任 → 已有的待审批申请应自动变成已授权（免码）。
  const publish = await callRoute('/plugintools/publish', 'POST', { name: 'dsh-demo', published: true })
  assert.equal(publish.status, 200, `publish 返回 ${publish.status}`)
  const added = await callRoute('/plugintools/trust', 'POST', { action: 'add', nodeId: peerId, name: '演示用户' })
  assert.equal(added.status, 200, `trust add 返回 ${added.status}`)
  assert.equal(added.data.guests.length, 1, '加完必须有一个人')
  const afterAdd = await callRoute('/plugintools/requests')
  const granted = afterAdd.data.incoming.find((item) => item.applyId === 'apply-smoke')
  assert.equal(granted.state, 'authorized', '信任访客已有的申请要自动放行')
  assert.equal(granted.trusted, true, '这条要标成信任免码')
  assert.ok(granted.authorizedUntil > Date.now(), '授权窗口要在未来')
  // 数据面：带着这个 applyId 拉清单，信任访客必须免码放行（不兑换任何码）。
  const manifestPath = `/v1/plugins/${encodeURIComponent('dsh-demo')}/0.1.0/manifest`
  const manifest = await signedGet(manifestPath, 'apply-smoke')
  assert.equal(manifest.status, 200, `信任访客拉清单应 200，实际 ${manifest.status}：${manifest.body.slice(0, 120)}`)
  const manifestData = JSON.parse(manifest.body)
  assert.ok(Array.isArray(manifestData.files) && manifestData.files.length > 0, '清单要有文件')
  // index 把「我这边已经给过你的授权」带给对端：安装端靠它把按钮从「填码」翻成「安装」。
  const index = await signedGet('/v1/index')
  assert.equal(index.status, 200)
  const grants = JSON.parse(index.body).grants || []
  assert.ok(grants.some((grant) => grant.applyId === 'apply-smoke' && grant.trusted === true), 'index.grants 要带上已授权的申请')
  // 申请接口本身：信任访客一申请就拿 authorized，不再进 pending。
  const applied = await signedPost('/v1/apply', { name: 'dsh-demo', version: '0.1.0' })
  assert.equal(applied.status, 200, `信任访客申请应 200，实际 ${applied.status}：${applied.body.slice(0, 120)}`)
  const appliedData = JSON.parse(applied.body)
  assert.equal(appliedData.state, 'authorized', '信任访客申请即授权')
  assert.equal(appliedData.trusted, true, '响应要标 trusted')
  const removed = await callRoute('/plugintools/trust', 'POST', { action: 'remove', nodeId: peerId })
  assert.equal(removed.status, 200, `trust remove 返回 ${removed.status}`)
  assert.equal(removed.data.guests.length, 0, '取消后名单为空')
  const afterRemove = await callRoute('/plugintools/requests')
  const revoked = afterRemove.data.incoming.find((item) => item.applyId === 'apply-smoke')
  assert.equal(revoked.trusted, false, '取消信任后不能再标免码')
  assert.equal(revoked.state, 'expired', '取消信任要把仍然有效的授权一起掐掉')
  // 取消信任后，同一个 applyId 再拉清单必须被拒（403 not-authorized）。
  const denied = await signedGet(manifestPath, 'apply-smoke')
  assert.equal(denied.status, 403, `取消信任后应 403，实际 ${denied.status}`)
  const indexAfter = await signedGet('/v1/index')
  const grantsAfter = JSON.parse(indexAfter.body).grants || []
  assert.equal(grantsAfter.some((grant) => grant.applyId === 'apply-smoke'), false, '取消信任后不能再把授权报给对端')
  // 取消后重新申请：回到 pending，需要发布者发码。
  const reapplied = await signedPost('/v1/apply', { name: 'dsh-demo', version: '0.1.0' })
  assert.equal(reapplied.status, 200)
  assert.equal(JSON.parse(reapplied.body).state, 'pending', '取消信任后申请应回到待审批')

  // 私有发布：名单里的人能看见、免码安装；名单外连存在都看不到。
  const noRecipients = await callRoute('/plugintools/publish', 'POST', {
    name: 'dsh-demo', published: true, visibility: 'private', recipients: [],
  })
  assert.equal(noRecipients.status, 400, `私有发布不点名应 400，实际 ${noRecipients.status}`)
  const privatePublish = await callRoute('/plugintools/publish', 'POST', {
    name: 'dsh-demo', published: true, visibility: 'private', recipients: [peerId],
  })
  assert.equal(privatePublish.status, 200, `私有发布返回 ${privatePublish.status}：${JSON.stringify(privatePublish.data).slice(0, 160)}`)
  assert.equal(privatePublish.data.plugin.visibility, 'private', '发布结果要标 private')
  const privateIndex = JSON.parse((await signedGet('/v1/index')).body)
  assert.ok((privateIndex.privatePlugins || []).some((item) => item.name === 'dsh-demo'), '名单内的人要能在 privatePlugins 看到')
  assert.equal((privateIndex.plugins || []).some((item) => item.name === 'dsh-demo'), false, '私有包不能混进公开 plugins')
  const outsiderPrivate = JSON.parse((await signedGetAs(otherId, otherPub, other.privateKey, '/v1/index')).body)
  assert.equal((outsiderPrivate.privatePlugins || []).length, 0, '名单外看不到任何私有插件')
  assert.equal((outsiderPrivate.plugins || []).some((item) => item.name === 'dsh-demo'), false, '私有包也不能从公开数组泄漏')
  const outsiderPrivateApply = await signedPostAs(otherId, otherPub, other.privateKey, '/v1/apply', { name: 'dsh-demo', version: '0.1.0' })
  assert.equal(outsiderPrivateApply.status, 404, '名单外申请私有包应 404（不泄漏存在）')
  const privateApply = await signedPost('/v1/apply', { name: 'dsh-demo', version: '0.1.0' })
  assert.equal(privateApply.status, 200, `名单内申请返回 ${privateApply.status}`)
  const privateApplyData = JSON.parse(privateApply.body)
  assert.equal(privateApplyData.state, 'authorized', '点名即授权，私有包不用再发码')
  assert.equal(privateApplyData.shared, true, '私有包的授权响应要标 shared')
  const privateManifest = await signedGet(manifestPath, privateApplyData.applyId)
  assert.equal(privateManifest.status, 200, `名单内拉私有包清单应 200，实际 ${privateManifest.status}`)

  // 安装回执：装完 / 卸掉各回报一次，「我发布的」按终端显示最近状态。
  const installedReceipt = await signedPost('/v1/receipt', { name: 'dsh-demo', version: '0.1.0', state: 'installed', nodeName: '演示用户' })
  assert.equal(installedReceipt.status, 200, `安装回执返回 ${installedReceipt.status}`)
  assert.equal(JSON.parse(installedReceipt.body).ok, true, '回执要被接收')
  const withReceipt = await callRoute('/plugintools/overview')
  const publishedDemo = withReceipt.data.published.find((item) => item.name === 'dsh-demo')
  assert.equal(publishedDemo.installCount, 1, '发布列表要显示 1 台终端已安装')
  assert.equal(publishedDemo.installs[0].nodeId, peerId, '安装记录要认到回报的节点')
  assert.equal(publishedDemo.installs[0].version, '0.1.0', '安装记录要带版本')
  assert.equal(publishedDemo.recipients.length, 1, '私有发布要带接收人名单')
  const removedReceipt = await signedPost('/v1/receipt', { name: 'dsh-demo', version: '0.1.0', state: 'removed', nodeName: '演示用户' })
  assert.equal(removedReceipt.status, 200, `卸载回执返回 ${removedReceipt.status}`)
  const afterRemoval = await callRoute('/plugintools/overview')
  assert.equal(afterRemoval.data.published.find((item) => item.name === 'dsh-demo').installCount, 0, '卸载回执后不再算已安装')
  // 回到公开，别影响后面的研发 / 技能检查。
  const backPublic = await callRoute('/plugintools/publish', 'POST', {
    name: 'dsh-demo', published: true, visibility: 'public',
  })
  assert.equal(backPublic.status, 200, `改回公开返回 ${backPublic.status}`)
  const publicIndex = JSON.parse((await signedGet('/v1/index')).body)
  assert.ok((publicIndex.plugins || []).some((item) => item.name === 'dsh-demo'), '改回公开后回到 plugins')
  assert.equal((publicIndex.privatePlugins || []).length, 0, '改回公开后不再出现在 privatePlugins')

  // 技能：发布整个领域 → index 只放在 skills（旧客户端读 plugins 不会误装）→ 申请按技能类型走
  const skillPublish = await callRoute('/plugintools/skill/publish', 'POST', { name: 'skill:demo-skill', version: '0.1.0' })
  assert.equal(skillPublish.status, 200, `skill publish 返回 ${skillPublish.status}：${JSON.stringify(skillPublish.data).slice(0, 160)}`)
  assert.equal(skillPublish.data.skill?.version, '0.1.0')
  const withSkill = await callRoute('/plugintools/overview')
  assert.ok(withSkill.data.skills, 'overview 要带 skills')
  assert.ok(withSkill.data.skills.published.some((item) => item.name === 'skill:demo-skill'), '发布列表要有这个技能')
  assert.ok(withSkill.data.skills.candidates.some((item) => item.slug === 'demo-skill' && item.published), '本机技能要标已发布')
  const indexWithSkill = await signedGet('/v1/index')
  const indexSkills = JSON.parse(indexWithSkill.body).skills || []
  const indexPlugins = JSON.parse(indexWithSkill.body).plugins || []
  assert.ok(indexSkills.some((item) => item.name === 'skill:demo-skill' && item.version === '0.1.0'), 'index.skills 要带上技能')
  assert.equal(indexPlugins.some((item) => item.name === 'skill:demo-skill'), false, '技能不能混进 index.plugins')
  const skillApply = await signedPost('/v1/apply', { name: 'skill:demo-skill', version: '0.1.0' })
  assert.equal(skillApply.status, 200, `技能申请返回 ${skillApply.status}`)
  assert.ok(['pending', 'authorized'].includes(JSON.parse(skillApply.body).state), '技能申请要有状态')
  const skillUnpublish = await callRoute('/plugintools/skill/publish', 'POST', { name: 'skill:demo-skill', published: false })
  assert.equal(skillUnpublish.status, 200, `skill unpublish 返回 ${skillUnpublish.status}`)
  const afterUnpublish = await callRoute('/plugintools/overview')
  assert.equal(afterUnpublish.data.skills.published.some((item) => item.name === 'skill:demo-skill'), false, '下架后不再出现')

  // 技能也支持私有发布：名单外 index 看不到、申请 404；名单内 visible + 申请即授权。
  const skillPrivate = await callRoute('/plugintools/skill/publish', 'POST', {
    name: 'skill:demo-skill', version: '0.1.0', visibility: 'private', recipients: [peerId],
  })
  assert.equal(skillPrivate.status, 200, `私有技能发布返回 ${skillPrivate.status}：${JSON.stringify(skillPrivate.data).slice(0, 160)}`)
  assert.equal(skillPrivate.data.skill?.visibility, 'private', '发布结果要标 private')
  const indexAfterPrivateSkill = JSON.parse((await signedGet('/v1/index')).body)
  assert.equal((indexAfterPrivateSkill.skills || []).some((item) => item.name === 'skill:demo-skill'), false, '私有技能不能混进公开 skills')
  assert.ok((indexAfterPrivateSkill.privateSkills || []).some((item) => item.name === 'skill:demo-skill'), '名单内的人要能在 privateSkills 看到技能')
  const outsiderSkillIndex = JSON.parse((await signedGetAs(otherId, otherPub, other.privateKey, '/v1/index')).body)
  assert.equal((outsiderSkillIndex.privateSkills || []).length, 0, '名单外看不到任何私有技能')
  const outsiderSkillApply = await signedPostAs(otherId, otherPub, other.privateKey, '/v1/apply', { name: 'skill:demo-skill', version: '0.1.0' })
  assert.equal(outsiderSkillApply.status, 404, `名单外申请私有技能应 404，实际 ${outsiderSkillApply.status}`)
  const privateSkillApply = await signedPost('/v1/apply', { name: 'skill:demo-skill', version: '0.1.0' })
  assert.equal(privateSkillApply.status, 200, `名单内申请私有技能返回 ${privateSkillApply.status}`)
  const privateSkillApplyData = JSON.parse(privateSkillApply.body)
  assert.equal(privateSkillApplyData.state, 'authorized', '私有技能点名即授权，不用再发码')
  assert.equal(privateSkillApplyData.shared, true, '私有技能的授权响应要标 shared')
  const privateSkillManifest = await signedGet(`/v1/plugins/${encodeURIComponent('skill:demo-skill')}/0.1.0/manifest`, privateSkillApplyData.applyId)
  assert.equal(privateSkillManifest.status, 200, `名单内拉私有技能清单应 200，实际 ${privateSkillManifest.status}`)
  // 不点名不让发私有技能；重新发布没给范围时沿用上一次的私有名单。
  const noRecipientSkill = await callRoute('/plugintools/skill/publish', 'POST', {
    name: 'skill:demo-skill', version: '0.1.0', visibility: 'private', recipients: [],
  })
  assert.equal(noRecipientSkill.status, 400, `私有技能不点名应 400，实际 ${noRecipientSkill.status}`)
  const republishSkill = await callRoute('/plugintools/skill/publish', 'POST', { name: 'skill:demo-skill', version: '0.1.0' })
  assert.equal(republishSkill.status, 200, `重新发布返回 ${republishSkill.status}`)
  assert.equal(republishSkill.data.skill?.visibility, 'private', '重新发布没给范围时要沿用私有')
  const privateSkillOverview = await callRoute('/plugintools/overview')
  const privateSkillEntry = privateSkillOverview.data.skills.published.find((item) => item.name === 'skill:demo-skill')
  assert.equal(privateSkillEntry?.recipients?.length, 1, '「我发布的」要带回私有名单')
  const skillBackPublic = await callRoute('/plugintools/skill/publish', 'POST', { name: 'skill:demo-skill', version: '0.1.0', visibility: 'public' })
  assert.equal(skillBackPublic.status, 200, `改回公开返回 ${skillBackPublic.status}`)
  const indexAfterSkillPublic = JSON.parse((await signedGet('/v1/index')).body)
  assert.ok((indexAfterSkillPublic.skills || []).some((item) => item.name === 'skill:demo-skill'), '改回公开后回到 skills')
  assert.equal((indexAfterSkillPublic.privateSkills || []).length, 0, '改回公开后不再出现在 privateSkills')
  const skillFinalUnpublish = await callRoute('/plugintools/skill/publish', 'POST', { name: 'skill:demo-skill', published: false })
  assert.equal(skillFinalUnpublish.status, 200, `skill unpublish 返回 ${skillFinalUnpublish.status}`)

  // 研发：目录即状态——同一份 listBundles 里它在，但不能进「已安装」，也不能正式发布。
  const withDev = await callRoute('/plugintools/overview')
  assert.ok(withDev.data.dev, 'overview 要带 dev')
  const devInstalled = withDev.data.installed.find((item) => item.name === 'dsh-dev')
  assert.ok(devInstalled, '研发版装在本机也要出现在已安装——从列表里消失比两列各有一种身份更糟')
  assert.equal(devInstalled.origin, 'dev', '研发版在已安装里的身份是 origin=dev')
  assert.ok(withDev.data.dev.items.some((item) => item.name === 'dsh-dev' && item.running), '研发页要认出它正在跑')
  const refuse = await callRoute('/plugintools/publish', 'POST', { name: 'dsh-dev', published: true })
  assert.equal(refuse.status, 403, `研发包正式发布应 403，实际 ${refuse.status}`)
  assert.ok(String(refuse.data.error).includes('研发目录'), '403 要说清是研发目录')

  // 实验版是定点发送：不点名不让发。
  const noRecipient = await callRoute('/plugintools/experiment/publish', 'POST', { name: 'dsh-dev', published: true })
  assert.equal(noRecipient.status, 400, `不点名发实验版应 400，实际 ${noRecipient.status}`)

  // 点名 peer：只有 peer 的 index 能看到；别的节点连存在都看不到。
  const publishedExp = await callRoute('/plugintools/experiment/publish', 'POST', {
    name: 'dsh-dev',
    published: true,
    members: [peerId],
    note: '第一版：把主面板拆成三栏',
  })
  assert.equal(publishedExp.status, 200, `实验版发布返回 ${publishedExp.status}：${JSON.stringify(publishedExp.data).slice(0, 160)}`)
  assert.equal(publishedExp.data.experiment.channel, 'dev', '实验版要标 channel=dev')
  const overviewAfterExp = await callRoute('/plugintools/overview', 'GET')
  const publishedNames = (overviewAfterExp.data?.published || []).map((item) => item.name)
  assert.equal(publishedNames.some((item) => String(item).startsWith('dev:')), false, '「我发布的」只列正式条目：同一个包不能因为发了研发版而出现两次')
  const peerIndex = JSON.parse((await signedGet('/v1/index')).body)
  assert.ok((peerIndex.experiments || []).some((item) => item.name === 'dev:dsh-dev'), '点名的人要能看到实验版')
  assert.equal((peerIndex.plugins || []).some((item) => String(item.name).startsWith('dev:')), false, '实验版不能混进 index.plugins')
  const outsiderIndex = JSON.parse((await signedGetAs(otherId, otherPub, other.privateKey, '/v1/index')).body)
  assert.equal((outsiderIndex.experiments || []).length, 0, '名单之外的人看不到任何实验版')

  // 点名即授权；名单之外申请 = 跟没有这个包一样（404，不泄漏存在）。
  const devApply = await signedPost('/v1/apply', { name: 'dev:dsh-dev', version: '0.2.0' })
  assert.equal(devApply.status, 200, `点名后的申请返回 ${devApply.status}`)
  const devApplyData = JSON.parse(devApply.body)
  assert.equal(devApplyData.state, 'authorized', '点名即授权，不用再发码')
  assert.equal(devApplyData.shared, true, '响应要标 shared')
  const outsiderApply = await signedPostAs(otherId, otherPub, other.privateKey, '/v1/apply', { name: 'dev:dsh-dev', version: '0.2.0' })
  assert.equal(outsiderApply.status, 404, '名单之外申请应 404（不泄漏存在）')

  // 收回：改成只点名另一个人，peer 立刻看不到、也申请不到。
  const recipientsChanged = await callRoute('/plugintools/experiment/publish', 'POST', {
    name: 'dsh-dev',
    published: true,
    members: [otherId],
    note: '换人',
  })
  assert.equal(recipientsChanged.status, 200, `改名单返回 ${recipientsChanged.status}`)
  assert.equal((JSON.parse((await signedGet('/v1/index')).body).experiments || []).length, 0, '被划掉的人看不到了')
  const revokedApply = await signedPost('/v1/apply', { name: 'dev:dsh-dev', version: '0.2.0' })
  assert.equal(revokedApply.status, 404, '被划掉的人申请也 404')

  // 恢复点名，继续测转正。
  await callRoute('/plugintools/experiment/publish', 'POST', { name: 'dsh-dev', published: true, members: [peerId], note: '恢复' })

  // 预装版：发起人从更新里定一版 → 成员可见 → 转正走正常发布。
  const staged = await callRoute('/plugintools/staging/publish', 'POST', { name: 'dsh-dev', note: '候选：三栏改完' })
  assert.equal(staged.status, 200, `定预装版返回 ${staged.status}：${JSON.stringify(staged.data).slice(0, 160)}`)
  const peerStaging = JSON.parse((await signedGet('/v1/index')).body).staging || []
  assert.ok(peerStaging.some((item) => item.name === 'stage:dsh-dev'), '成员要在 index.staging 里看到预装版')
  const outsiderStaging = JSON.parse((await signedGetAs(otherId, otherPub, other.privateKey, '/v1/index')).body).staging || []
  assert.equal(outsiderStaging.length, 0, '名单外看不到预装版')
  const released = await callRoute('/plugintools/staging/release', 'POST', { name: 'dsh-dev', version: '0.3.0' })
  assert.equal(released.status, 200, `转正返回 ${released.status}：${JSON.stringify(released.data).slice(0, 160)}`)
  const afterRelease = JSON.parse((await signedGet('/v1/index')).body)
  assert.ok((afterRelease.plugins || []).some((item) => item.name === 'dsh-dev' && item.version === '0.3.0'), '转正后进正式索引')
  assert.equal((afterRelease.staging || []).some((item) => item.name === 'stage:dsh-dev'), false, '转正后预装版撤下')

  // 转正：挪进发布目录、撤下实验版、版本写进 package.json。
  const promoted = await callRoute('/plugintools/rnd/promote', 'POST', { name: 'dsh-dev', version: '0.4.0' })
  assert.equal(promoted.status, 200, `转正返回 ${promoted.status}：${JSON.stringify(promoted.data).slice(0, 160)}`)
  assert.ok(existsSync(join(home, '.dsh', 'plugins', 'demo-dev', 'package.json')), '转正后目录在发布目录里')
  assert.equal(existsSync(devDir), false, '研发目录里不在了')
  const afterPromote = JSON.parse((await signedGet('/v1/index')).body)
  assert.equal((afterPromote.experiments || []).some((item) => item.name === 'dev:dsh-dev'), false, '转正后实验版要撤下')

  // 既有插件 → 研发副本 → 转正（发布目录里已有同名目录时先备份）
  const copied = await callRoute('/plugintools/dev/copy', 'POST', { name: 'dsh-demo' })
  assert.equal(copied.status, 200, `复制到研发返回 ${copied.status}：${JSON.stringify(copied.data).slice(0, 120)}`)
  assert.ok(existsSync(join(home, '.dsh', 'plugin-tools', 'dev-plugins', 'demo', 'package.json')), '研发目录里要有副本')
  const copyAgain = await callRoute('/plugintools/dev/copy', 'POST', { name: 'dsh-demo' })
  assert.equal(copyAgain.status, 409, '同名研发目录已存在时要 409，不覆盖')
  const withCopy = await callRoute('/plugintools/overview')
  assert.ok(withCopy.data.dev.items.some((item) => item.name === 'dsh-demo'), '复制出来的包要出现在研发页')

  const promotedCopy = await callRoute('/plugintools/rnd/promote', 'POST', { name: 'dsh-demo', version: '0.2.0' })
  assert.equal(promotedCopy.status, 200, `转正副本返回 ${promotedCopy.status}：${JSON.stringify(promotedCopy.data).slice(0, 160)}`)
  assert.equal(JSON.parse(readFileSync(join(home, '.dsh', 'plugins', 'demo', 'package.json'), 'utf8')).version, '0.2.0', '转正后正式目录是研发副本')
  assert.ok(promotedCopy.data.backup && existsSync(promotedCopy.data.backup), '旧源码要进备份，不能直接丢')

  // 对方的实验版 → 我的研发源码（来回改的闭环）
  const trialName = 'dsh-trial2'
  const trialDir = join(home, '.dsh', 'plugin-tools', '插件库', 'YXTEST', 'dev_dsh-trial2', '0.1.0')
  mkdirSync(trialDir, { recursive: true })
  writeFileSync(join(trialDir, 'package.json'), JSON.stringify({ name: trialName, version: '0.9.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(trialDir, 'cordis.patch.yml'), '- insert: []\n')
  appendFileSync(join(home, '.dsh', 'plugin-tools', '安装记录.jsonl'), `${JSON.stringify({
    name: trialName,
    version: '0.9.0',
    dir: trialDir,
    channel: 'dev',
    experimentKey: `dev:${trialName}`,
    at: new Date().toISOString(),
  })}\n`)
  const fromTrial = await callRoute('/plugintools/dev/from-trial', 'POST', { name: trialName })
  assert.equal(fromTrial.status, 200, `开研发副本返回 ${fromTrial.status}：${JSON.stringify(fromTrial.data).slice(0, 120)}`)
  assert.ok(existsSync(join(home, '.dsh', 'plugin-tools', 'dev-plugins', 'dsh-trial2', 'package.json')), '实验版要复制成研发源码')
  const fromTrialAgain = await callRoute('/plugintools/dev/from-trial', 'POST', { name: trialName })
  assert.equal(fromTrialAgain.status, 409, '同名研发目录存在时要先确认')
  const fromTrialOverwrite = await callRoute('/plugintools/dev/from-trial', 'POST', { name: trialName, overwrite: true })
  assert.equal(fromTrialOverwrite.status, 200, `覆盖开副本返回 ${fromTrialOverwrite.status}`)
  assert.ok(fromTrialOverwrite.data.backup && existsSync(fromTrialOverwrite.data.backup), '覆盖前旧研发目录要进备份')

  // 左栏红点：首次把眼前这批当已知；打开面板标记已见后只剩待审批。
  const badge = await callRoute('/plugintools/badge')
  assert.equal(badge.status, 200, `badge 返回 ${badge.status}`)
  assert.ok(Number.isFinite(badge.data.total), 'badge.total 要是数字')
  assert.equal(badge.data.total, badge.data.incoming, '首次不该把老插件算成新发布 / 可更新')
  const seen = await callRoute('/plugintools/badge/seen', 'POST', {})
  assert.equal(seen.status, 200, `badge/seen 返回 ${seen.status}`)
  assert.equal(seen.data.total, seen.data.incoming, '看过之后只剩待审批')
  const badge2 = await callRoute('/plugintools/badge')
  assert.equal(badge2.data.total, badge2.data.incoming, '已见的新发布 / 更新不再提醒')

  // 统一安装位：副本落在 ownDirs 的 插件/<目录>/ 里，但有安装记录，就仍是「从鲸工下载的」，
  // 不能被 ownDirs 误判成「我创建的」而获得发布资格。
  const unifiedDir = join(home, '.dsh', 'plugins', 'dsh-frompeer')
  mkdirSync(unifiedDir, { recursive: true })
  writeFileSync(join(unifiedDir, 'package.json'), JSON.stringify({
    name: 'dsh-frompeer',
    version: '1.0.0',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    meta: { title: '来自对端' },
  }))
  writeFileSync(join(unifiedDir, 'cordis.patch.yml'), '- insert: []\n')
  fakeManager.bundles.push({
    name: 'dsh-frompeer',
    version: '1.0.0',
    availability: 'profile',
    installed: true,
    source: `link:${unifiedDir}`,
    enabled: true,
    meta: {},
    rows: [],
  })
  appendFileSync(join(home, '.dsh', 'plugin-tools', '安装记录.jsonl'), `${JSON.stringify({
    name: 'dsh-frompeer',
    version: '1.0.0',
    nodeId: peerId,
    dir: unifiedDir,
    folder: 'dsh-frompeer',
    application: 'installed',
    publisher: '演示用户',
    at: new Date().toISOString(),
  })}\n`)
  const unifiedView = await callRoute('/plugintools/overview')
  const unifiedItem = unifiedView.data.installed.find((item) => item.name === 'dsh-frompeer')
  assert.ok(unifiedItem, '统一安装位里的包要出现在已安装')
  assert.equal(unifiedItem.origin, 'plugintools', '插件/ 下的鲸工安装副本仍是从鲸工下载的，不能被 ownDirs 误判成我创建的')
  assert.equal(unifiedItem.dir, unifiedDir, '安装目录应是统一安装位')
  assert.equal(unifiedItem.installedFrom?.nodeId, peerId, '来源从安装记录来，而不是靠目录')
  const unifiedPublish = await callRoute('/plugintools/publish', 'POST', { name: 'dsh-frompeer', published: true })
  assert.equal(unifiedPublish.status, 403, '下载安装副本不能当自己的源码发布')

  console.log('PASS  冒烟：overview / settings / requests / trust 都 200；信任放行与撤销生效；插件与技能的私有发布都只发给名单（名单外 404、名单内免码拉清单）；安装 / 卸载回执落进「我发布的」；技能只走 skills / privateSkills；研发包不可正式发布；实验版只发给点名的人（取消点名即 404）；既有插件可复制成研发副本并转正（旧源码进备份）；对方的实验版可开成研发源码（覆盖先备份）')
} catch (error) {
  failed = error
} finally {
  try { dispose?.() } catch { /* 清理失败不影响结论 */ }
  rmSync(home, { recursive: true, force: true })
}

if (failed) {
  console.error(`FAIL  冒烟：${failed?.message || failed}`)
  process.exit(1)
}
process.exit(0)
