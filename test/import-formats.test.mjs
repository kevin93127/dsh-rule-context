import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import * as plugin from '../index.mjs'

function resolvedRule(preview, index) {
  const rule = preview.data.rules[index]
  return { rule, reason: preview.recommendations[rule.id] }
}

test('导入预览：Markdown 按标题切块并按内容给出 L0/L1 建议', () => {
  const text = '# 输出语言\n所有任务回复都使用简体中文。\n\n# 代码改动\n当需要修改代码时，请先加载代码改动分类。\n'
  const preview = plugin.parseRuleImportFile({ fileName: 'rules.md', text })
  assert.equal(preview.sourceKind, 'markdown')
  assert.equal(preview.sourceLabel, 'Markdown / 纯文本')
  assert.deepEqual(preview.data.rules.map(rule => rule.title), ['输出语言', '代码改动'])
  const first = resolvedRule(preview, 0)
  const second = resolvedRule(preview, 1)
  assert.equal(first.rule.level, 'L0')
  assert.equal(first.rule.categoryId, null)
  assert.match(first.reason.reason, /通用约束/)
  assert.equal(second.rule.level, 'L1')
  assert.equal(second.rule.categoryId, preview.defaultCategory.id)
  assert.match(second.reason.reason, /任务限定/)
  assert.deepEqual(preview.data.categories.map(category => category.name), ['导入规则'])
  assert.equal(new Set(preview.data.rules.map(rule => rule.id)).size, 2)
})

test('导入预览：Markdown 无标题时整份文本为一条，且复用已有同名导入分类', () => {
  const preview = plugin.parseRuleImportFile({
    fileName: 'CLAUDE.md',
    text: '先确认需求，再做最小改动。',
    categories: [{ id: 'my-import', name: '导入规则', description: '', examples: '' }],
  })
  assert.equal(preview.data.rules.length, 1)
  assert.equal(preview.data.rules[0].title, 'CLAUDE')
  assert.equal(preview.data.rules[0].content, '先确认需求，再做最小改动。')
  assert.equal(preview.defaultCategory.id, 'my-import')
  assert.equal(preview.data.rules[0].level, 'L0')
})

test('导入预览：.mdc 读取 frontmatter，alwaysApply 决定初始建议', () => {
  const preview = plugin.parseRuleImportFile({
    fileName: 'styles.mdc',
    text: '---\ndescription: 前端组件规范\nglobs: "src/**/*.tsx"\nalwaysApply: false\n---\n\n所有组件使用函数组件。\n',
  })
  const first = resolvedRule(preview, 0)
  assert.equal(preview.sourceKind, 'mdc')
  assert.equal(first.rule.title, '前端组件规范')
  assert.equal(first.rule.level, 'L1')
  assert.match(first.reason.reason, /alwaysApply: false/)
  assert.match(preview.notes.join('\n'), /globs：src\/\*\*\/\*\.tsx/)

  const always = plugin.parseRuleImportFile({
    fileName: 'always.mdc',
    text: '---\ndescription: 通用约定\nalwaysApply: true\n---\n# 通用约定\n所有回复使用中文。\n',
  })
  assert.equal(always.data.rules[0].level, 'L0')
  assert.match(always.recommendations[always.data.rules[0].id].reason, /alwaysApply: true/)
})

test('导入预览：其他插件的 JSON 可用通用结构识别，字段别名与源 level 均可读取', () => {
  const text = JSON.stringify({
    rules: [
      { name: '代码改动', description: '当需要修改代码时，请加载代码改动分类。' },
      { title: '输出语言', text: '所有回复使用中文。' },
      { heading: '自定义级别', content: '按源标注级别处理。', level: 'L1' },
    ],
  })
  const preview = plugin.parseRuleImportFile({ fileName: 'other.json', text })
  assert.equal(preview.sourceKind, 'json')
  assert.deepEqual(preview.data.rules.map(rule => rule.title), ['代码改动', '输出语言', '自定义级别'])
  assert.deepEqual(preview.data.rules.map(rule => rule.level), ['L1', 'L0', 'L1'])
  assert.match(preview.recommendations[preview.data.rules[2].id].reason, /原文件标注 level 为 L1/)
  assert.match(preview.notes[0], /通用 JSON 结构/)
})

test('导入预览：YAML 通用规则数组解析', () => {
  const preview = plugin.parseRuleImportFile({
    fileName: 'rules.yaml',
    text: 'rules:\n  - title: 数据修复\n    content: 当需要修复生产数据时，按数据修复流程执行。\n  - title: 输出语言\n    content: 所有回复使用中文。\n',
  })
  assert.equal(preview.sourceKind, 'yaml')
  assert.equal(preview.data.rules.length, 2)
  assert.equal(preview.data.rules[0].level, 'L1')
  assert.equal(preview.data.rules[1].level, 'L0')
})

