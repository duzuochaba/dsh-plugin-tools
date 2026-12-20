# Design — dsh-plugin-tools

English | [中文](DESIGN.zh.md)

Version 0.1.0. This document describes the behaviour implemented by `index.js`, `client.js` and `lib/`.

## 1. Goals

- Let DSH nodes on the same IPv4 LAN discover each other and exchange plugin packages and skill domains without a cloud service.
- Publish only immutable, content-addressed snapshots, so later edits to a source tree cannot corrupt an in-flight download.
- Keep installation human-controlled: an approval code or an explicit trust decision is required, and plugins are installed through DSH's `pluginManager`.
- Make every transfer verifiable file by file, and make post-install local modifications visible without blocking them.
- Fail softly: missing optional plugins, an occupied port, an offline peer or a damaged state file must leave the core workflow usable and explain what happened.

## 2. Entry points and seats

### Host (`index.js`)

- Exports `inject = ['tools']` and `apply(ctx, config)`.
- Registers two read-only tools through `ctx.tools.register`: `plugintools_nodes` and `plugintools_plugin`.
- Optionally obtains `pluginManager` and `webServer` through `ctx.inject([...])`.
- Starts a signed HTTP data plane (`dataPort`, default 47842) and a UDP discovery beacon (`discoveryPort`, default 47841).
- Registers panel HTTP routes under `/plugintools/...` on `ctx.webServer`.
- Identity, publication records, requests, trust, caches and logs live under the data root: `$DSH_PLUGINTOOLS_HOME` or `~/.dsh/plugin-tools`.

### Client (`client.js`)

- Loaded through `window.__ModuleLoader__.load({ id: 'dsh-plugin-tools', ... })`.
- `inject: ['slots', 'locale', 'sidebarRightTabs']`; locale namespace `plugintools`; Chinese and English strings are bundled.
- Seats:
  - left rail entry: `sidebar.panellist` (id `plugintools`, order 8, badge enabled);
  - main panel: `main` (key `plugintools`);
  - right-sidebar tab registration: `sidebarRightTabs.register` (id `plugintools`, priority `extension`, plus a guide entry);
  - right-sidebar pane: `sidebar.right.pane.tab` (key `plugintools`).

## 3. UI and interaction

### Main panel

- Header: product name, online node count, node name with rename action, settings button, refresh button.
- Four tabs: **Plugins / Skills / Approvals / Trust**. Approvals shows a count badge for pending or coded requests; Trust shows the number of trusted guests.
- Above the tabs, warning bars appear for a network error, an instance warning, a corrupt trust file, or drifted publications.

**Plugins tab** — three columns:

1. **Installed**: bundles from this profile, grouped into local source (`own`), downloaded/installed (`plugintools`), and other, with development copies shown as `dev`. Each row can be filtered by text or by “update available only”. Rows expose title/package/author/version, entry badges, update status, local-edit markers, enable/disable, uninstall and, for local source, publish.
2. **Published**: your snapshots with title, version, visibility, recipient count, install count, per-terminal receipt list, drift warning and unpublish action.
3. **Available on LAN**: packages offered by peers that you do not have, or that have a higher version. Public packages go through request → code → redeem → install; private entries addressed to you are auto-authorized when you click install/update. The transfer progress is shown while downloading.

The publish dialog selects public or private visibility, lets you pick recipients from trusted guests, online nodes and recent requesters (or type node IDs), and confirms the snapshot publication. Private publication requires at least one recipient.

**Skills tab** — local domains that can be published (version from `SKILL.md` frontmatter or entered in the dialog), your published skills, downloaded library copies with update hints, and skill domains available from peers. Publishing opens a visibility dialog identical to plugins. Download never installs.

**Approvals tab** — incoming requests grouped by node, with a pending/all filter. Each group shows node name, online state, last activity and each request's kind (plugin/skill), readable title, state, code when generated, expiry, last redeem result and last download error. Actions: generate code, reject, copy code, promote the requester to a trusted guest. An empty state names the next step rather than showing a bare “no data”.

**Trust tab** — trusted guest list (name, node ID suffix, source, online state, last use, added time, friend binding), candidate nodes to bind, and local `dsh-whale-link` friends. Actions: bind a friend to a node and trust it, unbind a friend without removing trust, add/remove a manual node ID, cancel trust inline with confirmation.

