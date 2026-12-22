import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCatalog,
  bundleState,
  CORE_BUNDLES,
  cleanText,
  closedState,
  joinDisplayPath,
  localPathOf,
  pickLocalized,
  renderClosedHome,
  renderExtending,
  renderHome,
  renderIntegrating,
  renderPlugins,
  renderPromptContext,
  SCHEMA,
} from '../lib/catalog.js'
import { sampleCatalog, sampleInput } from './fixtures.mjs'
import { normalizeConfig, validateConfig, Config, DEFAULT_CONFIG } from '../lib/config.js'

test('localized text: strings, en preference, fallback and empty values', () => {
  assert.equal(pickLocalized('plain'), 'plain')
  assert.equal(pickLocalized({ en: 'English', zh: '中文' }), 'English')
  assert.equal(pickLocalized({ en: 'English', zh: '中文' }, 'zh'), '中文')
  assert.equal(pickLocalized({ zh: '只有中文' }), '只有中文')
  assert.equal(pickLocalized(undefined), '')
  assert.equal(pickLocalized(null), '')
  assert.equal(pickLocalized({ en: '', zh: 'x' }), 'x')
})

test('cleanText collapses whitespace and caps with an ellipsis', () => {
  assert.equal(cleanText('  a\n\n b\tc  '), 'a b c')
  assert.equal(cleanText('abcdef', 4), 'abc…')
  assert.equal(cleanText(undefined), '')
  assert.equal(cleanText(123), '')
})

test('localPathOf handles link: and file: only', () => {
  assert.equal(localPathOf({ source: 'link:D:/game/LetLLMCook/dsh-home' }, 'C:\\p'), 'D:/game/LetLLMCook/dsh-home')
  assert.equal(localPathOf({ source: 'file:C:\\work\\plug\\' }, 'C:\\p'), 'C:\\work\\plug')
  assert.equal(localPathOf({ source: 'file:///D:/work/plug' }, 'C:\\p'), 'D:/work/plug')
  assert.equal(localPathOf({ source: '@scope/pkg@1.0.0', availability: 'profile', name: '@scope/pkg' }, 'C:/profile'), null)
  assert.equal(localPathOf({ availability: 'installation', name: '@deepseek-ai/x' }, 'C:/profile'), null)
  assert.equal(localPathOf({ availability: 'profile', name: '@deepseek-ai/dsh-desktop-host' }, 'C:/profile'), null)
})

test('joinDisplayPath follows the home separator style', () => {
  assert.equal(joinDisplayPath('C:\\Users\\tester\\.dsh\\home', 'bin/dsh-home.mjs'), 'C:\\Users\\tester\\.dsh\\home\\bin\\dsh-home.mjs')
  assert.equal(joinDisplayPath('/home/tester/.dsh/home/', 'bin/dsh-home.mjs'), '/home/tester/.dsh/home/bin/dsh-home.mjs')
})

test('bundleState derives state from selection and rows', () => {
  assert.equal(bundleState({ enabled: true }, [{ phase: 'active', enabled: true }]), 'active')
  assert.equal(bundleState({ enabled: true }, [{ phase: 'failed', enabled: true }]), 'failed')
  assert.equal(bundleState({ enabled: true }, [{ phase: 'pending', enabled: true }]), 'pending')
  assert.equal(bundleState({ enabled: true }, []), 'active')
  assert.equal(bundleState({ enabled: false }, []), 'disabled')
  assert.equal(bundleState({ enabled: false, availability: 'missing' }, []), 'missing')
  assert.equal(bundleState({ enabled: true, error: { code: 'x' } }, []), 'failed')
})

