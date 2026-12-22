/**
 * Pure catalogue and document rendering for @local/dsh-home.
 *
 * Everything here is deterministic: callers pass the live DSH facts (bundles,
 * plugins, tools, skills, commands, MCP servers) and receive the catalogue
 * object plus the Markdown written into the published home. No Node imports,
 * no I/O, so the module is directly unit-testable.
 */

export const SCHEMA = 'dsh-home/v1'

/** Bundles that make up DSH itself; their rows are infrastructure, not catalogue entries. */
export const CORE_BUNDLES = new Set([
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-desktop-host',
  '@deepseek-ai/dsh-sdk-app',
])

/** Stable display names for the framework bundles, whose package metadata is sparse. */
const FRAMEWORK_TITLES = {
  '@deepseek-ai/dsh-base': 'DSH base',
  '@deepseek-ai/dsh-web-app': 'DSH web app',
  '@deepseek-ai/dsh-desktop-host': 'DSH desktop host',
  '@deepseek-ai/dsh-sdk-app': 'DSH SDK app',
}

const ORIGIN_RANK = { local: 0, 'third-party': 1, official: 2 }

/**
 * Collapse whitespace and cap a string for one-line catalogue display.
 * @param {unknown} value
 * @param {number} max
 * @returns {string}
 */
