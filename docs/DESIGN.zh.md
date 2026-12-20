# 设计 — dsh-plugin-tools

中文 | [English](DESIGN.md)

版本 0.1.0。本文描述 `index.js`、`client.js` 与 `lib/` 实际实现的行为。

## 1. 目标

- 让同一 IPv4 局域网里的 DSH 节点互相发现，不依赖云服务就能交换插件包与技能领域。
- 只发布不可变、按内容寻址的快照，源码之后再改也不会破坏正在进行的下载。
- 安装始终由人控制：需要审批码或明确的信任决定，插件通过 DSH 自己的 `pluginManager` 装入。
- 每次传输都能逐文件验证；安装后的本机修改要看得见，但不拦人改。
- 降级要温和：可选插件缺失、端口被占、对端离线或状态文件损坏时，核心流程仍可用，并说清发生了什么。

## 2. 入口与座位

### Host（`index.js`）

- 导出 `inject = ['tools']` 与 `apply(ctx, config)`。
- 通过 `ctx.tools.register` 注册两个只读工具：`plugintools_nodes` 与 `plugintools_plugin`。
- 通过 `ctx.inject([...])` 可选取得 `pluginManager` 与 `webServer`。
- 启动带签名的 HTTP 数据面（`dataPort`，默认 47842）与 UDP 发现广播（`discoveryPort`，默认 47841）。
- 在 `ctx.webServer` 上注册 `/plugintools/...` 面板路由。
- 身份、发布记录、申请、信任、缓存与日志都在数据根：`$DSH_PLUGINTOOLS_HOME` 或 `~/.dsh/plugin-tools`。

### Client（`client.js`）

- 通过 `window.__ModuleLoader__.load({ id: 'dsh-plugin-tools', ... })` 加载。
- `inject: ['slots', 'locale', 'sidebarRightTabs']`；locale 命名空间 `plugintools`；内置中英文文案。
- 座位：
  - 左栏入口：`sidebar.panellist`（id `plugintools`，order 8，带角标）；
  - 主面板：`main`（key `plugintools`）；
  - 右栏页签注册：`sidebarRightTabs.register`（id `plugintools`，priority `extension`，另有引导条目）；
  - 右栏页签：`sidebar.right.pane.tab`（key `plugintools`）。

## 3. 界面与交互

### 主面板

- 顶栏：产品名、在线节点数、节点名与改名动作、设置按钮、刷新按钮。
- 四个页签：**插件 / 技能 / 审批 / 信任**。审批页带待处理或待填码数量角标；信任页带信任访客数量角标。
- 页签上方按需出现提示条：网络错误、实例冲突警告、信任文件损坏、发布内容漂移。

**插件页** —— 三列：

1. **已安装**：本 profile 的 bundle，按本机源码（`own`）、从对端下载安装（`plugintools`）、其他分组，研发副本标 `dev`。可按文字或「只看可更新」过滤。行内展示标题 / 包名 / 作者 / 版本、入口标识、更新状态、本地改动标记，以及停用 / 启用、卸载和本机源码的发布按钮。
2. **我发布的**：自己的快照，展示标题、版本、可见范围、名单人数、已安装终端数、逐终端回执、漂移提醒和下架动作。
3. **局域网可安装**：其他节点提供、本机没有或版本更高的包。公开包走「申请 → 填码 → 兑换 → 安装」；点名给自己的私有条目点安装 / 更新时自动申请并直接授权。下载时显示进度。

发布弹层选择公开或私有，名单可从信任访客、在线节点、近期申请者里勾选或手填节点 ID，并确认发布快照。私有发布至少要有一个人。

**技能页** —— 可发布的本地领域（版本取 `SKILL.md` frontmatter，或由发布弹层填写）、我发布的技能、已下载的技能库副本及更新提示、其他节点可下载的技能领域。发布时打开与插件相同的可见范围弹层。下载从不安装。

**审批页** —— 收到的申请按节点分组，可切换「待处理 / 全部」。每组显示节点名、在线状态、最近活动，以及每条申请的类别（插件 / 技能）、可读标题、状态、已生成的码、过期时间、最近一次兑换结果与最近下载错误。动作：生成码、拒绝、复制码、把申请人设为信任访客。空态写清下一步，不只显示「暂无数据」。

