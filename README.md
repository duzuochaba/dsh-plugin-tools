# dsh-plugin-tools

English | [中文](README.zh.md)

**Plugin Tools (鲸工)** distributes DeepSeek Harness plugins and skill domains between DSH nodes on the same LAN. Each node announces itself, publishes immutable snapshots of local plugin packages or skill domains (publicly or to a named list of nodes), and approves download requests with a six-digit code or a trust relationship. Recipients download over a signed HTTP data plane, verify every file with SHA-256, install plugins through DSH's plugin manager, and keep skill downloads in a separate library for manual placement.

**What it saves you:** no more zip files, chat transfers and manual version chasing just to get a plugin or skill from one workstation to another on your LAN.

## Install

```sh
dsh plugin --profile desktop add github:duzuochaba/dsh-plugin-tools
```

Requires DeepSeek Harness with client plugin support (`engines.dsh`: `^0.3.0-rc.4`). The package has no third-party npm dependencies. After installing, restart or reload DSH and open **鲸工** from the left sidebar.

## What it does

### Plugins

- **Installed / Published / Available on LAN**: the Plugins tab has three columns. Installed bundles are grouped by where they came from; Published lists your snapshots with visibility, recipient count and install receipts; Available lists what peers currently offer.
- **Snapshot publishing**: packages under your `ownDirs` can be published. Only files selected by `package.json` `files` (or the whole directory when `files` is absent) go into an immutable snapshot. Later local edits are shown as drift and require publishing again; already published bytes do not change.
- **Public or private**: a published entry is visible to every node on the LAN, or only to up to 50 named node IDs. Private entries are returned only in the index of a recipient; everyone else gets the same 404 as for an unknown package. The list is re-evaluated at request time, so removing a node cuts off its next request.
- **Approval**: a request is per person (node) and per package. The publisher generates a six-digit code; the requester redeems it. Codes are valid for 10 minutes, allow 10 attempts, and an authorization is valid for 30 minutes. A code is bound to the package, not to a version.
- **Trusted guests**: a trusted node skips the code for all of the publisher's packages. The authorization window is 7 days and is refreshed whenever it applies. Removing trust immediately expires its live grants.
- **Download, verify, install**: the recipient downloads into the plugin cache, checks every file's size and SHA-256, copies the result to `~/.dsh/plugins/<folder>` and asks DSH's `pluginManager` to install/enable it. Existing local source directories are never overwritten. Updates appear when the source node publishes a higher `major.minor.patch` version.
- **Disable, enable, uninstall**: regular bundles go through `pluginManager`; manually copied bundles are disabled and moved to a recoverable backup directory. Updates back up the previous install copy.
- **Install integrity**: after a successful install a per-file manifest is recorded. Opening the panel compares the live directory with that manifest, reports added/removed/modified files as “modified locally”, and caches the result. It flags changes but never blocks edits or treats a downloaded copy as your own source.
- **Install receipts**: install and uninstall events are reported back to the publisher on a best-effort basis so the Published column can show which terminals have which version.

### Skill domains

- **Publish a domain**: with `skillRoot` (default `~/.dsh/skills`), each direct child that contains `SKILL.md` is a skill domain. Publishing snapshots the whole directory. The version comes from `SKILL.md` frontmatter or is entered in the publish dialog; visibility is public or private, like plugins.
- **Download only, never install**: downloaded skills go to `~/.dsh/plugin-tools/技能库/<node>/<name>/<version>/`. They are not written into `~/.dsh/skills`; you decide when to move a copy there. Moving a skill is outside the plugin's tracking, so the library copy is what gets updated.

### Approvals, trust and the right sidebar

- **Approvals tab**: requests are grouped by node (one person), newest activity first. You can generate a code, reject a request, see the last redeem result, and turn a requester into a trusted guest.
- **Trust tab**: lists trusted guests and (when the separate `dsh-whale-link` plugin is installed and has local friends) its friends, read from `~/.dsh/whale-link/好友.json` or `$DSH_WHALELINK_HOME/好友.json`. The two plugins use different Ed25519 keys, so they cannot identify each other automatically; you bind a friend to a node by hand on this tab. Friend avatars are served by a separate route and never inflate the polling JSON.
- **Right sidebar**: the **鲸工** pane has two compact pages, Approvals and Trust, and polls every 5 seconds while open. The left-sidebar icon polls a badge every 20 seconds for pending approvals, new publications and available updates.
- **Settings**: node renaming, author name, publish directories, optional development directories, the experiments switch, development profile, and plugin-cache usage with an old-version cleanup action. Values saved in `设置.json` take precedence over `cordis.patch.yml`.

### Agent tools (read-only)

Two Host tools are registered:

- `plugintools_nodes` — list DSH nodes that have 鲸工 on the LAN and, optionally, what each offers: plugins, private plugins addressed to you, skill domains and experiments.
- `plugintools_plugin` — read the details of one published package on a node.

Both tools are strictly read-only. They cannot request, approve, download, publish, uninstall or install anything. Installation always needs a person to confirm in the panel.

## Configuration

The default `cordis.patch.yml` uses neutral paths:

```yaml
- insert:
    - id: plugintools
      name: 'dsh-plugin-tools'
      config:
        displayName: ''
        author: ''
        ownDirs:
          - '~/.dsh/plugins'
        showExperiments: true
        dshCli: ''
        discoveryPort: 47841
        dataPort: 47842
        beaconMs: 1000
        offlineMs: 180000
        maxPublishBytes: 67108864
        pluginCache: '~/.dsh/plugin-tools/插件库'
        installDir: '~/.dsh/plugins'
        skillRoot: '~/.dsh/skills'
```