export function cleanText(value, max = 600) {
  if (typeof value !== 'string') return ''
  const flat = value.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

/**
 * Pick display text from a DSH localized value: a string or `{ en, zh, ... }`.
 * @param {unknown} value
 * @param {string} language
 * @returns {string}
 */
export function pickLocalized(value, language = 'en') {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return ''
  const direct = value[language]
  if (typeof direct === 'string' && direct !== '') return direct
  if (typeof value.en === 'string' && value.en !== '') return value.en
  for (const candidate of Object.values(value)) {
    if (typeof candidate === 'string' && candidate !== '') return candidate
  }
  return ''
}

/**
 * The on-disk source directory of a locally linked bundle, when known.
 * Only `link:` / `file:` dependencies are local checkouts; a profile
 * dependency without such a source may live in pnpm's store and is not
 * reported as a local path. DSH normalizes these sources to absolute paths.
 * @param {Record<string, any>} bundle
 * @param {string | null} [_profileDir]
 * @returns {string | null}
 */
export function localPathOf(bundle, _profileDir) {
  const source = typeof bundle?.source === 'string' ? bundle.source : ''
  let candidate = ''
  if (source.startsWith('link:')) candidate = source.slice(5)
  else if (source.startsWith('file://')) {
    try { candidate = decodeURIComponent(new URL(source).pathname).replace(/^\/([A-Za-z]:)/, '$1') } catch { candidate = '' }
  } else if (source.startsWith('file:')) candidate = source.slice(5)
  if (candidate !== '') {
    return candidate.replace(/[\\/]+$/, '')
  }
  return null
}

/** @param {Record<string, any> | undefined} bundle */
function originOf(bundle, localPath) {
  if (localPath !== null) return 'local'
  if (bundle?.official === true || CORE_BUNDLES.has(bundle?.name)) return 'official'
  return 'third-party'
}

/**
 * Derive the human state of a bundle from its selection and its rows.
 * @param {Record<string, any>} bundle
 * @param {Array<{ phase: string | null, enabled: boolean }>} rows
 * @returns {'active' | 'disabled' | 'pending' | 'failed' | 'missing'}
 */
export function bundleState(bundle, rows) {
  if (bundle?.availability === 'missing') return 'missing'
  if (bundle?.error !== undefined && bundle?.error !== null) return 'failed'
  if (bundle?.enabled !== true) return 'disabled'
  if (rows.length === 0) return 'active'
  if (rows.some(row => row.phase === 'failed')) return 'failed'
  if (rows.some(row => row.phase === 'active')) return 'active'
  return 'pending'
}

/**
 * Normalize one live tool definition to the fields the catalogue keeps.
 * @param {Record<string, any>} tool
 */
export function normalizeTool(tool) {
  const name = typeof tool?.name === 'string' ? tool.name : ''
  if (name === '') return null
  const out = { name, description: cleanText(tool.description, 500) }
  if (tool.deferLoading === true) out.deferred = true
  return out
}

/**
 * @param {unknown} value
 * @param {number} limit
 * @returns {string | null}
 */
function optionalText(value, limit) {
  const text = cleanText(value, limit)
  return text === '' ? null : text
}

/**
 * Build the catalogue from live DSH facts.
 * @param {{
 *   generatedAt: string,
 *   includeOfficialCatalog?: boolean,
 *   ownEntryId?: string | null,
 *   dsh: { version: string | null, home: string | null, profile: string | null, profileDir: string | null, installDir: string | null },
 *   home: { dir: string, node: string, cli: string, cliMjs: string, mcp: string },
 *   bundles?: any[],
 *   plugins?: any[],
 *   tools?: any[],
 *   skills?: any[],
 *   commands?: any[],
 *   mcpServers?: any[],
 *   warnings?: Array<{ source: string, message: string }>,
 * }} input
 */
export function buildCatalog(input) {
  const profileDir = input.dsh?.profileDir ?? null
  const bundles = Array.isArray(input.bundles) ? input.bundles : []
  const livePlugins = Array.isArray(input.plugins) ? input.plugins : []
  const byEntry = new Map()
  for (const plugin of livePlugins) {
    if (typeof plugin?.entryId === 'string') byEntry.set(plugin.entryId, plugin)
  }

  const plugins = []
  for (const bundle of bundles) {
    if (bundle === null || typeof bundle !== 'object') continue
    const installed = bundle.installed === true
    const enabled = bundle.enabled === true
    // Only what this profile can actually use: selected bundles plus profile dependencies.
    if (!installed && !enabled) continue
    const localPath = localPathOf(bundle, profileDir)
    const origin = originOf(bundle, localPath)
    const framework = CORE_BUNDLES.has(bundle.name) === true

    const allRows = Array.isArray(bundle.rows) ? bundle.rows : []
    const rows = allRows.map((row) => {
      const live = typeof row?.entryId === 'string' ? byEntry.get(row.entryId) : undefined
      const own = typeof row?.entryId === 'string' && row.entryId === input.ownEntryId
      const phase = own && bundle.enabled === true ? 'active' : (live?.fiberPhase ?? null)
      const record = {
        rowId: typeof row?.rowId === 'string' ? row.rowId : String(row?.rowId ?? ''),
        module: typeof row?.moduleName === 'string' ? row.moduleName : String(row?.moduleName ?? ''),
        title: optionalText(pickLocalized(row?.meta?.title), 120),
        entryId: typeof row?.entryId === 'string' ? row.entryId : null,
        enabled: live !== undefined ? live.enabled !== false : bundle.enabled === true,
        phase,
      }
      if (live?.diagnostic !== undefined) record.diagnostic = cleanText(live.diagnostic, 300)
      return record
    })

    const state = bundleState(bundle, rows)
    const record = {
      name: typeof bundle.name === 'string' ? bundle.name : '',
      title: FRAMEWORK_TITLES[bundle.name] || cleanText(pickLocalized(bundle.meta?.title), 120) || String(bundle.name ?? ''),
      description: cleanText(pickLocalized(bundle.meta?.description) || bundle.description || '', 600),
      version: typeof bundle.version === 'string' ? bundle.version : null,
      origin,
      framework,
      state,
      installed,
      enabled,
      official: bundle.official === true,
      availability: typeof bundle.availability === 'string' ? bundle.availability : null,
      localPath,
      source: typeof bundle.source === 'string' ? bundle.source : null,
    }
    if (framework) {
      record.rowCount = allRows.length
      record.rows = undefined
    } else {
      record.rows = rows
    }
    if (bundle.error !== undefined && bundle.error !== null) {
      record.error = cleanText(typeof bundle.error === 'string' ? bundle.error : JSON.stringify(bundle.error), 300)
    }
    plugins.push(record)
  }

  plugins.sort((a, b) => {
    const rank = (ORIGIN_RANK[a.origin] ?? 9) - (ORIGIN_RANK[b.origin] ?? 9)
    if (rank !== 0) return rank
    const title = a.title.localeCompare(b.title, 'en', { sensitivity: 'base' })
    return title !== 0 ? title : a.name.localeCompare(b.name)
  })

  const installable = []
  if (input.includeOfficialCatalog !== false) {
    for (const bundle of bundles) {
      if (bundle === null || typeof bundle !== 'object') continue
      if (bundle.official !== true || bundle.enabled === true || bundle.installed === true) continue
      if (bundle.availability === 'missing') continue
      const version = typeof bundle.version === 'string' ? bundle.version : null
      const spec = typeof bundle.installTarget?.spec === 'string'
        ? bundle.installTarget.spec
        : (version !== null && typeof bundle.name === 'string' ? `${bundle.name}@${version}` : null)
      installable.push({
        name: String(bundle.name ?? ''),
        title: cleanText(pickLocalized(bundle.meta?.title), 120) || String(bundle.name ?? ''),
        description: cleanText(pickLocalized(bundle.meta?.description) || bundle.description || '', 280),
        version,
        spec,
      })
    }
    installable.sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) || a.name.localeCompare(b.name))
  }

  const tools = []
  const seenTools = new Set()
  for (const tool of Array.isArray(input.tools) ? input.tools : []) {
    const normalized = normalizeTool(tool)
    if (normalized === null || seenTools.has(normalized.name)) continue
    seenTools.add(normalized.name)
    tools.push(normalized)
  }
  tools.sort((a, b) => a.name.localeCompare(b.name))

  const skills = []
  const seenSkills = new Set()
  for (const skill of Array.isArray(input.skills) ? input.skills : []) {
    const name = typeof skill?.name === 'string' ? skill.name : ''
    if (name === '' || seenSkills.has(name)) continue
    seenSkills.add(name)
    const record = { name, description: cleanText(skill.description, 400) }
    if (typeof skill.provider === 'string' && skill.provider !== '') record.provider = skill.provider
    const modelInvocable = skill.invocation?.modelInvocable
    if (typeof modelInvocable === 'boolean') record.modelInvocable = modelInvocable
    if (typeof skill.path === 'string' && skill.path !== '') record.path = skill.path
    skills.push(record)
  }
  skills.sort((a, b) => a.name.localeCompare(b.name))

  const commands = []
  const seenCommands = new Set()
  for (const command of Array.isArray(input.commands) ? input.commands : []) {
    const name = typeof command?.name === 'string' ? command.name : ''
    if (name === '' || seenCommands.has(name)) continue
    seenCommands.add(name)
    commands.push({ name, description: cleanText(command.description, 300) })
  }
  commands.sort((a, b) => a.name.localeCompare(b.name))

  const mcpServers = []
  const seenMcp = new Set()
  for (const server of Array.isArray(input.mcpServers) ? input.mcpServers : []) {
    const name = typeof server?.name === 'string' ? server.name : ''
    if (name === '' || seenMcp.has(name)) continue
    seenMcp.add(name)
    mcpServers.push({
      name,
      status: cleanText(typeof server.status === 'string' ? server.status : (server.status?.state ?? 'unknown'), 80),
      configured: server.configured !== false,
    })
  }
  mcpServers.sort((a, b) => a.name.localeCompare(b.name))

  const capabilities = { tools, skills, commands, mcpServers }
  const summary = {
    plugins: plugins.length,
    activePlugins: plugins.filter(plugin => plugin.state === 'active').length,
    localPlugins: plugins.filter(plugin => plugin.origin === 'local').length,
    frameworkBundles: plugins.filter(plugin => plugin.framework).length,
    tools: tools.length,
    skills: skills.length,
    commands: commands.length,
    mcpServers: mcpServers.length,
    installable: installable.length,
  }

  const warnings = (Array.isArray(input.warnings) ? input.warnings : []).map(warning => ({
    source: typeof warning?.source === 'string' ? warning.source : 'unknown',
    message: cleanText(warning?.message, 300),
  }))

  return {
    schema: SCHEMA,
    open: true,
    generatedAt: input.generatedAt,
    dsh: {
      version: input.dsh?.version ?? null,
      home: input.dsh?.home ?? null,
      profile: input.dsh?.profile ?? null,
      profileDir: input.dsh?.profileDir ?? null,
      installDir: input.dsh?.installDir ?? null,
    },
    home: {
      dir: input.home.dir,
      node: input.home.node,
      cli: input.home.cli,
      cliMjs: input.home.cliMjs,
      mcp: input.home.mcp,
      entry: 'HOME.md',
      catalog: 'PLUGINS.md',
      machine: 'plugins.json',
      extend: 'EXTENDING.md',
      integrate: 'INTEGRATING.md',
    },
    summary,
    plugins,
    installable,
    capabilities,
    ...(warnings.length > 0 ? { warnings } : {}),
  }
}

