import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import * as plugin from '../index.mjs'

const T = plugin.__testing

async function withHome(fn) {
  const previous = process.env.DSH_HOME
  const home = await mkdtemp(join(tmpdir(), 'dsh-rule-context-analysis-'))
  process.env.DSH_HOME = home
  try { return await fn(home) } finally {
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
    end(value = '') { this.body += value; this.headersSent = true; this.writableEnded = true },
  }
}

function makeReq(method, payload, url = '') {
  const req = Readable.from(payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))])
  req.method = method
  req.url = url
  req.headers = payload === undefined ? {} : { 'content-type': 'application/json' }
  return req
}

async function request(ctx, method, payload, url = '') {
  const res = makeRes()
  await T.handleRequest(ctx, makeReq(method, payload, url), res)
  return { ...res, json: res.body ? JSON.parse(res.body) : null }
}

function makeCtx() {
  const tools = new Map()
  const calls = { create: null, renames: [], prompts: [] }
  const ctx = {
    logger: { info() {}, warn() {} },
    effect(fn) { return fn() },
    on() { return () => {} },
    webServer: { register() { return () => {} } },
    tools: { register(tool) { tools.set(tool.name, tool) } },
    workspaceRegistry: { list: async () => [] },
    sessionController: {
      async create(options) { calls.create = options; return { sessionId: 'analysis-session-1' } },
      async rename(options) { calls.renames.push(options) },
      async prompt(options, signal) {
        assert.equal(typeof signal?.throwIfAborted, 'function')
        calls.prompts.push(options)
      },
    },
  }
  return { ctx, tools, calls }
}

test('quickCheck 检出重复、缺失分类、空分类与 L0 预算超限', () => {
  const result = plugin.quickCheck({
    categories: [{ id: 'known', name: '已有分类' }],
    rules: [
      { id: 'a', number: 2, level: 'L0', title: '重复标题', content: '这是一段用于检测重复的规则正文。' },
      { id: 'b', number: 2, level: 'L0', title: '重复标题', content: '这是一段用于检测重复的规则正文。' },
      { id: 'c', number: 3, level: 'L1', categoryId: 'missing', title: '孤儿规则', content: '孤儿规则正文。' },
      { id: 'd', number: 4, level: 'L0', title: '大段规则', content: '字'.repeat(12000) },
    ],
  })
  const kinds = new Set(result.issues.map(issue => issue.kind))
  for (const expected of ['duplicate-title', 'duplicate-body', 'duplicate-number', 'orphan-rule', 'empty-category', 'l0-budget']) {
    assert.ok(kinds.has(expected), `缺少 ${expected}`)
  }
  assert.equal(result.stats.l0, 3)
  assert.equal(result.stats.l1, 1)
  assert.equal(result.stats.categories, 1)
  assert.ok(result.stats.l0Chars > T.L0_BUDGET)
})

