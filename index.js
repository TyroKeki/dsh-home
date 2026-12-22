/**
 * Host half of @local/dsh-home.
 *
 * While the `openToOtherAgents` switch is on, this plugin publishes a "home"
 * for other agents under <DSH_HOME>/home (default): a readable catalogue of
 * the plugins DSH has, the capabilities it exposes, and how to extend it.
 * It also gives DSH's own agents a read-only `dsh_home` tool and a compact
 * runtime-context pointer. `/dsh-home on|off|status|refresh` is the user switch.
 *
 * The home is a persisted snapshot: it remains readable while DSH is stopped
 * and is rebuilt when the plugin activates or the live composition changes.
 * Closing writes a closed notice and withdraws the catalogue.
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile, chmod } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Config, normalizeConfig } from './lib/config.js'
import {
  buildCatalog,
  closedState,
  renderClosedHome,
  renderExtending,
  renderHome,
  renderIntegrating,
  renderPlugins,
  renderPromptContext,
} from './lib/catalog.js'
import { HELP_TEXT, USAGE, describeStatus, parseControlInput } from './lib/control.js'
import { findEntries, filterView, renderListView, renderMatches } from './bin/dsh-home.mjs'

export const name = 'dsh-home'
export { Config }

const PLUGIN_ROOT = path.dirname(fileURLToPath(import.meta.url))
const FILES = {
  home: 'HOME.md',
  plugins: 'PLUGINS.md',
  json: 'plugins.json',
  extending: 'EXTENDING.md',
  integrating: 'INTEGRATING.md',
}
const REFRESH_DEBOUNCE_MS = 400
const SNAPSHOT_FRESH_MS = 15_000

/* -------------------------------------------------------------------------- */
/* environment and paths                                                      */
/* -------------------------------------------------------------------------- */

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** @param {number} ms */
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** @param {string} file */
async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Resolve the configured home directory. Empty means <DSH_HOME>/home; `~` is
 * the user's home; a relative path is resolved against DSH_HOME.
 * @param {string} raw
 * @param {string} dshHome
 */
export function resolveHomeDir(raw, dshHome) {
  if (typeof raw !== 'string' || raw.trim() === '') return path.join(dshHome, 'home')
  let value = raw.trim()
  if (value === '~') value = homedir()
  else if (value.startsWith('~/') || value.startsWith('~\\')) value = path.join(homedir(), value.slice(2))
  if (!path.isAbsolute(value)) value = path.resolve(dshHome, value)
  return value
}

/**
 * Find a real `node` executable to use in generated CLI wrappers and MCP
 * snippets. DSH Desktop ships one beside its Electron executable; when DSH
 * runs from npm, `node` is normally on PATH already.
 * @returns {string}
 */
export function detectNodeExecutable() {
  const candidates = []
  const platform = process.platform
  if (/^node(\.exe)?$/i.test(path.basename(process.execPath))) candidates.push(process.execPath)
  const envExe = process.env.DSH_NODE_EXECUTABLE
  if (typeof envExe === 'string' && envExe !== '') {
    candidates.push(path.join(path.dirname(envExe), 'resources', 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', platform === 'win32' ? 'node.exe' : 'node'))
  }
  if (typeof process.resourcesPath === 'string' && process.resourcesPath !== '') {
    candidates.push(path.join(process.resourcesPath, 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', platform === 'win32' ? 'node.exe' : 'node'))
  }
  const installDir = process.env.DSH_INSTALL_DIR
  if (typeof installDir === 'string') {
    const marker = `${path.sep}resources${path.sep}`
    const index = installDir.indexOf(marker)
    if (index > 0) {
      candidates.push(path.join(installDir.slice(0, index), 'resources', 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', platform === 'win32' ? 'node.exe' : 'node'))
    }
  }
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate
    } catch { /* keep looking */ }
  }
  return 'node'
}

/**
 * @param {string} homeDir
 * @param {string} rel
 */
function homeFile(homeDir, rel) {
  return path.join(homeDir, ...rel.split('/'))
}

/* -------------------------------------------------------------------------- */
/* atomic generated files                                                     */
/* -------------------------------------------------------------------------- */

/**
 * @param {string} file
 * @param {string} text
 * @param {number | undefined} [mode]
 */
async function writeFileAtomic(file, text, mode) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, text, mode === undefined ? 'utf8' : { encoding: 'utf8', mode })
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(temp, file)
      return
    } catch (error) {
      if (attempt < 5 && ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) {
        await delay(20 * (attempt + 1))
        continue
      }
      await rm(temp, { force: true }).catch(() => {})
      throw error
    }
  }
}

