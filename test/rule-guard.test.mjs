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
  await reviewTool.execute({ reviewed: ['skill-alpha', 'skill-beta'], selected: ['skill-alpha'] }, { agent })
  const allowedAgain = await handlers['tools/pre-execute'](
    { agent, name: 'apply_patch', arguments: {}, signal: new AbortController().signal }, allow,
  )
  assert.equal(allowedAgain.kind, 'allow')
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

test('一键解析接受 robustness（规则强化）发现类别', () => {
  const report = plugin.normalizeAnalysisReport(
    { id: 'analysis-test', snapshot: { rules: [{ id: 'r1' }] } },
    {
      analysisId: 'analysis-test',
      summary: '规则强化建议',
      findings: [{ kind: 'robustness', ruleIds: ['r1'], evidence: '证据', description: '条件含糊', suggestion: '明确条件' }],
    },
  )
  assert.equal(report.findings[0].kind, 'robustness')
})