**Settings dialog** — shows data dir, profile dir, platform, node name, author, publish directories (one per line, with missing-directory warnings), optional development directories, experiments switch, development profile, DSH CLI path, cache version count and size, and a cleanup action for old cache versions. It can re-detect existing publish directories. Saved values override the plugin configuration.

### Right sidebar

The **鲸工** pane has two compact pages:

- **Approvals**: same pending data as the main Approvals tab, suitable for generating a code while chatting. Includes a link/prompt to open the main panel when needed.
- **Trust**: one headline number (“N trusted, M online, K friends”), a compact list (at most eight rows in the scroll area), friend avatar or initial, node suffix, last use, inline trust removal, and a hint when some friends are not bound yet.

The pane polls `/plugintools/requests` every 5 seconds while visible. The main panel polls overview/requests on a similar cadence, switching to a faster cadence during transfers. The left-rail icon polls `/plugintools/badge` every 20 seconds; opening the panel marks available/update items as seen.

## 4. Data model

- **Node**: `id = "YX" + first 4 bytes of SHA-256(SPKI public key)`, uppercased hex. Identity is an Ed25519 key pair stored in `身份.json`; renaming changes only the display name. The first name comes from `displayName` or the host name.
- **Publication entry**: package name or skill key, version, kind, channel, `visibility` (`public` / `private`), `recipients`, file manifest `{path,size,sha256}`, `totalBytes`, snapshot directory, title/summary, author, timestamp. A missing `visibility` on an old record is treated as public. `publishDrift()` compares the current source manifest with the recorded one.
- **Skill key**: `skill:<name>`; the name comes from `SKILL.md` frontmatter. Skills use the same snapshot/authorization chain as plugins but a separate index array.
- **Request**: one record per node + package, stored in `申请.json` with `incoming` and `outgoing` maps. States: `pending → coded → authorized`, with terminal/expired states `expired` and `rejected`, plus recipient/trust short-circuit to `authorized`. The record keeps the code (shown to the publisher), expiry times, attempt count, `lastRedeem` and `lastDownload`.
- **Trusted guest**: `{ nodeId, name, source, friendId, friendName, addedAt, lastUsedAt }` in `信任.json`. `source` is `approval`, `friend` or `manual`. `信任.log` is append-only.
- **Install record**: one JSON line per install in `安装记录.jsonl`: package, version, source node, final directory, folder, cache directory, channel, replaced spec, application result, publisher/author, manifest file. `安装清单/<name>@<version>@<node>.json` stores the per-file manifest; `核对缓存.json` caches verification results by directory fingerprint.
- **Receipt**: one JSON line in `安装回执.jsonl` on the publisher: package, version, state (`installed` / `removed`), reporting node, time. The panel aggregates the latest receipt per terminal.
- **Experiment and staging keys**: `dev:<package>` for experiments and `stage:<package>` for staging. They are restricted to named recipients and use the same signed download path.

## 5. Data and interfaces

### Files under the data root

```
~/.dsh/plugin-tools/
├── 身份.json, 发布.json, 申请.json, 信任.json, 别名.json, 设置.json
├── 停用.json, 提醒.json, 实例.json, 核对缓存.json
├── 信任.log, 访问.log
├── 安装记录.jsonl, 安装回执.jsonl, 技能记录.jsonl
├── 插件库/<node>/<package>/<version>/        download cache
├── 技能库/<node>/<name>/<version>/           downloaded skill library
├── 发布快照/<key>/<version>-<digest>/        immutable snapshot bytes
└── 安装清单/                                  per-install manifests
```

Defaults outside the data root: `~/.dsh/plugins` (install root, `installDir` and `ownDirs`), `~/.dsh/skills` (`skillRoot`). Each install goes to `installDir/<short package name>`; dev and staging installs go to `installDir/.试装/<folder>`. Previous copies and removals are kept under `installDir/.plugintools-backup/`.

### Signed data plane (other nodes)

