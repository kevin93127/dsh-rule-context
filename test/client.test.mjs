import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

async function loadClient() {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let definition
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(value) { definition = value } } } }, { filename: 'client.js' })
  const React = { createElement() {}, useCallback: fn => fn, useEffect() {}, useState() {} }
  const primitives = new Proxy({}, { get: () => () => null })
  return definition.factory(name => name === 'react' ? React : name === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {})
}

test('findRuleReferences 检出规则 ID、标题与第 N 节引用', async () => {
  const { __testing } = await loadClient()
  const target = { id: 'rule-31', number: 31, title: '排查执行纪律' }
  const rules = [
    target,
    { id: 'rule-12', number: 12, title: '生产故障', content: '按 rule-31 执行' },
    { id: 'rule-26', number: 26, title: '上报', content: '按《排查执行纪律》执行' },
    { id: 'rule-41', number: 41, title: '节号引用', content: '见第 31 节' },
    { id: 'rule-32', number: 32, title: '例外', content: '本规则不含引用' },
    { id: 'rule-310', number: 42, title: '相似 ID', content: '这是 rule-310 的示例' },
  ]
  const refs = __testing.findRuleReferences(target, rules)
  assert.deepEqual(Array.from(refs, item => item.rule.id), ['rule-12', 'rule-26', 'rule-41'])
  assert.deepEqual(Array.from(refs, item => Array.from(item.reasons)), [['规则 ID'], ['标题'], ['第 31 节']])
})