/**
 * @param {string} file
 * @param {string} text
 * @param {number | undefined} [mode]
 */
async function writeIfChanged(file, text, mode) {
  try {
    const current = await readFile(file, 'utf8')
    if (current === text) return
  } catch { /* not there yet */ }
  await writeFileAtomic(file, text, mode)
}

/** Write the static CLI, MCP server and wrappers that live beside the snapshot. */
async function syncBin(homeDir, nodeExe) {
  const binDir = path.join(homeDir, 'bin')
  await mkdir(binDir, { recursive: true })
  for (const file of ['dsh-home.mjs', 'dsh-home-mcp.mjs']) {
    const source = await readFile(path.join(PLUGIN_ROOT, 'bin', file), 'utf8')
    await writeIfChanged(path.join(binDir, file), source)
  }
  const quotedNode = /\s/.test(nodeExe) ? `"${nodeExe}"` : nodeExe
  if (process.platform === 'win32') {
    const cmd = [
      '@echo off',
      'setlocal',
      `${quotedNode} "%~dp0dsh-home.mjs" %*`,
      '',
    ].join('\r\n')
    await writeIfChanged(path.join(binDir, 'dsh-home.cmd'), cmd)
  } else {
    const sh = [
      '#!/bin/sh',
      `exec ${quotedNode} "$(dirname "$0")/dsh-home.mjs" "$@"`,
      '',
    ].join('\n')
    const wrapper = path.join(binDir, 'dsh-home')
    await writeIfChanged(wrapper, sh)
    await chmod(wrapper, 0o755).catch(() => {})
  }
}

/** @param {string} homeDir @param {Record<string, any>} state */
async function writeClosedHome(homeDir, state) {
  await writeFileAtomic(path.join(homeDir, FILES.json), `${JSON.stringify(closedState(state), null, 2)}\n`)
  await writeFileAtomic(path.join(homeDir, FILES.home), renderClosedHome(state))
  for (const stale of [FILES.plugins, FILES.extending, FILES.integrating]) {
    await rm(path.join(homeDir, stale), { force: true }).catch(() => {})
  }
}

/** @param {string} homeDir @param {Record<string, any>} catalog */
async function writeOpenHome(homeDir, catalog) {
  await writeFileAtomic(path.join(homeDir, FILES.json), `${JSON.stringify(catalog, null, 2)}\n`)
  await writeFileAtomic(path.join(homeDir, FILES.home), renderHome(catalog))
  await writeFileAtomic(path.join(homeDir, FILES.plugins), renderPlugins(catalog))
  await writeFileAtomic(path.join(homeDir, FILES.extending), renderExtending(catalog))
  await writeFileAtomic(path.join(homeDir, FILES.integrating), renderIntegrating(catalog))
}

/* -------------------------------------------------------------------------- */
/* live collection                                                            */
/* -------------------------------------------------------------------------- */

const FIBER_PHASES = { 0: 'pending', 1: 'loading', 2: 'active', 3: 'failed', 4: null, 5: 'unloading' }

/** Fallback when pluginManager is not composed: project Loader entries directly. */
function loaderPlugins(ctx) {
  const loader = ctx.get('loader')
  if (!loader || typeof loader.entries !== 'function') return []
  const out = []
  try {
    for (const entry of loader.entries()) {
      if (entry?.options?.group === true) continue
      const fiber = entry.fiber
      const phase = fiber === undefined ? null : (FIBER_PHASES[fiber.state] ?? null)
      out.push({
        entryId: typeof entry.id === 'string' ? entry.id : String(entry.id),
        moduleName: entry.options?.name,
        enabled: entry.disabled !== true,
        fiberPhase: phase,
      })
    }
  } catch { /* partial */ }
  return out
}

