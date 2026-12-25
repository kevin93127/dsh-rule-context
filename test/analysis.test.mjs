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
    connection: { admit() { return { peer: {} } } },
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
  assert.match(calls.prompts[0].content[0].text, /severity/)
  assert.match(calls.prompts[0].content[0].text, /宁缺毋滥/)
  assert.match(calls.prompts[0].content[0].text, /收敛标准/)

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
  assert.equal(got.json.analysis.report.findings[0].severity, 'major')
  assert.equal(got.json.analysis.report.convergence.status, 'needs-work')
  assert.equal(got.json.quickCheck.stats.rules, 1)

  const originalPrompt = ctx.sessionController.prompt
  let releaseDraft
  ctx.sessionController.prompt = async (options, signal) => {
    await originalPrompt(options, signal)
    if (String(options.content?.[0]?.text).includes('优化稿')) await new Promise(resolve => { releaseDraft = resolve })
  }
  const pendingDraft = request(ctx, 'POST', { action: 'analysis.draft', expectedRevision: doc.revision })
  await new Promise(resolve => setTimeout(resolve, 20))
  const duplicateDraft = await request(ctx, 'POST', { action: 'analysis.draft', expectedRevision: doc.revision })
  assert.equal(duplicateDraft.statusCode, 409)
  assert.match(duplicateDraft.json.error, /不要重复点击/)
  assert.equal(calls.prompts.length, 2)
  assert.ok(releaseDraft)
  releaseDraft()
  const draft = await pendingDraft
  assert.equal(draft.statusCode, 200)
  assert.equal(calls.prompts.length, 2)
  assert.match(calls.prompts[1].content[0].text, /优化稿/)
  assert.match(calls.prompts[1].content[0].text, /只处理 severity 为 blocker 或 major/)
  assert.match(calls.prompts[1].content[0].text, /最小必要改动/)
  assert.match(calls.prompts[1].content[0].text, /minor 仅记录，无需覆盖/)
  assert.ok(draft.json.analysis.draftAt)
  const duplicateAfterDone = await request(ctx, 'POST', { action: 'analysis.draft', expectedRevision: doc.revision })
  assert.equal(duplicateAfterDone.statusCode, 200)
  assert.equal(calls.prompts.length, 2)
  assert.equal(duplicateAfterDone.json.analysis.draftAt, draft.json.analysis.draftAt)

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

