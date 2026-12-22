/**
 * Pure parsing and text for the human-facing `/dsh-home` command.
 * The Host plugin wires these helpers to `ctx.commands` and `configEditor`.
 */

export const USAGE = 'Usage: /dsh-home [status | on | off | refresh | path | help]'

/**
 * Parse only the grammar owned by `/dsh-home`.
 * @param {unknown} rawInput
 * @returns {{ kind: 'status' | 'on' | 'off' | 'refresh' | 'path' | 'help' | 'invalid', input?: string }}
 */
export function parseControlInput(rawInput) {
  const input = typeof rawInput === 'string' ? rawInput.trim().toLowerCase() : ''
  if (input === '' || input === 'status' || input === 'show') return { kind: 'status' }
  if (input === 'on' || input === 'open' || input === 'enable') return { kind: 'on' }
  if (input === 'off' || input === 'close' || input === 'disable') return { kind: 'off' }
  if (input === 'refresh' || input === 'reload') return { kind: 'refresh' }
  if (input === 'path' || input === 'dir') return { kind: 'path' }
  if (input === 'help' || input === '?' || input === '--help' || input === '-h') return { kind: 'help' }
  return { kind: 'invalid', input }
}

/**
 * Short count line shared by status and refresh output.
 * @param {Record<string, number>} summary
 */
export function summaryLine(summary) {
  if (summary === undefined || summary === null) return 'no snapshot yet'
  return `${summary.plugins} installed bundles (${summary.activePlugins} active, ${summary.localPlugins} local) · ${summary.tools} tools · ${summary.skills} skills · ${summary.commands} commands · ${summary.mcpServers} MCP servers · ${summary.installable} official plugins installable`
}

/**
 * Render the complete state of the switch.
 * @param {{
 *   open: boolean,
 *   homeDir: string,
 *   config: { openToOtherAgents: boolean, announceInPrompt: boolean, includeOfficialCatalog: boolean, homeDir: string },
 *   catalog?: Record<string, any> | null,
 *   generatedAt?: string | null,
 *   profile?: string | null,
 *   dshVersion?: string | null,
 *   warning?: string | null,
 * }} state
 */
export function describeStatus(state) {
  const lines = []
  if (state.open) {
    lines.push('DSH home is OPEN for other agents.')
  } else {
    lines.push('DSH home is CLOSED. Other agents cannot see the plugin catalogue.')
  }
  lines.push(`  home: ${state.homeDir}`)
  lines.push(`  switch: openToOtherAgents = ${state.config.openToOtherAgents} · announceInPrompt = ${state.config.announceInPrompt} · includeOfficialCatalog = ${state.config.includeOfficialCatalog}`)
  if (state.profile || state.dshVersion) {
    lines.push(`  context: profile ${state.profile ?? 'unknown'} · DSH ${state.dshVersion ?? 'unknown version'}`)
  }
  if (state.open) {
    lines.push(`  snapshot: ${state.generatedAt ?? 'not written yet'}${state.warning ? ` (${state.warning})` : ''}`)
    if (state.catalog) lines.push(`  catalogue: ${summaryLine(state.catalog.summary)}`)
    lines.push('  files: HOME.md, PLUGINS.md, plugins.json, EXTENDING.md, INTEGRATING.md')
    lines.push('  others: CLI bin/dsh-home.mjs · MCP server bin/dsh-home-mcp.mjs (see INTEGRATING.md)')
    lines.push('  commands: /dsh-home off (close) · /dsh-home refresh (rebuild)')
  } else {
    lines.push('  files: HOME.md and plugins.json hold a closed notice only; no plugin list is published.')
    lines.push('  command: /dsh-home on (open for other agents)')
  }
  return lines.join('\n')
}

/** Human-readable help for the command. */
export const HELP_TEXT = [
  '/dsh-home — open or close the DSH home that this machine publishes for other agents.',
  '',
  '  /dsh-home            show whether the home is open, where it is, and what it contains',
  '  /dsh-home on         open the home: publish plugins, capabilities and extension docs for other agents',
  '  /dsh-home off        close the home: withdraw the catalogue and leave a closed notice',
  '  /dsh-home refresh    rebuild the snapshot from the live DSH runtime',
  '  /dsh-home path       print the home directory',
  '  /dsh-home help       show this help',
  '',
  'When open, DSH agents get the read-only `dsh_home` tool and a compact prompt pointer; other harnesses can read the home, run its CLI, or attach its MCP server (see INTEGRATING.md in the home).',
].join('\n')
