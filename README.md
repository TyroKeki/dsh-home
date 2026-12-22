# DSH 之家（@local/dsh-home）

一个 DeepSeek Harness（DSH）插件：**由你开关，是否让其它 agent 把 DSH 当作「家」**——读得到这台机器上的 DSH 装了哪些插件、暴露了哪些工具 / 技能 / 命令 / MCP 服务器、还能装哪些官方插件，以及怎样扩展 DSH。

它同时照顾两类「其它 agent」：

- **DSH 里的其它 agent**：打开后自动获得一个只读工具 `dsh_home` 和一行精简的运行时提示；不用翻文件也能知道插件目录与入口。
- **DSH 之外的 agent**（Codex、Claude Code、其它 harness / 远程 shell）：读取 `~/.dsh/home` 下的快照文件、调用一个零依赖 CLI，或接入同一个零依赖 stdio MCP 服务器。

插件不访问网络，不收集遥测，不执行外部命令；Host 侧只使用 Node 内置模块，安装时不需要任何 npm 依赖或构建步骤。

## 开关：`/dsh-home on | off`

在任意 DSH 会话里输入（这是给人用的斜杠命令，不会发给模型）：

| 命令 | 作用 |
|---|---|
| `/dsh-home` 或 `/dsh-home status` | 当前是否打开、home 路径、快照时间与数量、本地插件名 |
| `/dsh-home on` | **打开**：发布插件目录、能力与扩展文档；DSH 内的 agent 获得 `dsh_home` 工具与提示 |
| `/dsh-home off` | **关闭**：撤回目录，只留关闭提示；不再注册 `dsh_home` 与提示 |
| `/dsh-home refresh` | 立即从运行中的 DSH 重建快照 |
| `/dsh-home path` | 打印 home 目录 |
| `/dsh-home help` | 用法 |

开关通过 DSH 的 `configEditor` 写回当前 profile 的配置，重启/新会话后仍然有效。也可以直接改插件配置里的 `openToOtherAgents`（布尔值，默认 `true`）：安装并启用插件即打开；设为 `false` 即关闭。

其它配置项（都有默认值）：

| 字段 | 默认 | 含义 |
|---|---|---|
| `openToOtherAgents` | `true` | 总开关。关闭后不写目录、不注册工具/提示，只写关闭提示；`/dsh-home` 仍可用 |
| `announceInPrompt` | `true` | 打开时是否给 DSH 自己的 agent 加一行运行时上下文指针（不注册 `dsh_home` 以外的提示） |
| `includeOfficialCatalog` | `true` | 是否把「DSH 官方目录里尚未安装的可选插件」列进目录（用于发现可拓展的插件） |
| `homeDir` | `""` | 自定义 home 目录；空表示 `<DSH_HOME>/home`。支持 `~`，相对路径相对 `DSH_HOME` 解析 |

注意两个「关闭」的区别：

- `/dsh-home off`（或 `openToOtherAgents: false`）：**推荐**。撤回快照内容，留下关闭提示，命令仍可重新打开。
- 在 **插件** 页把整个 **DSH 之家** 插件关掉：立即停止工具、提示与刷新；已发布的快照文件会**留在磁盘上**（它是持久化的），直到你重新打开插件或手动 `/dsh-home off`。卸载/停用前请先 `/dsh-home off`；关闭插件后运行 `node <home>/bin/dsh-home.mjs show` 仍会看到旧快照。

## 打开后写了什么

默认位置 `<DSH_HOME>/home`（本机是 `C:\Users\13726\.dsh\home`）。全部是**生成快照**，请勿手改：

