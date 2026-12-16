# dsh-rule-context

为 [DeepSeek Harness](https://github.com/deepseek-ai/dsh) 提供用户级规则管理的插件：把每次会话都必须遵守的 **L0 规则底座**与按任务类型加载的 **L1 任务分类规则**分开，避免把所有规则一次性注入上下文。

## 功能

- **规则管理设置页**：设置 → 规则管理。可按 L0 规则底座、L1 任务分类查看规则。
- **完整管理操作**：新增、编辑、删除规则；新增、编辑、删除任务分类；L1 提升为 L0、L0 降级为 L1（降级时必须选择任务分类）。
- **自动生成 L0 底座**：规则保存在 `$DSH_HOME/rules/rules.json`，每次保存都会同步生成 `$DSH_HOME/AGENTS.md`。
- **按需加载 L1**：主代理先读取底座中的「任务分类路由」，再调用 `rule_context_load` 加载命中的分类。可一次加载多个相关分类。
- **首次下载自动初始化**：没有规则数据时，插件会自动初始化；若机器上已有旧 `AGENTS.md`，会先备份并自动发起一个本地分类会话，把旧规则分到 L0 与各个 L1 分类。

## 安装

在 DSH Desktop 中：**设置 → 插件管理 → 添加插件 → 安装第三方插件**，填入以下任一地址：

- npm 包名：`dsh-rule-context`
- GitHub：`kevin93127/dsh-rule-context`
- 本地目录：本仓库检出后的绝对路径

也可使用 DSH CLI：

```bash
dsh plugin --profile <profile> add dsh-rule-context
```

## 首次初始化

插件需要 DSH 宿主提供 `tools`、`webServer`、`sessionController` 服务。

1. `$DSH_HOME/rules/rules.json` 不存在，且没有旧 `$DSH_HOME/AGENTS.md` 时，会创建空规则库并生成空底座。
2. 若存在旧 `AGENTS.md`：
   - 原文会备份到 `$DSH_HOME/rules/backup/`；
   - 原文会先整份作为一条 L0 兜底规则，保证立即可用；
   - 原文会按 Markdown 标题切成文本块，保存到 `$DSH_HOME/rules/.initialization.json`；
   - 插件会用本地默认预设新建一个 DSH 会话，让它读取这些块，并通过 `rule_context_init_submit` 工具提交「分类 + 每个块的 L0/L1 指派」；
   - 提交后，兜底规则被替换为分类后的规则，底座文件也会重新生成。
3. 自动分类会话启动失败时，会保留整份 L0 兜底规则，规则管理页也会提示；可手工继续拆分。
4. 首次初始化提交前若手工修改过规则，自动提交会放弃覆盖，避免冲掉用户改动。

自动分类会新建本地 DSH 会话并消耗模型调用。它不会把规则上传到任何外部服务。

## 数据位置

`DSH_HOME` 未设置时默认为 `~/.dsh`。

| 路径 | 用途 |
| --- | --- |
| `$DSH_HOME/rules/rules.json` | 唯一规则数据源（分类、规则、revision、初始化状态） |
| `$DSH_HOME/AGENTS.md` | 自动生成的 L0 底座，请勿手工编辑 |
| `$DSH_HOME/rules/.initialization.json` | 首次初始化的临时分类状态，完成后删除 |
| `$DSH_HOME/rules/backup/` | 旧规则与初始化前备份 |

## 给主代理的使用方式

1. 先读 `AGENTS.md` 中的「任务分类路由」。
2. 按本次任务类型选择分类 id，例如改前端页面时加载 `code-change` 与 `frontend`：

   ```json
   { "categories": ["code-change", "frontend"] }
   ```

3. 调用 `rule_context_load`。没有命中分类时只遵守 L0 底座，不要一次加载全部 L1。

## 开发

```bash
npm test
```

插件的宿主入口是 `index.mjs`，设置页入口是 `client.js`，包装声明在 `package.json` 与 `cordis.patch.yml`。

## 许可证

[MIT](./LICENSE)
