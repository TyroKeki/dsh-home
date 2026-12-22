import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sampleCatalog } from './fixtures.mjs'
import { closedState, renderExtending, renderIntegrating, renderPlugins, renderHome } from '../lib/catalog.js'
import { TOOLS, callTool, handleMessage, SERVER_NAME } from '../bin/dsh-home-mcp.mjs'

const MCP = fileURLToPath(new URL('../bin/dsh-home-mcp.mjs', import.meta.url))
const CLI = fileURLToPath(new URL('../bin/dsh-home.mjs', import.meta.url))

async function makeHome(catalog) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-home-mcp-'))
  await writeFile(join(dir, 'plugins.json'), JSON.stringify(catalog, null, 2))
  if (catalog.open === true) {
    await writeFile(join(dir, 'HOME.md'), renderHome(catalog))
    await writeFile(join(dir, 'PLUGINS.md'), renderPlugins(catalog))
    await writeFile(join(dir, 'EXTENDING.md'), renderExtending(catalog))
    await writeFile(join(dir, 'INTEGRATING.md'), renderIntegrating(catalog))
  }
  await mkdir(join(dir, 'bin'), { recursive: true })
  await copyFile(CLI, join(dir, 'bin', 'dsh-home.mjs'))
  await copyFile(MCP, join(dir, 'bin', 'dsh-home-mcp.mjs'))
  return dir
}

test('MCP tool list declares the four read-only tools', () => {
  assert.deepEqual(TOOLS.map(tool => tool.name), ['dsh_home_status', 'dsh_home_list', 'dsh_home_show', 'dsh_home_docs'])
  for (const tool of TOOLS) {
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.length > 30)
    assert.equal(tool.inputSchema.type, 'object')
  }
  assert.deepEqual(TOOLS.find(tool => tool.name === 'dsh_home_show').inputSchema.required, ['name'])
})

test('handleMessage: initialize, ping, tools/list, notifications, errors', async () => {
  const dir = await makeHome(sampleCatalog())
  const init = handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }, { homeDir: dir })
  assert.equal(init.id, 1)
  assert.equal(init.result.protocolVersion, '2025-06-18')
  assert.equal(init.result.serverInfo.name, SERVER_NAME)
  assert.deepEqual(init.result.capabilities.tools, { listChanged: false })
  assert.match(init.result.instructions, /dsh_home_status/)

  const initDefault = handleMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: {} }, { homeDir: dir })
  assert.equal(initDefault.result.protocolVersion, '2025-06-18')

  assert.equal(handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, { homeDir: dir }), null)
  assert.deepEqual(handleMessage({ jsonrpc: '2.0', id: 3, method: 'ping' }, { homeDir: dir }).result, {})
  assert.equal(handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, { homeDir: dir }).result.tools.length, 4)
  assert.equal(handleMessage({ jsonrpc: '2.0', id: 5, method: 'no/such' }, { homeDir: dir }).error.code, -32601)
  assert.equal(handleMessage({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'nope' } }, { homeDir: dir }).error.code, -32602)
  assert.equal(handleMessage(null, { homeDir: dir }), null)
})

test('handleMessage tools/call returns readable content and isError only for real errors', async () => {
  const dir = await makeHome(sampleCatalog())

  const status = handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'dsh_home_status', arguments: {} } }, { homeDir: dir })
  assert.equal(status.result.isError, undefined)
  assert.match(status.result.content[0].text, /DSH home is OPEN/)

  const list = handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'dsh_home_list', arguments: { kind: 'tool' } } }, { homeDir: dir })
  assert.equal(list.result.isError, undefined)
  assert.match(list.result.content[0].text, /## Tools \(3\)/)
  assert.doesNotMatch(list.result.content[0].text, /## Plugins/)

  const show = handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'dsh_home_show', arguments: { name: 'dsh-doc' } } }, { homeDir: dir })
  assert.match(show.result.content[0].text, /## Skill: dsh-doc/)
  assert.equal(show.result.isError, undefined)

  const missing = handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'dsh_home_show', arguments: { name: 'does-not-exist' } } }, { homeDir: dir })
  assert.equal(missing.result.isError, true)

  const docs = handleMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'dsh_home_docs', arguments: {} } }, { homeDir: dir })
  assert.match(docs.result.content[0].text, /# Extending DSH/)

  const badArgs = handleMessage({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'dsh_home_show', arguments: {} } }, { homeDir: dir })
  assert.equal(badArgs.result.isError, true)
})

