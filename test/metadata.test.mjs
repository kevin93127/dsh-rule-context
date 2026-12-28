import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'

test('插件管理元数据：中英文显示名、locale exports 与 icon 声明完整', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.icon, 'icon.svg')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.ok(pkg.files.includes('icon.svg'))
  assert.ok(pkg.files.includes('locale/*.json'))
  assert.equal(pkg.engines.dsh, '>=0.2.3-alpha.4')
  assert.equal(pkg.dsh.compatibility.dsh, '>=0.2.3-alpha.4')
  assert.equal(pkg.dsh.compatibility.dshReleases['0.2.3-alpha.4'], 'compatible')
  assert.equal(pkg.dsh.compatibility.dshReleases['0.3.0-rc.2'], 'compatible')
  for (const version of ['0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5']) {
    assert.equal(pkg.dsh.compatibility.dshReleases[version], 'compatible')
  }
  assert.equal(pkg.dsh.compatibility.dshReleases['0.4.0-rc.1'], undefined)

  const zh = JSON.parse(await readFile(new URL('../locale/zh.json', import.meta.url), 'utf8'))
  const en = JSON.parse(await readFile(new URL('../locale/en.json', import.meta.url), 'utf8'))
  assert.equal(zh.meta.title, '规则管理 (dsh-rule-context)')
  assert.equal(en.meta.title, 'Rule Context (dsh-rule-context)')
  assert.ok(zh.meta.description.trim() && en.meta.description.trim())

  const icon = await readFile(new URL('../icon.svg', import.meta.url), 'utf8')
  assert.match(icon, /^<svg\b/)
  assert.ok((await stat(new URL('../icon.svg', import.meta.url))).size < 256 * 1024)
  assert.match(icon, /<circle\b/)
  assert.match(icon, /<path\b/)
})