/**
 * The JSON written in place of the catalogue while the home is closed.
 * It deliberately carries no plugin or capability facts.
 * @param {{ generatedAt: string, dsh: Record<string, any>, homeDir: string }} input
 */
export function closedState(input) {
  return {
    schema: SCHEMA,
    open: false,
    generatedAt: input.generatedAt,
    dsh: {
      version: input.dsh?.version ?? null,
      home: input.dsh?.home ?? null,
      profile: input.dsh?.profile ?? null,
    },
    home: { dir: input.homeDir, entry: 'HOME.md', machine: 'plugins.json' },
    message: 'DSH home is closed. The DSH user can open it with /dsh-home on in a DSH session, or by setting openToOtherAgents to true in the dsh-home plugin configuration.',
  }
}

/** @param {number} count @param {string} singular @param {string} [plural] */
function plural(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`
}

/** @param {string} value */
function inlineCode(value) {
  return `\`${String(value).replace(/`/g, "'")}\``
}

/**
 * Join a home-relative path for display, following the separator style of the
 * home directory. Windows home directories use `\`; POSIX ones use `/`.
 * @param {string} base
 * @param {string} rel
 */
export function joinDisplayPath(base, rel) {
  const normalized = String(base).replace(/[\\/]+$/, '')
  const sep = normalized.includes('\\') && !normalized.includes('/') ? '\\' : '/'
  return normalized + sep + String(rel).replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep)
}

/**
 * Render the orientation document for the published home.
 * @param {ReturnType<typeof buildCatalog>} catalog
 */