**信任页** —— 信任访客名单（名字、节点 ID 尾号、来源、在线状态、最近使用、加入时间、好友绑定）、可绑定的节点候选、本机 `dsh-whale-link` 好友。动作：把好友绑到节点并信任、只解绑好友而不撤信任、手填节点 ID 加入或移除、行内确认取消信任。

**设置弹层** —— 显示数据目录、profile 目录、平台、节点名、作者署名、发布目录（一行一个，不存在的目录会提示）、可选研发目录、实验版开关、研发 profile、DSH CLI 路径、缓存版本数与占用、清理旧缓存版本，并可重新探测已有的发布目录。保存的值覆盖插件配置。

### 右栏

**鲸工** 页签有两页紧凑视图：

- **审批**：与主面板审批页同一份待处理数据，适合边聊边发码；需要时给出打开主面板的提示。
- **信任**：顶部一个主数字（「信任 N 位 · 在线 M 位 · 好友 K 位」），紧凑名单最多八行可滚动，显示好友头像或首字母、节点尾号、最近使用时间、行内取消信任，以及还有好友没绑时的提示。

右栏打开时每 5 秒拉一次 `/plugintools/requests`。主面板以近似节奏拉取 overview/requests，传输中会加快轮询。左栏图标每 20 秒拉一次 `/plugintools/badge`；打开面板会把可安装 / 可更新标记为已读。

## 4. 数据模型

- **节点**：`id = "YX" + SHA-256(SPKI 公钥) 前 4 字节`，大写十六进制。身份是一对 Ed25519 密钥，存在 `身份.json`；改名只改显示名。首次名字取 `displayName` 或主机名。
- **发布条目**：包名或技能键、版本、kind、channel、`visibility`（`public` / `private`）、`recipients`、文件清单 `{path,size,sha256}`、`totalBytes`、快照目录、标题 / 摘要、作者、时间。旧记录没有 `visibility` 时按公开处理。`publishDrift()` 比较当前源码清单与记录清单。
- **技能键**：`skill:<name>`，名字来自 `SKILL.md` frontmatter。技能与插件共用快照 / 授权链路，但使用独立的索引数组。
- **申请**：一个节点 + 一个包一条，存在 `申请.json` 的 `incoming` 与 `outgoing`。状态：`pending → coded → authorized`，旁支 `expired`、`rejected`；名单内或信任访客直接 `authorized`。记录里保留码（给发布者看）、过期时间、尝试次数、`lastRedeem`、`lastDownload`。
- **信任访客**：`信任.json` 里的 `{ nodeId, name, source, friendId, friendName, addedAt, lastUsedAt }`。`source` 取 `approval`、`friend` 或 `manual`。`信任.log` 只追加。
- **安装记录**：`安装记录.jsonl` 每次安装一行：包、版本、来源节点、最终目录、folder、缓存目录、channel、被替换的 spec、application 结果、发布者 / 作者、清单文件。`安装清单/<name>@<version>@<node>.json` 存逐文件清单；`核对缓存.json` 按目录指纹缓存核对结果。
- **回执**：发布者端的 `安装回执.jsonl`，含包、版本、状态（`installed` / `removed`）、回报节点、时间。面板按每个终端最近一条聚合。
- **实验版与预装版键**：实验版 `dev:<package>`，预装版 `stage:<package>`；只发给名单内节点，走同一套签名下载路径。

## 5. 数据与接口

### 数据根下的文件

```
~/.dsh/plugin-tools/
├── 身份.json, 发布.json, 申请.json, 信任.json, 别名.json, 设置.json
├── 停用.json, 提醒.json, 实例.json, 核对缓存.json
├── 信任.log, 访问.log
├── 安装记录.jsonl, 安装回执.jsonl, 技能记录.jsonl
├── 插件库/<node>/<package>/<version>/        下载缓存
├── 技能库/<node>/<name>/<version>/           下载的技能库
├── 发布快照/<key>/<version>-<digest>/        不可变快照字节
└── 安装清单/                                  每次安装的清单
```

数据根之外的默认位置：`~/.dsh/plugins`（安装根、`installDir` 与 `ownDirs`）、`~/.dsh/skills`（`skillRoot`）。每次安装落到 `installDir/<包名短名>`；研发版与预装版落到 `installDir/.试装/<folder>`。旧副本与卸载备份放在 `installDir/.plugintools-backup/`。

### 签名数据面（其他节点）

