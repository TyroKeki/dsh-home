#!/usr/bin/env node
/**
 * dsh-home CLI — read the snapshot the dsh-home DSH plugin publishes.
 *
 * Self-contained (Node built-ins only) so it can be copied into
 * <DSH_HOME>/home/bin and run by any agent harness or shell.
 *
 * Also imported by dsh-home-mcp.mjs; the query and rendering helpers are
 * exported for that purpose and for the bundle's tests.
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SCHEMA = 'dsh-home/v1'

export const USAGE = `Usage: dsh-home <command> [options]

Commands:
  status                     Is the home open, where is it, how fresh is it?
  list                       Plugins, installable official plugins, and capabilities
  show <name>                Details for a plugin, tool, skill, command, MCP server or installable bundle
  docs                       Print the extension guide (EXTENDING.md)
  path                       Print the home directory
  help                       Show this help

Options:
  --json                     Machine-readable output
  --kind <k>                 all | plugin | tool | skill | command | mcp | installable  (default: all)
  --search <text>            Case-insensitive substring filter (alias: --query)
  --local                    Only local / user-installed plugins (implies --kind plugin with no other kind)
  --active                   Only active plugins
  -h, --help                 Show this help

Examples:
  dsh-home status
  dsh-home list --local
  dsh-home list --kind tool --search browser
  dsh-home show dsh-doc
  dsh-home list --json`

/** Directory containing this script's parent (the home directory). */
export function defaultHomeDir() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

/**
 * Read plugins.json from a home directory. Never throws on a missing or
 * malformed file: returns a synthetic closed state so callers can explain it.
 * @param {string} [homeDir]
 */