test('一键解析 HTTP 流程：启动新会话、校验提交、报告展示与生成优化稿', () => withHome(async home => {
  const { ctx, tools, calls } = makeCtx()
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'category.add', name: '测试分类', description: '测试分类说明' })
  const categoryId = doc.categories[0].id
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L1', categoryId, title: '测试规则', content: '这是测试规则正文。' })
  await plugin.saveStore(doc)
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 30))

  const start = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: doc.revision })
  assert.equal(start.statusCode, 200)
  assert.equal(start.json.analysis.status, 'running')
  assert.equal(start.json.analysis.revision, doc.revision)
  assert.ok(start.json.analysis.id.startsWith('analysis-'))
  assert.equal(calls.create.cwd, home)
  assert.match(calls.prompts[0].content[0].text, /rule_context_analysis_submit/)
  assert.match(calls.prompts[0].content[0].text, /analysis\.json/)

  const state = await T.readAnalysisState()
  assert.equal(state.snapshot.rules.length, 1)
  const again = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: doc.revision })
  assert.equal(again.statusCode, 409)

  const report = {
    analysisId: start.json.analysis.id,
    summary: '总体结论',
    findings: [{ kind: 'duplicate', ruleIds: [state.snapshot.rules[0].id], evidence: '这是测试规则正文。', description: '问题', suggestion: '建议' }],
    uncertainties: ['待确认'],
  }
  const tool = tools.get('rule_context_analysis_submit')
  assert.ok(tool)
  await assert.rejects(() => tool.execute(report, { agent: { id: 'wrong-session' } }), /其他会话/)
  const submitted = await tool.execute(report, { agent: { id: 'analysis-session-1' } })
  assert.match(submitted, /已保存/)
  const got = await request(ctx, 'GET')
  assert.equal(got.json.analysis.status, 'done')
  assert.equal(got.json.analysis.report.summary, '总体结论')
  assert.equal(got.json.quickCheck.stats.rules, 1)

  const draft = await request(ctx, 'POST', { action: 'analysis.draft', expectedRevision: doc.revision })
  assert.equal(draft.statusCode, 200)
  assert.equal(calls.prompts.length, 2)
  assert.match(calls.prompts[1].content[0].text, /优化稿/)

  const changed = plugin.applyAction(doc, { action: 'rule.update', id: state.snapshot.rules[0].id, title: '改名规则', content: '修改后的正文。' })
  await plugin.saveStore(changed)
  const stale = await request(ctx, 'POST', { action: 'analysis.draft', expectedRevision: changed.revision })
  assert.equal(stale.statusCode, 409)
  assert.equal(T.isAnalysisExpired({ status: 'running', startedAt: new Date(Date.now() - T.ANALYSIS_TIMEOUT_MS).toISOString() }), true)
}))

test('项目级一键解析使用工作区 cwd 并在提示中说明项目范围', () => withHome(async home => {
  const workspace = join(home, 'project')
  await mkdir(workspace, { recursive: true })
  const { ctx, calls } = makeCtx()
  ctx.workspaceRegistry.list = async () => [{ id: 'w1', path: workspace, title: '示例项目' }]
  await plugin.readStore()
  const scope = { kind: 'project', workspacePath: workspace, workspaceTitle: '示例项目' }
  await T.withScope(scope, async () => {
    let doc = await plugin.readStore()
    doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L0', title: '项目规则', content: '项目必须遵守。' })
    await plugin.saveStore(doc)
  })
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 30))
  const url = '/api/rule-context?scope=project&workspace=' + encodeURIComponent(workspace) + '&title=' + encodeURIComponent('示例项目')
  const result = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: 1 }, url)
  assert.equal(result.statusCode, 200)
  assert.equal(result.json.analysis.scope.kind, 'project')
  assert.equal(calls.create.cwd, workspace.replaceAll('\\', '/'))
  assert.match(calls.prompts[0].content[0].text, /项目级规则/)
  assert.match(calls.prompts[0].content[0].text, /示例项目/)
  assert.match(calls.renames[0].title, /规则解析 · 示例项目/)
}))

test('一键解析门禁：未结构化范围返回 409，fallback 初始化后可用', () => withHome(async home => {
  const { ctx, calls } = makeCtx()
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 30))
  let doc = await plugin.readStore()

  const empty = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: doc.revision })
  assert.equal(empty.statusCode, 409)
  assert.equal(empty.json.code, 'RULE_CONTEXT_NOT_STRUCTURED')
  assert.match(empty.json.error, /尚未按 L0\/L1 结构化/)
  assert.equal(calls.create, null)

  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L0', title: '旧规则', content: '旧规则内容。' })
  doc.initialization = { status: 'pending', startedAt: new Date().toISOString() }
  await plugin.saveStore(doc)
  const pending = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: doc.revision })
  assert.equal(pending.statusCode, 409)
  assert.equal(pending.json.code, 'RULE_CONTEXT_NOT_STRUCTURED')
  assert.match(pending.json.error, /规则初始化尚未完成/)
  assert.equal(calls.create, null)

  doc.initialization = { status: 'fallback', message: '自动分类未完成，已保留旧规则为 L0 兜底。' }
  await plugin.saveStore(doc)
  const fallback = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: doc.revision })
  assert.equal(fallback.statusCode, 200)
  assert.equal(fallback.json.analysis.status, 'running')
  assert.ok(calls.create)
}))
