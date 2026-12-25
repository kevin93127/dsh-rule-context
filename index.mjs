/**
 * rule-context: L0 规则底座（$DSH_HOME/AGENTS.md 的自动生成器）+ L1 按需规则加载工具 + 规则管理 API。
 *
 * 单一数据源是 $DSH_HOME/rules/rules.json。本插件只负责维护该文件、生成 L0 底座与响应设置页请求。
 */
import { createHash, randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { parse as parseYaml } from 'yaml'

export const name = 'rule-context'
export const inject = ['tools', 'webServer', 'sessionController', 'connection', 'connection.authentication']

const API_PATH = '/api/rule-context'
const MAX_BODY = 4 * 1024 * 1024
const HISTORY_LIMIT = 30
const INIT_TIMEOUT_MS = 10 * 60 * 1000
const ANALYSIS_TIMEOUT_MS = 15 * 60 * 1000
const GUARD_CONFIG_TIMEOUT_MS = 15 * 60 * 1000
const L0_BUDGET = 12000
const ANALYSIS_KINDS = new Set(['duplicate', 'conflict', 'redundant', 'routing', 'robustness', 'generalization', 'other'])
const ANALYSIS_SEVERITIES = new Set(['blocker', 'major', 'minor'])
const OBLIGATION_CHECKPOINTS = new Set(['before-tool', 'turn-end'])
const OBLIGATION_TOOL_REQUIREMENTS = new Set(['tool-called', 'args-valid', 'output-matches'])
const OBLIGATION_OUTPUT_DETECTORS = new Set(['multiDecisionQuestion'])
const OBLIGATION_VALIDATORS = new Set(['askUserQuestionOptions'])
const OBLIGATION_ACTIONS_BY_CHECKPOINT = {
  'before-tool': new Set(['block', 'warn']),
  'turn-end': new Set(['steer', 'warn']),
}
const internalRuleContextSessions = new Set()
const GENERATED_NOTICE = '<!-- 本文件由 DSH 规则管理插件（rule-context）依据 rules/rules.json 自动生成；请勿手工编辑，改动会被下次保存覆盖。 -->'
const LEGACY_RULE_TITLE = '原有规则（自动导入）'
let hostContext = null
let initializing = null
const loadedBySession = new Map()
const projectInjected = new WeakMap()
const draftRequestsInFlight = new Set()
let loadLogWrite = Promise.resolve()
const routeGuards = new Map()
let guardLogWrite = Promise.resolve()
let startupSync = Promise.resolve()
const scopeStorage = new AsyncLocalStorage()
const GLOBAL_SCOPE = Object.freeze({ kind: 'global' })
const INSTRUCTION_FILES = new Set(['AGENTS.md', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md'])
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules', '.venv', 'venv', 'dist', 'build', '.next', 'out', 'coverage', 'target', 'obj', 'bin'])
const RULE_GUARD_ACTIONS = new Set(['edit', 'build'])
const RULE_GUARD_EDIT_TOOLS = new Set(['edit', 'apply_patch', 'write', 'rule_context_edit'])
const ROUTE_REFRESH_TOOL_CALLS = 20
const BUILTIN_SCOPE_ROUTING_TITLE = '插件内置规则：执行范围变化时重新路由（强制）'
const BUILTIN_SCOPE_ROUTING_RULE = [
  '- 任务执行中出现新的业务领域、模块、文件类型、数据源或操作类型，或用户目标、范围扩大或改变时，在继续写入、修改数据或构建验证前，必须重新对照当前「任务分类路由」，按新增范围判断分类并调用 `rule_context_load` 补载命中的 L1；没有适用 L1 时调用 `rule_context_load({ "categories": [] })` 并说明。',
  '- 不得以开工时已加载过某个分类为由，直接沿用旧判断处理新增范围；重新判断时同时逐项核对当前可见的 skill 目录。',
  '- 插件在成功加载新 skill、或距上次路由达到复核阈值后，会把旧路由视为过期；写入/构建前按提示重新调用 `rule_context_load`。',
].join('\n')
const BUILD_OR_TEST_COMMAND = /(?:^|[\n;&|])\s*\(?\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*(?:dotnet\s+(?:build|test|publish)|msbuild\b|npm\s+(?:run\s+)?(?:build|test)|pnpm\s+(?:run\s+)?(?:build|test)|yarn\s+(?:run\s+)?(?:build|test)|bun\s+(?:run\s+)?(?:build|test)|npx\s+(?:tsc|vue-tsc|vite\s+build|jest|vitest)|tsc\b|vue-tsc\b|vite\s+build|jest\b|vitest\b|pytest\b|go\s+(?:build|test)|cargo\s+(?:build|test)|mvn\s+(?:test|package|verify)|gradlew?\s+(?:build|test)|make(?:\s|$))/i

function isActionableFinding(finding) {
  return finding?.severity !== 'minor'
}

function l0CharCount(doc) {
  return (Array.isArray(doc?.rules) ? doc.rules : [])
    .filter(rule => rule?.level === 'L0')
    .reduce((sum, rule) => sum + String(rule.title ?? '').length + String(rule.content ?? '').length, 0)
}

function dshHome() {
  return process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
}

function normalizeWorkspacePath(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/\/+$/, '')
}

function workspaceKey(value) {
  return createHash('sha1').update(normalizeWorkspacePath(value).toLowerCase()).digest('hex').slice(0, 12)
}

function currentScope() {
  const scope = scopeStorage.getStore()
  return scope?.kind === 'project' ? scope : GLOBAL_SCOPE
}

function projectPaths(workspacePath) {
  const directory = join(dshHome(), 'rules', 'projects')
  const key = workspaceKey(workspacePath)
  return {
    data: join(directory, `${key}.json`),
    agents: join(directory, `${key}.md`),
    initState: join(directory, `${key}.initialization.json`),
    history: join(directory, `${key}.history.json`),
    analysis: join(directory, `${key}.analysis.json`),
    guardConfig: join(directory, `${key}.guard-config.json`),
    loadLog: join(dshHome(), 'rules', 'load-log.jsonl'),
    guardLog: join(dshHome(), 'rules', 'guard-log.jsonl'),
    key,
  }
}

function rulePaths() {
  if (currentScope().kind === 'project') return projectPaths(currentScope().workspacePath)
  const home = dshHome()
  return {
    data: join(home, 'rules', 'rules.json'),
    agents: join(home, 'AGENTS.md'),
    initState: join(home, 'rules', '.initialization.json'),
    history: join(home, 'rules', 'history.json'),
    analysis: join(home, 'rules', 'analysis.json'),
    guardConfig: join(home, 'rules', 'guard-config.json'),
    loadLog: join(home, 'rules', 'load-log.jsonl'),
    guardLog: join(home, 'rules', 'guard-log.jsonl'),
  }
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function categoryExamples(value) {
  return String(value ?? '').split(/\r?\n/).map(line => line.trim().replace(/^[-*]\s+/, '')).filter(Boolean)
}

function ruleSort(a, b) {
  return (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER)
    || String(a.title).localeCompare(String(b.title), 'zh-Hans-CN')
}

/** 把规则数据编译为每次会话自动加载的 L0 底座文件。导出供测试与自检使用。 */
export function compileAgents(doc) {
  const project = currentScope().kind === 'project'
  const rules = Array.isArray(doc.rules) ? doc.rules : []
  const cats = Array.isArray(doc.categories) ? doc.categories : []
  const l0 = rules.filter(rule => rule.level === 'L0').slice().sort(ruleSort)
  const heading = project
    ? ['# 项目级规则 · L0 规则底座', doc.workspaceTitle].filter(Boolean).join(' · ')
    : '# 用户全局任务准则 · L0 规则底座'
  const lines = [
    project
      ? '<!-- 本文件由 DSH 规则管理插件（rule-context）依据项目级规则数据自动生成；请勿手工编辑，改动会被下次保存覆盖。 -->'
      : GENERATED_NOTICE,
    '',
    heading,
    '',
    '本文件在每次会话自动加载。L1 任务分类规则不在本文件中：完成初步任务判断后，从下方「任务分类路由」选择命中的分类，并调用 `rule_context_load` 工具加载对应规则；可同时加载多个分类。',
    '',
    '未命中任何分类时，仅遵守本底座；不要一次加载全部 L1。',
  ]
  if (!project) lines.push('', `## ${BUILTIN_SCOPE_ROUTING_TITLE}`, '', BUILTIN_SCOPE_ROUTING_RULE)
  for (const rule of l0) {
    lines.push('', `## ${rule.number}. ${rule.title}`, '', String(rule.content ?? '').trim())
  }
  lines.push('', '## 任务分类路由（L1 · 按需加载）', '')
  if (cats.length === 0) {
    lines.push('当前没有配置 L1 任务分类；只按 L0 底座执行。')
  } else {
    lines.push(`先判断本次任务类型。命中分类后，调用 \`rule_context_load\` 工具并传入对应的分类 id${project ? '，并传入 scope: "project"' : ''}。`)
    lines.push('')
    for (const cat of cats) {
      lines.push(`- \`${cat.id}\` **${cat.name}**：${oneLine(cat.description)}`)
      const examples = categoryExamples(cat.examples)
      if (examples.length > 0) lines.push(`  - 适用示例：${examples.join('；')}`)
    }
    lines.push('')
    lines.push('可以多选并多次调用，例如改前端页面时加载 `code-change` 与 `frontend`，SQL 慢查询排查时加载 `troubleshooting` 与 `sql-optimization`。只加载与本次任务相关的分类；任务范围变化时再补载。')
    const first = cats.find(cat => rules.some(rule => rule.level === 'L1' && rule.categoryId === cat.id)) || cats[0]
    lines.push('', `调用示例：\`rule_context_load({ "categories": ["${first.id}"]${project ? ', "scope": "project"' : ''} })\``)
  }
  return lines.join('\n').trimEnd() + '\n'
}

/** 把选中的 L1 分类规则渲染成返回文本。 */
export function loadRulesText(doc, categoryIds) {
  const project = currentScope().kind === 'project'
  const ids = Array.isArray(categoryIds) ? categoryIds.filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim()) : []
  const wanted = [...new Set(ids)]
  const cats = Array.isArray(doc.categories) ? doc.categories : []
  const rules = Array.isArray(doc.rules) ? doc.rules : []
  const byId = new Map(cats.map(cat => [cat.id, cat]))
  const missing = wanted.filter(id => !byId.has(id))
  const selected = wanted.filter(id => byId.has(id)).map(id => byId.get(id))
  if (selected.length === 0) {
    const available = cats.map(cat => `${cat.id}（${cat.name}）`).join('、') || '当前没有配置 L1 分类'
    const prefix = missing.length > 0 ? `没有找到任务分类：${missing.join('、')}。` : ''
    return `${prefix}可加载的分类：${available}。未加载任何 L1 规则，仅遵守 L0 底座。`
  }
  const lines = [
    project ? '# 项目级 L1 任务分类规则（按需加载）' : '# L1 任务分类规则（按需加载）',
    '',
    '以下为本次按需加载的 L1 规则。L0 规则底座仍然生效；未加载的分类规则不适用。',
    '',
    `规则库版本：revision ${Number.isFinite(doc.revision) ? doc.revision : 0}${doc.updatedAt ? ` · ${doc.updatedAt}` : ''}`,
  ]
  if (missing.length > 0) lines.push('', `注意：没有找到这些分类：${missing.join('、')}（已忽略）。`)
  let count = 0
  for (const cat of selected) {
    const own = rules.filter(rule => rule.level === 'L1' && rule.categoryId === cat.id).slice().sort(ruleSort)
    lines.push('', `## 任务分类：${cat.name}（${cat.id}）`)
    if (oneLine(cat.description)) lines.push('', `分类说明：${oneLine(cat.description)}`)
    const examples = categoryExamples(cat.examples)
    if (examples.length > 0) lines.push('', `适用示例：${examples.join('；')}`)
    for (const rule of own) {
      lines.push('', `### ${rule.number}. ${rule.title}`, '', String(rule.content ?? '').trim())
      count += 1
    }
    if (own.length === 0) lines.push('', '（该分类当前没有规则）')
  }
  lines.push('', `—— 已加载 ${selected.length} 个分类，共 ${count} 条 L1 规则 ——`)
  return lines.join('\n')
}

function routeAgentKey(agent) {
  return agent?.id ?? agent?.session?.id ?? null
}

function routeStateFor(agent) {
  const key = routeAgentKey(agent)
  if (key === null) return null
  let state = routeGuards.get(key)
  if (!state) {
    state = {
      turn: null, routed: false, confirmed: false, needsEdit: false, needsBuild: false,
      availableSkills: [], skillReviewed: false, skillSelection: [], loadedSkills: new Set(),
      toolCallsSinceRoute: 0, routeStaleReason: null, routeStaleNotified: false,
      obligations: [], obligationSteeredByTurn: new Map(), loadedCategoriesByScope: new Map(),
    }
    routeGuards.set(key, state)
  }
  return state
}

function userMessageTextFromBatch(messages) {
  if (!Array.isArray(messages)) return ''
  return messages
    .filter(message => message?.role === 'user' && (message.source === undefined || message.source?.kind === 'user'))
    .map(message => {
      if (typeof message.content === 'string') return message.content
      if (!Array.isArray(message.content)) return typeof message.text === 'string' ? message.text : ''
      return message.content.map(block => block?.type === 'text' ? String(block.text ?? '') : '').join('\n')
    })
    .filter(Boolean)
    .join('\n')
}

export function isContinuationMessage(text) {
  let normalized = String(text ?? '').trim().toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[\p{P}\p{S}]+/gu, '')
    .replace(/(?:谢谢你|谢谢|谢了|辛苦了|麻烦了)$/u, '')
  if (normalized === '') return false
  if (/^(?:好的?|嗯+|可以|行|ok|okay|是|对的|明白了|收到|知道|继续|继续吧|请继续|请继续吧|请接着|接着做|继续做|继续执行|继续完成|继续处理|继续改|继续修改|goon|continue|proceed|resume|keepgoing)$/.test(normalized)) return true
  return /^(?:好的?|嗯+|可以|行|ok|okay)(?:请)?(?:继续|继续吧|继续做|继续执行|接着做|goon|continue|proceed|resume)$/.test(normalized)
}

function isContinuationOnlyMessageBatch(messages) {
  const texts = []
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'user' || (message.source !== undefined && message.source?.kind !== 'user')) continue
    if (typeof message.content === 'string') { texts.push(message.content); continue }
    if (!Array.isArray(message.content)) return false
    for (const block of message.content) {
      if (block?.type !== 'text') return false
      texts.push(String(block.text ?? ''))
    }
  }
  return texts.length > 0 && isContinuationMessage(texts.join('\n'))
}

function mergePreStepMessages(messages, decisionMessages) {
  const merged = []
  const seen = new Set()
  for (const message of [
    ...(Array.isArray(messages) ? messages : []),
    ...(Array.isArray(decisionMessages) ? decisionMessages : []),
  ]) {
    const key = message?.id ?? message
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(message)
  }
  return merged
}

function skillCatalogNamesFromMessages(messages) {
  let names = null
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.source?.kind !== 'skill-catalog') continue
    const entries = Array.isArray(message.source.entries) ? message.source.entries : []
    names = [...new Set(entries.map(item => typeof item === 'string' ? item : item?.name).filter(name => typeof name === 'string' && name.trim() !== ''))]
  }
  return names
}

function routeReminderText(availableSkills = []) {
  const lines = [
    '<system-reminder>',
    'rule-context 路由检查：收到新的用户消息。请重新对照当前 L0 底座里的任务分类路由，判断本轮适用分类。',
    '在任何写入类工具调用前，必须先调用 rule_context_load 加载命中分类；如果确实没有适用 L1，请调用 rule_context_load({ "categories": [] }) 明确记录空路由。',
    '不要只沿用上一轮已加载的分类；上下文被压缩时需要重新检查。',
  ]
  if (availableSkills.length > 0) {
    lines.push(
      `同时请逐项核对当前会话可见的 ${availableSkills.length} 个 skill：命中项先调用 skill 工具加载，再用 rule_context_skill_review 报备 reviewed（必须覆盖全部可见 skill 名称）与 selected（已加载的命中项，可为空数组）。`,
      '写入类工具在 skill 核验完成前同样会被拦截；任务范围发生变化时重新核对并再次调用 rule_context_skill_review。',
    )
  }
  lines.push('</system-reminder>')
  return lines.join('\n')
}

function routeReminderMessage(availableSkills = []) {
  const text = routeReminderText(availableSkills)
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'rule-context', form: 'snapshot', sections: [{ name: 'rule-context 路由检查', text }] },
  }
}

function routeRefreshReminderText(reason, availableSkills = []) {
  const why = reason === 'skill-loaded'
    ? '刚刚成功加载了新的 skill，任务范围可能已扩展'
    : `距上次路由后已连续执行 ${ROUTE_REFRESH_TOOL_CALLS} 次工具调用，任务范围可能已扩展`
  const lines = [
    '<system-reminder>',
    `rule-context 路由复核：${why}。请重新对照当前 L0 任务分类路由判断新增范围，并在写入类工具调用前调用 rule_context_load；已加载过的分类要传 force: true 才会重新返回规则正文。没有适用 L1 时用 categories: [] 记录空路由，不要沿用旧分类判断。`,
  ]
  if (availableSkills.length > 0) {
    lines.push(`同时重新逐项核对此刻可见的 ${availableSkills.length} 个 skill，命中项先调用 skill，再用 rule_context_skill_review 提交 reviewed 与 selected。`)
  }
  lines.push('</system-reminder>')
  return lines.join('\n')
}

function routeRefreshReminderMessage(reason, availableSkills = []) {
  const text = routeRefreshReminderText(reason, availableSkills)
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'rule-context', form: 'snapshot', sections: [{ name: 'rule-context 路由复核', text }] },
  }
}

/** 只依赖工具名与命令文本的门禁分类，不依赖任何分类 id 或业务关键词。 */
export function isBuildOrTestCommand(command) {
  return BUILD_OR_TEST_COMMAND.test(String(command ?? ''))
}

function guardedToolAction(exec) {
  if (!exec || exec.agent === undefined) return null
  if (RULE_GUARD_EDIT_TOOLS.has(exec.name)) return 'edit'
  if (exec.name === 'bash' && isBuildOrTestCommand(exec.arguments?.command)) return 'build'
  return null
}

function applyLoadedGuardRequirements(agent, doc, loadedCategoryIds) {
  const state = routeStateFor(agent)
  if (!state || !Array.isArray(doc?.rules)) return
  const scopeKey = typeof doc.workspacePath === 'string' && doc.workspacePath !== '' ? `project:${doc.workspacePath}` : 'global'
  let selected = state.loadedCategoriesByScope.get(scopeKey)
  if (!selected) {
    selected = new Set()
    state.loadedCategoriesByScope.set(scopeKey, selected)
  }
  for (const id of loadedCategoryIds) if (typeof id === 'string') selected.add(id)
  let acquired = false
  const nextObligations = state.obligations.filter(obligation => obligation.scopeKey !== scopeKey)
  for (const rule of doc.rules) {
    const applicable = rule?.level === 'L0' || (rule?.level === 'L1' && selected.has(rule.categoryId))
    if (!applicable) continue
    if (Array.isArray(rule?.guard?.confirmBefore)) {
      for (const action of rule.guard.confirmBefore) {
        if (action === 'edit' && !state.needsEdit) { state.needsEdit = true; acquired = true }
        if (action === 'build' && !state.needsBuild) { state.needsBuild = true; acquired = true }
      }
    }
    if (Array.isArray(rule?.guard?.obligations)) {
      for (const obligation of rule.guard.obligations) {
        nextObligations.push({
          ...structuredClone(obligation),
          ruleId: rule.id,
          ruleNumber: rule.number,
          ruleTitle: rule.title,
          ruleLevel: rule.level,
          scopeKey,
        })
      }
    }
  }
  state.obligations = nextObligations
  if (acquired) state.confirmed = false
}

function markRouteUsed(agent, doc, loadedCategoryIds) {
  const state = routeStateFor(agent)
  if (!state) return
  state.routed = true
  state.toolCallsSinceRoute = 0
  state.routeStaleReason = null
  state.routeStaleNotified = false
  applyLoadedGuardRequirements(agent, doc, loadedCategoryIds)
}

async function recordGuardEvent(agent, event, detail = {}) {
  const state = routeAgentKey(agent) === null ? null : routeGuards.get(routeAgentKey(agent))
  const entry = {
    at: new Date().toISOString(),
    agentId: routeAgentKey(agent),
    event,
    turn: state?.turn ?? null,
    ...detail,
  }
  const logPath = rulePaths().guardLog
  guardLogWrite = guardLogWrite
    .then(async () => {
      await mkdir(dirname(logPath), { recursive: true })
      await appendFile(logPath, JSON.stringify(entry) + '\n', 'utf8')
    })
    .catch(error => hostContext?.logger?.warn?.(`rule-context: 写门禁日志失败：${error?.message ?? error}`))
  await guardLogWrite
}

function fail(message, status = 400, code = null) {
  const error = new Error(message)
  error.status = status
  if (code) error.code = code
  throw error
}

function cleanRequired(value, label) {
  if (typeof value !== 'string') fail(`${label}必须是文本`)
  const text = value.replaceAll('\r\n', '\n').trim()
  if (text === '') fail(`${label}不能为空`)
  return text
}

function cleanOptional(value, label) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') fail(`${label}必须是文本`)
  return value.replaceAll('\r\n', '\n').trim()
}

function normalizeObligationNames(value, label) {
  const raw = Array.isArray(value) ? value : [value]
  if (raw.length === 0) fail(`${label} 不能为空`)
  const names = []
  for (const item of raw) {
    if (typeof item !== 'string' || item.trim() === '') fail(`${label} 必须是非空字符串或字符串数组`)
    if (!names.includes(item.trim())) names.push(item.trim())
  }
  return names
}

function normalizeObligationArgsMatch(value, label) {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) fail(`${label} 必须是对象`)
  const out = {}
  for (const [key, pattern] of Object.entries(value)) {
    if (key.trim() === '') fail(`${label} 的字段名不能为空`)
    if (typeof pattern !== 'string' || pattern === '') fail(`${label}.${key} 必须是非空正则字符串`)
    if (pattern.length > 500) fail(`${label}.${key} 正则过长（最多 500 字符）`)
    try { new RegExp(pattern, 'i') } catch { fail(`${label}.${key} 不是有效正则表达式`) }
    out[key] = pattern
  }
  if (Object.keys(out).length === 0) return undefined
  return out
}