Every request carries `x-ct-id`, `x-ct-pub`, `x-ct-ts`, `x-ct-nonce`, `x-ct-sig`; the signature payload is `id\nts\nnonce\nmethod\nurl`, optionally followed by the SHA-256 of the request body (`x-ct-body`) when the peer advertises `body-sig`.

| Route | Method | Purpose | Authorization |
|:--|:--|:--|:--|
| `/v1/index` | GET | Node info and published plugin/skill summaries: `plugins`, `privatePlugins`, `experiments`, `staging`, `skills`, `privateSkills`, plus `grants` for the caller. | Signature only |
| `/v1/apply` | POST | Request `{name, version}`; returns `{applyId, state, version}`. Recipients of a private/experiment/staging entry and trusted guests go straight to `authorized`. | Signature only |
| `/v1/redeem` | POST | Redeem `{applyId, code}` for a coded request. | Signature only |
| `/v1/receipt` | POST | Report `{name, version, state, nodeName}`; only accepted for names the publisher published (and recipients for private entries). | Signature only |
| `/v1/plugins/:name/:version/manifest` | GET | File manifest of the published snapshot. | Signature + `x-ct-apply` |
| `/v1/plugins/:name/:version/file?path=` | GET | One snapshot file. | Signature + `x-ct-apply` |

`x-ct-apply` must belong to the caller, match package and version, be `authorized`, and be unexpired; a trusted caller is also allowed. `privatePlugins` / `privateSkills` / `experiments` / `staging` are filtered to the caller's node ID. Unknown or unauthorized packages answer 404.

### Panel routes (DSH web server)

All routes are registered through `ctx.webServer.register` and are intended for the local DSH UI:

- Read: `/plugintools/state`, `/overview`, `/candidates`, `/requests`, `/trust`, `/trust/avatar`, `/settings`, `/badge`, `/node`, `/settings/detect`.
- Plugins: `/publish`, `/install`, `/bundle/enabled`, `/bundle/remove`, `/rename`, `/cache/cleanup`, `/badge/seen`.
- Approvals/trust: `/requests/approve`, `/requests/reject`, `/outgoing/apply`, `/outgoing/redeem`, `/trust` (POST add/remove).
- Skills: `/skill/publish`, `/skill/download`.
- Optional R&D helpers: `/rnd/install|revert|promote|open`, `/dev/copy|from-trial|instance`, `/staging/publish|release|remove`, `/experiment/publish|install`.

### Tools

- `plugintools_nodes({ includePlugins?: boolean })`: lists peers and, when requested, their published plugins, private plugins visible to you, skills, private skills and experiments. Read-only.
- `plugintools_plugin({ nodeId, name })`: returns one published package record (also searches experiments and private entries). Read-only.

### Configuration resolution

1. Data root: `$DSH_PLUGINTOOLS_HOME` if set, else `~/.dsh/plugin-tools`.
2. `设置.json` values for author, ownDirs, rndDirs, showExperiments, devProfile override plugin config.
3. `cordis.patch.yml` config overrides code defaults.
4. Profile directory: `DSH_PROFILE_DIR`, else `<DSH_HOME or ~/.dsh>/profiles/<DSH_PROFILE or desktop>` if it has a `package.json`; otherwise scan profiles for one depending on `dsh-plugin-tools`.

## 6. Write model