| 文件 | 内容 |
|---|---|
| `HOME.md` | 给外来 agent 的入口：这是什么、五个文件各是什么、一眼概览（插件/工具/技能/命令/MCP 数量、本地插件）、如何用/扩展/开关、边界与隐私提醒 |
| `PLUGINS.md` | 可读目录：本地/用户安装插件、第三方已安装插件、已开启的官方插件、内置框架 bundle 摘要、可安装的官方插件、以及实时能力清单（工具、技能、命令、MCP 服务器） |
| `plugins.json` | 同一份目录的机器可读版，`schema: "dsh-home/v1"`；含 `summary`、`plugins`、`installable`、`capabilities`、`dsh`、`home`、`warnings` |
| `EXTENDING.md` | 扩展指南：bundle/row 模型、最小 Host 插件骨架、安装与验证、配置持久化、完整文档位置、本机可参考的本地插件源码 |
| `INTEGRATING.md` | 把 home 接到别的 harness：一行 `AGENTS.md` 指引、CLI 命令、MCP 配置（Codex TOML / Claude Code JSON），路径已按本机解析 |
| `bin/dsh-home.mjs`、`bin/dsh-home-mcp.mjs` | 零依赖 CLI 与 MCP 服务器（跨平台；随插件复制，始终保留） |
| `bin/dsh-home.cmd` 或 `bin/dsh-home` | Windows `.cmd` / POSIX shell 包装，内含探测到的 Node 真实路径 |

关闭时：

- `plugins.json` 只保留 `{schema, open:false, generatedAt, dsh, home, message}`，**不含**任何插件、能力、路径清单；
- `HOME.md` 变成关闭提示，说明如何 `/dsh-home on`；
- `PLUGINS.md`、`EXTENDING.md`、`INTEGRATING.md` 被删除；
- `bin/` 保留，CLI 与 MCP 会明确回答「已关闭」，而不是报文件不存在。

`plugins.json` 的 `plugins[]` 中每个 bundle 含：`name`、`title`、`description`、`version`、`origin`（`local` / `third-party` / `official`）、`framework`、`state`（`active` / `disabled` / `pending` / `failed` / `missing`）、`installed`、`enabled`、`availability`、`localPath`、`source`；非框架 bundle 还有 `rows[]`（`rowId`、`module`、`title`、`entryId`、`enabled`、`phase`、`diagnostic`）。内置框架 bundle（`dsh-base`、`dsh-web-app`、`dsh-desktop-host`、`dsh-sdk-app`）只登记 `rowCount`，行明细不铺开——它们的能力在 `capabilities` 里。

## 安装

### 本工作区

源码在 [dsh-home](D:/game/LetLLMCook/dsh-home)，已通过 `plugin_manager` 以本地链接方式安装并启用进 Desktop profile（`@local/dsh-home`）。升级代码后在 **插件** 页关闭再开启，或运行 `/dsh-home refresh` 触发重载/重建。

### 另一台电脑