test('导入预览：本插件导出 JSON 保留原有级别，不走推荐', () => {
  const exported = plugin.buildRuleExport({
    revision: 2,
    categories: [{ id: 'c1', name: '分类', description: '', examples: '' }],
    rules: [
      { id: 'r1', number: 1, title: '总则', content: '正文', level: 'L0', categoryId: null },
      { id: 'r2', number: 2, title: '场景', content: '正文', level: 'L1', categoryId: 'c1' },
    ],
    nextNumber: 3,
  }, 'global')
  const preview = plugin.parseRuleImportFile({ fileName: 'export.json', text: JSON.stringify(exported) })
  assert.equal(preview.sourceKind, 'plugin-export')
  assert.deepEqual(preview.data.rules.map(rule => rule.level), ['L0', 'L1'])
  assert.deepEqual(preview.recommendations, {})
  assert.equal(preview.data.exportedAt, exported.exportedAt)
})

test('导入预览：无效/不支持的输入明确报错', () => {
  assert.throws(() => plugin.parseRuleImportFile({ fileName: 'empty.md', text: ' \n' }), /导入文件内容为空/)
  assert.throws(() => plugin.parseRuleImportFile({ fileName: 'rules.exe', text: 'x' }), /不支持的文件类型/)
  assert.throws(() => plugin.parseRuleImportFile({ fileName: 'rules.json', text: '{' }), /不是有效的 JSON/)
  assert.throws(() => plugin.parseRuleImportFile({ fileName: 'rules.json', text: '{"rules":[1,2]}' }), /没有从文件内容中识别到规则/)
  assert.throws(() => plugin.parseRuleImportFile({ fileName: 'rules.yaml', text: 'rules: [' }), /YAML 解析失败/)
})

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

function makeReq(payload) {
  const req = Readable.from([Buffer.from(JSON.stringify(payload))])
  req.method = 'POST'
  req.url = '/api/rule-context'
  req.headers = { 'content-type': 'application/json' }
  return req
}

test('HTTP rule.import.preview：只返回预览不改文档，确认后可按预览级别导入', async () => {
  const previous = process.env.DSH_HOME
  const home = await mkdtemp(join(tmpdir(), 'dsh-rule-context-import-preview-'))
  process.env.DSH_HOME = home
  const ctx = { logger: { info() {}, warn() {} }, connection: { admit() { return { peer: {} } } } }
  try {
    const before = await plugin.readStore()
    const res = makeRes()
    await plugin.__testing.handleRequest(ctx, makeReq({
      action: 'rule.import.preview',
      fileName: 'rules.md',
      text: '# 输出语言\n所有回复使用中文。\n\n# 代码改动\n当需要修改代码时，请加载代码改动分类。\n',
    }), res)
    assert.equal(res.statusCode, 200)
    const payload = JSON.parse(res.body)
    assert.equal(payload.importPreview.data.rules.length, 2)
    assert.equal(payload.importPreview.data.rules[1].level, 'L1')
    assert.equal((await plugin.readStore()).revision, before.revision)

    const confirm = makeRes()
    await plugin.__testing.handleRequest(ctx, makeReq({
      action: 'rule.import',
      mode: 'replace',
      expectedRevision: before.revision,
      data: payload.importPreview.data,
    }), confirm)
    assert.equal(confirm.statusCode, 200)
    const next = await plugin.readStore()
    assert.equal(next.revision, before.revision + 1)
    assert.equal(next.rules.length, 2)
    assert.equal(next.categories[0].name, '导入规则')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
})

test('项目级候选预览：多文件合并、保留来源标题并按内容推荐 L0/L1', () => {
  const preview = plugin.buildProjectImportPreview({
    files: [
      {
        relative: 'AGENTS.md',
        content: '# 项目约定\n\n## 构建\n\n只跑单测。\n\n## 代码改动\n\n当需要修改代码时，请先加载本分类。\n',
      },
      { relative: 'nested/CLAUDE.md', content: '# 子目录约定\n\n所有任务都要先确认需求。\n' },
    ],
  })
  assert.equal(preview.sourceKind, 'project-candidate')
  assert.deepEqual(preview.data.rules.map(rule => rule.title), [
    'AGENTS.md · 构建',
    'AGENTS.md · 代码改动',
    'nested/CLAUDE.md · 子目录约定',
  ])
  assert.deepEqual(preview.data.rules.map(rule => rule.level), ['L0', 'L1', 'L0'])
  assert.deepEqual(preview.data.rules.map(rule => rule.number), [1, 2, 3])
  assert.deepEqual(preview.data.rules.map(rule => rule.sourceFile), ['AGENTS.md', 'AGENTS.md', 'nested/CLAUDE.md'])
  assert.equal(preview.data.rules[1].categoryId, preview.defaultCategory.id)
  assert.deepEqual(preview.data.categories.map(category => category.name), ['导入规则'])
  assert.match(preview.recommendations[preview.data.rules[1].id].reason, /任务限定/)
  assert.match(preview.notes[0], /2 个候选文件.*3 条规则/)
})
