import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import * as plugin from '../index.mjs'

const T = plugin.__testing

async function withHome(fn) {
  const previous = process.env.DSH_HOME
  const home = await mkdtemp(join(tmpdir(), 'dsh-rule-context-improvements-'))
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
  req.headers = payload === undefined ? {} : { 'content-type': 'application/json' }
  return req
}

async function request(ctx, method, payload) {
  const res = makeRes()
  await T.handleRequest(ctx, makeReq(method, payload), res)
  return { ...res, json: res.body ? JSON.parse(res.body) : null }
}

test('expectedRevision：缺失返回 400，过期返回 409 并带当前 revision', () => withHome(async () => {
  const doc = await plugin.readStore()
  const action = { action: 'rule.add', level: 'L0', title: '测试规则', content: '只用于测试。' }
  assert.throws(() => plugin.applyGuardedAction(doc, action), error => error.status === 400 && /expectedRevision/.test(error.message))
  const next = plugin.applyGuardedAction(doc, { ...action, expectedRevision: 0 })
  assert.equal(next.revision, 1)
  assert.throws(() => plugin.applyGuardedAction(next, { ...action, expectedRevision: 0 }), error => error.status === 409 && error.revision === 1)
  await plugin.saveStore(next)
  assert.match(plugin.compileAgents(next), /## 1\. 测试规则/)
}))

test('历史版本：保存前快照、30 条上限与恢复产生新 revision', () => withHome(async home => {
  const doc = await plugin.readStore()
  const action = { action: 'rule.add', level: 'L0', title: 'A', content: 'A 正文', expectedRevision: 0 }
  const next = plugin.applyGuardedAction(doc, action)
  await plugin.saveStore(next)
  await T.recordHistory(doc, action, '新增规则「A」')

  const history = await T.readHistory()
  assert.equal(history.length, 1)
  assert.equal(history[0].revision, 0)
  assert.equal(history[0].summary, '新增规则「A」')
  const raw = JSON.parse(await readFile(join(home, 'rules', 'history.json'), 'utf8'))
  assert.equal(raw.entries[0].snapshot.rules.length, 0)

  const restored = T.restoreHistoryEntry(next, raw.entries[0])
  assert.equal(restored.revision, 2)
  assert.equal(restored.rules.length, 0)
  assert.equal(restored.restoredFrom.revision, 0)
  assert.equal(next.rules.length, 1)

  for (let i = 0; i < 35; i += 1) await T.recordHistory(doc, { action: 'rule.update' }, `第 ${i} 次`)
  assert.equal(JSON.parse(await readFile(join(home, 'rules', 'history.json'), 'utf8')).entries.length, 30)
}))

test('分类示例进入底座路由和 L1 加载文本，并显示 revision', () => withHome(async () => {
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'category.add', name: '代码改动', description: '修改代码', examples: '修复 bug\n新增功能' })
  const cat = doc.categories[0]
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L1', categoryId: cat.id, title: '先读后改', content: '先看同模块实现。' })
  await plugin.saveStore(doc)
  const agents = plugin.compileAgents(doc)
  assert.match(agents, /适用示例：修复 bug；新增功能/)
  const text = plugin.loadRulesText(doc, [cat.id])
  assert.match(text, new RegExp('规则库版本：revision ' + doc.revision))
  assert.match(text, /适用示例：修复 bug；新增功能/)
  assert.match(text, /先看同模块实现/)
}))

test('初始化超时、重试与取消是纯函数状态转换', () => withHome(async () => {
  const doc = await plugin.readStore()
  const startedAt = '2026-12-16T00:00:00.000Z'
  const pending = { ...doc, initialization: { status: 'pending', startedAt } }
  const startMs = Date.parse(startedAt)
  assert.equal(T.isInitializationStale(pending, startMs + T.INIT_TIMEOUT_MS - 1), false)
  assert.equal(T.isInitializationStale(pending, startMs + T.INIT_TIMEOUT_MS), true)

  const expired = T.expireInitialization(pending, startMs + T.INIT_TIMEOUT_MS)
  assert.equal(expired.initialization.status, 'fallback')
  assert.equal(expired.initialization.timedOut, true)
  assert.match(expired.initialization.message, /超过 10 分钟/)
  assert.equal(expired.revision, 1)

  const retried = T.retryInitialization(expired, startMs + T.INIT_TIMEOUT_MS + 1)
  assert.equal(retried.initialization.status, 'pending')
  assert.equal(retried.initialization.retryCount, 1)
  assert.equal(retried.initialization.timedOut, undefined)
  assert.equal(retried.revision, 2)

  const cancelled = T.cancelInitialization(retried, startMs + T.INIT_TIMEOUT_MS + 2)
  assert.equal(cancelled.initialization.status, 'fallback')
  assert.equal(cancelled.initialization.cancelled, true)
  assert.equal(cancelled.initialization.timedOut, undefined)
  assert.equal(cancelled.revision, 3)
}))