export function renderHome(catalog) {
  const { summary } = catalog
  const local = catalog.plugins.filter(plugin => plugin.origin === 'local')
  const lines = []
  lines.push('# DSH home')
  lines.push('')
  lines.push('This is the home that **DeepSeek Harness (DSH)** publishes for other agents.')
  lines.push('It is open: an agent outside DSH may read this directory to learn which plugins DSH offers, what they let it do, and how to extend DSH.')
  lines.push('')
  lines.push(`- DSH: ${catalog.dsh.version ? inlineCode(catalog.dsh.version) : 'unknown version'} · profile: ${catalog.dsh.profile ? inlineCode(catalog.dsh.profile) : 'unknown'} · snapshot: ${inlineCode(catalog.generatedAt)}`)
  lines.push(`- Home: ${inlineCode(catalog.home.dir)}`)
  lines.push('')
  lines.push('## Start here')
  lines.push('')
  lines.push('| File | What it is |')
  lines.push('| --- | --- |')
  lines.push(`| ${inlineCode('HOME.md')} | This orientation page. |`)
  lines.push(`| ${inlineCode('PLUGINS.md')} | Installed plugins, what they add, and what can be installed next. |`)
  lines.push(`| ${inlineCode('plugins.json')} | The same catalogue as machine-readable JSON (${inlineCode(catalog.schema)}). |`)
  lines.push(`| ${inlineCode('EXTENDING.md')} | How DSH plugins work and how to add or change one. |`)
  lines.push(`| ${inlineCode('INTEGRATING.md')} | How another agent harness attaches to this home (one-line pointer or MCP server). |`)
  lines.push('')
  lines.push('Everything here is a generated snapshot. DSH rewrites this directory when plugins change; treat it as read-only and do not edit these files.')
  lines.push('')
  lines.push('## At a glance')
  lines.push('')
  lines.push(`- ${plural(summary.plugins, 'installed bundle')} (${summary.activePlugins} active, ${summary.localPlugins} local/user-installed, ${summary.frameworkBundles} built-in framework)`)
  lines.push(`- ${plural(summary.tools, 'tool')} · ${plural(summary.skills, 'skill')} · ${plural(summary.commands, 'command')} · ${plural(summary.mcpServers, 'MCP server')}`)
  lines.push(`- ${plural(summary.installable, 'official plugin')} available to install but not installed`)
  lines.push('')
  if (local.length > 0) {
    lines.push('Local plugins on this machine: ' + local.map(plugin => `${plugin.title} (${inlineCode(plugin.name)})`).join('; ') + '.')
  } else {
    lines.push('No local/user-installed plugins are present; only DSH-shipped plugins are active.')
  }
  lines.push('')
  if (catalog.warnings?.length > 0) {
    lines.push('## Partial collection')
    lines.push('')
    for (const warning of catalog.warnings) lines.push(`- ${inlineCode(warning.source)}: ${warning.message}`)
    lines.push('')
  }
  lines.push('## How to use this home')
  lines.push('')
  lines.push('- **To discover:** read `PLUGINS.md` for the readable catalogue, or `plugins.json` from a program. Every tool, skill, command and MCP server DSH currently exposes is listed under `capabilities`.')
  lines.push(`- **From a shell or another agent harness:** run ${inlineCode(`"${catalog.home.node}" "${joinDisplayPath(catalog.home.dir, catalog.home.cliMjs)}" list`)} (or use the ${inlineCode(catalog.home.cli)} wrapper) to query this snapshot. ${inlineCode('INTEGRATING.md')} shows how to add the MCP server or a one-line pointer to your own instructions.`)
  lines.push('- **To use a capability:** run it inside DSH — the Desktop app, the Web GUI, or the `dsh` CLI. This home is a discovery surface; reading it does not execute anything on your behalf.')
  lines.push(`- **To extend DSH:** read ${inlineCode('EXTENDING.md')}; it explains bundles, the patch, a minimal Host plugin, and how to install it.`)
  lines.push('- **To open or close this home:** the DSH user runs `/dsh-home on` or `/dsh-home off` in a DSH session, or sets `openToOtherAgents` in the DSH home plugin configuration. Closing withdraws the catalogue and leaves a closed notice.')
  lines.push('')
  lines.push('## What this directory is not')
  lines.push('')
  lines.push('- It is not an execution bridge: an external agent cannot call DSH tools through these files.')
  lines.push('- It is not secret-free by design: it lists plugin names, descriptions, local source paths and capability names. Do not open the home on a machine where that inventory must stay private.')
  lines.push('- It is not a live view while DSH is stopped: it shows the last snapshot DSH wrote. Start DSH or run `/dsh-home refresh` to update it.')
  lines.push('')
  return `${lines.join('\n')}`
}

/**
 * Render the readable plugin catalogue.
 * @param {ReturnType<typeof buildCatalog>} catalog
 */