function normalizeObligationRegex(pattern, flags, label) {
  if (typeof pattern !== 'string' || pattern === '') fail(`${label}.pattern 必须是非空正则字符串`)
  if (pattern.length > 500) fail(`${label}.pattern 过长（最多 500 字符）`)
  const rawFlags = flags === undefined || flags === null ? '' : String(flags)
  if (!/^[imsu ]*$/.test(rawFlags)) fail(`${label}.flags 只支持 i、m、s、u`)
  const normalizedFlags = [...new Set(rawFlags.replaceAll(' ', '').split(''))].join('')
  try { new RegExp(pattern, normalizedFlags) } catch { fail(`${label}.pattern / flags 不是有效正则表达式`) }
  return { pattern, flags: normalizedFlags }
}

function normalizeGuardTrigger(value, checkpoint, label) {
  if (!isRecord(value)) fail(`${label} 必须是对象`)
  if (checkpoint === 'before-tool') {
    const allowed = new Set(['tool', 'argsMatch'])
    for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`${label}.${key} 不适用于 before-tool`)
    if (value.tool === undefined) fail(`${label}.tool 是必填项`)
    const tools = normalizeObligationNames(value.tool, `${label}.tool`)
    const argsMatch = normalizeObligationArgsMatch(value.argsMatch, `${label}.argsMatch`)
    return { tool: tools.length === 1 ? tools[0] : tools, ...(argsMatch ? { argsMatch } : {}) }
  }
  const allowed = new Set(['output', 'always'])
  for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`${label}.${key} 不适用于 turn-end`)
  if (value.always === true) {
    if (value.output !== undefined) fail(`${label} 不能同时设置 always 与 output`)
    return { always: true }
  }
  if (typeof value.output !== 'string' || !OBLIGATION_OUTPUT_DETECTORS.has(value.output)) {
    fail(`${label}.output 必须是已注册的 detector：${[...OBLIGATION_OUTPUT_DETECTORS].join('、')}`)
  }
  return { output: value.output }
}

function normalizeGuardRequirement(value, checkpoint, label) {
  if (!isRecord(value)) fail(`${label} 必须是对象`)
  const kind = String(value.kind ?? '')
  if (!OBLIGATION_TOOL_REQUIREMENTS.has(kind)) fail(`${label}.kind 只支持 ${[...OBLIGATION_TOOL_REQUIREMENTS].join('、')}`)
  if (kind === 'tool-called') {
    const allowed = new Set(['kind', 'tool', 'argsMatch', 'minCalls', 'within'])
    for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`${label}.${key} 不适用于 tool-called`)
    if (value.tool === undefined) fail(`${label}.tool 是必填项`)
    const tools = normalizeObligationNames(value.tool, `${label}.tool`)
    const argsMatch = normalizeObligationArgsMatch(value.argsMatch, `${label}.argsMatch`)
    const minCalls = value.minCalls === undefined ? 1 : value.minCalls
    if (!Number.isInteger(minCalls) || minCalls < 1 || minCalls > 100) fail(`${label}.minCalls 必须是 1–100 的整数`)
    const within = value.within ?? (checkpoint === 'before-tool' ? 'before-this-call' : 'turn')
    if (within !== 'turn' && within !== 'before-this-call') fail(`${label}.within 只支持 turn、before-this-call`)
    if (checkpoint === 'turn-end' && within !== 'turn') fail(`${label}.within 在 turn-end 只能是 turn`)
    return { kind, tool: tools.length === 1 ? tools[0] : tools, ...(argsMatch ? { argsMatch } : {}), minCalls, within }
  }
  if (kind === 'args-valid') {
    if (checkpoint !== 'before-tool') fail(`${label}.kind 为 args-valid 时 checkpoint 必须是 before-tool`)
    const allowed = new Set(['kind', 'validator'])
    for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`${label}.${key} 不适用于 args-valid`)
    if (!OBLIGATION_VALIDATORS.has(value.validator)) fail(`${label}.validator 只支持 ${[...OBLIGATION_VALIDATORS].join('、')}`)
    return { kind, validator: value.validator }
  }
  const allowed = new Set(['kind', 'pattern', 'flags'])
  for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`${label}.${key} 不适用于 output-matches`)
  if (checkpoint !== 'turn-end') fail(`${label}.kind 为 output-matches 时 checkpoint 必须是 turn-end`)
  return { kind, ...normalizeObligationRegex(value.pattern, value.flags, label) }
}

function normalizeGuardObligations(value, label = 'guard.obligations') {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) fail(`${label} 必须是数组`)
  if (value.length > 50) fail(`${label} 最多 50 项`)
  const ids = new Set()
  const obligations = []
  for (const [index, item] of value.entries()) {
    const path = `${label}[${index}]`
    if (!isRecord(item)) fail(`${path} 必须是对象`)
    const allowed = new Set(['id', 'description', 'checkpoint', 'trigger', 'require', 'onViolation', 'message', 'enabled'])
    for (const key of Object.keys(item)) if (!allowed.has(key)) fail(`${path}.${key} 不是支持的字段`)
    const checkpoint = String(item.checkpoint ?? '')
    if (!OBLIGATION_CHECKPOINTS.has(checkpoint)) fail(`${path}.checkpoint 只支持 before-tool、turn-end`)
    const onViolation = String(item.onViolation ?? '')
    if (!OBLIGATION_ACTIONS_BY_CHECKPOINT[checkpoint].has(onViolation)) {
      fail(`${path}.onViolation 在 ${checkpoint} 只支持 ${[...OBLIGATION_ACTIONS_BY_CHECKPOINT[checkpoint]].join('、')}`)
    }
    let id = item.id === undefined || item.id === null ? `obligation-${index + 1}` : String(item.id).trim()
    if (id === '') fail(`${path}.id 不能为空`)
    if (ids.has(id)) fail(`${label} 中 obligation id 不能重复：${id}`)
    ids.add(id)
    if (!Array.isArray(item.require) || item.require.length === 0) fail(`${path}.require 必须是非空数组`)
    const requirements = item.require.map((entry, reqIndex) => normalizeGuardRequirement(entry, checkpoint, `${path}.require[${reqIndex}]`))
    if (item.enabled !== undefined && typeof item.enabled !== 'boolean') fail(`${path}.enabled 必须是布尔值`)
    const description = cleanOptional(item.description, `${path}.description`)
    const message = cleanOptional(item.message, `${path}.message`)
    if (message.length > 1000) fail(`${path}.message 过长（最多 1000 字）`)
    obligations.push({
      id,
      checkpoint,
      trigger: normalizeGuardTrigger(item.trigger, checkpoint, `${path}.trigger`),
      require: requirements,
      onViolation,
      ...(description ? { description } : {}),
      ...(message ? { message } : {}),
      enabled: item.enabled !== false,
    })
  }
  return obligations
}

function normalizeRuleGuard(value, label = 'guard') {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) fail(`${label} 必须是对象`)
  const allowed = new Set(['confirmBefore', 'obligations'])
  for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`${label}.${key} 不是支持的字段`)
  const confirmBefore = []
  if (value.confirmBefore !== undefined && value.confirmBefore !== null) {
    if (!Array.isArray(value.confirmBefore)) fail(`${label}.confirmBefore 必须是字符串数组`)
    for (const item of value.confirmBefore) {
      if (!RULE_GUARD_ACTIONS.has(item)) fail(`${label}.confirmBefore 只支持 edit、build`)
      if (!confirmBefore.includes(item)) confirmBefore.push(item)
    }
  }
  const obligations = normalizeGuardObligations(value.obligations, `${label}.obligations`)
  if (confirmBefore.length === 0 && obligations.length === 0) return null
  return {
    ...(confirmBefore.length > 0 ? { confirmBefore } : {}),
    ...(obligations.length > 0 ? { obligations } : {}),
  }
}

function obligationToolNames(value) {
  return Array.isArray(value) ? value : [value]
}

function obligationArgsMatch(args, patterns) {
  if (!patterns) return true
  if (!isRecord(args)) return false
  return Object.entries(patterns).every(([key, pattern]) => {
    const value = args[key]
    if (typeof value !== 'string') return false
    try { return new RegExp(pattern, 'i').test(value) } catch { return false }
  })
}

function assistantVisibleText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

/** 文本启发式：识别最终答复中的多待拍板问题，宁可漏报，不把普通事实询问算进来。 */
function detectMultiDecisionQuestion(value) {
  const cleaned = String(value ?? '')
    .replaceAll('\r\n', '\n')
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/~~~[\s\S]*?~~~/g, '\n')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/^\s{0,3}>.*$/gm, '\n')
  if (cleaned.trim() === '') return false
  const decisionCue = /是否|还是|要不要|选哪|选哪种|选哪个|选择|哪一种|哪一个|哪个|哪一端|哪端|二选一|三选一|方案|口径|改动端|发送范围|去重/
  const questionSentences = cleaned.match(/[^。！？!?\n]+[？?]/g) || []
  const choiceQuestions = questionSentences.filter(sentence => decisionCue.test(sentence))
  const confirmHeadingCue = /^(?:#{1,6}\s*)?(?:[-*+]\s*|\d+[.、)）]\s*)?(?:待确认|请确认|需(?:要)?(?:你|您).{0,4}(?:拍板|确认|决定)|请选择|待拍板|开工前确认)/
  const hasConfirmCue = cleaned.split('\n').some(line => {
    const trimmed = line.trim()
    return trimmed.length > 0 && trimmed.length <= 80 && confirmHeadingCue.test(trimmed)
  })
  const listItems = cleaned.split('\n')
    .map(line => line.match(/^\s*(?:\d+[.、)）]|[-*+])\s+(.+)$/)?.[1]?.trim() ?? '')
    .filter(Boolean)
  const decisionItems = listItems.filter(item => decisionCue.test(item) || /[？?]\s*$/.test(item))
  return choiceQuestions.length >= 2
    || (hasConfirmCue && decisionItems.length >= 2)
    || (hasConfirmCue && questionSentences.length >= 2)
}

function parseObligationToolArgs(raw) {
  if (typeof raw !== 'string') return raw && typeof raw === 'object' ? raw : {}
  try {
    const parsed = JSON.parse(raw)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** 从会话事件重建当前 turn 的可见文本与已完成工具调用（只计成功调用）。 */
function buildTurnTrace(events, turn) {
  const calls = new Map()
  let text = ''
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.data?.turn !== turn) continue
    if (event.type === 'tool/call') {
      const callId = event.data.callId
      if (typeof callId !== 'string' || callId === '') continue
      calls.set(callId, {
        name: String(event.data.name ?? ''),
        arguments: parseObligationToolArgs(event.data.arguments),
        completed: false,
        isError: false,
      })
    } else if (event.type === 'tool/result') {
      const message = event.data?.message
      const callId = typeof message?.toolCallId === 'string'
        ? message.toolCallId
        : (typeof message?.source?.callId === 'string' ? message.source.callId : '')
      const call = calls.get(callId)
      if (call) {
        call.completed = true
        call.isError = message?.isError === true || event.data.error !== undefined
      }
    } else if (event.type === 'assistant/message') {
      text = assistantVisibleText(event.data?.message)
    }
  }
  return { text, toolCalls: [...calls.values()] }
}

/** 约定：每题除兜底项外有 2–4 个选项，首项标推荐，兜底「我再想想 / 其它」，每项有说明。 */
function validateAskUserQuestionOptions(args) {
  const issues = []
  if (!isRecord(args) || !Array.isArray(args.questions) || args.questions.length === 0) {
    return ['questions 必须是非空数组']
  }
  args.questions.forEach((question, index) => {
    const prefix = `第${index + 1}题`
    if (!isRecord(question)) {
      issues.push(`${prefix}必须是对象`)
      return
    }
    if (typeof question.question !== 'string' || question.question.trim() === '') issues.push(`${prefix}缺少题干 question`)
    const options = Array.isArray(question.options) ? question.options : []
    if (options.length === 0) {
      issues.push(`${prefix}缺少 options`)
      return
    }
    const fallbackIndex = options.findIndex(option => typeof option?.label === 'string' && /我再想想|其它|其他/.test(option.label))
    if (fallbackIndex < 0) issues.push(`${prefix}缺少「我再想想 / 其它」兜底项`)
    const regularCount = options.length - (fallbackIndex >= 0 ? 1 : 0)
    if (regularCount < 2 || regularCount > 4) issues.push(`${prefix}除兜底项外必须有 2–4 个选项，当前 ${regularCount} 个`)
    const firstLabel = typeof options[0]?.label === 'string' ? options[0].label : ''
    if (!/（推荐）|\(推荐\)/.test(firstLabel)) issues.push(`${prefix}第一个选项标签必须标注「（推荐）」`)
    options.forEach((option, optionIndex) => {
      if (!isRecord(option) || typeof option.label !== 'string' || option.label.trim() === '') {
        issues.push(`${prefix}第${optionIndex + 1}个选项缺少 label`)
      }
      if (!isRecord(option) || typeof option.description !== 'string' || option.description.trim() === '') {
        issues.push(`${prefix}第${optionIndex + 1}个选项缺少 description`)
      }
    })
  })
  return issues
}

function obligationRequirementFailure(requirement, trace, currentArgs) {
  if (requirement.kind === 'tool-called') {
    const wanted = new Set(obligationToolNames(requirement.tool))
    const matched = trace.toolCalls.filter(call => call.completed && !call.isError
      && wanted.has(call.name)
      && obligationArgsMatch(call.arguments, requirement.argsMatch))
    if (matched.length >= requirement.minCalls) return null
    const argsLabel = requirement.argsMatch ? `（参数匹配 ${JSON.stringify(requirement.argsMatch)}）` : ''
    return `需要成功调用 ${[...wanted].join(' / ')}${argsLabel} 至少 ${requirement.minCalls} 次，当前 ${matched.length} 次`
  }
  if (requirement.kind === 'args-valid') {
    if (requirement.validator === 'askUserQuestionOptions') {
      const issues = validateAskUserQuestionOptions(currentArgs)
      if (issues.length === 0) return null
      return `参数不符合 ${requirement.validator}：${issues.join('；')}`
    }
    return `未注册的 validator：${requirement.validator}`
  }
  if (requirement.kind === 'output-matches') {
    let matches = false
    try { matches = new RegExp(requirement.pattern, requirement.flags).test(trace.text) } catch {}
    return matches ? null : '最终答复未匹配要求的内容模式'
  }
  return `未知的 requirement：${String(requirement.kind)}`
}

function obligationFailureProblems(obligation, trace, currentArgs) {
  const problems = []
  for (const requirement of obligation.require) {
    const problem = obligationRequirementFailure(requirement, trace, currentArgs)
    if (problem) problems.push(problem)
  }
  return problems
}

function obligationTriggerMatchesBeforeTool(obligation, exec) {
  const trigger = obligation.trigger
  if (!trigger || trigger.always || trigger.output) return false
  if (!obligationToolNames(trigger.tool).includes(exec?.name)) return false
  return obligationArgsMatch(exec?.arguments, trigger.argsMatch)
}

function obligationTriggerMatchesTurnEnd(obligation, trace) {
  const trigger = obligation.trigger
  if (!trigger) return false
  if (trigger.always === true) return true
  if (trigger.output === 'multiDecisionQuestion') return detectMultiDecisionQuestion(trace.text)
  return false
}

function obligationFailureText(obligation, problems) {
  const base = obligation.message || obligation.description || '未满足该规则声明的工具义务'
  return `规则「${obligation.ruleTitle ?? obligation.ruleId}」 / ${obligation.id}：${base}${problems.length > 0 ? `（${problems.join('；')}）` : ''}`
}

function obligationIsActive(obligation) {
  return obligation?.enabled !== false
}

function isTopLevelObligationAgent(agent) {
  if (internalRuleContextSessions.has(routeAgentKey(agent))) return false
  const header = agent?.session?.header
  if (!header) return false
  return header.origin !== 'subagent' && !(Number(header.delegationDepth) > 0)
}

function obligationSteerKey(obligation) {
  return `${obligation.scopeKey ?? ''}::${obligation.ruleId ?? ''}::${obligation.id}`
}

function findRuleIndex(doc, id) {
  const index = Array.isArray(doc.rules) ? doc.rules.findIndex(rule => rule.id === id) : -1
  if (index < 0) fail('未找到该规则', 404)
  return index
}

/** 纯函数：对文档副本应用设置页的写操作，并返回新文档。 */
export function applyAction(doc, action) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) fail('请求体必须是 JSON 对象')
  const next = structuredClone(doc)
  if (!Array.isArray(next.rules)) next.rules = []
  if (!Array.isArray(next.categories)) next.categories = []
  const now = new Date().toISOString()

  switch (action.action) {
    case 'category.add': {
      const categoryName = cleanRequired(action.name, '分类名称')
      if (next.categories.some(cat => cat.name === categoryName)) fail('已有同名分类')
      next.categories.push({
        id: `category-${randomUUID().slice(0, 8)}`,
        name: categoryName,
        description: cleanOptional(action.description, '分类说明'),
        examples: cleanOptional(action.examples, '适用示例'),
      })
      break
    }
    case 'category.update': {
      const cat = next.categories.find(item => item.id === action.id)
      if (!cat) fail('未找到该分类', 404)
      const categoryName = cleanRequired(action.name, '分类名称')
      if (next.categories.some(item => item.id !== cat.id && item.name === categoryName)) fail('已有同名分类')
      cat.name = categoryName
      cat.description = cleanOptional(action.description, '分类说明')
      cat.examples = cleanOptional(action.examples, '适用示例')
      break
    }
    case 'category.delete': {
      const cat = next.categories.find(item => item.id === action.id)
      if (!cat) fail('未找到该分类', 404)
      next.categories = next.categories.filter(item => item.id !== cat.id)
      next.rules = next.rules.filter(rule => !(rule.level === 'L1' && rule.categoryId === cat.id))
      break
    }
    case 'rule.add': {
      const level = action.level
      if (level !== 'L0' && level !== 'L1') fail('规则分级只能是 L0 或 L1')
      const title = cleanRequired(action.title, '规则标题')
      const content = cleanRequired(action.content, '规则内容')
      let categoryId = null
      if (level === 'L1') {
        if (typeof action.categoryId !== 'string' || !next.categories.some(cat => cat.id === action.categoryId)) fail('L1 规则必须选择有效的任务分类')
        categoryId = action.categoryId
      }
      const number = Number.isInteger(next.nextNumber)
        ? next.nextNumber
        : Math.max(0, ...next.rules.map(rule => Number(rule.number) || 0)) + 1
      const guard = normalizeRuleGuard(action.guard)
      const rule = {
        id: `rule-${randomUUID()}`,
        number,
        title,
        content,
        level,
        categoryId,
        createdAt: now,
        updatedAt: now,
      }
      if (guard) rule.guard = guard
      next.rules.push(rule)
      next.nextNumber = number + 1
      break
    }
    case 'rule.update': {
      const index = findRuleIndex(next, action.id)
      next.rules[index].title = cleanRequired(action.title, '规则标题')
      next.rules[index].content = cleanRequired(action.content, '规则内容')
      if (Object.prototype.hasOwnProperty.call(action, 'guard')) {
        const guard = normalizeRuleGuard(action.guard)
        if (guard) next.rules[index].guard = guard
        else delete next.rules[index].guard
      }
      next.rules[index].updatedAt = now
      break
    }
    case 'rule.delete': {
      const index = findRuleIndex(next, action.id)
      next.rules.splice(index, 1)
      break
    }
    case 'rule.move': {
      const index = findRuleIndex(next, action.id)
      const rule = next.rules[index]
      if (action.level !== 'L0' && action.level !== 'L1') fail('规则分级只能是 L0 或 L1')
      if (action.level === 'L1') {
        if (typeof action.categoryId !== 'string' || !next.categories.some(cat => cat.id === action.categoryId)) fail('降级为 L1 必须选择有效的任务分类')
        rule.level = 'L1'
        rule.categoryId = action.categoryId
      } else {
        rule.level = 'L0'
        rule.categoryId = null
      }
      rule.updatedAt = now
      break
    }
    default:
      fail('未知操作')
  }

  next.revision = (Number.isFinite(next.revision) ? next.revision : 0) + 1
  next.updatedAt = now
  return next
}

function assertExpectedRevision(doc, expected) {
  if (!Number.isInteger(expected)) fail('请求缺少 expectedRevision，请刷新页面后重试')
  const current = Number.isFinite(doc.revision) ? doc.revision : 0
  if (expected !== current) {
    const error = new Error('规则已被其他窗口或进程修改，请刷新后重试')
    error.status = 409
    error.revision = current
    throw error
  }
}

export function applyGuardedAction(doc, action) {
  assertExpectedRevision(doc, action?.expectedRevision)
  return applyAction(doc, action)
}

/** 纯函数：把同一组改动作为一个 revision 原子应用。 */
function applyActionBatch(doc, changes) {
  if (!Array.isArray(changes) || changes.length === 0) fail('changes 必须是非空数组')
  if (changes.length > 50) fail('changes 最多 50 条')
  let next = doc
  for (const [index, change] of changes.entries()) {
    try {
      next = applyAction(next, change)
    } catch (error) {
      fail(`changes[${index}] 无法应用：${error?.message ?? error}`, Number.isInteger(error?.status) ? error.status : 400)
    }
  }
  next.revision = (Number.isFinite(doc.revision) ? doc.revision : 0) + 1
  next.updatedAt = new Date().toISOString()
  return next
}

