import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { sampleCatalog } from './fixtures.mjs'
import {
  closedMessage,
  defaultHomeDir,
  filterView,
  findEntries,
  isOpen,
  loadHome,
  normalizeKind,
  parseArgv,
  renderListView,
  renderMatches,
  runCli,
  statusText,
} from '../bin/dsh-home.mjs'
import { renderExtending, renderHome, renderIntegrating, renderPlugins, closedState } from '../lib/catalog.js'

const BIN = fileURLToPath(new URL('../bin/dsh-home.mjs', import.meta.url))

async function makeHome(catalog) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-home-test-'))
  if (catalog.open === true) {
    await writeFile(join(dir, 'plugins.json'), JSON.stringify(catalog, null, 2))
    await writeFile(join(dir, 'HOME.md'), renderHome(catalog))
    await writeFile(join(dir, 'PLUGINS.md'), renderPlugins(catalog))
    await writeFile(join(dir, 'EXTENDING.md'), renderExtending(catalog))
    await writeFile(join(dir, 'INTEGRATING.md'), renderIntegrating(catalog))
  } else {
    await writeFile(join(dir, 'plugins.json'), JSON.stringify(catalog, null, 2))
    await writeFile(join(dir, 'HOME.md'), '# DSH home\n\nclosed\n')
  }
  return dir
}

function capture() {
  const out = []
  const err = []
  return { out, err, io: { stdout: text => out.push(text), stderr: text => err.push(text) } }
}

test('defaultHomeDir is the parent of bin/', () => {
  assert.equal(defaultHomeDir(), fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, ''))
})

test('loadHome returns a closed state for missing or malformed files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-home-empty-'))
  const missing = loadHome(dir)
  assert.equal(missing.open, false)
  assert.equal(missing.missing, true)
  assert.match(missing.message, /No DSH home snapshot/)
  assert.equal(isOpen(missing), false)
  await writeFile(join(dir, 'plugins.json'), '{ not json')
  const invalid = loadHome(dir)
  assert.equal(invalid.open, false)
  assert.equal(invalid.invalid, true)
  await writeFile(join(dir, 'plugins.json'), JSON.stringify({ schema: 'other/v1', open: true }))
  const wrongSchema = loadHome(dir)
  assert.equal(wrongSchema.open, false)
  assert.match(wrongSchema.message, /not a dsh-home\/v1 snapshot/)
  assert.match(closedMessage(wrongSchema), /not a dsh-home\/v1 snapshot/)
})

test('normalizeKind accepts aliases and rejects nonsense', () => {
  assert.equal(normalizeKind(undefined), 'all')
  assert.equal(normalizeKind('plugins'), 'plugin')
  assert.equal(normalizeKind('Tools'), 'tool')
  assert.equal(normalizeKind('mcpServers'), 'mcp')
  assert.equal(normalizeKind('available'), 'installable')
  assert.equal(normalizeKind('nonsense'), null)
})