每条请求带 `x-ct-id`、`x-ct-pub`、`x-ct-ts`、`x-ct-nonce`、`x-ct-sig`；签名串是 `id\nts\nnonce\nmethod\nurl`，对端宣告 `body-sig` 能力时再追加请求体 SHA-256（`x-ct-body`）。

| 路由 | 方法 | 作用 | 授权要求 |
|:--|:--|:--|:--|
| `/v1/index` | GET | 节点信息与已发布摘要：`plugins`、`privatePlugins`、`experiments`、`staging`、`skills`、`privateSkills`，以及只给调用者的 `grants`。 | 只要签名 |
| `/v1/apply` | POST | 申请 `{name, version}`，返回 `{applyId, state, version}`。私有 / 实验 / 预装名单内或信任访客直接 `authorized`。 | 只要签名 |
| `/v1/redeem` | POST | 用 `{applyId, code}` 兑换已生成码的申请。 | 只要签名 |
| `/v1/receipt` | POST | 回报 `{name, version, state, nodeName}`；只收发布者发布过的包名（私有条目只收名单内）。 | 只要签名 |
| `/v1/plugins/:name/:version/manifest` | GET | 发布快照的文件清单。 | 签名 + `x-ct-apply` |
| `/v1/plugins/:name/:version/file?path=` | GET | 一个快照文件。 | 签名 + `x-ct-apply` |

`x-ct-apply` 必须属于调用者、包名版本匹配、状态为 `authorized` 且未过期；信任访客也放行。`privatePlugins` / `privateSkills` / `experiments` / `staging` 按调用者节点 ID 过滤。没发布或无权看的包返回 404。

### 面板路由（DSH web server）

都通过 `ctx.webServer.register` 注册，给本地 DSH 界面使用：

- 读取：`/plugintools/state`、`/overview`、`/candidates`、`/requests`、`/trust`、`/trust/avatar`、`/settings`、`/badge`、`/node`、`/settings/detect`。
- 插件：`/publish`、`/install`、`/bundle/enabled`、`/bundle/remove`、`/rename`、`/cache/cleanup`、`/badge/seen`。
- 审批 / 信任：`/requests/approve`、`/requests/reject`、`/outgoing/apply`、`/outgoing/redeem`、`/trust`（POST 加入 / 移除）。
- 技能：`/skill/publish`、`/skill/download`。
- 可选研发辅助：`/rnd/install|revert|promote|open`、`/dev/copy|from-trial|instance`、`/staging/publish|release|remove`、`/experiment/publish|install`。

### 工具

- `plugintools_nodes({ includePlugins?: boolean })`：列出对端节点，选择拉取时附带它们发布的插件、只发给你的私有插件、技能、私有技能与实验版。只读。
- `plugintools_plugin({ nodeId, name })`：返回一个已发布包的记录（也查实验版与私有条目）。只读。

### 配置解析顺序

1. 数据根：设了 `$DSH_PLUGINTOOLS_HOME` 就用它，否则 `~/.dsh/plugin-tools`。
2. `设置.json` 里的 author、ownDirs、rndDirs、showExperiments、devProfile 覆盖插件配置。
3. `cordis.patch.yml` 的配置覆盖代码默认值。
4. profile 目录：`DSH_PROFILE_DIR`；否则 `<DSH_HOME 或 ~/.dsh>/profiles/<DSH_PROFILE 或 desktop>`（需有 `package.json`）；再否则扫 profiles，找依赖 `dsh-plugin-tools` 的那个。

## 6. 写入模型