async function readHistoryFile() {
  let text
  try {
    text = await readFile(rulePaths().history, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { version: 1, entries: [] }
    fail(`无法读取规则历史：${error?.message ?? error}`, 500)
  }
  let history
  try {
    history = JSON.parse(text)
  } catch (error) {
    fail(`规则历史不是有效 JSON：${error?.message ?? error}`, 500)
  }
  if (!isRecord(history) || !Array.isArray(history.entries)) fail('规则历史缺少 entries', 500)
  return history
}

export async function readHistory() {
  const history = await readHistoryFile()
  return history.entries.map(entry => ({
    id: entry.id,
    at: entry.at,
    revision: entry.revision,
    action: entry.action,
    summary: entry.summary,
  }))
}

async function recordHistory(before, action, summary) {
  const history = await readHistoryFile()
  history.version = 1
  history.entries.push({
    id: `history-${randomUUID().slice(0, 8)}`,
    at: new Date().toISOString(),
    revision: Number.isFinite(before.revision) ? before.revision : 0,
    action: action?.action ?? '',
    summary: summary || '规则库变更',
    snapshot: structuredClone(before),
  })
  if (history.entries.length > HISTORY_LIMIT) history.entries = history.entries.slice(-HISTORY_LIMIT)
  await writeAtomic(rulePaths().history, JsonText(history))
}

function summarizeAction(action, before) {
  const rules = Array.isArray(before?.rules) ? before.rules : []
  const categories = Array.isArray(before?.categories) ? before.categories : []
  const rule = rules.find(item => item.id === action.id)
  const category = categories.find(item => item.id === action.id)
  const ruleTitle = rule?.title || action.title || '未知规则'
  const categoryName = category?.name || action.name || '未知分类'
  switch (action.action) {
    case 'category.add': return `新增任务分类「${oneLine(action.name)}」`
    case 'category.update': return `编辑任务分类「${oneLine(action.name)}」`
    case 'category.delete': return `删除任务分类「${categoryName}」`
    case 'rule.add': return `新增规则「${oneLine(action.title)}」`
    case 'rule.update': return `编辑规则「${ruleTitle}」`
    case 'rule.delete': return `删除规则「${ruleTitle}」`
    case 'rule.move': return `调整规则「${ruleTitle}」为 ${action.level}`
    case 'initialization.retry': return '重试自动分类初始化'
    case 'initialization.cancel': return '取消自动分类初始化'
    case 'initialization.timeout': return '自动分类超时，转为 L0 兜底'
    case 'history.restore': return '恢复历史版本'
    default: return '规则库变更'
  }
}

export function restoreHistoryEntry(current, entry) {
  if (!isRecord(entry?.snapshot) || !Array.isArray(entry.snapshot.rules) || !Array.isArray(entry.snapshot.categories)) {
    fail('历史快照不完整', 500)
  }
  const next = structuredClone(entry.snapshot)
  next.revision = (Number.isFinite(current.revision) ? current.revision : 0) + 1
  next.updatedAt = new Date().toISOString()
  next.restoredFrom = { historyId: entry.id, at: entry.at, revision: entry.revision }
  return next
}

function isInitializationStale(doc, now = Date.now()) {
  const started = Date.parse(doc?.initialization?.startedAt ?? '')
  return doc?.initialization?.status === 'pending'
    && Number.isFinite(started)
    && now - started >= INIT_TIMEOUT_MS
}

function expireInitialization(doc, now = Date.now()) {
  const at = new Date(now).toISOString()
  const next = structuredClone(doc)
  next.revision = (Number.isFinite(doc.revision) ? doc.revision : 0) + 1
  next.updatedAt = at
  next.initialization = {
    ...doc.initialization,
    status: 'fallback',
    timedOut: true,
    failedAt: at,
    message: '自动分类超过 10 分钟未提交，已保留旧规则为 L0 兜底；可重试自动分类或手工拆分。',
  }
  return next
}

function retryInitialization(doc, now = Date.now()) {
  const at = new Date(now).toISOString()
  const next = structuredClone(doc)
  next.revision = (Number.isFinite(doc.revision) ? doc.revision : 0) + 1
  next.updatedAt = at
  next.initialization = {
    ...(doc.initialization ?? {}),
    status: 'pending',
    startedAt: at,
    retryCount: (Number.isInteger(doc.initialization?.retryCount) ? doc.initialization.retryCount : 0) + 1,
  }
  delete next.initialization.failedAt
  delete next.initialization.message
  delete next.initialization.timedOut
  delete next.initialization.cancelled
  delete next.initialization.cancelledAt
  return next
}

function cancelInitialization(doc, now = Date.now()) {
  const at = new Date(now).toISOString()
  const next = structuredClone(doc)
  next.revision = (Number.isFinite(doc.revision) ? doc.revision : 0) + 1
  next.updatedAt = at
  next.initialization = {
    ...doc.initialization,
    status: 'fallback',
    cancelled: true,
    cancelledAt: at,
    message: '自动分类已取消，已保留旧规则为 L0 兜底规则；可手工分级分类，也可稍后重试。',
  }
  delete next.initialization.failedAt
  delete next.initialization.timedOut
  return next
}

/**
 * 把旧 AGENTS.md 切成互不重叠的文本块。优先按出现次数最多的标题层级切，
 * 这样普通 Markdown 文档不要求一定使用二级标题。
 */
export function splitLegacyRules(source) {
  const text = String(source ?? '').replaceAll('\r\n', '\n').trim()
  if (text === '') return []
  const lines = text.split('\n')
  const headings = []
  for (let index = 0; index < lines.length; index += 1) {
    const matched = /^(#{1,6})[ \t]+(.+?)[ \t]*$/.exec(lines[index])
    if (matched) headings.push({ index, level: matched[1].length, title: matched[2].trim() })
  }
  if (headings.length === 0) return [{ id: 'block-1', title: '原有规则', content: text }]

  const counts = new Map()
  for (const item of headings) counts.set(item.level, (counts.get(item.level) ?? 0) + 1)
  const boundaryLevel = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]
  const boundaries = headings.filter(item => item.level === boundaryLevel)
  const blocks = []
  const prefaceEnd = boundaries[0].index
  const preface = lines.slice(0, prefaceEnd).join('\n').trim()
  if (preface !== '') {
    const first = headings.find(item => item.index < prefaceEnd)
    const prefaceBody = first ? lines.slice(first.index + 1, prefaceEnd).join('\n').trim() : preface
    if (prefaceBody !== '') blocks.push({ id: `block-${blocks.length + 1}`, title: first?.title ?? '文档说明', content: prefaceBody })
  }
  for (let i = 0; i < boundaries.length; i += 1) {
    const heading = boundaries[i]
    const end = boundaries[i + 1]?.index ?? lines.length
    const content = lines.slice(heading.index + 1, end).join('\n').trim()
    if (content === '') continue
    blocks.push({ id: `block-${blocks.length + 1}`, title: heading.title, content })
  }
  return blocks.length > 0 ? blocks : [{ id: 'block-1', title: '原有规则', content: text }]
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const IMPORT_DEFAULT_CATEGORY_NAME = '导入规则'
const IMPORT_RULE_TITLE_FIELDS = ['title', 'name', 'heading']
const IMPORT_RULE_CONTENT_FIELDS = ['content', 'text', 'instruction', 'instructions', 'body', 'prompt', 'markdown', 'rule', 'details', 'description']
const IMPORT_L1_CUES = [
  /(?:^|[。；;\n])\s*(?:当|如果)[^。\n]{0,50}(?:时|情况下)/,
  /(?:^|[。；;\n])\s*(?:仅|只)(?:当|在|对|限|用于)|只在[^。\n]{0,30}(?:时|下)/,
  /\b(?:when|if|only when|whenever|for tasks?|applies when|use (?:this|only) when)\b/i,
  /适用(?:场景|任务|范围|于)|触发条件|相关任务|任务类型|任务分类|代码改动|问题排查|SQL\s*优化|软件测试|前端页面|需求拆分|数据修复|DDL/,
]
const IMPORT_L0_CUES = [
  /(?:所有|一切|每次|始终|普遍|通用|全局)[^。\n]{0,12}(?:任务|对话|回复|回答|请求|会话|规则|场景)?/,
  /输出语言|回复语言|先理解|最小改动|基础规则|通用准则|全局规则|核心原则|工作准则/,
  /\b(?:always|default|global|all responses|general)\b/i,
]

function importFileBaseName(fileName) {
  return String(fileName ?? '').replaceAll('\\', '/').split('/').pop().trim()
}

function importFileStem(fileName) {
  const base = importFileBaseName(fileName)
  return base.replace(/\.[^.]+$/, '') || base
}

function importFileKind(fileName) {
  const base = importFileBaseName(fileName).toLowerCase()
  if (base.endsWith('.json')) return 'json'
  if (base.endsWith('.yaml') || base.endsWith('.yml')) return 'yaml'
  if (base.endsWith('.mdc')) return 'mdc'
  if (['.md', '.markdown', '.txt', '.cursorrules', '.windsurfrules', '.clinerules'].some(ext => base.endsWith(ext))) return 'markdown'
  return null
}

function importTextPreviewTitle(title, fallback) {
  const text = String(title ?? '').trim()
  if (text && text !== '原有规则') return text.slice(0, 120)
  return String(fallback ?? '导入规则').slice(0, 120)
}

function importTextBlocks(text, fallbackTitle) {
  return splitLegacyRules(text).map(block => ({
    title: importTextPreviewTitle(block.title, fallbackTitle),
    content: block.content,
  }))
}

function importRuleTitleFromContent(content, fallback) {
  for (const rawLine of String(content ?? '').split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const heading = /^#{1,6}[ \t]+(.+?)[ \t]*#*$/.exec(line)
    if (heading) return heading[1].trim().slice(0, 120)
    const plain = line.replace(/^[-*+][ \t]+/, '').replace(/^\d+[.)][ \t]+/, '').trim()
    if (plain) return plain.slice(0, 80)
  }
  return String(fallback ?? '导入规则').slice(0, 120)
}

function importFirstString(record, fields) {
  for (const field of fields) {
    const value = record?.[field]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function importSourceLevel(value) {
  const level = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return level === 'L0' || level === 'L1' ? level : ''
}

function importMetaValue(value) {
  if (Array.isArray(value)) return value.map(importMetaValue).filter(Boolean).join(', ')
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  return JSON.stringify(value)
}

function splitMdcFrontMatter(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
  const matched = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)
  if (!matched) return { body: text, meta: null }
  let meta
  try {
    meta = parseYaml(matched[1])
  } catch (error) {
    fail(`.mdc frontmatter 解析失败：${error?.message ?? error}`)
  }
  return { body: text.slice(matched[0].length).trim(), meta: isRecord(meta) ? meta : {} }
}

/** 按规则内容做可解释的本地初筛；结果只是预览建议，用户可逐条修改。 */
export function recommendImportLevel(rule, context = {}) {
  const sourceLevel = importSourceLevel(rule?.sourceLevel)
  if (sourceLevel !== '') return { level: sourceLevel, reason: `原文件标注 level 为 ${sourceLevel}` }
  if (context.kind === 'mdc' && isRecord(context.frontmatter)) {
    const frontmatter = context.frontmatter
    if (frontmatter.alwaysApply === true || String(frontmatter.alwaysApply).toLowerCase() === 'true') {
      return { level: 'L0', reason: 'Cursor frontmatter 声明 alwaysApply: true（始终生效）' }
    }
    if (frontmatter.alwaysApply === false || String(frontmatter.alwaysApply).toLowerCase() === 'false') {
      return { level: 'L1', reason: 'Cursor frontmatter 声明 alwaysApply: false（按任务情境加载）' }
    }
    if (importMetaValue(frontmatter.globs) !== '') {
      return { level: 'L1', reason: 'Cursor frontmatter 指定 globs（限定适用场景）' }
    }
    if (importMetaValue(frontmatter.description) !== '') {
      return { level: 'L1', reason: 'Cursor frontmatter 以 description 描述适用情境' }
    }
  }
  const text = `${rule?.title ?? ''}\n${rule?.content ?? ''}`
  const l1Hits = IMPORT_L1_CUES.filter(pattern => pattern.test(text)).length
  const l0Hits = IMPORT_L0_CUES.filter(pattern => pattern.test(text)).length
  if (l1Hits > l0Hits) return { level: 'L1', reason: '内容包含任务限定或适用场景表述，推荐 L1' }
  if (l0Hits > 0) return { level: 'L0', reason: '内容为通用约束表述，推荐 L0' }
  return { level: 'L0', reason: '未发现明确的任务限定，默认推荐 L0' }
}

function extractGenericImportRules(value, fileName) {
  const candidates = []
  const fallbackTitle = importFileStem(fileName) || '导入规则'

  function pushText(text, titleHint) {
    if (typeof text !== 'string' || text.trim() === '') return
    for (const block of importTextBlocks(text, titleHint || fallbackTitle)) candidates.push(block)
  }

  function pushObject(record, titleHint) {
    const content = importFirstString(record, IMPORT_RULE_CONTENT_FIELDS)
    if (!content) return false
    const title = importFirstString(record, IMPORT_RULE_TITLE_FIELDS) || titleHint || importRuleTitleFromContent(content, fallbackTitle)
    candidates.push({
      title: title.slice(0, 120),
      content,
      sourceLevel: importSourceLevel(record.level),
    })
    return true
  }

  function visit(node, hint, depth) {
    if (depth > 5 || node === null || node === undefined) return
    if (typeof node === 'string') {
      pushText(node, hint)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, hint, depth + 1)
      return
    }
    if (!isRecord(node)) return
    if (Object.prototype.hasOwnProperty.call(node, 'rules')) {
      visit(node.rules, hint, depth + 1)
      return
    }
    if (Array.isArray(node.items)) {
      visit(node.items, hint, depth + 1)
      return
    }
    if (Array.isArray(node.categories)) {
      const before = candidates.length
      for (const category of node.categories) {
        if (isRecord(category) && Array.isArray(category.rules)) {
          visit(category.rules, typeof category.name === 'string' ? category.name : hint, depth + 1)
        }
      }
      if (candidates.length > before) return
    }
    if (pushObject(node, hint)) return
    const entries = Object.entries(node)
    if (entries.length > 0 && entries.every(([, entry]) => typeof entry === 'string')) {
      for (const [key, content] of entries) pushText(content, key)
      return
    }
    for (const [key, entry] of entries) {
      if (Array.isArray(entry)) visit(entry, key, depth + 1)
    }
  }

  visit(value, undefined, 0)
  if (candidates.length === 0) fail('没有从文件内容中识别到规则；请检查是否包含 title/content 或 rules 数组等通用结构')
  if (candidates.length > IMPORT_RULE_LIMIT) fail(`可导入的规则超过上限（${IMPORT_RULE_LIMIT}）`)
  return candidates
}

function importDefaultCategory(categories) {
  const existing = Array.isArray(categories)
    ? categories.find(category => category?.name === IMPORT_DEFAULT_CATEGORY_NAME || category?.id === 'imported-rules')
    : null
  if (existing) {
    return {
      id: existing.id,
      name: existing.name,
      description: existing.description ?? '',
      examples: existing.examples ?? '',
    }
  }
  const ids = new Set((Array.isArray(categories) ? categories : []).map(category => category?.id).filter(Boolean))
  let id = 'imported-rules'
  for (let suffix = 2; ids.has(id); suffix += 1) id = `imported-rules-${suffix}`
  return { id, name: IMPORT_DEFAULT_CATEGORY_NAME, description: '从外部文件导入的规则', examples: '' }
}

function buildExternalImportPreview({ fileName, sourceKind, sourceLabel, blocks, meta, notes, categories }) {
  const defaultCategory = importDefaultCategory(categories)
  const recommendations = {}
  const rules = blocks.map((block, index) => {
    const recommendation = recommendImportLevel(block, meta)
    const id = `rule-${createHash('sha1').update(`${fileName}\n${index}\n${block.title}\n${block.content}`).digest('hex').slice(0, 12)}`
    recommendations[id] = recommendation
    return {
      id,
      number: index + 1,
      title: block.title,
      content: block.content,
      level: recommendation.level,
      categoryId: recommendation.level === 'L1' ? defaultCategory.id : null,
      sourceFile: importFileBaseName(fileName),
    }
  })
  const hasRecommendedL1 = rules.some(rule => rule.level === 'L1')
  const data = normalizeRuleImport({
    format: RULE_EXPORT_FORMAT,
    version: RULE_EXPORT_VERSION,
    categories: hasRecommendedL1 ? [defaultCategory] : [],
    rules,
    nextNumber: rules.length + 1,
  })
  return {
    sourceKind,
    sourceLabel,
    data,
    recommendations,
    defaultCategory,
    notes: Array.isArray(notes) ? notes : [],
  }
}

function buildNativeImportPreview(payload, fileName) {
  const normalized = normalizeRuleImport(payload)
  const exportedAt = typeof payload?.exportedAt === 'string' ? payload.exportedAt : undefined
  return {
    sourceKind: 'plugin-export',
    sourceLabel: 'dsh-rule-context 导出 JSON',
    data: { ...normalized, ...(exportedAt ? { exportedAt } : {}) },
    recommendations: {},
    defaultCategory: null,
    notes: [],
  }
}

/** 解析工具栏“导入规则”的文件文本，返回可直接预览/提交的规则库数据。 */
export function parseRuleImportFile({ fileName, text, categories = [] } = {}) {
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  if (source.trim() === '') fail('导入文件内容为空')
  const kind = importFileKind(fileName)
  if (kind === null) fail('不支持的文件类型；支持 .json、.yaml、.yml、.md、.markdown、.txt、.mdc、.cursorrules、.windsurfrules、.clinerules')

  if (kind === 'json') {
    let parsed
    try {
      parsed = JSON.parse(source)
    } catch (error) {
      fail(`文件不是有效的 JSON：${error?.message ?? error}`)
    }
    try {
      return buildNativeImportPreview(parsed, fileName)
    } catch (error) {
      if (isRecord(parsed) && parsed.format === RULE_EXPORT_FORMAT) throw error
    }
    const blocks = extractGenericImportRules(parsed, fileName)
    return buildExternalImportPreview({
      fileName,
      sourceKind: 'json',
      sourceLabel: '通用 JSON',
      blocks,
      meta: {},
      notes: [`按通用 JSON 结构识别出 ${blocks.length} 条规则`],
      categories,
    })
  }

  if (kind === 'yaml') {
    let parsed
    try {
      parsed = parseYaml(source)
    } catch (error) {
      fail(`YAML 解析失败：${error?.message ?? error}`)
    }
    const blocks = extractGenericImportRules(parsed, fileName)
    return buildExternalImportPreview({
      fileName,
      sourceKind: 'yaml',
      sourceLabel: 'YAML',
      blocks,
      meta: {},
      notes: [`按通用 YAML 规则结构识别出 ${blocks.length} 条规则`],
      categories,
    })
  }

  if (kind === 'mdc') {
    const { body, meta } = splitMdcFrontMatter(source)
    if (body.trim() === '') fail('.mdc 文件没有可导入的规则正文')
    const description = typeof meta?.description === 'string' ? meta.description.trim() : ''
    const blocks = importTextBlocks(body, description || importFileStem(fileName))
    const notes = []
    if (description) notes.push(`description：${description}`)
    if (meta && meta.globs !== undefined) notes.push(`globs：${importMetaValue(meta.globs)}`)
    if (meta && meta.alwaysApply !== undefined) notes.push(`alwaysApply：${importMetaValue(meta.alwaysApply)}`)
    return buildExternalImportPreview({
      fileName,
      sourceKind: 'mdc',
      sourceLabel: 'Cursor .mdc',
      blocks,
      meta: { kind: 'mdc', frontmatter: meta ?? {} },
      notes,
      categories,
    })
  }

  const blocks = importTextBlocks(source, importFileStem(fileName))
  return buildExternalImportPreview({
    fileName,
    sourceKind: 'markdown',
    sourceLabel: 'Markdown / 纯文本',
    blocks,
    meta: {},
    notes: [`按 Markdown / 纯文本标题切块识别出 ${blocks.length} 条规则`],
    categories,
  })
}

/** 把项目级候选文件合并为一次导入预览；正文来自传入文件，调用方负责只读读取。 */
export function buildProjectImportPreview({ files, categories = [] } = {}) {
  if (!Array.isArray(files) || files.length === 0) fail('没有选择项目级候选指令文件')
  const rules = []
  const mergedCategories = new Map()
  const recommendations = {}
  const seenFiles = new Set()
  let defaultCategory = null
  let nextNumber = 1
  for (const file of files) {
    const relative = String(file?.relative ?? '').replaceAll('\\', '/')
    if (relative === '' || seenFiles.has(relative)) continue
    seenFiles.add(relative)
    const preview = parseRuleImportFile({ fileName: relative, text: file?.content, categories })
    if (!defaultCategory) defaultCategory = preview.defaultCategory
    for (const category of preview.data.categories) mergedCategories.set(category.id, category)
    for (const rule of preview.data.rules) {
      rules.push({
        ...rule,
        number: nextNumber,
        title: `${relative} · ${rule.title}`,
        sourceFile: relative,
      })
      if (preview.recommendations[rule.id]) recommendations[rule.id] = preview.recommendations[rule.id]
      nextNumber += 1
    }
  }
  if (rules.length === 0) fail('所选项目级候选文件没有可导入的规则')
  const data = normalizeRuleImport({
    format: RULE_EXPORT_FORMAT,
    version: RULE_EXPORT_VERSION,
    categories: [...mergedCategories.values()],
    rules,
    nextNumber,
  })
  return {
    sourceKind: 'project-candidate',
    sourceLabel: '项目级候选指令文件',
    data,
    recommendations,
    defaultCategory: defaultCategory ?? importDefaultCategory(categories),
    notes: [`已合并 ${seenFiles.size} 个候选文件，按 Markdown 标题切块识别出 ${rules.length} 条规则`],
  }
}

async function readInitState() {
  try {
    const state = JSON.parse(await readFile(rulePaths().initState, 'utf8'))
    if (!isRecord(state) || !Array.isArray(state.blocks)) return null
    return state
  } catch {
    return null
  }
}

async function markInitializationFallback(reason) {
  try {
    const { data } = rulePaths()
    const doc = JSON.parse(await readFile(data, 'utf8'))
    if (doc.initialization?.status !== 'pending') return
    doc.initialization = {
      ...doc.initialization,
      status: 'fallback',
      failedAt: new Date().toISOString(),
      message: String(reason ?? '').slice(0, 500),
    }
    await writeAtomic(data, JsonText(doc))
  } catch { /* 失败标记只做诊断，不阻断底座可用 */ }
}

async function startClassificationSession(state, ctx) {
  try {
    if (typeof ctx?.sessionController?.create !== 'function' || typeof ctx?.sessionController?.prompt !== 'function') {
      throw new Error('sessionController 服务不可用')
    }
    const created = await ctx.sessionController.create({ cwd: dshHome() })
    const sessionId = created?.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') throw new Error('创建分类会话未返回 sessionId')
    state.sessionId = sessionId
    internalRuleContextSessions.add(sessionId)
    await writeAtomic(rulePaths().initState, JsonText(state))
    try { await ctx.sessionController.rename({ sessionId, title: '规则初始化 · 自动分级分类' }) } catch (error) {
      ctx.logger?.warn?.(`rule-context: 分类会话重命名失败：${error?.message ?? error}`)
    }
    const text = [
      '你收到一条由 rule-context 插件发起的「首次规则初始化」自动分类任务。',
      '',
      '用户本地的旧 $DSH_HOME/AGENTS.md 已经备份，并先作为一条兜底的 L0 规则临时导入；当前规则管理功能可用。',
      `待分类的规则块保存在：${rulePaths().initState}`,
      '请先用 read 工具完整读取该 JSON 中的 blocks。然后把每个 block 分配为 L0 底座或 L1 任务分类：',
      '- L0：适用于所有对话的通用基础规则；',
      '- L1：仅在对应任务类型下才有意义的专门规则，必须同时指定一个 categoryId。',
      '可以新建多个任务分类（id 使用小写字母、数字和连字符，例如 code-change、troubleshooting、sql-optimization 等）。保留原规则的核心含义，不要改写规则正文；title 可以仅做简短标题修正。必须为每个 blockId 给出一条 assignment，且不能遗漏。',
      '',
      '完成后必须调用工具 rule_context_init_submit，参数结构：',
      '{"categories":[{"id":"code-change","name":"代码改动","description":"分类说明"}],"assignments":[{"blockId":"block-1","level":"L0"},{"blockId":"block-2","level":"L1","categoryId":"code-change","title":"可选标题修正"}]}',
      '提交工具会以原 block 内容写入最终规则并清理兜底规则；在提交前不要调用其他写操作，也不要修改任何文件。',
    ].join('\n')
    await ctx.sessionController.prompt({
      sessionId,
      requestId: `rule-context-init-${randomUUID()}`,
      mode: 'queue',
      content: [{ type: 'text', text }],
    }, new AbortController().signal)
    ctx.logger?.info?.(`rule-context: 已创建首次规则分类会话 ${sessionId}`)
  } catch (error) {
    ctx?.logger?.warn?.(`rule-context: 自动分类会话启动失败：${error?.message ?? error}`)
    await markInitializationFallback(error?.message ?? error)
  }
}

async function initializeStore() {
  const { data, agents, initState } = rulePaths()
  let source = ''
  try { source = (await readFile(agents, 'utf8')).trim() } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const now = new Date().toISOString()
  let doc
  let blocks = []
  if (source === '') {
    doc = { version: 1, revision: 0, updatedAt: now, categories: [], rules: [] }
  } else {
    const backup = join(dshHome(), 'rules', 'backup', `AGENTS-${now.replaceAll(':', '-').replaceAll('.', '-')}.md`)
    await writeAtomic(backup, source)
    blocks = splitLegacyRules(source)
    doc = {
      version: 1,
      revision: 0,
      updatedAt: now,
      categories: [],
      rules: [{
        id: `rule-${randomUUID()}`,
        number: 1,
        title: LEGACY_RULE_TITLE,
        content: source,
        level: 'L0',
        categoryId: null,
        createdAt: now,
        updatedAt: now,
      }],
      initialization: { status: 'pending', startedAt: now },
    }
  }
  await writeAtomic(data, JsonText(doc))
  await writeAtomic(agents, compileAgents(doc))
  if (blocks.length > 0) {
    const state = { version: 1, status: 'pending', startedAt: now, baseRevision: doc.revision, blocks }
    await writeAtomic(initState, JsonText(state))
    if (hostContext) void startClassificationSession(state, hostContext)
  }
  return doc
}

async function initializeProjectStore(scope) {
  const now = new Date().toISOString()
  const doc = {
    version: 1,
    revision: 0,
    updatedAt: now,
    workspacePath: scope.workspacePath,
    workspaceTitle: scope.workspaceTitle || basename(scope.workspacePath),
    categories: [],
    rules: [],
  }
  await writeAtomic(rulePaths().data, JsonText(doc))
  await writeAtomic(rulePaths().agents, compileAgents(doc))
  return doc
}

/** 纯函数：校验分类会话提交，并用原始 block 正文生成最终规则文档。 */
export function applyInitializationSubmission(doc, state, payload) {
  if (doc?.initialization?.status !== 'pending') fail('没有待完成的自动分类初始化', 409)
  if (Number.isInteger(state?.baseRevision) && doc.revision !== state.baseRevision) fail('规则已被手动修改，已放弃自动分类覆盖', 409)
  if (!isRecord(payload) || !Array.isArray(payload.categories) || !Array.isArray(payload.assignments)) fail('提交必须包含 categories 与 assignments 数组')
  const categories = []
  const catIds = new Set()
  const catNames = new Set()
  for (const item of payload.categories) {
    if (!isRecord(item)) fail('分类项必须是对象')
    const id = cleanRequired(item.id, '分类 id')
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) fail('分类 id 只能使用小写字母、数字和连字符，且以字母开头')
    if (catIds.has(id)) fail(`分类 id 重复：${id}`)
    const catName = cleanRequired(item.name, '分类名称')
    if (catNames.has(catName)) fail(`分类名称重复：${catName}`)
    catIds.add(id)
    catNames.add(catName)
    categories.push({
      id,
      name: catName,
      description: cleanOptional(item.description, '分类说明'),
      examples: cleanOptional(item.examples, '适用示例'),
    })
  }
  if (!Array.isArray(state.blocks) || state.blocks.length === 0) fail('缺少待分类的规则块', 500)
  const blocks = new Map(state.blocks.map(block => [block.id, block]))
  const seen = new Set()
  const rules = []
  const now = new Date().toISOString()
  for (const item of payload.assignments) {
    if (!isRecord(item)) fail('assignment 必须是对象')
    const blockId = cleanRequired(item.blockId, 'blockId')
    const block = blocks.get(blockId)
    if (!block) fail(`未知 blockId：${blockId}`)
    if (seen.has(blockId)) fail(`blockId 重复：${blockId}`)
    seen.add(blockId)
    const level = item.level
    if (level !== 'L0' && level !== 'L1') fail(`block ${blockId} 的 level 必须是 L0 或 L1`)
    let categoryId = null
    if (level === 'L1') {
      if (typeof item.categoryId !== 'string' || !catIds.has(item.categoryId)) fail(`block ${blockId} 的 L1 分类不存在`)
      categoryId = item.categoryId
    }
    const title = cleanOptional(item.title, '规则标题') || block.title || '未命名规则'
    const content = cleanRequired(block.content, '规则块正文')
    rules.push({
      id: `rule-${randomUUID()}`,
      number: rules.length + 1,
      title,
      content,
      level,
      categoryId,
      createdAt: now,
      updatedAt: now,
    })
  }
  if (seen.size !== blocks.size) {
    const missing = [...blocks.keys()].filter(id => !seen.has(id))
    fail(`存在未指派的规则块：${missing.join('、')}`)
  }
  const next = structuredClone(doc)
  next.categories = categories
  next.rules = rules
  next.nextNumber = rules.length + 1
  next.revision = (Number.isFinite(doc.revision) ? doc.revision : 0) + 1
  next.updatedAt = now
  next.initialization = { ...doc.initialization, status: 'done', completedAt: now, method: 'ai' }
  return next
}

