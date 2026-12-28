# dsh-rule-context

为 [DeepSeek Harness](https://github.com/deepseek-ai/dsh) 提供用户级与项目级规则管理的插件：把每次会话都必须遵守的 **L0 规则底座**与按任务类型加载的 **L1 任务分类规则**分开，避免把所有规则一次性注入上下文；并支持规则管理、历史版本、项目级候选导入、每轮路由与 skill 目录核验门禁、规则确认/执行门禁、通用工具义务门禁、规则强化解析、通用规则提炼与一键解析的覆盖复核闭环。

## 功能

- **规则管理设置页**：设置 → 规则管理。可选择「用户全局规则」或某个工作区的「项目级规则」，按 L0 规则底座、L1 任务分类查看规则。
- **项目级规则**：按工作区管理；工作区根目录和嵌套目录中的 `AGENTS.md` / `CLAUDE.md` / `AGENTS.local.md` / `CLAUDE.local.md` 会列为候选，显式勾选后先预览按内容推荐的 L0/L1 级别（可逐条修改），确认后才按 Markdown 标题块导入为项目级规则。**只读取这些文件，不会改写它们**。项目级 L0 在该工作区会话的首步自动注入；L1 用 `rule_context_load` 的 `scope: "project"` 按需加载。
- **完整管理操作**：新增、编辑、删除规则；新增、编辑、删除任务分类；L1 提升为 L0、L0 降级为 L1（降级时必须选择任务分类）。删除规则前会检查其他规则中可能对它的引用（规则 ID、完整标题或「第 N 节」），提示删除后会产生悬空引用并建议用「一键解析」优化；提示不阻止删除。
- **规则导出 / 导入**：规则管理页工具栏可把当前管理范围（用户全局或项目级）导出为 JSON，包含分类、规则及 nextNumber。导入时除本插件导出的 JSON 外，还支持 Markdown/纯文本（`.md`、`.markdown`、`.txt`、`.cursorrules`、`.windsurfrules`、`.clinerules`）、Cursor `.mdc` 和通用 JSON/YAML 规则文件；详见下方「导入外部规则」。写入前记入历史版本，导入后 revision 加 1 并重新生成底座。
- **自动生成 L0 底座**：规则保存在 `$DSH_HOME/rules/rules.json`，每次保存都会同步生成 `$DSH_HOME/AGENTS.md`。
- **按需加载 L1**：主代理先读取底座中的「任务分类路由」，再调用 `rule_context_load` 加载命中的分类。可一次加载多个相关分类；项目级规则传入 `scope: "project"`，按当前会话的 `cwd` 匹配工作区。
- **首次下载自动初始化**：没有规则数据时，插件会自动初始化；若机器上已有旧 `AGENTS.md`，会先备份并自动发起一个本地分类会话，把旧规则分到 L0 与各个 L1 分类。
- **并发保护与历史恢复**：保存时带 `expectedRevision`；过期返回 409 并刷新当前规则。每次变更前保存快照，可在设置页「历史版本」中恢复（保留最近 30 份）。
- **初始化兜底**：自动分类超过 10 分钟未提交会转为兜底状态；设置页可重试自动分类或取消。取消后旧规则仍完整保留为一条 L0。
- **底座文件一致性**：启动时若发现 `AGENTS.md` 被外部手工修改，会先备份外部文本到 `rules/backup/`，再按 `rules.json` 重建。
- **加载审计与去重**：同一会话对同一 revision 已加载的分类不会重复返回正文，日志写入 `rules/load-log.jsonl`；上下文被压缩后可用 `force: true` 重新加载。
- **路由示例与评测集**：分类可填「适用示例」，会进入底座路由与 L1 加载文本；`docs/routing-eval.json` 提供 28 条中文路由评测用例。
- **通用路由检查与执行门禁**：每条新用户消息后，先用 `rule_context_load` 完成本轮分类路由（无适用分类传 `categories: []`）；路由完成前及带门禁规则尚未取得用户确认前，写入类工具与常见构建/测试命令会被 `tools/pre-execute` 拒绝。
- **通用工具义务门禁**：规则可通过 `guard.obligations` 声明 `before-tool` / `turn-end` 的任意工具义务（`tool-called`、`args-valid`、`output-matches` 等），内置 `askUserQuestionOptions` 入参校验与 `multiDecisionQuestion` 最终答复检测；`before-tool` 可 `block`/`warn`，`turn-end` 可 `steer`/`warn`，同一轮同一义务最多纠偏一次。规则管理页支持「一键配置工具义务」批量生成建议，预览后应用。
- **skill 目录逐项核验门禁**：插件从会话的 `skill-catalog` 消息读取当前可见 skill（不硬编码名字）；每条新用户消息后，先用 `skill` 工具加载命中项，再用 `rule_context_skill_review` 提交覆盖全部可见 skill 名称的 `reviewed` 与已加载的 `selected`（没有命中传空数组）。未完成核验前同样拒绝写入类工具。
- **搜索、预算与预览**：设置页可按标题/正文/分类搜索；L0 页显示字数与 12000 字建议预算；编辑规则时显示增删行预览。
- **一键解析**：设置页点击「一键解析」会新建一个本地 DSH 分析会话，对当前范围的规则做只读分析，并提交结构化的重复、冲突、冗余、分类与路由问题报告；同时展示本地快检结果。设置页只保留「查看解析结果」「查看优化稿」等入口按钮，报告与优化稿分别在独立弹窗中查看，不再在设置页内折叠展开。解析结果弹窗内提供「生成优化稿」「查看解析会话」「查看优化稿」按钮；点击「生成优化稿」后，原解析会话用 `rule_context_analysis_draft_submit` 提交结构化优化稿，请求后按钮禁用并显示等待状态，同一报告不会重复排队。优化稿弹窗展示每条改动、正文差异与 L0 预算，并在弹窗内提供「一键应用」按钮，点击后才一次性写入规则、递增 revision 并记入历史版本。一键解析只对已按 L0/L1 结构化的范围开放：空规则库或初始化尚未完成时会禁用按钮并提示先导入或初始化，服务端也会返回 409（`RULE_CONTEXT_NOT_STRUCTURED`）。
- **一键解析的规则强化维度**：报告包含通用的 `robustness`（规则强化 / 可遵守性）类别，检查模糊条件、无边界例外、授权/停止/确认条件缺失等问题，并可在优化稿中建议补充 `guard` 执行门禁；另包含 `generalization`（通用规则提炼）类别，找出不依赖具体分类、可从 L1 提炼为常驻 L0 的通用约束，并在优化稿中建议用 `rule.add` + `rule.update` 拆分或 `rule.move` 提升；仍经用户预览确认后应用，业务专属细节保留在 L1。
- **解析—优化—应用—复核闭环**：每条 finding 带编号与 `severity`（`blocker` / `major` / `minor`）。仅 `blocker` / `major` 必须由优化稿的 `addresses` 覆盖或列入 `unresolved`；`minor` 只作为观察记录，不要求覆盖，也不允许单独驱动改动。应用后重新一键解析会把上一轮已应用报告作为基线，要求逐条判定旧 finding「仍存在 / 已解决」，并在新报告展示两类数量与新增问题；遗留问题生成优化稿时会明确要求重新设计修复，而非重复上一轮无效改动。
- **收敛判定与最小必要改动**：当没有 `blocker` / `major` 且 L0 未超预算时，报告标记 `convergence.status = "converged"`；设置卡片与解析弹窗会提示「已收敛，无需继续优化」，并隐藏/拒绝「生成优化稿」，避免持续追零制造新变更。解析提示词把 `duplicate` / `conflict` / `redundant` / `routing` / `robustness` / `generalization` / `other` 定义为检查视角而非必填清单，要求宁缺毋滥；优化稿只做 finding 直接涉及的最小必要 diff，禁止顺手全量重写、润色、扩写或为 minor 重写规则。旧报告缺少 `severity` 时按 `major` 保守处理并在界面显示「未分级」。
- **L0 预算硬约束**：L0 按标题+正文计算，建议上限 12000 字。一键解析会把当前 L0 字数与预算写入分析提示词；若已经超限，优化稿必须通过精简、合并或 `rule.move` 降级到适合的 L1 分类把 L0 压回预算内。优化稿提交和「一键应用」都会按全部改动后的文档重新计算，超限即拒绝并给出超出的字数；预览中显示应用前后的 L0 字数。
- **会话内受控写规则**：`rule_context_edit` 可在会话中按 `expectedRevision` 批量修改规则（如应用解析优化稿），一次提交只递增一次 revision 并写入历史版本。
- 本插件不再需要原先每 8 回合重申整份规则的 `rule-reminder`；`rules/load-log.jsonl` 会记录按需加载历史。

## 安装

在 DSH Desktop 中：**设置 → 插件管理 → 添加插件 → 安装第三方插件**，填入以下任一地址：

- npm 包名：`dsh-rule-context`
- GitHub：`kevin93127/dsh-rule-context`
- 本地目录：本仓库检出后的绝对路径

也可使用 DSH CLI：

```bash
dsh plugin --profile <profile> add dsh-rule-context
```

要求 DSH 运行时版本为 `>=0.2.3-alpha.4`（见 `package.json` 的 `engines.dsh`）；已在 DSH 0.2.3-alpha.4、0.3.0-rc.2、0.3.0-rc.3、0.3.0-rc.4、0.3.0-rc.5 上验证。0.4.0 系列验证发现项目级工作区枚举缺陷，暂未列入 `dsh.compatibility.dshReleases` 的兼容版本。

## 首次初始化

插件需要 DSH 宿主提供 `tools`、`webServer`、`sessionController`、`connection` 服务（调用 `connection.admit` 时还需注入 `connection.authentication`）。

1. `$DSH_HOME/rules/rules.json` 不存在，且没有旧 `$DSH_HOME/AGENTS.md` 时，会创建空规则库并生成空底座。
2. 若存在旧 `AGENTS.md`：
   - 原文会备份到 `$DSH_HOME/rules/backup/`；
   - 原文会先整份作为一条 L0 兜底规则，保证立即可用；
   - 原文会按 Markdown 标题切成文本块，保存到 `$DSH_HOME/rules/.initialization.json`；
   - 插件会用本地默认预设新建一个 DSH 会话，让它读取这些块，并通过 `rule_context_init_submit` 工具提交「分类 + 每个块的 L0/L1 指派」；
   - 提交后，兜底规则被替换为分类后的规则，底座文件也会重新生成。
3. 自动分类会话启动失败时会保留整份 L0 兜底规则，规则管理页会提示；可手工拆分或点击「重试自动分类」。
4. 自动分类 10 分钟未提交会显示超时状态，可重试或取消；重试会更新会话与 revision 基线。
5. 首次初始化提交前若手工修改过规则，自动提交会放弃覆盖，避免冲掉用户改动。

自动分类会新建本地 DSH 会话并消耗模型调用。它不会把规则上传到任何外部服务。

## 导入外部规则

设置页工具栏的「导入规则」支持：

- **本插件导出 JSON**：`format: "dsh-rule-context-export"`、`version: 1` 的导出文件，保留原有 L0/L1 与分类。
- **Markdown / 纯文本**：`.md`、`.markdown`、`.txt`、`.cursorrules`、`.windsurfrules`、`.clinerules`，按 Markdown 标题切块；没有标题时整份文本作为一条规则。
- **Cursor `.mdc`**：读取 frontmatter 的 `description`、`globs`、`alwaysApply`；`alwaysApply: true` 建议 L0，`false` 或指定 globs 时建议 L1。正文继续按 Markdown 标题切块。
- **通用 JSON / YAML**：接受规则数组、`{ "rules": [...] }`、`{ "categories": [{ "rules": [...] }] }`，以及 `title`/`name`/`heading` 与 `content`/`text`/`instruction`/`instructions`/`body`/`prompt`/`description` 等常见字段别名；不识别的结构会明确报错。

外部文件没有 L0/L1 信息时，会按内容用本地启发式给出 L0/L1 建议和理由（不调用模型），在导入预览中可逐条修改级别；L1 可选择已有分类，默认归入新建的「导入规则」分类，也可在下拉中选「＋ 新建分类…」填写名称、说明和适用示例，添加后立即分配给当前规则并随确认导入一起创建。确认前不会写入。目标范围没有既有规则时整库替换，有既有规则时可选整库替换或合并追加；同 id 规则跳过，编号冲突重新分配。预览与导入沿用当前范围的 4 MB 文件、100 个分类与 1000 条规则上限。

项目级「候选指令文件」也复用同一套推荐分级和预览弹窗；区别是只追加所选候选文件切出的规则，保留「相对路径 · 标题」来源标识，不提供整库替换；已导入过的文件（记录在 `sources`）不会再次出现在候选中。

## 数据位置

`DSH_HOME` 未设置时默认为 `~/.dsh`。

| 路径 | 用途 |
| --- | --- |
| `$DSH_HOME/rules/rules.json` | 用户全局规则唯一数据源（分类、规则、revision、初始化状态） |
| `$DSH_HOME/AGENTS.md` | 自动生成的 L0 底座，请勿手工编辑 |
| `$DSH_HOME/rules/projects/<hash>.json` | 工作区项目级规则数据源（按工作区路径 sha1 前 12 位命名） |
| `$DSH_HOME/rules/projects/<hash>.md` | 项目级 L0 底座生成文本（只用于展示，不改写工作区的 AGENTS.md） |
| `$DSH_HOME/rules/projects/<hash>.history.json` | 该工作区的项目级规则历史快照 |
| `$DSH_HOME/rules/.initialization.json` | 首次初始化的临时分类状态，完成后删除 |
| `$DSH_HOME/rules/history.json` | 最近 30 份变更前快照（历史版本恢复） |
| `$DSH_HOME/rules/analysis.json` | 用户全局规则最近一次一键解析的快照、状态与报告 |
| `$DSH_HOME/rules/projects/<hash>.analysis.json` | 对应工作区项目级规则最近一次一键解析的快照、状态与报告 |
| `$DSH_HOME/rules/load-log.jsonl` | `rule_context_load` 的会话加载审计日志（JSONL） |
| `$DSH_HOME/rules/guard-log.jsonl` | 路由门禁、规则门禁拦截与用户确认的审计日志（JSONL） |
| `$DSH_HOME/rules/backup/` | 旧规则、外部改动 AGENTS.md 的备份 |

## 路由准入

`/api/rule-context` 路由在进入业务处理前，先调用 `ctx.connection.admit(req)`，使用 DSH 宿主的 Host/Origin 围栏与浏览器认证；返回 `rejection` 的请求按其状态码（401/403/503）拒绝，不会读写规则数据。

## 路由检查与执行门禁

- 每收到新用户消息，插件在 `agent/pre-step` 注入一次**不依赖分类名的通用路由提醒**：按当前 L0 的「任务分类路由」调用 `rule_context_load`；确实没有适用 L1 时调用 `rule_context_load({ "categories": [] })` 记录空路由。
- 插件生成的 L0 底座中内置一条「执行范围变化时重新路由」通用规则：进入新的业务领域/模块、文件类型、数据源或操作类型，或用户目标扩大/改变时，在新增范围内继续写入或构建前必须重新对照分类路由；它随插件升级自动进入每次生成的 `AGENTS.md`，不写入用户的 `rules.json` 数据。
- 同一条用户消息内，成功加载**新的 skill** 后，或距上次 `rule_context_load` 已连续执行 **20 次工具调用**后，旧路由会自动失效并重置 skill 核验状态；`agent/pre-step` 会注入「路由复核」提醒，下一次写入/构建必须先重新调用 `rule_context_load` 并按要求重新核验 skill。无需重新设置分类名或关键词。
- 在完成本轮路由前，`tools/pre-execute` 会拦截 `edit`、`apply_patch`、`write`、`rule_context_edit` 与常见构建/测试命令（如 `dotnet build`、`npm test`、`pnpm build`）；只读工具不受影响。
- 插件也会捕获宿主发来的 `skill-catalog` 消息，把当前可见 skill 名称存入本轮状态；完成路由后还须调用 `rule_context_skill_review` 提交 `reviewed`（必须覆盖全部可见 skill 名称）与 `selected`（必须是已通过 `skill` 工具成功加载的子集，可以为空）。这条规则只依赖宿主实际提供的目录，不预设任何 skill 名。
- 纯继续/确认消息（如「继续」「好的，继续」「continue」，整句匹配且不带新任务内容）会继承上一轮的路由、skill 核验与确认状态，不重新注入提醒；带新内容的「继续，但把菜单也补上」仍照常重置并重新核验。
- 一次写入前若有多个前置条件未满足，`tools/pre-execute` 会在同一条拒绝里列出全部未满足项；条件满足后的同一轮后续调用不会再被同一门禁拦截。
- 规则编辑页可勾选可选的「执行门禁」：`guard.confirmBefore` 支持 `edit`、`build`。当该规则被加载后，本轮未通过 `ask_user_question` 得到用户回答前，对应操作会被拦截。它适用于任意分类和规则，不预设分类名或关键词；没有标记的规则不会触发确认拦截。
- 拦截与确认写入 `guard-log.jsonl`。门禁只拦常用编辑工具与常见构建/测试命令，不是操作系统级强制安全边界。

### 通用工具义务门禁 `guard.obligations`

除了 `confirmBefore`，规则还可用 `guard.obligations` 声明通用的工具义务。它是一个 `checkpoint → trigger → require → onViolation` 的数组，不针对特定工具写死。

- `checkpoint: "before-tool"`：在 `tools/pre-execute` 检查；`trigger` 支持 `tool`（字符串或数组）与 `argsMatch`（参数顶层字符串字段的正则）；`onViolation` 支持 `block`、`warn`。
- `checkpoint: "turn-end"`：在 `agent/turn-stopping` 检查最终答复；`trigger` 支持 `output: "multiDecisionQuestion"` 或 `always: true`；`onViolation` 支持 `steer`、`warn`。
- `require` 数组（全部满足）支持：
  - `{ "kind": "tool-called", "tool": "skill", "argsMatch": { "name": "git-commit" }, "minCalls": 1, "within": "turn" }`：本轮必须成功调用匹配的工具；只有成功的 `tool/result` 计数，被拒/失败/取消的调用不算；
  - `{ "kind": "args-valid", "validator": "askUserQuestionOptions" }`：校验当前即将调用的工具参数（仅 `before-tool`）；内置 `askUserQuestionOptions` 检查每题 2–4 个非兜底选项、首项带「（推荐）」、有 description，并有「我再想想 / 其它」兜底项；
  - `{ "kind": "output-matches", "pattern": "...", "flags": "i" }`：最终答复必须匹配正则（仅 `turn-end`）。
- `steer` 通过 `agent.steer` 追加一条 `rule-context` 内部纠偏消息并重开 step；同一轮同一 obligation 最多 steer 一次，只作用于顶层会话（跳过子代理）。该动作发生在原答复落库后，属于**发送后纠偏**，不是发送前硬拦截。
- 没有 `guard.obligations` 的规则不做额外检查；`guard` 元数据不进入 `AGENTS.md`，正常通过不增加模型调用或提示词 token。`warn` 只写 `guard-log`；`block` 会增加一次模型重试；`steer` 会增加至少一个重答 step。
- `before-tool` 会读取本轮已成功工具的历史；`turn-end` 的 `multiDecisionQuestion` 是保守文本启发式（多待拍板问句或「待确认」+多个待拍板列表项），会漏报也会误报，应按实际反馈调整阈值，不能视为零误伤承诺。规则编辑页的「高级工具门禁（JSON 数组，可选）」可配置 `obligations`，`confirmBefore` 仍可同时勾选。

示例：答题前门禁（多问题必须调用 `ask_user_question`，并检查其选项格式）。

```json
[
  {
    "id": "ask-format",
    "checkpoint": "before-tool",
    "trigger": { "tool": "ask_user_question" },
    "require": [{ "kind": "args-valid", "validator": "askUserQuestionOptions" }],
    "onViolation": "block",
    "message": "多问题提问必须使用合规选项。"
  },
  {
    "id": "ask-required",
    "checkpoint": "turn-end",
    "trigger": { "output": "multiDecisionQuestion" },
    "require": [{ "kind": "tool-called", "tool": "ask_user_question", "minCalls": 1, "within": "turn" }],
    "onViolation": "steer",
    "message": "本轮有多个待拍板问题，必须调用 ask_user_question。"
  }
]
```

示例：`git commit` 前必须先加载 `git-commit` skill。

```json
[
  {
    "id": "git-commit-skill",
    "checkpoint": "before-tool",
    "trigger": { "tool": ["bash", "pwsh"], "argsMatch": { "command": "\\bgit\\s+commit\\b" } },
    "require": [{ "kind": "tool-called", "tool": "skill", "argsMatch": { "name": "git-commit" }, "minCalls": 1, "within": "turn" }],
    "onViolation": "block",
    "message": "执行 git commit 前必须先加载 git-commit skill。"
  }
]
```

路由复核提醒现在会明确提示：已加载分类要传 `force: true` 才会重新返回规则正文；插件不会自动重放已加载规则，避免复核静默膨胀上下文。

#### 一键配置工具义务（批量生成建议，预览后应用）

- 规则管理页工具栏的「一键配置工具义务」会新建一个本地只读分析会话，读取当前管理范围（用户全局或项目级）的规则快照，按规则原文识别可用现有 `guard.obligations` 能力表达的硬性工具义务。
- 模型只能使用已支持的 `checkpoint`、`trigger`、`require`、`onViolation`、detector 与 validator；只对明确、可稳定判定的规则给建议，纯语义或建议性表述留空。`summary`、每条建议的 `evidence`（规则原文依据）与 `reason` 会一起展示。提交工具为 `rule_context_guard_config_submit`，结果写入 `rules/guard-config.json`（项目级为对应工作区文件），不会直接修改规则。
- 分析完成后自动打开预览弹窗，逐条展示规则、依据、理由与将写入的 `obligations`。点击「一键应用」后 revision 加 1，应用前状态记入历史版本；取消或关闭不修改规则。分析期间规则变化会让建议标记为过期并禁止应用，需要重新生成。
- 已有 `guard.obligations` 的规则不参与自动建议、不会被覆盖；已有 `confirmBefore` 保留。若当前范围所有规则都已有 `obligations`，按钮不可用。
- 同一时间只允许一个工具义务配置分析或规则解析任务；配置分析 15 分钟未提交会转为失败。该按钮调用模型，会消耗一次本地分析会话的 token；不使用本功能时现有规则不会产生额外配置或开销。

## 给主代理的使用方式

1. 先读 `AGENTS.md` 中的「任务分类路由」。
2. 按本次任务类型选择分类 id，例如改前端页面时加载 `code-change` 与 `frontend`：

   ```json
   { "categories": ["code-change", "frontend"] }
   ```

3. 调用 `rule_context_load`。没有命中分类时只遵守 L0 底座，不要一次加载全部 L1。
   每条新用户消息后都应重新按本轮任务路由一次；确认没有适用 L1 时传 `categories: []`。未完成本轮路由前，写入类与构建/测试工具会被拦截。
   同时逐项核对当前可见 skill：命中项先调用 `skill` 加载，再调用 `rule_context_skill_review` 提交 `reviewed`（覆盖全部可见名称）与 `selected`（已加载的命中项，可为空）。未完成 skill 核验前，写入类工具同样会被拦截。
4. 同一会话已加载同一 revision 的分类时，工具会返回提示而不重复正文；上下文被压缩需要重新注入时调用：

   ```json
   { "categories": ["code-change", "frontend"], "force": true }
   ```

5. 在某个工作区的会话中加载该工作区的项目级 L1 规则：

   ```json
   { "categories": ["项目分类 id"], "scope": "project" }
   ```

   工具用当前会话的 `agent.session.header.cwd` 匹配已登记工作区（取最长路径前缀）。项目级 L0 由插件在会话首步自动注入。

## 开发

```bash
npm test
```

测试包含初始化、revision 冲突、历史恢复、超时状态、加载去重、外部修改备份、HTTP API 与路由准入、项目级存储/候选/导入/注入、一键解析报告与门禁、结构化优化稿预览确认/应用/过期校验、受控写工具，以及路由评测集校验。

路由评测的使用与判定口径见 [`docs/routing-eval.md`](./docs/routing-eval.md)。

插件的宿主入口是 `index.mjs`，设置页入口是 `client.js`，包装声明在 `package.json` 与 `cordis.patch.yml`。

## 许可证

[MIT](./LICENSE)