test('MCP reports a closed home without catalogue data', async () => {
  const closed = closedState({ generatedAt: '2026-12-22T15:01:00.000Z', dsh: { version: '0.3.0-rc.2', profile: 'desktop' }, homeDir: 'C:\\h' })
  const dir = await makeHome(closed)

  const status = handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'dsh_home_status' } }, { homeDir: dir })
  assert.match(status.result.content[0].text, /DSH home is CLOSED/)

  for (const name of ['dsh_home_list', 'dsh_home_show', 'dsh_home_docs']) {
    const reply = handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: { name: 'read_file' } } }, { homeDir: dir })
    assert.match(reply.result.content[0].text, /CLOSED/)
    assert.doesNotMatch(reply.result.content[0].text, /read_file/)
    assert.doesNotMatch(reply.result.content[0].text, /@local/)
    assert.equal(reply.result.isError, undefined, 'closed is a state, not a tool error')
  }
})

test('callTool works against the package checkout with a missing home', () => {
  const outcome = callTool('dsh_home_status', {}, join(tmpdir(), 'dsh-home-no-such-dir'))
  assert.match(outcome.text, /CLOSED/)
  assert.match(outcome.text, /No DSH home snapshot/)
})

function rpcSession(homeDir, messages) {
  return new Promise((resolve, reject) => {
    // File descriptors instead of pipes: the sandboxed test host cannot create named pipes.
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`
    const inputFile = join(homeDir, `rpc-in-${stamp}.ndjson`)
    const outFile = join(homeDir, `rpc-out-${stamp}.ndjson`)
    const errFile = join(homeDir, `rpc-err-${stamp}.txt`)
    writeFileSync(inputFile, `${messages.map(message => JSON.stringify(message)).join('\n')}\n`)
    const inFd = openSync(inputFile, 'r')
    const outFd = openSync(outFile, 'w')
    const errFd = openSync(errFile, 'w')
    const child = spawn(process.execPath, [join(homeDir, 'bin', 'dsh-home-mcp.mjs')], { stdio: [inFd, outFd, errFd] })
    closeSync(inFd)
    closeSync(outFd)
    closeSync(errFd)
    const timer = setTimeout(() => { child.kill(); reject(new Error('MCP server timed out')) }, 15_000)
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      const stdout = readFileSync(outFile, 'utf8')
      const stderr = readFileSync(errFile, 'utf8')
      if (code !== 0) return reject(new Error(`MCP server exited ${code}: ${stderr}`))
      try {
        resolve(stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)))
      } catch (error) {
        reject(new Error(`Invalid JSON lines: ${stdout}\n${error}`))
      }
    })
  })
}

test('MCP server speaks newline-delimited JSON-RPC over stdio (real process)', async () => {
  const dir = await makeHome(sampleCatalog())
  const lines = await rpcSession(dir, [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'dsh_home_list', arguments: { kind: 'plugin', query: 'home' } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'dsh_home_show', arguments: { name: 'dsh-doc' } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'dsh_home_status', arguments: {} } },
  ])
  assert.equal(lines.length, 5, 'notifications produce no response')
  assert.equal(lines[0].result.serverInfo.name, SERVER_NAME)
  assert.equal(lines[1].result.tools.length, 4)
  assert.match(lines[2].result.content[0].text, /DSH home/)
  assert.match(lines[2].result.content[0].text, /## Plugins \(1\)/)
  assert.match(lines[3].result.content[0].text, /## Skill: dsh-doc/)
  assert.match(lines[4].result.content[0].text, /OPEN/)
})
