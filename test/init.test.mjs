import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../index.mjs'

const T = plugin.__testing
const LEGACY = '# 用户全局任务准则\n\n> 旧说明。\n\n## 1. 先理解\n\n- 先确认。\n\n## 2. 最小改动\n\n- 只改必要的。\n'

async function withHome(fn) {
  const previous = process.env.DSH_HOME
  const home = await mkdtemp(join(tmpdir(), 'dsh-rule-context-test-'))
  process.env.DSH_HOME = home
  try { return await fn(home) } finally {
    await T.waitForStartupSync()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

test('没有规则文件时建立空规则库并生成空底座', () => withHome(async home => {
  const doc = await plugin.readStore()
  assert.equal(doc.rules.length, 0)
  assert.equal(doc.revision, 0)
  assert.equal(doc.initialization, undefined)
  assert.match(await readFile(join(home, 'AGENTS.md'), 'utf8'), /当前没有配置 L1 任务分类/)
}))

test('旧 AGENTS.md 先备份并作为兜底 L0，提交后按块重建规则', () => withHome(async home => {
  await writeFile(join(home, 'AGENTS.md'), LEGACY, 'utf8')
  const doc = await plugin.readStore()
  assert.equal(doc.rules.length, 1)
  assert.equal(doc.rules[0].title, '原有规则（自动导入）')
  assert.equal(doc.rules[0].content, LEGACY.trim())
  assert.equal(doc.initialization.status, 'pending')

  const state = JSON.parse(await readFile(join(home, 'rules', '.initialization.json'), 'utf8'))
  assert.equal(state.blocks.length, 3)
  assert.equal(state.baseRevision, doc.revision)
  assert.equal(doc.rules[0].content, LEGACY.trim())

  assert.throws(() => T.applyInitializationSubmission(doc, state, {
    categories: [{ id: 'code-change', name: '代码改动' }],
    assignments: [{ blockId: 'block-1', level: 'L0' }],
  }), /存在未指派的规则块/)

  const next = T.applyInitializationSubmission(doc, state, {
    categories: [{ id: 'code-change', name: '代码改动', description: '改代码' }],
    assignments: [
      { blockId: 'block-1', level: 'L0' },
      { blockId: 'block-2', level: 'L0' },
      { blockId: 'block-3', level: 'L1', categoryId: 'code-change' },
    ],
  })
  assert.equal(next.initialization.status, 'done')
  assert.equal(next.rules.length, 3)
  assert.deepEqual(next.rules.map(rule => rule.level), ['L0', 'L0', 'L1'])
  assert.match(next.rules.find(rule => rule.level === 'L1').content, /只改必要的/)
  assert.doesNotMatch(plugin.compileAgents(next), /原有规则（自动导入）/)
}))

test('有旧规则时自动创建分类会话，且只允许该会话提交', () => withHome(async home => {
  await writeFile(join(home, 'AGENTS.md'), LEGACY, 'utf8')
  const calls = { create: [], rename: [], prompt: [], tools: [] }
  const ctx = {
    logger: { info() {}, warn() {} },
    effect(fn) { return fn() },
    on() { return () => {} },
    webServer: { register() { return () => {} } },
    tools: { register(tool) { calls.tools.push(tool) } },
    sessionController: {
      async create(request) { calls.create.push(request); return { sessionId: 'init-session' } },
      async rename(request) { calls.rename.push(request) },
      async prompt(request, signal) {
        assert.equal(typeof signal?.throwIfAborted, 'function')
        calls.prompt.push(request)
      },
    },
  }
  plugin.apply(ctx)
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(calls.create.length, 1)
  assert.equal(calls.prompt.length, 1)
  assert.equal(calls.prompt[0].sessionId, 'init-session')
  assert.match(calls.prompt[0].content[0].text, /rule_context_init_submit/)

  const submit = calls.tools.find(tool => tool.name === 'rule_context_init_submit')
  assert.equal(typeof submit?.execute, 'function')
  const state = JSON.parse(await readFile(join(home, 'rules', '.initialization.json'), 'utf8'))
  assert.equal(state.sessionId, 'init-session')
  await assert.rejects(() => submit.execute({ categories: [], assignments: [] }, { agent: { id: 'other' } }), /只有规则初始化分类会话/)

  const assignments = state.blocks.map((block, index) => (
    index === 1
      ? { blockId: block.id, level: 'L1', categoryId: 'code-change' }
      : { blockId: block.id, level: 'L0' }
  ))
  const result = await submit.execute({
    categories: [{ id: 'code-change', name: '代码改动' }],
    assignments,
  }, { agent: { id: 'init-session' } })
  assert.match(result, /规则初始化完成/)
  const doc = JSON.parse(await readFile(join(home, 'rules', 'rules.json'), 'utf8'))
  assert.equal(doc.initialization.status, 'done')
  assert.equal(doc.rules.length, state.blocks.length)
}))

test('Markdown 标题切块不丢正文', () => {
  const blocks = T.splitLegacyRules(LEGACY)
  assert.equal(blocks.length, 3)
  assert.equal(blocks[0].title, '用户全局任务准则')
  const whitespaceFree = text => text.replace(/^#{1,6}[ \t]+.+$/gm, '').replace(/\s/g, '')
  assert.equal(blocks.map(block => block.content.replace(/\s/g, '')).join(''), whitespaceFree(LEGACY))
})