- **发布**：只有 `ownDirs` 里（且 origin 是 `own`，不是下载副本）的包可以正式发布。清单按 `package.json.files` 生成，没写 `files` 才扫整目录，跳过 `node_modules`、`.git`、`.DS_Store`、`.cache`、`.turbo`。上限：4000 个文件、单文件 16 MiB、总计 `maxPublishBytes`。文件先复制到临时目录，逐个回读校验，再改名为 `发布快照/<key>/<version>-<digest>`；同内容复用目录。`发布.json` 原子写入；每个包最多留三份快照。发布之后数据面只供快照字节，改源码只会显示漂移。
- **安装插件**：拉清单与文件到 `pluginCache` 下的 `.下载中` 目录，逐文件核对大小与 SHA-256；改名为最终缓存路径；检查 `package.json.dsh.bundle.patch`；有 `pluginManager.inspect` 就预检；`folder = 已有 folder 或包名短名`；把缓存复制到最终目标旁的临时目录；卸旧 bundle，旧安装副本挪进 `.plugintools-backup`，用 `installBundle(targetDir, { enabled: true })` 装入目标目录，再写安装记录与逐文件清单。失败时尽量恢复旧副本与原 spec。目标目录已存在且不是安装记录里的目录 → 409，绝不覆盖。
- **更新**走同一条安装路径，现有安装先备份。确认更新前会提示本地改动会被覆盖。
- **卸载 / 停用**：正规 bundle 调 `pluginManager.removeBundle` / `setBundleEnabled`；手工拷进来的 bundle 先停用再改名进备份目录。插件拒绝卸载自己。
- **本地状态原子写入**：身份 / 设置 / 发布 / 申请 / 信任 JSON 都先写临时文件再改名，权限 `0600`。日志是追加式 JSONL。`信任.json` 损坏时按空名单启动并给出警告。
- **技能下载**只写 `技能库/`，绝不改技能根。
- **可选研发写入**：`rnd` 安装把研发源码以链接方式装进 profile；实验版与预装版以 `dev:` / `stage:` 快照和名单保存。这些辅助只暴露 Host 路由，在四页签主面板里没有 Tab。

## 7. 降级与错误

| 情况 | 行为 |
|:--|:--|
| 数据端口被占 | 退回随机端口；广播与 `/v1/index` 带实际端口，对端下次拉清单时校正。 |
| `pluginManager` 不可用 | 仍下载并校验，返回 `manual: true`、缓存目录与预期安装目标；不偷偷安装。 |
| `webServer` 不可用 | 面板路由不注册；两个只读工具照常工作。 |
| 对端离线或拉索引失败 | 节点显示离线或附带错误；申请 / 下载返回可读错误。 |
| 快照缺失或损坏 | 文件请求返回 410 `snapshot-broken`；绝不退回读实时源码。 |
| 旧发布记录没有快照 | 只有当前源码仍与记录清单一致时启动才补建快照；否则要人重新发布。 |
| 没装 `dsh-whale-link` 或好友文件损坏 | `readWhaleFriends()` 返回 `available: false`；信任页只是没有好友候选，审批与信任照常。 |
| `信任.json` 损坏 | 按空名单处理并给出明确警告；`信任.log` 仍可查历史变更。 |
| 下载途中被取消信任 | 下一次请求 403；临时下载目录被清掉，条目标为过期。 |
| 技能根不存在 | 技能页为空并提示检查 `skillRoot`；插件流程不受影响。 |
| `SKILL.md` 没写版本 | 发布弹层要求填 `major.minor.patch`；不填不发布。 |
| 技能同名 | 第二个领域标为标识冲突，不能发布。 |
| Windows 非法文件名 | 发布后警告，不阻断。 |
| 目录 / 名称冲突 | 统一安装目标已存在且无安装记录 → 409；profile 里已是真实目录而不是受管链接 → 409。 |
| 发布或安装来源损坏 | 按操作报错，其它操作继续。 |
| DSH 返回 `restart-required` | 提示用户重启 DSH；不强制重启。 |

## 8. 安全与隐私

- **身份与签名**：每个节点一把 Ed25519；ID 由公钥派生。所有数据面请求都要签名，声明的 ID 与公钥不符即拒绝。时间窗 120 秒，nonce 缓存五分钟以削弱重放。两端都支持时把请求体哈希纳入签名，拆掉该头不能把已签名的请求体降级。 
- **审批码**：32 个符号里取 6 位；有效期 10 分钟；一条申请最多试 10 次；兑换成功后授权 30 分钟。码绑定节点 + 包，不绑版本。码由人经其他渠道（例如 `dsh-whale-link`）转交，本插件不代发消息。
- **信任访客**：按节点、单向、只存在本机。信任一个节点就是允许它请求这个发布者的所有包（含以后新发的），直到取消；取消会立刻让仍有效的授权过期。界面上的加入与取消都需确认。
- **私有分发**：私有是按节点 ID 划的可见性与授权边界，不是加密。索引不把私有条目给名单外的人，无权请求返回 404，避免泄漏存在。传输中的文件只靠局域网与签名协议保护。
- **路径与大小安全**：清单路径必须落在目标目录内（`isInside`、`safeSegment`），文件数与大小有上限，读快照时复核大小与哈希。下载的包必须声明 `dsh.bundle.patch`，安装目录名限制在安全字符集。
- **头像路由**：只放行 PNG/JPEG/WebP/GIF data URL，单张不超过 4 MiB；拒绝 SVG / HTML；找不到返回 404，不回显任意内容。头像按需拉取，不撑大轮询响应。
- **人在环内**：没有任何 Agent 工具能安装、卸载、发布、审批或下载。面板路由由本地 DSH Web 服务提供；最终装入的插件代码在 Host 内无沙箱运行，所以安装始终是人的动作。
- **本地数据**：身份私钥与状态文件以 `0600` 写入，目录尽量用 `0700` 创建。磁盘上是明文。插件本身不附带任何用户数据，也不向外部服务发送遥测。`访问.log` 只记失败或敏感的数据面请求，用于排查。
- **可选桥接的隐私**：读取 `dsh-whale-link` 好友是只读的。好友密钥与本插件节点密钥不同，绑定由人手工完成。缺文件不算错误。