test('结构化优化稿：可提交、预览获取、一次应用并记录历史，不能重复应用', () => withHome(async home => {
  const { ctx, tools, calls } = makeCtx()
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'category.add', name: '测试分类', description: '测试分类说明' })
  const categoryId = doc.categories.find(cat => cat.name === '测试分类').id
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L1', categoryId, title: '测试规则', content: '这是测试规则正文。' })
  await plugin.saveStore(doc)
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 30))

  const started = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: doc.revision })
  assert.equal(started.statusCode, 200)
  const state = await T.readAnalysisState()
  const ruleId = state.snapshot.rules[0].id
  await tools.get('rule_context_analysis_submit').execute({
    analysisId: state.id,
    summary: '有一个可优化项',
    findings: [{ kind: 'other', ruleIds: [ruleId], evidence: '这是测试规则正文。', description: '描述', suggestion: '建议' }],
  }, { agent: { id: 'analysis-session-1' } })
  const draftPrompt = await request(ctx, 'POST', { action: 'analysis.draft', expectedRevision: doc.revision })
  assert.equal(draftPrompt.statusCode, 200)
  assert.match(calls.prompts[1].content[0].text, /rule_context_analysis_draft_submit/)

  const draftTool = tools.get('rule_context_analysis_draft_submit')
  assert.ok(draftTool)
  await assert.rejects(() => draftTool.execute({
    analysisId: state.id,
    summary: '修改',
    changes: [{ action: 'rule.update', id: ruleId, title: '新标题', content: '新正文。', addresses: ['F1'] }],
  }, { agent: { id: 'wrong-session' } }), /其他会话/)
  await assert.rejects(() => draftTool.execute({
    analysisId: state.id,
    summary: '非法改动',
    changes: [{ action: 'rule.update', id: 'no-such-rule', title: '新标题', content: '新正文。', addresses: ['F1'] }],
  }, { agent: { id: 'analysis-session-1' } }), /无法应用/)
  const draftResult = await draftTool.execute({
    analysisId: state.id,
    summary: '修订旧规则并新增一条',
    changes: [
      { action: 'rule.update', id: ruleId, title: '新标题', content: '新正文。', addresses: ['F1'], reason: '更准确' },
      { action: 'rule.add', level: 'L1', categoryId, title: '新增规则', content: '新增规则正文。', addresses: ['F1'] },
    ],
    unresolved: [],
  }, { agent: { id: 'analysis-session-1' } })
  assert.match(draftResult, /2 项可应用改动/)

  const got = await request(ctx, 'GET')
  assert.equal(got.json.analysis.draft.changes.length, 2)
  assert.equal(got.json.analysis.draft.changes[0].reason, '更准确')
  assert.deepEqual(got.json.analysis.draft.changes[0].addresses, ['F1'])
  assert.deepEqual(got.json.analysis.draft.unresolved, [])
  assert.equal(got.json.analysis.draft.summary, '修订旧规则并新增一条')

  const applied = await request(ctx, 'POST', { action: 'analysis.apply', expectedRevision: doc.revision })
  assert.equal(applied.statusCode, 200)
  assert.equal(applied.json.document.revision, doc.revision + 1)
  assert.equal(applied.json.document.rules.length, 2)
  assert.equal(applied.json.document.rules.find(rule => rule.id === ruleId).title, '新标题')
  assert.equal(applied.json.analysis.appliedRevision, doc.revision + 1)
  assert.ok(applied.json.analysis.appliedAt)
  assert.equal(applied.json.history[0].action, 'analysis.apply')

  const again = await request(ctx, 'POST', { action: 'analysis.apply', expectedRevision: applied.json.document.revision })
  assert.equal(again.statusCode, 409)
  assert.match(again.json.error, /已经应用/)

  const restarted = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: applied.json.document.revision })
  assert.equal(restarted.statusCode, 200)
  const nextState = await T.readAnalysisState()
  assert.deepEqual(nextState.baseline.findings.map(finding => finding.id), ['F1'])
  assert.match(calls.prompts.at(-1).content[0].text, /上一轮已应用报告复核/)
}))

test('applyAnalysisDraft 拒绝过期 revision、被外部改动的快照和已应用的报告', () => withHome(async () => {
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L0', title: '规则', content: '正文' })
  await plugin.saveStore(doc)
  const ruleId = doc.rules[0].id
  const state = {
    id: 'analysis-x',
    status: 'done',
    revision: doc.revision,
    snapshot: structuredClone(doc),
    draft: { changes: [{ action: 'rule.update', id: ruleId, title: '新标题', content: '新正文' }] },
  }
  const next = plugin.applyAnalysisDraft(doc, state)
  assert.equal(next.revision, doc.revision + 1)
  assert.equal(next.rules[0].title, '新标题')
  assert.throws(() => plugin.applyAnalysisDraft({ ...doc, revision: doc.revision + 1 }, state), /已过期/)
  const modified = structuredClone(doc)
  modified.rules[0].content = '被直接改过的正文'
  assert.throws(() => plugin.applyAnalysisDraft(modified, state), /快照不一致/)
  assert.throws(() => plugin.applyAnalysisDraft(doc, { ...state, appliedAt: '2026-01-01T00:00:00.000Z' }), /已经应用/)
}))

test('项目级解析报告提交按会话 cwd 找到项目状态（不误读全局）', () => withHome(async home => {
  const workspace = join(home, 'project-submit')
  await mkdir(workspace, { recursive: true })
  const { ctx, tools } = makeCtx()
  ctx.workspaceRegistry.list = async () => [{ id: 'w1', path: workspace, title: '项目提交测试' }]
  await plugin.readStore()
  const scope = { kind: 'project', workspacePath: workspace, workspaceTitle: '项目提交测试' }
  await T.withScope(scope, async () => {
    let doc = await plugin.readStore()
    doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L0', title: '项目规则', content: '项目必须遵守。' })
    await plugin.saveStore(doc)
  })
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 30))
  const url = '/api/rule-context?scope=project&workspace=' + encodeURIComponent(workspace) + '&title=' + encodeURIComponent('项目提交测试')
  const started = await request(ctx, 'POST', { action: 'analysis.start', expectedRevision: 1 }, url)
  assert.equal(started.statusCode, 200)
  const state = await T.withScope(scope, () => T.readAnalysisState())
  assert.equal(state.sessionId, 'analysis-session-1')
  const lines = await tools.get('rule_context_analysis_submit').execute({
    analysisId: state.id,
    summary: '项目级结论',
    findings: [{ kind: 'other', ruleIds: [state.snapshot.rules[0].id], evidence: '项目必须遵守。', description: '描述', suggestion: '建议' }],
  }, { agent: { id: 'analysis-session-1', session: { header: { cwd: workspace } } } })
  assert.match(lines, /已保存/)
  const globalState = await T.readAnalysisState()
  assert.equal(globalState, null)
  const got = await request(ctx, 'GET', undefined, url)
  assert.equal(got.json.analysis.status, 'done')
}))

