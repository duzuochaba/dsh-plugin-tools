/**
 * 鲸工 · 客户端自检（不启浏览器）
 *
 * 把 client.js 当成模块加载进 Node：给一个极简 React 桩（只够跑函数组件一次），
 * 抓右栏 `sidebar.right.pane.tab` 注册的那个组件，喂一份假数据看它渲染出什么。
 *
 * 为什么要有它：Host 的冒烟测不到 client.js——右栏是纯前端，写错一个未定义变量
 * 只有真开面板才会白屏。这里至少能保证「审批 / 信任两页都能渲染、头像地址对、
 * 空名单与行内确认文案在」。
 *
 * 跑：node 自检/客户端.mjs          退出码 0 = 通过
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/* ---------------------------------------------------------------- 极简 React */

function createReact() {
  let cursor = 0
  let states = []
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return {
        type,
        props: {
          ...(props || {}),
          children: children.length === 0 ? undefined : children.length === 1 ? children[0] : children,
        },
      }
    },
    useState(initial) {
      const index = cursor
      cursor += 1
      return [index < states.length ? states[index] : initial, () => {}]
    },
    useRef(initial) {
      return { current: initial }
    },
    useEffect() {},
    useCallback(fn) {
      return fn
    },
  }
  return {
    React,
    reset(nextStates) {
      cursor = 0
      states = nextStates
    },
  }
}

/* ---------------------------------------------------------------- 模块装载 */

const hooks = createReact()
const localeDicts = {}
const components = new Map()
const warnings = []
let loaded = null

function translate(key, vars) {
  let text = localeDicts.zh?.[key] ?? key
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.replace(`{${name}}`, String(value))
  return text
}

const sandbox = {
  console: { ...console, warn: (...args) => warnings.push(args.join(' ')) },
  setTimeout,
  clearTimeout,
  setInterval: () => 0,
  clearInterval: () => {},
  navigator: { clipboard: { writeText: async () => {} } },
  document: { hidden: false },
  fetch: async () => ({ ok: true, json: async () => ({}) }),
  URL,
  Buffer,
}
sandbox.window = {
  __ModuleLoader__: {
    load(definition) {
      loaded = definition.factory((name) => {
        if (name === 'react') return hooks.React
        throw new Error(`客户端自检没有实现 require('${name}')`)
      })
    },
  },
}
vm.createContext(sandbox)
vm.runInContext(source, sandbox, { filename: 'client.js' })

assert.ok(loaded, 'client.js 要通过 window.__ModuleLoader__.load 交出模块')
assert.equal(loaded.inject.join(','), 'slots,locale,sidebarRightTabs', '注入的服务要和实现一致')

const ctx = {
  effect(fn) {
    const dispose = fn()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  locale: {
    register(_ns, dicts) {
      for (const [lang, dict] of Object.entries(dicts || {})) localeDicts[lang] = { ...(localeDicts[lang] || {}), ...dict }
      return () => {}
    },
    bind() {
      return translate
    },
  },
  slots: {
    inject(_name, callback) {
      callback()
      return () => {}
    },
    register(config, component) {
      components.set(config.name, { config, component })
      return () => {}
    },
  },
  sidebarRightTabs: {
    register() {
      return () => {}
    },
  },
}

loaded.apply(ctx)
assert.equal(warnings.length, 0, `apply 不该有警告：${warnings.join(' | ')}`)
const pane = components.get('sidebar.right.pane.tab')?.component
assert.ok(pane, '右栏 sidebar.right.pane.tab 要注册一个组件')

/* ---------------------------------------------------------------- 渲染辅助 */

function renderComponent(component, states) {
  hooks.reset(states)
  return component()
}

function textOf(node) {
  if (node == null || node === true || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  // 函数组件（如头像）也跑一次，否则只看到 <FriendAvatar/> 壳子。
  if (typeof node.type === 'function') return textOf(node.type(node.props))
  return textOf(node.props?.children)
}

function imagesOf(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) imagesOf(item, out)
    return out
  }
  if (typeof node.type === 'function') return imagesOf(node.type(node.props), out)
  if (node.props?.src) out.push(String(node.props.src))
  imagesOf(node.props?.children, out)
  return out
}

