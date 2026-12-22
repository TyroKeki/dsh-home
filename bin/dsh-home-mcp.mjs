#!/usr/bin/env node
/**
 * dsh-home MCP server — a dependency-free stdio MCP server that exposes the
 * snapshot published by the dsh-home DSH plugin to any MCP-capable harness.
 *
 * Reads <home>/plugins.json on every call, so it always reflects the latest
 * snapshot DSH wrote. When the home is closed it answers with the closed
 * notice instead of failing.
 */

import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  defaultHomeDir,
  docsText,
  findEntries,
  filterView,
  isOpen,
  loadHome,
  renderListView,
  renderMatches,
  statusText,
} from './dsh-home.mjs'

export const SERVER_NAME = 'dsh-home'
export const SERVER_VERSION = '0.1.0'

const COMMON_INPUT = { type: 'object', properties: {}, additionalProperties: false }

export const TOOLS = [
  {
    name: 'dsh_home_status',
    description: 'Check whether the DSH home is open, where it lives, how fresh its snapshot is, and how many plugins and capabilities DSH currently offers. Start here before asking for lists.',
    inputSchema: COMMON_INPUT,
  },
  {
    name: 'dsh_home_list',
    description: 'List what DSH publishes for other agents: installed plugins (bundles), official plugins available to install, and the tools, skills, commands and MCP servers DSH exposes. Optionally filter by kind or a case-insensitive substring query.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['all', 'plugin', 'installable', 'tool', 'skill', 'command', 'mcp'],
          description: 'Which catalogue section to list. Defaults to all.',
        },
        query: {
          type: 'string',
          description: 'Case-insensitive substring filter over names, titles and descriptions.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'dsh_home_show',
    description: 'Show details for one DSH entry: a plugin bundle by package name or title, an installable official plugin, or a tool, skill, command or MCP server by name. Exact matches rank before substring matches.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Plugin package/title, tool name, skill name, command name (with or without /), or MCP server name.' },
        kind: {
          type: 'string',
          enum: ['any', 'plugin', 'installable', 'tool', 'skill', 'command', 'mcp'],
          description: 'Optional section to search in. Defaults to any.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'dsh_home_docs',
    description: 'Read the DSH extension guide published in the home: what bundles and plugin rows are, a minimal Host plugin, how to install and verify it, how to persist configuration, and where the full DSH documentation lives.',
    inputSchema: COMMON_INPUT,
  },
]

/**
 * Execute one tool call against the home snapshot.
 * @param {string} name
 * @param {Record<string, any>} args
 * @param {string} homeDir
 * @returns {{ text: string, isError?: boolean }}
 */
export function callTool(name, args, homeDir = defaultHomeDir()) {
  const catalog = loadHome(homeDir)
  if (name === 'dsh_home_status') return { text: statusText(catalog) }
  if (!isOpen(catalog)) return { text: statusText(catalog) }
  if (name === 'dsh_home_list') {
    const kind = typeof args?.kind === 'string' ? args.kind : 'all'
    const query = typeof args?.query === 'string' ? args.query : ''
    return { text: renderListView(filterView(catalog, { kind, query }), catalog) }
  }
  if (name === 'dsh_home_show') {
    if (typeof args?.name !== 'string' || args.name.trim() === '') {
      return { text: 'dsh_home_show needs a non-empty "name" argument.', isError: true }
    }
    const kind = typeof args?.kind === 'string' ? args.kind : 'any'
    const matches = findEntries(catalog, args.name, kind)
    return { text: renderMatches(matches, args.name), ...(matches.length === 0 ? { isError: true } : {}) }
  }
  if (name === 'dsh_home_docs') {
    const text = docsText(homeDir)
    return text === null
      ? { text: `EXTENDING.md was not found in ${homeDir}. Ask the DSH user to run /dsh-home refresh.`, isError: true }
      : { text }
  }
  return { text: `Unknown tool: ${name}`, isError: true }
}

/**
 * Handle one parsed JSON-RPC message. Exported for unit tests.
 * @param {any} message
 * @param {{ homeDir?: string, protocolVersion?: string }} [options]
 * @returns {Record<string, any> | null} response, or null for notifications
 */
export function handleMessage(message, options = {}) {
  const homeDir = options.homeDir ?? defaultHomeDir()
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return null
  const { id, method, params } = message
  const isNotification = id === undefined || id === null
  const ok = result => (isNotification ? null : { jsonrpc: '2.0', id, result })
  const fail = (code, text) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message: text } })

  if (typeof method !== 'string') {
    if (isNotification) return null
    return fail(-32600, 'Invalid Request: method is required')
  }

  if (method === 'initialize') {
    return ok({
      protocolVersion: typeof params?.protocolVersion === 'string' && params.protocolVersion !== '' ? params.protocolVersion : '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions: 'DSH home is a read-only snapshot published by the dsh-home plugin in DeepSeek Harness (DSH). Call dsh_home_status first; dsh_home_list shows plugins, installable official plugins and capabilities (tools, skills, commands, MCP servers); dsh_home_show gives details; dsh_home_docs explains how to extend DSH. The home is stateful: if DSH home is closed, these tools report that and publish nothing.',
    })
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null
  if (method === 'ping') return ok({})
  if (method === 'tools/list') return ok({ tools: TOOLS })
  if (method === 'tools/call') {
    const toolName = params?.name
    if (typeof toolName !== 'string' || !TOOLS.some(tool => tool.name === toolName)) {
      return fail(-32602, `Unknown tool: ${String(toolName)}`)
    }
    const args = params?.arguments !== null && typeof params?.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {}
    try {
      const outcome = callTool(toolName, args, homeDir)
      return ok({
        content: [{ type: 'text', text: outcome.text }],
        ...(outcome.isError === true ? { isError: true } : {}),
      })
    } catch (error) {
      return ok({ content: [{ type: 'text', text: `dsh-home MCP error: ${error instanceof Error ? error.message : String(error)}` }], isError: true })
    }
  }
  if (method === 'resources/list') return ok({ resources: [] })
  if (method === 'prompts/list') return ok({ prompts: [] })
  return fail(-32601, `Method not found: ${method}`)
}

/**
 * Serve MCP over a newline-delimited JSON stream (stdio in production).
 * @param {{ input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, homeDir?: string }} [io]
 */
export function startServer(io = {}) {
  const input = io.input ?? process.stdin
  const output = io.output ?? process.stdout
  const homeDir = io.homeDir ?? defaultHomeDir()
  const rl = createInterface({ input, crlfDelay: Infinity })
  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (trimmed === '') return
    let message
    try {
      message = JSON.parse(trimmed)
    } catch {
      output.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`)
      return
    }
    const response = handleMessage(message, { homeDir })
    if (response !== null) output.write(`${JSON.stringify(response)}\n`)
  })
  rl.on('close', () => { /* stdin ended: exit naturally */ })
  return rl
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ''
const selfPath = fileURLToPath(import.meta.url)
if (invokedPath !== '' && invokedPath.toLowerCase() === resolve(selfPath).toLowerCase()) {
  startServer()
}