export function createInitSubmitTool() {
  return {
    name: 'rule_context_init_submit',
    description: '首次加载 rule-context 时，自动分类会话用它提交规则块分类结果。只能在该初始化会话中调用，且必须覆盖全部 blockId。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        categories: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              description: { type: 'string' },
              examples: { type: 'string' },
            },
            required: ['id', 'name'],
          },
        },
        assignments: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              blockId: { type: 'string' },
              level: { type: 'string', enum: ['L0', 'L1'] },
              categoryId: { type: 'string' },
              title: { type: 'string' },
            },
            required: ['blockId', 'level'],
          },
        },
      },
      required: ['categories', 'assignments'],
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value ?? '') }]
      },
    },
    async execute(args, exec) {
      const state = await readInitState()
      if (!state) fail('当前没有待提交的规则初始化分类', 404)
      const doc = await readStore()
      if (doc.initialization?.status !== 'pending') fail('当前没有待完成的规则初始化分类', 409)
      if (state.sessionId && exec?.agent?.id && state.sessionId !== exec.agent.id) fail('只有规则初始化分类会话可以提交', 403)
      const next = applyInitializationSubmission(doc, state, args)
      await saveStore(next)
      await unlink(rulePaths().initState).catch(() => {})
      const l0 = next.rules.filter(rule => rule.level === 'L0').length
      const l1 = next.rules.filter(rule => rule.level === 'L1').length
      return `规则初始化完成：L0 ${l0} 条，L1 ${l1} 条，任务分类 ${next.categories.length} 个。`
    },
  }
}

export async function readStore() {
  const { data } = rulePaths()
  let text
  try {
    text = await readFile(data, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      if (currentScope().kind === 'project') return await initializeProjectStore(currentScope())
      if (!initializing) {
        initializing = initializeStore().finally(() => { initializing = null })
      }
      return await initializing
    }
    fail(`无法读取规则数据 ${data}：${error?.message ?? error}`, 500)
  }
  let doc
  try {
    doc = JSON.parse(text)
  } catch (error) {
    fail(`规则数据不是有效 JSON：${error?.message ?? error}`, 500)
  }
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.rules) || !Array.isArray(doc.categories)) fail('规则数据缺少 rules / categories', 500)
  return doc
}

async function writeAtomic(path, text) {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, text, 'utf8')
  await rename(temp, path)
}

export async function saveStore(doc) {
  const { data, agents } = rulePaths()
  await writeAtomic(data, JsonText(doc))
  await writeAtomic(agents, compileAgents(doc))
}

function JsonText(doc) {
  return JSON.stringify(doc, null, 2) + '\n'
}

function analysisScopeLabel() {
  const scope = currentScope()
  return scope.kind === 'project'
    ? `项目级规则（${scope.workspaceTitle || basename(scope.workspacePath)}，${scope.workspacePath}）`
    : '用户全局规则'
}

function analysisPublic(state) {
  if (!state) return null
  const { snapshot: _snapshot, ...rest } = state
  return rest
}