/* ---------------------------------------------------------------- 假数据 */

const now = Date.now()
const trustData = {
  requests: {
    incoming: [],
    trust: {
      available: true,
      guests: [
        {
          nodeId: 'YX1E302993',
          name: '何桂安',
          friendId: 'JL690CFB31',
          friendName: 'HGA',
          source: 'friend',
          addedAt: now - 86400000,
          lastUsedAt: now - 3600000,
          online: true,
          nodeName: '何桂安',
        },
        {
          nodeId: 'YX29FDDC29',
          name: 'JR-夏应书',
          friendId: '',
          friendName: '',
          source: 'approval',
          addedAt: now - 172800000,
          lastUsedAt: 0,
          online: false,
          nodeName: 'JR-夏应书',
        },
      ],
      friends: [
        { friendId: 'JL690CFB31', name: 'HGA', trusted: true, nodeId: 'YX1E302993', online: true },
        { friendId: 'JLBB402644', name: '未命名', trusted: false, nodeId: '', online: false },
      ],
      nodes: [],
    },
  },
  overview: { nodes: [] },
}

// hooks 顺序：data / error / busy / tab / untrustAsk / ref
const trustTree = renderComponent(pane, [trustData, '', '', 'trust', ''])
const trustText = textOf(trustTree)
assert.ok(trustText.includes('信任的朋友'), '信任页要有标题')
assert.ok(trustText.includes('HGA'), '绑定了鲸联好友的显示好友名')
assert.ok(trustText.includes('鲸联好友'), '要标出鲸联好友')
assert.ok(trustText.includes('YX…2993'), '要显示节点尾号')
assert.ok(trustText.includes('1 位在线'), '主数字旁边要写在线人数')
assert.ok(trustText.includes('1 位鲸联好友还没绑'), '未绑定好友要折成一条提示')

const trustImages = imagesOf(trustTree)
assert.ok(trustImages.some((src) => src.includes('/plugintools/trust/avatar?friendId=JL690CFB31')), '已绑定好友要拉头像')
assert.ok(trustImages.some((src) => src.includes('/plugintools/trust/avatar?friendId=JLBB402644')), '未绑定好友头像叠层也要拉头像')

const confirmTree = renderComponent(pane, [trustData, '', '', 'trust', 'YX1E302993'])
const confirmText = textOf(confirmTree)
assert.ok(confirmText.includes('取消后 TA 再来要重新填码'), '行内确认要说清代价')
assert.ok(confirmText.includes('取消信任'), '行内确认要有执行按钮')

const emptyTree = renderComponent(pane, [{
  requests: { incoming: [], trust: { available: true, guests: [], friends: [], nodes: [] } },
  overview: { nodes: [] },
}, '', '', 'trust', ''])
const emptyText = textOf(emptyTree)
assert.ok(emptyText.includes('还没有信任的朋友'), '空名单要给人下一步')
assert.ok(!emptyText.includes('0 位在线'), '空名单不显示 0 位在线')

// 审批页：没有待处理时也要能渲染，不因信任数据缺席白屏。
const approvalsTree = renderComponent(pane, [{
  requests: { incoming: [], trust: { available: false, guests: [], friends: [], nodes: [] } },
  overview: { nodes: [] },
}, '', '', 'approvals', ''])
assert.ok(textOf(approvalsTree).includes('没有待审批的申请'), '审批空态要能渲染')

console.log('PASS  客户端：右栏两页可渲染；信任页显示好友 / 节点尾号 / 在线数 / 未绑定提示；头像走独立路由；空态与行内确认齐全')

/* ---------------------------------------------------------------- 主面板：四个 Tab */