test('同一会话对同一 revision 的分类去重；force 或新会话重新返回正文，并写加载日志', () => withHome(async home => {
  T.resetLoadTracking()
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'category.add', name: '代码改动', description: '改代码' })
  const catId = doc.categories[0].id
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L1', categoryId: catId, title: '规则甲', content: '规则甲正文。' })
  await plugin.saveStore(doc)
  const tool = plugin.createLoadTool()
  const exec = { agent: { id: 'agent-one' } }
  assert.match(await tool.execute({ categories: [catId] }, exec), /规则甲正文/)
  const duplicate = await tool.execute({ categories: [catId] }, exec)
  assert.match(duplicate, /加载过这些分类/)
  assert.doesNotMatch(duplicate, /规则甲正文/)
  assert.match(await tool.execute({ categories: [catId], force: true }, exec), /规则甲正文/)
  assert.match(await tool.execute({ categories: [catId] }, { agent: { id: 'agent-two' } }), /规则甲正文/)

  const lines = (await readFile(join(home, 'rules', 'load-log.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines.length, 4)
  assert.deepEqual(lines[1].loaded, [])
  assert.deepEqual(lines[1].already, [catId])
  assert.equal(lines[2].forced, true)
  assert.equal(lines[3].agentId, 'agent-two')
}))

test('启动时发现 AGENTS.md 被外部修改：先备份外部文本再重建', () => withHome(async home => {
  const doc = await plugin.readStore()
  await plugin.saveStore(doc)
  await writeFile(join(home, 'AGENTS.md'), '手工改过的内容\n', 'utf8')
  const warnings = []
  await T.syncAgents(doc, { logger: { warn(message) { warnings.push(message) } } })
  assert.equal(await readFile(join(home, 'AGENTS.md'), 'utf8'), plugin.compileAgents(doc))
  const backups = (await readdir(join(home, 'rules', 'backup'))).filter(name => name.startsWith('AGENTS-external-'))
  assert.equal(backups.length, 1)
  assert.equal(await readFile(join(home, 'rules', 'backup', backups[0]), 'utf8'), '手工改过的内容\n')
  assert.equal(warnings.length, 1)
}))

test('HTTP API：revision 冲突 409，成功响应带历史，恢复可撤销', () => withHome(async () => {
  const ctx = {
    logger: { info() {}, warn() {} },
    connection: { admit() { return { peer: {} } } },
  }
  const first = await request(ctx, 'GET')
  assert.equal(first.statusCode, 200)
  assert.equal(first.json.document.revision, 0)
  assert.deepEqual(first.json.history, [])

  const add = await request(ctx, 'POST', { action: 'rule.add', level: 'L0', title: '首个', content: '正文', expectedRevision: 0 })
  assert.equal(add.statusCode, 200)
  assert.equal(add.json.document.revision, 1)
  assert.equal(add.json.history.length, 1)
  assert.equal(add.json.history[0].summary, '新增规则「首个」')

  const stale = await request(ctx, 'POST', { action: 'rule.add', level: 'L0', title: '冲突', content: '正文', expectedRevision: 0 })
  assert.equal(stale.statusCode, 409)
  assert.equal(stale.json.revision, 1)
  const missing = await request(ctx, 'POST', { action: 'rule.add', level: 'L0', title: '缺版本', content: '正文' })
  assert.equal(missing.statusCode, 400)

  const second = await request(ctx, 'POST', { action: 'rule.add', level: 'L0', title: '第二个', content: '正文', expectedRevision: 1 })
  assert.equal(second.statusCode, 200)
  assert.equal(second.json.document.revision, 2)

  const restore = await request(ctx, 'POST', { action: 'history.restore', id: add.json.history[0].id, expectedRevision: 2 })
  assert.equal(restore.statusCode, 200)
  assert.equal(restore.json.document.revision, 3)
  assert.equal(restore.json.document.rules.length, 0)
  assert.equal(restore.json.history.length, 3)
}))

test('HTTP 路由先调用 connection.admit，被拒时不进入业务处理', () => withHome(async () => {
  assert.ok(plugin.inject.includes('connection'))
  assert.ok(plugin.inject.includes('connection.authentication'))
  let seen = null
  const req = makeReq('GET')
  const res = makeRes()
  const ctx = {
    logger: { info() {}, warn() {} },
    connection: {
      admit(request) {
        seen = request
        return { rejection: 401 }
      },
    },
  }
  await T.handleRequest(ctx, req, res)
  assert.equal(seen, req)
  assert.equal(res.statusCode, 401)
  assert.equal(res.body, '')

  const forbidden = await request({
    logger: { info() {}, warn() {} },
    connection: { admit() { return { rejection: 403 } } },
  }, 'GET')
  assert.equal(forbidden.statusCode, 403)
  assert.equal(forbidden.body, '')
}))