async function readAnalysisState() {
  let text
  try {
    text = await readFile(rulePaths().analysis, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    fail(`读取规则解析状态失败：${error?.message ?? error}`, 500)
  }
  let state
  try {
    state = JSON.parse(text)
  } catch (error) {
    fail(`规则解析状态不是有效 JSON：${error?.message ?? error}`, 500)
  }
  if (!isRecord(state)) fail('规则解析状态不是有效对象', 500)
  return state
}

async function writeAnalysisState(state) {
  await writeAtomic(rulePaths().analysis, JsonText(state))
}

function isAnalysisExpired(state, now = Date.now()) {
  if (state?.status !== 'running') return false
  const started = Date.parse(state?.startedAt ?? '')
  return !Number.isFinite(started) || now - started >= ANALYSIS_TIMEOUT_MS
}

function expireAnalysis(state) {
  return {
    ...state,
    status: 'failed',
    finishedAt: new Date().toISOString(),
    error: state?.error || '规则解析会话超过 15 分钟未提交报告，请重新解析。',
  }
}

function guardConfigPublic(state) {
  if (!state) return null
  const { snapshot: _snapshot, ...rest } = state
  return rest
}

async function readGuardConfigState() {
  let text
  try {
    text = await readFile(rulePaths().guardConfig, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    fail(`读取工具义务配置状态失败：${error?.message ?? error}`, 500)
  }
  let state
  try {
    state = JSON.parse(text)
  } catch (error) {
    fail(`工具义务配置状态不是有效 JSON：${error?.message ?? error}`, 500)
  }
  if (!isRecord(state)) fail('工具义务配置状态不是有效对象', 500)
  return state
}

async function writeGuardConfigState(state) {
  await writeAtomic(rulePaths().guardConfig, JsonText(state))
}

function isGuardConfigExpired(state, now = Date.now()) {
  if (state?.status !== 'running') return false
  const started = Date.parse(state?.startedAt ?? '')
  return !Number.isFinite(started) || now - started >= GUARD_CONFIG_TIMEOUT_MS
}

function expireGuardConfig(state) {
  return {
    ...state,
    status: 'failed',
    finishedAt: new Date().toISOString(),
    error: state?.error || '工具义务配置分析超过 15 分钟未提交建议，请重新点击「一键配置工具义务」。',
  }
}

/** 本地快速自检：不调用模型，只检查确定性信号，供规则管理页展示。 */
export function quickCheck(doc) {
  const rules = Array.isArray(doc?.rules) ? doc.rules : []
  const categories = Array.isArray(doc?.categories) ? doc.categories : []
  const issues = []
  const normalize = value => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  const titleGroups = new Map()
  const bodyGroups = new Map()
  const numberGroups = new Map()
  const pushGroup = (map, key, rule) => {
    if (!key) return
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(rule)
  }
  for (const rule of rules) {
    pushGroup(titleGroups, normalize(rule.title), rule)
    const body = normalize(rule.content)
    if (body.length >= 12) pushGroup(bodyGroups, body, rule)
    if (Number.isFinite(rule.number)) pushGroup(numberGroups, String(rule.number), rule)
  }
  const label = list => list.map(rule => `${rule.number != null ? `${rule.number}. ` : ''}${rule.title ?? rule.id}`).join('、')
  for (const list of titleGroups.values()) {
    if (list.length > 1) issues.push({ kind: 'duplicate-title', ruleIds: list.map(rule => rule.id), message: `标题重复：${label(list)}` })
  }
  for (const list of bodyGroups.values()) {
    if (list.length > 1) issues.push({ kind: 'duplicate-body', ruleIds: list.map(rule => rule.id), message: `正文内容重复：${label(list)}` })
  }
  for (const list of numberGroups.values()) {
    if (list.length > 1) issues.push({ kind: 'duplicate-number', ruleIds: list.map(rule => rule.id), message: `规则编号重复：${label(list)}` })
  }
  const knownCategories = new Set(categories.map(category => category.id))
  const orphan = rules.filter(rule => rule.level === 'L1' && !knownCategories.has(rule.categoryId))
  if (orphan.length > 0) issues.push({ kind: 'orphan-rule', ruleIds: orphan.map(rule => rule.id), message: `L1 规则找不到所属分类：${label(orphan)}` })
  for (const category of categories) {
    if (!rules.some(rule => rule.level === 'L1' && rule.categoryId === category.id)) {
      issues.push({ kind: 'empty-category', ruleIds: [], message: `任务分类「${category.name ?? category.id}」还没有 L1 规则。` })
    }
  }
  const l0 = rules.filter(rule => rule.level === 'L0')
  const l0Chars = l0CharCount({ rules })
  if (l0Chars > L0_BUDGET) issues.push({ kind: 'l0-budget', ruleIds: l0.map(rule => rule.id), message: `L0 规则约 ${l0Chars} 字，超过建议上限 ${L0_BUDGET} 字。` })
  return {
    issues,
    stats: {
      rules: rules.length,
      l0: l0.length,
      l1: rules.length - l0.length,
      categories: categories.length,
      l0Chars,
      budget: L0_BUDGET,
    },
  }
}

const RULE_EXPORT_FORMAT = 'dsh-rule-context-export'
const RULE_EXPORT_VERSION = 1
const IMPORT_RULE_LIMIT = 1000
const IMPORT_CATEGORY_LIMIT = 100

/** 纯函数：把当前范围的规则库整理成可导出的 JSON 对象。 */
export function buildRuleExport(doc, scope = 'global') {
  const rules = Array.isArray(doc?.rules) ? doc.rules : []
  return {
    format: RULE_EXPORT_FORMAT,
    version: RULE_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    scope: scope === 'project' ? 'project' : 'global',
    sourceRevision: Number.isFinite(doc?.revision) ? doc.revision : 0,
    categories: structuredClone(Array.isArray(doc?.categories) ? doc.categories : []),
    rules: structuredClone(rules),
    nextNumber: Number.isInteger(doc?.nextNumber)
      ? doc.nextNumber
      : Math.max(0, ...rules.map(rule => Number(rule.number) || 0)) + 1,
  }
}

/** 纯函数：校验导出文件，返回可写入的规则库数据。 */
export function normalizeRuleImport(payload) {
  if (!isRecord(payload)) fail('导入文件必须是 JSON 对象')
  if (payload.format !== undefined && payload.format !== RULE_EXPORT_FORMAT) fail('不是 dsh-rule-context 的规则导出文件')
  if (payload.format === RULE_EXPORT_FORMAT && payload.version !== RULE_EXPORT_VERSION) {
    fail(`不支持的导出文件版本：${String(payload.version)}`)
  }
  if (payload.format === undefined && payload.version !== undefined && payload.version !== RULE_EXPORT_VERSION) {
    fail(`不支持的规则库版本：${String(payload.version)}`)
  }
  if (!Array.isArray(payload.categories) || !Array.isArray(payload.rules)) fail('导入文件缺少 categories 或 rules 数组')
  if (payload.categories.length > IMPORT_CATEGORY_LIMIT) fail(`导入文件的分类数量超过上限（${IMPORT_CATEGORY_LIMIT}）`)
  if (payload.rules.length > IMPORT_RULE_LIMIT) fail(`导入文件的规则数量超过上限（${IMPORT_RULE_LIMIT}）`)

  const categoryIds = new Set()
  const categoryNames = new Set()
  const categories = payload.categories.map((item, index) => {
    if (!isRecord(item)) fail(`导入文件的 categories[${index}] 必须是对象`)
    const id = cleanRequired(item.id, `categories[${index}].id`)
    const name = cleanRequired(item.name, `categories[${index}].name`)
    if (categoryIds.has(id)) fail(`导入文件的分类 id 重复：${id}`)
    if (categoryNames.has(name)) fail(`导入文件的分类名称重复：${name}`)
    categoryIds.add(id)
    categoryNames.add(name)
    return {
      id,
      name,
      description: cleanOptional(item.description, `categories[${index}].description`),
      examples: cleanOptional(item.examples, `categories[${index}].examples`),
    }
  })

  const ruleIds = new Set()
  const ruleNumbers = new Set()
  const rules = payload.rules.map((item, index) => {
    if (!isRecord(item)) fail(`导入文件的 rules[${index}] 必须是对象`)
    const id = cleanRequired(item.id, `rules[${index}].id`)
    if (ruleIds.has(id)) fail(`导入文件的规则 id 重复：${id}`)
    if (item.level !== 'L0' && item.level !== 'L1') fail(`rules[${index}].level 只能是 L0 或 L1`)
    if (!Number.isInteger(item.number) || item.number < 0) fail(`rules[${index}].number 必须是非负整数`)
    if (ruleNumbers.has(item.number)) fail(`导入文件的规则编号重复：${item.number}`)
    let categoryId = null
    if (item.level === 'L1') {
      if (typeof item.categoryId !== 'string' || !categoryIds.has(item.categoryId)) {
        fail(`rules[${index}] 的 L1 分类不存在：${String(item.categoryId)}`)
      }
      categoryId = item.categoryId
    }
    ruleIds.add(id)
    ruleNumbers.add(item.number)
    const rule = {
      id,
      number: item.number,
      title: cleanRequired(item.title, `rules[${index}].title`),
      content: cleanRequired(item.content, `rules[${index}].content`),
      level: item.level,
      categoryId,
    }
    if (typeof item.createdAt === 'string') rule.createdAt = item.createdAt
    if (typeof item.updatedAt === 'string') rule.updatedAt = item.updatedAt
    if (typeof item.sourceFile === 'string') rule.sourceFile = item.sourceFile
    if (item.guard !== undefined) {
      const guard = normalizeRuleGuard(item.guard, `rules[${index}].guard`)
      if (guard) rule.guard = guard
    }
    return rule
  })

  const maxNumber = Math.max(-1, ...rules.map(rule => rule.number))
  const nextNumber = Math.max(Number.isInteger(payload.nextNumber) ? payload.nextNumber : 0, maxNumber + 1)
  return { categories, rules, nextNumber }
}

/** 纯函数：按整库替换或合并追加应用导入数据，并推进一次 revision。 */
export function applyRuleImport(doc, payload, mode = 'replace') {
  if (mode !== 'replace' && mode !== 'merge') fail('未知的导入方式')
  const incoming = normalizeRuleImport(payload)
  const next = structuredClone(doc)
  if (!Array.isArray(next.rules)) next.rules = []
  if (!Array.isArray(next.categories)) next.categories = []
  next.revision = (Number.isFinite(next.revision) ? next.revision : 0) + 1
  next.updatedAt = new Date().toISOString()

  if (mode === 'replace') {
    next.categories = incoming.categories
    next.rules = incoming.rules
    next.nextNumber = incoming.nextNumber
    return next
  }

  const categoryById = new Map(next.categories.map(category => [category.id, category]))
  const categoryByName = new Map(next.categories.map(category => [category.name, category]))
  const categoryIdMap = new Map()
  for (const category of incoming.categories) {
    const existing = categoryById.get(category.id) || categoryByName.get(category.name)
    if (existing) {
      categoryIdMap.set(category.id, existing.id)
      continue
    }
    next.categories.push(category)
    categoryById.set(category.id, category)
    categoryByName.set(category.name, category)
    categoryIdMap.set(category.id, category.id)
  }

  const existingRuleIds = new Set(next.rules.map(rule => rule.id))
  const usedNumbers = new Set(next.rules.map(rule => rule.number).filter(Number.isInteger))
  let nextNumber = Math.max(
    Number.isInteger(next.nextNumber) ? next.nextNumber : 0,
    ...Array.from(usedNumbers, number => number + 1),
    1,
  )
  for (const incomingRule of incoming.rules) {
    if (existingRuleIds.has(incomingRule.id)) continue
    const rule = structuredClone(incomingRule)
    if (rule.level === 'L1') rule.categoryId = categoryIdMap.get(rule.categoryId)
    if (usedNumbers.has(rule.number)) rule.number = nextNumber
    usedNumbers.add(rule.number)
    nextNumber = Math.max(nextNumber, rule.number + 1)
    existingRuleIds.add(rule.id)
    next.rules.push(rule)
  }
  next.nextNumber = nextNumber
  return next
}

function buildAnalysisPrompt(state) {
  const scope = currentScope()
  const baseline = Array.isArray(state.baseline?.findings) ? state.baseline.findings : []
  const l0Chars = l0CharCount(state.snapshot)
  const lines = [
    '你收到一条由 rule-context 插件发起的「规则一键解析」只读分析任务。',
    `分析范围：${analysisScopeLabel()}；规则库 revision ${state.revision}。`,
    `本次分析状态与规则快照保存在：${rulePaths().analysis}`,
    '请先用 read 完整读取该 JSON，并且只分析其中的 snapshot。',
    '',
    '目标：找出随着规则长期积累而出现的上下文质量问题（以下类别只是检查视角，不是必须逐项填满的清单）：',
    '- duplicate：重复规则（内容重复、标题重复或覆盖范围相同）；',
    '- conflict：规则之间互相矛盾；',
    '- redundant：冗余、不必要的细节，或可以合并、精炼的规则；',
    '- routing：分类、分级或路由问题（放错 L0/L1、分类描述不清、缺少适用示例等）；',
    '- robustness：规则可遵守性不足（条件或例外含糊、授权边界不清、缺少停止/确认/验证条件、把必须动作写成建议等）。这是通用规则强化维度，不要按某个固定业务场景或分类 id 预设；',
    '- generalization：通用规则提炼。检查 L1 规则中是否存在不依赖具体任务分类、可提炼为常驻 L0 的通用约束（如跨类型的确认纪律、停止条件、证据要求、输出约定等）。不要按固定分类名判定；只有脱离原分类上下文后仍语义正确、不会误伤其他任务的规则才可提升，不要把业务专属细节带进 L0；',
    '- other：其他影响规则质量的问题。',
    '',
    '要求：',
    '- 只读分析。不要修改任何文件，不要调用规则管理 API，也不要自动应用任何改动。',
    '- 宁缺毋滥：只报告有具体原文 evidence、修复可落地且收益明确的实质问题。纯措辞偏好、假设性极端情况、无实际影响的“可能”问题，以及不必改的细节不要列为 finding；如果只有 minor 或没有实质问题，findings 传空数组并在 summary 说明已收敛。',
    '- 每条 finding 必须标注 severity：blocker（会导致错误执行、硬冲突、安全/授权边界失效，必须本轮修复）、major（会给执行带来实质歧义、重复维护或明显成本，应修复）、minor（低风险措辞/精简建议，仅记录，不进入优化稿）。severity 只能是 blocker、major、minor 之一。',
    '- 每条 finding 必须至少引用一条真实 rule id，并提供原文 evidence 和可执行的 suggestion。',
    '- robustness 的 suggestion 应指出如何把原文改为明确、可判定的规则；如果适合加结构化执行门禁，可在优化稿中给 rule.update 提供可选的 guard: {"confirmBefore":["edit","build"]}（可用值仅 edit、build），并在 reason 中说明。若原规则已有 guard.obligations，必须原样保留，不要用只含 confirmBefore 的 guard 覆盖它。不要只针对某一次事故写死规则内容。',
    '- generalization 的 suggestion 要说明哪些部分是跨类型通用的、提取后原 L1 还保留什么。多个规则共用一个通用核心时，ruleIds 引用全部来源规则；不要简单把整个 L1 规则搬走。',
    '- 没有把握的内容写入 uncertainties；不要编造。',
    '',
    `【L0 预算】当前 L0 约 ${l0Chars} 字 / 上限 ${L0_BUDGET} 字。`,
    ...(l0Chars > L0_BUDGET
      ? ['- 当前已超出 L0 预算，本轮必须把精简 L0 作为明确目标：提出可执行的 `rule.update` 压缩/合并、`rule.move` 到适合的 L1 分类、删除重复或移出细节等建议，使优化稿应用后 L0 回到 12000 字以内；只新增内容而不减量的建议不可接受。']
      : ['- 任何改动建议都必须保证优化稿应用后的 L0 总字数不超过 12000；需要新增 L0 内容时必须同时指出可精简、合并或降级的部分。']),
    '- 收敛标准：当没有 blocker / major 且 L0 未超预算时，说明已收敛，不要为了保留 findings 或凑类别继续报告低价值问题；在 summary 中写明「已收敛 / 无需继续优化」。',
    '',
    ...(baseline.length > 0
      ? [
          `【上一轮已应用报告复核】基线共 ${baseline.length} 条 finding，请逐条判断当前快照里是否仍存在：`,
          JSON.stringify(baseline.map((finding, index) => ({
            id: analysisFindingId(finding, index),
            kind: finding.kind,
            severity: finding.severity ?? 'major',
            ruleIds: finding.ruleIds,
            description: finding.description,
          }))),
          '- 仍存在的问题：在本轮对应 finding 的 priorFindingIds 中填入上轮 id（一条新 finding 可对应多条旧 finding）；',
          '- 已不再存在的问题：把上轮 id 填入顶层 resolvedFindingIds；所有基线 id 必须且只能在 priorFindingIds 或 resolvedFindingIds 中出现，不能遗漏或重叠；',
          '- 不确定是否已解决时按仍存在处理（写入 priorFindingIds），并把不确定点写入 uncertainties，不要强行归为已解决。',
          '- 新发现的问题 priorFindingIds 传 []。新增的 priorFindingIds / resolvedFindingIds 不改变原有 finding 的 kind、severity、ruleIds、evidence、description、suggestion 要求。',
        ]
      : ['- 没有上一轮已应用报告：每个 finding 的 priorFindingIds 传 []，顶层 resolvedFindingIds 传 []。']),
    '',
    '完成后必须调用工具 rule_context_analysis_submit，参数结构：',
    `{"analysisId":"${state.id}","summary":"不超过 300 字的结论","findings":[{"kind":"duplicate","severity":"major","ruleIds":["rule-..."],"evidence":"原文片段","description":"问题说明","suggestion":"建议","priorFindingIds":[]}],"resolvedFindingIds":[],"uncertainties":["未确认的点"]}`,
    '提交工具会保存报告并刷新规则管理页的解析结果。不要把分析结果只写在回复里。',
  ]
  if (scope.kind === 'project') lines.splice(3, 0, `工作区：${scope.workspaceTitle || basename(scope.workspacePath)}（${scope.workspacePath}）`)
  return lines.join('\n')
}

async function startAnalysis(ctx, doc) {
  const existing = await readAnalysisState()
  if (existing?.status === 'running' && !isAnalysisExpired(existing)) fail('已有一个规则解析任务正在运行，请等待其完成。', 409)
  if (existing?.status === 'running') await writeAnalysisState(expireAnalysis(existing))
  const guardConfig = await readGuardConfigState()
  if (guardConfig?.status === 'running' && !isGuardConfigExpired(guardConfig)) fail('已有工具义务配置分析正在运行，请等待其完成后再一键解析。', 409)
  if (doc.initialization?.status === 'pending') fail('规则初始化尚未完成，当前范围尚未形成 L0/L1 结构，暂不能一键解析。请先完成初始化或取消自动分类，再使用一键解析。', 409, 'RULE_CONTEXT_NOT_STRUCTURED')
  if (!Array.isArray(doc.rules) || doc.rules.length === 0) fail('当前范围的规则尚未按 L0/L1 结构化，暂不能一键解析。请先导入或手工新增 L0/L1 规则，再使用一键解析。', 409, 'RULE_CONTEXT_NOT_STRUCTURED')
  const scope = currentScope()
  const now = new Date().toISOString()
  let baseline = null
  if (existing?.appliedAt && existing.report && Array.isArray(existing.report.findings)) {
    baseline = {
      analysisId: existing.id,
      revision: existing.revision,
      appliedRevision: existing.appliedRevision ?? null,
      findings: existing.report.findings.map((finding, index) => ({
        ...structuredClone(finding),
        id: analysisFindingId(finding, index),
      })),
    }
  } else if (existing?.baseline) {
    baseline = structuredClone(existing.baseline)
  }
  const state = {
    version: 1,
    id: `analysis-${randomUUID()}`,
    status: 'running',
    revision: Number.isFinite(doc.revision) ? doc.revision : 0,
    startedAt: now,
    scope: scope.kind === 'project'
      ? { kind: 'project', workspacePath: scope.workspacePath, workspaceTitle: scope.workspaceTitle || basename(scope.workspacePath) }
      : { kind: 'global' },
    snapshot: structuredClone(doc),
    report: null,
    ...(baseline ? { baseline } : {}),
  }
  await writeAnalysisState(state)
  try {
    if (typeof ctx?.sessionController?.create !== 'function' || typeof ctx?.sessionController?.prompt !== 'function') {
      throw new Error('sessionController 服务不可用')
    }
    const cwd = scope.kind === 'project' ? scope.workspacePath : dshHome()
    const created = await ctx.sessionController.create({ cwd })
    const sessionId = created?.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') throw new Error('创建规则解析会话未返回 sessionId')
    state.sessionId = sessionId
    internalRuleContextSessions.add(sessionId)
    await writeAnalysisState(state)
    const name = scope.kind === 'project' ? (scope.workspaceTitle || basename(scope.workspacePath)) : '全局'
    try {
      await ctx.sessionController.rename({ sessionId, title: `规则解析 · ${name} · revision ${state.revision}` })
    } catch (error) {
      ctx.logger?.warn?.(`rule-context: 规则解析会话重命名失败：${error?.message ?? error}`)
    }
    await ctx.sessionController.prompt({
      sessionId,
      requestId: `rule-context-analysis-${randomUUID()}`,
      mode: 'queue',
      content: [{ type: 'text', text: buildAnalysisPrompt(state) }],
    }, new AbortController().signal)
    ctx.logger?.info?.(`rule-context: 已创建规则解析会话 ${sessionId}`)
    return state
  } catch (error) {
    state.status = 'failed'
    state.finishedAt = new Date().toISOString()
    state.error = `启动规则解析会话失败：${error?.message ?? error}`
    await writeAnalysisState(state)
    fail(state.error, 503)
  }
}

function cleanAnalysisText(value, label, max = 4000) {
  const text = cleanRequired(value, label)
  if (text.length > max) fail(`${label}过长（最多 ${max} 字）`)
  return text
}

function analysisFindingId(finding, index) {
  return typeof finding?.id === 'string' && finding.id.trim() !== '' ? finding.id.trim() : `F${index + 1}`
}

/** 纯函数：校验分析会话提交的结构化报告。 */
export function normalizeAnalysisReport(state, payload) {
  if (!isRecord(payload)) fail('提交必须是一个对象')
  if (payload.analysisId !== state.id) fail('analysisId 与当前规则解析任务不匹配', 409)
  const summary = cleanAnalysisText(payload.summary, 'summary', 3000)
  if (!Array.isArray(payload.findings)) fail('findings 必须是数组')
  if (payload.findings.length > 100) fail('findings 最多 100 条')
  const knownIds = new Set((state.snapshot?.rules ?? []).map(rule => rule.id))
  const baselineFindings = Array.isArray(state.baseline?.findings) ? state.baseline.findings : []
  const baselineIds = new Set(baselineFindings.map((finding, index) => analysisFindingId(finding, index)))
  const persistingIds = new Set()
  const findings = payload.findings.map((item, index) => {
    if (!isRecord(item)) fail(`findings[${index}] 必须是对象`)
    const kind = String(item.kind ?? '')
    if (!ANALYSIS_KINDS.has(kind)) fail(`findings[${index}].kind 必须是 ${[...ANALYSIS_KINDS].join('、')} 之一`)
    const severity = item.severity === undefined ? 'major' : String(item.severity)
    if (!ANALYSIS_SEVERITIES.has(severity)) fail(`findings[${index}].severity 必须是 ${[...ANALYSIS_SEVERITIES].join('、')} 之一`)
    if (!Array.isArray(item.ruleIds) || item.ruleIds.length === 0) fail(`findings[${index}] 至少需要引用一条规则 id`)
    const ruleIds = [...new Set(item.ruleIds.map(id => String(id)))]
    if (ruleIds.some(id => !knownIds.has(id))) fail(`findings[${index}] 引用了本次快照中不存在的规则 id`)
    const rawPrior = item.priorFindingIds ?? []
    if (!Array.isArray(rawPrior)) fail(`findings[${index}].priorFindingIds 必须是数组`)
    const priorFindingIds = [...new Set(rawPrior.map(id => {
      if (typeof id !== 'string' || id.trim() === '') fail(`findings[${index}].priorFindingIds 只能包含非空字符串`)
      return id.trim()
    }))]
    const unknownPrior = priorFindingIds.filter(id => !baselineIds.has(id))
    if (unknownPrior.length > 0) fail(`findings[${index}].priorFindingIds 引用了不存在的上轮 finding：${unknownPrior.join('、')}`)
    for (const id of priorFindingIds) persistingIds.add(id)
    return {
      id: `F${index + 1}`,
      kind,
      severity,
      ruleIds,
      evidence: cleanAnalysisText(item.evidence, `findings[${index}].evidence`, 4000),
      description: cleanAnalysisText(item.description, `findings[${index}].description`, 4000),
      suggestion: cleanAnalysisText(item.suggestion, `findings[${index}].suggestion`, 4000),
      priorFindingIds,
    }
  })
  const rawUncertainties = payload.uncertainties ?? []
  if (!Array.isArray(rawUncertainties)) fail('uncertainties 必须是数组')
  const uncertainties = rawUncertainties.map((item, index) => cleanAnalysisText(item, `uncertainties[${index}]`, 2000))
  const rawResolved = payload.resolvedFindingIds ?? []
  if (!Array.isArray(rawResolved)) fail('resolvedFindingIds 必须是数组')
  const resolvedFindingIds = [...new Set(rawResolved.map(id => {
    if (typeof id !== 'string' || id.trim() === '') fail('resolvedFindingIds 只能包含非空字符串')
    return id.trim()
  }))]
  const unknownResolved = resolvedFindingIds.filter(id => !baselineIds.has(id))
  if (unknownResolved.length > 0) fail(`resolvedFindingIds 引用了不存在的上轮 finding：${unknownResolved.join('、')}`)
  const overlap = resolvedFindingIds.filter(id => persistingIds.has(id))
  if (overlap.length > 0) fail(`findings[].priorFindingIds 与 resolvedFindingIds 不能引用同一条上轮 finding：${overlap.join('、')}`)
  const missingBaseline = [...baselineIds].filter(id => !persistingIds.has(id) && !resolvedFindingIds.includes(id))
  if (missingBaseline.length > 0) {
    fail(`解析报告未交代上一轮已应用的全部 finding：缺少 ${missingBaseline.join('、')}。仍存在的填入 findings[].priorFindingIds，已解决的填入 resolvedFindingIds`)
  }
  const comparison = baselineFindings.length > 0
    ? {
        previousAnalysisId: state.baseline?.analysisId ?? null,
        previousRevision: state.baseline?.revision ?? null,
        previousCount: baselineFindings.length,
        resolvedCount: resolvedFindingIds.length,
        persistingCount: persistingIds.size,
        newCount: findings.filter(finding => finding.priorFindingIds.length === 0).length,
      }
    : null
  const severityCounts = { blocker: 0, major: 0, minor: 0 }
  for (const finding of findings) severityCounts[finding.severity] += 1
  const l0Chars = l0CharCount(state.snapshot)
  const l0OverBudget = l0Chars > L0_BUDGET
  const actionableCount = severityCounts.blocker + severityCounts.major
  const convergence = {
    status: actionableCount === 0 && !l0OverBudget ? 'converged' : 'needs-work',
    actionableCount,
    l0Chars,
    l0Budget: L0_BUDGET,
    l0OverBudget,
  }
  return {
    summary,
    findings,
    severityCounts,
    convergence,
    uncertainties,
    ...(comparison ? { comparison } : {}),
    submittedAt: new Date().toISOString(),
  }
}

/** 纯函数：校验解析会话提交的结构化优化稿；改动先在快照副本上完整试跑。 */
export function normalizeAnalysisDraft(state, payload) {
  if (!isRecord(payload)) fail('提交必须是一个对象')
  if (payload.analysisId !== state.id) fail('analysisId 与当前规则解析任务不匹配', 409)
  if (state.appliedAt) fail('这份规则解析的优化稿已应用，请重新解析', 409)
  if (state.report?.convergence?.status === 'converged') {
    fail('本轮解析已达收敛条件（没有 blocker/major，且 L0 在预算内），无需继续生成优化稿', 409)
  }
  if (!Array.isArray(payload.changes) || payload.changes.length === 0) fail('changes 必须是非空数组')
  if (payload.changes.length > 50) fail('changes 最多 50 条')
  const summary = cleanOptional(payload.summary, 'summary')
  if (summary.length > 2000) fail('summary 过长（最多 2000 字）')
  const reportFindings = Array.isArray(state.report?.findings) ? state.report.findings : []
  const findingIds = new Set(reportFindings.map((finding, index) => analysisFindingId(finding, index)))
  const actionableFindingIds = new Set(reportFindings.filter(isActionableFinding).map((finding, index) => analysisFindingId(finding, reportFindings.indexOf(finding))))
  let scratch = structuredClone(state.snapshot)
  const changes = []
  const addressedFindingIds = new Set()
  for (const [index, item] of payload.changes.entries()) {
    if (!isRecord(item)) fail(`changes[${index}] 必须是对象`)
    const { reason: rawReason, addresses: rawAddresses, ...action } = item
    const reason = cleanOptional(rawReason, `changes[${index}].reason`)
    if (reason.length > 1000) fail(`changes[${index}].reason 过长（最多 1000 字）`)
    let addresses = []
    if (findingIds.size > 0) {
      if (!Array.isArray(rawAddresses) || rawAddresses.length === 0) {
        fail(`changes[${index}].addresses 必须至少引用一条本次解析的 finding id`)
      }
      addresses = [...new Set(rawAddresses.map(id => {
        if (typeof id !== 'string' || id.trim() === '') fail(`changes[${index}].addresses 只能包含非空字符串`)
        return id.trim()
      }))]
      const unknown = addresses.filter(id => !findingIds.has(id))
      if (unknown.length > 0) fail(`changes[${index}].addresses 引用了不存在的 finding id：${unknown.join('、')}`)
      for (const id of addresses) addressedFindingIds.add(id)
      if (addresses.every(id => !actionableFindingIds.has(id))) {
        fail(`changes[${index}].addresses 只引用了轻微（minor）finding，不应为轻微项生成优化稿`)
      }
    } else if (rawAddresses !== undefined && !Array.isArray(rawAddresses)) {
      fail(`changes[${index}].addresses 必须是数组`)
    }
    try {
      scratch = applyAction(scratch, action)
    } catch (error) {
      fail(`changes[${index}] 无法应用：${error?.message ?? error}`, Number.isInteger(error?.status) ? error.status : 400)
    }
    changes.push({
      ...structuredClone(action),
      ...(addresses.length > 0 ? { addresses } : {}),
      ...(reason ? { reason } : {}),
    })
  }
  const unresolved = []
  if (findingIds.size > 0) {
    const rawUnresolved = payload.unresolved ?? []
    if (!Array.isArray(rawUnresolved)) fail('unresolved 必须是数组')
    for (const [index, item] of rawUnresolved.entries()) {
      if (!isRecord(item)) fail(`unresolved[${index}] 必须是对象`)
      const findingId = typeof item.findingId === 'string' ? item.findingId.trim() : ''
      if (!findingIds.has(findingId)) fail(`unresolved[${index}].findingId 不是本次解析的 finding id：${findingId || '（空）'}`)
      if (addressedFindingIds.has(findingId)) fail(`finding ${findingId} 同时出现在 changes[].addresses 与 unresolved 中`)
      if (unresolved.some(entry => entry.findingId === findingId)) fail(`unresolved 重复引用 finding ${findingId}`)
      unresolved.push({ findingId, reason: cleanRequired(item.reason, `unresolved[${index}].reason`) })
    }
    const missing = [...actionableFindingIds].filter(id => !addressedFindingIds.has(id) && !unresolved.some(entry => entry.findingId === id))
    if (missing.length > 0) {
      fail(`优化稿未覆盖所有 blocker/major finding，未覆盖：${missing.join('、')}。请为每条 blocker/major finding 至少提供一条带 addresses 的改动，或在 unresolved 中说明原因；minor 仅记录，不要求覆盖`)
    }
  }
  const l0Before = l0CharCount(state.snapshot)
  const l0After = l0CharCount(scratch)
  if (l0After > L0_BUDGET) {
    fail(`优化稿应用后 L0 约 ${l0After} 字，超过上限 ${L0_BUDGET} 字（应用前约 ${l0Before} 字，超出 ${l0After - L0_BUDGET} 字）。请用 rule.update 精简、合并，或用 rule.move 将适合的规则降级为 L1 后再提交。`)
  }
  return { summary, changes, unresolved, l0Before, l0After, l0Budget: L0_BUDGET, submittedAt: new Date().toISOString() }
}

/** 纯函数：把已提交的结构化优化稿一次性应用到当前规则。 */
export function applyAnalysisDraft(doc, state) {
  if (!state || state.status !== 'done') fail('当前没有已完成的规则解析报告，请先运行一键解析', 409)
  if (!state.draft || !Array.isArray(state.draft.changes) || state.draft.changes.length === 0) {
    fail('当前解析报告还没有可应用的优化稿，请先在解析会话中生成优化稿', 409)
  }
  if (state.appliedAt) fail('这份规则解析的优化稿已经应用，如需再次调整请重新解析', 409)
  const revision = Number.isFinite(doc.revision) ? doc.revision : 0
  if (state.revision !== revision) fail('规则已变化，解析报告已过期，请重新解析', 409)
  if (JSON.stringify(doc) !== JSON.stringify(state.snapshot)) {
    fail('当前规则与解析时的快照不一致，请重新解析后再应用优化稿', 409)
  }
  let next = structuredClone(doc)
  for (const change of state.draft.changes) next = applyAction(next, change)
  const l0After = l0CharCount(next)
  if (l0After > L0_BUDGET) {
    fail(`优化稿应用后 L0 约 ${l0After} 字，超过上限 ${L0_BUDGET} 字（超出 ${l0After - L0_BUDGET} 字）。请重新解析，并通过精简、合并或降级到 L1 的改动把 L0 压到 ${L0_BUDGET} 字以内。`)
  }
  next.revision = revision + 1
  next.updatedAt = new Date().toISOString()
  return next
}


function buildGuardConfigPrompt(state) {
  const scope = currentScope()
  const lines = [
    '你收到一条由 rule-context 插件发起的「工具义务一键配置」只读分析任务。',
    `分析范围：${analysisScopeLabel()}；规则库 revision ${state.revision}。`,
    `本次配置状态与规则快照保存在：${rulePaths().guardConfig}`,
    '请先用 read 完整读取该 JSON，并且只分析其中的 snapshot。',
    '',
    '目标：为 snapshot 中尚未配置 guard.obligations 的规则，找出可以直接由本插件现有确定性门禁能力表达的硬性工具义务，生成可预览、可一键应用的建议。不要修改规则正文，不要修改任何文件，不要调用任何规则修改工具或写 API。',
    '',
    '可用的义务能力（只能使用以下字段与枚举，禁止发明 detector、validator、工具名或新字段）：',
    '1. checkpoint "before-tool"（工具执行前检查）：',
    '   - trigger: {"tool": "工具名"} 或 {"tool": ["工具A","工具B"]}，可选 argsMatch: {"参数顶层字段": "正则字符串"}；',
    '   - require 可用：{"kind":"tool-called","tool":"工具名","argsMatch":{...},"minCalls":1,"within":"turn"|"before-this-call"}（要求本轮或当前调用前已成功调用过匹配的工具）；{"kind":"args-valid","validator":"askUserQuestionOptions"}（校验即将执行的 ask_user_question 参数：每题除兜底项外 2–4 个选项、首项标「（推荐）」、有 description、有「我再想想 / 其它」兜底项）；',
    '   - onViolation 只能是 "block" 或 "warn"。',
    '2. checkpoint "turn-end"（本轮最终答复后检查）：',
    '   - trigger: {"output":"multiDecisionQuestion"}（保守检测最终答复里是否有多个待拍板问题）或 {"always":true}；',
    '   - require 可用：{"kind":"tool-called","tool":"工具名","argsMatch":{...},"minCalls":1,"within":"turn"}；{"kind":"output-matches","pattern":"正则","flags":"i"}；',
    '   - onViolation 只能是 "steer" 或 "warn"。',
    '3. 每条 obligation 可用字段：id、description、checkpoint、trigger、require、onViolation、message、enabled。',
    '',
    '判断准则（宁缺毋滥，误报比漏报代价更高）：',
    '- 只给规则正文明确要求、且能用上述能力稳定判断的硬性义务生成建议；建议性、可选、纯语义（如“答案要有说服力”）或无法稳定判断的规则不要生成建议。',
    '- 已有 guard.obligations 的规则禁止建议，不要覆盖用户手动配置。没有任何合适规则时 suggestions 传 []，并在 summary 写明原因。',
    '- 不要生成过于宽泛的义务：不要因为规则提到“向用户确认”就给所有最终答复套 turn-end 必调工具或 always；不要把格式校验建议到根本不要求该工具的规则。',
    '- 典型可用示例（仅示意，按原文选择，不要机械复制）：规则明确要求“多问题必须用 ask_user_question 且给选项”→ 可同时建议 turn-end（trigger multiDecisionQuestion，require tool-called ask_user_question，onViolation steer）与 before-tool（trigger ask_user_question，require args-valid askUserQuestionOptions，onViolation block）；规则明确要求“调用 A 前必须成功调用 B”→ before-tool trigger A，require tool-called B，within before-this-call，onViolation block。',
    '- 每条建议的 obligations 要精确对应规则原文；不要为了“看起来完整”叠加不相关义务。',
    '',
    '提交格式：完成后必须调用工具 rule_context_guard_config_submit，结构：',
    `{"analysisId":"${state.id}","summary":"不超过 400 字的说明","suggestions":[{"ruleId":"rule-...","evidence":"规则原文中的直接依据","reason":"为什么这样配置","obligations":[{"id":"auto-...","checkpoint":"before-tool","trigger":{"tool":"ask_user_question"},"require":[{"kind":"args-valid","validator":"askUserQuestionOptions"}],"onViolation":"block","message":"向用户提问时必须给出合规选项。"}]}]}`,
    'evidence 必须引用规则原文；每个规则最多一条建议，每条建议 obligations 最多 5 项。所有 obligation 提交时会经过现有 normalize 校验，不合法的字段会导致提交失败。',
    '只把建议提交到规则管理页预览；不要直接应用，也不要调用任何规则修改工具或写 API。',
  ]
  if (scope.kind === 'project') lines.splice(3, 0, `工作区：${scope.workspaceTitle || basename(scope.workspacePath)}（${scope.workspacePath}）`)
  return lines.join('\n')
}

async function startGuardConfig(ctx, doc) {
  const existing = await readGuardConfigState()
  if (existing?.status === 'running' && !isGuardConfigExpired(existing)) fail('已有一个工具义务配置分析正在运行，请等待其完成。', 409)
  if (existing?.status === 'running') await writeGuardConfigState(expireGuardConfig(existing))
  const analysis = await readAnalysisState()
  if (analysis?.status === 'running' && !isAnalysisExpired(analysis)) fail('已有规则解析任务正在运行，请等待其完成后再配置工具义务。', 409)
  if (doc.initialization?.status === 'pending') fail('规则初始化尚未完成，当前范围还没有结构化的 L0/L1 规则，暂不能一键配置工具义务。请先完成初始化或取消自动分类。', 409, 'RULE_CONTEXT_NOT_STRUCTURED')
  if (!Array.isArray(doc.rules) || doc.rules.length === 0) fail('当前范围的规则尚未按 L0/L1 结构化，暂不能一键配置工具义务。请先导入或手工新增 L0/L1 规则。', 409, 'RULE_CONTEXT_NOT_STRUCTURED')
  if (!doc.rules.some(rule => !(Array.isArray(rule?.guard?.obligations) && rule.guard.obligations.length > 0))) {
    fail('当前范围的所有规则都已有 guard.obligations，无需重复一键配置。', 409, 'RULE_CONTEXT_GUARD_CONFIG_ALREADY_SET')
  }
  const scope = currentScope()
  const now = new Date().toISOString()
  const state = {
    version: 1,
    id: `guard-config-${randomUUID()}`,
    status: 'running',
    revision: Number.isFinite(doc.revision) ? doc.revision : 0,
    startedAt: now,
    scope: scope.kind === 'project'
      ? { kind: 'project', workspacePath: scope.workspacePath, workspaceTitle: scope.workspaceTitle || basename(scope.workspacePath) }
      : { kind: 'global' },
    snapshot: structuredClone(doc),
    summary: null,
    suggestions: [],
  }
  await writeGuardConfigState(state)
  try {
    if (typeof ctx?.sessionController?.create !== 'function' || typeof ctx?.sessionController?.prompt !== 'function') {
      throw new Error('sessionController 服务不可用')
    }
    const cwd = scope.kind === 'project' ? scope.workspacePath : dshHome()
    const created = await ctx.sessionController.create({ cwd })
    const sessionId = created?.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') throw new Error('创建工具义务配置会话未返回 sessionId')
    state.sessionId = sessionId
    internalRuleContextSessions.add(sessionId)
    await writeGuardConfigState(state)
    const name = scope.kind === 'project' ? (scope.workspaceTitle || basename(scope.workspacePath)) : '全局'
    try {
      await ctx.sessionController.rename({ sessionId, title: `工具义务配置 · ${name} · revision ${state.revision}` })
    } catch (error) {
      ctx.logger?.warn?.(`rule-context: 工具义务配置会话重命名失败：${error?.message ?? error}`)
    }
    await ctx.sessionController.prompt({
      sessionId,
      requestId: `rule-context-guard-config-${randomUUID()}`,
      mode: 'queue',
      content: [{ type: 'text', text: buildGuardConfigPrompt(state) }],
    }, new AbortController().signal)
    ctx.logger?.info?.(`rule-context: 已创建工具义务配置会话 ${sessionId}`)
    return state
  } catch (error) {
    state.status = 'failed'
    state.finishedAt = new Date().toISOString()
    state.error = `启动工具义务配置分析失败：${error?.message ?? error}`
    await writeGuardConfigState(state)
    fail(state.error, 503)
  }
}

/** 校验工具义务配置分析会话提交的批量建议。 */
export function normalizeGuardConfigSubmission(state, payload) {
  if (!isRecord(payload)) fail('提交必须是一个对象')
  if (payload.analysisId !== state.id) fail('analysisId 与当前工具义务配置任务不匹配', 409)
  if (!Array.isArray(payload.suggestions)) fail('suggestions 必须是数组')
  if (payload.suggestions.length > 30) fail('suggestions 最多 30 条')
  const summary = cleanOptional(payload.summary, 'summary')
  if (summary.length === 0) fail('summary 不能为空')
  if (summary.length > 1000) fail('summary 过长（最多 1000 字）')
  const rules = Array.isArray(state.snapshot?.rules) ? state.snapshot.rules : []
  const byId = new Map(rules.map(rule => [rule.id, rule]))
  const seen = new Set()
  const suggestions = []
  for (const [index, item] of payload.suggestions.entries()) {
    const path = `suggestions[${index}]`
    if (!isRecord(item)) fail(`${path} 必须是对象`)
    const allowed = new Set(['ruleId', 'evidence', 'reason', 'obligations'])
    for (const key of Object.keys(item)) if (!allowed.has(key)) fail(`${path}.${key} 不是支持的字段`)
    const ruleId = typeof item.ruleId === 'string' ? item.ruleId.trim() : ''
    const rule = byId.get(ruleId)
    if (!rule) fail(`${path}.ruleId 不是快照中的规则：${ruleId || '（空）'}`)
    if (seen.has(ruleId)) fail(`${path}.ruleId 重复：${ruleId}`)
    seen.add(ruleId)
    if (Array.isArray(rule?.guard?.obligations) && rule.guard.obligations.length > 0) {
      fail(`规则「${rule.title}」已有 guard.obligations，不能覆盖已有配置；请不要为它生成建议`)
    }
    const evidence = cleanRequired(item.evidence, `${path}.evidence`)
    const reason = cleanRequired(item.reason, `${path}.reason`)
    if (evidence.length > 1000) fail(`${path}.evidence 过长（最多 1000 字）`)
    if (reason.length > 1000) fail(`${path}.reason 过长（最多 1000 字）`)
    if (!Array.isArray(item.obligations) || item.obligations.length === 0) fail(`${path}.obligations 必须是非空数组`)
    if (item.obligations.length > 5) fail(`${path}.obligations 最多 5 项`)
    const obligations = normalizeGuardObligations(item.obligations, `${path}.obligations`)
    suggestions.push({
      ruleId,
      ruleNumber: rule.number,
      ruleTitle: rule.title,
      evidence,
      reason,
      obligations,
    })
  }
  return { summary, suggestions, submittedAt: new Date().toISOString() }
}

/** 纯函数：把已完成的一键配置建议应用到快照对应的规则，保留已有 guard 配置。 */
export function applyGuardConfig(doc, state) {
  if (!state || state.status !== 'done') fail('当前没有已完成的工具义务配置建议，请先点击「一键配置工具义务」', 409)
  if (!Array.isArray(state.suggestions) || state.suggestions.length === 0) fail('当前没有可应用的规则义务建议', 409)
  if (state.appliedAt) fail('这份工具义务配置建议已经应用，如需再次配置请重新点击「一键配置工具义务」', 409)
  const revision = Number.isFinite(doc.revision) ? doc.revision : 0
  if (state.revision !== revision) fail('规则已变化，工具义务配置建议已过期，请重新点击「一键配置工具义务」', 409)
  if (JSON.stringify(doc) !== JSON.stringify(state.snapshot)) fail('当前规则与配置时的快照不一致，请重新点击「一键配置工具义务」', 409)
  const next = structuredClone(doc)
  const now = new Date().toISOString()
  for (const suggestion of state.suggestions) {
    const index = next.rules.findIndex(rule => rule.id === suggestion.ruleId)
    if (index < 0) fail(`未找到建议对应的规则：${suggestion.ruleId}`, 409)
    const existing = next.rules[index].guard
    if (Array.isArray(existing?.obligations) && existing.obligations.length > 0) {
      fail(`规则「${next.rules[index].title}」已有 guard.obligations，不能覆盖已有配置`, 409)
    }
    const guard = normalizeRuleGuard({ ...(existing ?? {}), obligations: suggestion.obligations })
    if (!guard) fail(`规则「${next.rules[index].title}」的义务配置无效`, 400)
    next.rules[index].guard = guard
    next.rules[index].updatedAt = now
  }
  next.revision = revision + 1
  next.updatedAt = now
  return next
}
/** 找到当前工具调用会话对应的解析状态（全局或项目级），避免误读全局状态。 */
async function findAnalysisForExec(exec) {
  const sessionId = exec?.agent?.id
  const globalState = await readAnalysisState()
  if (globalState && (!sessionId || !globalState.sessionId || globalState.sessionId === sessionId)) {
    return { state: globalState, scope: GLOBAL_SCOPE }
  }
  const cwd = exec?.agent?.session?.header?.cwd
  if (cwd) {
    const workspace = workspaceForCwd(cwd, await listWorkspaces(hostContext))
    if (workspace) {
      const scope = { kind: 'project', workspacePath: workspace.path, workspaceTitle: workspace.title }
      const state = await scopeStorage.run(scope, readAnalysisState)
      if (state && (!sessionId || !state.sessionId || state.sessionId === sessionId)) return { state, scope }
    }
  }
  if (globalState) return { state: globalState, scope: GLOBAL_SCOPE }
  return null
}

/** 找到当前工具调用会话对应的工具义务配置状态（全局或项目级）。 */
async function findGuardConfigForExec(exec) {
  const sessionId = exec?.agent?.id
  const globalState = await readGuardConfigState()
  if (globalState && (!sessionId || !globalState.sessionId || globalState.sessionId === sessionId)) {
    return { state: globalState, scope: GLOBAL_SCOPE }
  }
  const cwd = exec?.agent?.session?.header?.cwd
  if (cwd) {
    const workspace = workspaceForCwd(cwd, await listWorkspaces(hostContext))
    if (workspace) {
      const scope = { kind: 'project', workspacePath: workspace.path, workspaceTitle: workspace.title }
      const state = await scopeStorage.run(scope, readGuardConfigState)
      if (state && (!sessionId || !state.sessionId || state.sessionId === sessionId)) return { state, scope }
    }
  }
  if (globalState) return { state: globalState, scope: GLOBAL_SCOPE }
  return null
}

export function createGuardConfigSubmitTool() {
  return {
    name: 'rule_context_guard_config_submit',
    description: '提交 rule-context 一键配置工具义务的结构化建议。只能由本次工具义务配置会话调用；提交前必须完整读取状态文件中的 snapshot。只保存建议供用户预览，不直接修改规则。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        analysisId: { type: 'string' },
        summary: { type: 'string' },
        suggestions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ruleId: { type: 'string' },
              evidence: { type: 'string' },
              reason: { type: 'string' },
              obligations: { type: 'array', items: { type: 'object', additionalProperties: true } },
            },
            required: ['ruleId', 'evidence', 'reason', 'obligations'],
          },
        },
      },
      required: ['analysisId', 'summary', 'suggestions'],
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value ?? '') }]
      },
    },
    async execute(args, exec) {
      const found = await findGuardConfigForExec(exec)
      if (!found) fail('当前没有工具义务配置任务', 404)
      const { state, scope } = found
      if (state.status !== 'running') fail('当前没有进行中的工具义务配置任务', 409)
      const sessionId = exec?.agent?.id
      if (state.sessionId && sessionId && state.sessionId !== sessionId) fail('不能由其他会话提交此工具义务配置建议', 403)
      const result = normalizeGuardConfigSubmission(state, args)
      state.status = 'done'
      state.summary = result.summary
      state.suggestions = result.suggestions
      state.finishedAt = new Date().toISOString()
      await scopeStorage.run(scope, () => writeGuardConfigState(state))
      return `工具义务配置建议已保存：共 ${result.suggestions.length} 条规则。规则管理页可预览并应用。`
    },
  }
}