test('rule_context_edit 受控写工具：expectedRevision 门禁、一次原子提交并记历史', () => withHome(async () => {
  const { ctx, tools } = makeCtx()
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L0', title: '原规则', content: '原正文' })
  await plugin.saveStore(doc)
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 30))
  const tool = tools.get('rule_context_edit')
  assert.ok(tool)
  await assert.rejects(() => tool.execute({
    expectedRevision: doc.revision - 1,
    changes: [{ action: 'rule.add', level: 'L0', title: '新规则', content: '新正文' }],
  }, { agent: { id: 'session-a' } }), /其他窗口/)
  const result = await tool.execute({
    expectedRevision: doc.revision,
    summary: '会话内批量改规则',
    changes: [
      { action: 'rule.update', id: doc.rules[0].id, title: '改名', content: '改后正文' },
      { action: 'rule.add', level: 'L0', title: '新规则', content: '新正文' },
    ],
  }, { agent: { id: 'session-a' } })
  assert.match(result, /2 项改动/)
  assert.match(result, new RegExp('revision ' + (doc.revision + 1)))
  const after = await plugin.readStore()
  assert.equal(after.revision, doc.revision + 1)
  assert.equal(after.rules.length, 2)
  assert.equal(after.rules.find(rule => rule.id === doc.rules[0].id).title, '改名')
  const history = await T.readHistory()
  assert.equal(history[history.length - 1].summary, '会话内批量改规则')
  assert.equal(history[history.length - 1].revision, doc.revision)
}))

test('已收敛报告不得再生成优化稿', () => withHome(async () => {
  const { ctx, calls } = makeCtx()
  const snapshot = { revision: 0, categories: [], rules: [{ id: 'r1', number: 1, level: 'L0', title: '规则', content: '原文' }] }
  const state = { id: 'analysis-converged', status: 'done', revision: 0, sessionId: 'analysis-session-1', snapshot }
  state.report = plugin.normalizeAnalysisReport(state, {
    analysisId: state.id,
    summary: '已收敛，无需继续优化',
    findings: [{ kind: 'other', severity: 'minor', ruleIds: ['r1'], evidence: '原文', description: '轻微建议', suggestion: '可选' }],
  })
  assert.equal(state.report.convergence.status, 'converged')
  await T.writeAnalysisState(state)
  await assert.rejects(() => T.requestAnalysisDraft(ctx, snapshot), /已达收敛条件/)
  assert.equal(calls.prompts.length, 0)
}))