- **Publishing**: only packages in `ownDirs` (and packages of origin `own`, not downloaded copies) can be published formally. The manifest is built from `package.json.files` when present, otherwise the whole directory, skipping `node_modules`, `.git`, `.DS_Store`, `.cache`, `.turbo`. Limits: 4000 files, 16 MiB per file, `maxPublishBytes` total. Files are copied to a temporary directory, verified by read-back, and renamed to `发布快照/<key>/<version>-<digest>`; identical content reuses the directory. `发布.json` is written atomically; up to three snapshots per package are kept. After publishing, the data plane serves only snapshot bytes. Editing the source only marks drift.
- **Installing a plugin**: download the manifest and files into a `.下载中` directory under `pluginCache`, checking size and SHA-256 per file; rename to the final cache path; verify `package.json.dsh.bundle.patch`; call `pluginManager.inspect` when available; choose `folder = previous folder or short package name`; copy the cache to a staging directory beside the final target; remove the old bundle, move the old install copy to `.plugintools-backup`, install the target directory with `installBundle(targetDir, { enabled: true })`, then write install records and a per-file manifest. Failures restore the previous copy and spec where possible. A target directory not owned by an install record causes 409 and is never overwritten.
- **Updating** uses the same install path; an existing install is backed up first. Local modifications are reported before the confirmation and are overwritten by the update.
- **Uninstall / disable**: regular bundles call `pluginManager.removeBundle` / `setBundleEnabled`; manually copied bundles are disabled and renamed into the backup directory. The plugin refuses to remove itself.
- **Atomic local state**: identity/settings/published/requests/trust JSON files are written via a temporary file and rename, with mode `0600`. Logs are append-only JSONL. A damaged `信任.json` starts as an empty list and surfaces a warning.
- **Skill download** writes only to `技能库/`; it never modifies the skill root.
- **Optional R&D writes**: `rnd` installation links a development source into the profile; experiments and staging are stored as `dev:` / `stage:` snapshots with recipient lists. These helpers are reachable through Host routes but have no tab in the four-tab main panel.

## 7. Degradation and errors

| Condition | Behaviour |
|:--|:--|
| Data port occupied | Falls back to an ephemeral port; beacons and `/v1/index` carry the actual port and peers correct it on the next fetch. |
| `pluginManager` unavailable | Download and verify still happen; result is `manual: true` with the cache directory and the intended install target; nothing is silently installed. |
| `webServer` unavailable | Panel routes are not registered; the two read-only tools still work. |
| Peer offline or index request fails | Node shown offline or an error is attached; apply/download returns a readable error. |
| Snapshot missing or corrupted | File request returns 410 `snapshot-broken`; the live source is never served instead. |
| Old publication without snapshot | Snapshot is rebuilt at startup only if the current source still matches the recorded manifest; otherwise the entry needs republishing. |
| `dsh-whale-link` missing or friend file corrupt | `readWhaleFriends()` returns `available: false`; the Trust tab simply has no friend candidates. Approvals and trust still work. |
| Corrupt `信任.json` | Treated as an empty list with an explicit warning; `信任.log` still shows past changes. |
| Trust revoked during a download | The next request gets 403; the temporary download directory is removed and the entry returns to an expired state. |
| Skill root missing | Skills tab is empty with a hint to check `skillRoot`; plugin flows are unaffected. |
| Missing version in `SKILL.md` | The publish dialog requires a `major.minor.patch` version; publishing is refused without one. |
| Duplicate skill names | The second domain is marked as a name conflict and cannot be published. |
| Windows-illegal file names | Warning after publish; not blocking. |
| Folder/name conflict | Unified install target already exists without an install record → 409; profile is a real directory rather than a managed link → 409. |
| Damaged publication or install sources | Errors are reported per operation; other operations continue. |
| `restart-required` from DSH | The user is told to restart DSH; no forced restart. |

## 8. Security and privacy

- **Identity and signatures**: Ed25519 per node; ID derived from the public key. Every data-plane request is signed; a claimed ID that does not match the public key is rejected. Timestamp window is 120 seconds and nonces are cached for five minutes to blunt replay. When both sides support it the body hash is part of the signature, so removing the header cannot downgrade a signed body.
- **Approval codes**: six characters from a 32-symbol alphabet; ten-minute validity; at most ten attempts per request; a successful redeem grants authorization for 30 minutes. Codes are bound to node + package, not to a version. A code is delivered by a person (for example through `dsh-whale-link` or another channel); this plugin does not send messages.
- **Trusted guests**: per node, one-way, stored locally. Trusting a node authorizes all of that node's future requests for this publisher's packages until removal; removal expires live grants immediately. The UI requires confirmation for adding and removing trust.
- **Private distribution**: private is a visibility and authorization boundary by node ID, not encryption. Indexes omit private entries for non-recipients and return 404 on unauthorized requests, avoiding existence leaks. Files in transit are protected only by the LAN and the signed request protocol.
- **Path and size safety**: manifest paths are validated to stay inside the target directory (`isInside`, `safeSegment`), file counts and sizes are bounded, and snapshot reads re-check size and hash. Downloaded packages must declare `dsh.bundle.patch`. Folder names are restricted to a safe character set.
- **Avatar route**: only PNG/JPEG/WebP/GIF data URLs up to 4 MiB are served; SVG/HTML are rejected; the route returns 404 instead of reflecting arbitrary content. Avatars are fetched on demand to keep polling responses small.
- **Human-in-the-loop**: no agent tool can install, uninstall, publish, approve or download. Panel routes are served by the local DSH web server; plugin code that is eventually installed runs unsandboxed in the Host, which is why installation stays a human action.
- **Local data**: identity private keys and state files are written with mode `0600` in a directory created with mode `0700` where possible. Data is plain text on disk. The plugin ships no user data and does not send telemetry to any external service. `访问.log` records only failed or sensitive data-plane requests for troubleshooting.
- **Optional bridge privacy**: reading `dsh-whale-link` friends is read-only. Friend keys and this plugin's node keys are different, so binding is manual. A missing file is not an error.

