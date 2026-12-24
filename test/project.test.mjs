import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import * as plugin from '../index.mjs'

const T = plugin.__testing
const PROJECT_RULES = '# 项目约定\n\n## 构建\n\n只跑单测。\n\n## 提交\n\n说明写清范围。\n'

async function withHome(fn) {
  const previous = process.env.DSH_HOME
  const home = await mkdtemp(join(tmpdir(), 'dsh-rule-context-project-'))
  process.env.DSH_HOME = home
  try { return await fn(home) } finally {
    await T.waitForStartupSync()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

async function makeWorkspace(home) {
  const workspace = join(home, 'workspace')
  await mkdir(join(workspace, 'nested', 'deep'), { recursive: true })
  await mkdir(join(workspace, 'node_modules', 'ignored'), { recursive: true })
  await writeFile(join(workspace, 'AGENTS.md'), PROJECT_RULES, 'utf8')
  await writeFile(join(workspace, 'nested', 'CLAUDE.md'), '# 子目录约定\n\n只在子目录生效。\n', 'utf8')
  await writeFile(join(workspace, 'nested', 'deep', 'AGENTS.local.md'), '# 深层约定\n\n深层规则。\n', 'utf8')
  await writeFile(join(workspace, 'node_modules', 'ignored', 'AGENTS.md'), '# 忽略\n', 'utf8')
  return workspace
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

async function request(ctx, method, payload, url) {
  const res = makeRes()
  await T.handleRequest(ctx, makeReq(method, payload, url), res)
  return { ...res, json: res.body ? JSON.parse(res.body) : null }
}

function projectUrl(workspace, title = '示例项目') {
  return '/api/rule-context?scope=project&workspace=' + encodeURIComponent(workspace) + '&title=' + encodeURIComponent(title)
}

function makeCtx(workspaces, extra = {}) {
  return {
    logger: { info() {}, warn() {} },
    connection: { admit() { return { peer: {} } } },
    effect(fn) { return fn() },
    on() { return () => {} },
    webServer: { register() { return () => {} } },
    tools: { register() {} },
    workspaceRegistry: { list: async () => workspaces },
    ...extra,
  }
}

test('项目级存储独立于全局，路径与生成底座带项目上下文', () => withHome(async home => {
  const workspace = await makeWorkspace(home)
  const scope = { kind: 'project', workspacePath: workspace, workspaceTitle: '示例项目' }
  const scoped = await T.withScope(scope, async () => {
    const doc = await plugin.readStore()
    return { doc, scope: T.currentScope(), agents: plugin.compileAgents(doc) }
  })
  const { doc } = scoped
  assert.equal(doc.rules.length, 0)
  assert.equal(doc.workspacePath, scoped.scope.workspacePath)
  assert.match(scoped.agents, /# 项目级规则 · L0 规则底座 · 示例项目/)
  const withCategory = plugin.applyAction(doc, { action: 'category.add', name: '项目分类', description: '项目说明' })
  assert.match(await T.withScope(scope, async () => plugin.compileAgents(withCategory)), /scope: "project"/)
  await access(join(home, 'rules', 'projects', T.workspaceKey(workspace) + '.json'))
  await assert.rejects(access(join(home, 'rules', 'rules.json')))
}))

test('候选扫描发现根和嵌套指令文件，并跳过 node_modules', () => withHome(async home => {
  const workspace = await makeWorkspace(home)
  const candidates = await T.scanInstructionCandidates(workspace)
  assert.deepEqual(candidates.map(item => item.relative), ['AGENTS.md', 'nested/CLAUDE.md', 'nested/deep/AGENTS.local.md'])
  assert.equal(candidates[0].absolute, join(workspace, 'AGENTS.md'))
}))

test('项目级 HTTP API：列表、候选、导入原文件不改写，全局文档不受影响', () => withHome(async home => {
  const workspace = await makeWorkspace(home)
  const ctx = makeCtx([{ id: 'w1', path: workspace, title: '示例项目' }])
  const global = await request(ctx, 'GET')
  assert.equal(global.statusCode, 200)
  assert.equal(global.json.workspaces.length, 1)
  assert.equal(global.json.workspaces[0].title, '示例项目')

  const before = await readFile(join(workspace, 'AGENTS.md'), 'utf8')
  const got = await request(ctx, 'GET', undefined, projectUrl(workspace))
  assert.equal(got.statusCode, 200)
  assert.equal(got.json.scope.kind, 'project')
  assert.equal(got.json.candidates.length, 3)
  assert.equal(got.json.document.revision, 0)

  const imported = await request(ctx, 'POST', {
    action: 'project.import',
    files: ['AGENTS.md'],
    expectedRevision: 0,
  }, projectUrl(workspace))
  assert.equal(imported.statusCode, 200)
  assert.equal(imported.json.document.revision, 1)
  assert.equal(imported.json.document.rules.length, 2)
  assert.ok(imported.json.document.rules.every(rule => rule.level === 'L0' && rule.sourceFile === 'AGENTS.md'))
  assert.match(plugin.compileAgents(imported.json.document), /只跑单测/)
  assert.match(imported.json.document.sources[0], /AGENTS\.md/)
  assert.equal(await readFile(join(workspace, 'AGENTS.md'), 'utf8'), before)

  const globalAfter = await request(ctx, 'GET')
  assert.equal(globalAfter.json.document.rules.length, 0)
  assert.equal(globalAfter.json.document.revision, 0)
}))

test('rule_context_load 支持 scope=project，按会话 cwd 选最长工作区并独立去重', () => withHome(async home => {
  T.resetLoadTracking()
  const workspace = await makeWorkspace(home)
  const child = join(workspace, 'nested')
  const ctx = makeCtx([{ id: 'root', path: home, title: 'HOME' }, { id: 'w1', path: workspace, title: '示例项目' }, { id: 'w2', path: child, title: '子项目' }])
  let loadTool
  const callCtx = { ...ctx, tools: { register(tool) { if (tool.name === 'rule_context_load') loadTool = tool } } }
  plugin.apply(callCtx)
  await new Promise(resolve => setTimeout(resolve, 50))
  let globalDoc = await plugin.readStore()
  globalDoc = plugin.applyAction(globalDoc, { action: 'category.add', name: '全局规范', description: '全局内约定' })
  globalDoc = plugin.applyAction(globalDoc, { action: 'rule.add', level: 'L1', categoryId: globalDoc.categories[0].id, title: '全局规则', content: '全局 L1 正文。' })
  await plugin.saveStore(globalDoc)
  const globalCatId = globalDoc.categories[0].id

  const scope = { kind: 'project', workspacePath: child, workspaceTitle: '子项目' }
  await T.withScope(scope, async () => {
    let doc = await plugin.readStore()
    doc = plugin.applyAction(doc, { action: 'category.add', name: '项目规范', description: '项目内约定' })
    doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L1', categoryId: doc.categories[0].id, title: '项目提交', content: '项目 L1 正文。' })
    await plugin.saveStore(doc)
  })
  const exec = { agent: { id: 'agent-project', session: { header: { cwd: join(child, 'deep') } } } }
  const text = await loadTool.execute({ categories: ['missing'], scope: 'project' }, exec)
  assert.match(text, /没有找到任务分类：missing/)

  // 改用真实存在的分类 id 才能验证标题。
  let doc = await T.withScope(scope, () => plugin.readStore())
  const catId = doc.categories[0].id
  const loaded = await loadTool.execute({ categories: [catId], scope: 'project' }, exec)
  assert.match(loaded, /项目级 L1 任务分类规则/)
  assert.match(loaded, /项目 L1 正文/)
  const duplicate = await loadTool.execute({ categories: [catId], scope: 'project' }, exec)
  assert.match(duplicate, /加载过这些分类/)
  const globalLoaded = await loadTool.execute({ categories: [globalCatId] }, exec)
  assert.match(globalLoaded, /^# L1 任务分类规则（按需加载）/)
  assert.match(globalLoaded, /全局 L1 正文/)

  const outside = await loadTool.execute({ categories: [catId], scope: 'project' }, { agent: { id: 'outside', session: { header: { cwd: join(home, '..', 'unregistered-place') } } } })
  assert.match(outside, /不属于任何已登记的工作区/)
}))

test('agent/pre-step 首步注入项目级 L0 底座，且同一 turn 只注入一次', () => withHome(async home => {
  const workspace = await makeWorkspace(home)
  const handlers = {}
  const ctx = makeCtx([{ id: 'w1', path: workspace, title: '示例项目' }], {
    on(name, fn) { handlers[name] = fn; return () => {} },
  })
  await plugin.readStore()
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 50))
  await T.withScope({ kind: 'project', workspacePath: workspace, workspaceTitle: '示例项目' }, async () => {
    let doc = await plugin.readStore()
    doc = plugin.applyAction(doc, { action: 'rule.add', level: 'L0', title: '项目铁律', content: '必须遵守项目规定。' })
    await plugin.saveStore(doc)
  })
  const session = { header: { cwd: join(workspace, 'nested') } }
  const makeDecision = async () => ({ kind: 'continue', messages: [] })
  const first = await handlers['agent/pre-step']({ agent: { session }, turn: 1, step: 1, signal: { aborted: false } }, makeDecision)
  assert.equal(first.messages.length, 1)
  assert.match(first.messages[0].content[0].text, /项目级规则底座/)
  assert.match(first.messages[0].content[0].text, /必须遵守项目规定/)
  assert.equal(first.messages[0].source.kind, 'rule-context')
  const again = await handlers['agent/pre-step']({ agent: { session }, turn: 1, step: 1, signal: { aborted: false } }, makeDecision)
  assert.equal(again.messages.length, 0)
  const nextTurn = await handlers['agent/pre-step']({ agent: { session }, turn: 2, step: 1, signal: { aborted: false } }, makeDecision)
  assert.equal(nextTurn.messages.length, 1)
  const nonFirstStep = await handlers['agent/pre-step']({ agent: { session }, turn: 3, step: 2, signal: { aborted: false } }, makeDecision)
  assert.equal(nonFirstStep.messages.length, 0)
}))

test('项目级候选先预览推荐级别，确认后才按用户修改的级别追加', () => withHome(async home => {
  const workspace = await makeWorkspace(home)
  const nestedFile = join(workspace, 'nested', 'CLAUDE.md')
  const original = '# 子目录约定\n\n## 代码改动\n\n当需要修改代码时，请先加载本分类。\n'
  await writeFile(nestedFile, original, 'utf8')
  const ctx = makeCtx([{ id: 'w1', path: workspace, title: '示例项目' }])
  const url = projectUrl(workspace)

  const preview = await request(ctx, 'POST', { action: 'project.import.preview', files: ['nested/CLAUDE.md'] }, url)
  assert.equal(preview.statusCode, 200)
  const imported = preview.json.importPreview
  assert.equal(imported.data.rules.length, 1)
  assert.equal(imported.data.rules[0].title, 'nested/CLAUDE.md · 子目录约定')
  assert.equal(imported.data.rules[0].level, 'L1')
  assert.match(imported.recommendations[imported.data.rules[0].id].reason, /任务限定/)
  assert.equal(preview.json.document.revision, 0)
  assert.equal(preview.json.document.rules.length, 0)
  assert.equal(await readFile(nestedFile, 'utf8'), original)

  const edited = JSON.parse(JSON.stringify(imported.data))
  edited.rules[0].level = 'L0'
  edited.rules[0].categoryId = null
  edited.categories = []
  const confirmed = await request(ctx, 'POST', {
    action: 'project.import.confirm',
    files: ['nested/CLAUDE.md'],
    data: edited,
    expectedRevision: 0,
  }, url)
  assert.equal(confirmed.statusCode, 200)
  assert.equal(confirmed.json.document.revision, 1)
  assert.equal(confirmed.json.document.rules.length, 1)
  assert.equal(confirmed.json.document.rules[0].level, 'L0')
  assert.equal(confirmed.json.document.rules[0].sourceFile, 'nested/CLAUDE.md')
  assert.deepEqual(confirmed.json.document.sources, ['nested/CLAUDE.md'])
  assert.equal(await readFile(nestedFile, 'utf8'), original)

  const again = await request(ctx, 'POST', { action: 'project.import.preview', files: ['nested/CLAUDE.md'] }, url)
  assert.equal(again.statusCode, 404)
}))
