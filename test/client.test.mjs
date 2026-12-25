import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

async function loadClient() {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let definition
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(value) { definition = value } } } }, { filename: 'client.js' })
  const React = { createElement() {}, useCallback: fn => fn, useEffect() {}, useRef: () => ({ current: null }), useState() {} }
  const primitives = new Proxy({}, { get: () => () => null })
  return definition.factory(name => name === 'react' ? React : name === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {})
}

test('findRuleReferences 检出规则 ID、标题与第 N 节引用', async () => {
  const { __testing } = await loadClient()
  const target = { id: 'rule-31', number: 31, title: '排查执行纪律' }
  const rules = [
    target,
    { id: 'rule-12', number: 12, title: '生产故障', content: '按 rule-31 执行' },
    { id: 'rule-26', number: 26, title: '上报', content: '按《排查执行纪律》执行' },
    { id: 'rule-41', number: 41, title: '节号引用', content: '见第 31 节' },
    { id: 'rule-32', number: 32, title: '例外', content: '本规则不含引用' },
    { id: 'rule-310', number: 42, title: '相似 ID', content: '这是 rule-310 的示例' },
  ]
  const refs = __testing.findRuleReferences(target, rules)
  assert.deepEqual(Array.from(refs, item => item.rule.id), ['rule-12', 'rule-26', 'rule-41'])
  assert.deepEqual(Array.from(refs, item => Array.from(item.reasons)), [['规则 ID'], ['标题'], ['第 31 节']])
})

test('buildRuleExportData → parseRuleExportFile 往返一致并拒绝错误格式', async () => {
  const { __testing } = await loadClient()
  const doc = {
    revision: 5,
    categories: [{ id: 'c1', name: '分类', description: '说明', examples: '示例' }],
    rules: [{ id: 'r1', number: 1, title: '规则', content: '正文', level: 'L0', categoryId: null }],
    nextNumber: 2,
  }
  const exported = __testing.buildRuleExportData(doc, 'global')
  const parsed = __testing.parseRuleExportFile(JSON.stringify(exported))
  assert.equal(parsed.format, 'dsh-rule-context-export')
  assert.equal(parsed.version, 1)
  assert.equal(parsed.scope, 'global')
  assert.equal(parsed.sourceRevision, 5)
  assert.equal(parsed.rules.length, 1)
  assert.equal(parsed.categories.length, 1)
  assert.throws(() => __testing.parseRuleExportFile('{'), /有效的 JSON/)
  assert.throws(() => __testing.parseRuleExportFile(JSON.stringify({ ...exported, format: 'other' })), /不是 dsh-rule-context/)
  assert.throws(() => __testing.parseRuleExportFile(JSON.stringify({ ...exported, version: 2 })), /不支持的导出文件版本/)
})

test('createImportCategoryDraft 创建预览新增分类并校验空名、同名与 ID 冲突', async () => {
  const { __testing } = await loadClient()
  const options = [
    { id: 'c1', name: '已有分类', description: '', examples: '' },
    { id: 'category-import-1', name: '占用的编号', description: '', examples: '' },
  ]
  const created = __testing.createImportCategoryDraft(
    { name: ' 前端页面 ', description: ' 前端任务说明 ', examples: ' 例子一\n例子二 ' },
    options,
    [],
  )
  assert.equal(created.id, 'category-import-2')
  assert.equal(created.name, '前端页面')
  assert.equal(created.description, '前端任务说明')
  assert.equal(created.examples, '例子一\n例子二')
  assert.throws(() => __testing.createImportCategoryDraft({ name: '  ' }, options, []), /请填写新分类名称/)
  assert.throws(() => __testing.createImportCategoryDraft({ name: '已有分类' }, options, []), /已有同名分类/)
})

test('一键解析结果与优化稿由独立弹窗查看，生成优化稿与一键应用按钮在弹窗中', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /展开解析结果|收起解析结果|analysisExpanded/)
  assert.match(source, /function AnalysisReportDialog/)
  const renderAnalysis = source.slice(source.indexOf("function renderAnalysis()"), source.indexOf("function renderQuickCheck()"))
  assert.match(renderAnalysis, /查看解析结果/)
  assert.match(renderAnalysis, /查看优化稿/)
  assert.doesNotMatch(renderAnalysis, /rcx-analysis-body|按解析结果生成优化稿|action: "analysis\.apply"/)
  assert.match(source, /title: "解析结果"/)
  assert.match(source, /title: "规则优化稿"/)
  assert.match(source, /"生成优化稿"/)
  assert.match(source, /busy \? "应用中…" : "一键应用"/)
  assert.match(source, /action\?\.action !== "analysis\.draft"\) setDialog\(null\)/)
  assert.match(source, /dialog\.kind === "analysis-report"/)
})

test('解析弹窗显示严重度与收敛提示，converged 报告不再提供生成优化稿按钮', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /ANALYSIS_SEVERITY_LABELS = \{ blocker: "阻断", major: "重要", minor: "轻微" \}/)
  assert.match(source, /严重度：阻断 /)
  assert.match(source, /已达收敛条件：没有 blocker\/major/)
  assert.match(source, /const converged = report\.convergence\?\.status === "converged"/)
  assert.match(source, /!stale && !converged/)
  assert.match(source, /ANALYSIS_SEVERITY_LABELS\[finding\.severity\] \|\| "未分级"/)
})

test('规则编辑器支持高级工具门禁 obligations 并保留 confirmBefore', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /高级工具门禁（JSON 数组，可选）/)
  assert.match(source, /const \[obligationsText, setObligationsText\] = useState/)
  assert.match(source, /高级工具门禁必须是 JSON 数组/)
  assert.match(source, /\.\.\.\(obligations\.length > 0 \? \{ obligations \} : \{\}\)/)
  assert.match(source, /工具义务门禁 " \+ change\.guard\.obligations\.length/)
  assert.match(source, /rule\.guard\?\.obligations\?\.length/)
})

test('规则管理页提供工具义务一键配置入口、进度卡片与预览应用弹窗', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /一键配置工具义务/)
  assert.match(source, /配置分析中…/)
  assert.match(source, /action: "guardConfig\.start"/)
  assert.match(source, /action: "guardConfig\.apply"/)
  assert.match(source, /function GuardConfigDialog/)
  assert.match(source, /一键应用 " \+ suggestions\.length \+ " 条建议/)
  assert.match(source, /已有 confirmBefore 保留，已有 obligations 的规则不会被覆盖/)
  assert.match(source, /function renderGuardConfig/)
  assert.match(source, /guardPreviewAutoRef/)
  assert.match(source, /setGuardConfig\(payload\.guardConfig \?\? null\)/)
})