## 9. 成本

- **Agent 上下文**：恰好两个 Host 工具，名称、说明与参数 schema 序列化后合计约 730 个字符。不往 system prompt、技能或记忆里注入任何内容。
- **界面**：一个带角标的左栏入口、一个四页签主面板、一个右栏两页的页签。`client.js` 约 238 KB 未压缩源码；`index.js` 约 226 KB。
- **依赖**：除 Node.js 与 DeepSeek Harness 之外没有依赖。
- **运行**：每秒一次 UDP 广播（可配）、一个 HTTP 监听；面板 / 右栏打开时每 5 秒轮询一次、角标每 20 秒一次。传输会在磁盘上复制快照字节；每个已发布包最多保留三份快照，另有下载缓存、清单、回执与日志。缓存清理按需删除旧版本。

## 10. 已知限制

- 只支持 IPv4 局域网；不做中继、NAT 穿透或跨网段。
- 发布是字节快照，不监听源码变化；改了要重新发布才会分发。
- 每个包最多三份快照，没有回滚到旧快照的界面。
- 插件包与技能文档都不做依赖闭包。
- 版本只比 `major.minor.patch`，忽略 prerelease 与 build metadata。
- 更新会覆盖已安装副本（先备份）；旧下载缓存版本不自动清理。
- 同名包取来源节点上版本最高的那个；不跨发布者比较内容哈希。
- 审批码由人线下转交。
- 信任只在本机、单向、按节点，覆盖该节点以后的所有包直到撤销。
- `dsh-whale-link` 好友由人手工绑定；好友节点身份变了要重绑。
- 技能只下载不安装，挪走之后不再跟踪；技能文档里的外链不随包走。
- 技能版本存在发布记录里；建议写进 `SKILL.md` 但不强制。
- 安装回执是尽力而为：发布者离线时这次回执丢失；绕过本插件卸载不会回报。
- 安装后核对先看外表指纹（路径、大小、修改时间）再算哈希；同一毫秒内同大小的修改可能等下一次变化才被发现。
- 可选研发 / 实验版 / 预装版辅助只在 Host 路由此，不在四页签主面板里。
- 客户端自检用极简 React 桩，不代表真实浏览器布局。截图待补，README 不引用任何截图。

## 11. 验收要点

- `node --check` 对 `index.js`、`client.js`、每个 `lib/*.js` 与 `自检/*.mjs` 全部通过。
- `node 自检/协议.mjs` 35 项全过：公开包名 / 版本、patch 与 exports、协议 / 哈希 / 签名、快照、核对、信任、鲸联好友桥、技能与安装位。
- `node 自检/冒烟.mjs` 通过：临时 HOME 下用假 manager/server 跑起 Host；overview/settings/requests/trust 有响应；插件与技能的公开 / 私有发布、审批、信任短路与撤销、安装 / 卸载回执都走通；研发 / 实验 / 预装路径拒绝名单外的人。
- `node 自检/客户端.mjs` 通过：右栏两页与四页签主面板用代表性数据渲染，包括私有发布、安装清单、空态与行内确认。
- `node 自检/线上.mjs <url>` 可用于已部署实例，比对运行版本与源码版本。
- 隐私词扫描与包名 / 版本检查干净：`dsh-plugin-tools` / `0.1.0`。
- Git 历史只有一个初始提交，工作区干净；截图待补。
