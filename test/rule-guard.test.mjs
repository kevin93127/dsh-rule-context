import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../index.mjs'

const T = plugin.__testing

async function withHome(fn) {
  const previous = process.env.DSH_HOME
  const home = await mkdtemp(join(tmpdir(), 'dsh-rule-context-guard-'))
  process.env.DSH_HOME = home
  T.resetLoadTracking()
  T.resetRouteGuards()
  try { return await fn(home) } finally {
    await T.waitForStartupSync()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    T.resetRouteGuards()
  }
}

function makeCtx() {
  const handlers = {}
  const tools = []
  const ctx = {
    logger: { info() {}, warn() {} },
    connection: { admit() { return { peer: {} } } },
    effect(fn) { return fn() },
    on(name, fn) { handlers[name] = fn; return () => {} },
    webServer: { register() { return () => {} } },
    tools: { register(tool) { tools.push(tool) } },
  }
  plugin.apply(ctx)
  return { ctx, handlers, tools }
}

function userMessage(text) {
  return { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }
}

const makeDecision = async () => ({ kind: 'continue', messages: [] })
const allow = async () => ({ kind: 'allow' })

test('新用户消息后必须先路由：未路由拦截写入，加载后可继续，空数组也能记录空路由', () => withHome(async () => {
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'category.add', name: '代码改动', description: '修改代码' })
  const catId = doc.categories[0].id
  doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L1', categoryId: catId, title: '代码规则', content: '先看代码。' })
  await plugin.saveStore(doc)
  const { handlers, tools } = makeCtx()
  const loadTool = tools.find(tool => tool.name === 'rule_context_load')
  assert.equal(loadTool.parameters.properties.categories.minItems, undefined)
  const agent = { id: 'guard-agent-1', session: { id: 'guard-agent-1', header: {} } }
  const step = await handlers['agent/pre-step']({
    agent, turn: 1, step: 1, signal: { aborted: false }, messages: [userMessage('看一下这段代码')],
  }, makeDecision)
  assert.equal(step.messages.length, 1)
  assert.match(step.messages[0].content[0].text, /路由检查/)
  assert.equal(T.routeStateFor(agent).routed, false)

  const denied = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal },
    allow,
  )
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /路由门禁/)
  const read = await handlers['tools/pre-execute'](
    { agent, name: 'read', arguments: {}, signal: new AbortController().signal },
    allow,
  )
  assert.equal(read.kind, 'allow')

  await loadTool.execute({ categories: [catId] }, { agent })
  assert.equal(T.routeStateFor(agent).routed, true)
  const allowed = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal },
    allow,
  )
  assert.equal(allowed.kind, 'allow')

  await handlers['agent/pre-step']({
    agent, turn: 2, step: 1, signal: { aborted: false }, messages: [userMessage('这个按钮样式不好看')],
  }, makeDecision)
  assert.equal(T.routeStateFor(agent).routed, false)
  await loadTool.execute({ categories: [] }, { agent })
  assert.equal(T.routeStateFor(agent).routed, true)

  const lines = (await readFile(join(process.env.DSH_HOME, 'rules', 'guard-log.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines[0].event, 'guard-block')
  assert.equal(lines[0].gate, 'route')
}))