test('一键配置工具义务 HTTP 闭环：启动、提交建议、预览后应用并保留 confirmBefore', () => withHome(async home => {
  const { ctx, tools, calls } = makeCtx()
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L0', title: '多问题提问', content: '需要用户拍板的多问题必须调用 ask_user_question，并给出规范选项。', guard: { confirmBefore: ['edit'] } })
  await plugin.saveStore(doc)
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 30))
  const ruleId = doc.rules[0].id

  const start = await request(ctx, 'POST', { action: 'guardConfig.start', expectedRevision: doc.revision })
  assert.equal(start.statusCode, 200)
  assert.equal(start.json.guardConfig.status, 'running')
  assert.equal(start.json.guardConfig.revision, doc.revision)
  assert.ok(start.json.guardConfig.id.startsWith('guard-config-'))
  assert.equal(calls.create.cwd, home)
  assert.match(calls.prompts[0].content[0].text, /rule_context_guard_config_submit/)
  assert.match(calls.prompts[0].content[0].text, /guard-config\.json/)
  assert.match(calls.prompts[0].content[0].text, /before-this-call/)
  assert.match(calls.prompts[0].content[0].text, /askUserQuestionOptions/)
  assert.match(calls.prompts[0].content[0].text, /已有 guard\.obligations 的规则禁止建议/)

  const state = await T.readGuardConfigState()
  assert.equal(state.snapshot.rules.length, 1)
  const again = await request(ctx, 'POST', { action: 'guardConfig.start', expectedRevision: doc.revision })
  assert.equal(again.statusCode, 409)

  const tool = tools.get('rule_context_guard_config_submit')
  assert.ok(tool)
  const payload = {
    analysisId: start.json.guardConfig.id,
    summary: '发现 1 条规则可配置工具义务。',
    suggestions: [{
      ruleId,
      evidence: '需要用户拍板的多问题必须调用 ask_user_question，并给出规范选项。',
      reason: '规则明确要求多问题时调用 ask_user_question，且要求选项规范。',
      obligations: [
        {
          id: 'auto-multi-question', checkpoint: 'turn-end',
          trigger: { output: 'multiDecisionQuestion' },
          require: [{ kind: 'tool-called', tool: 'ask_user_question', minCalls: 1 }],
          onViolation: 'steer', message: '多问题必须调用 ask_user_question。',
        },
        {
          id: 'auto-ask-format', checkpoint: 'before-tool',
          trigger: { tool: 'ask_user_question' },
          require: [{ kind: 'args-valid', validator: 'askUserQuestionOptions' }],
          onViolation: 'block', message: '向用户提问时必须给出规范选项。',
        },
      ],
    }],
  }
  await assert.rejects(() => tool.execute(payload, { agent: { id: 'wrong-session' } }), /其他会话/)
  const submitted = await tool.execute(payload, { agent: { id: 'analysis-session-1' } })
  assert.match(submitted, /已保存/)
  const got = await request(ctx, 'GET')
  assert.equal(got.json.guardConfig.status, 'done')
  assert.equal(got.json.guardConfig.summary, '发现 1 条规则可配置工具义务。')
  assert.equal(got.json.guardConfig.suggestions.length, 1)
  assert.equal(got.json.guardConfig.suggestions[0].ruleNumber, 1)
  assert.equal(got.json.guardConfig.suggestions[0].obligations.length, 2)
  assert.equal(got.json.guardConfig.suggestions[0].obligations[0].require[0].within, 'turn')
  assert.equal(got.json.guardConfig.suggestions[0].obligations[1].require[0].kind, 'args-valid')
  assert.equal((await plugin.readStore()).rules[0].guard.obligations, undefined)

  const early = await request(ctx, 'POST', { action: 'guardConfig.apply', expectedRevision: doc.revision - 1 })
  assert.equal(early.statusCode, 409)
  const applied = await request(ctx, 'POST', { action: 'guardConfig.apply', expectedRevision: doc.revision })
  assert.equal(applied.statusCode, 200)
  assert.equal(applied.json.document.revision, doc.revision + 1)
  const configured = applied.json.document.rules[0]
  assert.deepEqual(configured.guard.confirmBefore, ['edit'])
  assert.equal(configured.guard.obligations.length, 2)
  assert.equal(configured.guard.obligations[0].id, 'auto-multi-question')
  assert.equal(applied.json.guardConfig.appliedRevision, doc.revision + 1)
  assert.ok(applied.json.guardConfig.appliedAt)
  const history = await T.readHistory()
  assert.match(history[history.length - 1].summary, /应用工具义务配置建议（1 条规则）/)

  const againApply = await request(ctx, 'POST', { action: 'guardConfig.apply', expectedRevision: doc.revision + 1 })
  assert.equal(againApply.statusCode, 409)
}))