test('catalogue keeps installed bundles, omits framework rows, sorts local first', () => {
  const catalog = sampleCatalog()
  assert.equal(catalog.schema, SCHEMA)
  assert.equal(catalog.open, true)
  assert.equal(catalog.generatedAt, '2026-12-22T15:00:00.000Z')
  assert.deepEqual(catalog.plugins.map(plugin => plugin.name), [
    '@local/dsh-home',
    '@local/modeling-toolkit-mcp',
    '@local/paused-plugin',
    '@deepseek-ai/dsh-base',
    '@deepseek-ai/dsh-web-app',
  ])
  const home = catalog.plugins.find(plugin => plugin.name === '@local/dsh-home')
  assert.equal(home.origin, 'local')
  assert.equal(home.localPath, 'D:/game/LetLLMCook/dsh-home')
  assert.equal(home.state, 'active', 'own row is treated as active while the plugin loads')
  assert.equal(home.rows[0].phase, 'active')
  assert.equal(home.rows[0].entryId, 'dsh-home')

  const modeling = catalog.plugins.find(plugin => plugin.name === '@local/modeling-toolkit-mcp')
  assert.equal(modeling.state, 'failed')
  assert.equal(modeling.rows[0].phase, 'active')
  assert.equal(modeling.rows[1].phase, 'failed')
  assert.equal(modeling.rows[1].diagnostic, 'server did not start')

  const paused = catalog.plugins.find(plugin => plugin.name === '@local/paused-plugin')
  assert.equal(paused.state, 'disabled')
  assert.equal(paused.installed, true)

  const base = catalog.plugins.find(plugin => plugin.name === '@deepseek-ai/dsh-base')
  assert.equal(base.framework, true)
  assert.equal(base.state, 'active')
  assert.equal(base.rows, undefined)
  assert.equal(base.rowCount, 2)
  assert.equal(base.origin, 'official')
  assert.equal(base.description, 'Core runtime and tools.')

  assert.deepEqual(catalog.installable.map(item => item.name), ['@deepseek-ai/dsh-experimental-terminal-bundle'])
  assert.equal(catalog.installable[0].spec, '@deepseek-ai/dsh-experimental-terminal-bundle@0.3.0-rc.2')
  assert.equal(catalog.summary.plugins, 5)
  assert.equal(catalog.summary.activePlugins, 3)
  assert.equal(catalog.summary.localPlugins, 3)
  assert.equal(catalog.summary.frameworkBundles, 2)
  assert.equal(catalog.summary.tools, 3)
  assert.equal(catalog.summary.skills, 2)
  assert.equal(catalog.summary.commands, 2)
  assert.equal(catalog.summary.mcpServers, 2)
  assert.equal(catalog.summary.installable, 1)
})

test('capabilities are de-duplicated, normalized and sorted', () => {
  const catalog = sampleCatalog()
  assert.deepEqual(catalog.capabilities.tools.map(tool => tool.name), ['dsh_home', 'read_file', 'run_code'])
  assert.equal(catalog.capabilities.tools.find(tool => tool.name === 'read_file').description, 'Read a file from disk.')
  assert.equal(catalog.capabilities.tools.find(tool => tool.name === 'dsh_home').deferred, true)
  assert.deepEqual(catalog.capabilities.skills.map(skill => skill.name), ['dsh-doc', 'office'])
  assert.equal(catalog.capabilities.skills[0].provider, 'runtime')
  assert.deepEqual(catalog.capabilities.commands.map(command => command.name), ['dsh-home', 'goal'])
  assert.deepEqual(catalog.capabilities.mcpServers.map(server => [server.name, server.status]), [['blender', 'connected'], ['godot', 'failed']])
})

test('official catalogue can be switched off', () => {
  const catalog = sampleCatalog({ includeOfficialCatalog: false })
  assert.deepEqual(catalog.installable, [])
  assert.equal(catalog.summary.installable, 0)
})

test('official installable entries get a name@version spec; framework titles are readable', () => {
  const catalog = buildCatalog({
    generatedAt: '2026-01-01T00:00:00.000Z',
    dsh: {},
    home: { dir: '/tmp/home', node: 'node', cli: 'bin/dsh-home', cliMjs: 'bin/dsh-home.mjs', mcp: 'bin/dsh-home-mcp.mjs' },
    bundles: [
      { name: '@deepseek-ai/dsh-web-app', enabled: true, installed: false, official: false, availability: 'installation', version: '0.3.0-rc.2', rows: [] },
      { name: '@deepseek-ai/dsh-experimental-terminal-bundle', enabled: false, installed: false, official: true, availability: 'installation', version: '0.3.0-rc.2', rows: [] },
    ],
  })
  const framework = catalog.plugins.find(plugin => plugin.name === '@deepseek-ai/dsh-web-app')
  assert.equal(framework.title, 'DSH web app')
  assert.equal(framework.origin, 'official', 'core bundles are official even when listBundles marks official=false')
  assert.equal(framework.framework, true)
  assert.deepEqual(catalog.installable.map(item => [item.name, item.spec]), [
    ['@deepseek-ai/dsh-experimental-terminal-bundle', '@deepseek-ai/dsh-experimental-terminal-bundle@0.3.0-rc.2'],
  ])
})

