/**
 * 鲸工（Client 侧）——主界面三列 + 申请授权。
 *
 *   已安装      —— 本机 profile 插件，分「我开发的」与「从鲸工下载的」；
 *                 发布；从鲸工装的更新要重新申请、填码。
 *   我发布的    —— 已发布快照；改了就重新发布；可下架。
 *   局域网可安装 —— 同网段其他节点发布的、本机尚未安装的包；
 *                 先申请，等发布者通过鲸联发码，填码通过后才可安装。
 *
 * 顶栏「待审批 N」：别人向你申请下载时出现在这里；生成随机码、复制，用鲸联发给对方。
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-tools',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const NS = 'plugintools'
    const PANEL_ID = 'plugintools'

    const zh = {
      'panel.title': '鲸工',
      'badge.unread': '{n} 条待处理 / 更新',
      'panel.sub': '局域网插件分发',
      'col.installed': '已安装',
      'col.published': '我发布的',
      'col.published.rule': '只发布本机 {dirs} 下的包；从鲸工下载的包在发布者那边更新',
      'publish.title': '发布到鲸工',
      'publish.visibility': '发布范围',
      'publish.public': '公开',
      'publish.public.hint': '同网段装了鲸工的人都能看到、申请安装',
      'publish.private': '私有',
      'publish.private.hint': '只有名单里的节点能看到；名单内安装与更新免申请码',
      'publish.recipients': '接收人（{n}）',
      'publish.recipients.empty': '还没有可选的人：让同事先打开鲸工，或在「信任访客」里加人',
      'publish.recipients.none': '私有发布至少要选一个接收人',
      'publish.manual': '手填节点 ID',
      'publish.manual.add': '添加',
      'publish.manual.bad': '节点 ID 不合法（4–32 位字母或数字）',
      'publish.note.private': '发布新版本后，名单内的人会在「局域网可安装」里看到更新，点一下就能装；不会自动装进对方机器。',
      'publish.confirm': '发布',
      'publish.trusted': '信任',
      'pub.tag.public': '公开',
      'pub.tag.private': '私有',
      'pub.recipients': '名单 {n} 人',
      'pub.installs': '已安装 {n} 台',
      'pub.installs.none': '还没有终端回报安装',
      'pub.installs.hint': '终端装着哪一版、最近一次什么时候装的；对方离线也保留记录',
      'pub.install.online': '在线',
      'pub.install.offline': '离线',
      'pub.install.behind': '待更新',
      'available.private': '私有',
      'settings.title': '设置',
      'settings.platform': '系统',
      'settings.name': '节点名',
      'settings.dataDir': '数据目录',
      'settings.profileDir': 'profile',
      'settings.author': '作者署名',
      'settings.author.hint': '发布出去的包署这个名字；留空不合法。默认取本节点名，不会硬写某个固定人名。',
      'settings.ownDirs': '发布目录（一行一个）',
      'settings.ownDirs.hint': '只有这些目录下的包能发布。Windows 上目录联接、大小写不同都算同一份；改完立即生效。',
      'settings.missing': '这些目录现在不存在',
      'settings.note': '这里的设置优先于插件配置（cordis.patch.yml）；节点改名仍在顶栏。',
      'settings.saved': '设置已保存',
      'dismiss': '点击关闭',
      'settings.saving': '保存中…',
      'settings.detect': '重新检测',
      'settings.cache': '插件库',
      'settings.cache.hint': '当前 {n} 个版本，共 {size}；每个包只保留正在用的那一份',
      'settings.cache.clean': '清理旧版本',
      'settings.cache.warn': '每个包只留正在用的那一份，其余都会删掉（现在共 {n} 个版本、{size}）；删掉的要重新申请才能再装回来。',
      'settings.cache.confirm': '确认清理',
      'settings.cache.done': '已清掉 {n} 个旧版本，释放 {size}',
      'empty.available.nodes': '同网段看不到节点时：确认两台机器在同一网段、防火墙放行 UDP 47841；同一台机器开两个 DSH 会抢这个端口。',
      'col.available': '局域网可安装',
      'group.local': '我创建的',
      'group.local.hint': '本机发布目录里的源码。分组只说明它放在哪，不说明作者是谁',
      'group.cloud.hint': '从别的节点下载安装的包；具体来源看条目上的「来自」',
      'group.other.hint': '既不在发布目录、也不是鲸工装的包',
      author: '作者',
      unknown: '未知',
      'entry.left': '面板图标',
      'entry.left.hint': '最左侧，全局面板图标',
      'entry.main': '中央面板',
      'entry.main.hint': '主界面',
      'entry.right': '右栏页签',
      'entry.right.hint': '右侧栏的一个页签',
      'entry.menu': '引导页',
      'entry.menu.hint': '右栏的引导页签',
      'entry.header': '会话工具',
      'entry.header.hint': '聊天主区右上角',
      'entry.inputTop': '输入上沿',
      'entry.inputTop.hint': '输入框上方一整条',
      'entry.inputBottom': '输入下沿',
      'entry.inputBottom.hint': '输入框下方',
      'entry.sideFoot': '侧栏脚',
      'entry.sideFoot.hint': '左栏底部、设置旁',
      'entry.bottom': '底栏',
      'entry.bottom.hint': '三列之下全宽',
      'group.cloud': '从鲸工下载的',
      'group.other': '其他',
      'status.published': '已发布',
      'status.local': '本地已有',
      'status.local.hint': '本机已经有一份（不是走鲸工装的），按从鲸工下载的归组，更新也走鲸工',
      'status.unpublished': '未发布',
      'status.drift': '本地已改动',
      'status.localEdit': '本地已改动',
      'status.localEdit.hint': '装到这里之后被改过：不是发布者发的版本，重装 / 更新 / 换机都会丢掉这些改动；源码请另存',
      'status.notOwn': '不可发布',
      'source.local': '本机源码',
      'installed.at': '安装于',
      'author.none': '未署名',
      'author.hint.package': '作者取自包自己的 package.json',
      'author.hint.publisher': '作者取自发布者发布时登记的署名',
      'author.hint.none': '这个包没写作者；只有你自己发布时，才会用设置里的署名兜底，不会改写它',
      'status.notOwn.hint': '这是本机源码目录 link 进来的包，但不在发布目录（{dirs}）下，鲸工不当它是我创建的。要发布请把源码放进发布目录、重新 link 并装进 DSH。',
      'edit.detail': '本地改动：新增 {added} · 删除 {removed} · 修改 {modified}',
      'edit.sample': '（如 {path}）',
      'transfer.progress': '下载中 {done}/{total}',
      'edit.update.warn': '这个包安装后被改过，更新会用新版本覆盖这些改动。',
      'status.pending': '待审批',
      'status.coded': '已生成码',
      'status.authorized': '已授权',
      'status.rejected': '已拒绝',
      'status.expired': '授权过期',
      'status.none': '未申请',
      'action.publish': '发布至鲸工',
      'action.enable': '启用',
      'action.enable.hint': '重新加载这个插件，不用重启 DSH',
      'action.disable': '停用',
      'action.disable.hint': '从 profile 的选择里拿掉，插件停止加载；包还在，随时能启用',
      'action.remove': '卸载',
      'unpublish.title': '取消发布',
      'unpublish.warn': '下架后同网段的人就看不到、也装不了这个包；发布快照会被清空，想再发要重新点「发布至鲸工」。',
      'remove.title': '卸载前确认',
      'remove.warn': '卸载后这个插件不再加载，包也从 profile 移除。手工拷进来的包会被挪到 <profile>/.plugintools-backup（可恢复）；重启 DSH 后彻底消失。',
      'status.disabled': '已停用',
      'busy.remove': '卸载中…',
      'action.unpublish': '取消发布',
      'action.republish': '重新发布',
      'action.update': '更新',
      'action.install': '安装',
      'action.apply': '申请',
      'action.reapply': '重新申请',
      'action.fillcode': '填入码',
      'action.zcode': '生成码',
      'action.recode': '重新生成',
      'action.reject': '拒绝',
      'requests.title': '待审批',
      'requests.empty': '还没有人向你申请',
      'tab.work': '工作台',
      'tab.approvals': '审批',
      'approvals.title': '审批',
      'approvals.sub': '按请求用户分组；生成码后用鲸联发给对方',
      'approvals.filter.pending': '待处理 {n}',
      'approvals.filter.all': '全部 {n}',
      'approvals.pending': '{n} 条待处理',
      'approvals.total': '共 {n} 条',
      'approvals.online': '在线',
      'approvals.offline': '离线',
      'approvals.lastAt': '最近 {time}',
      'approvals.empty.pending': '还没有待处理的申请',
      'approvals.empty.pending.hint': '同网段的人在你的插件上点「申请」后会出现在这里；生成码后用鲸联发过去。',
      'approvals.empty.all': '还没有人向你申请',
      'approvals.empty.all.hint': '同网段的人申请你的插件后会出现在这里。',
      'approvals.code.hint': '码 10 分钟内有效；复制后用鲸联发给对方',
      'pane.title': '鲸工',
      'pane.guide': '审批在这一页发码；信任的朋友在另一页，谁免码、谁在线，一眼看到。',
      'approvals.pane.empty': '没有待审批的申请',
      'approvals.pane.empty.hint': '对方申请你的插件时会出现在这里',
      'approvals.pane.hint': '完整审批在「鲸工 → 审批」；主面板一开右栏会收起。',
      'trust.pane.title': '信任的朋友',
      'trust.pane.unit': '位',
      'trust.pane.meta': '{online} 位在线 · {bound} 位有鲸联好友',
      'trust.pane.online': '在线',
      'trust.pane.offline': '离线',
      'trust.pane.remove': '取消',
      'trust.pane.confirm': '取消后 TA 再来要重新填码',
      'trust.pane.cancel': '算了',
      'trust.pane.used': '最近 {time}',
      'trust.pane.unbound': '{n} 位鲸联好友还没绑',
      'trust.pane.unbound.hint': '绑到 TA 的鲸工节点后，才能对上人和机器',
      'trust.pane.empty': '还没有信任的朋友',
      'trust.pane.empty.hint': '在审批里把申请人设为信任访客，一次点头，以后装插件、下技能都免码。',
      'trust.pane.foot': '信任是单向的；取消信任、绑定好友在「鲸工 → 信任」。',
      'approvals.filter.trust': '信任访客 {n}',
      'approvals.trust.title': '信任访客',
      'approvals.trust.sub': '这些节点装你的插件、下你的技能、升级都免码；鲸联好友可以绑到 TA 的鲸工节点上',
      'approvals.trust.empty': '还没有信任访客',
      'approvals.trust.empty.hint': '在「全部」里找到申请人，点「设为信任访客」；或在下面把一个鲸联好友绑到 TA 的鲸工节点。',
      'approvals.trust.add': '设为信任访客',
      'approvals.trust.remove': '取消信任',
      'approvals.trust.tag': '信任访客',
      'approvals.trust.free': '免码',
      'approvals.trust.friendTag': '鲸联好友',
      'approvals.trust.friendHint': '鲸工与鲸联各用一把密钥，没法自动认人：把好友绑到 TA 的鲸工节点（同时设为信任访客），一次就够。',
      'approvals.trust.friendNone': '这台机器没装鲸联，或还没有好友；信任仍可按节点加。',
      'approvals.trust.friendPick': '选 TA 的鲸工节点',
      'approvals.trust.guestsTitle': '已信任节点 {n}',
      'approvals.trust.requested': '近期申请过',
      'approvals.trust.confirm.add': '以后 TA 装你发布的任何插件（含以后新发布的）都免码，随时可以在「信任访客」里取消。',
      'approvals.trust.unbind': '解绑',
      'approvals.trust.notice.unbind': '已解绑 {friend}（这台节点的信任不变）',
      'approvals.trust.bind': '绑定并信任',
      'approvals.trust.bound': '已绑定',
      'approvals.trust.bindNone': '还没看到这个好友的鲸工节点：等 TA 在线或向你申请后就能绑定',
      'approvals.trust.node': '节点',
      'approvals.trust.lastUsed': '最近使用 {time}',
      'approvals.trust.addedAt': '加入 {time}',
      'approvals.trust.never': '还没用过',
      'approvals.trust.source.approval': '申请时添加',
      'approvals.trust.source.friend': '鲸联好友',
      'approvals.trust.source.manual': '手动添加',
      'approvals.trust.confirm': '取消信任后，TA 再来装插件要重新填码；已经发出去、还没过期的授权也会一起失效。',
      'approvals.trust.notice.add': '已设为信任访客：以后 TA 装你的插件、升级都免码',
      'approvals.trust.notice.remove': '已取消信任：TA 以后要重新填码',
      'approvals.trust.notice.bind': '已把 {friend} 绑定到这台节点，TA 装你的插件免码',
      'approvals.trust.direction': '信任是单向的：你信任 TA，TA 从你这装免码；反过来要 TA 也信任你。',
      'request.trusted': '对方已把你设为信任访客，免码；直接继续即可',
      'code.reapply': '重新申请',
      'tab.plugins': '插件',
      'tab.skills': '技能',
      'tab.trust': '信任',
      'tab.dev': '研发',
      'kind.plugin': '插件',
      'kind.skill': '技能',
      'kind.dev': '实验版',
      'dev.sub': '研发中的插件：装进本机看效果，不能正式发布',
      'dev.roots': '研发目录',
      'dev.empty': '研发目录里还没有插件',
      'dev.empty.hint': '把插件目录放到 {dir}，或在设置里改研发目录；带 package.json 与 dsh.bundle.patch 的包会被认出来',
      'dev.mine': '我的研发',
      'dev.trials': '试装的实验版',
      'dev.remote': '共享给我的研发版',
      'dev.remote.empty': '还没有人把研发版共享给你',
      'dev.shared': '共享 {n} 人',
      'dev.copy.open': '从已安装复制',
      'dev.copy.title': '把既有插件复制到研发目录',
      'dev.copy.hint': '只复制源码到 `插件研发/<目录>/`，本机的正式版照常跑；复制完点「装进实例」就能在研发实例里改、看效果。',
      'dev.copy.empty': '没有可复制的插件：只有发布目录里你自己的源码能复制，已经复制过的也不会重复列。',
      'dev.copy.action': '复制到研发',
      'dev.copy.done': '已复制到研发目录',
      'dev.update.title': '这次更新叫什么（可选）',
      'dev.update.note': '更新说明',
      'dev.update.note.hint': '一句话说清改了什么，成员在更新列表里能看到',
      'dev.update.instance': '在实例里试',
      'dev.stage.col': '预装版',
      'dev.stage.pick': '标为预装版',
      'dev.stage.pick.title': '把这条更新定为预装版',
      'dev.stage.pick.note': '预装说明',
      'dev.stage.pick.hint': '定版后，项目成员可以自愿顶掉自己的正式版来用；只有发起人能定版',
      'dev.stage.publish': '定为预装版',
      'dev.stage.release': '转为正式版',
      'dev.stage.release.title': '把预装版转为正式版',
      'dev.stage.release.version': '正式版本号（三段）',
      'dev.stage.release.hint': '转正后走鲸工正常发布：同网段的人能看到更新；已装预装版的人可换回正式版',
      'dev.stage.remove': '撤下预装版',
      'dev.stage.install': '装到我这里',
      'dev.stage.installed': '已装预装版',
      'dev.stage.by': '由 {name} 定版',
      'dev.stage.source': '来自 {name}',
      'dev.stage.empty': '还没有预装版：发起人从更新里定一版',
      'dev.stage.needOwner': '只有发起人能定预装版',
      'dev.trial.group': '试装记录',
      'dev.update.publish': '发布更新',
      'dev.update.noNote': '（没写说明）',
      'dev.proj.list': '研发项目',
      'dev.proj.hint': '一个项目一条线：更新 → 预装版 → 正式版',
      'dev.proj.empty': '还没有研发项目',
      'dev.proj.empty.hint': '把一个插件放进 插件研发/，或从「插件」页复制到研发目录，然后在这里发起项目、邀请成员',
      'dev.proj.owner': '我发起',
      'dev.proj.participate': '我参与',
      'dev.proj.last': '最近',
      'dev.proj.noUpdate': '还没有更新',
      'dev.proj.notIn': '还没进项目的研发源码',
      'dev.proj.looseHint': '发起项目后才能邀请成员、发更新',
      'dev.proj.start': '发起项目',
      'dev.proj.released': '正式版',
      'dev.proj.dev': '研发中',
      'dev.proj.updates': '更新',
      'dev.proj.members': '成员',
      'dev.proj.inviteHint': '成员在「发布更新」里勾选；改名单要重新发一次',
      'dev.proj.joinHint': '发起人管理成员；你可以发布更新、在实例里试、开研发副本',
      'dev.gap.behind': '落后正式版 v{v}',
      'dev.gap.ahead': '超前正式版 v{v}',
      'dev.gap.detail': '研发目录 v{dev} · 正式版 v{formal}',
      'dev.gap.warn': '这份源码比正式版低：先「从已安装复制」把正式版源码拉回来，再发更新',
      'dev.inst.title': '研发实例',
      'dev.inst.hint': '独立的 DSH profile：研发版只装那边，本机的正式版全程不碰',
      'dev.inst.notReady': '还没有这个 profile',
      'dev.inst.prepare': '准备研发实例',
      'dev.inst.open': '打开研发实例',
      'dev.inst.close': '关闭',
      'dev.inst.running': '运行中',
      'dev.inst.ready': '已就绪',
      'dev.inst.install': '装进实例',
      'dev.inst.installed': '已在实例',
      'dev.inst.remove': '从实例移除',
      'dev.inst.copy': '复制地址',
      'dev.inst.copied': '地址已复制',
      'dev.inst.needPrepare': '先准备研发实例：会按 DSH 的 web 模板建一个独立 profile',
      'dev.recipients.title': '这条实验版发给谁',
      'dev.recipients.hint': '只发给点名的人：名单之外的人看不到，也不会出现在他们的「研发」页。不点名就只是自己装，不用发。',
      'dev.recipients.empty': '还没有可点名的人：让对方先来申请一次，或在「信任」页把鲸联好友绑到 TA 的节点。',
      'dev.recipients.manual': '再加一个节点 ID',
      'dev.recipients.add': '加',
      'dev.recipients.none': '至少点名一个人',
      'dev.recipients.revoke': '取消点名 = TA 立刻看不到、正在下载的下个请求就 403',
      'dev.empty.trials': '还没有试装别人的实验版',
      'dev.install': '装进本机',
      'dev.running': '运行中',
      'dev.notInstalled': '未装进本机',
      'dev.takeover': '接管中',
      'dev.open': '打开目录',
      'dev.revert': '切回正式',
      'dev.publish': '发布实验版',
      'dev.republish': '更新实验版',
      'dev.unpublish': '撤下实验版',
      'dev.promote': '转正',
      'dev.devtip': '研发版是从研发目录 link 进来的：改完重启 DSH 就是新代码',
      'dev.trial.tip': '试装的实验版会顶掉本机同名正式版；「切回正式」装回被顶掉的那份',
      'dev.trial.copy': '开研发副本',
      'dev.trial.copy.title': '用这条实验版开研发副本',
      'dev.trial.copy.warn': '研发目录里已有同名目录：覆盖会把旧目录挪进 插件研发/.备份/，不直接丢。',
      'dev.exp.tip': '实验版走独立通道（dev: 键），不占正式版本线；按内容摘要判更新，不用升版本',
      'dev.drift': '改过没重发',
      'dev.self': '研发版鲸工：装它会换掉正在响应的面板',
      'dev.noPatch': '缺 dsh.bundle.patch',
      'dev.promote.title': '转正到发布目录',
      'dev.promote.version': '正式版本号（三段）',
      'dev.promote.hint': '转正会：写版本号 → 挪进 {root} → 重新装一次 → 撤下实验版；发布仍要你在「插件」页点一下',
      'dev.install.title': '把研发版装进本机',
      'dev.install.warn': '同一个包一台机器只有一个位置：装研发版会顶掉本机现有的正式版（之后可一键切回）。',
      'dev.revert.title': '切回正式版',
      'dev.revert.warn': '会把现在跑着的实验版卸掉，装回被顶掉的那份正式版。',
      'dev.exp.install.title': '试装实验版',
      'dev.exp.install.warn': '这是半成品：装它会顶掉你本机的同名正式版，可能随时坏；随时可「切回正式」。',
      'dev.exp.unpublish.title': '撤下实验版',
      'dev.exp.unpublish.warn': '撤下后对端就看不到这条实验版了（已经装过的人不受影响）。',
      'settings.rndDirs': '研发目录（一行一个）',
      'settings.rndDirs.hint': '这里的包只能装进本机看效果、不能正式发布；转正时把目录挪进发布目录。',
      'settings.rndDirs.missing': '这些研发目录现在不存在',
      'settings.showExperiments': '接收研发版共享（默认开）',
      'settings.showExperiments.hint': '关掉后，别人点了你的名你也看不到；名单仍留在对方的发布条目里。',
      'skills.col.mine': '本机技能',
      'skills.col.published': '我发布的',
      'skills.col.available': '局域网可下载',
      'skills.group.mine': '共享根里的领域',
      'skills.group.downloads': '已下载（手动放置）',
      'skills.empty.mine': '共享根里还没有技能领域',
      'skills.empty.root': '技能根不存在：检查 ~/.dsh/skills',
      'skills.empty.downloads': '技能库还是空的',
      'skills.empty.published': '还没有发布技能',
      'skills.empty.available': '同网段没有可下载的技能',
      'skills.slug': '标识',
      'skills.version.none': '未写版本',
      'skills.publish': '发布',
      'skills.republish': '重新发布',
      'skills.unpublish': '下架',
      'skills.unpublish.warn': '下架会清空发布快照，同网段的人立刻看不到、也下不了；已下载的不受影响。',
      'skills.publish.title': '发布技能',
      'skills.publish.version': '版本（三段，如 0.1.0）',
      'skills.publish.hint': '整个领域（SKILL.md + 方法体系 / 工序 / 模板 / 文档）会一起发出去；文件按当前目录收。',
      'skills.publish.sameVersion': '与已发布版本相同：内容变了先升版本，否则别人不会更新。',
      'skills.publish.private.hint': '只有名单里的节点能看到；名单内下载与更新免申请码',
      'skills.publish.note.private': '发布新版本后，名单内的人会在「局域网可下载」里看到更新，点一下就能下载；下载只落技能库，不会自动进对方技能根。',
      'skills.publish.done': '已发布',
      'skills.filesLabel': '内容',
      'skills.drift': '本地已改动',
      'skills.slugConflict': '标识冲突',
      'skills.download': '下载',
      'skills.download.title': '下载技能',
      'skills.download.warn': '只下到鲸工技能库，不会动你的技能根；要启用请把整个目录手动挪到 ~/.dsh/skills/ 或挂载目录，再重跑该模式的 build.py。',
      'skills.downloaded': '已下载',
      'skills.update': '有新版 {version}',
      'skills.copyPath': '复制路径',
      'skills.copied': '路径已复制',
      'skills.source': '来自',
      'install.title': '安装前确认',
      'update.title': '更新确认',
      'republish.title': '重新发布',
      'republish.body': '本地目录已改动。重新发布会把当前内容作为新快照发给局域网里装了鲸工的人。',
      'confirm.warn': '安装后，这个包的代码会以你的权限在 DSH Host 进程里运行。只装你信得过的发布者。',
      'update.warn': '更新会用新版本覆盖当前安装。插件代码在 DSH Host 进程内运行，确认来源可信。',
      'empty.local': '本机没有自己开发的 profile 插件',
      'empty.cloud': '还没从鲸工下载安装过插件',
      'empty.other': '本机没有其他插件',
      'empty.filtered': '没有匹配的插件',
      'filter.placeholder': '搜索名字 / 包名 / 作者',
      'filter.updates': '有更新',
      'entry.none': '无界面入口',
      'entry.none.hint': '这个插件没有客户端界面（纯工具 / 服务类）',
      'empty.published': '还没有发布任何插件',
      'empty.published.never': '你从未发布过插件',
      'empty.published.hint': '发布只对本机 {dirs} 下的包开放：把源码放在那里并装进 DSH，左列才会出现「发布至鲸工」。从鲸工下载的包要在发布者那边更新。',
      'empty.available': '没有可安装的插件',
      'empty.available.hint': '同网段其他节点发布、而你还没装的插件会出现在这里',
      'nodes.online': '{n} 个节点在线',
      'published.at': '发布于',
      'files': '{n} 个文件',
      'rows': '{n} 行',
      'from': '来自',
      'by': '发布者',
      'size': '大小',
      'version': '版本',
      loading: '读取中…',
      refresh: '刷新',
      rename: '改名',
      save: '保存',
      cancel: '取消',
      error: '出错了',
      'load.failed': '读取失败',
      'busy.install': '安装中…',
      'busy.update': '更新中…',
      'busy.publish': '处理中…',
      'code.modal.title': '填入对方发来的码',
      'code.modal.hint': '对方会把随机码通过鲸联发给你。码一次性有效，10 分钟内填。',
      'code.placeholder': '6 位随机码',
      'code.submit': '验证',
      'code.ok': '授权通过，可以安装了',
      'code.copy': '复制',
      'code.copied': '已复制',
      'code.copyfail': '复制失败，请手动选中复制',
      'code.expires': '有效至',
      'redeem.last': '最近兑换',
      'redeem.ok': '成功',
      'redeem.bad-code': '码不对',
      'redeem.code-expired': '码过期',
      'redeem.not-coded': '还没生成码',
      'redeem.rebound': '认到了另一条申请的码',
      'redeem.authorized-expired': '授权过期',
      'redeem.too-many': '试错太多次，已作废',
      'redeem.rejected': '已拒绝',
      'request.apply': '申请已送到对方，等对方通过鲸联发码',
      'drift.banner': '有 {n} 个已发布插件改动后未重新发布：别人装到的是上次发布的版本，要发新版请点「重新发布」',
      'download.last': '最近一次下载',
      'download.failed': '失败',
      'download.manifest': '清单',
    }

    const en = {
      'panel.title': 'Plugin tools',
      'badge.unread': '{n} pending / update(s)',
      'panel.sub': 'LAN plugin distribution',
      'col.installed': 'Installed',
      'col.published': 'My publications',
      'col.published.rule': 'Only packages under {dirs} can be published here; packages installed from Plugin tools are updated by their publisher',
      'publish.title': 'Publish to Plugin tools',
      'publish.visibility': 'Audience',
      'publish.public': 'Public',
      'publish.public.hint': 'Anyone on this network running Plugin tools can see it and request install',
      'publish.private': 'Private',
      'publish.private.hint': 'Only listed nodes can see it; listed nodes install and update without a code',
      'publish.recipients': 'Recipients ({n})',
      'publish.recipients.empty': 'No candidates yet: ask your colleague to open Plugin tools, or add them under Trusted guests',
      'publish.recipients.none': 'Pick at least one recipient for a private release',
      'publish.manual': 'Add node ID',
      'publish.manual.add': 'Add',
      'publish.manual.bad': 'Invalid node ID (4–32 letters or digits)',
      'publish.note.private': 'After you publish a new version, listed nodes see an update in Available on this network and install it with one click; nothing is installed without their action.',
      'publish.confirm': 'Publish',
      'publish.trusted': 'Trusted',
      'pub.tag.public': 'Public',
      'pub.tag.private': 'Private',
      'pub.recipients': '{n} recipient(s)',
      'pub.installs': 'Installed on {n} device(s)',
      'pub.installs.none': 'No install receipts yet',
      'pub.installs.hint': 'Which version each device has and when it last installed; records stay after the device goes offline',
      'pub.install.online': 'Online',
      'pub.install.offline': 'Offline',
      'pub.install.behind': 'Behind',
      'available.private': 'Private',
      'settings.title': 'Settings',
      'settings.platform': 'System',
      'settings.name': 'Node name',
      'settings.dataDir': 'Data directory',
      'settings.profileDir': 'Profile',
      'settings.author': 'Author',
      'settings.author.hint': 'Published packages carry this name. Defaults to the node name; it never hard-codes someone else.',
      'settings.ownDirs': 'Publish roots (one per line)',
      'settings.ownDirs.hint': 'Only packages under these directories can be published. On Windows, junctions and letter case still count as the same directory. Changes apply immediately.',
      'settings.missing': 'These directories do not exist',
      'settings.note': 'These settings override the plugin config (cordis.patch.yml). Renaming the node stays in the top bar.',
      'settings.saved': 'Settings saved',
      'dismiss': 'Click to dismiss',
      'settings.saving': 'Saving…',
      'settings.detect': 'Detect again',
      'settings.cache': 'Package cache',
      'settings.cache.hint': '{n} version(s), {size} in total; each package keeps only the one in use',
      'settings.cache.clean': 'Clean old versions',
      'settings.cache.warn': 'Each package keeps only the version in use; the rest are deleted ({n} versions, {size} now). Removed ones need a fresh install.',
      'settings.cache.confirm': 'Clean now',
      'settings.cache.done': 'Removed {n} old version(s), freed {size}',
      'empty.available.nodes': 'If no node shows up: make sure both machines are on the same subnet, the firewall allows UDP 47841, and you are not running two DSH instances (they fight over that port).',
      'col.available': 'Available on LAN',
      'group.local': 'Created here',
      'group.local.hint': 'Source packages inside the local publish roots. The group says where it lives, not who wrote it.',
      'group.cloud.hint': 'Installed from another node; see the From tag on each item.',
      'group.other.hint': 'Neither in a publish root nor installed through Plugin tools',
      author: 'Author',
      unknown: 'Unknown',
      'entry.left': 'Panel icons',
      'entry.left.hint': 'Leftmost global panel icons',
      'entry.main': 'Central panel',
      'entry.main.hint': 'Main interface',
      'entry.right': 'Right tab',
      'entry.right.hint': 'A right sidebar tab',
      'entry.menu': 'Guide page',
      'entry.menu.hint': 'Right sidebar guide',
      'entry.header': 'Session tools',
      'entry.header.hint': 'Top-right of the chat area',
      'entry.inputTop': 'Composer top',
      'entry.inputTop.hint': 'A full-width strip above the composer',
      'entry.inputBottom': 'Composer bottom',
      'entry.inputBottom.hint': 'Below the composer',
      'entry.sideFoot': 'Sidebar foot',
      'entry.sideFoot.hint': 'Bottom of the left column, beside Settings',
      'entry.bottom': 'Screen bottom',
      'entry.bottom.hint': 'Full-width below all three columns',
      'group.cloud': 'Installed from Plugin tools',
      'group.other': 'Other',
      'status.published': 'Published',
      'status.local': 'Local copy',
      'status.local.hint': 'This machine already has a copy that did not come through Plugin tools; it is grouped as from Plugin tools and updates go through Plugin tools',
      'status.unpublished': 'Not published',
      'status.drift': 'Changed since publish',
      'status.localEdit': 'Edited locally',
      'status.localEdit.hint': 'Changed after it was installed: not the bytes the publisher shipped; reinstall, update or moving machines discards these changes. Keep your source elsewhere.',
      'status.notOwn': 'Not publishable',
      'source.local': 'Local source',
      'installed.at': 'Installed at',
      'author.none': 'No author',
      'author.hint.package': 'Author comes from the package\'s own package.json',
      'author.hint.publisher': 'Author comes from what the publisher recorded at publish time',
      'author.hint.none': 'This package declares no author. Your configured author is only used as a fallback when you publish it, never to rewrite it.',
      'status.notOwn.hint': 'This package is linked from a local source directory, but it is outside the publish roots ({dirs}), so Plugin tools does not treat it as yours. To publish, move the source there, link it again and install it into DSH.',
      'edit.detail': 'Local edits: {added} added / {removed} removed / {modified} modified',
      'edit.sample': ' (e.g. {path})',
      'transfer.progress': 'Downloading {done}/{total}',
      'edit.update.warn': 'This package was edited after install; updating overwrites those edits.',
      'status.pending': 'Awaiting approval',
      'status.coded': 'Code issued',
      'status.authorized': 'Authorized',
      'status.rejected': 'Rejected',
      'status.expired': 'Authorization expired',
      'status.none': 'Not requested',
      'action.publish': 'Publish',
      'action.enable': 'Enable',
      'action.enable.hint': 'Reload this plugin without restarting DSH',
      'action.disable': 'Disable',
      'action.disable.hint': 'Remove it from the profile selection so it stops loading; the package stays and can be enabled again',
      'action.remove': 'Uninstall',
      'unpublish.title': 'Unpublish',
      'unpublish.warn': 'After unpublishing, people on this network can no longer see or install it; the snapshot is cleared. Publishing again starts from scratch.',
      'remove.title': 'Confirm uninstall',
      'remove.warn': 'After uninstalling, the plugin stops loading and its package leaves the profile. A hand-copied package is moved to <profile>/.plugintools-backup so it can be restored; it disappears for good after a DSH restart.',
      'status.disabled': 'Disabled',
      'busy.remove': 'Uninstalling…',
      'action.unpublish': 'Unpublish',
      'action.republish': 'Republish',
      'action.update': 'Update',
      'action.install': 'Install',
      'action.apply': 'Request',
      'action.reapply': 'Request again',
      'action.fillcode': 'Enter code',
      'action.zcode': 'Generate code',
      'action.recode': 'Regenerate',
      'action.reject': 'Reject',
      'requests.title': 'Approvals',
      'requests.empty': 'Nobody has requested your plugins yet',
      'tab.work': 'Workspace',
      'tab.approvals': 'Approvals',
      'approvals.title': 'Approvals',
      'approvals.sub': 'Grouped by requester; issue a code and send it over WhaleLink',
      'approvals.filter.pending': 'Pending {n}',
      'approvals.filter.all': 'All {n}',
      'approvals.pending': '{n} pending',
      'approvals.total': '{n} total',
      'approvals.online': 'online',
      'approvals.offline': 'offline',
      'approvals.lastAt': 'last {time}',
      'approvals.empty.pending': 'No pending requests',
      'approvals.empty.pending.hint': 'When someone on this network requests one of your plugins it appears here; issue a code and send it over WhaleLink.',
      'approvals.empty.all': 'Nobody has requested your plugins yet',
      'approvals.empty.all.hint': 'Requests for your plugins appear here.',
      'approvals.code.hint': 'The code expires in 10 minutes; copy it and send it over WhaleLink',
      'pane.title': 'Plugin tools',
      'pane.guide': 'Issue codes in Approvals; see who is trusted — and online — on the Trust page.',
      'approvals.pane.empty': 'No pending requests',
      'approvals.pane.empty.hint': 'Requests for your plugins appear here',
      'approvals.pane.hint': 'Full approvals live in Plugin tools → Approvals; the side panel collapses when the main panel opens.',
      'trust.pane.title': 'Trusted friends',
      'trust.pane.unit': 'friends',
      'trust.pane.meta': '{online} online · {bound} with a WhaleLink friend',
      'trust.pane.online': 'online',
      'trust.pane.offline': 'offline',
      'trust.pane.remove': 'Remove',
      'trust.pane.confirm': 'They will need a code again next time',
      'trust.pane.cancel': 'Keep',
      'trust.pane.used': 'last used {time}',
      'trust.pane.unbound': '{n} WhaleLink friend(s) not linked',
      'trust.pane.unbound.hint': 'Link a friend to their Plugin tools node to match person and machine',
      'trust.pane.empty': 'No trusted friends yet',
      'trust.pane.empty.hint': 'Mark a requester as a trusted guest in Approvals; one nod, and future installs skip the code.',
      'trust.pane.foot': 'Trust is one-way; remove trust or link friends in Plugin tools → Trust.',
      'approvals.filter.trust': 'Trusted {n}',
      'approvals.trust.title': 'Trusted guests',
      'approvals.trust.sub': 'These nodes install your plugins, download your skills, and update without a code; bind WhaleLink friends to their node here',
      'approvals.trust.empty': 'No trusted guests yet',
      'approvals.trust.empty.hint': 'In All, find the requester and press Trusted guest; or bind a WhaleLink friend to their node below.',
      'approvals.trust.add': 'Trust guest',
      'approvals.trust.remove': 'Remove trust',
      'approvals.trust.tag': 'Trusted',
      'approvals.trust.free': 'no code',
      'approvals.trust.friendTag': 'WhaleLink friend',
      'approvals.trust.friendHint': 'Plugin tools and WhaleLink use separate keys, so friends cannot be matched automatically: bind a friend to their node once; binding also trusts them.',
      'approvals.trust.friendNone': 'WhaleLink is not installed here or has no friends; you can still trust nodes by identity.',
      'approvals.trust.friendPick': 'Pick their node',
      'approvals.trust.guestsTitle': 'Trusted nodes {n}',
      'approvals.trust.requested': 'requested recently',
      'approvals.trust.confirm.add': 'They can install and update every plugin you publish (including future ones) without a code; remove them under Trusted guests at any time.',
      'approvals.trust.unbind': 'Unbind',
      'approvals.trust.notice.unbind': 'Unbound {friend}; the node stays trusted',
      'approvals.trust.bind': 'Bind & trust',
      'approvals.trust.bound': 'Bound',
      'approvals.trust.bindNone': 'Their node is not visible yet: once they are online or request a plugin you can bind.',
      'approvals.trust.node': 'Node',
      'approvals.trust.lastUsed': 'last used {time}',
      'approvals.trust.addedAt': 'added {time}',
      'approvals.trust.never': 'never used',
      'approvals.trust.source.approval': 'added on request',
      'approvals.trust.source.friend': 'WhaleLink friend',
      'approvals.trust.source.manual': 'added by hand',
      'approvals.trust.confirm': 'After removing trust, they need a code again; outstanding authorizations are revoked too.',
      'approvals.trust.notice.add': 'Trusted: they can now install and update your plugins without a code',
      'approvals.trust.notice.remove': 'Trust removed: they need a code again',
      'approvals.trust.notice.bind': 'Bound {friend} to this node; their installs are now code-free',
      'approvals.trust.direction': 'Trust is one-way: you trust them, they install from you without a code; the reverse needs their trust.',
      'request.trusted': 'They trusted you: no code needed, go ahead',
      'code.reapply': 'Request again',
      'tab.plugins': 'Plugins',
      'tab.skills': 'Skills',
      'tab.trust': 'Trust',
      'tab.dev': 'R&D',
      'kind.plugin': 'Plugin',
      'kind.skill': 'Skill',
      'kind.dev': 'Experiment',
      'dev.sub': 'Plugins under development: install locally to see, never publish formally',
      'dev.roots': 'R&D folders',
      'dev.empty': 'No plugin in the R&D folder yet',
      'dev.empty.hint': 'Put a plugin folder under {dir}, or change the R&D folder in settings; a package needs package.json and dsh.bundle.patch',
      'dev.mine': 'My builds',
      'dev.trials': 'Experiments tried',
      'dev.remote': 'R&D builds shared with me',
      'dev.remote.empty': 'Nobody has shared an R&D build with you yet',
      'dev.shared': 'shared with {n}',
      'dev.copy.open': 'Copy an installed plugin',
      'dev.copy.title': 'Copy an existing plugin into the R&D folder',
      'dev.copy.hint': 'Copies the source into 插件研发/<dir>/ only; your working build keeps running. Then use "Install here" to open it in the R&D instance.',
      'dev.copy.empty': 'Nothing to copy: only your own source under a publish folder can be copied, and already-copied names are hidden.',
      'dev.copy.action': 'Copy',
      'dev.copy.done': 'Copied into the R&D folder',
      'dev.update.title': 'Update title (optional)',
      'dev.update.note': 'What changed',
      'dev.update.note.hint': 'One line so members know what this update does',
      'dev.update.instance': 'Try in instance',
      'dev.stage.col': 'Pre-release',
      'dev.stage.pick': 'Mark as pre-release',
      'dev.stage.pick.title': 'Mark this update as the pre-release',
      'dev.stage.pick.note': 'Pre-release note',
      'dev.stage.pick.hint': 'Members may opt in to replace their release; only the initiator can mark it',
      'dev.stage.publish': 'Mark pre-release',
      'dev.stage.release': 'Promote to release',
      'dev.stage.release.title': 'Promote the pre-release to a release',
      'dev.stage.release.version': 'Release version (three parts)',
      'dev.stage.release.hint': 'After promotion the normal publish flow applies; members who installed it can switch back',
      'dev.stage.remove': 'Withdraw pre-release',
      'dev.stage.install': 'Install here',
      'dev.stage.installed': 'Pre-release installed',
      'dev.stage.by': 'set by {name}',
      'dev.stage.source': 'from {name}',
      'dev.stage.empty': 'No pre-release yet: the initiator picks one from updates',
      'dev.stage.needOwner': 'Only the initiator can mark a pre-release',
      'dev.trial.group': 'Trial installs',
      'dev.update.publish': 'Publish update',
      'dev.update.noNote': '(no note)',
      'dev.proj.list': 'R&D projects',
      'dev.proj.hint': 'One line per project: updates → pre-release → release',
      'dev.proj.empty': 'No R&D project yet',
      'dev.proj.empty.hint': 'Put a plugin under 插件研发/, or copy one from Plugins, then start a project and invite members',
      'dev.proj.owner': 'mine',
      'dev.proj.participate': 'joined',
      'dev.proj.last': 'last',
      'dev.proj.noUpdate': 'No updates yet',
      'dev.proj.notIn': 'R&D sources not in a project',
      'dev.proj.looseHint': 'Start a project to invite members and publish updates',
      'dev.proj.start': 'Start project',
      'dev.proj.released': 'Released',
      'dev.proj.dev': 'In development',
      'dev.proj.updates': 'Updates',
      'dev.proj.members': 'Members',
      'dev.proj.inviteHint': 'Pick members when publishing; change the list by publishing again',
      'dev.proj.joinHint': 'The initiator manages members; you can publish, try, and take a source copy',
      'dev.gap.behind': 'Behind release v{v}',
      'dev.gap.ahead': 'Ahead of release v{v}',
      'dev.gap.detail': 'source v{dev} · release v{formal}',
      'dev.gap.warn': 'This source is older than the release: copy the release source again before publishing',
      'dev.inst.title': 'R&D instance',
      'dev.inst.hint': 'A separate DSH profile: R&D builds install there, the working profile is never touched',
      'dev.inst.notReady': 'Profile not created yet',
      'dev.inst.prepare': 'Prepare instance',
      'dev.inst.open': 'Open instance',
      'dev.inst.close': 'Close',
      'dev.inst.running': 'running',
      'dev.inst.ready': 'ready',
      'dev.inst.install': 'Install here',
      'dev.inst.installed': 'In instance',
      'dev.inst.remove': 'Remove from instance',
      'dev.inst.copy': 'Copy URL',
      'dev.inst.copied': 'URL copied',
      'dev.inst.needPrepare': 'Prepare the instance first: it creates a separate profile from the DSH web template',
      'dev.recipients.title': 'Who gets this experiment',
      'dev.recipients.hint': 'Only the named people can see it; everyone else will not even know it exists. Name nobody and you are just installing locally.',
      'dev.recipients.empty': 'Nobody to name yet: have them apply once, or bind a WhaleLink friend to their node in Trust.',
      'dev.recipients.manual': 'Add a node ID',
      'dev.recipients.add': 'Add',
      'dev.recipients.none': 'Name at least one person',
      'dev.recipients.revoke': 'Removing a name hides it immediately and blocks their next download request',
      'dev.empty.trials': 'No experiment tried yet',
      'dev.install': 'Install here',
      'dev.running': 'Running',
      'dev.notInstalled': 'Not installed',
      'dev.takeover': 'Running (takeover)',
      'dev.open': 'Open folder',
      'dev.revert': 'Back to release',
      'dev.publish': 'Publish experiment',
      'dev.republish': 'Update experiment',
      'dev.unpublish': 'Withdraw experiment',
      'dev.promote': 'Promote',
      'dev.devtip': 'The build is linked from the R&D folder: restart DSH after editing',
      'dev.trial.tip': 'A trial replaces the release with the same name; "Back to release" restores it',
      'dev.trial.copy': 'Create source copy',
      'dev.trial.copy.title': 'Turn this experiment into a source copy',
      'dev.trial.copy.warn': 'A folder with the same name exists; overwriting moves the old one into 插件研发/.备份/.',
      'dev.exp.tip': 'Experiments use their own channel (dev: key), update by content digest, no version bump needed',
      'dev.drift': 'Changed, not republished',
      'dev.self': 'R&D build of Jinggong: installing it replaces the panel answering this request',
      'dev.noPatch': 'Missing dsh.bundle.patch',
      'dev.promote.title': 'Promote into the publish folder',
      'dev.promote.version': 'Release version (three parts)',
      'dev.promote.hint': 'Promote will: write the version → move into {root} → reinstall → withdraw the experiment; publishing is still your click',
      'dev.install.title': 'Install the R&D build here',
      'dev.install.warn': 'One package, one slot per machine: installing the build takes over the current release (reversible).',
      'dev.revert.title': 'Back to the release',
      'dev.revert.warn': 'Uninstalls the running experiment and restores the release it replaced.',
      'dev.exp.install.title': 'Try the experiment',
      'dev.exp.install.warn': 'Half-finished: installing it takes over your release of the same name and may break; "Back to release" is one click.',
      'dev.exp.unpublish.title': 'Withdraw experiment',
      'dev.exp.unpublish.warn': 'Peers will no longer see it (people who already installed it are unaffected).',
      'settings.rndDirs': 'R&D folders (one per line)',
      'settings.rndDirs.hint': 'Packages here can only be installed locally for a look, never published formally; promote moves them into a publish folder.',
      'settings.rndDirs.missing': 'These R&D folders do not exist',
      'settings.showExperiments': 'Receive shared R&D builds (on by default)',
      'settings.showExperiments.hint': 'When off, you will not see builds even if someone names you; the name stays on their side.',
      'skills.col.mine': 'Local skills',
      'skills.col.published': 'Published',
      'skills.col.available': 'Available on LAN',
      'skills.group.mine': 'Domains in the shared root',
      'skills.group.downloads': 'Downloaded (place manually)',
      'skills.empty.mine': 'No skill domains in the shared root yet',
      'skills.empty.root': 'Skill root missing: check ~/.dsh/skills',
      'skills.empty.downloads': 'The skill library is empty',
      'skills.empty.published': 'No skills published yet',
      'skills.empty.available': 'No skills available on this network',
      'skills.slug': 'ID',
      'skills.version.none': 'no version',
      'skills.publish': 'Publish',
      'skills.republish': 'Republish',
      'skills.unpublish': 'Unpublish',
      'skills.unpublish.warn': 'Unpublishing clears the published snapshot; others can no longer see or download it. Existing downloads are unaffected.',
      'skills.publish.title': 'Publish skill',
      'skills.publish.version': 'Version (three parts, e.g. 0.1.0)',
      'skills.publish.hint': 'The whole domain (SKILL.md + method system / procedures / templates / docs) is published together; files are taken from the current directory.',
      'skills.publish.sameVersion': 'Same version as the published one: bump the version after content changes, or others will not update.',
      'skills.publish.private.hint': 'Only listed nodes can see it; listed nodes download and update without a code',
      'skills.publish.note.private': 'After you publish a new version, listed nodes see an update in Available on this network and download it with one click; it lands in the skill library only, never in their skill root.',
      'skills.publish.done': 'Published',
      'skills.filesLabel': 'Contents',
      'skills.drift': 'Changed locally',
      'skills.slugConflict': 'ID conflict',
      'skills.download': 'Download',
      'skills.download.title': 'Download skill',
      'skills.download.warn': 'This only downloads into the Plugin tools skill library; your skill root is untouched. To enable it, move the directory into ~/.dsh/skills/ or a mount directory, then rebuild that mode.',
      'skills.downloaded': 'Downloaded',
      'skills.update': 'New version {version}',
      'skills.copyPath': 'Copy path',
      'skills.copied': 'Path copied',
      'skills.source': 'from',
      'install.title': 'Confirm installation',
      'update.title': 'Confirm update',
      'republish.title': 'Republish',
      'republish.body': 'The local directory changed. Republishing sends its current content to everyone with Plugin tools on this network.',
      'confirm.warn': "After installation this package's code runs with your permissions inside the DSH host process. Only install from publishers you trust.",
      'update.warn': 'Updating overwrites the current installation with the new version. The plugin code runs inside the DSH host process; make sure you trust the publisher.',
      'empty.local': 'No plugins developed on this machine',
      'empty.cloud': 'Nothing installed from Plugin tools yet',
      'empty.other': 'No other plugins on this machine',
      'empty.filtered': 'Nothing matches the filter',
      'filter.placeholder': 'Filter by name, package, author',
      'filter.updates': 'Updates',
      'entry.none': 'No UI entry',
      'entry.none.hint': 'This plugin has no client UI (tool/service only)',
      'empty.published': 'Nothing published yet',
      'empty.published.never': 'You have never published a plugin',
      'empty.published.hint': 'Publishing only covers packages under {dirs}: put the source there and install it into DSH, then Publish appears in the left column. Packages installed from Plugin tools are updated by their publisher.',
      'empty.available': 'Nothing to install',
      'empty.available.hint': 'Plugins published by other nodes that you have not installed appear here',
      'nodes.online': '{n} nodes online',
      'published.at': 'Published',
      'files': '{n} files',
      'rows': '{n} rows',
      'from': 'from',
      'by': 'Publisher',
      'size': 'Size',
      'version': 'Version',
      loading: 'Loading…',
      refresh: 'Refresh',
      rename: 'Rename',
      save: 'Save',
      cancel: 'Cancel',
      error: 'Error',
      'load.failed': 'Load failed',
      'busy.install': 'Installing…',
      'busy.update': 'Updating…',
      'busy.publish': 'Working…',
      'code.modal.title': 'Enter the code',
      'code.modal.hint': 'The publisher sends a random code over WhaleLink. The code is one-time and expires in 10 minutes.',
      'code.placeholder': '6-character code',
      'code.submit': 'Verify',
      'code.ok': 'Authorized; you can install now',
      'code.copy': 'Copy',
      'code.copied': 'Copied',
      'code.copyfail': 'Copy failed; select and copy manually',
      'code.expires': 'Valid until',
      'redeem.last': 'Last check',
      'redeem.ok': 'ok',
      'redeem.bad-code': 'wrong code',
      'redeem.code-expired': 'code expired',
      'redeem.not-coded': 'no code issued yet',
      'redeem.rebound': 'matched another request',
      'redeem.authorized-expired': 'authorization expired',
      'redeem.too-many': 'too many attempts; request voided',
      'redeem.rejected': 'rejected',
      'request.apply': 'Request sent; wait for the publisher to send a code over WhaleLink',
      'drift.banner': '{n} published plugin(s) changed since the last publish: others get the last published bytes; use Republish to ship the new version',
      'download.last': 'Last download',
      'download.failed': 'failed',
      'download.manifest': 'manifest',
    }

    let localeT = (key) => key

    const CSS = `
.ct-main, .ct-pane { --ct-blue:#2f5f9e; --ct-orange:#c9803a; --ct-green:#3f7a55; }
.ct-main { position:relative; display:flex; flex-direction:column; height:100%; min-height:0; box-sizing:border-box; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:13px; line-height:1.45; overflow:hidden; padding:14px 16px 12px; gap:10px; }
body[data-ds-dark-theme] .ct-main, body[data-ds-dark-theme] .ct-pane { --ct-blue:#8fb0e0; --ct-orange:#e0a064; --ct-green:#8cbc93; }
.ct-top { flex:none; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.ct-brand { display:inline-flex; align-items:center; gap:8px; min-width:0; }
.ct-brand-icon { display:inline-flex; flex:none; color:var(--ct-blue); }
.ct-title { font-size:14px; font-weight:600; white-space:nowrap; }
.ct-sub { font-size:11px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
.ct-top-spacer { flex:1 1 auto; }
.ct-nodes { font-size:11px; color:var(--dsw-alias-label-secondary); display:flex; align-items:center; gap:5px; white-space:nowrap; }
.ct-dot { width:7px; height:7px; border-radius:50%; background:var(--dsw-alias-label-secondary); opacity:.35; }
.ct-dot[data-on="1"] { background:var(--ct-green); opacity:1; }
.ct-icon-btn { display:inline-flex; align-items:center; justify-content:center; width:28px; height:28px; padding:0; border:0; border-radius:7px; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; flex:none; transition:background .15s ease, color .15s ease; }
.ct-icon-btn:hover { background:color-mix(in srgb, var(--ct-blue) 12%, transparent); color:var(--ct-blue); }
.ct-icon-btn:focus-visible, .ct-btn:focus-visible, .ct-input:focus-visible, .ct-textarea:focus-visible, .ct-code-input:focus-visible { outline:2px solid color-mix(in srgb, var(--ct-blue) 70%, transparent); outline-offset:1px; }
.ct-alert { flex:none; font-size:11.5px; line-height:1.5; color:var(--ct-orange); border:0.5px solid color-mix(in srgb, var(--ct-orange) 40%, transparent); background:color-mix(in srgb, var(--ct-orange) 8%, transparent); border-radius:9px; padding:6px 9px; }
.ct-error { flex:none; cursor:pointer; font-size:11.5px; color:var(--dsw-alias-state-error-primary); border:0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); border-radius:9px; padding:6px 9px; }
.ct-note { flex:none; cursor:pointer; font-size:11.5px; color:var(--ct-green); border:0.5px solid color-mix(in srgb, var(--ct-green) 40%, transparent); background:color-mix(in srgb, var(--ct-green) 8%, transparent); border-radius:9px; padding:6px 9px; }
.ct-cols { flex:1 1 auto; min-height:0; display:flex; gap:10px; }
.ct-col { flex:1 1 0; min-width:0; min-height:0; display:flex; flex-direction:column; border:0.5px solid var(--dsw-alias-border-l1); border-radius:12px; overflow:hidden; background:color-mix(in srgb, var(--dsw-alias-bg-base) 60%, var(--dsw-alias-bg-layer-1)); }
.ct-col-head { flex:none; display:flex; align-items:center; gap:6px; padding:8px 10px; border-bottom:0.5px solid var(--dsw-alias-border-l1); }
.ct-col-title { font-size:12.5px; font-weight:600; }
.ct-badge { font-size:10px; color:var(--dsw-alias-label-secondary); font-variant-numeric:tabular-nums; margin-left:auto; }
.ct-col-body { flex:1 1 auto; min-height:0; overflow-y:auto; overflow-x:hidden; padding:6px; display:flex; flex-direction:column; gap:5px; }
.ct-filter { flex:none; display:flex; gap:5px; padding:6px 6px 0; }
.ct-filter .ct-input { flex:1 1 auto; min-width:0; }
.ct-tag-more { opacity:.55; border-style:dashed; }
.ct-group-title { font-size:10.5px; color:var(--dsw-alias-label-secondary); padding:4px 4px 1px; display:flex; align-items:center; gap:5px; }
.ct-group-title::after { content:''; flex:1 1 auto; height:1px; background:var(--dsw-alias-border-l1); }
.ct-item { display:flex; align-items:flex-start; gap:7px; padding:7px 8px; border-radius:9px; border:0.5px solid transparent; background:var(--dsw-alias-bg-base); }
.ct-item:hover { border-color:var(--dsw-alias-border-l1); }
.ct-item[data-update="1"] { border-color:color-mix(in srgb, var(--ct-orange) 45%, transparent); background:color-mix(in srgb, var(--ct-orange) 7%, var(--dsw-alias-bg-base)); box-shadow:inset 2.5px 0 0 var(--ct-orange); }
.ct-item[data-update="1"]:hover { border-color:color-mix(in srgb, var(--ct-orange) 70%, transparent); }
.ct-item-main { flex:1 1 auto; min-width:0; }
.ct-item-name { font-size:12px; font-weight:600; word-break:break-all; }
.ct-item-name-row { display:flex; align-items:center; gap:6px; flex-wrap:wrap; min-width:0; }
.ct-item-name-row .ct-item-name { min-width:0; }
.ct-item-entries { display:flex; flex-wrap:wrap; gap:3px; margin-top:4px; }
.ct-item-entries .ct-tag[data-on="0"] { opacity:.3; border-style:dashed; background:transparent; }
.ct-item-meta { font-size:10.5px; color:var(--dsw-alias-label-secondary); display:flex; gap:6px; flex-wrap:wrap; margin-top:2px; }
.ct-item-desc { font-size:10.5px; color:var(--dsw-alias-label-secondary); margin-top:3px; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.ct-skill-path { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:9.5px; color:var(--dsw-alias-label-secondary); word-break:break-all; }
.ct-item-edit { font-size:10.5px; color:var(--ct-orange); margin-top:3px; line-height:1.5; word-break:break-all; }
.ct-item-progress { font-size:10.5px; color:var(--ct-blue); margin-top:3px; font-variant-numeric:tabular-nums; }
.ct-item-actions { display:flex; flex-direction:column; align-items:flex-end; gap:4px; flex:none; }
.ct-btn { border:0.5px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-secondary); border-radius:7px; padding:3px 8px; font-size:10.5px; font-family:inherit; cursor:pointer; white-space:nowrap; transition:all .15s ease; }
.ct-btn:hover { border-color:color-mix(in srgb, var(--ct-blue) 45%, transparent); color:var(--ct-blue); }
.ct-btn[data-primary="1"] { background:linear-gradient(180deg, color-mix(in srgb, var(--ct-blue) 22%, transparent), color-mix(in srgb, var(--ct-blue) 9%, transparent)); border-color:color-mix(in srgb, var(--ct-blue) 45%, transparent); color:var(--dsw-alias-label-primary); }
.ct-btn[data-warn="1"] { color:var(--dsw-alias-state-error-primary); border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.ct-btn:disabled { opacity:.45; cursor:default; }
.ct-tag { display:inline-flex; align-items:center; gap:3px; font-size:9.5px; border-radius:4px; padding:0 4px; line-height:15px; border:0.5px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); }
.ct-tag[data-tone="green"] { color:var(--ct-green); border-color:color-mix(in srgb, var(--ct-green) 40%, transparent); background:color-mix(in srgb, var(--ct-green) 8%, transparent); }
.ct-tag[data-tone="orange"] { color:var(--ct-orange); border-color:color-mix(in srgb, var(--ct-orange) 40%, transparent); background:color-mix(in srgb, var(--ct-orange) 8%, transparent); }
.ct-tag[data-tone="blue"] { color:var(--ct-blue); border-color:color-mix(in srgb, var(--ct-blue) 40%, transparent); background:color-mix(in srgb, var(--ct-blue) 8%, transparent); }
.ct-drift-bar { flex:none; font-size:11.5px; line-height:1.5; color:var(--ct-orange); border:0.5px solid color-mix(in srgb, var(--ct-orange) 40%, transparent); background:color-mix(in srgb, var(--ct-orange) 8%, transparent); border-radius:9px; padding:6px 9px; }
.ct-download-fail { color:var(--dsw-alias-state-error-primary); word-break:break-all; }
.ct-empty { font-size:11px; color:var(--dsw-alias-label-secondary); padding:10px 6px; line-height:1.55; }
.ct-empty-title { color:var(--dsw-alias-label-primary); font-size:11.5px; font-weight:600; margin-bottom:2px; }
.ct-field { display:flex; flex-direction:column; gap:3px; }
.ct-field-label { font-size:11px; color:var(--dsw-alias-label-secondary); }
.ct-field-head { display:flex; align-items:center; justify-content:space-between; gap:6px; }
.ct-field-hint { font-size:10px; color:var(--dsw-alias-label-secondary); line-height:1.5; }
.ct-dev { flex:1 1 auto; min-height:0; display:flex; flex-direction:column; }
.ct-devpage { flex:1 1 auto; min-height:0; overflow-y:auto; padding:10px 12px; display:flex; flex-direction:column; gap:10px; }
.ct-devpage-head { flex:none; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.ct-devpage-title { font-size:14px; font-weight:600; }
.ct-projlist { display:grid; grid-template-columns:repeat(auto-fill,minmax(230px,1fr)); gap:8px; }
.ct-projcard { border:0.5px solid var(--dsw-alias-border-l1); border-radius:11px; padding:10px; background:color-mix(in srgb, var(--dsw-alias-bg-base) 60%, var(--dsw-alias-bg-layer-1)); cursor:pointer; display:flex; flex-direction:column; gap:5px; }
.ct-projcard:hover { border-color:color-mix(in srgb, var(--ct-blue) 40%, var(--dsw-alias-border-l1)); }
.ct-projcard-top { display:flex; align-items:center; gap:6px; }
.ct-projcard-title { font-size:13px; font-weight:600; }
.ct-projcard-meta { display:flex; flex-wrap:wrap; gap:8px; font-size:10.5px; color:var(--dsw-alias-label-secondary); }
.ct-projcard-last { font-size:10px; color:var(--dsw-alias-label-secondary); }
.ct-projcard-actions { display:flex; gap:6px; margin-top:2px; }
.ct-projlist-sec { grid-column:1/-1; font-size:11px; font-weight:600; color:var(--dsw-alias-label-secondary); margin-top:4px; }
.ct-pipe { flex:none; display:flex; gap:0; border:0.5px solid var(--dsw-alias-border-l1); border-radius:9px; overflow:hidden; }
.ct-pipe-step { flex:1 1 0; text-align:center; font-size:11px; padding:7px 4px; color:var(--dsw-alias-label-secondary); position:relative; }
.ct-pipe-step + .ct-pipe-step { border-left:0.5px solid var(--dsw-alias-border-l1); }
.ct-pipe-step[data-on="1"] { color:var(--ct-blue); background:color-mix(in srgb, var(--ct-blue) 9%, transparent); font-weight:600; }
.ct-devsec { flex:none; display:flex; flex-direction:column; gap:6px; }
.ct-devsec-head { display:flex; align-items:center; gap:6px; }
.ct-devsec-title { font-size:12px; font-weight:600; }
.ct-update { display:flex; align-items:flex-start; gap:8px; padding:8px 9px; border:0.5px solid var(--dsw-alias-border-l1); border-radius:10px; }
.ct-update-main { flex:1 1 auto; min-width:0; }
.ct-update-head { display:flex; align-items:baseline; gap:7px; flex-wrap:wrap; }
.ct-update-by { font-size:11.5px; font-weight:600; }
.ct-update-ver { font-size:10px; color:var(--dsw-alias-label-secondary); font-variant-numeric:tabular-nums; }
.ct-update-at { font-size:10px; color:var(--dsw-alias-label-secondary); }
.ct-update-note { font-size:11px; margin-top:3px; }
.ct-update-actions { flex:none; display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end; max-width:46%; }
.ct-members { display:flex; flex-wrap:wrap; gap:5px; }
.ct-chip { font-size:10.5px; padding:3px 9px; border-radius:999px; background:color-mix(in srgb, var(--ct-blue) 10%, transparent); color:var(--dsw-alias-label-primary); }
.ct-chip[data-owner="1"] { background:color-mix(in srgb, var(--ct-blue) 20%, transparent); font-weight:600; }
.ct-inst { flex:none; display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:7px 10px; border-bottom:0.5px solid var(--dsw-alias-border-l1); }
.ct-inst-name { font-size:12px; font-weight:600; }
.ct-inst-profile { font-size:10.5px; color:var(--dsw-alias-label-secondary); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
.ct-inst-hint { font-size:10px; color:var(--dsw-alias-label-secondary); }
.ct-inst-url { font-size:10px; color:var(--ct-blue); text-decoration:none; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ct-recipients { display:flex; flex-direction:column; gap:4px; max-height:210px; overflow-y:auto; padding:6px; border:0.5px solid var(--dsw-alias-border-l1); border-radius:9px; background:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 60%, transparent); }
.ct-recipient { display:flex; align-items:center; gap:6px; font-size:11px; cursor:pointer; padding:3px 4px; border-radius:6px; }
.ct-recipient:hover { background:color-mix(in srgb, var(--ct-blue) 7%, transparent); }
.ct-recipient-name { font-weight:500; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ct-recipient-id { font-size:10px; color:var(--dsw-alias-label-secondary); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
.ct-installs { margin-top:5px; border:0.5px dashed var(--dsw-alias-border-l1); border-radius:8px; padding:5px 7px; display:flex; flex-direction:column; gap:3px; }
.ct-install-row { display:flex; align-items:center; gap:5px; font-size:10px; color:var(--dsw-alias-label-secondary); min-width:0; }
.ct-install-name { font-weight:500; color:var(--dsw-alias-label-primary); max-width:96px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ct-install-ver { font-variant-numeric:tabular-nums; white-space:nowrap; }
.ct-install-at { margin-left:auto; opacity:.8; white-space:nowrap; }
.ct-link { border:0; padding:0; background:transparent; color:var(--ct-blue); font-size:10.5px; font-family:inherit; cursor:pointer; }
.ct-link:hover { text-decoration:underline; }
.ct-textarea { box-sizing:border-box; width:100%; min-height:64px; resize:vertical; border:0.5px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); border-radius:9px; padding:6px 9px; font-size:11px; font-family:inherit; line-height:1.6; outline:none; }
.ct-input { box-sizing:border-box; border:0.5px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); border-radius:7px; padding:3px 7px; font-size:11px; font-family:inherit; outline:none; }
.ct-modal-mask { position:absolute; inset:0; background:color-mix(in srgb, var(--dsw-alias-bg-base) 55%, transparent); display:flex; align-items:center; justify-content:center; padding:16px; z-index:5; }
.ct-modal { width:100%; max-width:400px; max-height:90%; overflow-y:auto; box-sizing:border-box; background:var(--dsw-alias-bg-base); border:0.5px solid var(--dsw-alias-border-l1); border-radius:12px; padding:14px; box-shadow:0 8px 28px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent); display:flex; flex-direction:column; gap:9px; }
.ct-modal[data-wide="1"] { max-width:560px; }
.ct-modal-title { font-size:13px; font-weight:600; }
.ct-kv { display:flex; flex-direction:column; gap:3px; font-size:11.5px; }
.ct-kv-row { display:flex; gap:8px; }
.ct-kv-key { flex:none; width:64px; color:var(--dsw-alias-label-secondary); }
.ct-kv-val { flex:1 1 auto; min-width:0; word-break:break-all; }
.ct-warn { font-size:10.5px; line-height:1.55; color:var(--dsw-alias-state-error-primary); border:0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent); border-radius:8px; padding:6px 8px; }
.ct-modal-actions { display:flex; justify-content:flex-end; gap:6px; }
.ct-tabs { flex:none; display:flex; align-items:center; gap:4px; }
.ct-tab { display:inline-flex; align-items:center; gap:5px; border:0; background:transparent; color:var(--dsw-alias-label-secondary); font-size:12px; font-family:inherit; padding:4px 10px; border-radius:7px; cursor:pointer; transition:background .15s ease, color .15s ease; }
.ct-tab:hover { color:var(--dsw-alias-label-primary); background:color-mix(in srgb, var(--ct-blue) 8%, transparent); }
.ct-tab[data-on="1"] { color:var(--dsw-alias-label-primary); background:color-mix(in srgb, var(--ct-blue) 14%, transparent); box-shadow:inset 0 -2px 0 var(--ct-blue); }
.ct-icon-wrap { position:relative; display:inline-flex; align-items:center; justify-content:center; }
.ct-entry-badge { position:absolute; top:-5px; right:-6px; min-width:14px; height:14px; padding:0 3px; box-sizing:border-box; border-radius:999px; background:#FF3B30; color:#fff; font-size:9.5px; line-height:14px; font-weight:600; text-align:center; font-variant-numeric:tabular-nums; box-shadow:0 0 0 1.5px var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-base)); pointer-events:none; }
.ct-tab-badge { font-size:10px; line-height:15px; min-width:16px; padding:0 5px; box-sizing:border-box; text-align:center; border-radius:999px; background:color-mix(in srgb, var(--ct-orange) 18%, transparent); color:var(--ct-orange); font-variant-numeric:tabular-nums; }
.ct-seg { display:flex; gap:2px; padding:2px; border:0.5px solid var(--dsw-alias-border-l1); border-radius:8px; }
.ct-seg .ct-tab { padding:2px 8px; font-size:10.5px; }
.ct-approvals { flex:1 1 auto; min-height:0; display:flex; flex-direction:column; gap:8px; }
.ct-approvals-head { flex:none; display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.ct-approvals-title { font-size:12.5px; font-weight:600; }
.ct-approvals-sub { font-size:10.5px; color:var(--dsw-alias-label-secondary); margin-top:1px; }
.ct-approvals-list { flex:1 1 auto; min-height:0; overflow-y:auto; display:flex; flex-direction:column; gap:8px; padding-right:2px; }
.ct-user { flex:none; border:0.5px solid var(--dsw-alias-border-l1); border-radius:11px; background:color-mix(in srgb, var(--dsw-alias-bg-base) 60%, var(--dsw-alias-bg-layer-1)); overflow:hidden; }
.ct-user-head { display:flex; align-items:center; flex-wrap:wrap; gap:6px; row-gap:4px; padding:7px 9px; border-bottom:0.5px solid var(--dsw-alias-border-l1); background:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 55%, transparent); }
.ct-user-name { font-size:12.5px; font-weight:600; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ct-user-meta { font-size:10.5px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
.ct-user-body { padding:5px 6px; display:flex; flex-direction:column; gap:4px; }
.ct-req { display:flex; align-items:flex-start; gap:8px; padding:6px 7px; border-radius:8px; background:var(--dsw-alias-bg-base); }
.ct-req-main { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:3px; }
.ct-req-title { font-size:12px; font-weight:600; word-break:break-all; }
.ct-req-meta { font-size:10.5px; color:var(--dsw-alias-label-secondary); display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.ct-req-actions { flex:none; display:flex; flex-direction:column; align-items:flex-end; gap:4px; }
.ct-pane { position:relative; display:flex; flex-direction:column; height:100%; min-height:0; box-sizing:border-box; padding:10px 10px 8px; gap:8px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:13px; line-height:1.45; overflow:hidden; }
.ct-pane-head { flex:none; display:flex; align-items:center; gap:6px; }
.ct-pane-title { font-size:12.5px; font-weight:600; }
.ct-pane-body { flex:1 1 auto; min-height:0; overflow-y:auto; display:flex; flex-direction:column; gap:7px; }
.ct-pane-foot { flex:none; font-size:10px; color:var(--dsw-alias-label-secondary); line-height:1.5; }
.ct-seg-grow { flex:1 1 auto; min-width:0; }
.ct-seg-grow .ct-tab { flex:1 1 0; justify-content:center; padding:3px 8px; }
.ct-tab-badge-soft { background:color-mix(in srgb, var(--ct-blue) 16%, transparent); color:var(--ct-blue); }
.ct-trust-hero { flex:none; display:flex; align-items:center; gap:10px; padding:9px 10px; border:0.5px solid var(--dsw-alias-border-l1); border-radius:11px; background:linear-gradient(135deg, color-mix(in srgb, var(--ct-blue) 9%, var(--dsw-alias-bg-base)), var(--dsw-alias-bg-base) 72%); }
.ct-trust-num { display:flex; align-items:baseline; gap:3px; font-size:22px; font-weight:600; line-height:1; color:var(--ct-blue); font-variant-numeric:tabular-nums; }
.ct-trust-num span { font-size:10px; font-weight:400; color:var(--dsw-alias-label-secondary); }
.ct-trust-hero-main { min-width:0; }
.ct-trust-hero-title { font-size:12.5px; font-weight:600; }
.ct-trust-hero-meta { font-size:10px; color:var(--dsw-alias-label-secondary); margin-top:2px; }
.ct-friend { flex:none; display:flex; align-items:flex-start; gap:8px; padding:8px; border:0.5px solid var(--dsw-alias-border-l1); border-radius:9px; background:var(--dsw-alias-bg-base); transition:border-color .15s ease; }
.ct-friend:hover { border-color:color-mix(in srgb, var(--ct-blue) 35%, transparent); }
.ct-friend[data-ask="1"] { border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.ct-friend-main { flex:1 1 auto; min-width:0; }
.ct-friend-row { display:flex; align-items:center; gap:5px; min-width:0; }
.ct-friend-row .ct-tag { flex:none; }
.ct-friend-name { font-size:12.5px; font-weight:600; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ct-friend-meta { display:flex; align-items:center; gap:5px; flex-wrap:wrap; font-size:10px; color:var(--dsw-alias-label-secondary); margin-top:2px; }
.ct-friend-meta span + span::before { content:'·'; margin-right:5px; opacity:.6; }
.ct-friend-state { display:inline-flex; align-items:center; gap:4px; flex:none; font-size:10px; color:var(--dsw-alias-label-secondary); }
.ct-friend-state[data-on="1"] { color:var(--ct-green); }
.ct-friend-act { flex:none; align-self:center; }
.ct-btn-quiet { border-color:transparent; background:transparent; color:var(--dsw-alias-label-secondary); opacity:.72; }
.ct-btn-quiet:hover { opacity:1; border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); color:var(--dsw-alias-state-error-primary); }
.ct-friend-confirm { display:flex; align-items:center; gap:5px; flex-wrap:wrap; margin-top:6px; font-size:10px; color:var(--dsw-alias-label-secondary); }
.ct-avatar { position:relative; flex:none; display:inline-flex; align-items:center; justify-content:center; border-radius:50%; overflow:hidden; background:color-mix(in srgb, var(--ct-blue) 16%, var(--dsw-alias-bg-layer-1)); color:var(--ct-blue); font-weight:600; line-height:1; }
.ct-avatar[data-tone="1"] { background:color-mix(in srgb, var(--ct-green) 16%, var(--dsw-alias-bg-layer-1)); color:var(--ct-green); }
.ct-avatar[data-tone="2"] { background:color-mix(in srgb, var(--ct-orange) 16%, var(--dsw-alias-bg-layer-1)); color:var(--ct-orange); }
.ct-avatar-img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
.ct-avatar-stack { display:inline-flex; align-items:center; flex:none; }
.ct-avatar-stack .ct-avatar { margin-left:-7px; box-shadow:0 0 0 1.5px var(--dsw-alias-bg-base); }
.ct-avatar-stack .ct-avatar:first-child { margin-left:0; }
.ct-trust-unbound { flex:none; display:flex; align-items:center; gap:8px; padding:8px 9px; border:0.5px dashed var(--dsw-alias-border-l1); border-radius:9px; }
.ct-trust-unbound-text { min-width:0; }
.ct-trust-unbound-title { font-size:11px; font-weight:600; }
.ct-trust-unbound-hint { font-size:10px; color:var(--dsw-alias-label-secondary); margin-top:1px; }
.ct-request { display:flex; align-items:flex-start; gap:8px; padding:8px; border:0.5px solid var(--dsw-alias-border-l1); border-radius:9px; }
.ct-request-main { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:2px; }
.ct-request-name { font-size:12px; font-weight:600; word-break:break-all; }
.ct-code-block { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:3px; }
.ct-code-big { font-size:19px; font-weight:700; letter-spacing:4px; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; color:var(--ct-blue); }
.ct-code-input { width:100%; box-sizing:border-box; font-size:20px; letter-spacing:6px; text-align:center; text-transform:uppercase; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; border:0.5px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); border-radius:9px; padding:8px; outline:none; }
@media (max-width: 860px) {
  .ct-cols { flex-direction:column; overflow-y:auto; }
  .ct-col { flex:none; min-height:220px; }
}
`

    /* 左栏红点：待审批 + 新发布 + 可更新；鲸联同款。 */
    const badgeState = { count: 0 }
    const badgeWatchers = new Set()
    let badgeTimer = null

    function publishBadge(count) {
      const next = Math.max(0, Number(count) || 0)
      if (next === badgeState.count) return
      badgeState.count = next
      for (const watcher of badgeWatchers) {
        try { watcher(next) } catch { /* 单个订阅坏不挡其它 */ }
      }
    }

    function refreshBadge() {
      return fetchJson('/plugintools/badge')
        .then((data) => publishBadge(data?.total))
        .catch(() => {})
    }

    function useBadge() {
      const [value, setValue] = useState(badgeState.count)
      useEffect(() => {
        const watcher = (next) => setValue(next)
        badgeWatchers.add(watcher)
        setValue(badgeState.count)
        if (!badgeTimer) {
          refreshBadge()
          badgeTimer = setInterval(refreshBadge, 20000)
        }
        return () => { badgeWatchers.delete(watcher) }
      }, [])
      return value
    }

    const WhaleIcon = (props) => {
      const size = props?.size || 18
      const unread = useBadge()
      const mark = h('svg', { width: size, height: size, viewBox: '0 0 36 36', 'aria-hidden': 'true' },
        h('path', {
          fill: 'currentColor',
          d: 'M18 11C15.5 9.5 12.5 8.2 9.8 7.4C7 6.6 3.4 6.8 2.6 8.8C1.9 10.4 2.4 12.2 3.4 13.7C5.8 17.4 9.6 19.9 13.8 21.3C14.8 21.7 15.4 22.4 15.4 23.4L15.4 28.4C15.4 29.9 16.6 31 18 31C19.4 31 20.6 29.9 20.6 28.4L20.6 23.4C20.6 22.4 21.2 21.7 22.2 21.3C26.4 19.9 30.2 17.4 32.6 13.7C33.6 12.2 34.1 10.4 33.4 8.8C32.6 6.8 29 6.6 26.2 7.4C23.5 8.2 20.5 9.5 18 11Z',
        }),
      )
      if (!props?.badge) return mark
      return h('span', { className: 'ct-icon-wrap', 'data-ct-unread': unread > 0 ? '1' : '0' },
        mark,
        unread > 0
          ? h('span', { className: 'ct-entry-badge', 'aria-label': localeT('badge.unread', { n: unread }) }, unread > 99 ? '99+' : String(unread))
          : null,
      )
    }
    const RefreshIcon = () => h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
      h('path', { d: 'M13 8a5 5 0 1 1-1.5-3.5M13 2.5V6H9.5', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
    )

    const SettingsIcon = () => h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
      h('circle', { cx: 8, cy: 8, r: 2.2, stroke: 'currentColor', strokeWidth: 1.2 }),
      h('path', { d: 'M8 1.7v1.6M8 12.7v1.6M1.7 8h1.6M12.7 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M12.5 3.5l-1.1 1.1M4.6 11.4l-1.1 1.1', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
    )

    function fmtBytes(bytes) {
      const value = Number(bytes) || 0
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
      return `${(value / 1024 / 1024).toFixed(1)} MB`
    }

    function fmtAgo(value) {
      if (!value) return ''
      const time = new Date(value).getTime()
      if (!Number.isFinite(time)) return fmtTime(value)
      const diff = Date.now() - time
      const zh = localeT('panel.title') === '鲸工'
      if (diff < 60_000) return zh ? '刚刚' : 'just now'
      const mins = Math.floor(diff / 60_000)
      if (mins < 60) return zh ? `${mins} 分钟前` : `${mins} min ago`
      const hours = Math.floor(mins / 60)
      if (hours < 24) return zh ? `${hours} 小时前` : `${hours} h ago`
      const days = Math.floor(hours / 24)
      if (days < 30) return zh ? `${days} 天前` : `${days} d ago`
      return fmtTime(value)
    }

    function fmtTime(value) {
      if (!value) return ''
      try {
        return new Date(value).toLocaleString()
      } catch {
        return String(value)
      }
    }

    // 机器码翻成人话；没登记的就原样抛，至少还能查。
    const ERROR_TEXT = {
      'plugin-not-found': ['插件不存在或已被下架', 'Plugin not found or unpublished'],
      'not-authorized': ['还没有授权，或授权已过期', 'Not authorized, or the authorization expired'],
      'code-expired': ['码过期了，请对方重新生成', 'Code expired; ask the publisher for a new one'],
      'too-many-attempts': ['试错太多次，这条申请已作废，请重新申请', 'Too many attempts; the request is voided. Apply again.'],
      'request-not-found': ['找不到这条申请', 'Request not found'],
      rejected: ['对方拒绝了这条申请', 'The publisher rejected this request'],
      'authorized-expired': ['授权过期，请重新兑换', 'Authorization expired; redeem again'],
      gone: ['对方那边的包文件不见了，请让对方重新发布', 'The publisher\'s files are gone; ask them to republish'],
      changed: ['对方的内容在下载途中变了，刷新后重试', 'Content changed during download; refresh and retry'],
      'snapshot-broken': ['对方的发布快照坏了，请让对方重新发布', 'The publisher\'s snapshot is broken; ask them to republish'],
      'file-not-in-manifest': ['这个文件不在对方的清单里', 'That file is not in the publisher\'s manifest'],
    }

    async function fetchJson(url, options) {
      const response = await fetch(url, options)
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const code = String(data?.error || '')
        const mapped = ERROR_TEXT[code]
        const zh = localeT('panel.title') === '鲸工'
        throw new Error(mapped ? (zh ? mapped[0] : mapped[1]) : (code || `HTTP ${response.status}`))
      }
      return data
    }

    function postJson(url, body) {
      return fetchJson(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      })
    }

    /** 组件外的取词：右栏面板不在 CloudPanel 里，没有它那份局部 t。 */
    function tr(key, vars) {
      let text = localeT(key)
      if (vars) for (const [name, value] of Object.entries(vars)) text = text.replace(`{${name}}`, String(value))
      return text
    }

    /** 待审批条目按请求用户（节点）归组：一个用户一张卡，先看人再看包。 */
    const APPROVAL_STATE_RANK = { pending: 0, coded: 0, authorized: 2, expired: 3, rejected: 4 }
    function approvalGroups(incoming, nodes, trustGuests) {
      const nodesById = new Map((nodes || []).map((node) => [node.id, node]))
      const trustByNode = new Map((trustGuests || []).map((guest) => [guest.nodeId, guest]))
      const groups = new Map()
      for (const item of incoming || []) {
        const key = item.nodeId || item.nodeName || 'unknown'
        if (!groups.has(key)) {
          groups.set(key, {
            key,
            nodeId: item.nodeId,
            nodeName: item.nodeName || item.nodeId || tr('unknown'),
            items: [],
            online: false,
            pending: 0,
            lastAt: 0,
          })
        }
        groups.get(key).items.push(item)
      }
      const list = [...groups.values()]
      for (const group of list) {
        const node = nodesById.get(group.nodeId)
        const guest = trustByNode.get(group.nodeId)
        group.online = Boolean(node?.online)
        group.trusted = Boolean(guest)
        group.friendName = guest?.friendName || ''
        group.lastAt = group.items.reduce((max, item) => Math.max(max, Number(item.at) || 0), 0)
        group.pending = group.items.filter((item) => item.state === 'pending' || item.state === 'coded').length
        group.items.sort((a, b) =>
          (APPROVAL_STATE_RANK[a.state] ?? 5) - (APPROVAL_STATE_RANK[b.state] ?? 5)
          || (Number(b.at) || 0) - (Number(a.at) || 0),
        )
      }
      // 有待处理的人排前面；再看最近一次申请，谁刚来谁在上。
      list.sort((a, b) =>
        Number(b.pending > 0) - Number(a.pending > 0)
        || b.lastAt - a.lastAt
        || String(a.nodeName).localeCompare(String(b.nodeName)),
      )
      return list
    }

    /** 头像：有鲸联头像就显示照片，没有 / 拉不到就用首字母圆标（颜色按 ID 稳定分配）。 */
    function FriendAvatar(props) {
      const friendId = props?.friendId || ''
      const name = props?.name || ''
      const size = Number(props?.size) || 30
      const [failed, setFailed] = useState(false)
      const letter = String(name).trim().slice(0, 1).toUpperCase() || '?'
      return h('span', {
        className: 'ct-avatar',
        'data-tone': avatarTone(friendId || name),
        style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(10, Math.round(size * 0.38))}px` },
        title: name,
        'aria-hidden': 'true',
      },
        h('span', null, letter),
        friendId && !failed
          ? h('img', {
              className: 'ct-avatar-img',
              src: `/plugintools/trust/avatar?friendId=${encodeURIComponent(friendId)}`,
              alt: '',
              loading: 'lazy',
              onError: () => setFailed(true),
            })
          : null,
      )
    }

    function avatarTone(seed) {
      const text = String(seed || '')
      let hash = 0
      for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) >>> 0
      return String(hash % 3)
    }

    /**
     * 右栏：审批 / 信任两页，共用一份 5 秒轮询。
     * 窄栏只回答「现在要不要我管」：审批里发码 / 拒绝，信任页看谁免码、谁在线；
     * 绑好友、批量管理回主面板。
     */
    function ApprovalsPane() {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState('')
      const [tab, setTab] = useState('approvals')
      const [untrustAsk, setUntrustAsk] = useState('')
      const alive = useRef(true)

      const load = useCallback(async () => {
        try {
          const [requests, overview] = await Promise.all([
            fetchJson('/plugintools/requests'),
            fetchJson('/plugintools/overview'),
          ])
          if (!alive.current) return
          setData({ requests, overview })
          setError('')
        } catch (caught) {
          if (alive.current) setError(`${tr('load.failed')}：${caught?.message || caught}`)
        }
      }, [])

      useEffect(() => {
        alive.current = true
        load()
        const timer = setInterval(() => {
          if (!document.hidden) load()
        }, 5000)
        return () => {
          alive.current = false
          clearInterval(timer)
        }
      }, [load])

      const act = async (kind, applyId) => {
        setBusy(`${kind}:${applyId}`)
        setError('')
        try {
          await postJson(kind === 'approve' ? '/plugintools/requests/approve' : '/plugintools/requests/reject', { applyId })
          await load()
        } catch (caught) {
          setError(`${tr('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }

      const copy = async (code) => {
        try {
          await navigator.clipboard.writeText(code)
        } catch {
          /* 剪贴板不可用就让人手动选，不弹错误 */
        }
      }

      const incoming = data?.requests?.incoming || []
      const pending = incoming.filter((item) => item.state === 'pending' || item.state === 'coded')
      const groups = approvalGroups(pending, data?.overview?.nodes || [], data?.requests?.trust?.guests || [])
      const trust = data?.requests?.trust || {}
      const guests = trust.guests || []
      const unboundFriends = (trust.friends || []).filter((friend) => !friend.trusted)
      const onlineGuests = guests.filter((guest) => guest.online).length
      const boundGuests = guests.filter((guest) => guest.friendId).length
      const switchTab = (next) => {
        setUntrustAsk('')
        setTab(next)
      }

      const untrust = async (guest) => {
        setBusy(`untrust:${guest.nodeId}`)
        setError('')
        try {
          await postJson('/plugintools/trust', { action: 'remove', nodeId: guest.nodeId })
          setUntrustAsk('')
          await load()
        } catch (caught) {
          setError(`${tr('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }

      /** 信任的人：优先显示鲸联好友名（人），节点名与尾号放第二行（机器）。 */
      const trustGuestRow = (guest) => {
        const name = guest.friendName || guest.name || guest.nodeId
        const asking = untrustAsk === guest.nodeId
        const machine = guest.nodeName && guest.nodeName !== name ? guest.nodeName : ''
        return h('div', { className: 'ct-friend', key: guest.nodeId, 'data-ask': asking ? '1' : '0' },
          h(FriendAvatar, { friendId: guest.friendId, name, size: 30 }),
          h('div', { className: 'ct-friend-main' },
            h('div', { className: 'ct-friend-row' },
              h('span', { className: 'ct-friend-name' }, name),
              guest.friendId
                ? h('span', { className: 'ct-tag', 'data-tone': 'blue' }, tr('approvals.trust.friendTag'))
                : h('span', { className: 'ct-tag' }, tr('approvals.trust.tag')),
              h('span', { className: 'ct-top-spacer' }),
              h('span', { className: 'ct-friend-state', 'data-on': guest.online ? '1' : '0' },
                h('span', { className: 'ct-dot', 'data-on': guest.online ? '1' : '0' }),
                guest.online ? tr('trust.pane.online') : tr('trust.pane.offline'),
              ),
            ),
            h('div', { className: 'ct-friend-meta' },
              machine ? h('span', null, machine) : null,
              h('span', { title: guest.nodeId }, `YX…${String(guest.nodeId || '').slice(-4)}`),
              h('span', null, guest.lastUsedAt ? tr('trust.pane.used', { time: fmtAgo(guest.lastUsedAt) }) : tr('approvals.trust.never')),
            ),
            asking
              ? h('div', { className: 'ct-friend-confirm' },
                  h('span', null, tr('trust.pane.confirm')),
                  h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => setUntrustAsk('') }, tr('trust.pane.cancel')),
                  h('button', { className: 'ct-btn', 'data-warn': '1', disabled: Boolean(busy), onClick: () => untrust(guest) }, tr('approvals.trust.remove')),
                )
              : null,
          ),
          asking
            ? null
            : h('div', { className: 'ct-friend-act' },
                h('button', { className: 'ct-btn ct-btn-quiet', disabled: Boolean(busy), onClick: () => setUntrustAsk(guest.nodeId) }, tr('trust.pane.remove')),
              ),
        )
      }

      const trustView = () => h(React.Fragment, null,
        h('div', { className: 'ct-trust-hero' },
          h('div', { className: 'ct-trust-num' }, String(guests.length), h('span', null, tr('trust.pane.unit'))),
          h('div', { className: 'ct-trust-hero-main' },
            h('div', { className: 'ct-trust-hero-title' }, tr('trust.pane.title')),
            guests.length ? h('div', { className: 'ct-trust-hero-meta' }, tr('trust.pane.meta', { online: onlineGuests, bound: boundGuests })) : null,
          ),
        ),
        guests.length === 0
          ? h('div', { className: 'ct-empty' },
              h('div', { className: 'ct-empty-title' }, tr('trust.pane.empty')),
              tr('trust.pane.empty.hint'),
            )
          : guests.map(trustGuestRow),
        unboundFriends.length
          ? h('div', { className: 'ct-trust-unbound' },
              h('div', { className: 'ct-avatar-stack' },
                unboundFriends.slice(0, 4).map((friend) => h(FriendAvatar, { key: friend.friendId, friendId: friend.friendId, name: friend.name, size: 22 })),
              ),
              h('div', { className: 'ct-trust-unbound-text' },
                h('div', { className: 'ct-trust-unbound-title' }, tr('trust.pane.unbound', { n: unboundFriends.length })),
                h('div', { className: 'ct-trust-unbound-hint' }, tr('trust.pane.unbound.hint')),
              ),
            )
          : null,
      )

      const paneRequest = (item) => h('div', { className: 'ct-req', key: item.applyId },
        h('div', { className: 'ct-req-main' },
          h('div', { className: 'ct-req-title' }, `${item.title || item.name}@${item.version}`),
          h('div', { className: 'ct-req-meta' },
            h('span', { className: 'ct-tag', 'data-tone': item.kind === 'skill' ? 'blue' : '' }, tr(`kind.${item.kind === 'skill' ? 'skill' : 'plugin'}`)),
            h('span', { className: 'ct-tag', 'data-tone': 'orange' }, tr(`status.${item.state}`)),
            h('span', null, fmtAgo(item.at)),
          ),
          item.state === 'coded'
            ? h('div', { className: 'ct-code-block' },
                h('span', { className: 'ct-code-big' }, item.code),
                h('button', { className: 'ct-btn', onClick: () => copy(item.code) }, tr('code.copy')),
              )
            : null,
        ),
        h('div', { className: 'ct-req-actions' },
          item.state === 'coded'
            ? h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => act('approve', item.applyId) }, tr('action.recode'))
            : h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: () => act('approve', item.applyId) }, tr('action.zcode')),
          h('button', { className: 'ct-btn', 'data-warn': '1', disabled: Boolean(busy), onClick: () => act('reject', item.applyId) }, tr('action.reject')),
        ),
      )

      return h('div', { className: 'ct-pane' },
        h('style', null, CSS),
        h('div', { className: 'ct-pane-head' },
          h('div', { className: 'ct-seg ct-seg-grow' },
            h('button', { className: 'ct-tab', 'data-on': tab === 'approvals' ? '1' : '0', title: tr('approvals.sub'), onClick: () => switchTab('approvals') },
              tr('tab.approvals'),
              pending.length ? h('span', { className: 'ct-tab-badge' }, String(pending.length)) : null,
            ),
            h('button', { className: 'ct-tab', 'data-on': tab === 'trust' ? '1' : '0', title: tr('approvals.trust.sub'), onClick: () => switchTab('trust') },
              tr('tab.trust'),
              guests.length ? h('span', { className: 'ct-tab-badge ct-tab-badge-soft' }, String(guests.length)) : null,
            ),
          ),
          h('button', { className: 'ct-icon-btn', title: tr('refresh'), onClick: load }, h(RefreshIcon)),
        ),
        error ? h('div', { className: 'ct-error', title: tr('dismiss'), onClick: () => setError('') }, error) : null,
        h('div', { className: 'ct-pane-body' },
          data == null
            ? h('div', { className: 'ct-empty' }, tr('loading'))
            : tab === 'approvals'
              ? groups.length === 0
                ? h('div', { className: 'ct-empty' },
                    h('div', { className: 'ct-empty-title' }, tr('approvals.pane.empty')),
                    tr('approvals.pane.empty.hint'),
                  )
                : groups.map((group) => h('div', { className: 'ct-user', key: group.key },
                    h('div', { className: 'ct-user-head' },
                      h('span', { className: 'ct-dot', 'data-on': group.online ? '1' : '0' }),
                      h('span', { className: 'ct-user-name' }, group.nodeName),
                      h('span', { className: 'ct-user-meta', title: group.nodeId, style: { fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace' } }, `YX…${String(group.nodeId || '').slice(-4)}`),
                      group.trusted
                        ? h('span', { className: 'ct-tag', 'data-tone': 'green', title: tr('approvals.trust.direction') }, tr('approvals.trust.tag'))
                        : null,
                      h('span', { className: 'ct-badge' }, tr('approvals.pending', { n: group.pending })),
                    ),
                    h('div', { className: 'ct-user-body' }, group.items.map(paneRequest)),
                  ))
              : trustView(),
        ),
        h('div', { className: 'ct-pane-foot' }, tab === 'trust' ? tr('trust.pane.foot') : tr('approvals.pane.hint')),
      )
    }

    function CloudPanel() {
      const [overview, setOverview] = useState(null)
      const [requests, setRequests] = useState(null)
      const [tab, setTab] = useState('plugins')
      const [approvalFilter, setApprovalFilter] = useState('pending')
      const [bindPick, setBindPick] = useState({})
      const [fillModal, setFillModal] = useState(null)
      const [fillCode, setFillCode] = useState('')
      const [fillBusy, setFillBusy] = useState(false)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [confirm, setConfirm] = useState(null)
      const [nameEdit, setNameEdit] = useState(null)
      const [nameBusy, setNameBusy] = useState(false)
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [settingsData, setSettingsData] = useState(null)
      const [settingsDraft, setSettingsDraft] = useState({ author: '', ownDirs: '' })
      const [settingsBusy, setSettingsBusy] = useState(false)
      const [cacheAsk, setCacheAsk] = useState(false)
      const [skillPublish, setSkillPublish] = useState(null)
      const [devPromote, setDevPromote] = useState(null)
      const [expPublish, setExpPublish] = useState(null)
      const [devCopy, setDevCopy] = useState(false)
      const [stagePick, setStagePick] = useState(null)
      const [stageRelease, setStageRelease] = useState(null)
      const [devProject, setDevProject] = useState(null)
      const [filter, setFilter] = useState('')
      const [publishModal, setPublishModal] = useState(null)
      const [openInstalls, setOpenInstalls] = useState('')
      const [updateOnly, setUpdateOnly] = useState(false)
      const alive = useRef(true)

      const t = (key, vars) => {
        let text = localeT(key)
        if (vars) for (const [name, value] of Object.entries(vars)) text = text.replace(`{${name}}`, String(value))
        return text
      }
      const isZh = () => localeT('panel.title') === '鲸工'

      const load = useCallback(async () => {
        try {
          const data = await fetchJson('/plugintools/overview')
          if (!alive.current) return
          setOverview(data)
          setError('')
        } catch (caught) {
          if (alive.current) setError(`${t('load.failed')}：${caught?.message || caught}`)
        }
      }, [])

      useEffect(() => {
        // 打开面板：可装 / 可更新算看过（待审批保留，那是待办）。
        postJson('/plugintools/badge/seen', {}).then(() => refreshBadge()).catch(() => {})
        alive.current = true
        load()
        // 面板切到后台就别再每 10 秒拉一次：白耗电。
        const timer = setInterval(() => {
          if (document.hidden) return
          load()
        }, 10000)
        return () => {
          alive.current = false
          clearInterval(timer)
        }
      }, [load])

      // 安装/更新时把轮询调快，否则 10 秒才动一格，看着像卡住。
      useEffect(() => {
        if (!busy) return undefined
        const fast = setInterval(() => {
          if (!document.hidden) load()
        }, 1500)
        return () => clearInterval(fast)
      }, [busy, load])

      // Esc 关掉最上面那层，不用去够右上角。
      useEffect(() => {
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          if (fillModal) {
            setFillModal(null)
            return
          }
          if (skillPublish) {
            setSkillPublish(null)
            return
          }
          if (devPromote) {
            setDevPromote(null)
            return
          }
          if (expPublish) {
            setExpPublish(null)
            return
          }
          if (devCopy) {
            setDevCopy(false)
            return
          }
          if (stagePick) {
            setStagePick(null)
            return
          }
          if (stageRelease) {
            setStageRelease(null)
            return
          }
          if (settingsOpen) {
            setSettingsOpen(false)
            return
          }
          if (confirm) setConfirm(null)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [fillModal, settingsOpen, confirm, skillPublish, devPromote, expPublish, devCopy, stagePick, stageRelease])

      const openSettings = async () => {
        try {
          const data = await fetchJson('/plugintools/settings')
          setSettingsData(data)
          setSettingsDraft({
            author: data.author || '',
            ownDirs: (data.ownDirs || []).join('\n'),
            rndDirs: (data.rndDirs || []).join('\n'),
            showExperiments: data.showExperiments === true,
            devProfile: data.devProfile || 'rnd',
          })
          setSettingsOpen(true)
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        }
      }

      const saveSettings = async () => {
        setSettingsBusy(true)
        setError('')
        try {
          const data = await postJson('/plugintools/settings', {
            author: settingsDraft.author,
            ownDirs: settingsDraft.ownDirs.split('\n'),
            rndDirs: String(settingsDraft.rndDirs || '').split('\n'),
            showExperiments: Boolean(settingsDraft.showExperiments),
            devProfile: settingsDraft.devProfile,
          })
          setSettingsData(data)
          setSettingsOpen(false)
          setNotice(t('settings.saved'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setSettingsBusy(false)
        }
      }

      const detectDirs = async () => {
        try {
          const data = await postJson('/plugintools/settings/detect', {})
          setSettingsDraft((draft) => ({ ...draft, ownDirs: (data.ownDirs || []).join('\n') }))
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        }
      }

      const cleanCache = async () => {
        setSettingsBusy(true)
        setError('')
        try {
          const result = await postJson('/plugintools/cache/cleanup', {})
          setCacheAsk(false)
          setNotice(t('settings.cache.done', { n: result.removed, size: fmtBytes(result.freed) }))
          setSettingsData(await fetchJson('/plugintools/settings'))
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setSettingsBusy(false)
        }
      }

      const loadRequests = useCallback(async () => {
        const data = await fetchJson('/plugintools/requests')
        if (alive.current) setRequests(data)
        return data
      }, [])

      // 审批 Tab 打开就按 5 秒刷一次：验证码这件事等不起 10 秒的轮询。
      useEffect(() => {
        if (tab !== 'approvals' && tab !== 'trust') return undefined
        const tick = () => {
          loadRequests().catch((caught) => {
            if (alive.current) setError(`${tr('error')}：${caught?.message || caught}`)
          })
        }
        tick()
        const timer = setInterval(() => {
          if (!document.hidden) tick()
        }, 5000)
        return () => clearInterval(timer)
      }, [tab, loadRequests])

      const run = async (key, action) => {
        setBusy(key)
        setError('')
        try {
          const result = await action()
          if (result?.message) setNotice(result.message)
          setConfirm(null)
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }

      const install = (item, nodeId, version, applyId) => run('install', () => postJson('/plugintools/install', {
        nodeId,
        name: item.name,
        version,
        applyId,
      }))

      const publish = (name, on, options = {}) => run(`publish:${name}`, () => postJson('/plugintools/publish', { name, published: on, ...options }))
      /** 发布 / 重新发布都先过一道范围选择：公开还是私有、私有发给谁。 */
      const openPublish = (item) => {
        const existing = (overview?.published || []).find((entry) => entry.name === item.name)
        setPublishModal({
          name: item.name,
          title: item.title || item.name,
          version: item.version || existing?.version || '',
          visibility: existing?.visibility === 'private' ? 'private' : 'public',
          recipients: (existing?.recipients || []).map((guest) => guest.nodeId),
          manual: '',
        })
      }
      const togglePublishRecipient = (id) => setPublishModal((state) => {
        if (!state) return state
        const has = state.recipients.includes(id)
        return { ...state, recipients: has ? state.recipients.filter((value) => value !== id) : [...state.recipients, id] }
      })
      const addPublishRecipient = () => {
        if (!publishModal) return
        const id = String(publishModal.manual || '').trim()
        if (!/^[A-Za-z0-9]{4,32}$/.test(id)) {
          setError(t('publish.manual.bad'))
          return
        }
        setPublishModal({ ...publishModal, manual: '', recipients: publishModal.recipients.includes(id) ? publishModal.recipients : [...publishModal.recipients, id] })
        setError('')
      }
      const submitPublish = async () => {
        if (!publishModal) return
        if (publishModal.visibility === 'private' && !publishModal.recipients.length) {
          setError(t('publish.recipients.none'))
          return
        }
        setBusy(`publish:${publishModal.name}`)
        setError('')
        try {
          const result = await postJson('/plugintools/publish', {
            name: publishModal.name,
            published: true,
            visibility: publishModal.visibility,
            recipients: publishModal.recipients,
          })
          setPublishModal(null)
          setNotice(result?.message || t('publish.confirm'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }
      const setEnabled = (name, enabled) => run(`enabled:${name}`, () => postJson('/plugintools/bundle/enabled', { name, enabled }))
      const removePlugin = (name) => run(`remove:${name}`, () => postJson('/plugintools/bundle/remove', { name }))

      /* 研发：研发版装/卸、切回正式、打开目录；实验版发布与试装走 dev: 通道。 */
      const devInstall = (name) => run(`dev:${name}`, () => postJson('/plugintools/rnd/install', { name }))
      const devOpen = (name) => run(`dev-open:${name}`, () => postJson('/plugintools/rnd/open', { name }))
      const devRevert = (name) => run(`dev-revert:${name}`, () => postJson('/plugintools/rnd/revert', { name }))
      const devExperiment = (name, on) => run(`exp:${name}`, () => postJson('/plugintools/experiment/publish', { name, published: on }))
      const instAction = (action, name) => run(`inst:${action}:${name || ''}`, () => postJson('/plugintools/dev/instance', { action, name }))
      /** 试装的实验版 → 我的研发源码。同名冲突时弹确认，覆盖会把旧目录备份。 */
      const devFromTrial = async (item) => {
        setBusy(`fromtrial:${item.name}`)
        setError('')
        try {
          const result = await postJson('/plugintools/dev/from-trial', { name: item.baseName || item.name, nodeId: item.nodeId || '', version: item.version || '' })
          if (result?.message) setNotice(result.message)
          await load()
        } catch (caught) {
          const text = String(caught?.message || caught)
          if (text.includes('研发目录里已有同名目录')) setConfirm({ kind: 'trialCopy', item })
          else setError(`${t('error')}：${text}`)
        } finally {
          setBusy('')
        }
      }
      const devFromTrialOverwrite = (item) => run(`fromtrial:${item.name}`, () => postJson('/plugintools/dev/from-trial', { name: item.baseName || item.name, nodeId: item.nodeId || '', version: item.version || '', overwrite: true }))
      const devCopyTo = (name) => run(`copy:${name}`, async () => {
        const result = await postJson('/plugintools/dev/copy', { name })
        setDevCopy(false)
        return { ...result, message: result?.message || t('dev.copy.done') }
      })
      const expInstall = (item, nodeId, version, applyId) => run('install', () => postJson('/plugintools/experiment/install', {
        nodeId,
        name: item.name,
        version,
        applyId,
        channel: item.__channel || 'dev',
      }))
      /** 实验版是定点发送：发布 / 更新都必须先点名，名单就是可见与授权范围。 */
      const openExpPublish = (item) => {
        // 成员发布时，项目信息从「共享给我的研发版」里同包名的条目读。
        const peer = (overview?.dev?.experiments || []).find((entry) => (entry.baseName || '') === item.name && entry.project)
        const project = item.experiment?.project || peer?.project || { owner: '', ownerName: '', members: [], title: '' }
        setExpPublish({
          item,
          project,
          title: project.title || item.title || '',
          note: item.experiment?.note || '',
          recipients: [...new Set([...(item.experiment?.recipients || []), ...(project.members || [])])],
          manual: '',
        })
      }
      const toggleRecipient = (id) => setExpPublish((state) => {
        if (!state) return state
        const has = state.recipients.includes(id)
        return { ...state, recipients: has ? state.recipients.filter((item) => item !== id) : [...state.recipients, id] }
      })
      const addManualRecipient = () => {
        if (!expPublish) return
        const id = String(expPublish.manual || '').trim()
        if (!/^[A-Za-z0-9]{4,32}$/.test(id)) {
          setError(t('dev.recipients.manual'))
          return
        }
        setExpPublish({ ...expPublish, manual: '', recipients: expPublish.recipients.includes(id) ? expPublish.recipients : [...expPublish.recipients, id] })
        setError('')
      }
      const submitExpPublish = async () => {
        if (!expPublish) return
        if (!expPublish.recipients.length) {
          setError(t('dev.recipients.none'))
          return
        }
        setBusy(`exp:${expPublish.item.name}`)
        setError('')
        try {
          const result = await postJson('/plugintools/experiment/publish', {
            name: expPublish.item.name,
            published: true,
            members: expPublish.recipients,
            note: expPublish.note || '',
            title: expPublish.title || '',
            ownerId: expPublish.project?.owner || '',
            ownerName: expPublish.project?.ownerName || '',
          })
          setExpPublish(null)
          setNotice(result?.message || t('dev.publish'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }
      /** 发起人定预装版：从更新里选一条，落到自己节点上。 */
      const openStagePick = (item) => setStagePick({
        item,
        note: item.note || '',
      })
      const submitStagePick = async () => {
        if (!stagePick) return
        setBusy(`stage:${stagePick.item.name}`)
        setError('')
        try {
          const result = await postJson('/plugintools/staging/publish', {
            name: stagePick.item.baseName || stagePick.item.name,
            sourceNodeId: stagePick.item.nodeId || '',
            version: stagePick.item.version || '',
            note: stagePick.note || '',
          })
          setStagePick(null)
          setNotice(result?.message || t('dev.stage.publish'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }
      const openStageRelease = (item) => setStageRelease({ item, version: item.version || '0.1.0' })
      const submitStageRelease = async () => {
        if (!stageRelease) return
        setBusy(`release:${stageRelease.item.name}`)
        setError('')
        try {
          const result = await postJson('/plugintools/staging/release', {
            name: stageRelease.item.baseName || stageRelease.item.name,
            version: stageRelease.version,
          })
          setStageRelease(null)
          setNotice(result?.message || t('dev.stage.release'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }
      const removeStagingItem = (item) => run(`stage-remove:${item.name}`, () => postJson('/plugintools/staging/remove', { name: item.baseName || item.name }))
      const installUpdateInstance = (item) => run(`upd-inst:${item.name}`, () => postJson('/plugintools/dev/instance', {
        action: 'installSnapshot',
        nodeId: item.nodeId,
        name: item.name,
        version: item.version,
      }))
      const openDevPromote = (item) => setDevPromote({ item, version: item.runningVersion || item.version || '0.1.0' })
      const submitDevPromote = async () => {
        if (!devPromote) return
        setBusy(`promote:${devPromote.item.name}`)
        setError('')
        try {
          const result = await postJson('/plugintools/rnd/promote', { name: devPromote.item.name, version: devPromote.version })
          setDevPromote(null)
          setNotice(result?.message || t('dev.promote'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }

      const doApply = async (nodeId, name, version) => {
        setBusy(`apply:${name}`)
        setError('')
        try {
          const record = await postJson('/plugintools/outgoing/apply', { nodeId, name, version })
          // 信任访客：申请就带授权回来，不用等码，直接可以点安装。
          setNotice(record?.state === 'authorized' ? t('request.trusted') : t('request.apply'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }

      const openFill = (info) => {
        setFillModal(info)
        setFillCode('')
      }

      const submitCode = async () => {
        if (!fillModal) return
        setFillBusy(true)
        setError('')
        try {
          await postJson('/plugintools/outgoing/redeem', {
            nodeId: fillModal.nodeId,
            applyId: fillModal.applyId,
            code: fillCode,
          })
          setFillModal(null)
          setFillCode('')
          setNotice(t('code.ok'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setFillBusy(false)
        }
      }

      const approve = async (applyId) => {
        setBusy(`approve:${applyId}`)
        setError('')
        try {
          await postJson('/plugintools/requests/approve', { applyId })
          await loadRequests()
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }

      const reject = async (applyId) => {
        setBusy(`reject:${applyId}`)
        setError('')
        try {
          await postJson('/plugintools/requests/reject', { applyId })
          await loadRequests()
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }

      /** 信任访客：一个节点一张信任状，之后 TA 装任何插件、升级都免码。 */
      const trustAdd = (nodeId, name) => run(`trust:${nodeId}`, async () => {
        const data = await postJson('/plugintools/trust', { action: 'add', nodeId, name })
        await loadRequests()
        return { ...(data && typeof data === 'object' ? data : {}), message: t('approvals.trust.notice.add') }
      })

      const trustRemove = (nodeId) => run(`trust:${nodeId}`, async () => {
        const data = await postJson('/plugintools/trust', { action: 'remove', nodeId })
        await loadRequests()
        return { ...(data && typeof data === 'object' ? data : {}), message: t('approvals.trust.notice.remove') }
      })

      /** 解绑好友：只清好友标，不动这台节点的信任。 */
      const unbindFriend = (friend) => run(`trust:${friend.friendId}`, async () => {
        await postJson('/plugintools/trust', { action: 'unbind', friendId: friend.friendId })
        await loadRequests()
        return { message: t('approvals.trust.notice.unbind', { friend: friend.name }) }
      })

      /** 把鲸联好友绑到 TA 的鲸工节点：鲸工与鲸联密钥不同，认人只能人工绑一次。 */
      const bindFriend = (friend, node) => run(`trust:${node?.id || friend.friendId}`, async () => {
        const data = await postJson('/plugintools/trust', {
          action: 'add',
          nodeId: node?.id || '',
          name: node?.name || '',
          friendId: friend.friendId,
          friendName: friend.name,
          source: 'friend',
        })
        setBindPick((picks) => {
          const next = { ...picks }
          delete next[friend.friendId]
          return next
        })
        await loadRequests()
        return { ...(data && typeof data === 'object' ? data : {}), message: t('approvals.trust.notice.bind', { friend: friend.name }) }
      })

      const copyCode = async (code) => {
        try {
          await navigator.clipboard.writeText(code)
          setNotice(t('code.copied'))
        } catch {
          setNotice(t('code.copyfail'))
        }
      }

      const saveName = async () => {
        if (nameEdit == null) return
        setNameBusy(true)
        setError('')
        try {
          await postJson('/plugintools/rename', { name: nameEdit })
          setNameEdit(null)
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setNameBusy(false)
        }
      }

      const onlineCount = (overview?.nodes || []).filter((node) => node.online).length
      const incomingCount = overview?.incomingCount || 0
      const devCount = (overview?.dev?.items || []).length + (overview?.dev?.trials || []).length

      const ENTRY_ORDER = ['left', 'main', 'right', 'menu', 'header', 'inputTop', 'inputBottom', 'sideFoot', 'bottom']
      // 九个入口不再全摆出来：命中的排前面，没命中的折成「+N」，悬停列全。
      // 窄列里 9 个标签会堆成一面墙，把真正要看的作者/来源挤下去。
      const entryTags = (item) => {
        const owned = new Set(Array.isArray(item.entries) ? item.entries : [])
        const hits = ENTRY_ORDER.filter((key) => owned.has(key))
        const misses = ENTRY_ORDER.filter((key) => !owned.has(key))
        const tags = hits.map((key) => h('span', {
          className: 'ct-tag',
          key,
          'data-tone': 'blue',
          'data-on': '1',
          title: `${t(`entry.${key}`)} · ${t(`entry.${key}.hint`)}`,
        }, t(`entry.${key}`)))
        if (!hits.length) {
          tags.push(h('span', {
            className: 'ct-tag',
            key: 'none',
            title: t('entry.none.hint'),
          }, t('entry.none')))
        }
        if (misses.length) {
          tags.push(h('span', {
            className: 'ct-tag ct-tag-more',
            key: 'more',
            title: misses.map((key) => `${t(`entry.${key}`)} · ${t(`entry.${key}.hint`)}`).join('\n'),
          }, `+${misses.length}`))
        }
        return tags
      }

      const requestButton = (item, nodeId, version, requestState) => {
        const record = requestState || { state: 'none', applyId: '' }
        // 私有发布对名单内节点是「点名即授权」：不摆申请按钮，点安装 / 更新时由服务端补一条申请。
        if (item.__direct && (record.state === 'none' || record.state === 'expired' || record.state === 'rejected')) {
          return h('button', {
            className: 'ct-btn',
            'data-primary': '1',
            disabled: Boolean(busy),
            onClick: () => setConfirm({ kind: item.__kind || 'install', item, applyId: '' }),
          }, item.__update ? `${t('action.update')} v${version}` : t('action.install'))
        }
        if (record.state === 'authorized') {
          const button = h('button', {
            className: 'ct-btn',
            'data-primary': '1',
            disabled: Boolean(busy),
            onClick: () => setConfirm({ kind: item.__kind || 'install', item, applyId: record.applyId }),
          }, item.__update ? `${t('action.update')} v${version}` : t('action.install'))
          if (!record.trusted) return button
          // 对方把我设成了信任访客：这次申请直接带授权回来，标一下，免得以为码被跳过了。
          return h(React.Fragment, { key: 'action' },
            h('span', { className: 'ct-tag', 'data-tone': 'green', title: t('request.trusted') }, t('approvals.trust.free')),
            button,
          )
        }
        if (record.state === 'pending') {
          return h('button', {
            className: 'ct-btn',
            disabled: Boolean(busy),
            onClick: () => openFill({ nodeId, nodeName: item.nodeName || item.update?.nodeName || '', name: item.name, title: item.title, version, applyId: record.applyId }),
          }, t('action.fillcode'))
        }
        return h('button', {
          className: 'ct-btn',
          disabled: Boolean(busy),
          onClick: () => doApply(nodeId, item.name, version),
        }, record.state === 'rejected' || record.state === 'expired' ? t('action.reapply') : t('action.apply'))
      }

      // 安装目录被改过：一行说清改了多少、举一两个例子；重装会覆盖，所以要在面板上看得见。
      const editLine = (item) => {
        const edit = item.localEdit || {}
        const counts = edit.counts || { added: 0, removed: 0, modified: 0 }
        const sample = [...(edit.added || []), ...(edit.modified || [])].slice(0, 2)
        const base = t('edit.detail', { added: counts.added, removed: counts.removed, modified: counts.modified })
        return sample.length ? `${base}${t('edit.sample', { path: sample.join(' / ') })}` : base
      }
      const publisherName = (item) => item.publisher || item.installedFrom?.nodeName || ''
      const authorName = (item) => item.publisherAuthor || item.author || ''

      const renderInstalledItem = (item) => {
        const actions = []
        if (item.update?.available) {
          actions.push(requestButton(
            { ...item, __kind: 'update', __update: true, __direct: Boolean(item.update?.private), nodeName: item.update.nodeName },
            item.update.nodeId,
            item.update.version,
            item.updateRequest,
          ))
        }
        if (item.origin === 'own') {
          actions.push(h('button', {
            className: 'ct-btn',
            key: 'pub',
            disabled: Boolean(busy),
            // 取消发布是破坏性的（清空快照），跟「我发布的」列走同一个确认。
            onClick: () => (item.published ? setConfirm({ kind: 'unpublish', item }) : openPublish(item)),
          }, item.published ? t('action.unpublish') : t('action.publish')))
        }
        if (!item.self) {
          actions.push(h('button', {
            className: 'ct-btn',
            key: 'toggle',
            disabled: Boolean(busy),
            onClick: () => setEnabled(item.name, !item.enabled),
            title: item.enabled ? t('action.disable.hint') : t('action.enable.hint'),
          }, item.enabled ? t('action.disable') : t('action.enable')))
        }
        if (!item.self && item.removable !== false && !item.readOnlyReason) {
          actions.push(h('button', {
            className: 'ct-btn',
            key: 'remove',
            'data-warn': '1',
            disabled: Boolean(busy),
            onClick: () => setConfirm({ kind: 'remove', item }),
          }, t('action.remove')))
        }
        return h('div', { className: 'ct-item', key: item.name, 'data-update': item.update?.available ? '1' : undefined },
          h('div', { className: 'ct-item-main' },
            h('div', { className: 'ct-item-name-row' },
              h('span', { className: 'ct-item-name' }, item.title || item.name),
              item.origin === 'own'
                ? h('span', { className: 'ct-tag', 'data-tone': item.published ? 'green' : '' }, item.published ? t('status.published') : t('status.unpublished'))
                : null,
              item.origin === 'dev'
                ? h('span', { className: 'ct-tag', 'data-tone': 'orange', title: t('dev.devtip') }, t('kind.dev'))
                : null,
              item.enabled === false ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('status.disabled')) : null,
              item.localEdit?.changed ? h('span', { className: 'ct-tag', 'data-tone': 'orange', title: t('status.localEdit.hint') }, t('status.localEdit')) : null,
            ),
            h('div', { className: 'ct-item-meta' },
              h('span', null, `${item.name}@${item.version}`),
              // 来源只认两件事：安装记录（从哪个节点装的）与发布目录（本机源码），不看谁写了个名字。
              item.origin === 'plugintools'
                ? h('span', {
                    className: 'ct-tag',
                    'data-tone': 'blue',
                    title: item.installedFrom?.at ? `${t('installed.at')} ${fmtAgo(item.installedFrom.at)}（${fmtTime(item.installedFrom.at)}）` : '',
                  }, `${t('from')} ${publisherName(item)}`)
                : item.origin === 'own'
                  ? h('span', { className: 'ct-tag' }, t('source.local'))
                  : h('span', { className: 'ct-tag' }, t('group.other')),
              // 作者只认包自己的声明；装来的用发布者登记的作者。本机设置里的署名不参与显示。
              authorName(item)
                ? h('span', {
                    className: 'ct-tag',
                    title: item.authorFrom === 'publisher' ? t('author.hint.publisher') : t('author.hint.package'),
                  }, `${t('author')} ${authorName(item)}`)
                : h('span', { className: 'ct-tag', 'data-tone': 'orange', title: t('author.hint.none') }, t('author.none')),
              item.origin === 'plugintools' && item.installedFrom?.adopted
                ? h('span', { className: 'ct-tag', title: t('status.local.hint') }, t('status.local'))
                : null,
              item.origin === 'other' && item.localSource
                ? h('span', { className: 'ct-tag', title: t('status.notOwn.hint', { dirs: (overview?.publishRoots || []).join('、') || '~' }) }, t('status.notOwn'))
                : null,
              item.update?.available ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, `v${item.update.version}`) : null,
            ),
            h('div', { className: 'ct-item-entries' }, entryTags(item)),
            item.transfer ? h('div', { className: 'ct-item-progress' }, t('transfer.progress', { done: item.transfer.done, total: item.transfer.total })) : null,
            item.localEdit?.changed ? h('div', { className: 'ct-item-edit' }, editLine(item)) : null,
            item.summary ? h('div', { className: 'ct-item-desc' }, item.summary) : null,
          ),
          h('div', { className: 'ct-item-actions' }, actions),
        )
      }

      const renderPublishedItem = (item) => {
        const actions = []
        actions.push(h('button', {
          className: 'ct-btn',
          'data-primary': item.drift?.drifted ? '1' : undefined,
          key: 'republish',
          disabled: Boolean(busy),
          title: t('publish.title'),
          onClick: () => openPublish(item),
        }, t('action.republish')))
        actions.push(h('button', { className: 'ct-btn', 'data-warn': '1', key: 'unpublish', disabled: Boolean(busy), onClick: () => setConfirm({ kind: 'unpublish', item }) }, t('action.unpublish')))
        const installs = Array.isArray(item.installs) ? item.installs : []
        const recipients = Array.isArray(item.recipients) ? item.recipients : []
        const privateRelease = item.visibility === 'private'
        const expanded = openInstalls === item.name
        const recipientNames = recipients.map((guest) => guest.name)
        return h('div', { className: 'ct-item', key: item.name },
          h('div', { className: 'ct-item-main' },
            h('div', { className: 'ct-item-name-row' },
              h('span', { className: 'ct-item-name' }, item.title || item.name),
              h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('status.published')),
              h('span', { className: 'ct-tag', 'data-tone': privateRelease ? 'orange' : 'blue' }, privateRelease ? t('pub.tag.private') : t('pub.tag.public')),
              item.drift?.drifted ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('status.drift')) : null,
            ),
            h('div', { className: 'ct-item-meta' },
              h('span', null, `${item.name}@${item.version}`),
              item.author
                ? h('span', { title: item.authorFrom === 'config' ? t('author.hint.none') : '' }, `${t('author')} ${item.author}`)
                : null,
              h('span', null, t('files', { n: item.files })),
              h('span', null, fmtBytes(item.totalBytes)),
              item.at ? h('span', { title: fmtTime(item.at) }, `${t('published.at')} ${fmtAgo(item.at)}`) : null,
              h('button', {
                className: 'ct-link',
                title: t('pub.installs.hint'),
                onClick: () => setOpenInstalls(expanded ? '' : item.name),
              }, t('pub.installs', { n: installs.length })),
            ),
            h('div', { className: 'ct-item-entries' }, entryTags(item)),
            privateRelease
              ? h('div', { className: 'ct-item-meta' },
                  h('span', null, t('pub.recipients', { n: recipients.length })),
                  recipientNames.length
                    ? h('span', { title: recipients.map((guest) => `${guest.name}（${guest.nodeId}）`).join('\n') },
                        `${recipientNames.slice(0, 4).join('、')}${recipientNames.length > 4 ? '…' : ''}`)
                    : null,
                )
              : null,
            expanded
              ? h('div', { className: 'ct-installs' },
                  installs.length === 0
                    ? h('div', { className: 'ct-item-meta' }, t('pub.installs.none'))
                    : installs.map((installed) => h('div', { className: 'ct-install-row', key: installed.nodeId },
                        h('span', { className: 'ct-dot', 'data-on': installed.online ? '1' : '0', title: installed.online ? t('pub.install.online') : t('pub.install.offline') }),
                        h('span', { className: 'ct-install-name', title: `${installed.nodeName}（${installed.nodeId}）` }, installed.nodeName),
                        h('span', { className: 'ct-install-ver' }, `v${installed.version || '?'}`),
                        installed.behind ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('pub.install.behind')) : null,
                        h('span', { className: 'ct-install-at', title: fmtTime(installed.at) }, fmtAgo(installed.at)),
                      )),
                )
              : null,
            item.summary ? h('div', { className: 'ct-item-desc' }, item.summary) : null,
          ),
          h('div', { className: 'ct-item-actions' }, actions),
        )
      }

      const renderAvailableItem = (item) => h('div', { className: 'ct-item', key: item.name },
        h('div', { className: 'ct-item-main' },
          h('div', { className: 'ct-item-name-row' },
            h('span', { className: 'ct-item-name' }, item.title || item.name),
            h('span', { className: 'ct-tag', 'data-tone': 'blue' }, `${t('by')} ${item.nodeName}`),
            item.private ? h('span', { className: 'ct-tag', 'data-tone': 'orange', title: t('publish.private.hint') }, t('available.private')) : null,
          ),
          h('div', { className: 'ct-item-meta' },
            h('span', null, `${item.name}@${item.version}`),
            h('span', { className: 'ct-tag', 'data-tone': 'blue' }, `${t('author')} ${item.author || t('unknown')}`),
            h('span', null, t('files', { n: item.files })),
            h('span', null, fmtBytes(item.totalBytes)),
            Array.isArray(item.rows) && item.rows.length ? h('span', null, t('rows', { n: item.rows.length })) : null,
          ),
          h('div', { className: 'ct-item-entries' }, entryTags(item)),
          item.transfer ? h('div', { className: 'ct-item-progress' }, t('transfer.progress', { done: item.transfer.done, total: item.transfer.total })) : null,
          item.summary ? h('div', { className: 'ct-item-desc' }, item.summary) : null,
        ),
        h('div', { className: 'ct-item-actions' },
          requestButton({ ...item, __kind: 'install', __direct: Boolean(item.private) }, item.nodeId, item.version, item.request),
        ),
      )

      const renderDevItem = (item) => {
        const actions = []
        // 首选：装进研发实例（独立 profile，正式版不碰）；其次才是装进本机看效果。
        if (!item.inInstance) {
          actions.push(h('button', {
            className: 'ct-btn',
            'data-primary': '1',
            key: 'instInstall',
            disabled: Boolean(busy) || !item.bundle,
            title: !item.bundle ? t('dev.noPatch') : t('dev.inst.hint'),
            onClick: () => instAction('install', item.name),
          }, t('dev.inst.install')))
        }
        if (!item.running) {
          actions.push(h('button', {
            className: 'ct-btn',
            key: 'install',
            disabled: Boolean(busy) || !item.bundle,
            title: !item.bundle ? t('dev.noPatch') : t('dev.install.warn'),
            onClick: () => setConfirm({ kind: 'devInstall', item }),
          }, t('dev.install')))
        }
        actions.push(h('button', { className: 'ct-btn', key: 'open', disabled: Boolean(busy), onClick: () => devOpen(item.name) }, t('dev.open')))
        if (item.inInstance) {
          actions.push(h('button', { className: 'ct-btn', 'data-warn': '1', key: 'instRemove', disabled: Boolean(busy), onClick: () => instAction('remove', item.name) }, t('dev.inst.remove')))
        }
        if (item.experiment.published) {
          actions.push(h('button', { className: 'ct-btn', key: 'republish', disabled: Boolean(busy), onClick: () => openExpPublish(item) }, t('dev.republish')))
          actions.push(h('button', { className: 'ct-btn', 'data-warn': '1', key: 'unpublish', disabled: Boolean(busy), onClick: () => setConfirm({ kind: 'expUnpublish', item }) }, t('dev.unpublish')))
        } else {
          actions.push(h('button', { className: 'ct-btn', key: 'publish', disabled: Boolean(busy) || !item.bundle, onClick: () => openExpPublish(item) }, t('dev.publish')))
        }
        if (item.installed && !item.self) {
          actions.push(h('button', {
            className: 'ct-btn',
            'data-warn': '1',
            key: 'remove',
            disabled: Boolean(busy),
            onClick: () => setConfirm({ kind: 'remove', item: { ...item, origin: 'dev' } }),
          }, t('action.remove')))
        }
        if (item.experiment?.published && item.experiment.project?.owner === overview?.identity?.id) {
          actions.push(h('button', { className: 'ct-btn', key: 'stage', disabled: Boolean(busy), onClick: () => openStagePick({ ...item, baseName: item.name, nodeId: overview.identity.id, version: item.experiment.version, note: item.experiment.note }) }, t('dev.stage.pick')))
        }
        actions.push(h('button', { className: 'ct-btn', key: 'promote', disabled: Boolean(busy), onClick: () => openDevPromote(item) }, t('dev.promote')))
        return h('div', { className: 'ct-item', key: item.name },
          h('div', { className: 'ct-item-main' },
            h('div', { className: 'ct-item-name-row' },
              h('span', { className: 'ct-item-name' }, item.title || item.name),
              item.running
                ? h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('dev.running'))
                : h('span', { className: 'ct-tag' }, t('dev.notInstalled')),
              item.installed && !item.running ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, `${t('dev.takeover')} ${item.runningVersion || ''}`) : null,
              item.inInstance ? h('span', { className: 'ct-tag', 'data-tone': 'blue' }, t('dev.inst.installed')) : null,
              !item.bundle ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('dev.noPatch')) : null,
              item.experiment.published
                ? h('span', { className: 'ct-tag', 'data-tone': 'blue', title: t('dev.exp.tip') }, `${t('kind.dev')} v${item.experiment.version}`)
                : null,
              item.experiment.published && (item.experiment.recipients || []).length
                ? h('span', { className: 'ct-tag', title: (item.experiment.recipients || []).join('\n') }, t('dev.shared', { n: (item.experiment.recipients || []).length }))
                : null,
              item.experiment.drift?.drifted ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('dev.drift')) : null,
              item.formalVersion && item.versionGap === 'behind'
                ? h('span', { className: 'ct-tag', 'data-tone': 'orange', title: t('dev.gap.warn') }, t('dev.gap.behind', { v: item.formalVersion }))
                : null,
              item.self ? h('span', { className: 'ct-tag', 'data-tone': 'orange', title: t('dev.self') }, 'self') : null,
            ),
            h('div', { className: 'ct-item-meta' },
              h('span', null, `${item.name}@${item.version}`),
              h('span', { title: item.dir }, String(item.dir || '').split(/[\\/]/).filter(Boolean).pop() || ''),
              item.experiment.at ? h('span', { title: fmtTime(item.experiment.at) }, `${t('published.at')} ${fmtAgo(item.experiment.at)}`) : null,
            ),
            h('div', { className: 'ct-item-entries' }, entryTags(item)),
            h('div', { className: 'ct-item-desc' }, item.summary || t('dev.devtip')),
          ),
          h('div', { className: 'ct-item-actions' }, actions),
        )
      }

      const renderTrialItem = (trial) => {
        const remote = trial.remote
        const actions = []
        if (trial.update && remote) {
          actions.push(requestButton({ ...remote, __kind: 'expInstall', nodeId: remote.nodeId, nodeName: remote.nodeName }, remote.nodeId, remote.version, remote.request))
        }
        // 对方的实验版要接着改：先把它变成我的研发源码，再点名发回去。
        actions.push(h('button', { className: 'ct-btn', key: 'fromTrial', disabled: Boolean(busy), onClick: () => devFromTrial(trial) }, t('dev.trial.copy')))
        if (trial.revertable) {
          actions.push(h('button', {
            className: 'ct-btn',
            key: 'revert',
            disabled: Boolean(busy),
            onClick: () => setConfirm({ kind: 'devRevert', item: trial }),
          }, t('dev.revert')))
        }
        if (!trial.self) {
          actions.push(h('button', { className: 'ct-btn', 'data-warn': '1', key: 'remove', disabled: Boolean(busy), onClick: () => setConfirm({ kind: 'remove', item: { ...trial, origin: 'plugintools' } }) }, t('action.remove')))
        }
        return h('div', { className: 'ct-item', key: `trial:${trial.name}` },
          h('div', { className: 'ct-item-main' },
            h('div', { className: 'ct-item-name-row' },
              h('span', { className: 'ct-item-name' }, trial.title || trial.name),
              h('span', { className: 'ct-tag', 'data-tone': 'blue' }, t('kind.dev')),
              trial.update ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, 'update') : null,
              trial.enabled === false ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('status.disabled')) : null,
            ),
            h('div', { className: 'ct-item-meta' },
              h('span', null, `${trial.name}@${trial.version}`),
              trial.publisher ? h('span', null, `${t('from')} ${trial.publisher}`) : null,
              trial.at ? h('span', { title: fmtTime(trial.at) }, fmtAgo(trial.at)) : null,
            ),
            h('div', { className: 'ct-item-desc' }, t('dev.trial.tip')),
          ),
          h('div', { className: 'ct-item-actions' }, actions),
        )
      }

      const renderRemoteExperiment = (item) => h('div', { className: 'ct-item', key: `exp:${item.name}:${item.nodeId}` },
        h('div', { className: 'ct-item-main' },
          h('div', { className: 'ct-item-name-row' },
            h('span', { className: 'ct-item-name' }, item.title || item.baseName || item.name),
            h('span', { className: 'ct-tag', 'data-tone': 'blue' }, `${t('by')} ${item.nodeName}`),
            h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('kind.dev')),
          ),
          h('div', { className: 'ct-item-meta' },
            h('span', null, `${item.baseName || item.name}@${item.version}`),
            h('span', null, t('files', { n: item.files })),
            h('span', null, fmtBytes(item.totalBytes)),
            item.at ? h('span', { title: fmtTime(item.at) }, `${t('published.at')} ${fmtAgo(item.at)}`) : null,
          ),
          h('div', { className: 'ct-item-entries' }, entryTags(item)),
          item.note ? h('div', { className: 'ct-item-desc' }, item.note) : h('div', { className: 'ct-item-desc' }, item.summary || t('dev.exp.tip')),
        ),
        h('div', { className: 'ct-item-actions' },
          h('button', { className: 'ct-btn', 'data-primary': '1', key: 'try', disabled: Boolean(busy), onClick: () => installUpdateInstance(item) }, t('dev.update.instance')),
          h('button', { className: 'ct-btn', key: 'source', disabled: Boolean(busy), onClick: () => devFromTrial(item) }, t('dev.trial.copy')),
          overview?.identity?.id && item.project?.owner === overview.identity.id
            ? h('button', { className: 'ct-btn', key: 'stage', disabled: Boolean(busy), onClick: () => openStagePick(item) }, t('dev.stage.pick'))
            : null,
        ),
      )

      /** 预装版一行：发起人能转正 / 撤下；成员自己决定装不装。 */
      const renderStageItem = (item) => {
        const actions = []
        if (item.mine) {
          actions.push(h('button', { className: 'ct-btn', 'data-primary': '1', key: 'release', disabled: Boolean(busy), onClick: () => openStageRelease(item) }, t('dev.stage.release')))
          actions.push(h('button', { className: 'ct-btn', 'data-warn': '1', key: 'remove', disabled: Boolean(busy), onClick: () => removeStagingItem(item) }, t('dev.stage.remove')))
        } else {
          if (item.installedKey) {
            actions.push(h('button', { className: 'ct-btn', key: 'revert', disabled: Boolean(busy), onClick: () => setConfirm({ kind: 'devRevert', item: { name: item.baseName || item.name, title: item.title, version: item.version, dir: '' } }) }, t('dev.revert')))
          }
          actions.push(requestButton({ ...item, __kind: 'expInstall', __channel: 'stage' }, item.nodeId, item.version, item.request))
        }
        return h('div', { className: 'ct-item', key: `stage:${item.name}:${item.nodeId}`, 'data-update': item.update ? '1' : undefined },
          h('div', { className: 'ct-item-main' },
            h('div', { className: 'ct-item-name-row' },
              h('span', { className: 'ct-item-name' }, item.title || item.baseName || item.name),
              h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('dev.stage.col')),
              item.installedKey ? h('span', { className: 'ct-tag', 'data-tone': 'blue' }, t('dev.stage.installed')) : null,
            ),
            h('div', { className: 'ct-item-meta' },
              h('span', null, `${item.baseName || item.name}@${item.version}`),
              item.source?.author ? h('span', null, t('dev.stage.source', { name: item.source.author })) : null,
              h('span', null, t('dev.stage.by', { name: item.by || item.nodeName })),
            ),
            item.note ? h('div', { className: 'ct-item-desc' }, item.note) : null,
          ),
          h('div', { className: 'ct-item-actions' }, actions),
        )
      }

      /** 研发实例条：独立的 DSH profile，研发版装那边；运行中给地址与关闭。 */
      const devInstanceBar = () => {
        const inst = overview?.dev?.instance
        if (!inst) return null
        const running = Boolean(inst.running)
        return h('div', { className: 'ct-inst' },
          h('span', { className: 'ct-inst-name' }, t('dev.inst.title')),
          h('span', { className: 'ct-tag', 'data-tone': running ? 'green' : inst.ready ? 'blue' : '' },
            running ? t('dev.inst.running') : inst.ready ? t('dev.inst.ready') : t('dev.inst.notReady')),
          h('span', { className: 'ct-inst-profile', title: inst.dir }, inst.profile),
          running && inst.url
            ? h('a', { className: 'ct-inst-url', href: inst.url, target: '_blank', rel: 'noreferrer', title: inst.url }, inst.url.replace(/\?token=.*/, '?token=…'))
            : null,
          h('span', { className: 'ct-top-spacer' }),
          running && inst.url ? h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => copyPath(inst.url) }, t('dev.inst.copy')) : null,
          !inst.ready
            ? h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: () => instAction('prepare') }, t('dev.inst.prepare'))
            : h('button', { className: 'ct-btn', ...(running ? {} : { 'data-primary': '1' }), disabled: Boolean(busy), onClick: () => instAction('open') }, t('dev.inst.open')),
          running ? h('button', { className: 'ct-btn', 'data-warn': '1', disabled: Boolean(busy), onClick: () => instAction('close') }, t('dev.inst.close')) : null,
          h('span', { className: 'ct-inst-hint' }, inst.error || t('dev.inst.hint')),
        )
      }

      /* ------------------------------ 研发：项目制页面 ------------------------------ */

      const devProjects = () => {
        const map = new Map()
        const add = (project, name, title) => {
          if (!project?.id || map.has(project.id)) return
          map.set(project.id, { ...project, name: name || '', title: project.title || title || name || '' })
        }
        for (const item of overview?.dev?.items || []) add(item.experiment?.project, item.name, item.title)
        for (const entry of overview?.dev?.experiments || []) add(entry.project, entry.baseName, entry.title)
        for (const entry of overview?.dev?.staging || []) add(entry.project, entry.baseName, entry.title)
        return [...map.values()].map((project) => {
          const owned = project.owner === overview?.identity?.id
          const updates = [
            ...(overview?.dev?.items || [])
              .filter((item) => item.experiment?.project?.id === project.id)
              .map((item) => ({ ...item, __mine: true, __version: item.experiment?.version || item.version, __note: item.experiment?.note || '', __at: item.experiment?.at || '', __by: overview?.identity?.name || '' })),
            ...(overview?.dev?.experiments || [])
              .filter((entry) => entry.project?.id === project.id)
              .map((entry) => ({ ...entry, __mine: false })),
          ].sort((a, b) => String(b.__at || b.at || '').localeCompare(String(a.__at || a.at || '')))
          const staging = (overview?.dev?.staging || []).filter((entry) => entry.project?.id === project.id)
          const formal = (overview?.published || []).find((entry) => entry.name === project.name && !entry.channel && entry.kind === 'plugin')
          // 这个项目的源码在本机研发目录里的那一份：界面用它比「落后 / 超前正式版」。
          const source = (overview?.dev?.items || []).find((item) => item.name === project.name) || null
          return { ...project, owned, updates, staging, formal, source, behind: source?.versionGap === 'behind' }
        })
      }

      const nodeLabel = (id, fallback) => {
        const candidate = (overview?.dev?.candidates || []).find((node) => node.id === id)
        return candidate?.friendName || candidate?.name || fallback || `YX…${String(id || '').slice(-4)}`
      }

      const stageBadge = (project) => {
        if (project.staging.length) return h('span', { className: 'ct-tag', 'data-tone': 'blue' }, t('dev.stage.col'))
        if (project.formal) return h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('dev.proj.released'))
        return h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('dev.proj.dev'))
      }

      /** 未入项目的研发源码：发起一个新项目。 */
      const unprojected = () => (overview?.dev?.items || []).filter((item) => !item.experiment?.project)

      const devProjectList = () => {
        const projects = devProjects()
        const loose = unprojected()
        return h('div', { className: 'ct-devpage' },
          h('div', { className: 'ct-devpage-head' },
            h('span', { className: 'ct-devpage-title' }, t('dev.proj.list')),
            h('span', { className: 'ct-badge' }, String(projects.length)),
            h('span', { className: 'ct-top-spacer' }),
            h('span', { className: 'ct-inst-hint' }, t('dev.proj.hint')),
          ),
          projects.length === 0 && loose.length === 0
            ? h('div', { className: 'ct-empty' },
                h('div', { className: 'ct-empty-title' }, t('dev.proj.empty')),
                h('div', null, t('dev.proj.empty.hint')))
            : h('div', { className: 'ct-projlist' },
                projects.map((project) => h('div', { className: 'ct-projcard', key: project.id, onClick: () => setDevProject(project.id) },
                  h('div', { className: 'ct-projcard-top' },
                    h('span', { className: 'ct-projcard-title' }, project.title || project.name),
                    stageBadge(project),
                    project.behind
                      ? h('span', { className: 'ct-tag', 'data-tone': 'orange', title: t('dev.gap.warn') }, t('dev.gap.behind', { v: project.source?.formalVersion || '' }))
                      : null,
                  ),
                  h('div', { className: 'ct-projcard-meta' },
                    h('span', null, `${project.name}`),
                    h('span', null, project.owned ? t('dev.proj.owner') : t('dev.proj.participate')),
                    h('span', null, `${project.members.length + 1} 人`),
                  ),
                  h('div', { className: 'ct-projcard-last' },
                    project.updates[0]
                      ? `${t('dev.proj.last')} ${fmtAgo(project.updates[0].__at || project.updates[0].at)} · ${project.updates[0].__by || project.updates[0].nodeName || ''}`
                      : t('dev.proj.noUpdate')),
                )),
                loose.length
                  ? h('div', { className: 'ct-projlist-sec' }, t('dev.proj.notIn'))
                  : null,
                loose.map((item) => h('div', { className: 'ct-projcard', key: `loose:${item.name}` },
                  h('div', { className: 'ct-projcard-top' },
                    h('span', { className: 'ct-projcard-title' }, item.title || item.name),
                    h('span', { className: 'ct-tag' }, t('dev.proj.dev')),
                  ),
                  h('div', { className: 'ct-projcard-meta' }, h('span', null, `${item.name}@${item.version}`), h('span', null, t('dev.proj.looseHint'))),
                  h('div', { className: 'ct-projcard-actions' },
                    h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: () => openExpPublish(item) }, t('dev.proj.start')),
                    h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => instAction('install', item.name) }, t('dev.inst.install')),
                  ),
                )),
              ),
        )
      }

      const updateRow = (update, project) => {
        const version = update.__mine ? update.__version : update.version
        const note = update.__mine ? update.__note : update.note
        const at = update.__mine ? update.__at : update.at
        const by = update.__mine ? (overview?.identity?.name || '') : (update.nodeName || nodeLabel(update.nodeId, ''))
        const actions = []
        if (update.__mine) {
          actions.push(h('button', { className: 'ct-btn', 'data-primary': '1', key: 'publish', disabled: Boolean(busy), onClick: () => openExpPublish(update) }, t('dev.update.publish')))
          if (!update.running) {
            actions.push(h('button', { className: 'ct-btn', key: 'instance', disabled: Boolean(busy) || !update.bundle, onClick: () => instAction('install', update.name) }, t('dev.inst.install')))
          }
          actions.push(h('button', { className: 'ct-btn', key: 'open', disabled: Boolean(busy), onClick: () => devOpen(update.name) }, t('dev.open')))
          if (project.owned && update.experiment?.published) {
            actions.push(h('button', { className: 'ct-btn', key: 'stage', disabled: Boolean(busy), onClick: () => openStagePick({ ...update, baseName: update.name, nodeId: overview.identity.id, version: update.__version, note: update.__note }) }, t('dev.stage.pick')))
          }
        } else {
          actions.push(h('button', { className: 'ct-btn', 'data-primary': '1', key: 'try', disabled: Boolean(busy), onClick: () => installUpdateInstance(update) }, t('dev.update.instance')))
          actions.push(h('button', { className: 'ct-btn', key: 'source', disabled: Boolean(busy), onClick: () => devFromTrial(update) }, t('dev.trial.copy')))
          if (project.owned) {
            actions.push(h('button', { className: 'ct-btn', key: 'stage', disabled: Boolean(busy), onClick: () => openStagePick(update) }, t('dev.stage.pick')))
          }
        }
        return h('div', { className: 'ct-update', key: `${update.__mine ? 'mine' : 'peer'}:${update.name}:${version}` },
          h('div', { className: 'ct-update-main' },
            h('div', { className: 'ct-update-head' },
              h('span', { className: 'ct-update-by' }, by),
              h('span', { className: 'ct-update-ver' }, `${version || ''}`),
              h('span', { className: 'ct-update-at' }, at ? fmtAgo(at) : ''),
            ),
            h('div', { className: 'ct-update-note' }, note || t('dev.update.noNote')),
          ),
          h('div', { className: 'ct-update-actions' }, actions),
        )
      }

      const devProjectDetail = (project) => {
        const mySource = (overview?.dev?.items || []).find((item) => item.name === project.name)
        const staging = project.staging
        const trials = (overview?.dev?.trials || []).filter((trial) => trial.name === project.name)
        return h('div', { className: 'ct-devpage' },
          h('div', { className: 'ct-devpage-head' },
            h('button', { className: 'ct-btn', onClick: () => setDevProject(null) }, '←'),
            h('span', { className: 'ct-devpage-title' }, project.title || project.name),
            stageBadge(project),
            h('span', { className: 'ct-inst-hint' }, project.name),
            project.source?.formalVersion
              ? h('span', { className: 'ct-tag', 'data-tone': project.behind ? 'orange' : '', title: project.behind ? t('dev.gap.warn') : '' }, t('dev.gap.detail', { dev: project.source.version, formal: project.source.formalVersion }))
              : null,
            h('span', { className: 'ct-top-spacer' }),
            mySource
              ? h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: () => openExpPublish(mySource) }, t('dev.update.publish'))
              : null,
          ),
          h('div', { className: 'ct-pipe' },
            h('div', { className: 'ct-pipe-step', 'data-on': '1' }, t('dev.proj.dev')),
            h('div', { className: 'ct-pipe-step', 'data-on': staging.length ? '1' : '0' }, t('dev.stage.col')),
            h('div', { className: 'ct-pipe-step', 'data-on': project.formal ? '1' : '0' }, t('dev.proj.released')),
          ),
          h('div', { className: 'ct-devsec' },
            h('div', { className: 'ct-devsec-head' },
              h('span', { className: 'ct-devsec-title' }, t('dev.proj.updates')),
              h('span', { className: 'ct-badge' }, String(project.updates.length)),
            ),
            project.updates.length
              ? project.updates.map((update) => updateRow(update, project))
              : h('div', { className: 'ct-empty' }, t('dev.proj.noUpdate')),
          ),
          h('div', { className: 'ct-devsec' },
            h('div', { className: 'ct-devsec-head' },
              h('span', { className: 'ct-devsec-title' }, t('dev.stage.col')),
              h('span', { className: 'ct-badge' }, String(staging.length)),
            ),
            staging.length
              ? staging.map((item) => renderStageItem(item))
              : h('div', { className: 'ct-empty' }, t('dev.stage.empty')),
          ),
          trials.length
            ? h('div', { className: 'ct-devsec' },
                h('div', { className: 'ct-devsec-head' }, h('span', { className: 'ct-devsec-title' }, t('dev.trial.group'))),
                trials.map((trial) => renderTrialItem(trial)),
              )
            : null,
          h('div', { className: 'ct-devsec' },
            h('div', { className: 'ct-devsec-head' },
              h('span', { className: 'ct-devsec-title' }, t('dev.proj.members')),
              h('span', { className: 'ct-badge' }, String(project.members.length + 1)),
            ),
            h('div', { className: 'ct-members' },
              h('span', { className: 'ct-chip', 'data-owner': '1', title: project.owner }, nodeLabel(project.owner, project.ownerName)),
              project.members.map((id) => h('span', { className: 'ct-chip', key: id, title: id }, nodeLabel(id))),
            ),
            h('div', { className: 'ct-inst-hint' }, project.owned ? t('dev.proj.inviteHint') : t('dev.proj.joinHint')),
          ),
        )
      }

      const devPage = () => {
        const projects = devProjects()
        if (!devProject) return devProjectList()
        const project = projects.find((entry) => entry.id === devProject)
        return project ? devProjectDetail(project) : devProjectList()
      }

      const devView = () => {
        const dev = overview?.dev || {}
        const items = dev.items || []
        const trials = dev.trials || []
        const experiments = dev.experiments || []
        const roots = dev.roots || []
        const mine = h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title', title: roots.join('\n') }, t('dev.mine')),
            h('span', { className: 'ct-badge' }, String(items.length)),
          ),
          h('div', { className: 'ct-col-body' },
            h('div', { className: 'ct-item-desc', style: { padding: '0 2px 4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, title: roots.join('\n') }, `${t('dev.roots')}：${(roots[0] || '').replace(/^\/Users\/[^/]+/, '~')}${roots.length > 1 ? ` +${roots.length - 1}` : ''}`),
            h('button', { className: 'ct-btn', style: { margin: '0 2px 6px' }, disabled: Boolean(busy), onClick: () => setDevCopy(true) }, t('dev.copy.open')),
            items.length === 0
              ? h('div', { className: 'ct-empty' },
                  h('div', { className: 'ct-empty-title' }, t('dev.empty')),
                  h('div', null, t('dev.empty.hint', { dir: (roots[0] || '').replace(/^\/(?:home|Users)\/[^/]+/, '~') || '~/.dsh/plugin-tools/dev-plugins' })),
                )
              : items.map(renderDevItem),
          ),
        )
        const staging = dev.staging || []
        const trial = h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title', title: t('dev.stage.pick.hint') }, t('dev.stage.col')),
            h('span', { className: 'ct-badge' }, String(staging.length + trials.length)),
          ),
          h('div', { className: 'ct-col-body' },
            staging.length === 0 ? h('div', { className: 'ct-empty' }, t('dev.stage.empty')) : staging.map(renderStageItem),
            trials.length
              ? h('div', { className: 'ct-group-title', style: { marginTop: '4px' } }, t('dev.trial.group'))
              : null,
            trials.map(renderTrialItem),
          ),
        )
        const remote = h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title', title: t('dev.exp.tip') }, t('dev.remote')),
            h('span', { className: 'ct-badge' }, String(experiments.length)),
          ),
          h('div', { className: 'ct-col-body' },
            experiments.length === 0
              ? h('div', { className: 'ct-empty' }, t('dev.remote.empty'))
              : experiments.map(renderRemoteExperiment),
          ),
        )
        return h('div', { className: 'ct-cols' }, mine, trial, remote)
      }

      const colInstalled = () => {
        const installed = overview?.installed || []
        const updateCount = installed.filter((item) => item.update?.available).length
        const query = filter.trim().toLowerCase()
        const matches = (item) => {
          if (updateOnly && !item.update?.available) return false
          if (!query) return true
          return [item.name, item.title, item.summary, item.author, item.publisher]
            .some((value) => String(value || '').toLowerCase().includes(query))
        }
        // 有更新的排最前，其余按标题排：可更新是这里唯一「需要你动手」的信号。
        const byNeed = (a, b) => (Number(Boolean(b.update?.available)) - Number(Boolean(a.update?.available)))
          || String(a.title || a.name).localeCompare(String(b.title || b.name), 'zh-Hans-CN')
        const visible = installed.filter(matches).sort(byNeed)
        const local = visible.filter((item) => item.origin === 'own' || item.origin === 'dev')
        const cloud = visible.filter((item) => item.origin === 'plugintools')
        const other = visible.filter((item) => item.origin === 'other')
        const filtered = Boolean(query) || updateOnly
        return h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title' }, t('col.installed')),
            h('span', { className: 'ct-badge' }, filtered ? `${visible.length}/${installed.length}` : String(installed.length)),
          ),
          h('div', { className: 'ct-filter' },
            h('input', {
              className: 'ct-input',
              placeholder: t('filter.placeholder'),
              value: filter,
              onChange: (event) => setFilter(event.target.value),
            }),
            updateCount
              ? h('button', {
                  className: 'ct-btn',
                  'data-primary': updateOnly ? '1' : '0',
                  onClick: () => setUpdateOnly((value) => !value),
                }, `${t('filter.updates')} ${updateCount}`)
              : null,
          ),
          h('div', { className: 'ct-col-body' },
            h('div', { className: 'ct-group-title', title: t('group.local.hint') }, t('group.local')),
            local.length === 0 ? h('div', { className: 'ct-empty' }, filtered ? t('empty.filtered') : t('empty.local')) : local.map(renderInstalledItem),
            h('div', { className: 'ct-group-title', title: t('group.cloud.hint'), style: { marginTop: '4px' } }, t('group.cloud')),
            cloud.length === 0 ? h('div', { className: 'ct-empty' }, filtered ? t('empty.filtered') : t('empty.cloud')) : cloud.map(renderInstalledItem),
            h('div', { className: 'ct-group-title', title: t('group.other.hint'), style: { marginTop: '4px' } }, t('group.other')),
            other.length === 0 ? h('div', { className: 'ct-empty' }, filtered ? t('empty.filtered') : t('empty.other')) : other.map(renderInstalledItem),
          ),
        )
      }

      const colPublished = () => {
        const published = overview?.published || []
        return h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title', title: t('col.published.rule', { dirs: (overview?.publishRoots || []).join('、') || '~' }) }, t('col.published')),
            h('span', { className: 'ct-badge' }, String(published.length)),
          ),
          h('div', { className: 'ct-col-body' },
            published.length === 0
              ? h('div', { className: 'ct-empty' },
                  h('div', { className: 'ct-empty-title' }, overview?.neverPublished ? t('empty.published.never') : t('empty.published')),
                  h('div', null, overview?.neverPublished
                    ? t('empty.published.hint', { dirs: (overview?.publishRoots || []).join('、') || '~' })
                    : (isZh() ? '在左列点「发布至鲸工」，同网段的人就能看到。' : 'Use Publish in the left column to share a plugin.')),
                )
              : published.map(renderPublishedItem),
          ),
        )
      }

      const colAvailable = () => {
        const available = overview?.availablePlugins || []
        const nodes = (overview?.nodes || []).filter((node) => node.online)
        return h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title' }, t('col.available')),
            h('span', { className: 'ct-badge' }, String(available.length)),
          ),
          h('div', { className: 'ct-col-body' },
            available.length === 0
              ? h('div', { className: 'ct-empty' },
                  h('div', { className: 'ct-empty-title' }, t('empty.available')),
                  h('div', null, nodes.length ? t('empty.available.hint') : t('empty.available.nodes')),
                )
              : available.map(renderAvailableItem),
          ),
        )
      }

      const approvalRequestRow = (item, trusted) => {
        const terminal = item.state === 'rejected' || item.state === 'authorized'
        return h('div', { className: 'ct-req', key: item.applyId },
          h('div', { className: 'ct-req-main' },
            h('div', { className: 'ct-req-title' }, `${item.title || item.name}@${item.version}`),
            h('div', { className: 'ct-req-meta' },
              h('span', { className: 'ct-tag', 'data-tone': item.channel === 'dev' ? 'orange' : item.kind === 'skill' ? 'blue' : '' }, t(`kind.${item.channel === 'dev' ? 'dev' : item.kind === 'skill' ? 'skill' : 'plugin'}`)),
              h('span', { className: 'ct-tag', 'data-tone': item.state === 'authorized' ? 'green' : item.state === 'rejected' ? '' : 'orange' }, t(`status.${item.state}`)),
              h('span', null, fmtTime(item.at)),
              item.trusted ? h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('approvals.trust.free')) : null,
              item.lastRedeem
                ? h('span', null, `${t('redeem.last')} ${fmtTime(item.lastRedeem.at)} · ${t(`redeem.${item.lastRedeem.result}`)}`)
                : null,
            ),
            item.lastDownload
              ? h('div', { className: 'ct-req-meta ct-download-fail' },
                  `${t('download.last')} ${fmtTime(item.lastDownload.at)} · ${t('download.failed')} · ${item.lastDownload.file || t('download.manifest')}${item.lastDownload.status ? `（${item.lastDownload.status}）` : ''}${item.lastDownload.message ? ` · ${item.lastDownload.message}` : ''}`,
                )
              : null,
            item.state === 'coded'
              ? h('div', { className: 'ct-code-block' },
                  h('span', { className: 'ct-code-big' }, item.code),
                  h('button', { className: 'ct-btn', onClick: () => copyCode(item.code) }, t('code.copy')),
                  h('span', { className: 'ct-item-meta' }, `${t('code.expires')} ${fmtTime(item.codeExpiresAt)}`),
                )
              : null,
          ),
          h('div', { className: 'ct-req-actions' },
            trusted
              ? h('span', { className: 'ct-item-meta', title: t('approvals.trust.direction') }, t('approvals.trust.free'))
              : item.state === 'pending' || item.state === 'expired'
                ? h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: () => approve(item.applyId) }, t('action.zcode'))
                : item.state === 'coded'
                  ? h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => approve(item.applyId) }, t('action.recode'))
                  : null,
            trusted || terminal
              ? null
              : h('button', { className: 'ct-btn', 'data-warn': '1', disabled: Boolean(busy), onClick: () => reject(item.applyId) }, t('action.reject')),
          ),
        )
      }

      const approvalUserCard = (group) => {
        const trusted = Boolean(group.trusted)
        return h('div', { className: 'ct-user', key: group.key },
          h('div', { className: 'ct-user-head' },
            h('span', { className: 'ct-dot', 'data-on': group.online ? '1' : '0' }),
            h('span', { className: 'ct-user-name' }, group.nodeName),
            h('span', { className: 'ct-user-meta', title: group.nodeId, style: { fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace' } }, `YX…${String(group.nodeId || '').slice(-4)}`),
            trusted
              ? h('span', { className: 'ct-tag', 'data-tone': 'green', title: t('approvals.trust.direction') }, t('approvals.trust.tag'))
              : null,
            group.friendName
              ? h('span', { className: 'ct-tag', 'data-tone': 'blue' }, `${t('approvals.trust.friendTag')} ${group.friendName}`)
              : null,
            h('span', { className: 'ct-tag', 'data-tone': group.online ? 'green' : '' }, group.online ? t('approvals.online') : t('approvals.offline')),
            h('span', { className: 'ct-user-meta' }, group.pending ? t('approvals.pending', { n: group.pending }) : t('approvals.total', { n: group.items.length })),
            h('span', { className: 'ct-top-spacer' }),
            h('span', { className: 'ct-user-meta' }, t('approvals.lastAt', { time: fmtAgo(group.lastAt) })),
            trusted
              ? h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => setConfirm({ kind: 'untrust', item: { nodeId: group.nodeId, name: group.nodeName } }) }, t('approvals.trust.remove'))
              : h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => setConfirm({ kind: 'trust', item: { nodeId: group.nodeId, name: group.nodeName } }) }, t('approvals.trust.add')),
          ),
          h('div', { className: 'ct-user-body' }, group.items.map((item) => approvalRequestRow(item, trusted))),
        )
      }

      const trustGuestRow = (guest) => h('div', { className: 'ct-item', key: guest.nodeId },
        h('div', { className: 'ct-item-main' },
          h('div', { className: 'ct-item-name-row' },
            h('span', { className: 'ct-item-name' }, guest.name),
            h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('approvals.trust.tag')),
            guest.friendName
              ? h('span', { className: 'ct-tag', 'data-tone': 'blue' }, `${t('approvals.trust.friendTag')} ${guest.friendName}`)
              : null,
            h('span', { className: 'ct-tag' }, t(`approvals.trust.source.${guest.source}`)),
            h('span', { className: 'ct-tag', 'data-tone': guest.online ? 'green' : '' }, guest.online ? t('approvals.online') : t('approvals.offline')),
          ),
          h('div', { className: 'ct-item-meta' },
            h('span', null, `${t('approvals.trust.node')} ${guest.nodeId}`),
            h('span', null, guest.lastUsedAt ? t('approvals.trust.lastUsed', { time: fmtAgo(guest.lastUsedAt) }) : t('approvals.trust.never')),
            h('span', null, t('approvals.trust.addedAt', { time: fmtAgo(guest.addedAt) })),
          ),
        ),
        h('div', { className: 'ct-item-actions' },
          h('button', { className: 'ct-btn', 'data-warn': '1', disabled: Boolean(busy), onClick: () => setConfirm({ kind: 'untrust', item: guest }) }, t('approvals.trust.remove')),
        ),
      )

      const trustFriendRow = (friend) => {
        const nodes = requests?.trust?.nodes || []
        const pick = bindPick[friend.friendId] || ''
        const picked = nodes.find((node) => node.id === pick) || null
        return h('div', { className: 'ct-item', key: friend.friendId },
          h('div', { className: 'ct-item-main' },
            h('div', { className: 'ct-item-name-row' },
              h('span', { className: 'ct-item-name' }, friend.name),
              h('span', { className: 'ct-tag', 'data-tone': 'blue' }, t('approvals.trust.friendTag')),
              friend.trusted
                ? h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('approvals.trust.bound'))
                : h('span', { className: 'ct-tag' }, friend.friendId),
            ),
            friend.trusted
              ? h('div', { className: 'ct-item-meta' },
                  h('span', { className: 'ct-tag', 'data-tone': friend.online ? 'green' : '' }, friend.online ? t('approvals.online') : t('approvals.offline')),
                  h('span', { title: friend.nodeId }, `${t('approvals.trust.node')} YX…${String(friend.nodeId || '').slice(-4)}`),
                )
              : null,
            friend.trusted || nodes.length === 0
              ? null
              : h('div', { className: 'ct-item-meta', style: { alignItems: 'center' } },
                  h('select', {
                    className: 'ct-input',
                    value: pick,
                    onChange: (event) => setBindPick((picks) => ({ ...picks, [friend.friendId]: event.target.value })),
                  },
                    h('option', { value: '' }, t('approvals.trust.friendPick')),
                    nodes.map((node) => h('option', { key: node.id, value: node.id },
                      `${node.name} · ${String(node.id || '').slice(-4)}${node.trusted ? ' ✓' : ''}${node.online ? '' : ` · ${t('approvals.offline')}`}${node.lastAt ? ` · ${t('approvals.trust.requested')}` : ''}`)),
                  ),
                ),
          ),
          h('div', { className: 'ct-item-actions' },
            friend.trusted
              ? h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => unbindFriend(friend) }, t('approvals.trust.unbind'))
              : nodes.length === 0
                ? null
                : h('button', {
                    className: 'ct-btn',
                    'data-primary': '1',
                    disabled: Boolean(busy) || !picked,
                    onClick: () => bindFriend(friend, picked),
                  }, t('approvals.trust.bind')),
          ),
        )
      }

      const trustView = () => {
        const trust = requests?.trust || {}
        const guests = trust.guests || []
        const friends = trust.friends || []
        return h('div', { className: 'ct-approvals-list' },
          h('div', { className: 'ct-group-title' }, t('approvals.trust.guestsTitle', { n: guests.length })),
          guests.length
            ? guests.map(trustGuestRow)
            : h('div', { className: 'ct-empty' },
                h('div', { className: 'ct-empty-title' }, t('approvals.trust.empty')),
                t('approvals.trust.empty.hint'),
              ),
          h('div', { className: 'ct-group-title', style: { marginTop: '4px' } }, t('approvals.trust.friendTag')),
          trust.available === false
            ? h('div', { className: 'ct-empty' }, t('approvals.trust.friendNone'))
            : friends.length
              ? h(React.Fragment, null,
                  h('div', { className: 'ct-empty', style: { paddingTop: 0 } }, (trust.nodes || []).length ? t('approvals.trust.friendHint') : t('approvals.trust.bindNone')),
                  friends.map(trustFriendRow),
                )
              : h('div', { className: 'ct-empty' }, t('approvals.trust.friendNone')),
          h('div', { className: 'ct-empty', style: { paddingTop: 0 } }, t('approvals.trust.direction')),
        )
      }

      const trustTab = () => h('div', { className: 'ct-approvals' },
        h('div', { className: 'ct-approvals-head' },
          h('div', null,
            h('div', { className: 'ct-approvals-title' }, t('approvals.trust.title')),
            h('div', { className: 'ct-approvals-sub' }, t('approvals.trust.sub')),
          ),
        ),
        requests == null
          ? h('div', { className: 'ct-approvals-list' }, h('div', { className: 'ct-empty' }, t('loading')))
          : trustView(),
      )

      const approvalsView = () => {
        const incoming = requests?.incoming || []
        const guests = requests?.trust?.guests || []
        const pendingCount = incoming.filter((item) => item.state === 'pending' || item.state === 'coded').length
        const visible = approvalFilter === 'all'
          ? incoming
          : incoming.filter((item) => item.state === 'pending' || item.state === 'coded')
        const groups = approvalGroups(visible, overview?.nodes || [], guests)
        const emptyTitle = approvalFilter === 'all' ? t('approvals.empty.all') : t('approvals.empty.pending')
        const emptyHint = approvalFilter === 'all' ? t('approvals.empty.all.hint') : t('approvals.empty.pending.hint')
        return h('div', { className: 'ct-approvals' },
          h('div', { className: 'ct-approvals-head' },
            h('div', null,
              h('div', { className: 'ct-approvals-title' }, t('approvals.title')),
              h('div', { className: 'ct-approvals-sub', title: t('approvals.code.hint') }, t('approvals.sub')),
            ),
            h('span', { className: 'ct-top-spacer' }),
            h('div', { className: 'ct-seg' },
              h('button', { className: 'ct-tab', 'data-on': approvalFilter === 'pending' ? '1' : '0', onClick: () => setApprovalFilter('pending') }, t('approvals.filter.pending', { n: pendingCount })),
              h('button', { className: 'ct-tab', 'data-on': approvalFilter === 'all' ? '1' : '0', onClick: () => setApprovalFilter('all') }, t('approvals.filter.all', { n: incoming.length })),
            ),
          ),
          requests == null
            ? h('div', { className: 'ct-approvals-list' }, h('div', { className: 'ct-empty' }, t('loading')))
            : groups.length === 0
              ? h('div', { className: 'ct-approvals-list' },
                  h('div', { className: 'ct-empty' },
                    h('div', { className: 'ct-empty-title' }, emptyTitle),
                    emptyHint,
                  ))
              : h('div', { className: 'ct-approvals-list' }, groups.map(approvalUserCard)),
        )
      }

      /** 复制路径：技能不自动安装，给人一个能直接粘进 Finder / 终端的落点。 */
      const copyPath = async (path) => {
        try {
          await navigator.clipboard.writeText(path)
          setNotice(t('skills.copied'))
        } catch {
          setNotice(path)
        }
      }

      /** 发布 / 重新发布技能：与插件同一套范围选择（公开 / 私有 + 名单）。 */
      const openSkillPublish = (skill) => {
        const existing = (overview?.skills?.published || []).find((entry) => entry.name === skill.name)
        setSkillPublish({
          skill,
          version: skill.publishedVersion || skill.version || '0.1.0',
          visibility: existing?.visibility === 'private' ? 'private' : 'public',
          recipients: (existing?.recipients || []).map((guest) => guest.nodeId),
          manual: '',
        })
      }

      const toggleSkillRecipient = (id) => setSkillPublish((state) => {
        if (!state) return state
        const has = state.recipients.includes(id)
        return { ...state, recipients: has ? state.recipients.filter((value) => value !== id) : [...state.recipients, id] }
      })

      const addSkillRecipient = () => {
        if (!skillPublish) return
        const id = String(skillPublish.manual || '').trim()
        if (!/^[A-Za-z0-9]{4,32}$/.test(id)) {
          setError(t('publish.manual.bad'))
          return
        }
        setSkillPublish({ ...skillPublish, manual: '', recipients: skillPublish.recipients.includes(id) ? skillPublish.recipients : [...skillPublish.recipients, id] })
        setError('')
      }

      const submitSkillPublish = async () => {
        if (!skillPublish) return
        if (skillPublish.visibility === 'private' && !skillPublish.recipients.length) {
          setError(t('publish.recipients.none'))
          return
        }
        setBusy('skill-publish')
        setError('')
        try {
          const result = await postJson('/plugintools/skill/publish', {
            name: skillPublish.skill.name,
            version: skillPublish.version,
            published: true,
            visibility: skillPublish.visibility,
            recipients: skillPublish.recipients,
          })
          setSkillPublish(null)
          setNotice(result?.message || t('skills.publish.done'))
          await load()
        } catch (caught) {
          setError(`${t('error')}：${caught?.message || caught}`)
        } finally {
          setBusy('')
        }
      }

      const unpublishSkill = (skill) => run(`skill-unpublish:${skill.name}`, () => postJson('/plugintools/skill/publish', {
        name: skill.name,
        published: false,
      }))

      const downloadSkill = (item, nodeId, version, applyId) => run(`skill-download:${item.name}`, () => postJson('/plugintools/skill/download', {
        nodeId,
        name: item.name,
        version,
        applyId,
      }))

      const skillRequestButton = (item, nodeId, version, requestState) => {
        const record = requestState || { state: 'none', applyId: '' }
        if (record.state === 'authorized') {
          const button = h('button', {
            className: 'ct-btn',
            'data-primary': '1',
            disabled: Boolean(busy),
            onClick: () => setConfirm({ kind: 'skillDownload', item: { ...item, nodeId }, applyId: record.applyId, version }),
          }, t('skills.download'))
          if (!record.trusted) return button
          return h(React.Fragment, { key: 'action' },
            h('span', { className: 'ct-tag', 'data-tone': 'green', title: t('request.trusted') }, t('approvals.trust.free')),
            button,
          )
        }
        if (record.state === 'pending') {
          return h('button', {
            className: 'ct-btn',
            disabled: Boolean(busy),
            onClick: () => openFill({ nodeId, nodeName: item.nodeName || '', name: item.name, title: item.title, version, applyId: record.applyId }),
          }, t('action.fillcode'))
        }
        return h('button', {
          className: 'ct-btn',
          disabled: Boolean(busy),
          onClick: () => doApply(nodeId, item.name, version),
        }, record.state === 'rejected' || record.state === 'expired' ? t('action.reapply') : t('action.apply'))
      }

      const skillMetaLine = (item) => h('div', { className: 'ct-item-meta' },
        h('span', null, `${t('skills.slug')} ${item.slug || item.name}`),
        h('span', null, `${t('version')} ${item.version || item.publishedVersion || t('skills.version.none')}`),
        h('span', null, t('files', { n: item.files })),
        h('span', null, fmtBytes(item.totalBytes)),
      )

      const renderSkillCandidate = (item) => {
        const published = Boolean(item.published)
        const actions = []
        if (!published) {
          actions.push(h('button', {
            className: 'ct-btn',
            'data-primary': '1',
            disabled: Boolean(busy) || item.slugConflict,
            onClick: () => openSkillPublish(item),
          }, t('skills.publish')))
        } else if (item.drift?.drifted) {
          actions.push(h('button', {
            className: 'ct-btn',
            'data-primary': '1',
            disabled: Boolean(busy),
            onClick: () => openSkillPublish(item),
          }, t('skills.republish')))
        }
        if (published) {
          actions.push(h('button', {
            className: 'ct-btn',
            'data-warn': '1',
            disabled: Boolean(busy),
            onClick: () => setConfirm({ kind: 'skillUnpublish', item }),
          }, t('skills.unpublish')))
        }
        return h('div', { className: 'ct-item', key: item.name },
          h('div', { className: 'ct-item-main' },
            h('div', { className: 'ct-item-name-row' },
              h('span', { className: 'ct-item-name' }, item.title),
              h('span', { className: 'ct-tag', 'data-tone': published ? 'green' : '' }, published ? t('status.published') : t('status.unpublished')),
              item.slugConflict ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('skills.slugConflict')) : null,
              item.drift?.drifted ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('skills.drift')) : null,
            ),
            skillMetaLine(item),
            item.summary ? h('div', { className: 'ct-item-desc' }, item.summary) : null,
          ),
          h('div', { className: 'ct-item-actions' }, actions),
        )
      }

      const renderPublishedSkill = (item) => {
        const recipients = Array.isArray(item.recipients) ? item.recipients : []
        const privateRelease = item.visibility === 'private'
        return h('div', { className: 'ct-item', key: item.name },
          h('div', { className: 'ct-item-main' },
            h('div', { className: 'ct-item-name-row' },
              h('span', { className: 'ct-item-name' }, item.title || item.name),
              h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('status.published')),
              h('span', { className: 'ct-tag', 'data-tone': privateRelease ? 'orange' : 'blue' }, privateRelease ? t('pub.tag.private') : t('pub.tag.public')),
              item.drift?.drifted ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('skills.drift')) : null,
            ),
            skillMetaLine(item),
            privateRelease
              ? h('div', { className: 'ct-item-meta' },
                  h('span', null, t('pub.recipients', { n: recipients.length })),
                  recipients.length
                    ? h('span', { title: recipients.map((guest) => `${guest.name}（${guest.nodeId}）`).join('\n') },
                        `${recipients.slice(0, 4).map((guest) => guest.name).join('、')}${recipients.length > 4 ? '…' : ''}`)
                    : null,
                )
              : null,
            item.at ? h('div', { className: 'ct-item-meta' }, `${t('published.at')} ${fmtAgo(item.at)}`) : null,
          ),
          h('div', { className: 'ct-item-actions' },
            item.drift?.drifted
              ? h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: () => openSkillPublish(item) }, t('skills.republish'))
              : null,
            h('button', { className: 'ct-btn', 'data-warn': '1', disabled: Boolean(busy), onClick: () => setConfirm({ kind: 'skillUnpublish', item }) }, t('skills.unpublish')),
          ),
        )
      }

      const renderDownloadedSkill = (item) => h('div', { className: 'ct-item', key: item.name },
        h('div', { className: 'ct-item-main' },
          h('div', { className: 'ct-item-name-row' },
            h('span', { className: 'ct-item-name' }, item.title || item.name),
            h('span', { className: 'ct-tag' }, t('skills.downloaded')),
            item.update ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('skills.update', { version: item.update.version })) : null,
          ),
          skillMetaLine(item),
          h('div', { className: 'ct-item-meta' },
            h('span', null, `${t('skills.source')} ${item.nodeName || item.nodeId}`),
            h('span', { title: item.dir, className: 'ct-skill-path' }, item.dir),
          ),
        ),
        h('div', { className: 'ct-item-actions' },
          h('button', { className: 'ct-btn', disabled: Boolean(busy), onClick: () => copyPath(item.dir) }, t('skills.copyPath')),
          item.update
            ? skillRequestButton({ ...item, nodeId: item.update.nodeId, nodeName: item.update.nodeName }, item.update.nodeId, item.update.version, item.update.request)
            : null,
        ),
      )

      const renderAvailableSkill = (item) => h('div', { className: 'ct-item', key: item.name },
        h('div', { className: 'ct-item-main' },
          h('div', { className: 'ct-item-name-row' },
            h('span', { className: 'ct-item-name' }, item.title || item.name),
            h('span', { className: 'ct-tag', 'data-tone': 'blue' }, `${t('by')} ${item.nodeName}`),
            item.private ? h('span', { className: 'ct-tag', 'data-tone': 'orange' }, t('available.private')) : null,
          ),
          skillMetaLine(item),
          item.summary ? h('div', { className: 'ct-item-desc' }, item.summary) : null,
        ),
        h('div', { className: 'ct-item-actions' },
          skillRequestButton(item, item.nodeId, item.version, item.request),
        ),
      )

      const colSkillsMine = () => {
        const skills = overview?.skills || {}
        const mine = skills.candidates || []
        const downloads = skills.downloads || []
        return h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title', title: `技能根：${skills.root || ''}；技能库：${skills.cache || ''}` }, t('skills.col.mine')),
            h('span', { className: 'ct-badge' }, String(mine.length + downloads.length)),
          ),
          h('div', { className: 'ct-col-body' },
            h('div', { className: 'ct-group-title' }, t('skills.group.mine')),
            mine.length ? mine.map(renderSkillCandidate) : h('div', { className: 'ct-empty' }, skills.rootExists ? t('skills.empty.mine') : t('skills.empty.root')),
            h('div', { className: 'ct-group-title', style: { marginTop: '4px' } }, t('skills.group.downloads')),
            downloads.length ? downloads.map(renderDownloadedSkill) : h('div', { className: 'ct-empty' }, t('skills.empty.downloads')),
          ),
        )
      }

      const colSkillsPublished = () => {
        const published = overview?.skills?.published || []
        return h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title' }, t('skills.col.published')),
            h('span', { className: 'ct-badge' }, String(published.length)),
          ),
          h('div', { className: 'ct-col-body' },
            published.length ? published.map(renderPublishedSkill) : h('div', { className: 'ct-empty' }, t('skills.empty.published')),
          ),
        )
      }

      const colSkillsAvailable = () => {
        const available = overview?.skills?.available || []
        return h('div', { className: 'ct-col' },
          h('div', { className: 'ct-col-head' },
            h('span', { className: 'ct-col-title' }, t('skills.col.available')),
            h('span', { className: 'ct-badge' }, String(available.length)),
          ),
          h('div', { className: 'ct-col-body' },
            available.length ? available.map(renderAvailableSkill) : h('div', { className: 'ct-empty' }, t('skills.empty.available')),
          ),
        )
      }

      const skillsView = () => h('div', { className: 'ct-cols' }, colSkillsMine(), colSkillsPublished(), colSkillsAvailable())

      const skillPublishLayer = () => {
        if (!skillPublish) return null
        const skill = skillPublish.skill
        const same = Boolean(skill.publishedVersion) && skillPublish.version === skill.publishedVersion
        // 接收人候选与插件发布共用同一份（信任访客 + 在线节点 + 近 7 天申请过的节点）。
        const candidates = overview?.publishCandidates || []
        const known = new Map(candidates.map((node) => [node.id, node]))
        for (const id of skillPublish.recipients) {
          if (!known.has(id)) known.set(id, { id, name: id, online: false, trusted: false })
        }
        const list = [...known.values()].sort((a, b) =>
          (Number(b.trusted) - Number(a.trusted)) || (Number(b.online) - Number(a.online)) || String(a.name).localeCompare(String(b.name)))
        const isPrivate = skillPublish.visibility === 'private'
        return h('div', { className: 'ct-modal-mask', onClick: () => setSkillPublish(null) },
          h('div', { className: 'ct-modal', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('skills.publish.title')),
            h('div', { className: 'ct-sub' }, `${skill.title} · ${skill.slug}`),
            h('div', { className: 'ct-kv' },
              h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('skills.filesLabel')), h('span', { className: 'ct-kv-val' }, `${t('files', { n: skill.files })} · ${fmtBytes(skill.totalBytes)}`)),
            ),
            h('label', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('skills.publish.version')),
              h('input', {
                className: 'ct-input',
                autoFocus: true,
                value: skillPublish.version,
                onChange: (event) => setSkillPublish({ ...skillPublish, version: event.target.value }),
              }),
            ),
            h('div', { className: 'ct-field-hint' }, t('skills.publish.hint')),
            h('div', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('publish.visibility')),
              h('div', { className: 'ct-seg', style: { alignSelf: 'flex-start' } },
                h('button', { className: 'ct-tab', 'data-on': isPrivate ? '0' : '1', onClick: () => setSkillPublish({ ...skillPublish, visibility: 'public' }) }, t('publish.public')),
                h('button', { className: 'ct-tab', 'data-on': isPrivate ? '1' : '0', onClick: () => setSkillPublish({ ...skillPublish, visibility: 'private' }) }, t('publish.private')),
              ),
              h('span', { className: 'ct-field-hint' }, isPrivate ? t('skills.publish.private.hint') : t('publish.public.hint')),
            ),
            isPrivate
              ? h(React.Fragment, null,
                  h('div', { className: 'ct-field' },
                    h('span', { className: 'ct-field-label' }, t('publish.recipients', { n: skillPublish.recipients.length })),
                    list.length === 0
                      ? h('div', { className: 'ct-empty' }, t('publish.recipients.empty'))
                      : h('div', { className: 'ct-recipients' }, list.map((node) => h('label', { className: 'ct-recipient', key: node.id },
                          h('input', {
                            type: 'checkbox',
                            checked: skillPublish.recipients.includes(node.id),
                            onChange: () => toggleSkillRecipient(node.id),
                          }),
                          h('span', { className: 'ct-dot', 'data-on': node.online ? '1' : '0' }),
                          h('span', { className: 'ct-recipient-name' }, node.name || node.id),
                          node.trusted ? h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('publish.trusted')) : null,
                          h('span', { className: 'ct-recipient-id' }, `…${String(node.id).slice(-4)}`),
                        ))),
                  ),
                  h('div', { className: 'ct-field' },
                    h('div', { className: 'ct-field-head' },
                      h('input', {
                        className: 'ct-input',
                        value: skillPublish.manual,
                        placeholder: t('publish.manual'),
                        onChange: (event) => setSkillPublish({ ...skillPublish, manual: event.target.value }),
                        onKeyDown: (event) => { if (event.key === 'Enter') addSkillRecipient() },
                      }),
                      h('button', { className: 'ct-btn', onClick: addSkillRecipient }, t('publish.manual.add')),
                    ),
                  ),
                  h('div', { className: 'ct-field-hint' }, t('skills.publish.note.private')),
                )
              : null,
            same ? h('div', { className: 'ct-warn' }, t('skills.publish.sameVersion')) : null,
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', onClick: () => setSkillPublish(null) }, t('cancel')),
              h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy) || (isPrivate && skillPublish.recipients.length === 0), onClick: submitSkillPublish }, t('skills.publish')),
            ),
          ),
        )
      }

      const expPublishLayer = () => {
        if (!expPublish) return null
        const item = expPublish.item
        const candidates = overview?.dev?.candidates || []
        const known = new Set(candidates.map((node) => node.id))
        const extra = expPublish.recipients
          .filter((id) => !known.has(id))
          .map((id) => ({ id, name: id, online: false, trusted: false, friendName: '' }))
        const rows = [...candidates, ...extra]
        const row = (node) => h('label', { className: 'ct-recipient', key: node.id },
          h('input', { type: 'checkbox', checked: expPublish.recipients.includes(node.id), onChange: () => toggleRecipient(node.id) }),
          h('span', { className: 'ct-recipient-name' }, node.friendName || node.name),
          h('span', { className: 'ct-recipient-id', title: node.id }, `YX…${String(node.id).slice(-4)}`),
          node.friendName ? h('span', { className: 'ct-tag', 'data-tone': 'blue' }, node.name) : null,
          h('span', { className: 'ct-tag', 'data-tone': node.online ? 'green' : '' }, node.online ? t('approvals.online') : t('approvals.offline')),
        )
        return h('div', { className: 'ct-modal-mask', onClick: () => setExpPublish(null) },
          h('div', { className: 'ct-modal', 'data-wide': '1', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('dev.recipients.title')),
            h('div', { className: 'ct-sub' }, `${item.title || item.name} · ${item.name}@${item.version}`),
            item.formalVersion
              ? h('div', { className: 'ct-sub' }, t('dev.gap.detail', { dev: item.version, formal: item.formalVersion }))
              : null,
            item.versionGap === 'behind' ? h('div', { className: 'ct-warn' }, t('dev.gap.warn')) : null,
            h('label', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('dev.update.title')),
              h('input', {
                className: 'ct-input',
                value: expPublish.title,
                onChange: (event) => setExpPublish({ ...expPublish, title: event.target.value }),
              }),
            ),
            h('label', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('dev.update.note')),
              h('input', {
                className: 'ct-input',
                value: expPublish.note,
                placeholder: t('dev.update.note.hint'),
                onChange: (event) => setExpPublish({ ...expPublish, note: event.target.value }),
              }),
            ),
            h('div', { className: 'ct-field-hint' }, t('dev.recipients.hint')),
            rows.length
              ? h('div', { className: 'ct-recipients' }, rows.map(row))
              : h('div', { className: 'ct-empty' }, t('dev.recipients.empty')),
            h('div', { className: 'ct-field' },
              h('div', { className: 'ct-field-head' }, h('span', { className: 'ct-field-label' }, t('dev.recipients.manual'))),
              h('div', { style: { display: 'flex', gap: '6px' } },
                h('input', {
                  className: 'ct-input',
                  value: expPublish.manual,
                  placeholder: 'YX…',
                  onChange: (event) => setExpPublish({ ...expPublish, manual: event.target.value }),
                  onKeyDown: (event) => { if (event.key === 'Enter') addManualRecipient() },
                }),
                h('button', { className: 'ct-btn', onClick: addManualRecipient }, t('dev.recipients.add')),
              ),
            ),
            h('div', { className: 'ct-warn' }, t('dev.recipients.revoke')),
            expPublish.recipients.length === 0 ? h('div', { className: 'ct-warn' }, t('dev.recipients.none')) : null,
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', onClick: () => setExpPublish(null) }, t('cancel')),
              h('button', {
                className: 'ct-btn',
                'data-primary': '1',
                disabled: Boolean(busy) || expPublish.recipients.length === 0,
                onClick: submitExpPublish,
              }, item.experiment?.published ? t('dev.republish') : t('dev.publish')),
            ),
          ),
        )
      }

      const stagePickLayer = () => {
        if (!stagePick) return null
        const item = stagePick.item
        return h('div', { className: 'ct-modal-mask', onClick: () => setStagePick(null) },
          h('div', { className: 'ct-modal', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('dev.stage.pick.title')),
            h('div', { className: 'ct-sub' }, `${item.title || item.baseName || item.name} · ${item.version || ''}`),
            h('div', { className: 'ct-field-hint' }, t('dev.stage.pick.hint')),
            h('label', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('dev.stage.pick.note')),
              h('input', {
                className: 'ct-input',
                value: stagePick.note,
                placeholder: t('dev.update.note.hint'),
                onChange: (event) => setStagePick({ ...stagePick, note: event.target.value }),
              }),
            ),
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', onClick: () => setStagePick(null) }, t('cancel')),
              h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: submitStagePick }, t('dev.stage.publish')),
            ),
          ),
        )
      }

      const stageReleaseLayer = () => {
        if (!stageRelease) return null
        return h('div', { className: 'ct-modal-mask', onClick: () => setStageRelease(null) },
          h('div', { className: 'ct-modal', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('dev.stage.release.title')),
            h('div', { className: 'ct-sub' }, `${stageRelease.item.title || stageRelease.item.baseName || stageRelease.item.name}`),
            h('label', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('dev.stage.release.version')),
              h('input', {
                className: 'ct-input',
                autoFocus: true,
                value: stageRelease.version,
                onChange: (event) => setStageRelease({ ...stageRelease, version: event.target.value }),
              }),
            ),
            h('div', { className: 'ct-field-hint' }, t('dev.stage.release.hint')),
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', onClick: () => setStageRelease(null) }, t('cancel')),
              h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: submitStageRelease }, t('dev.stage.release')),
            ),
          ),
        )
      }

      const devCopyLayer = () => {
        if (!devCopy) return null
        const devNames = new Set((overview?.dev?.items || []).map((item) => item.name))
        const rows = (overview?.installed || []).filter((item) => item.origin === 'own' && !devNames.has(item.name))
        return h('div', { className: 'ct-modal-mask', onClick: () => setDevCopy(false) },
          h('div', { className: 'ct-modal', 'data-wide': '1', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('dev.copy.title')),
            h('div', { className: 'ct-field-hint' }, t('dev.copy.hint')),
            rows.length
              ? h('div', { className: 'ct-recipients' }, rows.map((item) => h('div', { className: 'ct-recipient', key: item.name },
                  h('span', { className: 'ct-recipient-name' }, item.title || item.name),
                  h('span', { className: 'ct-recipient-id' }, `${item.name}@${item.version}`),
                  h('span', { className: 'ct-top-spacer' }),
                  h('button', {
                    className: 'ct-btn',
                    'data-primary': '1',
                    disabled: Boolean(busy),
                    onClick: () => devCopyTo(item.name),
                  }, t('dev.copy.action')),
                )))
              : h('div', { className: 'ct-empty' }, t('dev.copy.empty')),
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', onClick: () => setDevCopy(false) }, t('cancel')),
            ),
          ),
        )
      }

      const devPromoteLayer = () => {
        if (!devPromote) return null
        const item = devPromote.item
        const root = (overview?.publishRoots || [])[0] || '~'
        return h('div', { className: 'ct-modal-mask', onClick: () => setDevPromote(null) },
          h('div', { className: 'ct-modal', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('dev.promote.title')),
            h('div', { className: 'ct-sub' }, `${item.title || item.name} · ${item.name}`),
            h('div', { className: 'ct-kv' },
              h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('dev.roots')), h('span', { className: 'ct-kv-val' }, item.dir)),
            ),
            h('label', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('dev.promote.version')),
              h('input', {
                className: 'ct-input',
                autoFocus: true,
                value: devPromote.version,
                onChange: (event) => setDevPromote({ ...devPromote, version: event.target.value }),
              }),
            ),
            h('div', { className: 'ct-field-hint' }, t('dev.promote.hint', { root })),
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', onClick: () => setDevPromote(null) }, t('cancel')),
              h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: submitDevPromote }, t('dev.promote')),
            ),
          ),
        )
      }

      const settingsLayer = () => {
        if (!settingsOpen || !settingsData) return null
        const platformLabel = settingsData.platform === 'win32' ? 'Windows' : settingsData.platform === 'darwin' ? 'macOS' : 'Linux'
        const row = (key, value) => h('div', { className: 'ct-kv-row' },
          h('span', { className: 'ct-kv-key' }, t(key)),
          h('span', { className: 'ct-kv-val' }, value || ''),
        )
        const missing = Array.isArray(settingsData.missingOwnDirs) ? settingsData.missingOwnDirs : []
        const inCacheVersions = Number(settingsData.cache?.versions) || 0
        const inCacheBytes = Number(settingsData.cache?.bytes) || 0
        return h('div', { className: 'ct-modal-mask', onClick: () => setSettingsOpen(false) },
          h('div', { className: 'ct-modal', 'data-wide': '1', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('settings.title')),
            h('div', { className: 'ct-kv' },
              row('settings.platform', platformLabel),
              row('settings.name', settingsData.displayName),
              row('settings.dataDir', settingsData.dataDir),
              row('settings.profileDir', settingsData.profileDir),
            ),
            h('label', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('settings.author')),
              h('input', {
                className: 'ct-input',
                autoFocus: true,
                value: settingsDraft.author,
                onChange: (event) => setSettingsDraft({ ...settingsDraft, author: event.target.value }),
              }),
              h('span', { className: 'ct-field-hint' }, t('settings.author.hint')),
            ),
            h('label', { className: 'ct-field' },
              h('div', { className: 'ct-field-head' },
                h('span', { className: 'ct-field-label' }, t('settings.ownDirs')),
                h('button', { className: 'ct-btn', disabled: settingsBusy, onClick: detectDirs }, t('settings.detect')),
              ),
              h('textarea', {
                className: 'ct-textarea',
                rows: 4,
                value: settingsDraft.ownDirs,
                onChange: (event) => setSettingsDraft({ ...settingsDraft, ownDirs: event.target.value }),
              }),
              h('span', { className: 'ct-field-hint' }, t('settings.ownDirs.hint')),
            ),
            missing.length ? h('div', { className: 'ct-warn' }, `${t('settings.missing')}：${missing.join('、')}`) : null,
            h('div', { className: 'ct-field' },
              h('div', { className: 'ct-field-head' },
                h('span', { className: 'ct-field-label' }, t('settings.cache')),
                inCacheVersions > 0
                  ? h('button', { className: 'ct-btn', disabled: settingsBusy, onClick: () => setCacheAsk(true) }, t('settings.cache.clean'))
                  : null,
              ),
              h('span', { className: 'ct-field-hint' }, t('settings.cache.hint', { n: inCacheVersions, size: fmtBytes(inCacheBytes) })),
              cacheAsk
                ? h(React.Fragment, null,
                    h('div', { className: 'ct-warn' }, t('settings.cache.warn', { n: inCacheVersions, size: fmtBytes(inCacheBytes) })),
                    h('button', { className: 'ct-btn', 'data-primary': '1', disabled: settingsBusy, onClick: cleanCache }, t('settings.cache.confirm')),
                  )
                : null,
            ),
            h('div', { className: 'ct-field-hint' }, t('settings.note')),
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', disabled: settingsBusy, onClick: () => setSettingsOpen(false) }, t('cancel')),
              h('button', { className: 'ct-btn', 'data-primary': '1', disabled: settingsBusy, onClick: saveSettings }, settingsBusy ? t('settings.saving') : t('save')),
            ),
          ),
        )
      }

      /** 发布 / 重新发布：公开还是私有；私有名单就是可见与授权范围。 */
      const publishLayer = () => {
        if (!publishModal) return null
        const candidates = overview?.publishCandidates || []
        const known = new Map(candidates.map((node) => [node.id, node]))
        // 已经选中、但这会儿不在候选里（离线很久 / 手填）的人也要能看见、能取消。
        for (const id of publishModal.recipients) {
          if (!known.has(id)) known.set(id, { id, name: id, online: false, trusted: false })
        }
        const list = [...known.values()].sort((a, b) =>
          (Number(b.trusted) - Number(a.trusted)) || (Number(b.online) - Number(a.online)) || String(a.name).localeCompare(String(b.name)))
        const isPrivate = publishModal.visibility === 'private'
        return h('div', { className: 'ct-modal-mask', onClick: () => setPublishModal(null) },
          h('div', { className: 'ct-modal', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('publish.title')),
            h('div', { className: 'ct-sub' }, `${publishModal.title || publishModal.name} · ${publishModal.name}@${publishModal.version}`),
            h('div', { className: 'ct-field' },
              h('span', { className: 'ct-field-label' }, t('publish.visibility')),
              h('div', { className: 'ct-seg', style: { alignSelf: 'flex-start' } },
                h('button', { className: 'ct-tab', 'data-on': isPrivate ? '0' : '1', onClick: () => setPublishModal({ ...publishModal, visibility: 'public' }) }, t('publish.public')),
                h('button', { className: 'ct-tab', 'data-on': isPrivate ? '1' : '0', onClick: () => setPublishModal({ ...publishModal, visibility: 'private' }) }, t('publish.private')),
              ),
              h('span', { className: 'ct-field-hint' }, isPrivate ? t('publish.private.hint') : t('publish.public.hint')),
            ),
            isPrivate
              ? h(React.Fragment, null,
                  h('div', { className: 'ct-field' },
                    h('span', { className: 'ct-field-label' }, t('publish.recipients', { n: publishModal.recipients.length })),
                    list.length === 0
                      ? h('div', { className: 'ct-empty' }, t('publish.recipients.empty'))
                      : h('div', { className: 'ct-recipients' }, list.map((node) => h('label', { className: 'ct-recipient', key: node.id },
                          h('input', {
                            type: 'checkbox',
                            checked: publishModal.recipients.includes(node.id),
                            onChange: () => togglePublishRecipient(node.id),
                          }),
                          h('span', { className: 'ct-dot', 'data-on': node.online ? '1' : '0' }),
                          h('span', { className: 'ct-recipient-name' }, node.name || node.id),
                          node.trusted ? h('span', { className: 'ct-tag', 'data-tone': 'green' }, t('publish.trusted')) : null,
                          h('span', { className: 'ct-recipient-id' }, `…${String(node.id).slice(-4)}`),
                        ))),
                  ),
                  h('div', { className: 'ct-field' },
                    h('div', { className: 'ct-field-head' },
                      h('input', {
                        className: 'ct-input',
                        value: publishModal.manual,
                        placeholder: t('publish.manual'),
                        onChange: (event) => setPublishModal({ ...publishModal, manual: event.target.value }),
                        onKeyDown: (event) => { if (event.key === 'Enter') addPublishRecipient() },
                      }),
                      h('button', { className: 'ct-btn', onClick: addPublishRecipient }, t('publish.manual.add')),
                    ),
                  ),
                  h('div', { className: 'ct-field-hint' }, t('publish.note.private')),
                )
              : null,
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', onClick: () => setPublishModal(null) }, t('cancel')),
              h('button', {
                className: 'ct-btn',
                'data-primary': '1',
                disabled: Boolean(busy) || (isPrivate && publishModal.recipients.length === 0),
                onClick: submitPublish,
              }, busy ? t('busy.publish') : t('publish.confirm')),
            ),
          ),
        )
      }

      const confirmLayer = () => {
        if (!confirm) return null
        const { kind, item, applyId, version } = confirm
        let title = t('install.title')
        let rows = null
        let warn = t('confirm.warn')
        let primary = t('action.install')
        let onOk = null
        if (kind === 'install') {
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('author')), h('span', { className: 'ct-kv-val' }, item.author || t('unknown'))),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('by')), h('span', { className: 'ct-kv-val' }, `${item.nodeName}（${item.addr || item.nodeId}）`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name} · ${item.name}@${item.version} · ${fmtBytes(item.totalBytes)} · ${t('files', { n: item.files })}`)),
          )
          onOk = () => install(item, item.nodeId, item.version, applyId)
        } else if (kind === 'update') {
          title = t('update.title')
          primary = t('action.update')
          warn = item.localEdit?.changed ? `${t('update.warn')}\n${t('edit.update.warn')}` : t('update.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('author')), h('span', { className: 'ct-kv-val' }, item.author || t('unknown'))),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('by')), h('span', { className: 'ct-kv-val' }, item.update.nodeName || item.installedFrom?.nodeName || '')),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}（${item.name}）  ${item.version} → ${item.update.version}`)),
          )
          onOk = () => install(item, item.update.nodeId, item.update.version, applyId)
        } else if (kind === 'trust') {
          title = t('approvals.trust.add')
          primary = t('approvals.trust.add')
          warn = t('approvals.trust.confirm.add')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('approvals.trust.node')), h('span', { className: 'ct-kv-val' }, `${item.name || ''}（${item.nodeId || ''}）`)),
          )
          onOk = () => { setConfirm(null); trustAdd(item.nodeId, item.name) }
        } else if (kind === 'skillUnpublish') {
          title = t('skills.unpublish')
          primary = t('skills.unpublish')
          warn = t('skills.unpublish.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('skills.slug')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}（${item.name}）`)),
          )
          onOk = () => { setConfirm(null); unpublishSkill(item) }
        } else if (kind === 'skillDownload') {
          title = t('skills.download.title')
          primary = t('skills.download')
          warn = t('skills.download.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('skills.slug')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}@${version || item.version}`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('by')), h('span', { className: 'ct-kv-val' }, `${item.nodeName || ''}（${item.nodeId || ''}）`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('skills.filesLabel')), h('span', { className: 'ct-kv-val' }, `${t('files', { n: item.files })} · ${fmtBytes(item.totalBytes)}`)),
          )
          onOk = () => downloadSkill(item, item.nodeId, version, applyId)
        } else if (kind === 'untrust') {
          title = t('approvals.trust.remove')
          primary = t('approvals.trust.remove')
          warn = t('approvals.trust.confirm')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('approvals.trust.node')), h('span', { className: 'ct-kv-val' }, `${item.name || ''}（${item.nodeId || ''}）`)),
          )
          onOk = () => { setConfirm(null); trustRemove(item.nodeId) }
        } else if (kind === 'devInstall') {
          title = t('dev.install.title')
          primary = t('dev.install')
          warn = t('dev.install.warn')
          if (item.self) warn = `${warn}\n${t('dev.self')}`
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}（${item.name}@${item.version}）`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('dev.roots')), h('span', { className: 'ct-kv-val' }, item.dir)),
            item.installed
              ? h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('dev.running')), h('span', { className: 'ct-kv-val' }, `${item.runningVersion || ''} · ${item.runningDir || ''}`))
              : null,
          )
          onOk = () => devInstall(item.name)
        } else if (kind === 'devRevert') {
          title = t('dev.revert.title')
          primary = t('dev.revert')
          warn = t('dev.revert.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}（${item.name}@${item.version}）`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('dev.trials')), h('span', { className: 'ct-kv-val' }, item.dir || '')),
          )
          onOk = () => devRevert(item.name)
        } else if (kind === 'trialCopy') {
          title = t('dev.trial.copy.title')
          primary = t('dev.trial.copy')
          warn = t('dev.trial.copy.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}（${item.name}@${item.version}）`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('by')), h('span', { className: 'ct-kv-val' }, item.publisher || '')),
          )
          onOk = () => devFromTrialOverwrite(item)
        } else if (kind === 'expUnpublish') {
          title = t('dev.exp.unpublish.title')
          primary = t('dev.unpublish')
          warn = t('dev.exp.unpublish.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}（${item.experiment?.key || item.name}@${item.experiment?.version || item.version}）`)),
          )
          onOk = () => devExperiment(item.name, false)
        } else if (kind === 'expInstall') {
          title = t('dev.exp.install.title')
          primary = t('dev.install')
          warn = t('dev.exp.install.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.baseName || item.name} · ${item.baseName || item.name}@${item.version} · ${fmtBytes(item.totalBytes)}`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('by')), h('span', { className: 'ct-kv-val' }, `${item.nodeName || ''}（${item.nodeId || ''}）`)),
            item.digest ? h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('kind.dev')), h('span', { className: 'ct-kv-val' }, String(item.digest).slice(0, 12))) : null,
          )
          onOk = () => expInstall(item, item.nodeId, item.version, applyId)
        } else if (kind === 'remove') {
          title = t('remove.title')
          primary = t('action.remove')
          warn = t('remove.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}（${item.name}@${item.version}）`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('group.cloud')), h('span', { className: 'ct-kv-val' }, item.origin === 'own' ? t('group.local') : item.origin === 'plugintools' ? t('group.cloud') : t('group.other'))),
          )
          onOk = () => removePlugin(item.name)
        } else if (kind === 'unpublish') {
          title = t('unpublish.title')
          primary = t('action.unpublish')
          warn = t('unpublish.warn')
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.title || item.name}（${item.name}@${item.version}）`)),
          )
          onOk = () => publish(item.name, false)
        } else if (kind === 'republish') {
          title = t('republish.title')
          primary = t('action.republish')
          warn = ''
          rows = h('div', { className: 'ct-kv' },
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('version')), h('span', { className: 'ct-kv-val' }, `${item.name}@${item.version}`)),
            h('div', { className: 'ct-kv-row' }, h('span', { className: 'ct-kv-key' }, t('size')), h('span', { className: 'ct-kv-val' }, `${fmtBytes(item.drift?.totalBytes ?? item.totalBytes)}`)),
          )
          warn = t('republish.body')
          onOk = () => publish(item.name, true)
        }
        return h('div', { className: 'ct-modal-mask', onClick: () => setConfirm(null) },
          h('div', { className: 'ct-modal', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, title),
            rows,
            warn ? h('div', { className: 'ct-warn' }, warn) : null,
            h('div', { className: 'ct-modal-actions' },
              h('button', { className: 'ct-btn', onClick: () => setConfirm(null) }, t('cancel')),
              h('button', { className: 'ct-btn', 'data-primary': '1', disabled: Boolean(busy), onClick: onOk }, busy ? (kind === 'update' ? t('busy.update') : kind === 'install' ? t('busy.install') : kind === 'remove' ? t('busy.remove') : t('busy.publish')) : primary),
            ),
          ),
        )
      }

      const fillLayer = () => {
        if (!fillModal) return null
        return h('div', { className: 'ct-modal-mask', onClick: () => setFillModal(null) },
          h('div', { className: 'ct-modal', onClick: (event) => event.stopPropagation() },
            h('div', { className: 'ct-modal-title' }, t('code.modal.title')),
            h('div', { className: 'ct-sub' }, `${fillModal.title || fillModal.name}@${fillModal.version}${fillModal.nodeName ? ` · ${fillModal.nodeName}` : ''}`),
            h('input', {
              className: 'ct-code-input',
              value: fillCode,
              autoFocus: true,
              maxLength: 12,
              placeholder: 'ABC123',
              onChange: (event) => setFillCode(event.target.value.toUpperCase()),
              onKeyDown: (event) => {
                if (event.key === 'Enter') submitCode()
                if (event.key === 'Escape') setFillModal(null)
              },
            }),
            h('div', { className: 'ct-sub' }, t('code.modal.hint')),
            h('div', { className: 'ct-modal-actions' },
              // 对方可能已经把你设成信任访客，只是本地还停在「填码」：重新申请一次就能直接拿授权。
              h('button', {
                className: 'ct-btn',
                disabled: fillBusy,
                onClick: () => {
                  const info = fillModal
                  setFillModal(null)
                  setFillCode('')
                  if (info) doApply(info.nodeId, info.name, info.version)
                },
              }, t('code.reapply')),
              h('span', { className: 'ct-top-spacer' }),
              h('button', { className: 'ct-btn', onClick: () => setFillModal(null) }, t('cancel')),
              h('button', { className: 'ct-btn', 'data-primary': '1', disabled: fillBusy || fillCode.trim().length < 4, onClick: submitCode }, fillBusy ? t('loading') : t('code.submit')),
            ),
          ),
        )
      }

      const identity = overview?.identity

      return h('div', { className: 'ct-main' },
        h('style', null, CSS),
        h('div', { className: 'ct-top' },
          h('span', { className: 'ct-brand' },
            h('span', { className: 'ct-brand-icon' }, h(WhaleIcon, { size: 19 })),
            h('span', { className: 'ct-title' }, t('panel.title')),
            h('span', { className: 'ct-sub' }, t('panel.sub')),
          ),
          h('span', { className: 'ct-top-spacer' }),
          h('span', { className: 'ct-nodes' },
            h('span', { className: 'ct-dot', 'data-on': onlineCount > 0 ? '1' : '0' }),
            t('nodes.online', { n: onlineCount }),
          ),
          nameEdit == null
            ? h('span', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, identity?.name || '')
            : null,
          nameEdit == null
            ? h('button', { className: 'ct-btn', onClick: () => setNameEdit(identity?.name || '') }, t('rename'))
            : h(React.Fragment, null,
                h('input', { className: 'ct-input', value: nameEdit, autoFocus: true, onChange: (event) => setNameEdit(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter') saveName(); if (event.key === 'Escape') setNameEdit(null) } }),
                h('button', { className: 'ct-btn', disabled: nameBusy, onClick: saveName }, t('save')),
                h('button', { className: 'ct-btn', disabled: nameBusy, onClick: () => setNameEdit(null) }, t('cancel')),
              ),
          h('button', { className: 'ct-icon-btn', title: t('settings.title'), onClick: openSettings }, h(SettingsIcon)),
          h('button', { className: 'ct-icon-btn', title: t('refresh'), onClick: load }, h(RefreshIcon)),
        ),
        h('div', { className: 'ct-tabs' },
          h('button', { className: 'ct-tab', 'data-on': tab === 'plugins' ? '1' : '0', onClick: () => setTab('plugins') }, t('tab.plugins')),
          h('button', { className: 'ct-tab', 'data-on': tab === 'skills' ? '1' : '0', onClick: () => setTab('skills') }, t('tab.skills')),
          h('button', { className: 'ct-tab', 'data-on': tab === 'approvals' ? '1' : '0', onClick: () => setTab('approvals') },
            t('tab.approvals'),
            incomingCount > 0 ? h('span', { className: 'ct-tab-badge' }, String(incomingCount)) : null,
          ),
          h('button', { className: 'ct-tab', 'data-on': tab === 'trust' ? '1' : '0', onClick: () => setTab('trust') },
            t('tab.trust'),
            (requests?.trust?.guests || []).length > 0 ? h('span', { className: 'ct-tab-badge' }, String(requests.trust.guests.length)) : null,
          ),
        ),
        error ? h('div', { className: 'ct-error', title: t('dismiss'), onClick: () => setError('') }, error) : null,
        !error && overview?.warning ? h('div', { className: 'ct-alert' }, overview.warning) : null,
        notice ? h('div', { className: 'ct-note', title: t('dismiss'), onClick: () => setNotice('') }, notice) : null,
        (overview?.published || []).some((item) => item.drift?.drifted)
          ? h('div', { className: 'ct-drift-bar' }, t('drift.banner', { n: (overview.published || []).filter((item) => item.drift?.drifted).length }))
          : null,
        tab === 'approvals'
          ? approvalsView()
          : tab === 'trust'
            ? trustTab()
            : tab === 'skills'
                ? overview == null
                  ? h('div', { className: 'ct-empty' }, t('loading'))
                  : skillsView()
                : overview == null
                  ? h('div', { className: 'ct-empty' }, t('loading'))
                  : overview.available === false
                    ? h('div', { className: 'ct-empty' }, overview.availableReason || t('load.failed'))
                    : h('div', { className: 'ct-cols' }, colInstalled(), colPublished(), colAvailable()),
        settingsLayer(),
        publishLayer(),
        confirmLayer(),
        fillLayer(),
        devPromoteLayer(),
        expPublishLayer(),
        devCopyLayer(),
        stagePickLayer(),
        stageReleaseLayer(),
        skillPublishLayer(),
      )
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs'],
      apply(ctx) {
        localeT = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }))
        const label = () => localeT('panel.title')
        try {
          ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 8, label, locale: NS }, () => h(WhaleIcon, { badge: true })))
          ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, CloudPanel))
        } catch (caught) {
          console.warn('[鲸工] 注册主面板失败', caught)
        }
        // 审批是高频动作、信任是同一栏的「谁免码」：右栏两页共用一份轮询，边聊边发码、边看人。
        try {
          ctx.effect(() => ctx.sidebarRightTabs.register({
            id: PANEL_ID,
            kind: PANEL_ID,
            priority: 'extension',
            title: () => localeT('pane.title'),
            guide: [{
              id: 'plugintools-approvals',
              order: 70,
              title: () => localeT('pane.title'),
              description: () => localeT('pane.guide'),
              icon: WhaleIcon,
            }],
          }))
          ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () =>
            ctx.slots.register({ name: 'sidebar.right.pane.tab', key: PANEL_ID, locale: NS }, ApprovalsPane),
          ))
        } catch (caught) {
          console.warn('[鲸工] 注册右栏审批页签失败', caught)
        }
      },
    }
  },
})