test('首次拦截合并列出本轮全部未满足门禁；纯继续消息不重置已通过状态', () => withHome(async () => {
  assert.equal(plugin.isContinuationMessage(' 继续吧。谢谢 '), true)
  assert.equal(plugin.isContinuationMessage('好的，继续'), true)
  assert.equal(plugin.isContinuationMessage('继续，但把菜单也补上'), false)
  const { handlers, tools } = makeCtx()
  const loadTool = tools.find(tool => tool.name === 'rule_context_load')
  const reviewTool = tools.find(tool => tool.name === 'rule_context_skill_review')
  const agent = { id: 'guard-agent-batch', session: { id: 'guard-agent-batch', header: {} } }
  const catalog = {
    role: 'user', source: { kind: 'skill-catalog', entries: [{ name: 'skill-alpha', description: 'A' }] },
    content: [{ type: 'text', text: 'catalog' }],
  }
  await handlers['agent/pre-step']({
    agent, turn: 1, step: 1, signal: { aborted: false }, messages: [userMessage('做一件事'), catalog],
  }, makeDecision)
  const both = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(both.kind, 'deny')
  assert.match(both.reason, /路由门禁/)
  assert.match(both.reason, /skill 核验门禁/)
  const last = (await readFile(join(process.env.DSH_HOME, 'rules', 'guard-log.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line)).at(-1)
  assert.deepEqual(last.gates, ['route', 'skill-review'])

  await loadTool.execute({ categories: [] }, { agent })
  await reviewTool.execute({ reviewed: ['skill-alpha'], selected: [] }, { agent })
  assert.equal(T.routeStateFor(agent).routed, true)
  assert.equal(T.routeStateFor(agent).skillReviewed, true)

  const checked = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(checked.kind, 'allow')
  const continuation = await handlers['agent/pre-step']({
    agent, turn: 2, step: 1, signal: { aborted: false }, messages: [userMessage('继续')],
  }, makeDecision)
  assert.equal(continuation.messages.length, 0)
  assert.equal(T.routeStateFor(agent).routed, true)
  assert.equal(T.routeStateFor(agent).skillReviewed, true)
  const stillAllowed = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(stillAllowed.kind, 'allow')
  const scoped = await handlers['agent/pre-step']({
    agent, turn: 3, step: 1, signal: { aborted: false }, messages: [userMessage('继续，但把菜单也补上')],
  }, makeDecision)
  assert.equal(scoped.messages.length, 1)
  assert.equal(T.routeStateFor(agent).routed, false)
  assert.equal(T.routeStateFor(agent).skillReviewed, false)
}))

test('guard.confirmBefore：编辑/构建门禁需用户回答 ask_user_question 后才放行', () => withHome(async () => {
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, { action: 'category.add', name: '修复', description: '' })
  const catId = doc.categories[0].id
  doc = plugin.applyAction(doc, {
    action: 'rule.add', level: 'L1', categoryId: catId, title: '先确认',
    content: '改代码和构建前先向用户确认。', guard: { confirmBefore: ['edit', 'build'] },
  })
  await plugin.saveStore(doc)
  const { handlers, tools } = makeCtx()
  const loadTool = tools.find(tool => tool.name === 'rule_context_load')
  const agent = { id: 'guard-agent-2', session: { id: 'guard-agent-2', header: {} } }
  await handlers['agent/pre-step']({
    agent, turn: 1, step: 1, signal: { aborted: false }, messages: [userMessage('帮我处理一下')],
  }, makeDecision)
  await loadTool.execute({ categories: [catId] }, { agent })
  assert.equal(T.routeStateFor(agent).needsEdit, true)
  assert.equal(T.routeStateFor(agent).needsBuild, true)
  const editBlocked = await handlers['tools/pre-execute'](
    { agent, name: 'apply_patch', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(editBlocked.kind, 'deny')
  assert.match(editBlocked.reason, /规则门禁/)
  const buildBlocked = await handlers['tools/pre-execute'](
    { agent, name: 'bash', arguments: { command: 'cd /repo && dotnet build X.csproj' }, signal: new AbortController().signal }, allow,
  )
  assert.equal(buildBlocked.kind, 'deny')
  const harmlessBash = await handlers['tools/pre-execute'](
    { agent, name: 'bash', arguments: { command: 'git status --short' }, signal: new AbortController().signal }, allow,
  )
  assert.equal(harmlessBash.kind, 'allow')

  await handlers['tools/post-execute'](
    { agent, name: 'ask_user_question', arguments: {} }, { isError: false }, async () => ({ kind: 'accept' }),
  )
  assert.equal(T.routeStateFor(agent).confirmed, true)
  const editAllowed = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(editAllowed.kind, 'allow')

  await handlers['agent/pre-step']({
    agent, turn: 2, step: 1, signal: { aborted: false }, messages: [userMessage('继续，但把返回值也检查一下')],
  }, makeDecision)
  assert.equal(T.routeStateFor(agent).confirmed, false)
  assert.equal(T.routeStateFor(agent).routed, false)
}))

test('skill 目录核验门禁：使用会话提供的 skill-catalog，要求逐项覆盖且选中项已用 skill 加载', () => withHome(async () => {
  const { handlers, tools } = makeCtx()
  const loadTool = tools.find(tool => tool.name === 'rule_context_load')
  const reviewTool = tools.find(tool => tool.name === 'rule_context_skill_review')
  assert.ok(reviewTool)
  const agent = { id: 'guard-agent-skill', session: { id: 'guard-agent-skill', header: {} } }
  const catalog = {
    role: 'user',
    source: { kind: 'skill-catalog', form: 'catalog', entries: [{ name: 'skill-alpha', description: 'Alpha' }, { name: 'skill-beta', description: 'Beta' }] },
    content: [{ type: 'text', text: '<available_skills>…</available_skills>' }],
  }
  const step = await handlers['agent/pre-step']({
    agent, turn: 1, step: 1, signal: { aborted: false }, messages: [userMessage('开始处理'), catalog],
  }, makeDecision)
  assert.match(step.messages[0].content[0].text, /2 个 skill/)
  assert.deepEqual(T.routeStateFor(agent).availableSkills, ['skill-alpha', 'skill-beta'])
  await loadTool.execute({ categories: [] }, { agent })

  const skillBlocked = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(skillBlocked.kind, 'deny')
  assert.match(skillBlocked.reason, /skill 核验门禁/)
  await assert.rejects(
    () => reviewTool.execute({ reviewed: ['skill-alpha'], selected: [] }, { agent }),
    /缺少：skill-beta/,
  )
  await assert.rejects(
    () => reviewTool.execute({ reviewed: ['skill-alpha', 'skill-beta'], selected: ['skill-alpha'] }, { agent }),
    /尚未成功加载.*skill-alpha/,
  )
  const reviewed = await reviewTool.execute({ reviewed: ['skill-alpha', 'skill-beta'], selected: [] }, { agent })
  assert.match(reviewed, /已逐项核对 2 个 skill/)
  assert.equal(T.routeStateFor(agent).skillReviewed, true)
  const allowed = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(allowed.kind, 'allow')

  await handlers['agent/pre-step']({
    agent, turn: 2, step: 1, signal: { aborted: false }, messages: [userMessage('继续实现')],
  }, makeDecision)
  assert.equal(T.routeStateFor(agent).skillReviewed, false)
  assert.deepEqual(T.routeStateFor(agent).availableSkills, ['skill-alpha', 'skill-beta'])
  await loadTool.execute({ categories: [] }, { agent })
  await handlers['tools/post-execute'](
    { agent, name: 'skill', arguments: { name: 'skill-alpha' } }, { isError: false }, async () => ({ kind: 'accept' }),
  )
  assert.equal(T.routeStateFor(agent).routed, false)
  assert.equal(T.routeStateFor(agent).routeStaleReason, 'skill-loaded')
  assert.equal(T.routeStateFor(agent).skillReviewed, false)
  await reviewTool.execute({ reviewed: ['skill-alpha', 'skill-beta'], selected: ['skill-alpha'] }, { agent })
  await loadTool.execute({ categories: [] }, { agent })
  const allowedAgain = await handlers['tools/pre-execute'](
    { agent, name: 'apply_patch', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(allowedAgain.kind, 'allow')
}))

test('skill-catalog 位于 next() 返回的 decision.messages 时同样被捕获；未初始化的分析 agent 不受门禁影响', () => withHome(async () => {
  assert.equal(plugin.isBuildOrTestCommand("python - <<'PY'\nprint('MSBuild bin\\Debug Release')\nPY"), false)
  assert.equal(plugin.isBuildOrTestCommand('echo "npm test"'), false)
  assert.equal(plugin.isBuildOrTestCommand('cd /repo && npm test'), true)
  const { handlers } = makeCtx()
  const uninitialized = await handlers['tools/pre-execute'](
    { agent: { id: 'readonly-analysis-agent' }, name: 'bash', arguments: { command: 'dotnet build X.csproj' }, signal: new AbortController().signal },
    allow,
  )
  assert.equal(uninitialized.kind, 'allow')

  const agent = { id: 'guard-agent-decision', session: { id: 'guard-agent-decision', header: {} } }
  const user = userMessage('读取旧会话并继续配置')
  const catalog = {
    role: 'user',
    source: { kind: 'skill-catalog', entries: [{ name: 'skill-alpha' }, { name: 'skill-beta' }] },
    content: [{ type: 'text', text: '<available_skills>…</available_skills>' }],
  }
  const withCatalog = async () => ({ kind: 'continue', messages: [user, catalog] })
  const step = await handlers['agent/pre-step']({
    agent, turn: 1, step: 1, signal: { aborted: false }, messages: [user],
  }, withCatalog)
  assert.deepEqual(T.routeStateFor(agent).availableSkills, ['skill-alpha', 'skill-beta'])
  const reminders = step.messages.filter(message => message.source?.kind === 'rule-context')
  assert.equal(reminders.length, 1)
  assert.match(reminders[0].content[0].text, /2 个 skill/)
}))

test('guard 字段支持规则新增/更新/清除、导入导出与非法值校验', () => withHome(async () => {
  let doc = await plugin.readStore()
  doc = plugin.applyAction(doc, {
    action: 'rule.add', level: 'L0', title: '受控规则', content: '受控规则正文。',
    guard: { confirmBefore: ['edit', 'build'] },
  })
  assert.deepEqual(doc.rules[0].guard, { confirmBefore: ['edit', 'build'] })
  doc = plugin.applyAction(doc, {
    action: 'rule.update', id: doc.rules[0].id, title: '受控规则', content: '受控规则正文。',
    guard: { confirmBefore: ['build'] },
  })
  assert.deepEqual(doc.rules[0].guard, { confirmBefore: ['build'] })
  const exported = plugin.buildRuleExport(doc, 'global')
  assert.deepEqual(exported.rules[0].guard, { confirmBefore: ['build'] })
  assert.deepEqual(plugin.normalizeRuleImport(exported).rules[0].guard, { confirmBefore: ['build'] })
  doc = plugin.applyAction(doc, { action: 'rule.update', id: doc.rules[0].id, title: '受控规则', content: '受控规则正文。', guard: null })
  assert.equal('guard' in doc.rules[0], false)
  assert.throws(() => plugin.applyAction(doc, {
    action: 'rule.update', id: doc.rules[0].id, title: 'x', content: 'x', guard: { confirmBefore: ['delete'] },
  }), /只支持 edit、build/)
  assert.throws(() => plugin.normalizeRuleImport({
    categories: [], rules: [{ id: 'r1', number: 1, title: 'x', content: 'x', level: 'L0', guard: { confirmBefore: ['oops'] } }],
  }), /只支持 edit、build/)
}))

test('一键解析接受 robustness 与 generalization（通用规则提炼），且提炼动作可作为优化稿提交', () => {
  const snapshot = { rules: [{ id: 'r1' }, { id: 'r2' }] }
  const report = plugin.normalizeAnalysisReport(
    { id: 'analysis-test', snapshot },
    {
      analysisId: 'analysis-test',
      summary: '规则强化与通用规则提炼建议',
      findings: [
        { kind: 'robustness', ruleIds: ['r1'], evidence: '证据', description: '条件含糊', suggestion: '明确条件' },
        { kind: 'generalization', ruleIds: ['r1', 'r2'], evidence: '两条规则都要求先确认', description: '通用确认纪律被分散在 L1', suggestion: '提取到 L0' },
      ],
    },
  )
  assert.deepEqual(report.findings.map(finding => finding.kind), ['robustness', 'generalization'])
  const draft = plugin.normalizeAnalysisDraft(
    { id: 'analysis-test', snapshot },
    {
      analysisId: 'analysis-test',
      summary: '提炼通用确认纪律',
      changes: [
        { action: 'rule.add', level: 'L0', title: '确认纪律', content: '执行前先确认。' },
        { action: 'rule.update', id: 'r1', title: '规则一', content: '保留该分类专属内容。' },
        { action: 'rule.move', id: 'r2', level: 'L0' },
      ],
    },
  )
  assert.equal(draft.changes.length, 3)
  assert.equal(plugin.applyAnalysisDraft(snapshot, { status: 'done', revision: 0, snapshot, draft }).rules.length, 3)
})

test('一键解析闭环：复述上轮仍存在/已解决 finding，并校验优化稿覆盖每条本轮 finding', () => {
  const snapshot = { rules: [{ id: 'r1', number: 1, level: 'L0', title: '规则', content: '原文' }], categories: [] }
  const baseline = {
    analysisId: 'analysis-old',
    revision: 2,
    appliedRevision: 3,
    findings: [
      { id: 'F1', kind: 'other', ruleIds: ['r1'], evidence: '原文', description: '旧问题一', suggestion: '修复一' },
      { id: 'F2', kind: 'other', ruleIds: ['r1'], evidence: '原文', description: '旧问题二', suggestion: '修复二' },
    ],
  }
  const state = { id: 'analysis-new', snapshot, baseline }
  const nextFinding = {
    kind: 'other', ruleIds: ['r1'], evidence: '原文', description: '仍存在的旧问题一', suggestion: '修复一',
  }
  assert.throws(
    () => plugin.normalizeAnalysisReport(state, {
      analysisId: state.id, summary: '未交代基线', findings: [{ ...nextFinding, priorFindingIds: ['F1'] }], resolvedFindingIds: [],
    }),
    /未交代上一轮已应用的全部 finding：缺少 F2/,
  )
  const report = plugin.normalizeAnalysisReport(state, {
    analysisId: state.id,
    summary: '复核上一轮',
    findings: [{ ...nextFinding, priorFindingIds: ['F1'] }],
    resolvedFindingIds: ['F2'],
  })
  assert.equal(report.findings[0].id, 'F1')
  assert.deepEqual(report.findings[0].priorFindingIds, ['F1'])
  assert.deepEqual(report.comparison, {
    previousAnalysisId: 'analysis-old', previousRevision: 2, previousCount: 2,
    resolvedCount: 1, persistingCount: 1, newCount: 0,
  })

  const draftState = { id: state.id, snapshot, report }
  const change = { action: 'rule.update', id: 'r1', title: '规则', content: '已修订', addresses: ['F1'] }
  const draft = plugin.normalizeAnalysisDraft(draftState, {
    analysisId: state.id, summary: '修订', changes: [change], unresolved: [],
  })
  assert.deepEqual(draft.changes[0].addresses, ['F1'])
  assert.deepEqual(draft.unresolved, [])
  assert.throws(
    () => plugin.normalizeAnalysisDraft(draftState, {
      analysisId: state.id, summary: '漏了覆盖',
      changes: [{ ...change, addresses: undefined }],
    }),
    /addresses 必须至少引用一条本次解析的 finding id/,
  )

  const report2 = {
    ...report,
    findings: [
      ...report.findings,
      { id: 'F2', kind: 'other', ruleIds: ['r1'], evidence: '原文', description: '新问题', suggestion: '修复', priorFindingIds: [] },
    ],
  }
  const state2 = { ...draftState, report: report2 }
  assert.throws(
    () => plugin.normalizeAnalysisDraft(state2, {
      analysisId: state.id, summary: '漏了 F2', changes: [change], unresolved: [],
    }),
    /未覆盖：F2/,
  )
  const withUnresolved = plugin.normalizeAnalysisDraft(state2, {
    analysisId: state.id,
    summary: 'F2 需人工决定',
    changes: [change],
    unresolved: [{ findingId: 'F2', reason: '涉及业务权限选择，需用户确认' }],
  })
  assert.deepEqual(withUnresolved.unresolved, [{ findingId: 'F2', reason: '涉及业务权限选择，需用户确认' }])
})

test('插件内置 L0 范围变化规则；加载新 skill 或 20 次工具调用后路由失效并需重新加载', () => withHome(async () => {
  const compiled = T.compileAgents({ categories: [], rules: [{ number: 1, level: 'L0', title: '自定义规则', content: '内容' }] })
  assert.match(compiled, /插件内置规则：执行范围变化时重新路由/)
  assert.match(compiled, /不得以开工时已加载过某个分类为由/)

  const { handlers, tools } = makeCtx()
  const loadTool = tools.find(tool => tool.name === 'rule_context_load')
  const agent = { id: 'guard-agent-refresh', session: { id: 'guard-agent-refresh', header: {} } }
  await handlers['agent/pre-step']({
    agent, turn: 1, step: 1, signal: { aborted: false }, messages: [userMessage('开始处理')],
  }, makeDecision)
  await loadTool.execute({ categories: [] }, { agent })
  assert.equal(T.routeStateFor(agent).routed, true)
  for (let index = 0; index < T.ROUTE_REFRESH_TOOL_CALLS; index += 1) {
    await handlers['tools/post-execute'](
      { agent, name: 'read', arguments: {} }, { isError: false }, async () => ({ kind: 'accept' }),
    )
  }
  assert.equal(T.routeStateFor(agent).routed, false)
  assert.equal(T.routeStateFor(agent).routeStaleReason, 'periodic')
  const refreshed = await handlers['agent/pre-step']({
    agent, turn: 1, step: 2, signal: { aborted: false }, messages: [],
  }, makeDecision)
  assert.match(refreshed.messages.at(-1).content[0].text, /路由复核/)
  const blocked = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(blocked.kind, 'deny')
  assert.match(blocked.reason, /20 次工具调用/)
  await loadTool.execute({ categories: [] }, { agent })
  assert.equal(T.routeStateFor(agent).routed, true)

  await handlers['tools/post-execute'](
    { agent, name: 'skill', arguments: { name: 'new-skill' } }, { isError: false }, async () => ({ kind: 'accept' }),
  )
  assert.equal(T.routeStateFor(agent).routed, false)
  assert.equal(T.routeStateFor(agent).routeStaleReason, 'skill-loaded')
  assert.equal(T.routeStateFor(agent).skillReviewed, false)
  const skillBlocked = await handlers['tools/pre-execute'](
    { agent, name: 'edit', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(skillBlocked.kind, 'deny')
  assert.match(skillBlocked.reason, /加载了新的 skill/)
}))

test('一键优化应用前强制校验 L0 预算 12000：超限须精简或降级，旧草稿在 apply 时同样拒绝', () => {
  const original = {
    revision: 0,
    categories: [{ id: 'c1', name: '代码改动', description: '' }],
    rules: [{ id: 'r1', number: 1, level: 'L0', title: '超长规则', content: '甲'.repeat(12050) }],
  }
  const report = {
    findings: [{ id: 'F1', kind: 'redundant', ruleIds: ['r1'], evidence: '甲', description: 'L0 超限', suggestion: '精简' }],
  }
  const state = { id: 'analysis-budget', snapshot: original, report }
  const change = (content, extra = {}) => ({
    action: 'rule.update', id: 'r1', title: '超长规则', content, addresses: ['F1'], ...extra,
  })
  assert.throws(
    () => plugin.normalizeAnalysisDraft(state, { analysisId: state.id, summary: '改为同义扩写', changes: [change('乙'.repeat(12100))] }),
    /应用后 L0 .*超过上限 12000.*精简、合并.*rule\.move/,
  )
  const shortened = plugin.normalizeAnalysisDraft(state, {
    analysisId: state.id, summary: '精简到预算内', changes: [change('丙'.repeat(9000))],
  })
  assert.ok(shortened.l0Before > 12000)
  assert.ok(shortened.l0After <= 12000)
  assert.equal(shortened.l0Budget, 12000)

  const downgraded = plugin.normalizeAnalysisDraft(state, {
    analysisId: state.id,
    summary: '降级到对应 L1',
    changes: [{ action: 'rule.move', id: 'r1', level: 'L1', categoryId: 'c1', addresses: ['F1'] }],
  })
  assert.equal(downgraded.l0After, 0)

  const oldDraftState = {
    status: 'done', revision: 0, snapshot: structuredClone(original),
    draft: { changes: [{ action: 'rule.update', id: 'r1', title: '超长规则', content: '丁'.repeat(12100) }] },
  }
  assert.throws(() => plugin.applyAnalysisDraft(original, oldDraftState), /应用后 L0 .*超过上限 12000/)
})

test('finding 严重度与收敛判定：仅有 minor 且 L0 未超预算才收敛，超预算或存在 blocker/major 不收敛', () => {
  const snapshot = { revision: 0, rules: [{ id: 'r1', number: 1, level: 'L0', title: '规则', content: '原文' }], categories: [], nextNumber: 2 }
  const state = { id: 'analysis-severity', snapshot }
  const make = (findings) => plugin.normalizeAnalysisReport(state, { analysisId: state.id, summary: '结论', findings })
  const minor = { kind: 'robustness', severity: 'minor', ruleIds: ['r1'], evidence: '原文', description: '低风险措辞建议', suggestion: '可选调整' }
  const onlyMinor = make([minor])
  assert.equal(onlyMinor.findings[0].severity, 'minor')
  assert.deepEqual(onlyMinor.severityCounts, { blocker: 0, major: 0, minor: 1 })
  assert.equal(onlyMinor.convergence.status, 'converged')
  assert.equal(onlyMinor.convergence.actionableCount, 0)

  const mixed = make([{ ...minor, severity: 'blocker' }, { ...minor, severity: 'major' }])
  assert.deepEqual(mixed.severityCounts, { blocker: 1, major: 1, minor: 0 })
  assert.equal(mixed.convergence.status, 'needs-work')
  assert.equal(mixed.convergence.actionableCount, 2)
  assert.throws(() => make([{ ...minor, severity: 'critical' }]), /severity 必须是 blocker、major、minor 之一/)

  const legacy = make([{ kind: 'other', ruleIds: ['r1'], evidence: '原文', description: '旧格式', suggestion: '建议' }])
  assert.equal(legacy.findings[0].severity, 'major')
  assert.equal(legacy.convergence.status, 'needs-work')

  const overSnapshot = { ...snapshot, rules: [{ ...snapshot.rules[0], content: '字'.repeat(12001) }] }
  const over = plugin.normalizeAnalysisReport({ id: 'analysis-over', snapshot: overSnapshot }, {
    analysisId: 'analysis-over', summary: '超预算', findings: [minor],
  })
  assert.equal(over.convergence.status, 'needs-work')
  assert.equal(over.convergence.l0OverBudget, true)

  const convergedState = { id: state.id, snapshot, report: onlyMinor }
  assert.throws(() => plugin.normalizeAnalysisDraft(convergedState, {
    analysisId: state.id, summary: '不应生成', changes: [{ action: 'rule.update', id: 'r1', title: '规则', content: '新内容', addresses: ['F1'] }],
  }), /已达收敛条件/)
})

test('优化稿只强制覆盖 blocker/major；minor 可留作观察，但不能单独驱动改动', () => {
  const snapshot = { revision: 0, rules: [{ id: 'r1', number: 1, level: 'L0', title: '规则', content: '原文' }], categories: [], nextNumber: 2 }
  const report = {
    findings: [
      { id: 'F1', kind: 'robustness', severity: 'major', ruleIds: ['r1'], evidence: '原文', description: '重要问题', suggestion: '修正' },
      { id: 'F2', kind: 'other', severity: 'minor', ruleIds: ['r1'], evidence: '原文', description: '轻微建议', suggestion: '可选' },
    ],
  }
  const state = { id: 'analysis-actionable', snapshot, report }
  const change = { action: 'rule.update', id: 'r1', title: '规则', content: '修订后', addresses: ['F1'] }
  const accepted = plugin.normalizeAnalysisDraft(state, { analysisId: state.id, summary: '只修重要问题', changes: [change] })
  assert.equal(accepted.changes.length, 1)
  assert.deepEqual(accepted.unresolved, [])
  assert.throws(() => plugin.normalizeAnalysisDraft(state, {
    analysisId: state.id, summary: '只修轻微项', changes: [{ ...change, addresses: ['F2'] }],
  }), /只引用了轻微（minor）finding/)
  assert.throws(() => plugin.normalizeAnalysisDraft({ ...state, report: { findings: [
    ...report.findings,
    { id: 'F3', kind: 'conflict', severity: 'blocker', ruleIds: ['r1'], evidence: '原文', description: '漏掉阻断项', suggestion: '修复' },
  ] } }, { analysisId: state.id, summary: '漏掉 blocker', changes: [change] }), /未覆盖：F3/)
})