test('warnings survive into the catalogue but not when empty', () => {
  const plain = sampleCatalog()
  assert.equal('warnings' in plain, false)
  const warned = sampleCatalog({ warnings: [{ source: 'tools', message: 'registry unavailable' }] })
  assert.deepEqual(warned.warnings, [{ source: 'tools', message: 'registry unavailable' }])
})

test('buildCatalog tolerates missing inputs', () => {
  const catalog = buildCatalog({
    generatedAt: '2026-01-01T00:00:00.000Z',
    dsh: {},
    home: { dir: '/tmp/home', node: 'node', cli: 'bin/dsh-home', cliMjs: 'bin/dsh-home.mjs', mcp: 'bin/dsh-home-mcp.mjs' },
  })
  assert.equal(catalog.plugins.length, 0)
  assert.equal(catalog.installable.length, 0)
  assert.equal(catalog.capabilities.tools.length, 0)
  assert.equal(catalog.summary.plugins, 0)
})

test('HOME.md orients a visiting agent and stays compact', () => {
  const catalog = sampleCatalog()
  const home = renderHome(catalog)
  assert.match(home, /^# DSH home\n/)
  assert.match(home, /open/i)
  assert.match(home, /DSH: `0\.3\.0-rc\.2` · profile: `desktop`/)
  assert.match(home, /PLUGINS\.md/)
  assert.match(home, /EXTENDING\.md/)
  assert.match(home, /INTEGRATING\.md/)
  assert.match(home, /Local plugins on this machine: DSH home \(`@local\/dsh-home`\)/)
  assert.match(home, /5 installed bundles \(3 active, 3 local\/user-installed, 2 built-in framework\)/)
  assert.match(home, /3 tools · 2 skills · 2 commands · 2 MCP servers/)
  assert.match(home, /not an execution bridge/)
  assert.match(home, /Do not open the home on a machine where that inventory must stay private/)
  assert.ok(home.length < 5000, `HOME.md should stay small, got ${home.length}`)
})

test('PLUGINS.md lists plugins, installable options and capabilities', () => {
  const catalog = sampleCatalog()
  const md = renderPlugins(catalog)
  assert.match(md, /^# DSH plugins\n/)
  assert.match(md, /## Local \/ user-installed plugins/)
  assert.match(md, /### DSH home/)
  assert.match(md, /Source: `D:\/game\/LetLLMCook\/dsh-home`/)
  assert.match(md, /State: \*\*disabled\*\* · origin: local/)
  assert.match(md, /### Modeling toolkit MCP/)
  assert.match(md, /Activation error|failed/)
  assert.match(md, /## Built-in framework bundles/)
  assert.match(md, /DSH base/)
  assert.doesNotMatch(md, /### DSH base/, 'framework bundles are summarized, not expanded into rows')
  assert.match(md, /## Available to install from the DSH official catalogue/)
  assert.match(md, /Persistent terminals/)
  assert.match(md, /## Capabilities available inside DSH/)
  assert.match(md, /- `dsh_home` _\(loaded on demand\)_ — Read the DSH home\./)
  assert.match(md, /### Commands \(2\)/)
  assert.match(md, /- `\/dsh-home` — Open or close the DSH home/)
  assert.match(md, /### MCP servers \(2\)/)
  assert.match(md, /- `godot` — failed/)
})

test('EXTENDING.md explains the bundle model with the real paths', () => {
  const catalog = sampleCatalog()
  const md = renderExtending(catalog)
  assert.match(md, /# Extending DSH/)
  assert.match(md, /dsh\.bundle\.patch/)
  assert.match(md, /export function apply\(ctx, config\)/)
  assert.match(md, /install_bundle/)
  assert.match(md, /cordis_inspect/)
  assert.match(md, /dsh-doc/)
  assert.match(md, /D:\\apps\\dsh\\node_modules\\@deepseek-ai\\dsh-agent-preset\\skills\\dsh-doc\\SKILL\.md/)
  assert.match(md, /Working examples on this machine/)
  assert.match(md, /`@local\/dsh-home` at `D:\/game\/LetLLMCook\/dsh-home`/)
  assert.match(md, /linked local bundle resolves imports from its own directory/)
})

test('INTEGRATING.md gives copy-pasteable CLI, MCP and TOML/JSON snippets', () => {
  const catalog = sampleCatalog()
  const md = renderIntegrating(catalog)
  assert.match(md, /# Connecting another agent to this home/)
  assert.match(md, /DSH home: C:\\Users\\tester\\\.dsh\\home\\HOME\.md/)
  assert.match(md, /"D:\\apps\\dsh\\node\.exe" "C:\\Users\\tester\\\.dsh\\home\\bin\\dsh-home\.mjs" list/)
  assert.match(md, /\[mcp_servers\.dsh-home\]/)
  assert.match(md, /command = 'D:\\apps\\dsh\\node\.exe'/)
  assert.match(md, /"mcpServers"/)
  assert.match(md, /"command": "D:\\\\apps\\\\dsh\\\\node\.exe"/)
  assert.match(md, /dsh_home_status/)
})

test('closed state carries no plugin, capability or extension facts', () => {
  const state = closedState({
    generatedAt: '2026-12-22T15:01:00.000Z',
    dsh: { version: '0.3.0-rc.2', home: 'C:\\Users\\tester\\.dsh', profile: 'desktop' },
    homeDir: 'C:\\Users\\tester\\.dsh\\home',
  })
  assert.equal(state.open, false)
  assert.equal(state.schema, SCHEMA)
  assert.equal('plugins' in state, false)
  assert.equal('capabilities' in state, false)
  assert.equal('installable' in state, false)
  const text = JSON.stringify(state)
  assert.doesNotMatch(text, /@local\/dsh-home/)
  assert.doesNotMatch(text, /read_file/)
  const md = renderClosedHome(state)
  assert.match(md, /currently closed/i)
  assert.match(md, /\/dsh-home on/)
  assert.match(md, /openToOtherAgents/)
  assert.doesNotMatch(md, /DSH home \(`@local/)
  assert.doesNotMatch(md, /EXTENDING\.md/)
})

test('prompt context names the home, local plugins and counts without a timestamp', () => {
  const catalog = sampleCatalog()
  const line = renderPromptContext(catalog)
  assert.match(line, /DSH home is open to other agents at "C:\\\\Users\\\\tester\\\\.dsh\\\\home"/)
  assert.match(line, /5 installed bundles \(3 active, 3 local\)/)
  assert.match(line, /Local plugins: DSH home, Modeling toolkit MCP, Paused plugin\./)
  assert.match(line, /Use dsh_home/)
  assert.doesNotMatch(line, /2026-12-22/, 'no timestamp, so an unchanged inventory keeps the same context text')
  assert.ok(line.length < 700)
})

test('Config validates booleans and unknown fields, applies defaults', () => {
  assert.deepEqual(validateConfig(undefined), { value: { ...DEFAULT_CONFIG } })
  assert.deepEqual(validateConfig({ openToOtherAgents: false }).value, { ...DEFAULT_CONFIG, openToOtherAgents: false })
  assert.equal(Config['~standard'].version, 1)
  assert.equal(Config['~standard'].vendor, 'dsh-home')

  const badType = validateConfig({ openToOtherAgents: 'yes' })
  assert.ok(Array.isArray(badType.issues))
  assert.match(badType.issues[0].message, /openToOtherAgents must be a boolean/)
  assert.deepEqual(badType.issues[0].path, [{ key: 'openToOtherAgents' }])

  const unknown = validateConfig({ openToOtherAgent: true })
  assert.match(unknown.issues[0].message, /Unknown DSH home config field/)
  assert.deepEqual(unknown.issues[0].path, [{ key: 'openToOtherAgent' }])

  assert.equal(validateConfig([]).issues.length, 1)
  assert.equal(validateConfig('x').issues.length, 1)
})

test('normalizeConfig tolerates unknown fields and bad values', () => {
  assert.deepEqual(normalizeConfig({ openToOtherAgents: false, announceInPrompt: 'nope', extra: 1 }), {
    ...DEFAULT_CONFIG,
    openToOtherAgents: false,
  })
  assert.deepEqual(normalizeConfig({ homeDir: 'D:\\homes\\mine' }).homeDir, 'D:\\homes\\mine')
  assert.deepEqual(normalizeConfig(null), { ...DEFAULT_CONFIG })
})

test('CORE_BUNDLES covers only framework packages', () => {
  assert.equal(CORE_BUNDLES.has('@deepseek-ai/dsh-base'), true)
  assert.equal(CORE_BUNDLES.has('@local/dsh-home'), false)
})