export function loadHome(homeDir = defaultHomeDir()) {
  const file = join(homeDir, 'plugins.json')
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    return {
      schema: SCHEMA,
      open: false,
      missing: true,
      home: { dir: homeDir },
      message: `No DSH home snapshot at ${file}. The dsh-home plugin has not run in DSH (or the home is not published here).`,
    }
  }
  try {
    const data = JSON.parse(text)
    if (data === null || typeof data !== 'object' || Array.isArray(data) || data.schema !== SCHEMA) {
      return {
        schema: SCHEMA,
        open: false,
        invalid: true,
        home: { dir: homeDir },
        message: `The file ${file} is not a ${SCHEMA} snapshot.`,
      }
    }
    return data
  } catch (error) {
    return {
      schema: SCHEMA,
      open: false,
      invalid: true,
      home: { dir: homeDir },
      message: `The DSH home snapshot ${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

/** @param {Record<string, any>} catalog */
export function isOpen(catalog) {
  return catalog !== null && typeof catalog === 'object' && catalog.open === true
}

/** @param {Record<string, any>} catalog */
export function closedMessage(catalog) {
  return catalog?.message ?? 'DSH home is closed. The DSH user can open it with /dsh-home on in a DSH session.'
}

/** Human status text for an open or closed snapshot. @param {Record<string, any>} catalog */
export function statusText(catalog) {
  if (!isOpen(catalog)) {
    const lines = ['DSH home is CLOSED.']
    const dir = catalog?.home?.dir
    if (dir) lines.push(`  home: ${dir}`)
    lines.push(`  ${closedMessage(catalog)}`)
    return lines.join('\n')
  }
  const s = catalog.summary ?? {}
  const local = (catalog.plugins ?? []).filter(plugin => plugin.origin === 'local')
  const lines = []
  lines.push('DSH home is OPEN for other agents.')
  lines.push(`  home: ${catalog.home?.dir ?? '(unknown)'}`)
  lines.push(`  snapshot: ${catalog.generatedAt ?? 'unknown'} · DSH ${catalog.dsh?.version ?? 'unknown'} · profile ${catalog.dsh?.profile ?? 'unknown'}`)
  lines.push(`  plugins: ${s.plugins ?? 0} installed bundles (${s.activePlugins ?? 0} active, ${s.localPlugins ?? 0} local, ${s.frameworkBundles ?? 0} framework)`)
  lines.push(`  capabilities: ${s.tools ?? 0} tools · ${s.skills ?? 0} skills · ${s.commands ?? 0} commands · ${s.mcpServers ?? 0} MCP servers`)
  lines.push(`  installable: ${s.installable ?? 0} official plugins available to install`)
  if (local.length > 0) lines.push(`  local plugins: ${local.map(plugin => `${plugin.title} (${plugin.name})`).join('; ')}`)
  lines.push(`  files: HOME.md · PLUGINS.md · plugins.json · EXTENDING.md · INTEGRATING.md`)
  lines.push('  read HOME.md first; use `dsh-home list` or `dsh-home show <name>` for details.')
  if (Array.isArray(catalog.warnings) && catalog.warnings.length > 0) {
    for (const warning of catalog.warnings) lines.push(`  warning [${warning.source}]: ${warning.message}`)
  }
  return lines.join('\n')
}

const KIND_ALIASES = {
  all: 'all',
  plugin: 'plugin', plugins: 'plugin', bundle: 'plugin', bundles: 'plugin',
  tool: 'tool', tools: 'tool',
  skill: 'skill', skills: 'skill',
  command: 'command', commands: 'command',
  mcp: 'mcp', mcpservers: 'mcp', server: 'mcp', servers: 'mcp',
  installable: 'installable', available: 'installable', official: 'installable',
}

/** @param {unknown} kind */
export function normalizeKind(kind) {
  if (kind === undefined || kind === null || kind === '') return 'all'
  const key = String(kind).toLowerCase().replace(/[^a-z]/g, '')
  return KIND_ALIASES[key] ?? null
}

/** @param {unknown} value */
function lower(value) {
  return String(value ?? '').toLowerCase()
}

/**
 * @param {Record<string, any>} catalog
 * @param {{ kind?: string, query?: string, localOnly?: boolean, activeOnly?: boolean }} [options]
 */
export function filterView(catalog, options = {}) {
  const requested = normalizeKind(options.kind)
  const kind = requested ?? 'all'
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : ''
  const localOnly = options.localOnly === true
  const activeOnly = options.activeOnly === true
  const buckets = new Set(kind === 'all' ? ['plugin', 'installable', 'tool', 'skill', 'command', 'mcp'] : [kind])
  if (localOnly && kind === 'all') {
    buckets.clear()
    buckets.add('plugin')
  }
  const match = (...fields) => query === '' || fields.some(field => lower(field).includes(query))

  let plugins = []
  if (buckets.has('plugin')) {
    plugins = (catalog.plugins ?? []).filter((plugin) => {
      if (localOnly && plugin.origin !== 'local') return false
      if (activeOnly && plugin.state !== 'active') return false
      if (query === '') return true
      const rowText = Array.isArray(plugin.rows)
        ? plugin.rows.flatMap(row => [row.rowId, row.module, row.title])
        : []
      return match(plugin.name, plugin.title, plugin.description, plugin.origin, plugin.state, plugin.localPath, ...rowText)
    })
  }

  let installable = []
  if (buckets.has('installable')) {
    installable = (catalog.installable ?? []).filter(item => match(item.name, item.title, item.description, item.spec))
  }

  const capabilities = { tools: [], skills: [], commands: [], mcpServers: [] }
  if (buckets.has('tool')) {
    capabilities.tools = (catalog.capabilities?.tools ?? []).filter(tool => match(tool.name, tool.description))
  }
  if (buckets.has('skill')) {
    capabilities.skills = (catalog.capabilities?.skills ?? []).filter(skill => match(skill.name, skill.description, skill.provider))
  }
  if (buckets.has('command')) {
    capabilities.commands = (catalog.capabilities?.commands ?? []).filter(command => match(command.name, `/${command.name}`, command.description))
  }
  if (buckets.has('mcp')) {
    capabilities.mcpServers = (catalog.capabilities?.mcpServers ?? []).filter(server => match(server.name, server.status))
  }

  return { kind, buckets: [...buckets], query, localOnly, activeOnly, plugins, installable, capabilities }
}

/**
 * Render a filtered view as readable Markdown-ish text.
 * @param {ReturnType<typeof filterView>} view
 * @param {Record<string, any>} catalog
 */
export function renderListView(view, catalog) {
  if (!isOpen(catalog)) return closedMessage(catalog)
  const s = catalog.summary ?? {}
  const lines = []
  lines.push(`DSH home · snapshot ${catalog.generatedAt ?? 'unknown'} · DSH ${catalog.dsh?.version ?? 'unknown'} · profile ${catalog.dsh?.profile ?? 'unknown'}`)
  lines.push(`${s.plugins ?? 0} installed bundles (${s.activePlugins ?? 0} active) · ${s.tools ?? 0} tools · ${s.skills ?? 0} skills · ${s.commands ?? 0} commands · ${s.mcpServers ?? 0} MCP servers · ${s.installable ?? 0} installable official plugins`)
  const filterBits = []
  if (view.query) filterBits.push(`search "${view.query}"`)
  if (view.localOnly) filterBits.push('local only')
  if (view.activeOnly) filterBits.push('active only')
  if (filterBits.length > 0) lines.push(`Filter: ${filterBits.join(' · ')}`)
  lines.push('')

  if (view.buckets.includes('plugin')) {
    lines.push(`## Plugins (${view.plugins.length})`)
    lines.push('')
    if (view.plugins.length === 0) lines.push('No matching plugins.')
    for (const plugin of view.plugins) {
      const bits = [`${plugin.state}`, `${plugin.origin}${plugin.framework ? ' framework' : ''}`]
      if (plugin.version) bits.push(`v${plugin.version}`)
      lines.push(`- [${bits.join(' · ')}] **${plugin.title}** (${plugin.name})`)
      if (plugin.description) lines.push(`  ${plugin.description}`)
      if (plugin.localPath) lines.push(`  source: ${plugin.localPath}`)
      if (!plugin.framework && Array.isArray(plugin.rows) && plugin.rows.length > 0) {
        lines.push(`  rows: ${plugin.rows.map(row => `${row.rowId} → ${row.module} (${row.phase ?? (row.enabled ? 'enabled' : 'disabled')})`).join('; ')}`)
      }
      if (plugin.error) lines.push(`  error: ${plugin.error}`)
    }
    lines.push('')
  }

  if (view.buckets.includes('installable')) {
    lines.push(`## Installable official plugins (${view.installable.length})`)
    lines.push('')
    if (view.installable.length === 0) lines.push('No matching installable official plugins.')
    for (const item of view.installable) {
      lines.push(`- **${item.title}** (${item.name}${item.version ? `, ${item.version}` : ''}) — ${item.description || 'No description.'}`)
    }
    lines.push('')
  }

  if (view.buckets.includes('tool')) {
    lines.push(`## Tools (${view.capabilities.tools.length})`)
    lines.push('')
    if (view.capabilities.tools.length === 0) lines.push('No matching tools.')
    for (const tool of view.capabilities.tools) lines.push(`- ${tool.name}${tool.deferred ? ' (on demand)' : ''} — ${tool.description || 'No description.'}`)
    lines.push('')
  }
  if (view.buckets.includes('skill')) {
    lines.push(`## Skills (${view.capabilities.skills.length})`)
    lines.push('')
    if (view.capabilities.skills.length === 0) lines.push('No matching skills.')
    for (const skill of view.capabilities.skills) lines.push(`- ${skill.name} — ${skill.description || 'No description.'}${skill.provider ? ` (provider: ${skill.provider})` : ''}`)
    lines.push('')
  }
  if (view.buckets.includes('command')) {
    lines.push(`## Commands (${view.capabilities.commands.length})`)
    lines.push('')
    if (view.capabilities.commands.length === 0) lines.push('No matching commands.')
    for (const command of view.capabilities.commands) lines.push(`- /${command.name} — ${command.description || 'No description.'}`)
    lines.push('')
  }
  if (view.buckets.includes('mcp')) {
    lines.push(`## MCP servers (${view.capabilities.mcpServers.length})`)
    lines.push('')
    if (view.capabilities.mcpServers.length === 0) lines.push('No matching MCP servers.')
    for (const server of view.capabilities.mcpServers) lines.push(`- ${server.name} — ${server.status}${server.configured ? '' : ' (retained record)'}`)
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

/**
 * Find one entry across catalogue buckets. Exact matches rank before substring
 * matches; the `kind` filter is optional.
 * @param {Record<string, any>} catalog
 * @param {string} name
 * @param {string} [kind]
 * @returns {Array<{ kind: string, item: Record<string, any> }>}
 */
export function findEntries(catalog, name, kind = 'any') {
  const needle = lower(name).trim()
  const wanted = !kind || kind === 'any' ? 'all' : normalizeKind(kind)
  if (needle === '' || wanted === null) return []
  const buckets = wanted === 'all' ? ['plugin', 'installable', 'tool', 'skill', 'command', 'mcp'] : [wanted]
  const exact = []
  const partial = []
  const add = (bucket, item, fields) => {
    const values = fields.map(lower)
    const entry = { kind: bucket, item }
    if (values.includes(needle)) exact.push(entry)
    else if (values.some(value => value.includes(needle))) partial.push(entry)
  }
  if (buckets.includes('plugin')) {
    for (const plugin of catalog.plugins ?? []) {
      const rowText = Array.isArray(plugin.rows) ? plugin.rows.flatMap(row => [row.rowId, row.module, row.title]) : []
      add('plugin', plugin, [plugin.name, plugin.title, ...rowText])
    }
  }
  if (buckets.includes('installable')) {
    for (const item of catalog.installable ?? []) add('installable', item, [item.name, item.title])
  }
  if (buckets.includes('tool')) for (const tool of catalog.capabilities?.tools ?? []) add('tool', tool, [tool.name])
  if (buckets.includes('skill')) for (const skill of catalog.capabilities?.skills ?? []) add('skill', skill, [skill.name])
  if (buckets.includes('command')) for (const command of catalog.capabilities?.commands ?? []) add('command', command, [command.name, `/${command.name}`])
  if (buckets.includes('mcp')) for (const server of catalog.capabilities?.mcpServers ?? []) add('mcp', server, [server.name])
  return [...exact, ...partial]
}

/**
 * Render `show` matches as readable text.
 * @param {Array<{ kind: string, item: Record<string, any> }>} matches
 * @param {string} name
 */
export function renderMatches(matches, name) {
  if (matches.length === 0) return `No match for "${name}". Try \`dsh-home list\` for the index, or \`dsh-home list --search <text>\`.`
  const lines = []
  for (const { kind, item } of matches.slice(0, 12)) {
    if (kind === 'plugin') {
      lines.push(`## Plugin: ${item.title} (${item.name})`)
      lines.push(`state: ${item.state} · origin: ${item.origin}${item.framework ? ' framework' : ''}${item.version ? ` · version ${item.version}` : ''}`)
      if (item.description) lines.push(item.description)
      if (item.localPath) lines.push(`source: ${item.localPath}`)
      if (Array.isArray(item.rows) && item.rows.length > 0) {
        for (const row of item.rows) lines.push(`row: ${row.rowId} → ${row.module} (${row.phase ?? (row.enabled ? 'enabled' : 'disabled')})${row.title ? ` — ${row.title}` : ''}${row.diagnostic ? ` — ${row.diagnostic}` : ''}`)
      }
      if (item.error) lines.push(`error: ${item.error}`)
    } else if (kind === 'installable') {
      lines.push(`## Installable official plugin: ${item.title} (${item.name})`)
      lines.push(`version: ${item.version ?? 'unknown'}${item.spec ? ` · install spec: ${item.spec}` : ''}`)
      if (item.description) lines.push(item.description)
    } else if (kind === 'tool') {
      lines.push(`## Tool: ${item.name}`)
      lines.push(item.description || 'No description.')
      if (item.deferred) lines.push('Loaded on demand.')
    } else if (kind === 'skill') {
      lines.push(`## Skill: ${item.name}`)
      lines.push(item.description || 'No description.')
      const bits = []
      if (item.provider) bits.push(`provider: ${item.provider}`)
      if (item.modelInvocable === false) bits.push('not model-invocable')
      if (item.path) bits.push(`path: ${item.path}`)
      if (bits.length > 0) lines.push(bits.join(' · '))
    } else if (kind === 'command') {
      lines.push(`## Command: /${item.name}`)
      lines.push(item.description || 'No description.')
    } else if (kind === 'mcp') {
      lines.push(`## MCP server: ${item.name}`)
      lines.push(`status: ${item.status}${item.configured ? '' : ' (retained record, no longer configured)'}`)
    }
    lines.push('')
  }
  if (matches.length > 12) lines.push(`(${matches.length - 12} more matches omitted; narrow the name or add --kind)`)
  return lines.join('\n').trimEnd()
}

/** @param {string} homeDir */
export function docsText(homeDir) {
  try {
    return readFileSync(join(homeDir, 'EXTENDING.md'), 'utf8')
  } catch {
    return null
  }
}

/**
 * Parse argv into a small command structure. Supports `--json`, `--kind`,
 * `--search`/`--query`, `--local`, `--active`, `-h/--help`.
 * @param {string[]} argv
 */
export function parseArgv(argv) {
  const out = { command: '', positional: [], json: false, kind: null, query: '', localOnly: false, activeOnly: false, help: false, error: null }
  const args = [...argv]
  while (args.length > 0) {
    const arg = args.shift()
    if (arg === '--json') out.json = true
    else if (arg === '--local') out.localOnly = true
    else if (arg === '--active') out.activeOnly = true
    else if (arg === '-h' || arg === '--help') out.help = true
    else if (arg === '--kind') {
      if (args.length === 0) { out.error = '--kind needs a value'; break }
      out.kind = args.shift()
    } else if (arg.startsWith('--kind=')) out.kind = arg.slice('--kind='.length)
    else if (arg === '--search' || arg === '--query') {
      if (args.length === 0) { out.error = `${arg} needs a value`; break }
      out.query = args.shift()
    } else if (arg.startsWith('--search=')) out.query = arg.slice('--search='.length)
    else if (arg.startsWith('--query=')) out.query = arg.slice('--query='.length)
    else if (arg.startsWith('-')) { out.error = `Unknown option: ${arg}`; break }
    else if (out.command === '') out.command = arg.toLowerCase()
    else out.positional.push(arg)
  }
  if (out.help) out.command = 'help'
  if (out.command === '') out.command = 'help'
  return out
}

/**
 * Run one CLI invocation. Returns `{ code, stdout, stderr }` instead of
 * calling process.exit so tests and the MCP server can reuse it.
 * @param {string[]} argv
 * @param {{ homeDir?: string, stdout?: (text: string) => void, stderr?: (text: string) => void }} [io]
 */
export function runCli(argv, io = {}) {
  const stdout = io.stdout ?? (text => process.stdout.write(`${text}\n`))
  const stderr = io.stderr ?? (text => process.stderr.write(`${text}\n`))
  const parsed = parseArgv(argv)
  const homeDir = io.homeDir ?? defaultHomeDir()
  const fail = (message, code = 2) => { stderr(message); return code }

  if (parsed.error) return fail(`${parsed.error}\n\n${USAGE}`)
  if (parsed.kind !== null && normalizeKind(parsed.kind) === null) return fail(`Unknown --kind "${parsed.kind}". Use all, plugin, tool, skill, command, mcp, or installable.`)

  const command = parsed.command
  if (command === 'help') { stdout(USAGE); return 0 }
  const catalog = loadHome(homeDir)

  if (command === 'path') {
    if (parsed.json) stdout(JSON.stringify({ homeDir }, null, 2))
    else stdout(homeDir)
    return 0
  }

  if (command === 'status') {
    if (parsed.json) {
      if (!isOpen(catalog)) {
        stdout(JSON.stringify({ open: false, schema: SCHEMA, homeDir, message: closedMessage(catalog) }, null, 2))
      } else {
        stdout(JSON.stringify({
          open: true,
          schema: SCHEMA,
          homeDir,
          generatedAt: catalog.generatedAt,
          dsh: catalog.dsh,
          summary: catalog.summary,
          warnings: catalog.warnings ?? [],
        }, null, 2))
      }
    } else {
      stdout(statusText(catalog))
    }
    return 0
  }

  if (!isOpen(catalog)) {
    if (parsed.json) stdout(JSON.stringify({ open: false, schema: SCHEMA, homeDir, message: closedMessage(catalog) }, null, 2))
    else stderr(statusText(catalog))
    return 1
  }

  if (command === 'list' || command === 'ls') {
    const view = filterView(catalog, {
      kind: parsed.kind ?? undefined,
      query: parsed.query,
      localOnly: parsed.localOnly,
      activeOnly: parsed.activeOnly,
    })
    if (parsed.json) {
      const out = { open: true, schema: catalog.schema, generatedAt: catalog.generatedAt, filter: { kind: view.kind, query: view.query, localOnly: view.localOnly, activeOnly: view.activeOnly } }
      if (view.buckets.includes('plugin')) out.plugins = view.plugins
      if (view.buckets.includes('installable')) out.installable = view.installable
      const caps = {}
      if (view.buckets.includes('tool')) caps.tools = view.capabilities.tools
      if (view.buckets.includes('skill')) caps.skills = view.capabilities.skills
      if (view.buckets.includes('command')) caps.commands = view.capabilities.commands
      if (view.buckets.includes('mcp')) caps.mcpServers = view.capabilities.mcpServers
      if (Object.keys(caps).length > 0) out.capabilities = caps
      stdout(JSON.stringify(out, null, 2))
    } else {
      stdout(renderListView(view, catalog))
    }
    return 0
  }

  if (command === 'show' || command === 'get' || command === 'info') {
    const name = parsed.positional[0]
    if (!name) return fail('Usage: dsh-home show <name> [--kind <kind>] [--json]')
    const matches = findEntries(catalog, name, parsed.kind ?? 'any')
    if (parsed.json) {
      stdout(JSON.stringify({ open: true, query: name, matches }, null, 2))
    } else {
      stdout(renderMatches(matches, name))
    }
    return matches.length === 0 ? 1 : 0
  }

  if (command === 'docs' || command === 'extend' || command === 'guide') {
    const text = docsText(homeDir)
    if (text === null) return fail(`EXTENDING.md not found in ${homeDir}. Rebuild with /dsh-home refresh in DSH.`, 1)
    if (parsed.json) stdout(JSON.stringify({ open: true, path: join(homeDir, 'EXTENDING.md'), text }, null, 2))
    else stdout(text)
    return 0
  }

  return fail(`Unknown command: ${command}\n\n${USAGE}`)
}

// Run only when executed directly, not when imported by the MCP server or tests.
const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ''
const selfPath = fileURLToPath(import.meta.url)
if (invokedPath !== '' && (invokedPath.toLowerCase() === resolve(selfPath).toLowerCase())) {
  const code = runCli(process.argv.slice(2))
  process.exitCode = code
}