export function createAnalysisSubmitTool() {
  return {
    name: 'rule_context_analysis_submit',
    description: '提交 rule-context 一键解析的结构化分析报告。只能由本次解析会话调用；提交前必须已完整读取状态文件中的 snapshot。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        analysisId: { type: 'string' },
        summary: { type: 'string' },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', enum: [...ANALYSIS_KINDS] },
              severity: { type: 'string', enum: [...ANALYSIS_SEVERITIES], description: 'blocker 必须本轮修复；major 应当修复；minor 仅记录，不进入优化稿。' },
              ruleIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
              evidence: { type: 'string' },
              description: { type: 'string' },
              suggestion: { type: 'string' },
              priorFindingIds: { type: 'array', items: { type: 'string' }, description: '上一轮已应用报告中仍存在的 finding id；新问题传 []。' },
            },
            required: ['kind', 'severity', 'ruleIds', 'evidence', 'description', 'suggestion'],
          },
        },
        resolvedFindingIds: { type: 'array', items: { type: 'string' }, description: '已确认不再存在的上一轮 finding id。' },
        uncertainties: { type: 'array', items: { type: 'string' } },
      },
      required: ['analysisId', 'summary', 'findings'],
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value ?? '') }]
      },
    },
    async execute(args, exec) {
      const found = await findAnalysisForExec(exec)
      if (!found) fail('当前没有规则解析任务', 404)
      const { state, scope } = found
      if (state.status !== 'running') fail('当前没有进行中的规则解析任务', 409)
      const sessionId = exec?.agent?.id
      if (state.sessionId && sessionId && state.sessionId !== sessionId) fail('不能由其他会话提交此规则解析报告', 403)
      const report = normalizeAnalysisReport(state, args)
      state.status = 'done'
      state.report = report
      state.finishedAt = new Date().toISOString()
      await scopeStorage.run(scope, () => writeAnalysisState(state))
      return `规则解析报告已保存：共 ${report.findings.length} 条发现。规则管理页可查看详情。`
    },
  }
}

export function createAnalysisDraftSubmitTool() {
  return {
    name: 'rule_context_analysis_draft_submit',
    description: '提交 rule-context 一键解析的结构化优化稿（可应用的改动清单）。只能在解析报告完成后由原解析会话调用；只保存草稿，不直接修改规则，用户可在规则管理页预览并确认应用。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        analysisId: { type: 'string' },
        summary: { type: 'string' },
        changes: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              action: { type: 'string', enum: ['category.add', 'category.update', 'category.delete', 'rule.add', 'rule.update', 'rule.delete', 'rule.move'] },
              id: { type: 'string' },
              name: { type: 'string' },
              description: { type: 'string' },
              examples: { type: 'string' },
              title: { type: 'string' },
              content: { type: 'string' },
              level: { type: 'string', enum: ['L0', 'L1'] },
              categoryId: { type: 'string' },
              guard: {
                type: 'object',
                properties: {
                  confirmBefore: { type: 'array', items: { type: 'string', enum: ['edit', 'build'] } },
                },
                required: ['confirmBefore'],
              },
              addresses: { type: 'array', items: { type: 'string' }, description: '本改动所解决的 report.findings[].id；每条 finding 必须被至少一条 changes[].addresses 覆盖，或列入 unresolved。' },
              reason: { type: 'string' },
            },
            required: ['action'],
          },
        },
        unresolved: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              findingId: { type: 'string' },
              reason: { type: 'string' },
            },
            required: ['findingId', 'reason'],
          },
        },
      },
      required: ['analysisId', 'summary', 'changes'],
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value ?? '') }]
      },
    },
    async execute(args, exec) {
      const found = await findAnalysisForExec(exec)
      if (!found) fail('当前没有规则解析任务', 404)
      const { state, scope } = found
      const sessionId = exec?.agent?.id
      if (state.sessionId && sessionId && state.sessionId !== sessionId) fail('不能由其他会话提交此规则解析优化稿', 403)
      if (state.status !== 'done') fail('规则解析报告尚未提交，不能提交优化稿', 409)
      state.draft = normalizeAnalysisDraft(state, args)
      state.draftSubmittedAt = state.draft.submittedAt
      await scopeStorage.run(scope, () => writeAnalysisState(state))
      return `规则优化稿已保存：共 ${state.draft.changes.length} 项可应用改动。请在规则管理页预览后确认应用。`
    },
  }
}