export function renderPlugins(catalog) {
  const { summary, capabilities } = catalog
  const lines = []
  lines.push('# DSH plugins')
  lines.push('')
  lines.push(`Snapshot ${inlineCode(catalog.generatedAt)} · DSH ${catalog.dsh.version ? inlineCode(catalog.dsh.version) : 'unknown version'} · profile ${catalog.dsh.profile ? inlineCode(catalog.dsh.profile) : 'unknown'}`)
  lines.push('')
  lines.push(`${plural(summary.plugins, 'installed bundle')} (${summary.activePlugins} active) · ${plural(summary.tools, 'tool')} · ${plural(summary.skills, 'skill')} · ${plural(summary.commands, 'command')} · ${plural(summary.mcpServers, 'MCP server')} · ${plural(summary.installable, 'official plugin')} available to install.`)
  lines.push('')
  lines.push('The bundle sections say what is installed and where it lives; the capability sections at the end say what DSH currently exposes to its agents.')
  lines.push('')

  const section = (title, list, empty) => {
    lines.push(`## ${title}`)
    lines.push('')
    if (list.length === 0) {
      lines.push(empty)
      lines.push('')
      return
    }
    for (const plugin of list) {
      lines.push(`### ${plugin.title}`)
      lines.push('')
      lines.push(`- Package: ${inlineCode(plugin.name)}${plugin.version ? ` · version ${plugin.version}` : ''}`)
      lines.push(`- State: **${plugin.state}** · origin: ${plugin.origin}${plugin.framework ? ' · built-in framework bundle' : ''}`)
      if (plugin.localPath) lines.push(`- Source: ${inlineCode(plugin.localPath)}`)
      if (plugin.framework) {
        lines.push(`- Contains ${plural(plugin.rowCount ?? 0, 'plugin row')}; its individual capabilities are listed under the capability sections.`)
      } else if (Array.isArray(plugin.rows) && plugin.rows.length > 0) {
        lines.push('- Declared rows: ' + plugin.rows.map(row => `${inlineCode(row.rowId)} → ${inlineCode(row.module)} (${row.phase ?? (row.enabled ? 'enabled' : 'disabled')})`).join('; '))
      } else {
        lines.push('- Declared rows: none (config/override-only bundle).')
      }
      if (plugin.error) lines.push(`- Activation error: ${cleanText(plugin.error, 300)}`)
      if (plugin.description) {
        lines.push('')
        lines.push(plugin.description)
      }
      lines.push('')
    }
  }

  const local = catalog.plugins.filter(plugin => plugin.origin === 'local')
  const nonFrameworkOfficial = catalog.plugins.filter(plugin => plugin.origin === 'official' && !plugin.framework)
  const thirdParty = catalog.plugins.filter(plugin => plugin.origin === 'third-party')
  const framework = catalog.plugins.filter(plugin => plugin.framework)

  section('Local / user-installed plugins', local, 'None. Only DSH-shipped plugins are installed in this profile.')

  if (thirdParty.length > 0) section('Third-party installed plugins', thirdParty, '')
  else if (nonFrameworkOfficial.length > 0 || framework.length > 0) {
    lines.push('## Third-party installed plugins')
    lines.push('')
    lines.push('None.')
    lines.push('')
  }

  section('Official plugins switched on', nonFrameworkOfficial, 'None beyond the built-in framework bundles.')

  lines.push('## Built-in framework bundles')
  lines.push('')
  if (framework.length === 0) lines.push('None listed.')
  for (const plugin of framework) {
    lines.push(`- **${plugin.title}** (${inlineCode(plugin.name)}, ${plugin.state}) — ${plugin.description || 'Built-in DSH bundle.'}`)
  }
  lines.push('')

  lines.push('## Available to install from the DSH official catalogue')
  lines.push('')
  if (catalog.installable.length === 0) {
    lines.push('Nothing else is offered by this DSH installation, or the official catalogue is disabled in the plugin configuration.')
  } else {
    lines.push('These bundles ship with DSH but are not installed in this profile. A DSH user can turn one on in **Plugins**; a DSH agent with Full access can call `plugin_manager` `install_bundle` with the given spec (`<name>@<version>`).')
    lines.push('')
    for (const item of catalog.installable) {
      const spec = item.spec ? ` · install spec ${inlineCode(item.spec)}` : ''
      lines.push(`- **${item.title}** (${inlineCode(item.name)}${item.version ? `, ${item.version}` : ''}${spec}) — ${item.description || 'No description.'}`)
    }
  }
  lines.push('')

  lines.push('## Capabilities available inside DSH')
  lines.push('')
  lines.push('Collected from the live DSH runtime at snapshot time. Some tools and skills exist only in particular agent presets or require a connected MCP server.')
  lines.push('')
  lines.push(`### Tools (${capabilities.tools.length})`)
  lines.push('')
  if (capabilities.tools.length === 0) lines.push('None listed.')
  for (const tool of capabilities.tools) lines.push(`- ${inlineCode(tool.name)}${tool.deferred ? ' _(loaded on demand)_' : ''} — ${tool.description || 'No description.'}`)
  lines.push('')
  lines.push(`### Skills (${capabilities.skills.length})`)
  lines.push('')
  if (capabilities.skills.length === 0) lines.push('None listed.')
  for (const skill of capabilities.skills) lines.push(`- ${inlineCode(skill.name)} — ${skill.description || 'No description.'}${skill.provider ? ` (provider: ${skill.provider})` : ''}${skill.modelInvocable === false ? ' _(not model-invocable)_' : ''}`)
  lines.push('')
  lines.push(`### Commands (${capabilities.commands.length})`)
  lines.push('')
  if (capabilities.commands.length === 0) lines.push('None listed (human slash commands are discovered per live agent).')
  for (const command of capabilities.commands) lines.push(`- ${inlineCode(`/${command.name}`)} — ${command.description || 'No description.'}`)
  lines.push('')
  lines.push(`### MCP servers (${capabilities.mcpServers.length})`)
  lines.push('')
  if (capabilities.mcpServers.length === 0) lines.push('None configured.')
  for (const server of capabilities.mcpServers) lines.push(`- ${inlineCode(server.name)} — ${server.status}${server.configured ? '' : ' (retained record, no longer configured)'}`)
  lines.push('')

  if (catalog.warnings?.length > 0) {
    lines.push('## Collection warnings')
    lines.push('')
    for (const warning of catalog.warnings) lines.push(`- ${inlineCode(warning.source)}: ${warning.message}`)
    lines.push('')
  }
  return `${lines.join('\n')}`
}

/**
 * Render the extension guide for agents outside DSH.
 * @param {ReturnType<typeof buildCatalog>} catalog
 */
