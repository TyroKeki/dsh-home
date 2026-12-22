import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = file => readFile(join(ROOT, file), 'utf8')

test('manifest declares a DSH bundle and exports display resources', async () => {
  const pkg = JSON.parse(await read('package.json'))
  assert.equal(pkg.name, '@local/dsh-home')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, './index.js')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.exports['./package.json'], './package.json')
  assert.equal(pkg.engines.dsh, '^0.3.0-rc.2')
  assert.equal(pkg.dependencies, undefined, 'no npm runtime dependencies')
  assert.equal(pkg.peerDependencies, undefined)
  for (const required of ['index.js', 'lib', 'bin', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md', 'LICENSE', 'tests']) {
    assert.ok(pkg.files.includes(required), `files must include ${required}`)
  }
  for (const file of ['index.js', 'cordis.patch.yml', 'lib/catalog.js', 'lib/config.js', 'lib/control.js', 'bin/dsh-home.mjs', 'bin/dsh-home-mcp.mjs', 'locale/en.json', 'locale/zh.json', 'icon.svg', 'README.md', 'LICENSE']) {
    const info = await stat(join(ROOT, file))
    assert.ok(info.isFile(), `${file} must exist`)
  }
})

test('cordis.patch.yml inserts exactly the dsh-home row with an empty config', async () => {
  const patch = await read('cordis.patch.yml')
  assert.match(patch, /^- insert:/m)
  assert.match(patch, /id: dsh-home/)
  assert.match(patch, /name: "@local\/dsh-home"/)
  assert.match(patch, /config: \{\}/)
  assert.equal((patch.match(/id: dsh-home/g) ?? []).length, 1)
})

test('locale files carry distinct titles and descriptions in both languages', async () => {
  const en = JSON.parse(await read('locale/en.json'))
  const zh = JSON.parse(await read('locale/zh.json'))
  for (const [name, locale] of [['en', en], ['zh', zh]]) {
    assert.equal(typeof locale.meta.title, 'string', `${name} title`)
    assert.ok(locale.meta.title.length > 2)
    assert.equal(typeof locale.meta.description, 'string', `${name} description`)
    assert.ok(locale.meta.description.length > 80, `${name} description should explain the plugin`)
    assert.equal(locale.meta.detail, undefined, 'README fallback is used; no detail document is declared')
  }
  assert.equal(en.meta.title, 'DSH home')
  assert.equal(zh.meta.title, 'DSH 之家')
  assert.notEqual(en.meta.description, zh.meta.description)
  assert.match(en.meta.description, /dsh_home/)
  assert.match(zh.meta.description, /dsh_home/)
})

test('icon is self-contained SVG, 36px, within limits, without scripts or text', async () => {
  const svg = await read('icon.svg')
  const info = await stat(join(ROOT, 'icon.svg'))
  assert.ok(info.size > 200 && info.size <= 256 * 1024)
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="36" height="36" viewBox="0 0 36 36"/)
  for (const forbidden of ['<script', '<style', '<foreignObject', '<text', '<image', 'onload=', 'href=']) {
    assert.equal(svg.includes(forbidden), false, `icon must not contain ${forbidden}`)
  }
  for (const id of ['dh-roof', 'dh-body', 'dh-door']) {
    assert.ok(svg.includes(`id="${id}"`), `gradient ${id} present`)
    assert.ok(svg.includes(`url(#${id})`), `gradient ${id} referenced`)
  }
})

test('README documents the switch, files, integration, security and limitations', async () => {
  const readme = await read('README.md')
  for (const needle of ['/dsh-home on', '/dsh-home off', 'openToOtherAgents', 'announceInPrompt', 'includeOfficialCatalog', 'homeDir', 'HOME.md', 'PLUGINS.md', 'plugins.json', 'EXTENDING.md', 'INTEGRATING.md', 'dsh_home', 'dsh-home-mcp.mjs', '已知限制', '安全与权限']) {
    assert.ok(readme.includes(needle), `README should mention ${needle}`)
  }
  assert.ok(readme.length > 2500)
})

test('runtime code has no imports outside Node built-ins and local files', async () => {
  const files = ['index.js', 'lib/catalog.js', 'lib/config.js', 'lib/control.js', 'bin/dsh-home.mjs', 'bin/dsh-home-mcp.mjs']
  for (const file of files) {
    const text = await read(file)
    const specifiers = [...text.matchAll(/(?:^|\n)\s*import\s[^'"]*['"]([^'"]+)['"]/g)].map(match => match[1])
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith('node:') || specifier.startsWith('./') || specifier.startsWith('../'), `${file} imports non-builtin ${specifier}`)
    }
    assert.equal(/\brequire\(/.test(text), false, `${file} has no require()`)
    assert.equal(/\bchild_process\b/.test(text), false, `${file} does not spawn processes`)
    assert.equal(/\bhttps?:\/\//.test(text.replace(/https?:\/\/www\.w3\.org\/2000\/svg/g, '')), false, `${file} has no network URLs`)
  }
})

test('Host plugin exports the expected surface', async () => {
  const mod = await import('../index.js')
  assert.equal(mod.name, 'dsh-home')
  assert.equal(typeof mod.apply, 'function')
  assert.equal(typeof mod.Config, 'object')
  assert.equal(typeof mod.Config['~standard'].validate, 'function')
  assert.equal(typeof mod.resolveHomeDir, 'function')
  assert.equal(typeof mod.detectNodeExecutable, 'function')
  assert.equal(mod.resolveHomeDir('', 'C:\\Users\\x\\.dsh'), 'C:\\Users\\x\\.dsh\\home')
  assert.equal(mod.resolveHomeDir('custom-home', 'C:\\Users\\x\\.dsh'), 'C:\\Users\\x\\.dsh\\custom-home')
  assert.match(mod.detectNodeExecutable(), /node(\.exe)?$|^node$/)
})

test('tests directory contains the four suites and fixtures', async () => {
  const files = await readdir(join(ROOT, 'tests'))
  for (const name of ['fixtures.mjs', 'catalog.test.mjs', 'query.test.mjs', 'mcp.test.mjs', 'static.test.mjs']) {
    assert.ok(files.includes(name), `${name} exists`)
  }
})