const main = components.get('main')?.component
assert.ok(main, '主面板 main 要注册一个组件')

// CloudPanel 的 useState 顺序：overview / requests / tab / approvalFilter / bindPick /
// fillModal / fillCode / fillBusy / busy / error / notice / confirm / nameEdit / nameBusy /
// settingsOpen / settingsData / settingsDraft / settingsBusy / cacheAsk / skillPublish /
// devPromote / filter / updateOnly
const devOverview = {
  identity: { id: 'YX1', name: '本机' },
  nodes: [],
  available: true,
  installed: [{
    name: 'dsh-formal',
    version: '1.0.0',
    title: '正式包',
    origin: 'own',
    entries: ['main'],
    enabled: true,
  }],
  published: [{
    name: 'dsh-secret',
    version: '1.1.0',
    title: '私有包',
    kind: 'plugin',
    channel: '',
    visibility: 'private',
    recipients: [{ nodeId: 'YX2', name: '演示节点', online: true, trusted: true }],
    installs: [{ nodeId: 'YX2', nodeName: '演示节点', version: '1.0.0', at: Date.now(), online: true }],
    installCount: 1,
    files: 3,
    totalBytes: 1024,
    entries: [],
    drift: null,
    at: Date.now(),
  }],
  publishCandidates: [
    { id: 'YX2', name: '演示节点', online: true, trusted: true, friendName: '演示用户' },
    { id: 'YX3', name: '另一台', online: false, trusted: false, friendName: '' },
  ],
  availablePlugins: [],
  skills: { candidates: [], published: [], downloads: [], available: [] },
  publishRoots: ['~/.dsh/plugins'],
  incomingCount: 0,
  dev: {
    roots: ['/home/me/.dsh/plugin-tools/dev-plugins'],
    missingRoots: [],
    showExperiments: true,
    experimentsHidden: 0,
    items: [{
      name: 'dsh-demo',
      version: '0.2.0',
      formalVersion: '0.3.0',
      versionGap: 'behind',
      dir: '/home/me/.dsh/plugin-tools/dev-plugins/demo',
      title: '演示插件',
      summary: '',
      entries: ['main'],
      bundle: true,
      installed: false,
      running: false,
      runningVersion: '',
      runningDir: '',
      enabled: false,
      self: false,
      inInstance: true,
      experiment: {
        key: 'dev:dsh-demo',
        published: true,
        version: '0.2.0',
        at: Date.now(),
        digest: 'abc',
        drift: null,
        recipients: ['YX2'],
        note: '第一版：三栏',
        project: { owner: 'YX1', ownerName: '本机', title: '演示项目', members: ['YX2'], id: 'YX1:dsh-demo' },
      },
    }],
    trials: [{
      name: 'dsh-trial',
      title: '试装包',
      version: '0.9.0-dev',
      dir: '/home/me/.dsh/plugin-tools/插件库/YX2/dsh-trial/0.9.0-dev',
      enabled: true,
      expKey: 'dev:dsh-trial',
      publisher: '演示节点',
      publisherAuthor: 'Demo Author',
      publishedAt: '',
      at: Date.now(),
      sourceDigest: 'abc',
      revertable: true,
      experiment: { key: 'dev:dsh-trial', published: false, version: '', at: '', digest: '', drift: null, recipients: [] },
      remote: null,
      update: false,
    }],
    instance: {
      profile: 'rnd',
      dir: '/home/me/.dsh/profiles/rnd',
      ready: true,
      packages: ['dsh-demo'],
      running: { pid: 123, url: 'http://127.0.0.1:3080/?token=abc', at: '' },
      url: 'http://127.0.0.1:3080/?token=abc',
      cli: 'dsh',
      error: '',
    },
    candidates: [
      { id: 'YX2', name: '演示节点', online: true, trusted: true, friendName: '演示用户' },
      { id: 'YX3', name: '另一台', online: false, trusted: false, friendName: '' },
    ],
    staging: [{
      name: 'stage:dsh-other',
      baseName: 'dsh-other',
      title: '别人的预装版',
      version: '0.3.0',
      digest: 'def',
      note: '候选：三栏改完',
      by: '演示用户',
      source: { author: '演示用户' },
      project: { owner: 'YX2', ownerName: '演示用户', title: '', members: [] },
      nodeId: 'YX2',
      nodeName: '演示节点',
      mine: false,
      files: 4,
      totalBytes: 2048,
      entries: [],
      request: { state: 'authorized', applyId: 'a1' },
      installedKey: '',
      update: false,
      at: Date.now(),
    }],
    experiments: [{
      name: 'dev:dsh-other',
      baseName: 'dsh-other',
      title: '别人的实验版',
      version: '0.3.0',
      digest: 'def',
      nodeId: 'YX2',
      nodeName: '演示节点',
      files: 4,
      totalBytes: 2048,
      entries: [],
      request: { state: 'none', applyId: '' },
      at: Date.now(),
    }],
  },
}
// useState 顺序：overview / requests / tab / approvalFilter / bindPick / fillModal / fillCode /
// fillBusy / busy / error / notice / confirm / nameEdit / nameBusy / settingsOpen / settingsData /
// settingsDraft / settingsBusy / cacheAsk / skillPublish / devPromote / expPublish / devCopy /
// stagePick / stageRelease / devProject / filter / publishModal / openInstalls / updateOnly
function mainStates({ overview, tab = 'dev', expPublish = null, devCopy = false, devProject = null, publishModal = null, openInstalls = '' } = {}) {
  return [overview, null, tab, 'pending', {}, null, '', false, '', '', '', null, null, false, false, null, {}, false, false, null, null, expPublish, devCopy, null, null, devProject, '', publishModal, openInstalls, false]
}

