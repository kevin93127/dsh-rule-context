window.__ModuleLoader__.load({
  id: "dsh-rule-context",
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    const React = require("react")
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React
    const { Button, Input, Modal } = require("@deepseek-ai/dsh-client-ui-primitives")

    let clientContext = null

    const CSS = `
.rcx-section { display:flex; flex-direction:column; gap:12px; max-width:760px; color:var(--dsw-alias-label-primary); }
.rcx-heading { margin:0; font-size:18px; font-weight:600; }
.rcx-intro { margin:0; font-size:13px; line-height:20px; color:var(--dsw-alias-label-tertiary); }
.rcx-stats { display:flex; flex-wrap:wrap; gap:16px; font-size:12px; color:var(--dsw-alias-label-tertiary); }
.rcx-tabs { display:flex; align-items:flex-end; gap:22px; margin-top:2px; border-bottom:.5px solid var(--dsw-alias-border-l2); }
.rcx-tab { position:relative; border:0; background:0 0; padding:7px 1px 9px; font:inherit; font-size:13px; line-height:20px; color:var(--dsw-alias-label-tertiary); cursor:pointer; }
.rcx-tab:hover, .rcx-tab[data-active="true"] { color:var(--dsw-alias-label-primary); }
.rcx-tab[data-active="true"]:after, .rcx-tab:focus-visible:after { content:""; position:absolute; left:0; right:0; bottom:-1px; height:2px; border-radius:2px 2px 0 0; background:var(--dsw-alias-label-primary); }
.rcx-tab:focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary)); outline-offset:2px; border-radius:2px; }
.rcx-panel { display:flex; flex-direction:column; gap:10px; min-width:0; padding-top:2px; }
.rcx-toolbar { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.rcx-hint { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.rcx-card { border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); }
.rcx-card-head { display:flex; flex-direction:column; gap:8px; padding:13px 14px 12px; }
.rcx-cat-title { margin:0; display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:15px; font-weight:600; }
.rcx-count { font-size:12px; font-weight:400; color:var(--dsw-alias-label-tertiary); }
.rcx-desc { margin:0; font-size:13px; line-height:20px; color:var(--dsw-alias-label-tertiary); }
.rcx-cat-actions, .rcx-rule-actions { display:flex; flex-wrap:wrap; gap:2px; }
.rcx-rule { display:flex; flex-direction:column; gap:8px; padding:10px 14px; border-top:.5px solid var(--dsw-alias-border-l2); }
.rcx-rule-head { display:flex; flex-wrap:wrap; align-items:flex-start; gap:6px; }
.rcx-rule-toggle { flex:1; min-width:180px; display:flex; gap:8px; align-items:flex-start; padding:0; border:0; background:0 0; color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; line-height:20px; text-align:left; cursor:pointer; }
.rcx-rule-toggle:hover { color:var(--dsw-alias-state-business-primary); }
.rcx-rule-toggle:focus-visible { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary)); outline-offset:2px; border-radius:2px; }
.rcx-num { flex:none; color:var(--dsw-alias-label-tertiary); font-variant-numeric:tabular-nums; }
.rcx-rule-title { overflow-wrap:anywhere; }
.rcx-chevron { flex:none; color:var(--dsw-alias-label-tertiary); font-size:12px; }
.rcx-content { margin:0; padding:10px 12px; border-radius:var(--dsw-radius-sm); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; max-height:min(60vh,560px); overflow:auto; }
.rcx-empty { margin:0; padding:14px; font-size:13px; color:var(--dsw-alias-label-tertiary); }
.rcx-notice { font-size:12px; color:var(--dsw-alias-label-tertiary); }
.rcx-error { margin:0; font-size:13px; line-height:20px; color:var(--dsw-alias-state-error-primary); }
.rcx-footer-note { margin:4px 0 0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); overflow-wrap:anywhere; }
.rcx-form { display:flex; flex-direction:column; gap:12px; }
.rcx-field { display:flex; flex-direction:column; gap:6px; }
.rcx-label { font-size:12px; line-height:18px; font-weight:500; color:var(--dsw-alias-label-secondary); }
.rcx-help { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.rcx-textarea { box-sizing:border-box; width:100%; min-height:170px; resize:vertical; padding:8px 10px; border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; line-height:20px; }
.rcx-textarea:focus, .rcx-select:focus { outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary)); outline-offset:2px; }
.rcx-obligations-textarea { min-height:110px; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:12px; }
.rcx-select { box-sizing:border-box; width:100%; height:32px; padding:0 8px; border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; }
.rcx-message { margin:0; font-size:13px; line-height:20px; color:var(--dsw-alias-label-secondary); }
.rcx-modal.rcx-modal { width:min(620px,100%); max-height:calc(100vh - 80px); }
.rcx-modal-content { overflow-y:auto; min-height:0; }
.rcx-modal.rcx-analysis-modal { width:min(860px,calc(100vw - 48px)); max-height:min(88vh,900px); }
.rcx-modal.rcx-rule-edit-modal { width:min(900px,calc(100vw - 48px)); height:min(86vh,900px); max-height:calc(100vh - 48px); }
.rcx-rule-edit-content { overflow:hidden; }
.rcx-rule-edit-content > div:last-child { flex:1 1 auto; min-height:0; overflow-y:auto; }
.rcx-rule-edit-form { flex:1 1 auto; min-height:0; }
.rcx-rule-body-field { flex:1 1 auto; min-height:0; }
.rcx-rule-textarea { flex:1 1 auto; min-height:320px; height:auto; }
.rcx-modal.rcx-history-modal { width:min(760px,calc(100vw - 48px)); max-height:min(82vh,760px); }
.rcx-modal.rcx-import-modal { width:min(760px,calc(100vw - 48px)); max-height:min(86vh,820px); }
.rcx-import-list { display:flex; flex-direction:column; gap:8px; }
.rcx-import-item { display:flex; flex-direction:column; gap:6px; padding:8px 10px; border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); }
.rcx-import-item-head { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; }
.rcx-import-item-title { margin:0; font-size:13px; line-height:20px; font-weight:600; overflow-wrap:anywhere; }
.rcx-import-controls { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
.rcx-import-level { width:auto; min-width:110px; }
.rcx-import-category { width:auto; min-width:140px; max-width:240px; }
.rcx-import-reason { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.rcx-import-body summary { cursor:pointer; }
.rcx-cat-owner { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.rcx-search { flex:1; min-width:180px; }
.rcx-history-list { display:flex; flex-direction:column; gap:8px; }
.rcx-history-item { display:flex; flex-direction:column; gap:6px; padding:10px 12px; border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); }
.rcx-history-title { margin:0; font-size:13px; line-height:20px; }
.rcx-history-meta { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.rcx-diff { margin:6px 0 0; padding:10px 12px; max-height:240px; overflow:auto; border-radius:var(--dsw-radius-sm); background:var(--dsw-alias-bg-layer-2); font:inherit; font-size:12px; line-height:20px; white-space:pre-wrap; overflow-wrap:anywhere; }
.rcx-diff-del { color:var(--dsw-alias-state-error-primary); }
.rcx-diff-add { color:var(--dsw-alias-state-success-primary); }
.rcx-budget-over { color:var(--dsw-alias-state-warn-label); }
.rcx-ref-warning { margin:0; font-size:13px; line-height:20px; font-weight:600; color:var(--dsw-alias-state-warn-label); }
.rcx-actions { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
.rcx-scope-row { display:flex; flex-wrap:wrap; align-items:flex-end; gap:10px; }
.rcx-scope-select { flex:1; min-width:220px; max-width:420px; }
.rcx-candidates { padding:0 14px 10px; }
.rcx-candidates summary { cursor:pointer; }
.rcx-candidate-list { display:flex; flex-direction:column; gap:6px; }
.rcx-candidate-actions { padding:0 14px 12px; }
.rcx-candidate { display:flex; align-items:flex-start; gap:8px; font-size:13px; line-height:20px; cursor:pointer; }
.rcx-candidate input { margin-top:3px; }
.rcx-candidate-path { overflow-wrap:anywhere; }
.rcx-candidate-size { color:var(--dsw-alias-label-tertiary); }
.rcx-analysis { display:flex; flex-direction:column; gap:8px; padding:12px 14px; }
.rcx-analysis-head { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.rcx-analysis-head-actions { margin-left:auto; display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.rcx-analysis-title { margin:0; font-size:14px; font-weight:600; }
.rcx-analysis-body { display:flex; flex-direction:column; gap:8px; }
.rcx-analysis-summary { margin:0; font-size:13px; line-height:20px; }
.rcx-analysis-draft { display:flex; flex-direction:column; gap:6px; padding:10px 12px; border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); background:var(--dsw-alias-bg-layer-1); }
.rcx-apply-list { display:flex; flex-direction:column; gap:8px; max-height:50vh; overflow-y:auto; }
.rcx-apply-change { display:flex; flex-direction:column; gap:4px; padding:8px 10px; border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); }
.rcx-finding { display:flex; flex-direction:column; gap:4px; padding:10px 12px; border:.5px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); }
.rcx-finding-head { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
.rcx-tag { font-size:12px; line-height:18px; padding:0 6px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); }
.rcx-severity-blocker { color:var(--dsw-alias-state-error-primary); }
.rcx-severity-major { color:var(--dsw-alias-state-warn-label); }
.rcx-severity-minor { color:var(--dsw-alias-label-tertiary); }
.rcx-finding-meta { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary); }
.rcx-issue-list { margin:6px 0 0; padding-left:20px; }
.rcx-issue { font-size:12px; line-height:20px; color:var(--dsw-alias-label-secondary); }
.rcx-quickcheck { font-size:12px; line-height:20px; }
@media (max-width: 640px) {
  .rcx-toolbar { align-items:flex-start; }
  .rcx-modal.rcx-modal { width:100%; }
}
`

    function apiUrl(scope) {
      const url = new URL("api/rule-context", document.baseURI)
      if (scope && scope.kind === "project") {
        url.searchParams.set("scope", "project")
        url.searchParams.set("workspace", scope.workspacePath)
        url.searchParams.set("title", scope.workspaceTitle || "")
      }
      return url.href
    }

    async function apiRequest(action, scope) {
      const url = apiUrl(scope)
      let response
      try {
        response = await fetch(url, action
          ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) }
          : { method: "GET", cache: "no-store", headers: { Accept: "application/json" } })
      } catch (error) {
        throw new Error("无法连接 DSH 服务：" + (error && error.message ? error.message : String(error)))
      }
      let payload = null
      try { payload = await response.json() } catch { /* 非 JSON 错误响应 */ }
      if (!response.ok) {
        const error = new Error(payload && payload.error ? payload.error : "请求失败（" + response.status + "）")
        error.status = response.status
        error.payload = payload
        throw error
      }
      if (!payload || !payload.document) throw new Error("服务器返回格式异常")
      return payload
    }

    function orderRules(rules) {
      return rules.slice().sort((a, b) => (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER)
        || String(a.title).localeCompare(String(b.title), "zh-Hans-CN"))
    }

    function formatTime(value) {
      const date = new Date(value)
      return Number.isNaN(date.getTime()) ? String(value ?? "") : date.toLocaleString("zh-CN", { hour12: false })
    }

    function previewDiff(before, after) {
      const beforeLines = String(before ?? "").replaceAll("\r\n", "\n").split("\n")
      const afterLines = String(after ?? "").replaceAll("\r\n", "\n").split("\n")
      let start = 0
      while (start < beforeLines.length && start < afterLines.length && beforeLines[start] === afterLines[start]) start += 1
      let endBefore = beforeLines.length - 1
      let endAfter = afterLines.length - 1
      while (endBefore >= start && endAfter >= start && beforeLines[endBefore] === afterLines[endAfter]) {
        endBefore -= 1
        endAfter -= 1
      }
      return { removed: beforeLines.slice(start, endBefore + 1), added: afterLines.slice(start, endAfter + 1) }
    }

    function renderPreview(before, after) {
      const diff = previewDiff(before, after)
      if (diff.removed.length === 0 && diff.added.length === 0) return null
      return h("details", { className: "rcx-diff-details" },
        h("summary", { className: "rcx-help" }, "查看正文变更预览（+" + diff.added.length + " −" + diff.removed.length + " 行）"),
        h("pre", { className: "rcx-diff" },
          diff.removed.map((line, index) => h("div", { key: "del-" + index, className: "rcx-diff-del" }, "− " + line)),
          diff.added.map((line, index) => h("div", { key: "add-" + index, className: "rcx-diff-add" }, "+ " + line)),
        ),
      )
    }

    const L0_BUDGET = 12000
    const ANALYSIS_KIND_LABELS = {
      duplicate: "重复",
      conflict: "冲突",
      redundant: "冗余 / 非必要细节",
      routing: "分类与路由",
      robustness: "规则强化 / 可遵守性",
      generalization: "通用规则提炼",
      other: "其他",
    }
    const ANALYSIS_SEVERITY_LABELS = { blocker: "阻断", major: "重要", minor: "轻微" }

    function describeAnalysisChange(change, doc) {
      const rules = Array.isArray(doc?.rules) ? doc.rules : []
      const categories = Array.isArray(doc?.categories) ? doc.categories : []
      const rule = rules.find(item => item.id === change?.id)
      const category = categories.find(item => item.id === change?.id)
      const ruleName = rule
        ? (rule.number != null ? rule.number + ". " + rule.title : String(rule.title || rule.id))
        : (change?.title || change?.id || "未知规则")
      const categoryName = category ? category.name : (change?.name || change?.id || "未知分类")
      const guardSummary = change && Object.prototype.hasOwnProperty.call(change, "guard")
        ? (() => {
            const parts = []
            if (change.guard && Array.isArray(change.guard.confirmBefore) && change.guard.confirmBefore.length > 0) parts.push("执行门禁：" + change.guard.confirmBefore.join(" / "))
            if (change.guard && Array.isArray(change.guard.obligations) && change.guard.obligations.length > 0) parts.push("工具义务门禁 " + change.guard.obligations.length + " 项")
            return parts.length > 0 ? "（" + parts.join("；") + "）" : "（清除门禁）"
          })()
        : ""
      switch (change?.action) {
        case "category.add": return "新增任务分类「" + (change.name || "") + "」"
        case "category.update": return "编辑任务分类「" + categoryName + "」"
        case "category.delete": return "删除任务分类「" + categoryName + "」及其 L1 规则"
        case "rule.add": return "新增 " + (change.level || "L0") + " 规则「" + (change.title || "") + "」" + guardSummary
        case "rule.update": return "编辑规则「" + ruleName + "」" + guardSummary
        case "rule.delete": return "删除规则「" + ruleName + "」"
        case "rule.move": return "移动规则「" + ruleName + "」到 " + (change.level || "?")
          + (change.level === "L1" && change.categoryId ? "（" + (categories.find(item => item.id === change.categoryId)?.name || change.categoryId) + "）" : "")
        default: return String(change?.action || "未知改动")
      }
    }

    function findRuleReferences(target, rules) {
      if (!target || !Array.isArray(rules)) return []
      const title = String(target.title ?? "").trim()
      const escapedId = String(target.id ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const idPattern = escapedId ? new RegExp("(?:^|[^A-Za-z0-9_-])" + escapedId + "(?:$|[^A-Za-z0-9_-])") : null
      const numberPattern = Number.isInteger(target.number) ? new RegExp("第\\s*" + target.number + "\\s*节") : null
      const found = []
      for (const rule of orderRules(rules)) {
        if (rule.id === target.id) continue
        const text = String(rule.title ?? "") + "\n" + String(rule.content ?? "")
        const reasons = []
        if (idPattern && idPattern.test(text)) reasons.push("规则 ID")
        if (title && text.includes(title)) reasons.push("标题")
        if (numberPattern && numberPattern.test(text)) reasons.push("第 " + target.number + " 节")
        if (reasons.length > 0) found.push({ rule, reasons })
      }
      return found
    }

    const RULE_EXPORT_FORMAT = "dsh-rule-context-export"
    const RULE_EXPORT_VERSION = 1

    function buildRuleExportData(doc, scopeKind) {
      const rules = Array.isArray(doc?.rules) ? doc.rules : []
      return {
        format: RULE_EXPORT_FORMAT,
        version: RULE_EXPORT_VERSION,
        exportedAt: new Date().toISOString(),
        scope: scopeKind === "project" ? "project" : "global",
        sourceRevision: Number.isFinite(doc?.revision) ? doc.revision : 0,
        categories: Array.isArray(doc?.categories) ? doc.categories : [],
        rules,
        nextNumber: Number.isInteger(doc?.nextNumber)
          ? doc.nextNumber
          : Math.max(0, ...rules.map(rule => Number(rule.number) || 0)) + 1,
      }
    }

    function parseRuleExportFile(text) {
      let data
      try {
        data = JSON.parse(text)
      } catch {
        throw new Error("文件不是有效的 JSON")
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("文件内容必须是 JSON 对象")
      if (data.format !== undefined && data.format !== RULE_EXPORT_FORMAT) throw new Error("不是 dsh-rule-context 的规则导出文件")
      if (data.format === RULE_EXPORT_FORMAT && data.version !== RULE_EXPORT_VERSION) throw new Error("不支持的导出文件版本：" + String(data.version))
      if (data.format === undefined && data.version !== undefined && data.version !== RULE_EXPORT_VERSION) throw new Error("不支持的规则库版本：" + String(data.version))
      if (!Array.isArray(data.categories) || !Array.isArray(data.rules)) throw new Error("导入文件缺少 categories 或 rules 数组")
      if (data.categories.length > 100) throw new Error("导入文件的分类数量超过上限（100）")
      if (data.rules.length > 1000) throw new Error("导入文件的规则数量超过上限（1000）")
      for (const item of data.categories) {
        if (!item || typeof item !== "object" || typeof item.id !== "string" || typeof item.name !== "string") throw new Error("导入文件的分类条目格式不正确")
      }
      for (const item of data.rules) {
        if (!item || typeof item !== "object" || typeof item.id !== "string" || typeof item.title !== "string"
          || typeof item.content !== "string" || !Number.isInteger(item.number)
          || (item.level !== "L0" && item.level !== "L1")) throw new Error("导入文件的规则条目格式不正确")
      }
      return data
    }

    function createImportCategoryDraft(draft, categoryOptions, addedCategories) {
      const name = String(draft?.name ?? "").trim()
      if (!name) throw new Error("请填写新分类名称")
      if (categoryOptions.some(category => category.name === name)) {
        throw new Error("已有同名分类「" + name + "」，请直接选择它或换一个名称")
      }
      let sequence = addedCategories.length + 1
      let id = "category-import-" + sequence
      while (categoryOptions.some(category => category.id === id)) {
        sequence += 1
        id = "category-import-" + sequence
      }
      return {
        id,
        name,
        description: String(draft?.description ?? "").trim(),
        examples: String(draft?.examples ?? "").trim(),
      }
    }

    function RuleEditorDialog({ dialog, categories, l0Chars, busy, error, onClose, onSubmit }) {
      const editing = dialog.mode === "edit"
      const rule = dialog.rule
      const [title, setTitle] = useState(editing ? rule.title : "")
      const [content, setContent] = useState(editing ? rule.content : "")
      const [guardActions, setGuardActions] = useState(() => editing && Array.isArray(rule?.guard?.confirmBefore) ? rule.guard.confirmBefore : [])
      const [obligationsText, setObligationsText] = useState(() => {
        const existing = editing && Array.isArray(rule?.guard?.obligations) ? rule.guard.obligations : []
        return existing.length > 0 ? JSON.stringify(existing, null, 2) : ""
      })
      const [localError, setLocalError] = useState("")
      const category = categories.find(cat => cat.id === dialog.categoryId)
      const levelName = dialog.level === "L0" ? "L0 规则底座" : "L1 任务分类规则"
      const beforeChars = editing && dialog.level === "L0" ? String(rule.title).length + String(rule.content).length : 0
      const nextL0Chars = dialog.level === "L0"
        ? l0Chars - beforeChars + title.trim().length + content.replaceAll("\r\n", "\n").trim().length
        : 0

      function submit() {
        const nextTitle = title.trim()
        const nextContent = content.replaceAll("\r\n", "\n").trim()
        if (!nextTitle) { setLocalError("请填写规则标题"); return }
        if (!nextContent) { setLocalError("请填写规则正文"); return }
        let obligations = []
        if (obligationsText.trim() !== "") {
          try {
            obligations = JSON.parse(obligationsText)
          } catch {
            setLocalError("高级工具门禁必须是有效的 JSON 数组")
            return
          }
          if (!Array.isArray(obligations)) {
            setLocalError("高级工具门禁必须是 JSON 数组")
            return
          }
        }
        const guard = guardActions.length > 0 || obligations.length > 0
          ? {
              ...(guardActions.length > 0 ? { confirmBefore: guardActions } : {}),
              ...(obligations.length > 0 ? { obligations } : {}),
            }
          : null
        setLocalError("")
        if (editing) {
          onSubmit({ action: "rule.update", id: rule.id, title: nextTitle, content: nextContent, guard })
        } else {
          onSubmit({
            action: "rule.add",
            level: dialog.level,
            categoryId: dialog.level === "L1" ? dialog.categoryId : null,
            title: nextTitle,
            content: nextContent,
            guard,
          })
        }
      }

      function toggleGuardAction(action) {
        setGuardActions(current => current.includes(action) ? current.filter(item => item !== action) : [...current, action])
        setLocalError("")
      }

      const footer = [
        h(Button, { key: "cancel", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "取消"),
        h(Button, { key: "save", variant: "primary", onClick: submit, disabled: busy || !title.trim() || !content.trim() }, busy ? "保存中…" : "保存"),
      ]

      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: (editing ? "编辑规则" : "新增规则") + " · " + levelName,
        closeLabel: "关闭",
        className: "rcx-modal rcx-rule-edit-modal",
        contentClassName: "rcx-modal-content rcx-rule-edit-content",
        footer,
      },
        h("div", { className: "rcx-form rcx-rule-edit-form" },
          dialog.level === "L1"
            ? h("p", { className: "rcx-cat-owner" }, "所属任务分类：" + (category ? category.name : "（未找到分类）"))
            : h("p", { className: "rcx-cat-owner" }, "此规则保存后将被写入每次会话自动加载的 L0 规则底座。"),
          h("label", { className: "rcx-field" },
            h("span", { className: "rcx-label" }, "标题"),
            h(Input, {
              value: title,
              onChange: event => { setTitle(event.target.value); setLocalError("") },
              placeholder: "规则的短标题",
              autoFocus: true,
            }),
          ),
          h("label", { className: "rcx-field rcx-rule-body-field" },
            h("span", { className: "rcx-label" }, "正文（Markdown）"),
            h("textarea", {
              className: "rcx-textarea rcx-rule-textarea",
              value: content,
              onChange: event => { setContent(event.target.value); setLocalError("") },
              placeholder: "规则正文",
              rows: 10,
            }),
          ),
          h("p", { className: "rcx-help" }, "正文会原样出现在规则上下文中。"),
          h("div", { className: "rcx-field" },
            h("span", { className: "rcx-label" }, "执行门禁（可选）"),
            h("label", { className: "rcx-candidate" },
              h("input", {
                type: "checkbox",
                checked: guardActions.includes("edit"),
                onChange: () => toggleGuardAction("edit"),
              }),
              h("span", null, "修改代码前必须取得用户确认（edit / apply_patch / write）"),
            ),
            h("label", { className: "rcx-candidate" },
              h("input", {
                type: "checkbox",
                checked: guardActions.includes("build"),
                onChange: () => toggleGuardAction("build"),
              }),
              h("span", null, "运行构建 / 测试前必须取得用户确认"),
            ),
            h("p", { className: "rcx-help" }, "仅当本规则被加载时生效；本轮通过 ask_user_question 取得用户回答后放行。"),
          ),
          h("label", { className: "rcx-field" },
            h("span", { className: "rcx-label" }, "高级工具门禁（JSON 数组，可选）"),
            h("textarea", {
              className: "rcx-textarea rcx-obligations-textarea",
              value: obligationsText,
              onChange: event => { setObligationsText(event.target.value); setLocalError("") },
              placeholder: '例如 [{"checkpoint":"before-tool","trigger":{"tool":"ask_user_question"},...}]',
              rows: 4,
              spellCheck: false,
            }),
            h("p", { className: "rcx-help" }, "通用 obligations：支持 checkpoint（before-tool / turn-end）、trigger、require、onViolation。保存时由服务端校验字段；留空表示不启用。"),
          ),
          dialog.level === "L0"
            ? h("p", { className: "rcx-help" + (nextL0Chars > L0_BUDGET ? " rcx-budget-over" : "") },
                "保存后 L0 规则约 " + nextL0Chars + " 字，建议上限 " + L0_BUDGET + " 字。"
                  + (nextL0Chars > L0_BUDGET ? " 已超出预算，建议精简或降级为 L1。" : ""))
            : null,
          editing ? renderPreview(rule.content ?? "", content) : null,
          localError ? h("p", { className: "rcx-error", role: "alert" }, localError) : null,
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function CategoryEditorDialog({ dialog, busy, error, onClose, onSubmit }) {
      const editing = dialog.mode === "edit"
      const category = dialog.category
      const [name, setName] = useState(editing ? category.name : "")
      const [description, setDescription] = useState(editing ? category.description : "")
      const [examples, setExamples] = useState(editing ? (category.examples ?? "") : "")
      const [localError, setLocalError] = useState("")

      function submit() {
        const nextName = name.trim()
        if (!nextName) { setLocalError("请填写分类名称"); return }
        setLocalError("")
        if (editing) onSubmit({ action: "category.update", id: category.id, name: nextName, description: description.trim(), examples: examples.trim() })
        else onSubmit({ action: "category.add", name: nextName, description: description.trim(), examples: examples.trim() })
      }

      const footer = [
        h(Button, { key: "cancel", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "取消"),
        h(Button, { key: "save", variant: "primary", onClick: submit, disabled: busy || !name.trim() }, busy ? "保存中…" : "保存"),
      ]

      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: editing ? "编辑任务分类" : "新增任务分类",
        closeLabel: "关闭",
        className: "rcx-modal",
        contentClassName: "rcx-modal-content",
        footer,
      },
        h("div", { className: "rcx-form" },
          h("label", { className: "rcx-field" },
            h("span", { className: "rcx-label" }, "分类名称"),
            h(Input, {
              value: name,
              onChange: event => { setName(event.target.value); setLocalError("") },
              placeholder: "例如：代码改动",
              autoFocus: true,
            }),
          ),
          h("label", { className: "rcx-field" },
            h("span", { className: "rcx-label" }, "分类说明 / 路由提示"),
            h("textarea", {
              className: "rcx-textarea",
              value: description,
              onChange: event => setDescription(event.target.value),
              placeholder: "说明这类任务包含什么、与哪些分类同时加载",
              rows: 4,
            }),
          ),
          h("label", { className: "rcx-field" },
            h("span", { className: "rcx-label" }, "适用示例（可选，每行一条）"),
            h("textarea", {
              className: "rcx-textarea",
              value: examples,
              onChange: event => setExamples(event.target.value),
              placeholder: "例如：修复登录接口偶发 500\n例如：给商品列表增加分页",
              rows: 4,
            }),
          ),
          h("p", { className: "rcx-help" }, "分类名称和说明会写入 L0 底座里的「任务分类路由」，供主代理判断是否加载该分类。"),
          localError ? h("p", { className: "rcx-error", role: "alert" }, localError) : null,
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function MoveToL1Dialog({ dialog, categories, busy, error, onClose, onSubmit }) {
      const rule = dialog.rule
      const [categoryId, setCategoryId] = useState("")
      const [localError, setLocalError] = useState("")
      const hasCategories = categories.length > 0

      function submit() {
        if (!categoryId) { setLocalError("请选择要降级到的 L1 任务分类"); return }
        setLocalError("")
        onSubmit({ action: "rule.move", id: rule.id, level: "L1", categoryId })
      }

      const footer = [
        h(Button, { key: "cancel", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "取消"),
        h(Button, { key: "save", variant: "primary", onClick: submit, disabled: busy || !hasCategories || !categoryId }, busy ? "保存中…" : "确认降级"),
      ]

      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: "降级为 L1 任务分类规则",
        closeLabel: "关闭",
        className: "rcx-modal",
        contentClassName: "rcx-modal-content",
        footer,
      },
        h("div", { className: "rcx-form" },
          h("p", { className: "rcx-message" }, "降级后，本规则只在加载所选任务分类时生效。请选择一个具体的 L1 任务分类："),
          h("p", { className: "rcx-cat-owner" }, "规则：" + rule.number + ". " + rule.title),
          hasCategories
            ? h("label", { className: "rcx-field" },
                h("span", { className: "rcx-label" }, "目标 L1 任务分类"),
                h("select", {
                  className: "rcx-select",
                  value: categoryId,
                  onChange: event => { setCategoryId(event.target.value); setLocalError("") },
                },
                  h("option", { value: "" }, "请选择分类…"),
                  categories.map(cat => h("option", { key: cat.id, value: cat.id }, cat.name)),
                ),
              )
            : h("p", { className: "rcx-error", role: "alert" }, "还没有 L1 任务分类。请先到「L1 任务分类」页签新增一个分类，再来降级。"),
          localError ? h("p", { className: "rcx-error", role: "alert" }, localError) : null,
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function ConfirmDialog({ dialog, busy, error, onClose, onSubmit }) {
      const footer = [
        h(Button, { key: "cancel", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "取消"),
        h(Button, { key: "save", variant: "primary", onClick: () => onSubmit(dialog.action), disabled: busy }, busy ? "处理中…" : dialog.confirmLabel),
      ]
      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: dialog.title,
        closeLabel: "关闭",
        className: "rcx-modal",
        contentClassName: "rcx-modal-content",
        footer,
      },
        h("div", { className: "rcx-form" },
          h("p", { className: "rcx-message" }, dialog.message),
          Array.isArray(dialog.references) && dialog.references.length > 0
            ? h("div", { className: "rcx-finding", role: "note" },
                h("p", { className: "rcx-ref-warning" }, "删除前提示：有 " + dialog.references.length + " 条规则可能引用了它"),
                h("p", { className: "rcx-message" }, "删除后这些引用将悬空（所指的规则已不存在）。建议删除后使用「一键解析」检查并优化相关规则。"),
                h("ul", { className: "rcx-issue-list" },
                  dialog.references.map(item => h("li", { key: "ref-" + item.rule.id, className: "rcx-issue" },
                    (item.rule.number != null ? item.rule.number + ". " : "") + item.rule.title + "（命中：" + item.reasons.join("、") + "）",
                  )),
                ),
                h("p", { className: "rcx-help" }, "以上按规则 ID、完整标题或「第 N 节」文本匹配得出，可能有误报，仅供参考。"),
              )
            : null,
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function ImportRulesDialog({ dialog, busy, error, onClose, onSubmit }) {
      const data = dialog.data
      const external = Boolean(dialog.sourceKind) && dialog.sourceKind !== "plugin-export"
      const projectCandidate = Boolean(dialog.projectImport)
      const [rules, setRules] = useState(() => data.rules.map(rule => ({ ...rule })))
      const [localError, setLocalError] = useState("")
      const [addedCategories, setAddedCategories] = useState([])
      const [newCategoryForRule, setNewCategoryForRule] = useState(null)
      const [newCategoryName, setNewCategoryName] = useState("")
      const [newCategoryDescription, setNewCategoryDescription] = useState("")
      const [newCategoryExamples, setNewCategoryExamples] = useState("")
      const categoryOptions = []
      const seenCategories = new Set()
      for (const category of [
        ...(dialog.existingCategories || []),
        ...(data.categories || []),
        ...(dialog.defaultCategory ? [dialog.defaultCategory] : []),
        ...addedCategories,
      ]) {
        if (category && typeof category.id === "string" && !seenCategories.has(category.id)) {
          seenCategories.add(category.id)
          categoryOptions.push(category)
        }
      }
      const defaultCategoryId = dialog.defaultCategory?.id || categoryOptions[0]?.id || ""
      const l0Count = rules.filter(rule => rule.level === "L0").length
      const l1Count = rules.length - l0Count
      const hasExisting = dialog.existingRuleCount > 0 || dialog.existingCategoryCount > 0
      function updateRuleLevel(index, level) {
        setRules(current => current.map((rule, currentIndex) => {
          if (currentIndex !== index) return rule
          return {
            ...rule,
            level,
            ...(level === "L1" && !rule.categoryId ? { categoryId: defaultCategoryId } : {}),
          }
        }))
        if (level === "L0") setNewCategoryForRule(current => current === index ? null : current)
        setLocalError("")
      }
      function updateRuleCategory(index, categoryId) {
        setRules(current => current.map((rule, currentIndex) => currentIndex === index ? { ...rule, categoryId } : rule))
        setLocalError("")
      }
      function resetNewCategory() {
        setNewCategoryForRule(null)
        setNewCategoryName("")
        setNewCategoryDescription("")
        setNewCategoryExamples("")
      }
      function chooseCategory(index, value) {
        setLocalError("")
        if (value === "__new__") {
          setNewCategoryForRule(index)
          setNewCategoryName("")
          setNewCategoryDescription("")
          setNewCategoryExamples("")
          return
        }
        setNewCategoryForRule(null)
        updateRuleCategory(index, value)
      }
      function addCategory(index) {
        let category
        try {
          category = createImportCategoryDraft({
            name: newCategoryName,
            description: newCategoryDescription,
            examples: newCategoryExamples,
          }, categoryOptions, addedCategories)
        } catch (addError) {
          setLocalError(addError.message || String(addError))
          return
        }
        setAddedCategories(current => [...current, category])
        setRules(current => current.map((rule, currentIndex) => currentIndex === index ? { ...rule, level: "L1", categoryId: category.id } : rule))
        resetNewCategory()
        setLocalError("")
      }
      function prepareExternalData() {
        const usedCategories = new Map()
        for (const rule of rules) {
          if (rule.level !== "L1") continue
          const category = categoryOptions.find(item => item.id === rule.categoryId)
          if (!category) {
            setLocalError("L1 规则「" + rule.title + "」需要选择一个任务分类")
            return null
          }
          usedCategories.set(category.id, category)
        }
        for (const category of addedCategories) usedCategories.set(category.id, category)
        return {
          ...data,
          categories: [...usedCategories.values()],
          rules: rules.map(rule => ({ ...rule, categoryId: rule.level === "L1" ? rule.categoryId : null })),
        }
      }
      function submitImport(mode) {
        let importData = data
        if (external) {
          importData = prepareExternalData()
          if (!importData) return
        }
        setLocalError("")
        if (projectCandidate) {
          onSubmit(
            { action: "project.import.confirm", files: dialog.projectImport.files, data: importData },
            "已导入 " + rules.length + " 条项目级规则",
          )
          return
        }
        onSubmit(
          { action: "rule.import", mode, data: importData },
          mode === "replace" ? "已用导入文件整库替换当前规则" : "已按合并追加方式导入规则",
        )
      }
      const footer = [
        h(Button, { key: "cancel", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "取消"),
      ]
      if (hasExisting && !projectCandidate) {
        footer.push(h(Button, { key: "merge", variant: "outline", onClick: () => submitImport("merge"), disabled: busy }, busy ? "处理中…" : "合并追加"))
      }
      footer.push(h(Button, {
        key: "replace",
        variant: "primary",
        onClick: () => submitImport(projectCandidate ? "append" : "replace"),
        disabled: busy,
      }, busy ? "处理中…" : projectCandidate || !hasExisting ? "确认导入" : "覆盖并导入"))
      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: "导入规则文件",
        closeLabel: "关闭",
        className: "rcx-modal rcx-import-modal",
        contentClassName: "rcx-modal-content",
        footer,
      },
        h("div", { className: "rcx-form" },
          external
            ? h(React.Fragment, null,
                h("p", { className: "rcx-message" }, "文件：" + dialog.fileName + " · 格式：" + dialog.sourceLabel),
                h("p", { className: "rcx-message" }, "识别出 " + rules.length + " 条规则，当前 L0 " + l0Count + " 条、L1 " + l1Count + " 条。初始分级由本地启发式推荐，请确认；可在下方逐条修改级别和分类。"),
                ...(dialog.notes || []).map((note, index) => h("p", { className: "rcx-help", key: "import-note-" + index }, note)),
              )
            : h(React.Fragment, null,
                h("p", { className: "rcx-message" }, "文件：" + dialog.fileName + (data.exportedAt ? " · 导出时间 " + formatTime(data.exportedAt) : "")),
                h("p", { className: "rcx-message" }, "包含 " + data.categories.length + " 个分类、" + data.rules.length + " 条规则（L0 " + l0Count + " 条，L1 " + l1Count + " 条）。"),
              ),
          external
            ? h("div", { className: "rcx-import-list" },
                rules.map((rule, index) => {
                  const recommendation = dialog.recommendations && dialog.recommendations[rule.id]
                  return h("div", { className: "rcx-import-item", key: rule.id },
                    h("div", { className: "rcx-import-item-head" },
                      h("p", { className: "rcx-import-item-title" }, (index + 1) + ". " + rule.title),
                      h("div", { className: "rcx-import-controls" },
                        h("select", {
                          className: "rcx-select rcx-import-level",
                          "aria-label": "规则 " + rule.number + " 级别",
                          value: rule.level,
                          onChange: event => updateRuleLevel(index, event.target.value),
                        },
                          h("option", { value: "L0" }, "L0 · 规则底座"),
                          h("option", { value: "L1" }, "L1 · 任务分类"),
                        ),
                        rule.level === "L1"
                          ? h("select", {
                              className: "rcx-select rcx-import-category",
                              "aria-label": "规则 " + rule.number + " 分类",
                              value: newCategoryForRule === index ? "__new__" : (rule.categoryId || ""),
                              onChange: event => chooseCategory(index, event.target.value),
                            },
                              h("option", { value: "" }, "选择 L1 分类…"),
                              categoryOptions.map(category => h("option", { key: category.id, value: category.id }, category.name)),
                              h("option", { value: "__new__" }, "＋ 新建分类…"),
                            )
                          : null,
                      ),
                    ),
                    newCategoryForRule === index
                      ? h("div", { className: "rcx-finding", role: "group", "aria-label": "新建 L1 任务分类" },
                          h("label", { className: "rcx-field" },
                            h("span", { className: "rcx-label" }, "新分类名称"),
                            h(Input, {
                              value: newCategoryName,
                              onChange: event => { setNewCategoryName(event.target.value); setLocalError("") },
                              placeholder: "例如：前端页面",
                              autoFocus: true,
                            }),
                          ),
                          h("label", { className: "rcx-field" },
                            h("span", { className: "rcx-label" }, "分类说明 / 路由提示（可选）"),
                            h("textarea", {
                              className: "rcx-textarea",
                              style: { minHeight: "48px" },
                              rows: 2,
                              value: newCategoryDescription,
                              onChange: event => setNewCategoryDescription(event.target.value),
                              placeholder: "说明这类任务包含什么",
                            }),
                          ),
                          h("label", { className: "rcx-field" },
                            h("span", { className: "rcx-label" }, "适用示例（可选，每行一条）"),
                            h("textarea", {
                              className: "rcx-textarea",
                              style: { minHeight: "48px" },
                              rows: 2,
                              value: newCategoryExamples,
                              onChange: event => setNewCategoryExamples(event.target.value),
                              placeholder: "例如：给商品列表增加分页",
                            }),
                          ),
                          h("div", { className: "rcx-actions" },
                            h(Button, {
                              size: "sm",
                              variant: "primary",
                              disabled: !newCategoryName.trim(),
                              onClick: () => addCategory(index),
                            }, "添加并选用"),
                            h(Button, {
                              size: "sm",
                              variant: "outline",
                              onClick: () => { resetNewCategory(); setLocalError("") },
                            }, "取消"),
                          ),
                        )
                      : null,
                    recommendation
                      ? h("p", { className: "rcx-import-reason" },
                          "自动推荐：" + recommendation.level + " · " + recommendation.reason
                            + (recommendation.level !== rule.level ? "（已改为 " + rule.level + "）" : ""))
                      : null,
                    h("details", { className: "rcx-import-body" },
                      h("summary", { className: "rcx-help" }, "查看正文（" + String(rule.content || "").length + " 字）"),
                      h("pre", { className: "rcx-diff" }, rule.content),
                    ),
                  )
                }),
              )
            : null,
          h("p", { className: "rcx-message" }, projectCandidate
            ? (hasExisting
                ? "当前范围「" + dialog.targetLabel + "」已有 " + dialog.existingRuleCount + " 条规则、" + dialog.existingCategoryCount + " 个分类。确认后仅追加本次所选候选文件的规则，不覆盖既有规则。"
                : "确认后会把所选候选文件切出的规则追加到当前项目级规则库。")
            : (hasExisting
                ? "当前范围「" + dialog.targetLabel + "」已有 " + dialog.existingRuleCount + " 条规则、" + dialog.existingCategoryCount + " 个分类。请选择导入方式："
                : "当前范围「" + dialog.targetLabel + "」没有既有规则，将按导入文件完整替换。")),
          hasExisting && !projectCandidate
            ? h("div", { className: "rcx-finding", role: "note" },
                h("p", { className: "rcx-message" }, "覆盖并导入：用导入文件完整替换当前范围（导入前状态记入历史版本，可恢复）。"),
                h("p", { className: "rcx-message" }, "合并追加：保留当前规则，只追加目标范围没有的规则与分类；同 id 的导入规则会跳过，编号冲突的规则会重新分配编号。"),
              )
            : null,
          localError ? h("p", { className: "rcx-error", role: "alert" }, localError) : null,
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function AnalysisApplyDialog({ analysis, doc, busy, error, onClose, onSubmit }) {
      const draft = analysis?.draft
      const changes = draft && Array.isArray(draft.changes) ? draft.changes : []
      const unresolved = draft && Array.isArray(draft.unresolved) ? draft.unresolved : []
      const currentRevision = Number.isFinite(doc?.revision) ? doc.revision : 0
      const applied = Boolean(analysis?.appliedAt)
      const footer = applied
        ? [h(Button, { key: "close", variant: "primary", onClick: () => { if (!busy) onClose() }, disabled: busy }, "关闭")]
        : [
            h(Button, { key: "cancel", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "取消"),
            h(Button, {
              key: "apply",
              variant: "primary",
              onClick: () => onSubmit({ action: "analysis.apply" }),
              disabled: busy,
            }, busy ? "应用中…" : "一键应用"),
          ]
      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: "规则优化稿",
        closeLabel: "关闭",
        className: "rcx-modal rcx-analysis-modal",
        contentClassName: "rcx-modal-content",
        footer,
      },
        h("div", { className: "rcx-form" },
          applied
            ? h("p", { className: "rcx-hint" }, "这份优化稿已于 " + formatTime(analysis.appliedAt) + " 应用，revision " + (analysis.appliedRevision ?? "?") + "。")
            : h("p", { className: "rcx-message" }, "将把解析会话提交的 " + changes.length + " 项改动一次性应用到当前规则。点击「一键应用」后 revision 从 " + currentRevision + " 变为 " + (currentRevision + 1) + "，应用前的状态会记入「历史版本」，可以恢复。"),
          draft?.summary ? h("p", { className: "rcx-analysis-summary" }, "优化稿结论：" + draft.summary) : null,
          Number.isFinite(draft?.l0After)
            ? h("p", { className: "rcx-help" }, "L0 字数预算：应用前约 " + draft.l0Before + " → 应用后约 " + draft.l0After + " / " + draft.l0Budget + " 字。")
            : null,
          h("div", { className: "rcx-apply-list" },
            changes.map((change, index) => {
              const beforeRule = Array.isArray(doc?.rules) ? doc.rules.find(item => item.id === change?.id) : null
              return h("div", { className: "rcx-apply-change", key: "apply-change-" + index },
                h("p", { className: "rcx-analysis-summary" }, (index + 1) + ". " + describeAnalysisChange(change, doc)),
                Array.isArray(change.addresses) && change.addresses.length > 0
                  ? h("p", { className: "rcx-help" }, "对应 finding：" + change.addresses.join("、"))
                  : null,
                change.reason ? h("p", { className: "rcx-help" }, "理由：" + change.reason) : null,
                change.action === "rule.update" && beforeRule
                  ? renderPreview(beforeRule.content ?? "", change.content ?? "")
                  : (change.action === "rule.add" ? renderPreview("", change.content ?? "") : null),
              )
            }),
          ),
          unresolved.length > 0
            ? h("div", { className: "rcx-analysis-draft" },
                h("p", { className: "rcx-label" }, "本轮未处理的 finding · " + unresolved.length + " 项"),
                unresolved.map(entry => h("p", { className: "rcx-desc", key: "unresolved-" + entry.findingId }, entry.findingId + "：" + entry.reason)),
              )
            : null,
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function GuardConfigDialog({ guardConfig, doc, busy, error, onClose, onSubmit }) {
      const suggestions = Array.isArray(guardConfig?.suggestions) ? guardConfig.suggestions : []
      const applied = Boolean(guardConfig?.appliedAt)
      const currentRevision = Number.isFinite(doc?.revision) ? doc.revision : 0
      const stale = !applied && Number.isFinite(guardConfig?.revision) && guardConfig.revision !== currentRevision
      const canApply = !applied && !stale && suggestions.length > 0
      const footer = canApply
        ? [
            h(Button, { key: "cancel", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "取消"),
            h(Button, {
              key: "apply",
              variant: "primary",
              onClick: () => onSubmit({ action: "guardConfig.apply" }),
              disabled: busy,
            }, busy ? "应用中…" : "一键应用 " + suggestions.length + " 条建议"),
          ]
        : [h(Button, { key: "close", variant: "primary", onClick: () => { if (!busy) onClose() }, disabled: busy }, "关闭")]
      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: "工具义务配置建议",
        closeLabel: "关闭",
        className: "rcx-modal rcx-analysis-modal",
        contentClassName: "rcx-modal-content",
        footer,
      },
        h("div", { className: "rcx-form" },
          applied
            ? h("p", { className: "rcx-hint" }, "这份工具义务配置已于 " + formatTime(guardConfig.appliedAt) + " 应用，revision " + (guardConfig.appliedRevision ?? "?") + "。")
            : (suggestions.length > 0
                ? h("p", { className: "rcx-message" }, "以下建议由本次只读分析生成。点击「一键应用」后，会把 " + suggestions.length + " 条规则的 guard.obligations 写入当前规则库，revision 从 " + currentRevision + " 变为 " + (currentRevision + 1) + "；应用前的状态会记入「历史版本」，可以恢复。已有 confirmBefore 保留，已有 obligations 的规则不会被覆盖。")
                : h("p", { className: "rcx-hint" }, "本次分析没有找到适合用现有 guard 能力稳定表达的硬性工具义务，因此没有可应用的配置。")),
          guardConfig?.summary ? h("p", { className: "rcx-analysis-summary" }, "分析结论：" + guardConfig.summary) : null,
          stale ? h("p", { className: "rcx-error", role: "alert" }, "规则已变更，这份建议对应旧 revision；请关闭后重新点击「一键配置工具义务」。") : null,
          suggestions.length > 0
            ? h("div", { className: "rcx-apply-list" },
                suggestions.map((suggestion, index) => h("div", { className: "rcx-apply-change", key: "guard-suggestion-" + index },
                  h("p", { className: "rcx-analysis-summary" }, (index + 1) + ". " + (suggestion.ruleNumber != null ? suggestion.ruleNumber + ". " : "") + (suggestion.ruleTitle || suggestion.ruleId) + " · " + suggestion.ruleId),
                  h("p", { className: "rcx-help" }, "规则原文依据：" + suggestion.evidence),
                  h("p", { className: "rcx-help" }, "配置理由：" + suggestion.reason),
                  h("pre", { className: "rcx-diff" }, JSON.stringify(suggestion.obligations, null, 2)),
                )),
              )
            : null,
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function AnalysisReportDialog({ analysis, doc, busy, error, onClose, onSubmit, onOpenDraft }) {
      const report = analysis?.report ?? {}
      const findings = Array.isArray(report.findings) ? report.findings : []
      const uncertainties = Array.isArray(report.uncertainties) ? report.uncertainties : []
      const applied = Boolean(analysis?.appliedAt)
      const stale = !applied && Number.isFinite(analysis?.revision) && analysis.revision !== (Number.isFinite(doc?.revision) ? doc.revision : 0)
      const canOpenSession = typeof analysis?.sessionId === "string" && analysis.sessionId.length > 0
      const draftRequested = Boolean(analysis?.draftAt)
      const draft = analysis?.draft
      const hasDraft = Boolean(draft && Array.isArray(draft.changes) && draft.changes.length > 0)
      const severityCounts = { blocker: 0, major: 0, minor: 0 }
      let graded = false
      for (const finding of findings) {
        if (ANALYSIS_SEVERITY_LABELS[finding.severity]) {
          severityCounts[finding.severity] += 1
          graded = true
        }
      }
      const converged = report.convergence?.status === "converged"
      const footer = [
        h(Button, { key: "close", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "关闭"),
        canOpenSession
          ? h(Button, {
              key: "session",
              variant: "outline",
              onClick: () => {
                if (busy) return
                onClose()
                if (clientContext?.uiWorkspace?.openSession) clientContext.uiWorkspace.openSession(analysis.sessionId)
              },
            }, "查看解析会话")
          : null,
        hasDraft
          ? h(Button, { key: "draft", variant: "primary", disabled: busy, onClick: onOpenDraft }, "查看优化稿")
          : (!stale && !converged
              ? h(Button, {
                  key: "generate",
                  variant: "primary",
                  disabled: busy || draftRequested,
                  title: draftRequested ? "同一份解析报告只会请求一次；重新解析后可再次生成" : undefined,
                  onClick: () => { void onSubmit({ action: "analysis.draft" }, "已请求生成优化稿，完成后可查看") },
                }, draftRequested ? "等待优化稿…" : "生成优化稿")
              : null),
      ].filter(Boolean)
      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: "解析结果",
        closeLabel: "关闭",
        className: "rcx-modal rcx-analysis-modal",
        contentClassName: "rcx-modal-content",
        footer,
      },
        h("div", { className: "rcx-form" },
          h("p", { className: "rcx-hint" }, "revision " + (analysis?.revision ?? "?") + (applied ? " · 已应用" : stale ? " · 已过期" : "")),
          h("p", { className: "rcx-analysis-summary" }, "结论：" + (report.summary || "")),
          report.comparison
            ? h("p", { className: "rcx-analysis-summary" }, "与上一轮已应用报告对比：已解决 " + report.comparison.resolvedCount + " 条，仍存在 " + report.comparison.persistingCount + " 条，新增 " + report.comparison.newCount + " 条。")
            : null,
          graded
            ? h("p", { className: "rcx-analysis-summary" }, "严重度：阻断 " + severityCounts.blocker + " 条 / 重要 " + severityCounts.major + " 条 / 轻微 " + severityCounts.minor + " 条。")
            : null,
          !report.convergence
            ? h("p", { className: "rcx-hint" }, "这份报告由旧版本生成，缺少 severity / 收敛判定；请重新「一键解析」后再评估是否需要继续优化。")
            : null,
          converged
            ? h("p", { className: "rcx-hint" }, "已达收敛条件：没有 blocker/major，且 L0 在预算内。剩余轻微项只记录，不建议继续改写规则。")
            : null,
          findings.length > 0
            ? findings.map((finding, index) => h("div", { className: "rcx-finding", key: "finding-" + index },
                h("div", { className: "rcx-finding-head" },
                  h("span", { className: "rcx-tag" }, ANALYSIS_KIND_LABELS[finding.kind] || finding.kind),
                  h("span", { className: "rcx-tag" + (ANALYSIS_SEVERITY_LABELS[finding.severity] ? " rcx-severity-" + finding.severity : "") }, ANALYSIS_SEVERITY_LABELS[finding.severity] || "未分级"),
                  h("span", { className: "rcx-finding-meta" },
                    (finding.id ? "编号 " + finding.id + " · " : "")
                    + "涉及规则：" + (finding.ruleIds || []).join("、")
                    + (Array.isArray(finding.priorFindingIds) && finding.priorFindingIds.length > 0
                      ? " · 上轮仍存在：" + finding.priorFindingIds.join("、")
                      : "")),
                ),
                h("p", { className: "rcx-desc" }, "问题：" + (finding.description || "")),
                h("p", { className: "rcx-desc" }, "证据：" + (finding.evidence || "")),
                h("p", { className: "rcx-desc" }, "建议：" + (finding.suggestion || "")),
              ))
            : h("p", { className: "rcx-desc" }, "未发现需要处理的问题。"),
          uncertainties.length > 0
            ? h("div", null,
                h("p", { className: "rcx-label" }, "未确认"),
                h("ul", { className: "rcx-issue-list" }, uncertainties.map((item, index) => h("li", { className: "rcx-issue", key: "uncertainty-" + index }, item))),
              )
            : null,
          stale
            ? h("p", { className: "rcx-hint" }, "规则已变更，此报告对应旧 revision，请关闭后重新点击「一键解析」。")
            : null,
          applied
            ? h("p", { className: "rcx-hint" }, "已应用优化稿，revision " + (analysis.appliedRevision ?? "?") + "。请重新点击「一键解析」核验：新一轮会标出已解决、仍存在和新增的问题。")
            : null,
          hasDraft && !applied
            ? h("p", { className: "rcx-hint" }, "结构化优化稿已生成（" + draft.changes.length + " 项），请点击「查看优化稿」。")
            : null,
          !hasDraft && draftRequested
            ? h("p", { className: "rcx-desc", role: "status" }, "已于 " + formatTime(analysis.draftAt) + " 请求生成优化稿，等待原解析会话提交结构化优化稿…")
            : null,
          !hasDraft && !draftRequested && !stale && !converged
            ? h("p", { className: "rcx-hint" }, "点击「生成优化稿」让原解析会话按 finding 整理可应用改动；不会直接修改规则，生成后可在「查看优化稿」中预览并一键应用。")
            : null,
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function HistoryDialog({ history, currentRevision, busy, error, onClose, onSubmit }) {
      const [pendingId, setPendingId] = useState("")
      const entries = Array.isArray(history) ? history.slice().reverse() : []
      const pending = entries.find(entry => entry.id === pendingId)
      const footer = pending
        ? [
            h(Button, { key: "back", variant: "outline", onClick: () => setPendingId(""), disabled: busy }, "返回列表"),
            h(Button, {
              key: "restore",
              variant: "primary",
              disabled: busy,
              onClick: () => onSubmit({ action: "history.restore", id: pending.id }),
            }, busy ? "恢复中…" : "确认恢复"),
          ]
        : [h(Button, { key: "close", variant: "outline", onClick: () => { if (!busy) onClose() }, disabled: busy }, "关闭")]

      return h(Modal, {
        open: true,
        onClose: () => { if (!busy) onClose() },
        title: "规则历史版本",
        closeLabel: "关闭",
        className: "rcx-modal rcx-history-modal",
        contentClassName: "rcx-modal-content",
        footer,
      },
        h("div", { className: "rcx-form" },
          pending
            ? h(React.Fragment, null,
                h("p", { className: "rcx-message" }, "确认恢复历史版本「" + (pending.summary || pending.action || "规则库变更") + "」吗？"),
                h("p", { className: "rcx-help" }, "会以变更前 revision " + pending.revision + " 的快照覆盖当前规则与 AGENTS.md，并生成 revision " + (currentRevision + 1) + "；恢复前的状态也会记入历史，可再次恢复。"),
              )
            : h(React.Fragment, null,
                h("p", { className: "rcx-message" }, "当前 revision " + currentRevision + "。每次保存前会保留一份快照，最多 " + 30 + " 份。"),
                entries.length === 0
                  ? h("p", { className: "rcx-empty" }, "还没有可恢复的历史版本。")
                  : h("div", { className: "rcx-history-list" },
                      entries.map(entry => h("div", { className: "rcx-history-item", key: entry.id },
                        h("p", { className: "rcx-history-title" }, entry.summary || entry.action || "规则库变更"),
                        h("p", { className: "rcx-history-meta" }, "变更前 revision " + entry.revision + " · " + formatTime(entry.at)),
                        h("div", { className: "rcx-actions" },
                          h(Button, {
                            size: "sm",
                            variant: "ghost",
                            disabled: busy,
                            onClick: () => setPendingId(entry.id),
                          }, "恢复到此版本"),
                        ),
                      )),
                    ),
              ),
          error ? h("p", { className: "rcx-error", role: "alert" }, error) : null,
        ),
      )
    }

    function RuleContextSection() {
      const [doc, setDoc] = useState(null)
      const [paths, setPaths] = useState(null)
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState("")
      const [error, setError] = useState("")
      const [notice, setNotice] = useState("")
      const [busy, setBusy] = useState(false)
      const [tab, setTab] = useState("L0")
      const [expanded, setExpanded] = useState(() => new Set())
      const [dialog, setDialog] = useState(null)
      const [history, setHistory] = useState([])
      const [query, setQuery] = useState("")
      const [scope, setScope] = useState({ kind: "global" })
      const [workspaces, setWorkspaces] = useState([])
      const [candidates, setCandidates] = useState([])
      const [pickedCandidates, setPickedCandidates] = useState(() => new Set())
      const [analysis, setAnalysis] = useState(null)
      const [guardConfig, setGuardConfig] = useState(null)
      const [quickCheck, setQuickCheck] = useState(null)
      const [importError, setImportError] = useState("")
      const importInputRef = useRef(null)
      const guardPreviewAutoRef = useRef(false)

      const reload = useCallback(async () => {
        setLoading(true)
        setLoadError("")
        try {
          const payload = await apiRequest(null, scope)
          setDoc(payload.document)
          setPaths(payload.paths)
          setHistory(payload.history || [])
          if (Array.isArray(payload.workspaces)) setWorkspaces(payload.workspaces)
          setCandidates(Array.isArray(payload.candidates) ? payload.candidates : [])
          setAnalysis(payload.analysis ?? null)
          setGuardConfig(payload.guardConfig ?? null)
          setQuickCheck(payload.quickCheck ?? null)
        } catch (err) {
          setLoadError(err.message || String(err))
        } finally {
          setLoading(false)
        }
      }, [scope])

      useEffect(() => { void reload() }, [reload])

      const initializationPending = doc?.initialization?.status === "pending"
      const analysisRunning = analysis?.status === "running"
      const guardConfigRunning = guardConfig?.status === "running"
      const analysisDraftPending = analysis?.status === "done" && Boolean(analysis.draftAt) && !analysis.draft
      useEffect(() => {
        if (!initializationPending && !analysisRunning && !guardConfigRunning && !analysisDraftPending) return undefined
        const timer = setInterval(() => { void reload() }, 3000)
        return () => clearInterval(timer)
      }, [initializationPending, analysisRunning, guardConfigRunning, analysisDraftPending, reload])

      useEffect(() => {
        if (!guardPreviewAutoRef.current) return
        if (guardConfig?.status === "done") {
          guardPreviewAutoRef.current = false
          setError("")
          setDialog({ kind: "guard-config" })
        } else if (guardConfig?.status === "failed") {
          guardPreviewAutoRef.current = false
        }
      }, [guardConfig])

      useEffect(() => {
        if (!notice) return undefined
        const timer = setTimeout(() => setNotice(""), 2500)
        return () => clearTimeout(timer)
      }, [notice])

      async function submitAction(action, successText = "已保存") {
        setBusy(true)
        setError("")
        setNotice("")
        setImportError("")
        try {
          const payload = await apiRequest({ ...action, expectedRevision: doc ? doc.revision : undefined }, scope)
          setDoc(payload.document)
          setPaths(payload.paths)
          setHistory(payload.history || [])
          setAnalysis(payload.analysis ?? null)
          setGuardConfig(payload.guardConfig ?? null)
          setQuickCheck(payload.quickCheck ?? null)
          if (action?.action !== "analysis.draft") setDialog(null)
          setNotice(successText)
        } catch (err) {
          if (action?.action === "guardConfig.start") guardPreviewAutoRef.current = false
          setError(err.message || String(err))
          if (err && err.status === 409) await reload()
        } finally {
          setBusy(false)
        }
      }

      function closeDialog() {
        if (busy) return
        setDialog(null)
        setError("")
      }

      function openDialog(next) {
        setError("")
        setDialog(next)
      }

      function toggleExpanded(id) {
        setExpanded(current => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      function changeScope(value) {
        if (value === "__global") {
          if (scope.kind === "global") return
          setScope({ kind: "global" })
        } else {
          const workspace = workspaces.find(item => item.path === value)
          if (!workspace) return
          setScope({ kind: "project", workspacePath: workspace.path, workspaceTitle: workspace.title })
        }
        setDoc(null)
        setLoading(true)
        setLoadError("")
        setCandidates([])
        setPickedCandidates(new Set())
        setExpanded(new Set())
        setHistory([])
        setAnalysis(null)
        setGuardConfig(null)
        setQuickCheck(null)
        setDialog(null)
        setQuery("")
        setError("")
        setNotice("")
        setImportError("")
      }

      if (loading && !doc) {
        return h("div", { className: "rcx-section" },
          h("h2", { className: "rcx-heading" }, "规则管理"),
          h("p", { className: "rcx-intro" }, "加载中…"),
        )
      }
      if (loadError && !doc) {
        return h("div", { className: "rcx-section" },
          h("h2", { className: "rcx-heading" }, "规则管理"),
          h("p", { className: "rcx-error", role: "alert" }, "加载规则数据失败：" + loadError),
          h("div", null, h(Button, { variant: "primary", size: "sm", onClick: () => { void reload() } }, "重试")),
        )
      }
      if (!doc) return null

      const rules = Array.isArray(doc.rules) ? doc.rules : []
      const categories = Array.isArray(doc.categories) ? doc.categories : []
      const allL0 = orderRules(rules.filter(rule => rule.level === "L0"))
      const allL1 = rules.filter(rule => rule.level === "L1")
      const queryText = query.trim().toLowerCase()
      const textHit = value => !queryText || String(value ?? "").toLowerCase().includes(queryText)
      const ruleHit = rule => textHit(rule.number) || textHit(rule.title) || textHit(rule.content)
      const l0 = allL0.filter(ruleHit)
      const l1 = allL1.filter(ruleHit)
      const visibleCategories = categories.filter(cat => textHit(cat.name) || textHit(cat.description) || textHit(cat.examples) || l1.some(rule => rule.categoryId === cat.id))
      const l0Chars = allL0.reduce((total, rule) => total + String(rule.title ?? "").length + String(rule.content ?? "").length, 0)
      const importedSources = new Set(Array.isArray(doc.sources) ? doc.sources : [])

      function analysisGateReason() {
        if (doc.initialization?.status === "pending") {
          return "规则初始化尚未完成，当前范围还没有结构化的 L0/L1 规则，一键解析暂不可用。请等待自动分类完成，或先取消自动分类后手工新增 L0/L1 规则。"
        }
        if (rules.length === 0) {
          if (scope.kind === "project") {
            const hasCandidates = candidates.some(item => !importedSources.has(item.relative))
            return hasCandidates
              ? "当前项目级规则库还是空的，还没有按 L0/L1 结构化的规则，一键解析暂不可用。请先在上方「项目级候选指令文件」中勾选文件并点击「预览并导入所选文件」，确认分级后再使用。"
              : "当前项目级规则库还是空的，还没有按 L0/L1 结构化的规则，一键解析暂不可用。请先手工新增项目级 L0/L1 规则后再使用。"
          }
          return "当前用户级规则库还是空的，还没有按 L0/L1 结构化的规则，一键解析暂不可用。请先完成初始化或手工新增 L0/L1 规则后再使用。"
        }
        if (guardConfig?.status === "running") return "工具义务配置分析正在进行中，请等待完成或查看建议后再一键解析。"
        return ""
      }
      const analysisGate = analysisGateReason()

      function guardConfigGateReason() {
        if (doc.initialization?.status === "pending") {
          return "规则初始化尚未完成，当前范围还没有结构化的 L0/L1 规则，一键配置工具义务暂不可用。请等待自动分类完成，或先取消自动分类后手工新增 L0/L1 规则。"
        }
        if (rules.length === 0) {
          if (scope.kind === "project") {
            const hasCandidates = candidates.some(item => !importedSources.has(item.relative))
            return hasCandidates
              ? "当前项目级规则库还是空的，还没有按 L0/L1 结构化的规则，一键配置工具义务暂不可用。请先在上方「项目级候选指令文件」中勾选文件并点击「预览并导入所选文件」，确认分级后再使用。"
              : "当前项目级规则库还是空的，还没有按 L0/L1 结构化的规则，一键配置工具义务暂不可用。请先手工新增项目级 L0/L1 规则后再使用。"
          }
          return "当前用户级规则库还是空的，还没有按 L0/L1 结构化的规则，一键配置工具义务暂不可用。请先完成初始化或手工新增 L0/L1 规则后再使用。"
        }
        if (rules.every(rule => Array.isArray(rule?.guard?.obligations) && rule.guard.obligations.length > 0)) {
          return "当前范围的所有规则都已有 guard.obligations，无需重复一键配置。"
        }
        if (analysis?.status === "running") return "规则解析正在进行中，请等待完成后再配置工具义务。"
        return ""
      }
      const guardConfigGate = guardConfigGateReason()

      function toggleCandidate(relative) {
        setPickedCandidates(current => {
          const next = new Set(current)
          if (next.has(relative)) next.delete(relative)
          else next.add(relative)
          return next
        })
      }

      async function importPicked() {
        if (pickedCandidates.size === 0) return
        const files = [...pickedCandidates]
        setBusy(true)
        setError("")
        setNotice("")
        setImportError("")
        try {
          const payload = await apiRequest({ action: "project.import.preview", files }, scope)
          const preview = payload.importPreview
          if (!preview || !preview.data) throw new Error("服务器未返回导入预览")
          setDialog({
            kind: "rule-import",
            data: preview.data,
            fileName: files.join("、"),
            sourceKind: preview.sourceKind,
            sourceLabel: preview.sourceLabel,
            recommendations: preview.recommendations || {},
            notes: preview.notes || [],
            defaultCategory: preview.defaultCategory || null,
            existingCategories: categories,
            projectImport: { files },
            targetLabel: "项目级 · " + (scope.workspaceTitle || scope.workspacePath),
            existingRuleCount: rules.length,
            existingCategoryCount: categories.length,
          })
          setPickedCandidates(new Set())
        } catch (err) {
          setImportError("加载项目级候选预览失败：" + (err && err.message ? err.message : String(err)))
        } finally {
          setBusy(false)
        }
      }

      function exportRules() {
        try {
          const data = buildRuleExportData(doc, scope.kind)
          const stamp = new Date().toISOString().replace(/[:.]/g, "-")
          const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" })
          const url = URL.createObjectURL(blob)
          const link = document.createElement("a")
          link.href = url
          link.download = "dsh-rule-context-" + (scope.kind === "project" ? "project" : "global") + "-" + stamp + ".json"
          document.body.appendChild(link)
          link.click()
          link.remove()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
          setImportError("")
          setNotice("已导出当前范围的规则")
        } catch (err) {
          setImportError("导出失败：" + (err && err.message ? err.message : String(err)))
        }
      }

      async function handleImportFileChange(event) {
        const file = event.target.files && event.target.files[0]
        event.target.value = ""
        if (!file) return
        setImportError("")
        setBusy(true)
        try {
          if (file.size > 4 * 1024 * 1024) throw new Error("文件超过 4 MB 上限")
          const payload = await apiRequest({
            action: "rule.import.preview",
            fileName: file.name,
            text: await file.text(),
          }, scope)
          const preview = payload.importPreview
          if (!preview || !preview.data) throw new Error("服务器未返回导入预览")
          setError("")
          setDialog({
            kind: "rule-import",
            data: preview.data,
            fileName: file.name,
            sourceKind: preview.sourceKind,
            sourceLabel: preview.sourceLabel,
            recommendations: preview.recommendations || {},
            notes: preview.notes || [],
            defaultCategory: preview.defaultCategory || null,
            existingCategories: categories,
            targetLabel: scope.kind === "project"
              ? "项目级 · " + (scope.workspaceTitle || scope.workspacePath)
              : "用户全局规则",
            existingRuleCount: rules.length,
            existingCategoryCount: categories.length,
          })
        } catch (err) {
          setImportError("导入文件无效：" + (err && err.message ? err.message : String(err)))
        } finally {
          setBusy(false)
        }
      }

      function openRuleEditor(mode, rule, level, categoryId) {
        openDialog({ kind: "rule", mode, rule, level, categoryId })
      }

      function openRuleAdd(level, categoryId) {
        openDialog({ kind: "rule", mode: "add", level, categoryId })
      }

      function renderRule(rule) {
        const isOpen = expanded.has(rule.id)
        const isL0 = rule.level === "L0"
        const actions = [
          h(Button, { key: "edit", size: "sm", variant: "ghost", "aria-label": "编辑规则 " + rule.title, onClick: () => openRuleEditor("edit", rule, rule.level, rule.categoryId) }, "编辑"),
        ]
        if (isL0) {
          actions.push(h(Button, {
            key: "demote",
            size: "sm",
            variant: "ghost",
            onClick: () => openDialog({ kind: "move-to-l1", rule }),
          }, "降级到 L1"))
        } else {
          actions.push(h(Button, {
            key: "promote",
            size: "sm",
            variant: "ghost",
            onClick: () => openDialog({
              kind: "confirm",
              title: "提升为 L0 规则底座",
              message: "提升后，此规则将进入每次会话都会自动加载的 L0 规则底座。标题、正文和编号不变。确认提升吗？",
              confirmLabel: "确认提升",
              action: { action: "rule.move", id: rule.id, level: "L0" },
            }),
          }, "提升到 L0"))
        }
        actions.push(h(Button, {
          key: "delete",
          size: "sm",
          variant: "ghost",
          "aria-label": "删除规则 " + rule.title,
          onClick: () => openDialog({
            kind: "confirm",
            title: "删除规则",
            message: "确定删除规则「" + rule.number + ". " + rule.title + "」吗？" + (isL0 ? "删除后它将不再出现在每次会话加载的 L0 底座中。" : "删除后它将从所属的 L1 任务分类中移除。") + "此操作不可恢复。",
            references: findRuleReferences(rule, rules),
            confirmLabel: "确认删除",
            action: { action: "rule.delete", id: rule.id },
          }),
        }, "删除"))
        return h("div", { className: "rcx-rule", key: rule.id },
          h("div", { className: "rcx-rule-head" },
            h("button", {
              type: "button",
              className: "rcx-rule-toggle",
              "aria-expanded": isOpen,
              onClick: () => toggleExpanded(rule.id),
            },
              h("span", { className: "rcx-num" }, String(rule.number) + "."),
              h("span", { className: "rcx-rule-title" }, rule.title),
              rule.guard?.confirmBefore?.length || rule.guard?.obligations?.length
                ? h("span", { className: "rcx-tag" }, "门禁 " + [
                    ...(rule.guard.confirmBefore?.length ? [rule.guard.confirmBefore.join(" / ")] : []),
                    ...(rule.guard.obligations?.length ? ["工具义务 " + rule.guard.obligations.length + " 项"] : []),
                  ].join(" · "))
                : null,
              h("span", { className: "rcx-chevron" }, isOpen ? "收起" : "展开"),
            ),
            h("div", { className: "rcx-rule-actions" }, actions),
          ),
          isOpen ? h("pre", { className: "rcx-content" }, rule.content) : null,
        )
      }

      function renderL0() {
        return h("div", { className: "rcx-panel", role: "tabpanel", "aria-label": "L0 规则底座" },
          h("div", { className: "rcx-toolbar" },
            h("p", { className: "rcx-hint" }, "以下规则每次会话自动加载。"),
            h(Button, { variant: "primary", size: "sm", onClick: () => openRuleAdd("L0", null) }, "新增 L0 规则"),
          ),
          h("p", { className: "rcx-hint" + (l0Chars > L0_BUDGET ? " rcx-budget-over" : "") },
            "L0 当前约 " + l0Chars + " 字 / 建议上限 " + L0_BUDGET + " 字。"
              + (l0Chars > L0_BUDGET ? " 已超出预算，请精简规则或降级为 L1。" : "")),
          l0.length > 0
            ? h("div", { className: "rcx-card" }, l0.map(renderRule))
            : h("p", { className: "rcx-empty" }, queryText ? "没有匹配的 L0 规则。" : "L0 规则底座为空。"),
        )
      }

      function renderL1() {
        return h("div", { className: "rcx-panel", role: "tabpanel", "aria-label": "L1 任务分类" },
          h("div", { className: "rcx-toolbar" },
            h("p", { className: "rcx-hint" }, "L1 规则按任务分类按需加载。分类名称与说明会写入 L0 底座的「任务分类路由」。"),
            h(Button, { variant: "primary", size: "sm", onClick: () => openDialog({ kind: "category", mode: "add" }) }, "新增任务分类"),
          ),
          visibleCategories.length === 0
            ? h("p", { className: "rcx-empty" }, queryText ? "没有匹配的 L1 分类或规则。" : "还没有 L1 任务分类。点击「新增任务分类」开始。")
            : visibleCategories.map(cat => {
                const own = orderRules(l1.filter(rule => rule.categoryId === cat.id))
                return h("div", { className: "rcx-card", key: cat.id },
                  h("div", { className: "rcx-card-head" },
                    h("h3", { className: "rcx-cat-title" }, cat.name, h("span", { className: "rcx-count" }, own.length + " 条")),
                    cat.description ? h("p", { className: "rcx-desc" }, cat.description) : h("p", { className: "rcx-desc" }, "未填写分类说明。"),
                    h("div", { className: "rcx-cat-actions" },
                      h(Button, { size: "sm", variant: "ghost", onClick: () => openRuleAdd("L1", cat.id) }, "新增规则"),
                      h(Button, { size: "sm", variant: "ghost", onClick: () => openDialog({ kind: "category", mode: "edit", category: cat }) }, "编辑分类"),
                      h(Button, { size: "sm", variant: "ghost", onClick: () => openDialog({
                        kind: "confirm",
                        title: "删除任务分类",
                        message: "确定删除任务分类「" + cat.name + "」吗？分类下的 " + own.length + " 条 L1 规则会一并删除。此操作不可恢复。",
                        confirmLabel: "确认删除",
                        action: { action: "category.delete", id: cat.id },
                      }) }, "删除分类"),
                    ),
                  ),
                  own.length > 0 ? own.map(renderRule) : h("p", { className: "rcx-empty" }, "该分类还没有规则。"),
                )
              }),
        )
      }

      function renderAnalysis() {
        if (!analysis) {
          return h("div", { className: "rcx-card rcx-analysis" },
            h("h3", { className: "rcx-analysis-title" }, "规则解析"),
            h("p", { className: "rcx-desc" }, "「一键解析」会新建一个本地 DSH 分析会话，只读分析当前范围的规则，并提交结构化的重复、冲突、冗余与分类问题报告。不会自动修改任何规则。"),
            analysisGate ? h("p", { className: "rcx-hint", id: "rcx-analysis-gate", role: "status" }, analysisGate) : null,
          )
        }
        const applied = Boolean(analysis.appliedAt)
        const stale = !applied && Number.isFinite(analysis.revision) && analysis.revision !== (Number.isFinite(doc.revision) ? doc.revision : 0)
        const report = analysis.report
        const statusName = applied ? "已应用" : analysis.status === "running" ? "进行中" : analysis.status === "done" ? "已完成" : analysis.status === "failed" ? "失败" : String(analysis.status || "未知")
        const canOpenSession = typeof analysis.sessionId === "string" && analysis.sessionId.length > 0
        const draftRequested = Boolean(analysis.draftAt)
        const draft = analysis.draft
        const hasDraft = Boolean(draft && Array.isArray(draft.changes) && draft.changes.length > 0)
        const canViewReport = analysis.status === "done" && Boolean(report)
        const converged = report?.convergence?.status === "converged"
        const openSession = () => {
          if (clientContext?.uiWorkspace?.openSession && canOpenSession) clientContext.uiWorkspace.openSession(analysis.sessionId)
        }
        return h("div", { className: "rcx-card rcx-analysis", role: "region", "aria-label": "规则解析" },
          h("div", { className: "rcx-analysis-head" },
            h("h3", { className: "rcx-analysis-title" }, "规则解析 · " + statusName),
            h("span", { className: "rcx-count" }, "revision " + analysis.revision),
            stale ? h("span", { className: "rcx-tag rcx-budget-over" }, "已过期") : null,
            converged ? h("span", { className: "rcx-tag" }, "已收敛") : null,
            h("div", { className: "rcx-analysis-head-actions" },
              canViewReport ? h(Button, { size: "sm", variant: "primary", onClick: () => openDialog({ kind: "analysis-report" }) }, "查看解析结果") : null,
              hasDraft ? h(Button, { size: "sm", variant: "outline", onClick: () => openDialog({ kind: "analysis-apply" }) }, "查看优化稿") : null,
              canOpenSession ? h(Button, { size: "sm", variant: "outline", onClick: openSession }, "查看解析会话") : null,
            ),
          ),
          analysisGate ? h("p", { className: "rcx-hint", id: "rcx-analysis-gate", role: "status" }, analysisGate) : null,
          analysis.status === "running" ? h(React.Fragment, null,
            h("p", { className: "rcx-desc" }, "已创建一个新的本地解析会话，正在分析规则。完成后本卡片会自动刷新；也可以稍后回来查看。"),
          ) : null,
          analysis.status === "failed" ? h("p", { className: "rcx-error", role: "alert" }, analysis.error || "规则解析失败，请重新点击「一键解析」。") : null,
          applied ? h("p", { className: "rcx-hint" }, "已应用优化稿，revision " + (analysis.appliedRevision ?? "?") + "。请重新点击「一键解析」核验：新一轮会标出已解决、仍存在和新增的问题。") : null,
          canViewReport && !hasDraft && draftRequested
            ? h("p", { className: "rcx-desc", role: "status" }, "已请求生成优化稿，完成后可在「查看解析结果」中查看；同一份解析报告不会重复发起生成。")
            : null,
          canViewReport && !hasDraft && !draftRequested && !stale && converged
            ? h("p", { className: "rcx-hint" }, "已达收敛条件：没有 blocker/major，且 L0 在预算内；剩余轻微项只记录，无需继续生成优化稿。")
            : null,
          canViewReport && !hasDraft && !draftRequested && !stale && !converged
            ? h("p", { className: "rcx-hint" }, "解析结果已生成。点击「查看解析结果」可查看结论并生成优化稿。")
            : null,
          canViewReport && hasDraft && !applied
            ? h("p", { className: "rcx-hint" }, "结构化优化稿已生成。点击「查看优化稿」预览改动并一键应用。")
            : null,
          canViewReport && stale
            ? h("p", { className: "rcx-hint" }, "规则已变更，报告对应旧 revision，请重新点击「一键解析」。")
            : null,
        )
      }

      function renderGuardConfig() {
        if (!guardConfig) return null
        const suggestions = Array.isArray(guardConfig.suggestions) ? guardConfig.suggestions : []
        const applied = Boolean(guardConfig.appliedAt)
        const stale = !applied && Number.isFinite(guardConfig.revision) && guardConfig.revision !== (Number.isFinite(doc.revision) ? doc.revision : 0)
        const running = guardConfig.status === "running"
        const statusName = applied ? "已应用" : running ? "进行中" : guardConfig.status === "done" ? "已完成" : guardConfig.status === "failed" ? "失败" : String(guardConfig.status || "未知")
        const canOpenSession = typeof guardConfig.sessionId === "string" && guardConfig.sessionId.length > 0
        const openSession = () => {
          if (clientContext?.uiWorkspace?.openSession && canOpenSession) clientContext.uiWorkspace.openSession(guardConfig.sessionId)
        }
        return h("div", { className: "rcx-card rcx-analysis", role: "region", "aria-label": "工具义务配置" },
          h("div", { className: "rcx-analysis-head" },
            h("h3", { className: "rcx-analysis-title" }, "工具义务配置 · " + statusName),
            h("span", { className: "rcx-count" }, "revision " + guardConfig.revision),
            stale ? h("span", { className: "rcx-tag rcx-budget-over" }, "已过期") : null,
            suggestions.length > 0 ? h("span", { className: "rcx-tag" }, "建议 " + suggestions.length + " 条") : null,
            h("div", { className: "rcx-analysis-head-actions" },
              guardConfig.status === "done"
                ? h(Button, { size: "sm", variant: "primary", onClick: () => openDialog({ kind: "guard-config" }) }, applied ? "查看已应用建议" : suggestions.length > 0 ? "查看配置建议" : "查看结果")
                : null,
              canOpenSession ? h(Button, { size: "sm", variant: "outline", onClick: openSession }, "查看分析会话") : null,
            ),
          ),
          running ? h("p", { className: "rcx-desc" }, "已创建一个新的本地分析会话，正在根据规则正文生成工具义务建议。完成后会自动打开预览；也可以稍后回来查看。") : null,
          guardConfig.status === "failed" ? h("p", { className: "rcx-error", role: "alert" }, guardConfig.error || "工具义务配置分析失败，请重新点击「一键配置工具义务」。") : null,
          applied ? h("p", { className: "rcx-hint" }, "已应用工具义务配置，revision " + (guardConfig.appliedRevision ?? "?") + "。") : null,
          stale ? h("p", { className: "rcx-hint" }, "规则已变更，这份建议对应旧 revision，请重新点击「一键配置工具义务」。") : null,
          guardConfig.status === "done" && !applied && !stale && suggestions.length === 0
            ? h("p", { className: "rcx-hint" }, "本次分析没有找到适合用现有 guard 能力稳定表达的硬性工具义务，没有可应用的配置。")
            : null,
          guardConfig.status === "done" && !applied && !stale && suggestions.length > 0
            ? h("p", { className: "rcx-hint" }, "已生成 " + suggestions.length + " 条规则的义务建议。请先查看配置建议并预览，再点击「一键应用」；不会自动静默修改规则。")
            : null,
        )
      }

      function renderQuickCheck() {
        if (!quickCheck) return null
        const issues = Array.isArray(quickCheck.issues) ? quickCheck.issues : []
        if (issues.length === 0) return h("p", { className: "rcx-hint" }, "本地快检：未发现明显问题。")
        return h("details", { className: "rcx-quickcheck" },
          h("summary", { className: "rcx-label" }, "本地快检发现 " + issues.length + " 项"),
          h("ul", { className: "rcx-issue-list" }, issues.map((issue, index) => h("li", { className: "rcx-issue", key: "issue-" + index }, issue.message))),
        )
      }

      let activeDialog = null
      if (dialog) {
        const common = { busy, error, onClose: closeDialog, onSubmit: submitAction }
        if (dialog.kind === "rule") activeDialog = h(RuleEditorDialog, { ...common, dialog, categories, l0Chars, key: "rule-" + (dialog.rule ? dialog.rule.id : "new") })
        else if (dialog.kind === "category") activeDialog = h(CategoryEditorDialog, { ...common, dialog, key: "category-" + (dialog.category ? dialog.category.id : "new") })
        else if (dialog.kind === "move-to-l1") activeDialog = h(MoveToL1Dialog, { ...common, dialog, categories, key: "move-" + dialog.rule.id })
        else if (dialog.kind === "confirm") activeDialog = h(ConfirmDialog, { ...common, dialog, key: "confirm-" + (dialog.action && dialog.action.action) + "-" + (dialog.action && dialog.action.id) })
        else if (dialog.kind === "history") activeDialog = h(HistoryDialog, { ...common, history, currentRevision: Number.isFinite(doc.revision) ? doc.revision : 0, key: "history" })
        else if (dialog.kind === "analysis-report") activeDialog = h(AnalysisReportDialog, { ...common, analysis, doc, onOpenDraft: () => openDialog({ kind: "analysis-apply" }), key: "analysis-report" })
        else if (dialog.kind === "analysis-apply") activeDialog = h(AnalysisApplyDialog, { ...common, analysis, doc, key: "analysis-apply" })
        else if (dialog.kind === "guard-config") activeDialog = h(GuardConfigDialog, { ...common, guardConfig, doc, key: "guard-config" })
        else if (dialog.kind === "rule-import") activeDialog = h(ImportRulesDialog, { ...common, dialog, key: "rule-import" })
      }

      return h(React.Fragment, null,
        h("div", { className: "rcx-section" },
          h("h2", { className: "rcx-heading" }, "规则管理"),
          h("p", { className: "rcx-intro" }, "用户全局规则与项目级规则都按「L0 规则底座 + L1 任务分类」管理：每次会话自动加载当前范围的 L0；L1 规则不预载，而是按底座的「任务分类路由」调用 rule_context_load 按需加载。也可以用「一键解析」对已按 L0/L1 结构化的当前范围规则做只读分析并给出优化建议。"),
          h("div", { className: "rcx-scope-row" },
            h("label", { className: "rcx-field rcx-scope-select" },
              h("span", { className: "rcx-label" }, "管理范围"),
              h("select", {
                className: "rcx-select",
                value: scope.kind === "project" ? scope.workspacePath : "__global",
                "aria-label": "规则管理范围",
                onChange: event => changeScope(event.target.value),
                disabled: busy,
              },
                h("option", { value: "__global" }, "用户全局规则"),
                workspaces.map(workspace => h("option", { key: workspace.path, value: workspace.path },
                  "项目级 · " + workspace.title + " · " + workspace.path)),
              ),
            ),
            h("p", { className: "rcx-hint" }, scope.kind === "project"
              ? "项目级规则只归属于这个工作区的会话；原项目的 AGENTS.md 等文件不会被改写。"
              : "全局规则对所有会话生效；不改写任何工作区的 AGENTS.md。"),
          ),
          scope.kind === "project" ? h("div", { className: "rcx-card" },
            h("div", { className: "rcx-card-head" },
              h("h3", { className: "rcx-cat-title" }, "项目级候选指令文件",
                h("span", { className: "rcx-count" }, candidates.length + " 个")),
              h("p", { className: "rcx-desc" }, "扫描当前工作区的根目录和嵌套目录（跳过 .git、node_modules、构建目录等），发现 AGENTS.md / CLAUDE.md 等候选指令文件后，可按需导入。导入只读取内容，不修改原文件。"),
            ),
            h("details", { className: "rcx-candidates", open: candidates.length > 0 && rules.length === 0 },
              h("summary", { className: "rcx-label" }, candidates.length > 0 ? "查看并选择候选文件" : "未发现候选文件"),
              candidates.length > 0 ? h("div", { className: "rcx-candidate-list" },
                candidates.map(item => {
                  const imported = importedSources.has(item.relative)
                  return h("label", { key: item.relative, className: "rcx-candidate" },
                    h("input", {
                      type: "checkbox",
                      checked: imported || pickedCandidates.has(item.relative),
                      disabled: imported || busy,
                      onChange: () => toggleCandidate(item.relative),
                    }),
                    h("span", { className: "rcx-candidate-path" }, item.relative),
                    h("span", { className: "rcx-candidate-size" }, item.size + " B" + (imported ? " · 已导入" : "")),
                  )
                }),
              ) : null,
            ),
            candidates.length > 0 ? h("div", { className: "rcx-actions rcx-candidate-actions" },
              h(Button, {
                size: "sm",
                variant: "primary",
                disabled: busy || pickedCandidates.size === 0,
                onClick: () => { void importPicked() },
              }, busy ? "加载预览中…" : "预览并导入所选文件（" + pickedCandidates.size + "）"),
              h("span", { className: "rcx-hint" }, "先按内容推荐 L0/L1 分级，在预览中确认或修改后写入；文件只读不改。"),
            ) : null,
          ) : null,
          initializationPending ? h(React.Fragment, null,
            h("p", { className: "rcx-intro", role: "status" }, "首次初始化正在进行：原 AGENTS.md 已备份并临时整份保留为一条 L0，自动分类会话正在运行；提交后本页会自动刷新。"),
            h("div", { className: "rcx-actions" },
              h(Button, { size: "sm", variant: "outline", disabled: busy, onClick: () => submitAction({ action: "initialization.retry" }) }, "重新发起自动分类"),
              h(Button, { size: "sm", variant: "outline", disabled: busy, onClick: () => submitAction({ action: "initialization.cancel" }) }, "取消自动分类"),
            ),
          ) : null,
          doc.initialization?.status === "fallback" ? h(React.Fragment, null,
            h("p", { className: "rcx-error", role: "alert" }, "自动分类未完成：" + (doc.initialization.message || "自动分类会话未成功启动，已保留整份旧规则为一条 L0 兜底规则；你可以在本页手工分级分类。")),
            h("div", { className: "rcx-actions" },
              h(Button, { size: "sm", variant: "outline", disabled: busy, onClick: () => submitAction({ action: "initialization.retry" }) }, "重试自动分类"),
            ),
          ) : null,
          h("div", { className: "rcx-stats" },
            h("span", null, "L0 规则底座 " + allL0.length + " 条"),
            h("span", null, "L1 任务分类 " + categories.length + " 个"),
            h("span", null, "L1 规则 " + allL1.length + " 条"),
            notice ? h("span", { className: "rcx-notice", role: "status" }, notice) : null,
          ),
          renderAnalysis(),
          renderGuardConfig(),
          renderQuickCheck(),
          h("div", { className: "rcx-tabs", role: "tablist", "aria-label": "规则分级" },
            h("button", { type: "button", role: "tab", "aria-selected": tab === "L0", "data-active": tab === "L0", className: "rcx-tab", onClick: () => setTab("L0") }, "L0 规则底座"),
            h("button", { type: "button", role: "tab", "aria-selected": tab === "L1", "data-active": tab === "L1", className: "rcx-tab", onClick: () => setTab("L1") }, "L1 任务分类"),
          ),
          h("div", { className: "rcx-toolbar" },
            h("div", { className: "rcx-search" },
              h(Input, {
                value: query,
                onChange: event => setQuery(event.target.value),
                placeholder: "搜索规则标题、正文或分类…",
                "aria-label": "搜索规则",
              }),
            ),
            query ? h(Button, { size: "sm", variant: "ghost", onClick: () => setQuery("") }, "清空搜索") : null,
            h(Button, {
              size: "sm",
              variant: "outline",
              disabled: busy || analysis?.status === "running" || guardConfigRunning || Boolean(analysisGate),
              title: analysisGate || (guardConfigRunning ? "工具义务配置分析正在进行中，请等待完成后再一键解析。" : undefined),
              "aria-describedby": analysisGate ? "rcx-analysis-gate" : undefined,
              onClick: () => { void submitAction({ action: "analysis.start" }, "已发起规则解析会话") },
            }, analysis?.status === "running" ? "解析中…" : "一键解析"),
            h(Button, {
              size: "sm",
              variant: "outline",
              disabled: busy || guardConfigRunning || Boolean(guardConfigGate),
              title: guardConfigGate || undefined,
              onClick: () => {
                guardPreviewAutoRef.current = true
                void submitAction({ action: "guardConfig.start" }, "已发起工具义务配置分析")
              },
            }, guardConfigRunning ? "配置分析中…" : "一键配置工具义务"),
            h(Button, { size: "sm", variant: "outline", onClick: () => openDialog({ kind: "history" }) }, "历史版本 · revision " + (Number.isFinite(doc.revision) ? doc.revision : 0)),
            h(Button, { size: "sm", variant: "outline", disabled: busy, onClick: exportRules }, "导出规则"),
            h(Button, {
              size: "sm",
              variant: "outline",
              disabled: busy || initializationPending,
              onClick: () => { setImportError(""); if (importInputRef.current) importInputRef.current.click() },
            }, "导入规则"),
          ),
          h("input", {
            ref: importInputRef,
            type: "file",
            accept: ".json,.yaml,.yml,.md,.markdown,.txt,.mdc,.cursorrules,.windsurfrules,.clinerules,application/json,text/markdown,text/plain,application/yaml,text/yaml",
            style: { display: "none" },
            "aria-label": "选择规则文件",
            onChange: handleImportFileChange,
          }),
          importError ? h("p", { className: "rcx-error", role: "alert" }, importError) : null,
          loadError ? h("p", { className: "rcx-error", role: "alert" }, loadError) : null,
          tab === "L0" ? renderL0() : renderL1(),
          h("p", { className: "rcx-footer-note" },
            "保存后立即写入规则数据与 L0 底座文件，对之后的请求和会话生效；当前已加载的上下文不会回溯改变。",
            paths ? " 数据：" + paths.data + "；底座：" + paths.agents : "",
          ),
        ),
        activeDialog,
      )
    }

    function apply(ctx) {
      clientContext = ctx
      if (typeof document !== "undefined" && !document.getElementById("dsh-rule-context-style")) {
        const style = document.createElement("style")
        style.id = "dsh-rule-context-style"
        style.textContent = CSS
        document.head.appendChild(style)
      }
      ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "rule-context",
        order: 25,
        label: () => "规则管理",
      }, RuleContextSection))
    }

    const inject = ["slots", "uiWorkspace"]
    exports.apply = apply
    exports.inject = inject
    exports.__testing = { findRuleReferences, buildRuleExportData, parseRuleExportFile, createImportCategoryDraft }
    return module.exports
  },
})
