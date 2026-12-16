import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const data = JSON.parse(readFileSync(new URL('../docs/routing-eval.json', import.meta.url), 'utf8'))
const ALLOWED = new Set([
  'code-change', 'frontend', 'troubleshooting', 'sql-optimization', 'lookup-confirm',
  'software-testing', 'git-operations', 'data-fix', 'ddl', 'ado-workitems', 'report-docs',
])

test('L1 路由评测集结构合法并覆盖所有当前分类', () => {
  assert.equal(data.version, 1)
  assert.ok(Array.isArray(data.cases) && data.cases.length >= 20)
  const ids = new Set()
  const covered = new Set()
  let multi = 0
  for (const item of data.cases) {
    assert.match(item.id, /^R\d+$/u)
    assert.ok(!ids.has(item.id), `重复用例 id：${item.id}`)
    ids.add(item.id)
    assert.ok(typeof item.prompt === 'string' && item.prompt.trim().length > 0)
    assert.ok(Array.isArray(item.required) && item.required.length > 0)
    assert.ok(Array.isArray(item.optional))
    for (const id of new Set([...item.required, ...item.optional])) {
      assert.ok(ALLOWED.has(id), `${item.id} 使用了未知分类 ${id}`)
    }
    for (const id of item.required) {
      assert.ok(!item.optional.includes(id), `${item.id} 的 required 与 optional 重复`)
      covered.add(id)
    }
    if (item.required.length > 1) multi += 1
  }
  assert.deepEqual([...covered].sort(), [...ALLOWED].sort())
  assert.ok(multi >= 5, '多分类组合用例数量不足')
})