const pluginsTree = renderComponent(main, mainStates({ overview: devOverview, tab: 'plugins' }))
const pluginsText = textOf(pluginsTree)
assert.ok(pluginsText.includes('插件') && pluginsText.includes('技能') && pluginsText.includes('审批') && pluginsText.includes('信任'), '四个 Tab 都在')
assert.ok(!pluginsText.includes('研发'), '主面板不出现研发 Tab')
assert.ok(pluginsText.includes('已安装'), '插件页三列仍要渲染')
assert.ok(pluginsText.includes('私有'), '私有发布要在「我发布的」标出来')
assert.ok(pluginsText.includes('已安装 1 台'), '发布列表要显示已安装终端数')
assert.ok(pluginsText.includes('名单 1 人'), '私有发布要显示名单人数')

// 发布弹层：私有 + 已勾选名单要能渲染（真开面板才走到的分支，这里至少抓未定义变量）。
const publishTree = renderComponent(main, mainStates({
  overview: devOverview,
  tab: 'plugins',
  publishModal: { name: 'dsh-secret', title: '私有包', version: '1.1.0', visibility: 'private', recipients: ['YX2'], manual: '' },
}))
const publishText = textOf(publishTree)
assert.ok(publishText.includes('发布范围'), '发布弹层要有范围选择')
assert.ok(publishText.includes('接收人（1）'), '私有名单要显示已选人数')
assert.ok(publishText.includes('演示节点'), '名单要列出可选节点')
assert.ok(publishText.includes('发布'), '弹层要有发布按钮')

// 已安装终端展开：终端名、版本、时间都在。
const installsTree = renderComponent(main, mainStates({ overview: devOverview, tab: 'plugins', openInstalls: 'dsh-secret' }))
const installsText = textOf(installsTree)
assert.ok(installsText.includes('演示节点') && installsText.includes('v1.0.0'), '展开后要显示终端与版本')
console.log('PASS  客户端：四个 Tab（插件 / 技能 / 审批 / 信任）都在；研发不在鲸工主面板；插件页照常渲染；私有发布、发布弹层与安装记录可见')