test('filterView: local only narrows to local plugins; kinds narrow sections', () => {
  const catalog = sampleCatalog()
  const local = filterView(catalog, { localOnly: true })
  assert.deepEqual(local.buckets, ['plugin'])
  assert.deepEqual(local.plugins.map(p => p.name), ['@local/dsh-home', '@local/modeling-toolkit-mcp', '@local/paused-plugin'])
  assert.equal(local.installable.length, 0)

  const tools = filterView(catalog, { kind: 'tool' })
  assert.deepEqual(tools.capabilities.tools.map(t => t.name), ['dsh_home', 'read_file', 'run_code'])
  assert.equal(tools.plugins.length, 0)
  assert.equal(tools.buckets.includes('skill'), false)

  const active = filterView(catalog, { activeOnly: true })
  assert.deepEqual(active.plugins.map(p => p.name), ['@local/dsh-home', '@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])

  const search = filterView(catalog, { query: 'blender' })
  assert.deepEqual(search.plugins.map(p => p.name), ['@local/modeling-toolkit-mcp'])
  assert.deepEqual(search.capabilities.mcpServers.map(s => s.name), ['blender'])

  const empty = filterView(catalog, { query: 'no-such-thing-anywhere' })
  assert.equal(empty.plugins.length + empty.installable.length + empty.capabilities.tools.length + empty.capabilities.skills.length + empty.capabilities.commands.length + empty.capabilities.mcpServers.length, 0)
})

test('findEntries ranks exact matches before partial ones and honors kind', () => {
  const catalog = sampleCatalog()
  const exact = findEntries(catalog, 'dsh-home')
  assert.ok(exact.length >= 2)
  assert.deepEqual(exact.slice(0, 2).map(m => m.kind), ['plugin', 'command'])

  const partial = findEntries(catalog, 'read')
  assert.ok(partial.some(m => m.kind === 'tool' && m.item.name === 'read_file'))

  const kindFiltered = findEntries(catalog, 'dsh-home', 'tool')
  assert.equal(kindFiltered.length, 0)
  const pluginOnly = findEntries(catalog, 'dsh-home', 'plugin')
  assert.deepEqual(pluginOnly.map(m => m.kind), ['plugin'])
  assert.equal(findEntries(catalog, '   ').length, 0)
})

test('renderListView and renderMatches produce readable output', () => {
  const catalog = sampleCatalog()
  const text = renderListView(filterView(catalog, {}), catalog)
  assert.match(text, /## Plugins \(5\)/)
  assert.match(text, /\[active · local · v0\.1\.0\] \*\*DSH home\*\* \(@local\/dsh-home\)/)
  assert.match(text, /## Tools \(3\)/)
  assert.match(text, /- read_file — Read a file from disk\./)
  assert.match(text, /## Installable official plugins \(1\)/)
  assert.match(text, /- \*\*Persistent terminals\*\*/)

  const tools = renderListView(filterView(catalog, { kind: 'tool', query: 'code' }), catalog)
  assert.match(tools, /## Tools \(1\)/)
  assert.match(tools, /run_code/)
  assert.doesNotMatch(tools, /## Plugins/)

  const match = renderMatches(findEntries(catalog, 'dsh-doc'), 'dsh-doc')
  assert.match(match, /## Skill: dsh-doc/)
  assert.match(match, /provider: runtime/)
  assert.match(renderMatches([], 'zzz'), /No match for "zzz"/)
})

test('parseArgv handles commands, flags and errors', () => {
  assert.deepEqual(parseArgv([]), { command: 'help', positional: [], json: false, kind: null, query: '', localOnly: false, activeOnly: false, help: false, error: null })
  const parsed = parseArgv(['list', '--json', '--kind=tool', '--search', 'web', '--local'])
  assert.equal(parsed.command, 'list')
  assert.equal(parsed.json, true)
  assert.equal(parsed.kind, 'tool')
  assert.equal(parsed.query, 'web')
  assert.equal(parsed.localOnly, true)
  const show = parseArgv(['show', 'dsh-doc', '--kind', 'skill'])
  assert.equal(show.command, 'show')
  assert.deepEqual(show.positional, ['dsh-doc'])
  assert.equal(show.kind, 'skill')
  assert.match(parseArgv(['list', '--kind']).error, /needs a value/)
  assert.match(parseArgv(['list', '--bogus']).error, /Unknown option/)
})

test('runCli open home: status, list, show, docs, path', async () => {
  const catalog = sampleCatalog()
  const dir = await makeHome(catalog)
  const out = capture()

  assert.equal(runCli(['status'], { homeDir: dir, ...out.io }), 0)
  assert.match(out.out.at(-1), /DSH home is OPEN/)
  assert.match(out.out.at(-1), /home: /)
  assert.equal(runCli(['path'], { homeDir: dir, ...out.io }), 0)
  assert.equal(out.out.at(-1), dir)

  assert.equal(runCli(['list'], { homeDir: dir, ...out.io }), 0)
  assert.match(out.out.at(-1), /## Plugins \(5\)/)
  assert.match(out.out.at(-1), /## MCP servers \(2\)/)

  assert.equal(runCli(['list', '--local'], { homeDir: dir, ...out.io }), 0)
  assert.match(out.out.at(-1), /Paused plugin/)
  assert.doesNotMatch(out.out.at(-1), /DSH base/)
  assert.doesNotMatch(out.out.at(-1), /## Tools/)

  assert.equal(runCli(['list', '--json', '--kind', 'tool'], { homeDir: dir, ...out.io }), 0)
  const view = JSON.parse(out.out.at(-1))
  assert.equal(view.open, true)
  assert.deepEqual(view.capabilities.tools.map(t => t.name), ['dsh_home', 'read_file', 'run_code'])
  assert.equal('plugins' in view, false)

  out.out.length = 0
  assert.equal(runCli(['show', 'dsh-doc'], { homeDir: dir, ...out.io }), 0)
  assert.match(out.out.at(-1), /## Skill: dsh-doc/)
  assert.equal(runCli(['show', 'no-such-entry'], { homeDir: dir, ...out.io }), 1)

  assert.equal(runCli(['docs'], { homeDir: dir, ...out.io }), 0)
  assert.match(out.out.at(-1), /# Extending DSH/)

  assert.equal(runCli(['status', '--json'], { homeDir: dir, ...out.io }), 0)
  const status = JSON.parse(out.out.at(-1))
  assert.equal(status.open, true)
  assert.equal(status.generatedAt, '2026-12-22T15:00:00.000Z')
  assert.equal(status.summary.plugins, 5)
})

test('runCli open home: errors and json for show/docs/list', async () => {
  const dir = await makeHome(sampleCatalog())
  const out = capture()

  assert.equal(runCli(['show', 'dsh-doc', '--json'], { homeDir: dir, ...out.io }), 0)
  const show = JSON.parse(out.out.at(-1))
  assert.equal(show.query, 'dsh-doc')
  assert.equal(show.matches[0].kind, 'skill')

  assert.equal(runCli(['docs', '--json'], { homeDir: dir, ...out.io }), 0)
  const docs = JSON.parse(out.out.at(-1))
  assert.ok(docs.text.includes('# Extending DSH'))

  assert.equal(runCli(['list', '--json', '--search', 'blender'], { homeDir: dir, ...out.io }), 0)
  const list = JSON.parse(out.out.at(-1))
  assert.deepEqual(list.plugins.map(p => p.name), ['@local/modeling-toolkit-mcp'])
  assert.deepEqual(list.capabilities.mcpServers.map(s => s.name), ['blender'])

  assert.equal(runCli(['no-such-command'], { homeDir: dir, ...out.io }), 2)
  assert.match(out.err.at(-1), /Unknown command/)
  assert.equal(runCli(['list', '--kind', 'nonsense'], { homeDir: dir, ...out.io }), 2)
  assert.match(out.err.at(-1), /Unknown --kind/)
  assert.equal(runCli(['show'], { homeDir: dir, ...out.io }), 2)
})

test('runCli closed and missing home never leaks catalogue data', async () => {
  const closed = closedState({ generatedAt: '2026-12-22T15:01:00.000Z', dsh: { version: '0.3.0-rc.2', profile: 'desktop' }, homeDir: '/tmp/home' })
  const dir = await makeHome(closed)
  const out = capture()

  assert.equal(runCli(['status'], { homeDir: dir, ...out.io }), 0)
  assert.match(out.out.at(-1), /DSH home is CLOSED/)
  assert.doesNotMatch(out.out.at(-1), /@local\/dsh-home/)

  assert.equal(runCli(['list', '--json'], { homeDir: dir, ...out.io }), 1)
  const payload = JSON.parse(out.out.at(-1))
  assert.equal(payload.open, false)
  assert.equal('plugins' in payload, false)

  assert.equal(runCli(['list'], { homeDir: dir, ...out.io }), 1)
  assert.equal(runCli(['show', 'read_file'], { homeDir: dir, ...out.io }), 1)
  assert.equal(runCli(['docs'], { homeDir: dir, ...out.io }), 1)
  assert.match(out.err.at(-1), /CLOSED|closed|No DSH home snapshot/)

  const empty = capture()
  assert.equal(runCli(['status'], { homeDir: join(dir, 'does-not-exist'), ...empty.io }), 0)
  assert.match(empty.out.at(-1), /CLOSED/)
  assert.match(empty.out.at(-1), /No DSH home snapshot/)
})

test('CLI executes as a real process with --json', async () => {
  const dir = await makeHome(sampleCatalog())
  await mkdir(join(dir, 'bin'), { recursive: true })
  await copyFile(BIN, join(dir, 'bin', 'dsh-home.mjs'))
  // Use file descriptors rather than pipes: the sandboxed test host cannot create named pipes.
  const outFile = join(dir, 'cli-out.txt')
  const errFile = join(dir, 'cli-err.txt')
  const outFd = openSync(outFile, 'w')
  const errFd = openSync(errFile, 'w')
  const result = spawnSync(process.execPath, [join(dir, 'bin', 'dsh-home.mjs'), 'list', '--kind', 'skill', '--json'], { stdio: ['ignore', outFd, errFd] })
  closeSync(outFd)
  closeSync(errFd)
  assert.equal(result.status, 0, readFileSync(errFile, 'utf8'))
  const parsed = JSON.parse(readFileSync(outFile, 'utf8'))
  assert.deepEqual(parsed.capabilities.skills.map(s => s.name), ['dsh-doc', 'office'])
})
