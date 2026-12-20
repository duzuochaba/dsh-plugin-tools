/**
 * 鲸工 · 线上检查（打真的跑起来的那台）
 *
 * 自检/冒烟.mjs 是「用桩跑代码」：它能证明代码路径不炸，但证明不了**装在机器上的这一版**能跑。
 * 这个脚本直接打面板接口，比对「运行中的版本 vs 源码版本」，并检查返回结构有没有缺字段。
 *
 * 用法：
 *   node 自检/线上.mjs                        # 默认 http://127.0.0.1:58847
 *   node 自检/线上.mjs http://127.0.0.1:59368
 *   DSH_WEB_URL=http://... node 自检/线上.mjs
 *
 * 退出码 0 = 线上就是源码这一版且接口正常；非 0 = 要么版本没对上（需要重启 DSH），要么接口坏了。
 */

import { readFileSync } from 'node:fs'

const base = (process.argv[2] || process.env.DSH_WEB_URL || 'http://127.0.0.1:58847').replace(/\/+$/, '')
const sourceVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

const results = []

function record(name, ok, detail) {
  results.push({ name, ok, detail })
}

async function getJson(path) {
  const response = await fetch(`${base}${path}`)
  const text = await response.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    data = null
  }
  return { status: response.status, data, text }
}

const overview = await getJson('/plugintools/overview')
if (overview.status !== 200) {
  record('overview 200', false, `HTTP ${overview.status}：${overview.text.slice(0, 160)}`)
} else if (!overview.data) {
  record('overview JSON', false, '返回不是 JSON')
} else {
  record('overview 200', true, '')
  record('overview.installed', Array.isArray(overview.data.installed), `installed=${Array.isArray(overview.data.installed) ? overview.data.installed.length : '缺'}`)
  record('overview.published', Array.isArray(overview.data.published), `published=${Array.isArray(overview.data.published) ? overview.data.published.length : '缺'}`)
  const skills = overview.data.skills
  record('overview.skills', Boolean(skills && typeof skills === 'object'), skills ? `候选 ${(skills.candidates || []).length} · 已发布 ${(skills.published || []).length} · 已下载 ${(skills.downloads || []).length}` : '缺')
  record('overview.skills.candidates', Array.isArray(skills?.candidates), '')
  record('overview.skills.published', Array.isArray(skills?.published), '')
  record('overview.skills.available', Array.isArray(skills?.available), '')
  // 技能也有公开 / 私有：每条已发布技能都要带 visibility，私有的还要带名单。
  const skillReleases = Array.isArray(skills?.published) ? skills.published : []
  record(
    'overview.skills.visibility',
    skillReleases.every((item) => item.visibility === 'public' || item.visibility === 'private'),
    skillReleases.length ? `已发布 ${skillReleases.length} 条，私有 ${skillReleases.filter((item) => item.visibility === 'private').length} 条` : '还没有已发布技能',
  )
  const running = overview.data.version || ''
  record(
    '运行版本 == 源码版本',
    running === sourceVersion,
    running
      ? `运行中 v${running}，源码 v${sourceVersion}${running === sourceVersion ? '' : ' → 需要重启 DSH 才会加载新代码'}`
      : `接口没带 version 字段：运行中的还是旧代码，重启 DSH`,
  )
}

const trust = await getJson('/plugintools/trust')
if (trust.status !== 200) {
  record('trust 200', false, `HTTP ${trust.status}：${trust.text.slice(0, 160)}`)
} else {
  record('trust 200', true, '')
  record('trust.guests', Array.isArray(trust.data?.guests), `guests=${Array.isArray(trust.data?.guests) ? trust.data.guests.length : '缺'}`)
  record('trust.friends', Array.isArray(trust.data?.friends), `friends=${Array.isArray(trust.data?.friends) ? trust.data.friends.length : '缺'}`)
  record('trust.available', typeof trust.data?.available === 'boolean', `available=${trust.data?.available}`)
}

const requests = await getJson('/plugintools/requests')
if (requests.status !== 200) {
  record('requests 200', false, `HTTP ${requests.status}`)
} else {
  record('requests 200', true, '')
  record('requests.trust', Boolean(requests.data?.trust && Array.isArray(requests.data.trust.guests)), '审批 Tab 与右栏共用 trust')
}

const settings = await getJson('/plugintools/settings')
if (settings.status !== 200) {
  record('settings 200', false, `HTTP ${settings.status}`)
} else {
  record('settings 200', true, '')
  record('settings.ownDirs', Array.isArray(settings.data?.ownDirs), '')
  record('settings.version', settings.data?.version === sourceVersion, `运行中 v${settings.data?.version || '缺'}`)
}

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? `：${item.detail}` : ''}`)
}
console.log(`\n${results.length - failed.length}/${results.length} 通过（源码 v${sourceVersion}，${base}）`)
process.exit(failed.length ? 1 : 0)
