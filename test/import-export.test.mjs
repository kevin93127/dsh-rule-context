import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import * as plugin from '../index.mjs'

const T = plugin.__testing

async function withHome(fn) {
  const previous = process.env.DSH_HOME
  const home = await mkdtemp(join(tmpdir(), 'dsh-rule-context-import-export-'))
  process.env.DSH_HOME = home
  try { return await fn(home) } finally {
    await T.waitForStartupSync()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { this.headers[name] = value },
    end(value = '') {
      this.body += value
      this.headersSent = true
      this.writableEnded = true
    },
  }
}

function makeReq(method, payload) {
  const req = Readable.from(payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))])
  req.method = method
  req.url = '/api/rule-context'
  req.headers = payload === undefined ? {} : { 'content-type': 'application/json' }
  return req
}

async function request(ctx, method, payload) {
  const res = makeRes()
  await T.handleRequest(ctx, makeReq(method, payload), res)
  return { ...res, json: res.body ? JSON.parse(res.body) : null }
}

const ctx = { logger: { info() {}, warn() {} }, connection: { admit() { return { peer: {} } } } }

test('导出数据结构可用于整库替换并保留分类与规则', () => withHome(async () => {
  const doc = await plugin.readStore()
  let next = plugin.applyAction(doc, { action: 'category.add', name: '分类一', description: '说明', examples: '示例' })
  const categoryId = next.categories[0].id
  next = plugin.applyAction(next, { action: 'rule.add', level: 'L1', categoryId, title: 'L1 规则', content: 'L1 正文' })
  next = plugin.applyAction(next, { action: 'rule.add', level: 'L0', title: 'L0 规则', content: 'L0 正文' })
  await plugin.saveStore(next)

  const exported = plugin.buildRuleExport(next, 'global')
  assert.equal(exported.format, 'dsh-rule-context-export')
  assert.equal(exported.version, 1)
  assert.deepEqual(exported.categories, next.categories)
  assert.deepEqual(exported.rules, next.rules)

  const imported = plugin.applyRuleImport(next, exported, 'replace')
  assert.equal(imported.revision, next.revision + 1)
  assert.deepEqual(imported.categories, next.categories)
  assert.deepEqual(imported.rules, next.rules)
  assert.equal(imported.nextNumber, next.nextNumber)
}))

test('合并追加：跳过同 id 规则，保留已有分类并按名称复用，编号冲突重新分配', () => {
  const current = {
    version: 1,
    revision: 3,
    categories: [{ id: 'c1', name: '已有分类', description: '', examples: '' }],
    rules: [
      { id: 'r1', number: 1, title: '已有规则', content: '已有正文', level: 'L0', categoryId: null },
      { id: 'r0', number: 2, title: '已有规则二', content: '已有正文二', level: 'L0', categoryId: null },
    ],
    nextNumber: 3,
  }
  const incoming = {
    format: 'dsh-rule-context-export',
    version: 1,
    categories: [
      { id: 'c1', name: '已有分类', description: '导入说明', examples: '' },
      { id: 'c2', name: '新分类', description: '', examples: '' },
    ],
    rules: [
      { id: 'r1', number: 1, title: '不应覆盖', content: '不应覆盖', level: 'L0', categoryId: null },
      { id: 'r2', number: 2, title: '新规则', content: '新正文', level: 'L1', categoryId: 'c2' },
    ],
  }
  const next = plugin.applyRuleImport(current, incoming, 'merge')
  assert.equal(next.revision, 4)
  assert.equal(next.rules.length, 3)
  assert.equal(next.rules[0].title, '已有规则')
  assert.equal(next.rules[1].id, 'r0')
  assert.equal(next.rules[2].id, 'r2')
  assert.equal(next.rules[2].number, 3)
  assert.equal(next.rules[2].categoryId, 'c2')
  assert.equal(next.categories.length, 2)
  assert.equal(next.categories[0].description, '')
  assert.equal(next.nextNumber, 4)
})

test('导入校验：拒绝错误格式、重复 id、缺失分类与非法层级', () => {
  const base = {
    format: 'dsh-rule-context-export',
    version: 1,
    categories: [{ id: 'c1', name: '分类', description: '', examples: '' }],
    rules: [{ id: 'r1', number: 1, title: '规则', content: '正文', level: 'L1', categoryId: 'c1' }],
  }
  assert.throws(() => plugin.normalizeRuleImport({ ...base, format: 'other' }), /不是 dsh-rule-context/)
  assert.throws(() => plugin.normalizeRuleImport({ ...base, version: 2 }), /不支持的导出文件版本/)
  assert.throws(() => plugin.normalizeRuleImport({ ...base, categories: [...base.categories, ...base.categories] }), /分类 id 重复/)
  assert.throws(() => plugin.normalizeRuleImport({ ...base, rules: [{ ...base.rules[0], categoryId: 'missing' }] }), /L1 分类不存在/)
  assert.throws(() => plugin.normalizeRuleImport({ ...base, rules: [{ ...base.rules[0], level: 'L9' }] }), /只能是 L0 或 L1/)
  assert.throws(() => plugin.applyRuleImport({ rules: [], categories: [] }, base, 'unknown'), /未知的导入方式/)
})

test('HTTP rule.import：整库替换写入文档、记入历史并生成新的 AGENTS.md', () => withHome(async home => {
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'category.add', name: '分类一', description: '说明', examples: '' })
  const categoryId = doc.categories[0].id
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L1', categoryId, title: '规则一', content: '规则正文' })
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L0', title: '总则', content: '总则正文' })
  await plugin.saveStore(doc)

  const imported = JSON.parse(JSON.stringify(plugin.buildRuleExport(doc, 'global')))
  imported.rules.find(rule => rule.level === 'L0').content = '导入后的正文'
  imported.categories[0].description = '导入后的说明'
  const res = await request(ctx, 'POST', {
    action: 'rule.import',
    mode: 'replace',
    expectedRevision: doc.revision,
    data: imported,
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json.document.revision, doc.revision + 1)
  assert.equal(res.json.document.rules.find(rule => rule.level === 'L0').content, '导入后的正文')
  assert.equal(res.json.document.categories[0].description, '导入后的说明')
  assert.equal(res.json.history.length, 1)
  assert.match(res.json.history[0].summary, /导入规则文件（整库替换）/)
  assert.match(await readFile(join(home, 'AGENTS.md'), 'utf8'), /导入后的正文/)

  const stale = await request(ctx, 'POST', { action: 'rule.import', mode: 'replace', expectedRevision: doc.revision, data: imported })
  assert.equal(stale.statusCode, 409)
  assert.equal((await plugin.readStore()).rules.find(rule => rule.level === 'L0').content, '导入后的正文')
}))