/** @param {any} status */
function mcpStatusText(status) {
  if (typeof status === 'string') return status
  if (status && typeof status === 'object') return typeof status.state === 'string' ? status.state : 'unknown'
  return 'unknown'
}

/**
 * Read every live fact the catalogue uses, one source at a time so a single
 * failure only produces a warning.
 * @param {any} ctx
 * @param {{ includeOfficialCatalog: boolean }} config
 * @param {{ homeDir: string, nodeExe: string, info: any }} env
 */
async function collectInputs(ctx, config, env) {
  const warnings = []
  let bundles = []
  let plugins = []

  const manager = ctx.get('pluginManager')
  if (manager && typeof manager.listBundles === 'function' && typeof manager.listPlugins === 'function') {
    try {
      bundles = await manager.listBundles()
    } catch (error) {
      warnings.push({ source: 'pluginManager.listBundles', message: messageOf(error) })
    }
    try {
      plugins = await manager.listPlugins()
    } catch (error) {
      warnings.push({ source: 'pluginManager.listPlugins', message: messageOf(error) })
    }
  } else {
    warnings.push({ source: 'pluginManager', message: 'plugin management is not composed in this profile; bundle metadata is unavailable' })
    plugins = loaderPlugins(ctx)
  }

  let tools = []
  try {
    const registry = ctx.get('tools')
    if (registry && typeof registry.getAll === 'function') {
      // The unscoped view only sees host-level registrations. Union what each
      // live agent can actually call so preset tools (fs, shell, web, ...)
      // appear in the catalogue too.
      const collected = new Map()
      const agentRegistry = ctx.get('agents')
      const liveAgents = agentRegistry && typeof agentRegistry.list === 'function' ? agentRegistry.list() : []
      let anyScoped = false
      for (const agent of liveAgents) {
        let visible = []
        try { visible = registry.getAll(agent) ?? [] } catch { continue }
        if (visible.length > 0) anyScoped = true
        for (const definition of visible) {
          if (definition && typeof definition.name === 'string' && !collected.has(definition.name)) collected.set(definition.name, definition)
        }
      }
      if (!anyScoped) {
        for (const definition of registry.getAll() ?? []) {
          if (definition && typeof definition.name === 'string' && !collected.has(definition.name)) collected.set(definition.name, definition)
        }
      }
      tools = [...collected.values()]
    }
  } catch (error) {
    warnings.push({ source: 'tools', message: messageOf(error) })
  }

  let skills = []
  try {
    const registry = ctx.get('skills')
    if (registry && typeof registry.list === 'function') {
      // Skills are layered per agent scope (and discovered from the agent's
      // cwd); the unscoped list only sees the global layer. Union every live
      // agent's view, exactly as the skill tool builds its lookup.
      const collected = new Map()
      const agentRegistry = ctx.get('agents')
      const liveAgents = agentRegistry && typeof agentRegistry.list === 'function' ? agentRegistry.list() : []
      const workingDirectory = ctx.get('workingDirectory')
      const signal = new AbortController().signal
      let anyScoped = false
      for (const agent of liveAgents) {
        let options = { signal, scope: agent }
        try {
          const host = workingDirectory && typeof workingDirectory.host === 'function' ? workingDirectory.host(agent.session) : undefined
          const cwd = host?.cwd ?? (workingDirectory && typeof workingDirectory.get === 'function' ? workingDirectory.get(agent.session) : undefined)
          options = { ...(typeof cwd === 'string' && cwd !== '' ? { cwd } : {}), ...(host?.id !== undefined ? { host: host.id } : {}), signal, scope: agent }
        } catch { /* fall back to scope only */ }
        let visible = []
        try { visible = await registry.list(options) ?? [] } catch { continue }
        if (visible.length > 0) anyScoped = true
        for (const skill of visible) {
          if (skill && typeof skill.name === 'string' && !collected.has(skill.name)) collected.set(skill.name, skill)
        }
      }
      if (!anyScoped) {
        for (const skill of await registry.list({ signal }) ?? []) {
          if (skill && typeof skill.name === 'string' && !collected.has(skill.name)) collected.set(skill.name, skill)
        }
      }
      skills = [...collected.values()]
    }
  } catch (error) {
    warnings.push({ source: 'skills', message: messageOf(error) })
  }

  const commands = []
  try {
    const registry = ctx.get('commands')
    const registryAgents = ctx.get('agents')
    if (registry && typeof registry.list === 'function' && registryAgents && typeof registryAgents.list === 'function') {
      const seen = new Map()
      for (const agent of registryAgents.list()) {
        let descriptors = []
        try { descriptors = registry.list(agent) ?? [] } catch { continue }
        for (const descriptor of descriptors) {
          if (typeof descriptor?.name !== 'string' || seen.has(descriptor.name)) continue
          seen.set(descriptor.name, { name: descriptor.name, description: descriptor.description ?? '' })
        }
      }
      commands.push(...seen.values())
    }
  } catch (error) {
    warnings.push({ source: 'commands', message: messageOf(error) })
  }

  let mcpServers = []
  try {
    const manager = ctx.get('mcpManager')
    if (manager && typeof manager.list === 'function') {
      mcpServers = manager.list().map(server => ({
        name: server.name,
        status: mcpStatusText(server.status),
        configured: server.configured !== false,
      }))
    }
  } catch (error) {
    warnings.push({ source: 'mcpManager', message: messageOf(error) })
  }

  return {
    generatedAt: new Date().toISOString(),
    includeOfficialCatalog: config.includeOfficialCatalog,
    ownEntryId: typeof ctx.fiber?.entry?.id === 'string' ? ctx.fiber.entry.id : null,
    dsh: env.info,
    home: {
      dir: env.homeDir,
      node: env.nodeExe,
      cli: process.platform === 'win32' ? 'bin/dsh-home.cmd' : 'bin/dsh-home',
      cliMjs: 'bin/dsh-home.mjs',
      mcp: 'bin/dsh-home-mcp.mjs',
    },
    bundles,
    plugins,
    tools,
    skills,
    commands,
    mcpServers,
    warnings,
  }
}

