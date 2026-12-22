import { buildCatalog } from '../lib/catalog.js'

export const HOME = 'C:\\Users\\tester\\.dsh\\home'

export function sampleDsh() {
  return {
    version: '0.3.0-rc.2',
    home: 'C:\\Users\\tester\\.dsh',
    profile: 'desktop',
    profileDir: 'C:\\Users\\tester\\.dsh\\profiles\\desktop',
    installDir: 'D:\\apps\\dsh\\node_modules\\@deepseek-ai\\dsh',
  }
}

export function sampleHome() {
  return {
    dir: HOME,
    node: 'D:\\apps\\dsh\\node.exe',
    cli: 'bin/dsh-home.cmd',
    cliMjs: 'bin/dsh-home.mjs',
    mcp: 'bin/dsh-home-mcp.mjs',
  }
}

export function sampleBundles() {
  return [
    {
      name: '@deepseek-ai/dsh-base',
      official: false,
      availability: 'installation',
      enabled: true,
      installed: false,
      version: '0.3.0-rc.2',
      meta: { title: 'DSH base', description: { en: 'Core runtime and tools.', zh: '核心运行时与工具。' } },
      rows: [
        { rowId: 'tool-fs', moduleName: '@deepseek-ai/dsh-tool-fs', entryId: 'include:tool-fs' },
        { rowId: 'tool-pwsh', moduleName: '@deepseek-ai/dsh-tool-pwsh', entryId: 'include:tool-pwsh' },
      ],
    },
    {
      name: '@deepseek-ai/dsh-web-app',
      official: false,
      availability: 'installation',
      enabled: true,
      installed: false,
      version: '0.3.0-rc.2',
      meta: { title: 'DSH web app', description: 'Web GUI and agent presets.' },
      rows: [],
    },
    {
      name: '@local/dsh-home',
      official: false,
      availability: 'profile',
      enabled: true,
      installed: true,
      source: 'link:D:/game/LetLLMCook/dsh-home',
      version: '0.1.0',
      description: 'Publishes a DSH home for other agents.',
      meta: { title: 'DSH home', description: 'Publishes a DSH home for other agents.' },
      rows: [{ rowId: 'dsh-home', moduleName: '@local/dsh-home', entryId: 'dsh-home' }],
    },
    {
      name: '@local/modeling-toolkit-mcp',
      official: false,
      availability: 'profile',
      enabled: true,
      installed: true,
      source: 'link:D:/game/LetLLMCook/dsh-modeling-mcp',
      version: '1.0.0',
      meta: { title: 'Modeling toolkit MCP', description: 'On-demand MCP connections for Blender, Godot and Sculta.' },
      rows: [
        { rowId: 'modeling-mcp-blender', moduleName: '@deepseek-ai/dsh-mcp-manager/server', entryId: 'modeling-mcp-blender' },
        { rowId: 'modeling-mcp-godot', moduleName: '@deepseek-ai/dsh-mcp-manager/server', entryId: 'modeling-mcp-godot' },
      ],
    },
    {
      name: '@local/paused-plugin',
      official: false,
      availability: 'profile',
      enabled: false,
      installed: true,
      source: 'link:D:/game/LetLLMCook/paused-plugin',
      version: '0.2.0',
      meta: { title: 'Paused plugin', description: 'Currently switched off.' },
      rows: [],
    },
    {
      name: '@deepseek-ai/dsh-experimental-terminal-bundle',
      official: true,
      availability: 'installation',
      enabled: false,
      installed: false,
      version: '0.3.0-rc.2',
      meta: { title: 'Persistent terminals', description: 'Gives the agent terminals that open as sidebar tabs.' },
      installTarget: { spec: '@deepseek-ai/dsh-experimental-terminal-bundle@0.3.0-rc.2', version: '0.3.0-rc.2' },
      rows: [],
    },
    {
      name: '@deepseek-ai/dsh-broken-missing',
      official: true,
      availability: 'missing',
      enabled: false,
      installed: false,
      meta: { title: 'Missing bundle' },
      rows: [],
    },
  ]
}

export function samplePlugins() {
  return [
    { entryId: 'include:tool-fs', moduleName: '@deepseek-ai/dsh-tool-fs', enabled: true, fiberPhase: 'active' },
    { entryId: 'include:tool-pwsh', moduleName: '@deepseek-ai/dsh-tool-pwsh', enabled: true, fiberPhase: 'active' },
    { entryId: 'dsh-home', moduleName: '@local/dsh-home', enabled: true, fiberPhase: 'loading' },
    { entryId: 'modeling-mcp-blender', moduleName: '@deepseek-ai/dsh-mcp-manager/server', enabled: true, fiberPhase: 'active' },
    { entryId: 'modeling-mcp-godot', moduleName: '@deepseek-ai/dsh-mcp-manager/server', enabled: true, fiberPhase: 'failed', diagnostic: 'server did not start' },
    { entryId: 'stray-row', moduleName: '@deepseek-ai/dsh-stray', enabled: true, fiberPhase: 'active' },
  ]
}

export function sampleInput(overrides = {}) {
  return {
    generatedAt: '2026-12-22T15:00:00.000Z',
    includeOfficialCatalog: true,
    ownEntryId: 'dsh-home',
    dsh: sampleDsh(),
    home: sampleHome(),
    bundles: sampleBundles(),
    plugins: samplePlugins(),
    tools: [
      { name: 'read_file', description: 'Read a file from disk.' },
      { name: 'dsh_home', description: 'Read the DSH home.', deferLoading: true },
      { name: 'read_file', description: 'duplicate should be dropped' },
      { name: 'run_code', description: 'Run JavaScript that calls tools.' },
    ],
    skills: [
      { name: 'dsh-doc', description: 'Facts about DeepSeek Harness.', provider: 'runtime', invocation: { modelInvocable: true, userInvocable: true } },
      { name: 'office', description: 'Create Office documents.', provider: 'runtime', invocation: { modelInvocable: true, userInvocable: true } },
    ],
    commands: [
      { name: 'goal', description: 'Set or view the goal for a long-running task' },
      { name: 'dsh-home', description: 'Open or close the DSH home' },
    ],
    mcpServers: [
      { name: 'blender', status: 'connected', configured: true },
      { name: 'godot', status: { state: 'failed' }, configured: true },
    ],
    warnings: [],
    ...overrides,
  }
}

export function sampleCatalog(overrides = {}) {
  return buildCatalog(sampleInput(overrides))
}