async function requestAnalysisDraft(ctx, doc) {
  const state = await readAnalysisState()
  if (!state || state.status !== 'done' || !state.report) fail('当前没有已完成的规则解析报告，请先运行一键解析', 409)
  if (state.revision !== (Number.isFinite(doc.revision) ? doc.revision : 0)) fail('规则已变化，解析报告已过期，请重新解析', 409)
  if (state.draftAt) return state
  if (state.report?.convergence?.status === 'converged') {
    fail('本轮解析已达收敛条件（没有 blocker/major，且 L0 在预算内），无需继续生成优化稿', 409)
  }
  if (draftRequestsInFlight.has(state.id)) fail('优化稿请求已发出，请等待原解析会话生成，不要重复点击', 409)
  if (typeof state.sessionId !== 'string' || state.sessionId === '') fail('原规则解析会话不存在，无法生成优化稿，请重新解析', 409)
  if (typeof ctx?.sessionController?.prompt !== 'function') fail('sessionController 服务不可用', 503)
  const persisting = (Array.isArray(state.report.findings) ? state.report.findings : [])
    .filter((finding, index) => isActionableFinding(finding) && Array.isArray(finding.priorFindingIds) && finding.priorFindingIds.length > 0)
    .map((finding) => analysisFindingId(finding, state.report.findings.indexOf(finding)))
  const l0Chars = l0CharCount(state.snapshot)
  const promptText = [
    '请基于你刚才的规则解析报告，给出一份可直接应用的规则优化稿，并调用工具 rule_context_analysis_draft_submit 提交结构化改动。',
    `分析状态文件：${rulePaths().analysis}（里面包含 snapshot 与 report）。`,
    '只展示建议并提交草稿，不要写文件，也不要修改任何规则；用户在规则管理页预览并确认后才会应用。',
    '只处理 severity 为 blocker 或 major 的 finding。minor 仅作为观察记录，不要为 minor 单独生成 change，也不要为了消除 minor 重写规则；blocker/major 才必须被 changes[].addresses 覆盖或放入 unresolved。',
    '最小必要改动：只改 finding 直接涉及的句子或规则，保留无关原文、结构和措辞；不要顺手全量重写、润色、扩写或重构，不要借优化扩张约束或新增/提升 L0。若无法在不扩大改动的前提下安全修复，放入 unresolved；不要为了满足 finding 覆盖而做无关调整。',
    `【L0 预算硬限制】当前 L0 约 ${l0Chars} 字 / 上限 ${L0_BUDGET} 字。优化稿应用后的 L0 不得超过 ${L0_BUDGET} 字，服务端会按全部改动后的文档重新计算并拒绝超限的优化稿。`
      + (l0Chars > L0_BUDGET
        ? `当前已超出 ${l0Chars - L0_BUDGET} 字：本轮必须用 rule.update 精简/合并或 rule.move 降级到合适的 L1 分类等改动，把 L0 压回 ${L0_BUDGET} 字以内，不能只继续扩写 L0。`
        : '若需要新增或扩写 L0，必须同时在优化稿中给出等量或更多的精简、合并或降级改动。'),
    '请在对话中给出：按 finding 逐条说明的修改理由、需要修改的规则（用规则编号和标题标识）、以及必要的改动差异；不要只展示大段重写后的全文。',
    '同时调用 rule_context_analysis_draft_submit：{"analysisId":"' + state.id + '","summary":"优化稿的简短说明","changes":[{"action":"rule.update","id":"rule-...","title":"...","content":"...","addresses":["F1"],"reason":"..."}],"unresolved":[]}。',
    'changes 支持与设置页相同的 action：rule.update / rule.move / rule.delete / rule.add / category.add / category.update / category.delete；每条可带 reason。只能引用快照中真实存在的 id，不得编造 id。',
    '每条 change 必须带 addresses 数组，值为它实际解决的 report.findings[].id（可多个）；finding id 取 report.findings[].id，旧报告没有 id 时按顺序为 F1、F2…。每条 blocker/major finding 必须至少被一个 changes[].addresses 覆盖，或放入 unresolved: [{"findingId":"F1","reason":"具体原因"}]；minor 仅记录，无需覆盖。没有解释的遗漏会被服务端拒绝；不要伪造已解决。',
    ...(persisting.length > 0 ? [`本报告中的 ${persisting.join('、')} 是上一轮已应用后仍存在的 blocker/major 问题（priorFindingIds 非空）。请针对这些残留问题重新设计最小修复，不能重复上一轮无效的同义改写，并同时覆盖本轮新增的 blocker/major finding。`] : []),
    '对于 robustness finding：在不改变原意的前提下，只改模糊条件、例外边界、确认/停止条件相关的句子；如适合，可同时给 rule.update/rule.add 增加 guard: {"confirmBefore":["edit","build"]} 来表达执行门禁。若原规则已有 guard.obligations，必须原样保留，不要用只含 confirmBefore 的 guard 覆盖它。不要针对某个局部事故硬编码规则，保持通用可复用。',
    '对于 generalization finding：仅当提炼明显减少重复且不会丢失业务细节时才处理；单条 L1 整条都是通用规则时用 rule.move（level:"L0"）提升，从多条 L1 提炼共用规则时用 rule.add（level:"L0"）并最小化精简来源 L1 的已提取表述（原分类专属部分必须保留）。避免把通用提炼做成新一轮扩写。',
    '没有可安全应用的改动时请不要调用该工具，只用文字说明。',
  ].join('\n')
  draftRequestsInFlight.add(state.id)
  try {
    await ctx.sessionController.prompt({
      sessionId: state.sessionId,
      requestId: `rule-context-analysis-draft-${randomUUID()}`,
      mode: 'queue',
      content: [{ type: 'text', text: promptText }],
    }, new AbortController().signal)
  } finally {
    draftRequestsInFlight.delete(state.id)
  }
  state.draftAt = new Date().toISOString()
  await writeAnalysisState(state)
  return state
}

async function syncAgents(doc, ctx) {
  const { agents } = rulePaths()
  let current = null
  try {
    current = await readFile(agents, 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const generated = compileAgents(doc)
  if (current !== null && current !== generated) {
    const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
    const backup = join(dshHome(), 'rules', 'backup', `AGENTS-external-${stamp}.md`)
    await writeAtomic(backup, current)
    ctx?.logger?.warn?.(`rule-context: 检测到 AGENTS.md 被外部修改，已备份到 ${backup} 并重建`)
  }
  if (current !== generated) await writeAtomic(agents, generated)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(fail('请求体过大', 413))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw.trim() === '' ? {} : JSON.parse(raw))
      } catch (error) {
        reject(fail(`请求体不是有效 JSON：${error?.message ?? error}`, 400))
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, payload) {
  if (res.headersSent) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(payload))
}

function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

function normalizeWorkspaceRecord(raw, id) {
  const path = normalizeWorkspacePath(raw?.path)
  if (!path) return null
  return {
    id: raw?.id ?? id ?? null,
    path,
    title: String(raw?.title || basename(path)),
    sessions: Array.isArray(raw?.sessionIds) ? raw.sessionIds.length : 0,
  }
}

/** 工作区列表来自宿主 registry；宿主未挂载可选服务时，用其落盘的 workspace store 兜底。 */
async function listWorkspaces(ctx) {
  const found = new Map()
  try {
    const listed = typeof ctx?.workspaceRegistry?.list === 'function' ? await ctx.workspaceRegistry.list() : []
    for (const raw of Array.isArray(listed) ? listed : []) {
      const item = normalizeWorkspaceRecord(raw)
      if (item) found.set(item.path.toLowerCase(), item)
    }
  } catch { /* 无 registry 时读 storage 兜底 */ }
  if (found.size === 0) {
    try {
      const raw = JSON.parse(await readFile(join(dshHome(), 'storages', 'workspace.json'), 'utf8'))
      const table = raw?.tables?.workspaces
      if (isRecord(table)) {
        for (const [id, entry] of Object.entries(table)) {
          const item = normalizeWorkspaceRecord(entry, id)
          if (item) found.set(item.path.toLowerCase(), item)
        }
      }
    } catch { /* 没有工作区也只是空列表 */ }
  }
  return [...found.values()].sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN') || a.path.localeCompare(b.path))
}

function workspaceForCwd(cwd, workspaces) {
  const current = normalizeWorkspacePath(cwd).toLowerCase()
  if (!current) return null
  let best = null
  for (const workspace of workspaces) {
    const root = normalizeWorkspacePath(workspace.path).toLowerCase()
    if (!root) continue
    if (current === root || current.startsWith(root.endsWith('/') ? root : `${root}/`)) {
      if (!best || root.length > normalizeWorkspacePath(best.path).length) best = workspace
    }
  }
  return best
}

async function resolveProjectScope(cwd, ctx) {
  const workspace = workspaceForCwd(cwd, await listWorkspaces(ctx))
  return workspace
    ? { kind: 'project', workspacePath: workspace.path, workspaceTitle: workspace.title }
    : null
}

function projectReminderText(doc, scope) {
  return [
    '<system-reminder>',
    `项目级规则底座（项目：${scope.workspaceTitle || basename(scope.workspacePath)}；工作区：${scope.workspacePath}）：以下 L0 规则与分类路由由 rule-context 从项目级规则库自动注入，本会话需遵守。`,
    '',
    compileAgents(doc),
    '</system-reminder>',
  ].join('\n')
}

function projectUserMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'rule-context', form: 'snapshot', sections: [{ name: '项目级 L0 规则底座', text }] },
  }
}

async function scanInstructionCandidates(workspacePath, limit = 200) {
  const root = normalizeWorkspacePath(workspacePath)
  const found = []
  async function visit(directory) {
    if (found.length >= limit) return
    let entries
    try { entries = await readdir(directory, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (found.length >= limit) return
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) await visit(absolute)
      } else if (entry.isFile() && INSTRUCTION_FILES.has(entry.name)) {
        try {
          const info = await stat(absolute)
          found.push({
            absolute,
            relative: relative(root, absolute).replaceAll('\\', '/'),
            size: info.size,
          })
        } catch { /* 文件可能刚好被移除 */ }
      }
    }
  }
  await visit(root)
  return found.sort((a, b) => a.relative.length - b.relative.length || a.relative.localeCompare(b.relative))
}

function scopeFromUrl(rawUrl) {
  let url
  try { url = new URL(rawUrl ?? '/', 'http://localhost') } catch { return GLOBAL_SCOPE }
  if (url.searchParams.get('scope') !== 'project') return GLOBAL_SCOPE
  const workspacePath = normalizeWorkspacePath(url.searchParams.get('workspace') ?? '')
  if (!workspacePath) fail('缺少 workspace 参数')
  return { kind: 'project', workspacePath, workspaceTitle: url.searchParams.get('title') || '' }
}

/** 把已读取的项目指令文件转成 L0 规则块；不改写项目里的原文件。 */
function applyProjectImport(doc, imported) {
  const next = structuredClone(doc)
  if (!Array.isArray(next.rules)) next.rules = []
  if (!Array.isArray(next.categories)) next.categories = []
  const known = new Set(Array.isArray(next.sources) ? next.sources : [])
  const now = new Date().toISOString()
  let number = Number.isInteger(next.nextNumber)
    ? next.nextNumber
    : Math.max(0, ...next.rules.map(rule => Number(rule.number) || 0)) + 1
  for (const file of imported) {
    if (known.has(file.relative)) continue
    const blocks = splitLegacyRules(file.content)
    for (const block of blocks) {
      next.rules.push({
        id: `rule-${randomUUID()}`,
        number,
        title: `${file.relative} · ${block.title}`,
        content: block.content,
        level: 'L0',
        categoryId: null,
        sourceFile: file.relative,
        createdAt: now,
        updatedAt: now,
      })
      number += 1
    }
    known.add(file.relative)
  }
  next.sources = [...known]
  next.nextNumber = number
  next.revision = (Number.isFinite(next.revision) ? next.revision : 0) + 1
  next.updatedAt = now
  return next
}

async function handleRequest(ctx, req, res) {
  try {
    const admission = ctx.connection.admit(req)
    if (admission?.rejection !== undefined) {
      res.statusCode = admission.rejection
      res.end()
      return
    }
    const scope = scopeFromUrl(req.url)
    return await scopeStorage.run(scope, () => handleRequestScoped(ctx, req, res))
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500
    if (!res.headersSent) sendJson(res, status, { error: error?.message ?? '服务器内部错误' })
  }
}

async function handleRequestScoped(ctx, req, res) {
  try {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '跨源请求被拒绝' })
    if (req.method === 'GET') {
      let doc = await readStore()
      if (isInitializationStale(doc)) {
        const before = doc
        doc = expireInitialization(doc)
        await recordHistory(before, { action: 'initialization.timeout' }, summarizeAction({ action: 'initialization.timeout' }, before))
        await saveStore(doc)
      }
      let analysis = await readAnalysisState()
      if (isAnalysisExpired(analysis)) {
        analysis = expireAnalysis(analysis)
        await writeAnalysisState(analysis)
      }
      let guardConfig = await readGuardConfigState()
      if (isGuardConfigExpired(guardConfig)) {
        guardConfig = expireGuardConfig(guardConfig)
        await writeGuardConfigState(guardConfig)
      }
      const paths = rulePaths()
      const scopedWorkspaces = currentScope().kind === 'project'
        ? undefined
        : await listWorkspaces(ctx)
      const candidates = currentScope().kind === 'project'
        ? await scanInstructionCandidates(currentScope().workspacePath)
        : undefined
      return sendJson(res, 200, {
        document: doc,
        paths: { data: paths.data, agents: paths.agents },
        history: await readHistory(),
        scope: currentScope(),
        analysis: analysisPublic(analysis),
        guardConfig: guardConfigPublic(guardConfig),
        quickCheck: quickCheck(doc),
        ...(scopedWorkspaces ? { workspaces: scopedWorkspaces } : {}),
        ...(candidates ? { candidates } : {}),
      })
    }
    if (req.method === 'POST') {
      const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
      if (!contentType.startsWith('application/json')) return sendJson(res, 415, { error: 'Content-Type 必须为 application/json' })
      const action = await readJsonBody(req)
      const current = await readStore()
      let next
      let importPreview
      if (action?.action === 'analysis.start') {
        assertExpectedRevision(current, action.expectedRevision)
        await startAnalysis(ctx, current)
        next = current
      } else if (action?.action === 'analysis.draft') {
        assertExpectedRevision(current, action.expectedRevision)
        await requestAnalysisDraft(ctx, current)
        next = current
      } else if (action?.action === 'analysis.apply') {
        assertExpectedRevision(current, action.expectedRevision)
        const analysisState = await readAnalysisState()
        if (!analysisState) fail('当前没有规则解析任务', 404)
        next = applyAnalysisDraft(current, analysisState)
        await recordHistory(current, action, `应用规则解析优化稿（${analysisState.draft.changes.length} 项改动）`)
        await saveStore(next)
        analysisState.appliedAt = new Date().toISOString()
        analysisState.appliedRevision = next.revision
        await writeAnalysisState(analysisState)
      } else if (action?.action === 'guardConfig.start') {
        assertExpectedRevision(current, action.expectedRevision)
        await startGuardConfig(ctx, current)
        next = current
      } else if (action?.action === 'guardConfig.apply') {
        assertExpectedRevision(current, action.expectedRevision)
        const guardConfigState = await readGuardConfigState()
        if (!guardConfigState) fail('当前没有工具义务配置任务', 404)
        next = applyGuardConfig(current, guardConfigState)
        await recordHistory(current, action, `应用工具义务配置建议（${guardConfigState.suggestions.length} 条规则）`)
        await saveStore(next)
        guardConfigState.appliedAt = new Date().toISOString()
        guardConfigState.appliedRevision = next.revision
        await writeGuardConfigState(guardConfigState)
      } else if (action?.action === 'history.restore') {
        assertExpectedRevision(current, action.expectedRevision)
        if (typeof action.id !== 'string' || action.id.trim() === '') fail('缺少历史记录 id')
        const history = await readHistoryFile()
        const entry = history.entries.find(item => item.id === action.id)
        if (!entry) fail('未找到该历史版本', 404)
        next = restoreHistoryEntry(current, entry)
        await recordHistory(current, action, `恢复到修订 ${entry.revision}：${entry.summary || entry.action || ''}`)
        await saveStore(next)
      } else if (action?.action === 'initialization.retry') {
        assertExpectedRevision(current, action.expectedRevision)
        if (!current.initialization) fail('当前没有可重试的规则初始化', 409)
        if (current.initialization.status === 'done') fail('规则初始化已完成，无需重试', 409)
        const state = await readInitState()
        if (!state || !Array.isArray(state.blocks) || state.blocks.length === 0) {
          fail('没有可用于重试的待分类规则块；请检查 rules/.initialization.json，或手工分级分类', 409)
        }
        next = retryInitialization(current)
        await recordHistory(current, action, summarizeAction(action, current))
        await saveStore(next)
        state.startedAt = next.initialization.startedAt
        state.baseRevision = next.revision
        delete state.sessionId
        await writeAtomic(rulePaths().initState, JsonText(state))
        if (hostContext) await startClassificationSession(state, hostContext)
        next = await readStore()
      } else if (action?.action === 'initialization.cancel') {
        assertExpectedRevision(current, action.expectedRevision)
        if (current.initialization?.status !== 'pending') fail('当前没有进行中的自动分类初始化', 409)
        next = cancelInitialization(current)
        await recordHistory(current, action, summarizeAction(action, current))
        await saveStore(next)
      } else if (action?.action === 'rule.import') {
        assertExpectedRevision(current, action.expectedRevision)
        if (current.initialization?.status === 'pending') fail('规则初始化尚未完成，暂时不能导入规则', 409)
        next = applyRuleImport(current, action.data, action.mode)
        await recordHistory(current, action, `导入规则文件（${action.mode === 'merge' ? '合并追加' : '整库替换'}）`)
        await saveStore(next)
      } else if (action?.action === 'rule.import.preview') {
        if (typeof action.text !== 'string') fail('缺少待解析的导入文件文本')
        if (typeof action.fileName !== 'string' || action.fileName.trim() === '') fail('缺少导入文件名')
        importPreview = parseRuleImportFile({ fileName: action.fileName, text: action.text, categories: current.categories })
        next = current
      } else if (action?.action === 'project.import.preview') {
        if (currentScope().kind !== 'project') fail('项目级候选文件只能在项目级作用域导入', 400)
        const candidates = await scanInstructionCandidates(currentScope().workspacePath)
        const picked = Array.isArray(action.files) && action.files.length > 0
          ? new Set(action.files.map(item => String(item).replaceAll('\\', '/')))
          : null
        const alreadyImported = new Set(Array.isArray(current.sources) ? current.sources : [])
        const selected = (picked ? candidates.filter(item => picked.has(item.relative)) : candidates)
          .filter(item => !alreadyImported.has(item.relative))
        if (selected.length === 0) fail('所选的候选文件已经导入或不存在', 404)
        const files = []
        for (const item of selected) {
          try { files.push({ relative: item.relative, content: await readFile(item.absolute, 'utf8') }) } catch { /* 跳过已不可读文件 */ }
        }
        if (files.length === 0) fail('没有读取到可导入的项目级指令文件', 404)
        importPreview = buildProjectImportPreview({ files, categories: current.categories })
        next = current
      } else if (action?.action === 'project.import') {
        if (currentScope().kind !== 'project') fail('项目级候选文件只能在项目级作用域导入', 400)
        assertExpectedRevision(current, action.expectedRevision)
        const candidates = await scanInstructionCandidates(currentScope().workspacePath)
        const picked = Array.isArray(action.files) && action.files.length > 0
          ? new Set(action.files.map(item => String(item).replaceAll('\\', '/')))
          : null
        const selected = picked ? candidates.filter(item => picked.has(item.relative)) : candidates
        if (selected.length === 0) fail('当前工作区没有可导入的项目级指令文件', 404)
        const imported = []
        for (const item of selected) {
          try { imported.push({ relative: item.relative, content: await readFile(item.absolute, 'utf8') }) } catch { /* 跳过已不可读文件 */ }
        }
        if (imported.length === 0) fail('没有读取到可导入的项目级指令文件', 404)
        next = applyProjectImport(current, imported)
        await recordHistory(current, action, `导入项目级规则：${imported.map(item => item.relative).join('、')}`)
        await saveStore(next)
      } else if (action?.action === 'project.import.confirm') {
        if (currentScope().kind !== 'project') fail('项目级候选文件只能在项目级作用域导入', 400)
        assertExpectedRevision(current, action.expectedRevision)
        const candidates = await scanInstructionCandidates(currentScope().workspacePath)
        const picked = Array.isArray(action.files) && action.files.length > 0
          ? new Set(action.files.map(item => String(item).replaceAll('\\', '/')))
          : null
        if (!picked) fail('缺少要导入的项目级候选文件')
        const alreadyImported = new Set(Array.isArray(current.sources) ? current.sources : [])
        const selected = candidates.filter(item => picked.has(item.relative) && !alreadyImported.has(item.relative))
        if (selected.length === 0) fail('所选的候选文件已经导入或不存在', 404)
        const selectedNames = new Set(selected.map(item => item.relative))
        const incoming = normalizeRuleImport(action.data)
        if (incoming.rules.length === 0) fail('没有可导入的项目级规则')
        for (const rule of incoming.rules) {
          if (!selectedNames.has(rule.sourceFile)) fail('导入数据包含未选择的项目级候选文件', 400)
        }
        next = applyRuleImport(current, incoming, 'merge')
        next.sources = [...new Set([...(Array.isArray(current.sources) ? current.sources : []), ...selectedNames])]
        await recordHistory(current, action, `导入项目级规则：${[...selectedNames].join('、')}`)
        await saveStore(next)
      } else {
        assertExpectedRevision(current, action?.expectedRevision)
        next = applyAction(current, action)
        await recordHistory(current, action, summarizeAction(action, current))
        await saveStore(next)
      }
      const analysis = await readAnalysisState()
      const guardConfig = await readGuardConfigState()
      const paths = rulePaths()
      return sendJson(res, 200, {
        document: next,
        paths: { data: paths.data, agents: paths.agents },
        history: await readHistory(),
        analysis: analysisPublic(analysis),
        guardConfig: guardConfigPublic(guardConfig),
        quickCheck: quickCheck(next),
        ...(importPreview ? { importPreview } : {}),
      })
    }
    res.setHeader('allow', 'GET, POST')
    return sendJson(res, 405, { error: 'Method Not Allowed' })
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500
    if (status === 500) ctx?.logger?.warn?.(`rule-context: ${error?.message ?? error}`)
    const payload = { error: error?.message ?? '服务器内部错误' }
    if (Number.isInteger(error?.revision)) payload.revision = error.revision
    if (typeof error?.code === 'string' && error.code.startsWith('RULE_CONTEXT_')) payload.code = error.code
    if (!res.headersSent) sendJson(res, status, payload)
    else if (!res.writableEnded) res.end()
  }
}