1. 克隆公开仓库 [TyroKeki/dsh-home](https://github.com/TyroKeki/dsh-home) 并进入目录：`git clone https://github.com/TyroKeki/dsh-home.git dsh-home`。
2. DSH → **插件** → **添加插件** → 选择包含 `package.json` 的 `dsh-home` 目录；安装并启用 **DSH 之家**。
3. 打开任意会话，输入 `/dsh-home status` 确认已打开、home 已写入。
4. 目标运行版本 `0.3.0-rc.2`（`engines.dsh: ^0.3.0-rc.2`），无需构建与安装依赖。
5. 更新：在仓库目录 `git pull --ff-only`，再在 **插件** 页关闭后开启本插件（或重启 DSH）。

## 使用

### 在 DSH 里

打开后，DSH 的 agent 会看到：

- 工具 **`dsh_home`**（只读、可并发、无需审批）：
  - `{ "action": "status" }`：开关状态、home 路径、快照时间、数量、本地插件；
  - `{ "action": "list" }`，可选 `kind`（`all | plugin | installable | tool | skill | command | mcp`）与 `query`；
  - `{ "action": "get", "name": "dsh-doc" }`（或插件名/工具名/命令名），可选 `kind`；
  - `{ "action": "docs" }`：扩展指南全文；
  - `refresh: true`：先重建快照（默认对超过 15 秒的旧快照自动重建）。
- 一行运行时上下文（`announceInPrompt: true` 时）：
  `DSH home is open to other agents at "..."; ... Use dsh_home to list what DSH plugins can be used, inspect one, or read how to extend DSH.`
- 斜杠命令 `/dsh-home`（所有人可用，包括关闭状态）。

### 在 DSH 外

home 目录里的 `HOME.md` 是入口；给另一个 agent 的最省事方式是把 `INTEGRATING.md` 里生成的那一行加进它的 `AGENTS.md` / `CLAUDE.md` / 系统提示：

```text
DSH home: <home>\HOME.md — read it to see which DSH plugins you can use and how to extend DSH. ...
```

或者让它用 CLI（`--json` 可机读）：

```text
dsh-home status
dsh-home list
dsh-home list --local
dsh-home list --kind tool --search browser
dsh-home show dsh-doc
dsh-home docs
```

或者接入 MCP（stdio）：

```toml
[mcp_servers.dsh-home]
command = '<detected node.exe or node>'
args = ['<home>\bin\dsh-home-mcp.mjs']
```

MCP 工具：`dsh_home_status`、`dsh_home_list`、`dsh_home_show`、`dsh_home_docs`。`INTEGRATING.md` 会给出本机精确路径的 Codex TOML 与 Claude Code JSON 片段。

> 外来 agent 不会自动知道 home 在哪里——DSH 之外的运行时不受本插件控制。你需要用上面的方式**指引一次**（一行说明、一次 MCP 配置，或让它读 `HOME.md`）。指引之后，它能自行读快照 / 调工具。

## 刷新与新鲜度

- 激活时立即构建；之后监听 `plugin-manager/changed`、`plugin-manager/operation`、`tools/change`、`mcp-manager/status`、`internal/status` 事件（400–1200 ms 防抖）并重建，把更新后的文件原子替换。
- 每 60 秒做一次兜底重建（覆盖 HMR 手改等不发管理事件的情况）；`dsh_home` 调用时若快照超过 15 秒也会先重建；`/dsh-home refresh` 强制重建。
- 快照里的 `generatedAt` 是生成时间。DSH 停掉时，home 保持最后一次快照；`/dsh-home refresh` 需要 DSH 在运行。
- 提示词里的那一行只含 home 路径、数量、本地插件名，**不含时间戳**；目录不变时文本不变，不会反复追加 runtime-context 快照。

## 数据来源与边界

- 插件列表：`pluginManager.listBundles()`（bundle/row/元数据/来源/是否选中）与 `listPlugins()`（实时行状态）。若 profile 没有插件管理，退回 `loader.entries()` 并为警告记录。
- 能力：`tools.getAll()`、`skills.list()`、`commands.list(agent)`（遍历当时存活的 agent 去重）、`mcpManager.list()`。
- bundle 的「能力」不是按包精确归因的：DSH 的工具/技能注册表不提供逐工具来源，所以 `PLUGINS.md` 把 **bundle 目录**与**实时能力清单**分开列。一个插件贡献了什么，以它的 README / 描述 / rows 为准；能力清单反映当下 DSH 实际暴露了什么。
- `tools.getAll()` 是不带 scope 的视图，可能包含只在某些 preset 中出现的工具（例如 PTC 的 `run_code`）；`commands` 只来自采集时存活的 agent（没有存活 agent 时为空）。文件里已有提示说明这一点。
- 目录里若有 `warnings[]`（例如某个来源读取失败），`HOME.md` / `PLUGINS.md` / CLI status 会显示「部分采集」，不会把缺数据说成没有。
- 纯 UI 插件（没有工具/技能/命令的）仍会以 bundle 条目的形式出现，带标题、描述、来源路径与状态——这正是「感知有哪些插件」的一部分。
- 这不是执行桥：外部 agent 只能**读**目录，不能通过这些文件调用 DSH 工具。要使用能力，在 DSH 内运行（Desktop / Web GUI / `dsh` CLI）。
- 隐私：打开后，home 会列出插件名、描述、能力名与本地源码路径（仅当前用户可读的 home 目录）。如果你不希望别的进程/agent 看到这份 inventory，保持关闭。关闭只能撤回之后可读的内容，无法收回已经被别的进程读走的内容。

## 安全与权限

- Host 代码只跑在 DSH Host 进程内；只写入 `homeDir` 下的已知文件（`HOME.md`、`PLUGINS.md`、`plugins.json`、`EXTENDING.md`、`INTEGRATING.md`、`bin/*`），关闭时只删自己生成的那三个文档。
- 不读会话内容、不调用模型、不发网络请求、不启动子进程、不安装依赖。
- 写文件用「临时文件 + rename」原子替换；Windows 上对 `EPERM/EACCES/EBUSY` 做短暂重试；内容未变时跳过写入（减少无关 mtime 变化）。
- 目录权限沿用用户对 `~/.dsh` 的权限；本插件不额外放宽权限。
- 外部 agent 若通过 MCP 接入，MCP 服务器只读 `plugins.json` 与 `EXTENDING.md`，在关闭状态不会返回目录内容。

## 目录结构

```text
dsh-home/
  package.json          # @local/dsh-home，dsh.bundle.patch -> cordis.patch.yml
  cordis.patch.yml      # 插入 id: dsh-home 行，config: {}
  index.js              # Host 插件：开关命令、dsh_home 工具、运行时上下文、采集/刷新/写 home
  lib/config.js         # 无依赖的 Standard Schema 配置校验（Cordis 读取 Config['~standard']）
  lib/catalog.js        # 纯函数：目录对象 + HOME/PLUGINS/EXTENDING/INTEGRATING/关闭提示的渲染
  lib/control.js        # /dsh-home 语法解析与状态/帮助文本
  bin/dsh-home.mjs      # 零依赖 CLI（也会被复制到 <home>/bin）
  bin/dsh-home-mcp.mjs  # 零依赖 stdio MCP 服务器（也会被复制到 <home>/bin）
  locale/en.json, zh.json
  icon.svg
  tests/                # node:test 单元/集成测试
  README.md, LICENSE
```

## 开发与测试

需要 Node 22+（本机用 DSH 自带的 Node v24 跑的测试；插件运行时无 npm 依赖）：

```powershell
cd D:\game\LetLLMCook\dsh-home
node --test --test-isolation=none "tests/*.test.mjs"
# 或
node --check index.js
node --check lib/catalog.js; node --check bin/dsh-home.mjs; node --check bin/dsh-home-mcp.mjs
```

（`--test-isolation=none` 让用例在同一进程内运行；在本工作区的受限沙箱里默认的子进程管道会 EPERM，所以测试里的真实子进程用例改用文件描述符重定向 stdio，不依赖命名管道。）

- `tests/catalog.test.mjs`：本地化、路径、bundle 状态、目录排序/汇总、各 Markdown 文档、关闭状态、提示上下文、配置 schema。
- `tests/query.test.mjs`：过滤/搜索/展示、CLI 参数解析与 `runCli`（打开、关闭、缺失快照）、真实子进程 CLI。
- `tests/mcp.test.mjs`：MCP 协议消息、工具调用、关闭状态、真实子进程 stdio 会话。
- `tests/static.test.mjs`：清单、locale、图标、导出、无 DSH 运行时依赖、文档与代码一致性。
- 实机验证记录见 `INSTALL-REPORT.md`。

## 已知限制

- **范围是单个 profile**：home 反映拥有它的那个 DSH 运行的 profile（`desktop`）；同一台机器有多个 profile 时只发布当前安装本插件的 profile 的视图。多个 profile 同时运行并指向同一个 `homeDir` 时后写者覆盖先写者；需要隔离就给其中一个设置不同的 `homeDir`。
- **外部 agent 需被指引一次**：见上。
- **离线持久快照**：DSH 停止时仍可读最后一次快照；如果没有先 `/dsh-home off` 就停用/卸载插件，旧快照会留在磁盘上。
- **非精确归因**：见「数据来源与边界」。
- **per-preset 差异**：`capabilities` 是 Host 级汇总；某个具体 preset 未必能调用其中每一项。
- **官方目录**：`installable` 只列 `listBundles()` 报告为 official、未安装、未启用且 availability 不是 `missing` 的条目；安装时以 DSH 的 Plugins 页/`plugin_manager` 实际校验为准。
- **配置 schema 的可读性**：本插件用无依赖的 Standard Schema（Cordis 的 `Config['~standard'].validate`），不是 schemastery。因此 `cordis_inspect` 的 `Config.listConfigs` 会把该行标为 `unsupported`，Settings 也不会为它生成字段表单；这不影响 Cordis 激活时校验配置、`/dsh-home on|off` 通过 `configEditor` 持久化，或直接编辑 profile 的 `cordis.patch.yml` 里的 `openToOtherAgents`、`homeDir` 等字段。
- 仅在 DSH `0.3.0-rc.2` 上实机验证；其它 0.3.x 可能可用，但事件/服务契约变化时需回归。

## 许可

MIT