## 9. Cost

- **Agent context**: exactly two Host tools. Serialized tool name, description and parameter schema total about 730 characters. Nothing is injected into system prompts, skills or memory.
- **UI surface**: one sidebar entry with badge, one four-tab main panel, one right-sidebar tab with two pages. `client.js` is about 238 KB of unminified source; `index.js` is about 226 KB.
- **Dependencies**: none beyond Node.js and DeepSeek Harness.
- **Runtime**: UDP beacon every second (configurable), one HTTP listener, panel/right-pane polling every five seconds while open, badge polling every twenty seconds. Transfers duplicate snapshot bytes on disk; up to three snapshots per published package are kept, plus download cache, manifests, receipts and logs. Cache cleanup removes old versions on demand.

## 10. Known limitations

- IPv4 LAN only; no relay, NAT traversal or cross-subnet transport.
- Publication is a byte snapshot. Source changes are not watched; republish to distribute them.
- At most three snapshots per package; there is no UI to roll back to an older snapshot.
- No dependency closure for plugin packages or skill documents.
- Version comparison uses `major.minor.patch` only, ignoring prerelease and build metadata.
- Updating overwrites the installed copy (with a backup). Old download-cache versions are not removed automatically.
- Same-name packages: the highest version found on a source node wins; content hashes are not compared across publishers.
- The approval code is delivered out of band by a human.
- Trust is local, one-way and by node; it covers all future packages of that node until revoked.
- `dsh-whale-link` friend binding is manual and must be redone if the friend's node identity changes.
- Skills are downloaded, not installed or tracked once moved; external links in skill documents are not bundled.
- Skill version is stored in the publication record; writing it in `SKILL.md` is recommended but not enforced.
- Install receipts are best-effort: offline publishers miss a receipt, and uninstalls done outside this plugin are not reported.
- Local-edit verification is a quick fingerprint (path, size, mtime) followed by hashes; two same-size edits within the same millisecond could be missed until another change triggers re-hashing.
- Optional R&D/experiment/staging helpers are Host-only and outside the four-tab main UI.
- Client self-checks use a minimal React stub; they do not prove real browser layout. Screenshots are pending and are not referenced by the READMEs.

## 11. Acceptance points

- `node --check` passes for `index.js`, `client.js`, every `lib/*.js` and every `自检/*.mjs`.
- `node 自检/协议.mjs` passes all 35 checks: public name/version, patch and exports, protocol/hashing/signing, snapshots, verification, trust, whale-link bridge, skills and install layout.
- `node 自检/冒烟.mjs` passes: Host boots with a fake manager/server in a temporary HOME; overview/settings/requests/trust respond; public and private plugin and skill publication work; approvals, trust shortcut and revocation work; install/uninstall receipts are recorded; R&D/experiment/staging paths reject unauthorized recipients.
- `node 自检/客户端.mjs` passes: the right-sidebar pages and four-tab main panel render with representative data, including private publishes, install lists, empty states and inline confirmation.
- `node 自检/线上.mjs <url>` is available for a deployed instance and matches the running version with the source version.
- Private-term scan and package name/version grep are clean: `dsh-plugin-tools` / `0.1.0`.
- Git history is a single initial commit; working tree clean; screenshots to be added later.