test('一键配置建议校验：不能为已有 obligations 的规则覆盖，不能提交未知规则或非法义务', () => {
  const snapshot = {
    revision: 3,
    rules: [
      { id: 'r1', number: 1, level: 'L0', title: '已有义务', content: '有多问题必须调用工具。', guard: { obligations: [{ id: 'old', checkpoint: 'turn-end', trigger: { always: true }, require: [{ kind: 'output-matches', pattern: '依据：' }], onViolation: 'warn' }] } },
      { id: 'r2', number: 2, level: 'L0', title: '可配置', content: '调用 ask_user_question 时必须给出选项。' },
    ],
  }
  const state = { id: 'guard-config-test', status: 'running', revision: 3, snapshot }
  const base = { analysisId: state.id, summary: '建议', suggestions: [{ ruleId: 'r2', evidence: '调用 ask_user_question 时必须给出选项。', reason: '规则明确要求', obligations: [{ id: 'a1', checkpoint: 'before-tool', trigger: { tool: 'ask_user_question' }, require: [{ kind: 'args-valid', validator: 'askUserQuestionOptions' }], onViolation: 'block' }] }] }
  const ok = plugin.normalizeGuardConfigSubmission(state, base)
  assert.equal(ok.suggestions[0].ruleId, 'r2')
  assert.equal(ok.suggestions[0].obligations[0].id, 'a1')

  assert.throws(() => plugin.normalizeGuardConfigSubmission(state, { ...base, suggestions: [{ ...base.suggestions[0], ruleId: 'r1' }] }), /已有 guard\.obligations/)
  assert.throws(() => plugin.normalizeGuardConfigSubmission(state, { ...base, analysisId: 'wrong' }), /不匹配/)
  assert.throws(() => plugin.normalizeGuardConfigSubmission(state, { ...base, suggestions: [{ ...base.suggestions[0], ruleId: 'missing' }] }), /不是快照中的规则/)
  assert.throws(() => plugin.normalizeGuardConfigSubmission(state, { ...base, suggestions: [{ ...base.suggestions[0], obligations: [{ id: 'bad', checkpoint: 'turn-end', trigger: { always: true }, require: [{ kind: 'tool-called', tool: 'x' }], onViolation: 'block' }] }] }), /onViolation 在 turn-end 只支持 steer、warn/)
})

test('一键配置应用纯函数：保留已有 confirmBefore，并让配置后的义务立即进入规则 guard', () => {
  const doc = {
    version: 1, revision: 4, categories: [],
    rules: [{ id: 'r1', number: 1, level: 'L0', title: '规则', content: '正文', guard: { confirmBefore: ['edit', 'build'] } }],
    nextNumber: 2,
  }
  const state = { id: 'guard-config-apply', status: 'done', revision: 4, snapshot: structuredClone(doc), appliedAt: null, suggestions: [{ ruleId: 'r1', ruleNumber: 1, ruleTitle: '规则', evidence: '正文', reason: '理由', obligations: [{ id: 'auto-1', checkpoint: 'before-tool', trigger: { tool: 'ask_user_question' }, require: [{ kind: 'args-valid', validator: 'askUserQuestionOptions' }], onViolation: 'block' }] }] }
  const next = plugin.applyGuardConfig(doc, state)
  assert.equal(next.revision, 5)
  assert.deepEqual(next.rules[0].guard.confirmBefore, ['edit', 'build'])
  assert.equal(next.rules[0].guard.obligations[0].id, 'auto-1')
  assert.deepEqual(doc.rules[0].guard, { confirmBefore: ['edit', 'build'] })

  const empty = { ...state, suggestions: [] }
  assert.throws(() => plugin.applyGuardConfig(plugin.applyAction(doc, { action: 'rule.update', id: 'r1', title: '规则', content: '正文' }), empty), /没有可应用/)
})

test('工具义务配置超时状态转换', () => {
  const old = { status: 'running', startedAt: new Date(Date.now() - T.GUARD_CONFIG_TIMEOUT_MS - 1000).toISOString() }
  assert.equal(T.isGuardConfigExpired(old), true)
  const expired = T.expireGuardConfig(old)
  assert.equal(expired.status, 'failed')
  assert.match(expired.error, /15 分钟/)
  assert.equal(T.isGuardConfigExpired({ status: 'done', startedAt: old.startedAt }), false)
})

test('项目级一键配置使用项目级 guard-config.json 与工作区 cwd', () => withHome(async home => {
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
  const result = await request(ctx, 'POST', { action: 'guardConfig.start', expectedRevision: 1 }, url)
  assert.equal(result.statusCode, 200)
  assert.equal(result.json.guardConfig.scope.kind, 'project')
  assert.equal(calls.create.cwd, workspace.replaceAll('\\', '/'))
  assert.match(calls.prompts[0].content[0].text, /项目级规则/)
  assert.match(calls.prompts[0].content[0].text, /示例项目/)
  assert.match(calls.renames[0].title, /工具义务配置 · 示例项目/)
  const projectState = await T.withScope(scope, () => T.readGuardConfigState())
  assert.equal(projectState.snapshot.rules.length, 1)
  assert.equal(projectState.revision, 1)
  assert.equal(await T.readGuardConfigState(), null)
}))