export function renderExtending(catalog) {
  const local = catalog.plugins.filter(plugin => plugin.origin === 'local' && plugin.localPath)
  // Prefer the skill's own discovered path (authoritative); otherwise derive
  // it from the installed dsh package, which sits at <appRoot>/node_modules/@deepseek-ai/dsh.
  const knownDoc = (catalog.capabilities?.skills ?? []).find(skill => skill.name === 'dsh-doc' && typeof skill.path === 'string')
  let dshDoc = knownDoc?.path
  if (dshDoc === undefined) {
    const installDir = catalog.dsh.installDir
    if (typeof installDir === 'string' && installDir !== '') {
      const match = installDir.match(/^(.*)[\\/]node_modules[\\/]@deepseek-ai[\\/]dsh$/)
      const root = match ? match[1] : installDir.replace(/[\\/]+$/, '')
      dshDoc = joinDisplayPath(root, 'node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/SKILL.md')
    } else {
      dshDoc = '<DSH install>/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/SKILL.md'
    }
  }
  const lines = []
  lines.push('# Extending DSH')
  lines.push('')
  lines.push(`How to add or change a DeepSeek Harness capability. Written against DSH ${catalog.dsh.version ?? '0.3.x'}; the installed version is the authority.`)
  lines.push('')
  lines.push('## 1. The model in one minute')
  lines.push('')
  lines.push('- DSH is composed from **bundles**. A bundle is an ordinary local npm-style package; its `package.json` declares `dsh.bundle.patch`, a YAML file that inserts one or more **plugin rows** into the active profile.')
  lines.push('- A row names a module that exports a Cordis plugin: `export function apply(ctx, config) {}` (or a default Service class). A Host plugin runs inside the DSH Host process; it can register tools, prompt text, slash commands and services. A bundle may also ship a browser half (`dsh.client`), which this guide does not cover.')
  lines.push('- Installing a bundle links it into the profile and activates its rows for the whole profile. Disabling the row or bundle removes its registrations. Installed code runs in the Host process with the user\'s permissions outside the workspace sandbox: install only bundles you trust.')
  lines.push('')
  lines.push('## 2. A minimal Host-only bundle')
  lines.push('')
  lines.push('A Host-only bundle needs no build step, no npm dependencies and no runtime beyond Node built-ins. Create a folder with these files:')
  lines.push('')
  lines.push('`package.json`:')
  lines.push('')
  lines.push('```json')
  lines.push(JSON.stringify({
    name: '@local/my-plugin',
    version: '0.1.0',
    private: true,
    type: 'module',
    main: './index.js',
    exports: {
      '.': './index.js',
      './locale/*.json': './locale/*.json',
      './icon': './icon.svg',
      './package.json': './package.json',
    },
    files: ['index.js', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md'],
    engines: { dsh: '^0.3.0-rc.2' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }, null, 2))
  lines.push('```')
  lines.push('')
  lines.push('`cordis.patch.yml`:')
  lines.push('')
  lines.push('```yaml')
  lines.push('- insert:')
  lines.push('    - id: my-plugin')
  lines.push('      name: "@local/my-plugin"')
  lines.push('      config: {}')
  lines.push('```')
  lines.push('')
  lines.push('`index.js`:')
  lines.push('')
  lines.push('```js')
  lines.push("export const name = 'my-plugin'")
  lines.push('')
  lines.push('export function apply(ctx, config) {')
  lines.push('  // Register tools, prompt text, commands or services here, for example:')
  lines.push("  //   ctx.tools.register({ name: 'my_tool', description: '...', parameters: { type: 'object', properties: {}, additionalProperties: false }, output: { schema: {}, render: (_a, v) => [{ type: 'text', text: String(v) }] }, execute: async () => 'ok' })")
  lines.push('  //   ctx.systemPrompt.section({ name: \'my-plugin\', order: 200, text: \'...\' })')
  lines.push('  //   ctx.commands.register({ name: \'my-command\', description: \'...\', handler: () => ({ kind: \'success\', text: \'done\' }) })')
  lines.push('  // Resources registered through ctx are disposed with the plugin.')
  lines.push('}')
  lines.push('```')
  lines.push('')
  lines.push('Caveats that matter in practice:')
  lines.push('')
  lines.push('- A linked local bundle resolves imports from its own directory and ancestors, not from DSH\'s installation. Either stay on Node built-ins (as this home does) or declare real dependencies in your `package.json`; do not rely on `@deepseek-ai/*` runtime imports being present.')
  lines.push('- DSH expects every bundle to show a title, a description and an icon: export `./locale/*.json` with `meta.title` and `meta.description` (English required; add `locale/zh.json` for Chinese) and `./icon` as an SVG/PNG/JPEG/WebP up to 256 KiB. List every runtime file in `files`.')
  lines.push('- A row\'s `config` is validated by the plugin\'s exported `Config` (any Standard Schema v1 object with `~standard.validate`; DSH bundles use schemastery). Validate and apply defaults yourself if you export a plain Standard Schema.')
  lines.push('- Register every resource inside `apply` with `ctx.effect` / `ctx.on` (or return cleanup), and clear timers/listeners on unload.')
  lines.push('')
  lines.push('## 3. Install and verify')
  lines.push('')
  lines.push('- By hand: DSH → **Plugins** → **Add plugin** → choose the bundle folder (the one containing `package.json`) → enable it.')
  lines.push('- By agent: a DSH agent with Full access can call `plugin_manager` with `action: "install_bundle"` and the absolute bundle folder as `target`. Read tools also need approval or Full access; never edit the profile\'s `package.json` or `cordis.patch.yml` by hand from plugin code.')
  lines.push('- After installing or changing tools/prompt text, verify in a **new** session: existing agents keep the tool surface and prompt they started with until the next step; prompt sections only update at the next assembly.')
  lines.push('- Local directory installs are linked. After editing files, toggle the plugin off/on in Plugins (or restart DSH) to reload; a rebuild is needed only if you add a build step.')
  lines.push('- Installed tools must appear in the session tool list; a crashing plugin shows on its row in **Plugins** with a diagnostic.')
  lines.push('')
  lines.push('## 4. Configure and persist')
  lines.push('')
  lines.push('- Put user-tunable values in `Config`, not in code. To change config from the plugin, use the active profile\'s `configEditor` (`ctx.get(\'configEditor\').editRow(ctx.fiber.entry, current => ({ ...current, field: value }))`); never rewrite the profile patch yourself.')
  lines.push('- A plugin\'s own human-facing slash command is a good place to expose a switch: `ctx.commands.register({ name, description, input: { hint }, handler })`; return `{ kind: \'success\' | \'error\', text }`.')
  lines.push('- Prompt text that changes should go into runtime context (`ctx.systemPrompt.context`) rather than a static `section`, so unchanged values do not rewrite the cached prompt prefix. The runtime context is re-read before each step.')
  lines.push('')
  lines.push('## 5. Read the full documentation')
  lines.push('')
  lines.push(`- The DSH installation ships the ${inlineCode('dsh-doc')} skill: ${inlineCode(dshDoc)} (with a ${inlineCode('references/')} directory: host-plugin, plugin-development, ui-plugin, practices, composition, configuration, and more). On DSH Desktop that file sits inside ${inlineCode('app.asar')}; read it through DSH\'s own file tool, or load the ${inlineCode('dsh-doc')} skill in a DSH session.`)
  lines.push('- Live API inspection inside DSH: the `cordis_inspect` tool and `plugin_manager` tool; `dsh-doc` explains both.')
  lines.push('- `@deepseek-ai/dsh-plugin-manager` documents install/enable/config lifecycles; `@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-system-prompt`, `@deepseek-ai/dsh-commands`, `@deepseek-ai/dsh-skill` document the registries named above.')
  lines.push('')
  if (local.length > 0) {
    lines.push('## 6. Working examples on this machine')
    lines.push('')
    for (const plugin of local) {
      lines.push(`- ${plugin.title} — ${inlineCode(plugin.name)} at ${inlineCode(plugin.localPath)}`)
    }
    lines.push('')
    lines.push('This home itself is one of them: its bundle folder contains a Host plugin (`index.js` + `lib/`), a standalone CLI and MCP server (`bin/`), locale files, an icon and tests. It is a deliberately dependency-free reference for tools, prompt context, slash commands, config and generated files.')
    lines.push('')
  }
  return `${lines.join('\n')}`
}

/**
 * Render the "attach this home to another harness" guide.
 * @param {ReturnType<typeof buildCatalog>} catalog
 */
export function renderIntegrating(catalog) {
  const node = catalog.home.node || 'node'
  const homeDir = catalog.home.dir
  const at = rel => joinDisplayPath(homeDir, rel)
  const cliMjs = at(catalog.home.cliMjs)
  const mcpMjs = at(catalog.home.mcp)
  const lines = []
  lines.push('# Connecting another agent to this home')
  lines.push('')
  lines.push('An agent outside DSH does not see DSH\'s runtime. Point it at this home by one of the routes below. Everything is plain files plus a Node script, so it works with any harness that can read files, run a command, or speak MCP.')
  lines.push('')
  lines.push('## Option A — one line in its instructions (any agent that reads AGENTS.md or similar)')
  lines.push('')
  lines.push('Add this to the `AGENTS.md`, `CLAUDE.md`, `instructions.md` or system prompt of the agent that should know DSH:')
  lines.push('')
  lines.push('```text')
  lines.push(`DSH home: ${at('HOME.md')} — read it to see which DSH plugins you can use and how to extend DSH. It is a read-only snapshot written by the dsh-home plugin. For details run: "${node}" "${cliMjs}" list   (or read ${at('plugins.json')}).`)
  lines.push('```')
  lines.push('')
  lines.push('The agent can then read `HOME.md` / `PLUGINS.md`, or query the snapshot from a shell:')
  lines.push('')
  lines.push('```text')
  lines.push(`"${node}" "${cliMjs}" status`)
  lines.push(`"${node}" "${cliMjs}" list                 # plugins + capabilities summary`)
  lines.push(`"${node}" "${cliMjs}" list --kind tool     # tools only (also: skill, command, plugin, mcp, installable)`)
  lines.push(`"${node}" "${cliMjs}" list --search <text>`)
  lines.push(`"${node}" "${cliMjs}" show <name>`)
  lines.push(`"${node}" "${cliMjs}" docs                 # extension guide`)
  lines.push('```')
  lines.push('')
  lines.push(`Add \`--json\` to any command for machine-readable output. A shorter wrapper is \`${at(catalog.home.cli)} list\` (on Windows this is a \`.cmd\` file; on POSIX an executable shell wrapper).`)
  lines.push('')
  lines.push('## Option B — MCP server (Codex, Claude Code, any MCP client)')
  lines.push('')
  lines.push(`The bundle ships a dependency-free stdio MCP server at ${inlineCode(mcpMjs)}. It reads the same snapshot and offers these tools:`)
  lines.push('')
  lines.push('- `dsh_home_status` — is the home open, where is it, how fresh is the snapshot')
  lines.push('- `dsh_home_list` — plugins and capabilities, filterable by `kind` and `query`')
  lines.push('- `dsh_home_show` — details for one plugin, tool, skill, command or MCP server')
  lines.push('- `dsh_home_docs` — the extension guide')
  lines.push('')
  lines.push(`Command: ${inlineCode(node)} · arguments: ${inlineCode(mcpMjs)} · transport: stdio.`)
  lines.push('')
  lines.push('For **Codex CLI** (`~/.codex/config.toml`, or your `CODEX_HOME`):')
  lines.push('')
  lines.push('```toml')
  lines.push('[mcp_servers.dsh-home]')
  lines.push(`command = '${node}'`)
  lines.push(`args = ['${mcpMjs}']`)
  lines.push('```')
  lines.push('')
  lines.push('For **Claude Code** (project `.mcp.json`, or `claude mcp add`):')
  lines.push('')
  lines.push('```json')
  lines.push(JSON.stringify({
    mcpServers: {
      'dsh-home': { command: node, args: [mcpMjs] },
    },
  }, null, 2))
  lines.push('```')
  lines.push('')
  lines.push('For any other MCP client, use the same command and arguments.')
  lines.push('')
  lines.push('## Option C — plain files')
  lines.push('')
  lines.push(`- ${inlineCode(at('HOME.md'))} — orientation; start here.`)
  lines.push(`- ${inlineCode(at('PLUGINS.md'))} — readable catalogue.`)
  lines.push(`- ${inlineCode(at('plugins.json'))} — machine-readable catalogue (${inlineCode(catalog.schema)}).`)
  lines.push(`- ${inlineCode(at('EXTENDING.md'))} — extension guide.`)
  lines.push('')
  lines.push('## Notes')
  lines.push('')
  lines.push('- This home is a snapshot. While DSH runs, the plugin refreshes it when plugins or capabilities change; while DSH is stopped you see the last snapshot (check `generatedAt`).')
  lines.push('- If the DSH user closes the home (`/dsh-home off`), the catalogue is withdrawn and these tools report that the home is closed. The scripts stay so clients get a clear answer instead of a missing-file error.')
  lines.push('- Paths above were resolved on this machine. If you move the DSH home or clone the bundle elsewhere, re-read this file after DSH regenerates it.')
  lines.push('')
  return `${lines.join('\n')}`
}

/**
 * Render the notice left in HOME.md while the home is closed.
 * @param {ReturnType<typeof closedState>} state
 */
export function renderClosedHome(state) {
  const lines = []
  lines.push('# DSH home')
  lines.push('')
  lines.push('**DSH home is currently closed.** The DSH user has not published the plugin catalogue for other agents.')
  lines.push('')
  lines.push(`- DSH ${state.dsh.version ? inlineCode(state.dsh.version) : 'version unknown'} · profile ${state.dsh.profile ? inlineCode(state.dsh.profile) : 'unknown'} · checked ${inlineCode(state.generatedAt)}`)
  lines.push('')
  lines.push('## How to open it')
  lines.push('')
  lines.push('- In a DSH session, the user runs `/dsh-home on`.')
  lines.push('- Or in DSH **Plugins → DSH home**, set `openToOtherAgents` to `true` (it is a field of the plugin configuration).')
  lines.push('')
  lines.push('While closed, this directory intentionally contains no plugin list, no tool list, and no extension guide. The DSH user decides when other agents may treat DSH as a home.')
  lines.push('')
  return `${lines.join('\n')}`
}

/**
 * One-paragraph orientation used by the DSH-side `dsh_home` tool and prompt context.
 * @param {ReturnType<typeof buildCatalog>} catalog
 */
export function renderPromptContext(catalog) {
  const local = catalog.plugins.filter(plugin => plugin.origin === 'local')
  const localNames = local.map(plugin => plugin.title).slice(0, 8).join(', ')
  const parts = []
  parts.push(`DSH home is open to other agents at ${JSON.stringify(catalog.home.dir)} (HOME.md, PLUGINS.md, plugins.json; CLI: node ${JSON.stringify(joinDisplayPath(catalog.home.dir, catalog.home.cliMjs))} list).`)
  parts.push(`${catalog.summary.plugins} installed bundles (${catalog.summary.activePlugins} active, ${catalog.summary.localPlugins} local), ${catalog.summary.tools} tools, ${catalog.summary.skills} skills, ${catalog.summary.commands} commands, ${catalog.summary.mcpServers} MCP servers, ${catalog.summary.installable} official plugins installable.`)
  if (local.length > 0) parts.push(`Local plugins: ${localNames}${local.length > 8 ? '…' : ''}.`)
  parts.push('Use dsh_home to list what DSH plugins can be used, inspect one, or read how to extend DSH.')
  return parts.join(' ')
}