| Option | Default | Meaning |
|:--|:--|:--|
| `displayName` | host name | Node display name used when an identity is first created. |
| `author` | node name / host name | Fallback author for published entries whose own `package.json` has no author. |
| `ownDirs` | `['~/.dsh/plugins']` | Only packages inside these directories are eligible for formal publication. |
| `installDir` | `~/.dsh/plugins` | Sole install root for plugin packages downloaded from peers. |
| `pluginCache` | `~/.dsh/plugin-tools/插件库` | Download cache; safe to prune old versions. |
| `skillRoot` | `~/.dsh/skills` | Root whose direct child domains (`<domain>/SKILL.md`) can be published. |
| `rndDirs` | `[]` | Optional development directories. Present only for the Host-side R&D helpers; not exposed as a main-panel tab. |
| `showExperiments` | `true` | Whether this node accepts experiment entries addressed to it. |
| `devProfile` | `rnd` | DSH profile used by the optional development-instance helper. |
| `dshCli` | empty (looks in `~/.local/bin`, then `PATH`) | Optional explicit path to the DSH CLI. |
| `discoveryPort` | `47841` | UDP port for LAN discovery. |
| `dataPort` | `47842` | TCP port for the signed data plane; falls back to an ephemeral port if busy. |
| `beaconMs` | `1000` | Discovery beacon interval (500–30000). |
| `offlineMs` | `180000` | A node silent for this long is shown offline. |
| `maxPublishBytes` | `67108864` (64 MiB) | Largest snapshot; per-file limit is 16 MiB and the manifest limit is 4000 files. |

Environment variable `DSH_PLUGINTOOLS_HOME` overrides the data root (`~/.dsh/plugin-tools`). All paths accept `~`.

## Data locations

By default everything this plugin owns lives in `~/.dsh/plugin-tools/`:

- `身份.json` — Ed25519 node identity (private key; written with mode `0600`).
- `发布.json`, `发布快照/` — publication records and immutable snapshot bytes.
- `申请.json`, `信任.json`, `信任.log` — requests/grants, trusted guests, trust audit trail.
- `安装记录.jsonl`, `安装清单/`, `安装回执.jsonl`, `核对缓存.json` — install history, per-file manifests, receipts and the verification cache.
- `插件库/` — downloaded plugin cache. `技能库/`, `技能记录.jsonl` — downloaded skill copies and history.
- `设置.json`, `别名.json`, `停用.json`, `提醒.json`, `实例.json` — local settings and small state files.
- `访问.log` — failed or sensitive data-plane requests, for troubleshooting.

The install root is separate: `~/.dsh/plugins/` by default (temporary `.试装/` and backup `.plugintools-backup/` directories live under it). The skill source root is `~/.dsh/skills` by default. You can move all of these in the configuration.

## Permissions and boundaries

- **LAN only**: discovery uses IPv4 UDP broadcasts; the data plane listens on `0.0.0.0:<dataPort>` and is reachable by other LAN hosts. There is no cloud service, relay, NAT traversal or cross-subnet transport.
- **Signed requests**: every data-plane request carries the node ID, public key, timestamp, nonce and Ed25519 signature. Requests also sign the body hash when both sides advertise that capability. Replay protection is a 120-second time window plus a five-minute nonce cache.
- **Private means visibility, not encryption**: private entries are only listed and served to recipient node IDs, but files and local data are not encrypted at rest or in transit beyond the signed protocol.
- **Human-controlled installation**: management actions use DSH's local panel routes; the two agent tools cannot install or publish. Plugin code loaded from a snapshot runs inside the Host with no sandbox, which is why installation is never delegated to an agent.
- **Trust is per node and one-way**: trusting B lets B install everything A publishes, including future packages, until revoked. It does not make A trusted by B.
- **No dependency closure**: only the declared package files are transferred. Third-party npm dependencies must already be resolvable on the recipient; skills that link to external knowledge directories need those directories separately.
- **Skill boundary**: skills are downloaded to a library and never written into a skill root by this plugin.
- **Optional R&D endpoints**: the Host also implements `rnd`, `dev`, `experiment` and `staging` routes behind explicit configuration for development workflows. They are not part of the four-tab main panel, and `rndDirs` is empty by default.
- **`dsh-whale-link` is optional**: if it is missing, the friend list is simply empty (`available: false`); approvals, codes and trust still work by node.

## Cost

- **Tools**: 2 Host tools. Their serialized name, description and parameter schema total about 730 characters. No system-prompt, memory, skill or instruction text is injected.
- **UI surface**: one left-sidebar entry with a badge, one main panel (four tabs) and one right-sidebar tab (two pages). The client bundle is plain JavaScript loaded by the Host's React.
- **Dependencies**: none beyond Node.js and DSH itself.
- **Runtime and disk**: one UDP beacon per second, one HTTP listener, a 5-second poll while the panel is open and a 20-second badge poll; up to three publication snapshots per package, plus manifests and logs.

## Self-checks

```sh
node 自检/协议.mjs       # pure functions, manifest/version checks, snapshots, verification, trust, whale-link bridge
node 自检/冒烟.mjs       # boots the Host with a fake manager/server in a temporary HOME; end-to-end approve → download → install paths
node 自检/客户端.mjs     # renders the right-sidebar and main-panel components with a minimal React stub
node 自检/线上.mjs http://127.0.0.1:<port>   # optional: check a running DSH where this plugin is loaded
```

The first three exit `0` on success. The last one compares the running version with the source version and checks the main endpoints; run it with the base URL of your running DSH web instance.

## Documentation

- [Design (English)](docs/DESIGN.md)
- [设计（中文）](docs/DESIGN.zh.md)
- [中文 README](README.zh.md)

## License

MIT © 2026 duzuochaba