export function createLoadTool() {
  return {
    name: 'rule_context_load',
    description: '按任务分类按需加载 L1 规则（默认用户全局级；传 scope: "project" 时按当前会话工作目录加载所属工作区的项目级规则）。先阅读已注入底座的「任务分类路由（L1）」，将命中的分类 id 传入 categories；可一次传多个相关分类。每条新用户消息后都要根据本轮任务重新调用；确实没有适用 L1 时传 categories: [] 记录空路由。L0 底座已自动加载，不要用它读取 L0。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        categories: {
          type: 'array',
          items: { type: 'string' },
          description: 'AGENTS.md 路由中列出的任务分类 id；例如 ["code-change", "frontend"]；没有适用分类时传 []。',
        },
        force: {
          type: 'boolean',
          description: '设为 true 时忽略本会话已加载记录，重新返回规则正文（上下文被压缩后使用）。',
        },
        scope: {
          type: 'string',
          enum: ['project'],
          description: '省略时加载用户全局级规则；设为 "project" 时按当前会话工作目录加载该工作区的项目级规则。',
        },
      },
      required: ['categories'],
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value ?? '') }]
      },
    },
    async execute(args, exec) {
      const agentId = exec?.agent?.id ?? null
      let scope = GLOBAL_SCOPE
      if (args?.scope === 'project') {
        const cwd = exec?.agent?.session?.header?.cwd
        if (!cwd) return '无法确定当前会话的工作目录（exec.agent.session.header.cwd 缺失），因此未加载项目级规则。'
        const workspace = workspaceForCwd(cwd, await listWorkspaces(hostContext))
        if (!workspace) return `当前会话工作目录 ${cwd} 不属于任何已登记的工作区，因此未加载项目级规则。`
        scope = { kind: 'project', workspacePath: workspace.path, workspaceTitle: workspace.title }
      }
      const scopeKey = scope.kind === 'project' ? `project:${workspaceKey(scope.workspacePath)}` : 'global'
      const cacheKey = agentId ? `${scopeKey}|${agentId}` : null
      return await scopeStorage.run(scope, async () => {
        const doc = await readStore()
        const requested = Array.isArray(args?.categories)
          ? [...new Set(args.categories.filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim()))]
          : []
        const validIds = new Set((doc.categories ?? []).map(cat => cat.id))
        const valid = requested.filter(id => validIds.has(id))
        const invalid = requested.filter(id => !validIds.has(id))
        markRouteUsed(exec?.agent, doc, valid)
        const force = args?.force === true
        const revision = Number.isFinite(doc.revision) ? doc.revision : 0
        const previous = cacheKey ? loadedBySession.get(cacheKey) : null
        const sameRevision = Boolean(previous && previous.revision === revision)
        const fresh = !force && sameRevision ? valid.filter(id => !previous.ids.has(id)) : valid
        const already = !force && sameRevision ? valid.filter(id => previous.ids.has(id)) : []
        let text
        if (valid.length > 0 && fresh.length === 0 && already.length === valid.length) {
          const missingNotice = invalid.length > 0 ? `没有找到任务分类：${invalid.join('、')}。` : ''
          const where = scope.kind === 'project' ? `项目级（${scope.workspaceTitle || scope.workspacePath}）` : '全局'
          text = `${missingNotice}本会话已在${where}规则库 revision ${revision} 加载过这些分类（${already.join('、')}）。为节省上下文不重复返回规则正文；如上下文已压缩、需要重新注入，请将 force 设为 true 再次调用。`
        } else {
          text = loadRulesText(doc, [...fresh, ...invalid])
        }
        if (cacheKey && valid.length > 0) {
          if (sameRevision) for (const id of fresh) previous.ids.add(id)
          else loadedBySession.set(cacheKey, { revision, ids: new Set(fresh) })
        }
        loadLogWrite = loadLogWrite
          .then(() => appendFile(rulePaths().loadLog, JSON.stringify({
            at: new Date().toISOString(),
            agentId,
            scope: scope.kind,
            ...(scope.kind === 'project' ? { workspacePath: scope.workspacePath } : {}),
            revision,
            requested,
            invalid,
            loaded: fresh,
            already,
            forced: force,
          }) + '\n', 'utf8'))
          .catch(error => hostContext?.logger?.warn?.(`rule-context: 写加载日志失败：${error?.message ?? error}`))
        await loadLogWrite
        return text
      })
    },
  }
}

export function createRuleEditTool() {
  return {
    name: 'rule_context_edit',
    description: '受控修改 rule-context 规则库（默认用户全局级；scope: "project" 按当前会话工作目录修改所属工作区的项目级规则）。只在用户明确确认要修改规则后调用。必须先带 expectedRevision；多项改动作为一次原子提交并写入历史快照。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        expectedRevision: { type: 'integer' },
        summary: { type: 'string', description: '本次改动的一句话摘要，会写入历史版本。' },
        scope: { type: 'string', enum: ['project'], description: '省略时修改用户全局规则；设为 "project" 时修改当前会话所属工作区的项目级规则。' },
        changes: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          description: '与设置页一致的写操作列表：category.add / category.update / category.delete / rule.add / rule.update / rule.delete / rule.move。',
          items: { type: 'object', additionalProperties: true },
        },
      },
      required: ['expectedRevision', 'changes'],
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value ?? '') }]
      },
    },
    async execute(args, exec) {
      let scope = GLOBAL_SCOPE
      if (args?.scope === 'project') {
        const cwd = exec?.agent?.session?.header?.cwd
        if (!cwd) return '无法确定当前会话的工作目录（exec.agent.session.header.cwd 缺失），因此未修改项目级规则。'
        const workspace = workspaceForCwd(cwd, await listWorkspaces(hostContext))
        if (!workspace) return `当前会话工作目录 ${cwd} 不属于任何已登记的工作区，因此未修改项目级规则。`
        scope = { kind: 'project', workspacePath: workspace.path, workspaceTitle: workspace.title }
      }
      return await scopeStorage.run(scope, async () => {
        const current = await readStore()
        assertExpectedRevision(current, args?.expectedRevision)
        if (!Array.isArray(args?.changes) || args.changes.length === 0) fail('changes 必须是非空数组')
        const next = applyActionBatch(current, args.changes)
        await recordHistory(current, { action: 'rule_context_edit' }, cleanOptional(args?.summary, 'summary') || `会话内修改规则（${args.changes.length} 项）`)
        await saveStore(next)
        return `规则修改已保存：${args.changes.length} 项改动，revision ${next.revision}。可用设置页「历史版本」恢复本次修改前的状态。`
      })
    },
  }
}

export function createSkillReviewTool() {
  return {
    name: 'rule_context_skill_review',
    description: '记录本轮对当前会话可见 skill 目录的逐项触发判定。reviewed 必须覆盖全部可见 skill 名称，selected 是其中已命中的项；selected 中的 skill 必须已用 skill 工具成功加载。没有适用 skill 时 selected 传 []。每条新用户消息后写入类工具调用前需完成一次。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        reviewed: { type: 'array', items: { type: 'string' }, description: '已逐项核对的所有当前可见 skill 名称。' },
        selected: { type: 'array', items: { type: 'string' }, description: '命中且已用 skill 工具加载的 skill 名称，可为空数组。' },
        summary: { type: 'string', description: '可选的触发判定简述。' },
      },
      required: ['reviewed', 'selected'],
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value ?? '') }]
      },
    },
    async execute(args, exec) {
      const agent = exec?.agent
      const state = routeStateFor(agent)
      if (!state) fail('无法定位当前会话的技能核验状态')
      const available = Array.isArray(state.availableSkills) ? state.availableSkills : []
      if (!Array.isArray(args?.reviewed) || !Array.isArray(args?.selected)) fail('reviewed 和 selected 都必须是字符串数组')
      const reviewed = [...new Set(args.reviewed.map(name => String(name).trim()).filter(Boolean))]
      const selected = [...new Set(args.selected.map(name => String(name).trim()).filter(Boolean))]
      const missing = available.filter(name => !reviewed.includes(name))
      const unknown = reviewed.filter(name => !available.includes(name))
      if (missing.length > 0) fail(`技能逐项核对不完整，缺少：${missing.join('、')}。reviewed 必须覆盖当前会话的全部可见 skill 名称`)
      if (unknown.length > 0) fail(`reviewed 包含当前会话不存在的 skill：${unknown.join('、')}`)
      const notReviewed = selected.filter(name => !reviewed.includes(name))
      if (notReviewed.length > 0) fail(`selected 不在 reviewed 中：${notReviewed.join('、')}`)
      const notLoaded = selected.filter(name => !state.loadedSkills.has(name))
      if (notLoaded.length > 0) fail(`选中的 skill 尚未成功加载，请先调用 skill：${notLoaded.join('、')}`)
      state.skillReviewed = true
      state.skillSelection = selected
      await recordGuardEvent(agent, 'skill-review', { reviewedCount: reviewed.length, selected })
      return `技能触发检查已记录：已逐项核对 ${reviewed.length} 个 skill，选择 ${selected.length} 个。`
    },
  }
}

export function apply(ctx) {
  hostContext = ctx
  ctx.logger?.info?.('rule-context: L0 底座 + L1 按需规则加载')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: API_PATH,
    handler: (req, res) => handleRequest(ctx, req, res),
  }), `rule-context: ${API_PATH}`)
  ctx.tools.register(createLoadTool())
  ctx.tools.register(createInitSubmitTool())
  ctx.tools.register(createAnalysisSubmitTool())
  ctx.tools.register(createAnalysisDraftSubmitTool())
  ctx.tools.register(createGuardConfigSubmitTool())
  ctx.tools.register(createRuleEditTool())
  ctx.tools.register(createSkillReviewTool())
  ctx.on('agent/pre-step', async ({ agent, turn, step, signal, messages }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || signal?.aborted) return decision
    const extraMessages = []
    const batchMessages = mergePreStepMessages(messages, decision.messages)
    try {
      const catalogNames = skillCatalogNamesFromMessages(batchMessages)
      if (catalogNames !== null) {
        const catalogState = routeStateFor(agent)
        if (catalogState) {
          const changed = catalogState.availableSkills.length !== catalogNames.length
            || catalogNames.some(name => !catalogState.availableSkills.includes(name))
          catalogState.availableSkills = catalogNames
          if (changed) catalogState.skillReviewed = false
        }
      }
      const userText = userMessageTextFromBatch(batchMessages)
      if (userText.trim() !== '') {
        const state = routeStateFor(agent)
        const continuation = Boolean(state) && state.turn !== null && isContinuationOnlyMessageBatch(batchMessages)
        if (state) {
          state.turn = turn
          if (!continuation) {
            state.routed = false
            state.confirmed = false
            state.skillReviewed = false
            state.skillSelection = []
            state.toolCallsSinceRoute = 0
            state.routeStaleReason = null
            state.routeStaleNotified = false
          }
          if (continuation) await recordGuardEvent(agent, 'continuation-reuse', {})
        }
        if (!continuation) extraMessages.push(routeReminderMessage(state?.availableSkills ?? []))
        if (!continuation && state) {
          try {
            const doc = await readStore()
            applyLoadedGuardRequirements(agent, doc, [])
          } catch (error) {
            ctx.logger?.warn?.(`rule-context: 登记 L0 工具义务门禁失败：${error?.message ?? error}`)
          }
        }
      }
      const refreshState = routeStateFor(agent)
      if (refreshState?.turn !== null && refreshState?.routeStaleReason && !refreshState.routeStaleNotified) {
        extraMessages.push(routeRefreshReminderMessage(refreshState.routeStaleReason, refreshState.availableSkills))
        refreshState.routeStaleNotified = true
      }
    } catch (error) {
      ctx.logger?.warn?.(`rule-context: 记录本轮路由状态失败：${error?.message ?? error}`)
    }
    if (step === 1 && turn > 0) {
      const session = agent?.session
      const cwd = session?.header?.cwd
      if (cwd && projectInjected.get(session) !== turn) {
        try {
          const scope = await resolveProjectScope(cwd, ctx)
          if (scope) {
            const doc = await scopeStorage.run(scope, () => readStore())
            if (doc.rules?.length || doc.categories?.length) {
              projectInjected.set(session, turn)
              extraMessages.push(projectUserMessage(projectReminderText(doc, scope)))
            }
          }
        } catch (error) {
          ctx.logger?.warn?.(`rule-context: 注入项目级规则失败：${error?.message ?? error}`)
        }
      }
    }
    if (extraMessages.length > 0) return { ...decision, messages: [...decision.messages, ...extraMessages] }
    return decision
  }, { prepend: true })
  ctx.on('tools/pre-execute', async (exec, next) => {
    const guarded = guardedToolAction(exec)
    const state = exec?.agent === undefined ? null : routeGuards.get(routeAgentKey(exec.agent))
    if (!state || state.turn === null) return next()
    if (internalRuleContextSessions.has(routeAgentKey(exec.agent))) return next()
    const beforeObligations = Array.isArray(state.obligations)
      ? state.obligations.filter(obligation => obligationIsActive(obligation)
        && obligation.checkpoint === 'before-tool'
        && obligationTriggerMatchesBeforeTool(obligation, exec))
      : []
    if (!guarded && beforeObligations.length === 0) return next()
    const blockers = []
    if (guarded) {
      if (!state.routed) {
        const staleReason = state.routeStaleReason === 'skill-loaded'
          ? '刚刚成功加载了新的 skill，任务范围可能已扩展'
          : state.routeStaleReason === 'periodic'
            ? `距上一次路由后已连续执行 ${ROUTE_REFRESH_TOOL_CALLS} 次工具调用，任务范围可能已扩展`
            : '收到新用户消息后还没有调用 rule_context_load'
        blockers.push({
          gate: 'route',
          message: `rule-context 路由门禁：${staleReason}。请重新对照当前 L0 任务分类路由判断新增范围并调用 rule_context_load；如果确实没有适用 L1，请用 categories: [] 记录空路由。完成前不允许修改文件、修改规则或执行构建/测试命令。`,
        })
      }
      if (state.availableSkills.length > 0 && !state.skillReviewed) {
        blockers.push({
          gate: 'skill-review',
          message: 'rule-context skill 核验门禁：本轮尚未逐项核对当前会话可见的 skill 目录。请逐项判断所有可见 skill，命中项先调用 skill 加载，再调用 rule_context_skill_review 提交 reviewed（覆盖全部可见 skill 名称）与 selected（已加载的命中项，可为空）。完成前不允许写入或构建。',
        })
      }
      const needsEdit = guarded === 'edit' && state.needsEdit
      const needsBuild = guarded === 'build' && state.needsBuild
      if ((needsEdit || needsBuild) && !state.confirmed) {
        blockers.push({
          gate: 'rule-guard',
          message: 'rule-context 规则门禁：已加载的规则要求在执行此类操作前取得用户确认。请先向用户展示方案并用 ask_user_question 等待用户选择；在得到回答前不要修改代码或执行构建/测试。',
        })
      }
    }
    if (beforeObligations.length > 0) {
      let trace = null
      try {
        const events = await exec.agent.session?.readEvents?.()
        if (Array.isArray(events)) trace = buildTurnTrace(events, state.turn)
      } catch (error) {
        ctx.logger?.warn?.(`rule-context: 读取会话用于工具义务门禁失败：${error?.message ?? error}`)
      }
      if (trace) {
        for (const obligation of beforeObligations) {
          const problems = obligationFailureProblems(obligation, trace, exec.arguments)
          if (problems.length === 0) continue
          const message = `rule-context 工具义务门禁：${obligationFailureText(obligation, problems)}`
          if (obligation.onViolation === 'block') {
            blockers.push({ gate: 'obligation', message, obligationIds: [obligationSteerKey(obligation)] })
          } else {
            await recordGuardEvent(exec.agent, 'obligation-warn', {
              tool: exec.name, ruleId: obligation.ruleId, obligationId: obligation.id, problems,
            })
          }
        }
      }
    }
    if (blockers.length > 0) {
      const gates = blockers.map(blocker => blocker.gate)
      const obligations = [...new Set(blockers.flatMap(blocker => blocker.obligationIds ?? []))]
      await recordGuardEvent(exec.agent, 'guard-block', {
        tool: exec.name,
        action: guarded,
        gate: gates.length === 1 ? gates[0] : gates.join(','),
        gates,
        ...(obligations.length > 0 ? { obligations } : {}),
      })
      return {
        kind: 'deny',
        reason: ['rule-context 写入前校验未完成，请一次性补齐以下项目：', ...blockers.map(blocker => '- ' + blocker.message)].join(String.fromCharCode(10)),
      }
    }
    return next()
  }, { prepend: true })
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const state = exec?.agent === undefined ? null : routeGuards.get(routeAgentKey(exec.agent))
    if (state && state.turn !== null) {
      if (state.routed && exec?.name === 'ask_user_question' && result?.isError !== true) {
        state.confirmed = true
        await recordGuardEvent(exec.agent, 'guard-confirmed', { via: 'ask_user_question' })
      }
      if (exec?.name === 'skill' && result?.isError !== true) {
        const skillName = typeof exec.arguments?.name === 'string' ? exec.arguments.name : ''
        if (skillName) {
          const isNewSkill = !state.loadedSkills.has(skillName)
          state.loadedSkills.add(skillName)
          await recordGuardEvent(exec.agent, 'skill-loaded', { skill: skillName })
          if (isNewSkill) {
            state.routed = false
            state.routeStaleReason = 'skill-loaded'
            state.routeStaleNotified = false
            state.toolCallsSinceRoute = 0
            state.skillReviewed = false
            state.skillSelection = []
            await recordGuardEvent(exec.agent, 'route-invalidated', { reason: 'skill-loaded', skill: skillName })
          }
        }
      }
      if (state.routed && exec?.name !== 'rule_context_load') {
        state.toolCallsSinceRoute = (state.toolCallsSinceRoute ?? 0) + 1
        if (state.toolCallsSinceRoute >= ROUTE_REFRESH_TOOL_CALLS) {
          state.routed = false
          state.routeStaleReason = 'periodic'
          state.routeStaleNotified = false
          state.toolCallsSinceRoute = 0
          state.skillReviewed = false
          state.skillSelection = []
          await recordGuardEvent(exec.agent, 'route-invalidated', { reason: 'periodic' })
        }
      }
    }
    return next()
  })
  ctx.on('agent/turn-stopping', async ({ agent, turn }) => {
    const state = agent === undefined ? null : routeGuards.get(routeAgentKey(agent))
    if (!state || state.turn === null || !isTopLevelObligationAgent(agent)) return
    const turnObligations = Array.isArray(state.obligations)
      ? state.obligations.filter(obligation => obligationIsActive(obligation) && obligation.checkpoint === 'turn-end')
      : []
    if (turnObligations.length === 0) return
    let trace = null
    try {
      const events = await agent.session?.readEvents?.()
      if (Array.isArray(events)) trace = buildTurnTrace(events, turn)
    } catch (error) {
      ctx.logger?.warn?.(`rule-context: 读取会话用于答复义务门禁失败：${error?.message ?? error}`)
      return
    }
    if (!trace) return
    const failed = []
    for (const obligation of turnObligations) {
      if (!obligationTriggerMatchesTurnEnd(obligation, trace)) continue
      const problems = obligationFailureProblems(obligation, trace)
      if (problems.length === 0) continue
      failed.push({ obligation, problems })
    }
    if (failed.length === 0) return
    let steered = state.obligationSteeredByTurn.get(turn)
    if (!steered) {
      steered = new Set()
      state.obligationSteeredByTurn.set(turn, steered)
    }
    const steerable = []
    for (const entry of failed) {
      const { obligation, problems } = entry
      if (obligation.onViolation === 'warn') {
        await recordGuardEvent(agent, 'obligation-warn', {
          turn, checkpoint: 'turn-end', ruleId: obligation.ruleId, obligationId: obligation.id, problems,
        })
        continue
      }
      const key = obligationSteerKey(obligation)
      if (steered.has(key)) {
        await recordGuardEvent(agent, 'obligation-steer-skipped', {
          turn, checkpoint: 'turn-end', ruleId: obligation.ruleId, obligationId: obligation.id, reason: 'already-steered-this-turn',
        })
        continue
      }
      steerable.push({ ...entry, key })
    }
    if (steerable.length === 0) return
    if (typeof agent.steer !== 'function') {
      await recordGuardEvent(agent, 'obligation-steer-skipped', {
        turn, checkpoint: 'turn-end', reason: 'agent-steer-unavailable',
        obligations: steerable.map(entry => entry.key),
      })
      return
    }
    const details = steerable.map(({ obligation, problems }) => '- ' + obligationFailureText(obligation, problems)).join(String.fromCharCode(10))
    const text = [
      '<system-reminder>',
      'rule-context 工具义务门禁：本轮最终答复已经结束，但以下规则义务未满足：',
      details,
      '请立即纠正：按规则要求调用相应工具后重新给出最终答复；不要只在正文重复说明，也不要继续无关的工具调用。若义务涉及向用户提问，请一次调用工具提出全部问题并给出选项。',
      '</system-reminder>',
    ].join(String.fromCharCode(10))
    agent.steer({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'rule-context', form: 'snapshot', sections: [{ name: 'rule-context 工具义务门禁', text }] },
    })
    for (const entry of steerable) steered.add(entry.key)
    await recordGuardEvent(agent, 'obligation-steered', {
      turn,
      checkpoint: 'turn-end',
      obligations: steerable.map(entry => entry.key),
      problems: steerable.map(entry => ({ obligationId: entry.obligation.id, ruleId: entry.obligation.ruleId, problems: entry.problems })),
    })
  })
  startupSync = syncAgentsAfterStart(ctx)
}

async function syncAgentsAfterStart(ctx) {
  try {
    const doc = await readStore()
    await syncAgents(doc, ctx)
  } catch (error) {
    ctx.logger?.warn?.(`rule-context: 初始化底座失败：${error?.message ?? error}`)
  }
}

export const __testing = {
  compileAgents,
  loadRulesText,
  applyAction,
  applyGuardedAction,
  assertExpectedRevision,
  readHistory,
  recordHistory,
  restoreHistoryEntry,
  isInitializationStale,
  expireInitialization,
  retryInitialization,
  cancelInitialization,
  INIT_TIMEOUT_MS,
  HISTORY_LIMIT,
  rulePaths,
  API_PATH,
  splitLegacyRules,
  applyInitializationSubmission,
  createInitSubmitTool,
  initializeStore,
  handleRequest,
  syncAgents,
  resetLoadTracking() { loadedBySession.clear() },
  resetRouteGuards() { routeGuards.clear() },
  waitForStartupSync() { return startupSync },
  routeStateFor,
  isBuildOrTestCommand,
  normalizeRuleGuard,
  detectMultiDecisionQuestion,
  validateAskUserQuestionOptions,
  buildTurnTrace,
  ROUTE_REFRESH_TOOL_CALLS,
  withScope(scope, fn) { return scopeStorage.run(scope, fn) },
  currentScope,
  workspaceKey,
  projectPaths,
  workspaceForCwd,
  scanInstructionCandidates,
  applyProjectImport,
  initializeProjectStore,
  quickCheck,
  normalizeAnalysisReport,
  normalizeAnalysisDraft,
  applyAnalysisDraft,
  normalizeGuardConfigSubmission,
  applyGuardConfig,
  readGuardConfigState,
  writeGuardConfigState,
  startGuardConfig,
  isGuardConfigExpired,
  expireGuardConfig,
  createGuardConfigSubmitTool,
  GUARD_CONFIG_TIMEOUT_MS,
  createAnalysisSubmitTool,
  createAnalysisDraftSubmitTool,
  createRuleEditTool,
  createSkillReviewTool,
  applyActionBatch,
  startAnalysis,
  requestAnalysisDraft,
  readAnalysisState,
  writeAnalysisState,
  isAnalysisExpired,
  expireAnalysis,
  ANALYSIS_TIMEOUT_MS,
  L0_BUDGET,
}