/* -------------------------------------------------------------------------- */
/* the Host plugin                                                            */
/* -------------------------------------------------------------------------- */

/**
 * @param {any} ctx Cordis plugin context.
 * @param {Record<string, any>} rawConfig
 */
export async function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const open = config.openToOtherAgents === true
  // The Host process does not inherit the DSH_* variables that shell tool
  // calls receive. Ask the composed profile context instead, and fall back to
  // the environment for non-profile launches.
  const profileContext = ctx.get('profileContext')
  // profileContext.installAnchor is the absolute path of the installed dsh
  // package's package.json (a file inside the app package), not a directory.
  const rawAnchor = profileContext?.installAnchor ?? process.env.DSH_INSTALL_DIR ?? null
  const installDir = typeof rawAnchor === 'string' && rawAnchor !== ''
    ? (/\.(json|mjs|cjs|js)$/i.test(rawAnchor) ? path.dirname(rawAnchor) : rawAnchor)
    : null
  const env = {
    info: {
      version: typeof process.env.DSH_CLIENT_VERSION === 'string' && process.env.DSH_CLIENT_VERSION !== '' ? process.env.DSH_CLIENT_VERSION : null,
      home: profileContext?.home ?? (process.env.DSH_HOME || path.join(homedir(), '.dsh')),
      profile: profileContext?.name ?? process.env.DSH_PROFILE ?? null,
      profileDir: profileContext?.dir ?? process.env.DSH_PROFILE_DIR ?? null,
      installDir,
    },
    homeDir: '',
    nodeExe: detectNodeExecutable(),
  }
  env.homeDir = resolveHomeDir(config.homeDir, env.info.home)
  const { homeDir } = env

  if (env.info.installDir) {
    const manifest = await readJson(path.join(env.info.installDir, 'package.json'))
    if (typeof manifest?.version === 'string') env.info.version = manifest.version
  }

  await mkdir(homeDir, { recursive: true })
  await syncBin(homeDir, env.nodeExe)

  // Mutable state shared by the tool, context, command and refresh timers.
  const state = {
    snapshot: null,
    snapshotAt: 0,
    refreshing: null,
    lastError: null,
    timer: null,
    interval: null,
    disposed: false,
  }

  const statusState = () => ({
    open,
    homeDir,
    config,
    catalog: state.snapshot,
    generatedAt: state.snapshot?.generatedAt ?? null,
    profile: env.info.profile,
    dshVersion: env.info.version,
    warning: state.lastError,
  })

  /** Persist the switch through configEditor; returns a command result text. */
  async function setOpen(want) {
    if (config.openToOtherAgents === want) {
      return { kind: 'success', text: want ? 'DSH home is already open.' : 'DSH home is already closed.' }
    }
    const entry = ctx.fiber?.entry
    const editor = ctx.get('configEditor')
    if (entry === undefined || editor === undefined || typeof editor.editRow !== 'function') {
      return {
        kind: 'error',
        text: `Cannot persist the switch in this profile: configEditor or the dsh-home plugin entry is unavailable. Set "openToOtherAgents: ${want}" in the dsh-home plugin configuration instead.`,
      }
    }
    try {
      await editor.editRow(entry, current => ({
        ...(current !== null && typeof current === 'object' && !Array.isArray(current) ? current : {}),
        openToOtherAgents: want,
      }))
    } catch (error) {
      return { kind: 'error', text: `Could not change the DSH home switch: ${messageOf(error)}` }
    }
    // The row reloads; read what the (new) plugin wrote to confirm the switch took effect.
    const published = await readJson(path.join(homeDir, FILES.json))
    const confirmed = published !== null && (published.open === true) === want
    if (!confirmed) {
      return {
        kind: 'success',
        text: `Saved openToOtherAgents: ${want}, but the home snapshot at ${homeDir} has not caught up yet. Run /dsh-home status to check.`,
      }
    }
    return {
      kind: 'success',
      text: want
        ? `DSH home is now OPEN for other agents at ${homeDir}.\nOther DSH agents get the read-only dsh_home tool and a prompt pointer; other harnesses can read HOME.md, use bin/dsh-home.mjs, or attach bin/dsh-home-mcp.mjs (see INTEGRATING.md).`
        : `DSH home is now CLOSED. The plugin catalogue has been withdrawn from ${homeDir}; HOME.md and plugins.json hold only a closed notice.`,
    }
  }

  /* ---- /dsh-home command (registered in both states) -------------------- */

  const commandHandler = async (invocation) => {
    const parsed = parseControlInput(invocation?.rawInput)
    switch (parsed.kind) {
      case 'help':
        return { kind: 'success', text: HELP_TEXT }
      case 'invalid':
        return { kind: 'error', text: `Unknown /dsh-home input "${parsed.input}".\n${USAGE}` }
      case 'path':
        return { kind: 'success', text: homeDir }
      case 'status':
        return { kind: 'success', text: describeStatus(statusState()) }
      case 'refresh': {
        if (!open) return { kind: 'error', text: 'DSH home is closed. Run /dsh-home on first.' }
        try {
          await refreshNow()
          return { kind: 'success', text: `DSH home snapshot refreshed.\n${describeStatus(statusState())}` }
        } catch (error) {
          return { kind: 'error', text: `Could not refresh the DSH home snapshot: ${messageOf(error)}` }
        }
      }
      case 'on':
      case 'off':
        return setOpen(parsed.kind === 'on')
      default:
        return { kind: 'error', text: USAGE }
    }
  }

  const registerCommand = async () => {
    try {
      const binding = ctx.inject(['commands'], (commandCtx) => {
        commandCtx.commands.register({
          definitionId: '@local/dsh-home',
          name: 'dsh-home',
          description: 'Open or close the DSH home other agents can read (plugins, capabilities, extension guide)',
          input: { hint: '[status|on|off|refresh|path]' },
          handler: commandHandler,
        })
      })
      await Promise.race([Promise.resolve(binding).catch(() => {}), delay(500)])
    } catch (error) {
      ctx.logger?.warn?.(`dsh-home: could not register the /dsh-home command: ${messageOf(error)}`)
    }
  }

  /* ---- closed: write the closed notice, keep only the command ----------- */

  if (!open) {
    await writeClosedHome(homeDir, {
      generatedAt: new Date().toISOString(),
      dsh: { version: env.info.version, home: env.info.home, profile: env.info.profile },
      homeDir,
    })
    await registerCommand()
    return
  }

  /* ---- open: refresh machinery ------------------------------------------ */

  async function refreshNow() {
    if (state.disposed || !open) return null
    if (state.refreshing !== null) return state.refreshing
    state.refreshing = (async () => {
      try {
        const input = await collectInputs(ctx, config, env)
        const catalog = buildCatalog(input)
        await writeOpenHome(homeDir, catalog)
        state.snapshot = catalog
        state.snapshotAt = Date.now()
        state.lastError = null
        return catalog
      } catch (error) {
        state.lastError = messageOf(error)
        ctx.logger?.warn?.(`dsh-home: snapshot refresh failed: ${state.lastError}`)
        throw error
      } finally {
        state.refreshing = null
      }
    })()
    return state.refreshing
  }

  function scheduleRefresh(waitMs = REFRESH_DEBOUNCE_MS) {
    if (state.disposed || !open) return
    if (state.timer !== null) clearTimeout(state.timer)
    state.timer = setTimeout(() => {
      state.timer = null
      if (!state.disposed) refreshNow().catch(() => { /* recorded in state.lastError */ })
    }, waitMs)
    state.timer.unref?.()
  }

  async function ensureFresh(force = false) {
    if (state.disposed) return
    if (state.refreshing !== null) { await state.refreshing.catch(() => {}); return }
    if (force || state.snapshot === null || Date.now() - state.snapshotAt > SNAPSHOT_FRESH_MS) {
      await refreshNow().catch(() => { /* lastError already set; the old snapshot stays usable */ })
    }
  }

  /* ---- dsh_home tool ----------------------------------------------------- */

  const homeTool = {
    name: 'dsh_home',
    host: 'independent',
    description: 'Read the DSH home that this DSH publishes for other agents: which plugins are installed, which official plugins can be installed, what tools, skills, commands and MCP servers DSH exposes, and how to extend DSH. Read-only. '
      + 'Actions: status (whether the home is open, where it lives, how fresh it is), list (plugins and capabilities, optionally filtered), get (details for one plugin or capability by name), docs (the extension guide). '
      + 'Use it when the user asks what DSH plugins or capabilities are available, what another agent could use from DSH, or how to extend DSH.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'list', 'get', 'docs'],
          description: 'status: switch state and home location. list: catalogue overview or a filtered section. get: one entry by name. docs: how to extend DSH.',
        },
        name: { type: 'string', description: 'For action "get": a plugin package name or title, installable plugin name, or a tool, skill, command or MCP server name.' },
        kind: {
          type: 'string',
          enum: ['all', 'plugin', 'installable', 'tool', 'skill', 'command', 'mcp', 'any'],
          description: 'For list/get: restrict to one section. "any" applies to get only; list defaults to all.',
        },
        query: { type: 'string', description: 'For action "list": case-insensitive substring filter over names, titles and descriptions.' },
        refresh: { type: 'boolean', description: 'Rebuild the snapshot from the live DSH runtime before answering (default false; stale snapshots refresh automatically).' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: typeof value?.text === 'string' ? value.text : JSON.stringify(value, null, 2) }],
    },
    isConcurrencySafe: () => true,
    async execute(rawArgs) {
      const args = rawArgs !== null && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {}
      const action = args.action
      if (!['status', 'list', 'get', 'docs'].includes(action)) {
        throw new Error(`dsh_home: "action" must be one of status, list, get, docs (got ${JSON.stringify(action)})`)
      }
      if (args.name !== undefined && typeof args.name !== 'string') throw new Error('dsh_home: "name" must be a string')
      if (args.kind !== undefined && typeof args.kind !== 'string') throw new Error('dsh_home: "kind" must be a string')
      if (args.query !== undefined && typeof args.query !== 'string') throw new Error('dsh_home: "query" must be a string')
      if (args.refresh !== undefined && typeof args.refresh !== 'boolean') throw new Error('dsh_home: "refresh" must be a boolean')

      await ensureFresh(args.refresh === true)

      if (action === 'status') {
        return { ok: true, open: true, text: describeStatus(statusState()) }
      }

      const closedText = () => describeStatus(statusState())
      const snap = state.snapshot
      if (snap === null) {
        return { ok: false, open: false, text: `DSH home is open but no snapshot could be built yet.${state.lastError ? ` Last error: ${state.lastError}` : ''}\n${closedText()}` }
      }

      if (action === 'docs') {
        try {
          const text = await readFile(path.join(homeDir, FILES.extending), 'utf8')
          return { ok: true, open: true, path: path.join(homeDir, FILES.extending), text }
        } catch (error) {
          return { ok: false, open: true, text: `The extension guide is not available at ${homeDir}: ${messageOf(error)}` }
        }
      }

      if (action === 'list') {
        const kind = typeof args.kind === 'string' ? args.kind : 'all'
        const query = typeof args.query === 'string' ? args.query : ''
        const view = filterView(snap, { kind, query })
        const result = {
          ok: true,
          open: true,
          text: `${renderListView(view, snap)}\n\nFull catalogue: ${path.join(homeDir, FILES.plugins)}\nMachine-readable: ${path.join(homeDir, FILES.json)}`,
          kind: view.kind,
        }
        if (view.buckets.includes('plugin')) result.plugins = view.plugins.length
        return result
      }

      // get
      const target = typeof args.name === 'string' ? args.name.trim() : ''
      if (target === '') throw new Error('dsh_home: action "get" needs a non-empty "name"')
      const kind = typeof args.kind === 'string' ? args.kind : 'any'
      const matches = findEntries(snap, target, kind)
      return {
        ok: matches.length > 0,
        open: true,
        text: `${renderMatches(matches, target)}\n\nFull catalogue: ${path.join(homeDir, FILES.plugins)}\nMachine-readable: ${path.join(homeDir, FILES.json)}`,
      }
    },
  }

  /* ---- register surfaces (tool, prompt pointer, command) ---------------- */

  async function bindOptional(services, callback) {
    try {
      const binding = ctx.inject(services, callback)
      await Promise.race([Promise.resolve(binding).catch(() => {}), delay(500)])
    } catch (error) {
      ctx.logger?.warn?.(`dsh-home: could not register ${services.join(', ')} consumer: ${messageOf(error)}`)
    }
  }

  await bindOptional(['tools'], (toolCtx) => {
    toolCtx.tools.register(homeTool)
  })

  if (config.announceInPrompt) {
    await bindOptional(['systemPrompt'], (promptCtx) => {
      promptCtx.systemPrompt.context({
        name: 'dsh-home',
        order: 230,
        interpolate: false,
        text: () => {
          const snap = state.snapshot
          if (snap === null || state.disposed) return ''
          return renderPromptContext(snap)
        },
      })
    })
  }

  await registerCommand()

  /* ---- first snapshot, listeners, timers --------------------------------- */

  await refreshNow()

  ctx.effect(() => () => {
    state.disposed = true
    if (state.timer !== null) { clearTimeout(state.timer); state.timer = null }
    if (state.interval !== null) { clearInterval(state.interval); state.interval = null }
  })

  // A follow-up refresh makes sure the snapshot includes contributions that
  // became visible just after the first collection (including this plugin's
  // own tool and command).
  scheduleRefresh(600)

  for (const event of ['plugin-manager/changed', 'plugin-manager/operation', 'tools/change', 'mcp-manager/status', 'internal/status']) {
    ctx.on(event, () => scheduleRefresh(event === 'internal/status' ? 1200 : REFRESH_DEBOUNCE_MS))
  }

  // Safety net: keep the published snapshot fresh even when an external edit
  // is applied by HMR without a manager event.
  state.interval = setInterval(() => {
    if (!state.disposed) refreshNow().catch(() => { /* recorded */ })
  }, 60_000)
  state.interval.unref?.()
}
