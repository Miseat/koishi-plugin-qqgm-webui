# 更新日志

## 1.2.3

正式版（收口实验版 `1.2.3-1 ~ 1.2.3-2`，closes #21）。

### 新增与优化
- **分群配置页改为动态 Schema 归类（`lib/main-schema.js`、`public/app.js`）**：
  - 新增 `inferGroupRuleSection(key, topGroupTitle)`，为 `groupRules.itemFields` 自动标记 `section`（`ai` / `words` / `moderation` / `join` / `blacklist` / `other`），优先继承主插件顶层分组名并辅以语义前缀规则与 `other` 兜底；
  - 移除 `GROUP_FUNCTIONS.keys` 静态白名单过滤，按 `field.section` 动态归类与计数，仅在存在未知新字段时显示「其他」页签，彻底解决新增分群字段（如 `aiBurstEnabled`、`aiDailyGroupTokenLimit`）被静默隐藏的问题。
- **适配主插件 14 分组导航图标（`public/app.js`）**：补齐「娱乐与互动」及 5 个 AI 子分组图标，同时保留旧分组名兼容。
- **配置标题与说明自动去重拆分（`lib/main-schema.js`、`lib/plugin-config.js`）**：新增 `splitLabelAndDesc()`，自动拆分 `短标题：正文说明`，黑字显示短标题、灰字显示正文，消除复读与逗号截断，并保护 URL 不被误切。

### 兼容性
- 100% 向后兼容 `1.2.2` 与旧版主插件；回滚可执行 `git checkout v1.2.2` 或重装 `@nestim/koishi-plugin-qqgm-webui@1.2.2`。

### 测试
- 全量 `npm test` 31/31 通过。

## 1.2.3-2（实验预发布）

> 实验分支 `exp/v1.2.3` 第二次服务器验收版本（refs #21），未发布 npm、未合并 `main`；可按 tag `v1.2.3-2` 回滚。

### 优化（refs #21）
- **配置标题与说明自动去重拆分（`lib/main-schema.js`、`lib/plugin-config.js`）**：
  - 新增 `splitLabelAndDesc()`：识别 `短标题：正文说明` 格式后，黑字只显示冒号前短标题、灰字只显示冒号后正文说明，彻底消除黑字灰字复读以及逗号截成半句的问题；兼容无冒号短句（不重复显示灰字）与 URL 前缀保护。

## 1.2.3-1（实验预发布）

> 实验分支 `exp/v1.2.3` 第一次服务器验收版本（refs #21），未发布 npm、未合并 `main`；可按 tag `v1.2.3-1` 回滚。

### 新增与修复（refs #21）
- **分群配置页改为动态 Schema 归类（`lib/main-schema.js`、`public/app.js`）**：
  - 后端新增 `inferGroupRuleSection(key, topGroupTitle)`，为 `groupRules.itemFields` 自动标记 `section`（`ai` / `words` / `moderation` / `join` / `blacklist` / `other`），优先继承主插件顶层 Schema 分组名并辅以语义前缀规则与 `other` 兜底；
  - 前端移除 `GROUP_FUNCTIONS.keys` 静态白名单过滤，按 `field.section` 动态归类与计数，仅在存在未知新字段时显示「其他」页签，彻底解决新增分群字段（如 `aiBurstEnabled`、`aiDailyGroupTokenLimit`）被静默隐藏的问题。
- **适配主插件重组后的配置分组图标（`public/app.js`）**：
  - 在 `MAIN_GROUP_ICONS` 补齐「娱乐与互动」及 5 个 AI 子分组（`AI 模型与人设`、`AI 触发与冷却`、`AI 攒批与话题`、`AI 上下文与识图`、`AI 联网与读网页`）的导航图标，同时保留旧分组名兼容。

## 1.2.2

正式版（收口实验版 `1.3.0-1 ~ 1.3.0-2` 与 Alpine 时区修复，按小版本发布为 `1.2.2`，closes #19, closes #20）。

### 新增与修复

- **配置保存自动热重载与右上角一键重载（closes #19）**：
  - 新增 `lib/reload.js`：写入 `koishi.yml` 后直接从磁盘读取最新插件配置（不调用会丢失注释的 `loader.readConfig()`），同步更新 `loader.config.plugins[instanceKey]` 并调用 `loader.reload(loader.entry, instanceKey, nextConfig)` 热重载生效；
  - 接入 `POST /api/config/main`、`POST /api/config/plugin`、`POST /api/config/memory`、`POST /api/agent/policies/rollback`、`POST /api/memory/migrate`；修改 WebUI 自身配置时延迟 150ms 热重载，避免中断当前响应；
  - 新增 `POST /api/reload`（需 token 鉴权，跳过 WebUI 自身），右上角 `⟳` 按钮升级为一键重载配置并刷新页面。
- **监控页日历范围查看/导出、每日金额明细与趋势图对齐（closes #20）**：
  - `GET /api/monitor`、`GET /api/monitor/trend`、`GET /api/monitor/export` 支持 `startDate` / `endDate`（`YYYY-MM-DD`）与 `groupId` 过滤；新增「导出今日」与「导出选定范围」CSV（保留 7 天 / 30 天快捷导出）及「每日金额与 Token 消耗」明细表格；
  - 总览与监控页趋势图统一采用 SVG 内嵌 X 轴与对齐参考线，彻底消除日期与数据点错位，并叠加橙金色「金额 (¥)」曲线与悬停浮层；
  - 修复精简容器（Alpine 未装 `tzdata`）下 SQLite `'localtime'` 静默回退 UTC 导致与 Node `TZ=Asia/Shanghai` 相差 8 小时、跨零点统计错天的问题。

### 兼容性

- 100% 向后兼容 `1.2.1`；保留历史实验标签 `v1.3.0-1` / `v1.3.0-2` 不变。回滚可执行 `git checkout v1.2.1` 或重装 `@nestim/koishi-plugin-qqgm-webui@1.2.1`。

### 测试

- 全量 `npm test` 31/31 通过。

## 1.3.0-2（实验预发布）

### 新增与修复（refs #20）

- **监控页日历自定义日期范围查看与导出（`lib/data.js`、`index.js`、`public/`）**：
  - `GET /api/monitor`、`GET /api/monitor/trend`、`GET /api/monitor/export` 均支持 `startDate` / `endDate`（`YYYY-MM-DD`）与 `groupId` 过滤；保留「今日 / 7 天 / 30 天」快速查看与快捷导出，新增「导出今日」与「导出选定范围」CSV 按钮（文件名带日期区间）。
  - 监控页新增「每日金额与 Token 消耗」明细表格，展示选定范围内每一天的调用、输入/输出/缓存/推理 Token 与费用（¥）。
- **趋势曲线图严格对齐与金额曲线**：
  - 总览页与监控页共用同一套 SVG 坐标与内嵌 X 轴刻度标签，彻底消除日期标签与数据点错位问题，并新增垂直对齐参考线与悬停数值提示。
  - 趋势图叠加橙金色「金额 (¥)」曲线（当存在费用数据时显示并在图例标注），`monitorTrend` 同步返回每日 `cost` 与 `hasCost`。
  - 修复精简容器（Alpine 未装 `tzdata`）下 SQLite `'localtime'` 静默回退 UTC 导致与 Node `TZ=Asia/Shanghai` 相差 8 小时、跨零点统计错天的问题。

## 1.3.0-1（实验预发布）

### 新增与修复（refs #19）

- **配置保存自动热重载（`lib/reload.js`）**：
  - 写完 `koishi.yml` 后直接从磁盘读取最新插件配置（不调用会丢失注释的 `loader.readConfig()`），同步更新 `loader.config.plugins[instanceKey]` 并调用 `loader.reload(loader.entry, instanceKey, nextConfig)` 热重载生效；
  - 接入 `POST /api/config/main`、`POST /api/config/plugin`、`POST /api/config/memory`、`POST /api/agent/policies/rollback`、`POST /api/memory/migrate`；修改 WebUI 自身配置时延迟 150ms 热重载，避免中断当前 HTTP 响应；
  - 无 `ctx.loader` 的旧/测试环境保持向后兼容，返回 `reloaded: false, restartRequired: true`。
- **右上角 `⟳` 按钮升级为一键重载配置并刷新页面**：
  - 新增 `POST /api/reload` 接口（需要 token 鉴权），默认热重载全部 QQGM 相关插件（跳过 `qqgm-webui` 自身）；
  - 前端保存提示根据后端返回的 `reloaded` / `deferredInstances` / `reloadError` 动态显示「已热重载生效」或回退提示。

## 1.2.1

正式版：新增对全家桶元包 `koishi-plugin-qq-chat-agent` 的完整向后兼容支持（closes #18）。

### 新增与兼容

- 识别 `ctx.root.get('qqChatAgentSuite')` 运行时契约，兼容 pnpm 严格隔离模式下的子插件发现与启用状态读取；
- 当 `koishi.yml` 使用 `qq-chat-agent:` 块（无独立 `@nestim/*:` 块）时，主插件、记忆库与各附属插件配置的读写自动无损映射至顶层快捷项与嵌套子块；
- 独立安装 `@nestim/*` 的存量用户保持 100% 兼容且优先；补全 `KNOWN` 中的 `@nestim/koishi-plugin-qqgm-sqlite`。

## 1.2.1-1（实验预发布）

### 新增与兼容（refs #18）

- **兼容全家桶元包 `koishi-plugin-qq-chat-agent`（`lib/suite.js`）**：
  - 识别 `ctx.root.get('qqChatAgentSuite')` 运行时契约，修复 pnpm 严格依赖隔离下 `@nestim/*` 子包列表发现、版本与启用状态识别；
  - 当 `koishi.yml` 仅包含 `qq-chat-agent:<id>:` 配置块、不存在独立 `@nestim/*:` 块时，主插件配置（含顶部快捷字段与 `main:` 嵌套字段）、记忆后端配置以及各附属插件配置（`sqlite` / `webui` / `monitor` / `chatStyle` / `meme` / `private`）均自动映射并无损写回对应嵌套位置，且兼容 `monitor: {}` 等空对象写法；
  - 独立安装 `@nestim/*` 的存量配置逻辑保持 100% 优先且向后兼容；
  - 补全 `KNOWN` 清单中的 `@nestim/koishi-plugin-qqgm-sqlite`。

## 1.2.0

正式版：新增「处置复盘」页与实时推送，监控页补齐缓存命中率（收口 1.2.0-1 ~ 1.2.0-5 全部实验迭代，详见下方各预发布条目）。

### 新增

- **处置复盘页（`?page=agent`）与 `/api/agent/*` 接口**：决策列表筛选、状态语义徽标、折叠时间线、反思经验高亮、撤销误判弹窗、手动撤回弹窗与策略版本一键回滚；
- **反思记忆卡片与双向恢复**：`POST /api/agent/reflections/revoke` / `restore`，反思记忆支持「撤销 ↔ 恢复」，撤销后自动禁止同类错误结论再次写回；决策支持「恢复待复核」（时间线追加 `reopened` 审计记录，不抹除历史）；
- **策略版本差异与安全回滚**：`GET /api/agent/decisions` 返回 `diffPrev` / `diffActive`，版本卡片直接展示中文变更标签，历史版本可展开「对比当前」；回滚仅合并风控字段，绝不覆盖 `groupRules` 中的 AI 聊天 / 冷却 / 预算配置；
- **SSE 实时推送**：新增 `GET /api/stream` 与顶栏实时推送开关（附 20 秒兜底轮询）；
- **监控页缓存命中率**：新增全局与分群缓存命中率卡片（进度条 + 命中 / 输入 token）、顶栏分群筛选与「分群概览」缓存命中率列，`GET /api/monitor` 支持 `groupId` 过滤。

### 修复

- 保存主插件配置时仅在风控参数真正变化时才生成新策略版本，不再因修改 AI 聊天配置空刷版本号；
- 修复分群配置页保存时因遗留模板碎片导致的静默报错；
- 修复直接访问 `?page=agent` 时 `agentState` 提升顺序导致的初始化报错。

### 兼容性

- 配套主插件 `2.0.0`、`qqgm-sqlite 1.2.0`、`qqgm-monitor 1.3.0`；未安装 `qqgm-sqlite` 时自动回落主插件内置 `agentStore`。

## 1.2.0-5（实验预发布）

### 新增与修复（refs #17）

- **策略版本差异展示、无变化去重与安全回滚（`lib/policy-diff.js`、`index.js`、`public/app.js`、`public/styles.css`）**：
  - 补齐全局与分群风控快照字段（修正 `bannedWordScoreThreshold` 字段名并兼容旧快照 `bannedWordThreshold`，补齐违禁词/强关键词/白名单/自动禁言踢人/AI 管控等完整风控项）；
  - 保存主插件配置时仅在风控参数相对当前生效版真正变化时才生成新版本，自动把差异摘要写入版本原因，不再因修改 AI 聊天配置而空刷版本号；
  - `GET /api/agent/decisions` 返回 `diffPrev`（较上一版差异）与 `diffActive`（较当前生效版差异），策略版本卡片直接展示中文变更标签，历史版本支持展开 **「对比当前」** 预览回滚影响；
  - 策略回滚采用风控字段安全合并（`mergeRollbackToMainValues`），仅恢复风控参数，绝不覆盖 `groupRules` 中的 AI 聊天/冷却/预算等非风控配置。

## 1.2.0-4（实验预发布）

### 新增与修复

- **处置复盘页新增「反思记忆」卡片与双向恢复操作（Issue #9）**：
  - 新增 `POST /api/agent/reflections/revoke`、`POST /api/agent/reflections/restore` 与 `POST /api/agent/decisions/reopen`；
  - 反思记忆支持 `撤销 ↔ 恢复` 双向切换（一键撤销并防重写，随时可恢复）；
  - 处置记录在 `已确认` / `已撤销` 状态提供 **「恢复待复核」** 按钮（时间线追加 `reopened` 审计记录，不抹除历史）。

## 1.2.0-3（实验预发布）

### 新增

- 新增 **「处置复盘」** 页面（`?page=agent`）与 `/api/agent/*` 接口：支持决策列表筛选、状态语义徽标、折叠时间线、反思经验高亮、撤销误判弹窗、手动撤回弹窗与策略版本一键回滚；
- 新增 `GET /api/stream` SSE 实时推送与顶栏实时推送开关（附 20s 兜底轮询）；
- 监控页新增 **缓存命中率** 卡片（进度条 + 命中/输入 token）、顶栏 **分群筛选** 下拉框、「分群概览」表缓存命中率列（支持点击行切换群）以及调用明细单次缓存比例展示；`GET /api/monitor` 支持 `groupId` 参数过滤。

### 修复

- 修复分群配置页保存时因遗留模板碎片导致的静默报错；
- 修复直接访问 `?page=agent` 时 `agentState` 提升顺序导致的初始化报错。

### 兼容性

- 无 `qqgm-sqlite` 时自动回落主插件内置 `agentStore`；实验分支 `exp/v2.0`，可按 tag `v1.2.0-3` 回滚。

## 1.1.0

### 新增

- 分群配置页「消息管控」同步主插件 1.8.0 新增字段：分群演练模式 `dryRun`、AI 自动管控开关/模式/禁言上限/踢人审批开关；
- 监控页新增「管控操作记录」面板，展示规则与 AI 管控处置、演练标记及踢人审批状态，调用明细来源支持标识 `AI管控`。

### 修复

- 修复分群配置页列表控件（违禁词、白名单、强关键词）中 `+`、`−`、`+ 添加一行` 按钮无响应的问题；
- 修复分群配置页 `union` 类型字段（如 `aiModerationMode`）未渲染为下拉选择框的问题；
- 违禁词分值输入框补充默认分值提示（`分值(默认40)`）。

### 兼容性

- 兼容主插件 1.7.x 与 1.8.0，配置读写无需迁移。

### 测试

- 全量 22 项集成与单测通过。

## 1.1.0-1（实验预发布）

> 实验分支 `exp/v1.8` 服务器验收版本，配套主插件 `1.8.0-1` 与监控 `1.2.0-1`。

### 新增

- 分群配置页「消息管控」同步主插件新增字段：分群演练模式 `dryRun`、AI 自动管控开关/模式/禁言上限/踢人审批开关；
- 监控页新增「管控操作记录」面板，展示规则与 AI 管控处置、演练标记及踢人审批状态，调用明细来源支持标识 `AI管控`。

## 1.0.2

### 新增

- 顶层「分群配置」页：先按群号筛选（搜索框 / 下拉群列表 / 加号新增），再按功能单选；
- 功能筛选包含 AI 回复、词库、消息管控、入群审核、黑名单，只渲染该群该功能的覆盖项；
- 群名通过 OneBot 适配器自动获取，获取失败时回退显示群号；
- 新增 `/api/groups` 接口，合并适配器群列表与已配置群号。

### 改进

- 主插件配置页的分群编辑器改为通用对象数组渲染，不再硬编码 `groupRules`；
- 分群提示文案同步为 AI 回复、词库、消息管控、入群审核与黑名单。

## 1.0.1

### 改进

- 监控延迟展示改为「处理 E2E」：读取 `messages.human_delay_ms`，从 E2E 中扣除拟人延迟；旧库没有该列时自动回退为 0。

## 1.0.0

首个正式版。WebUI 从「每加一个插件就改一次前端」转为稳定的插件页面契约。

- 页面注册表 SDK v1：附属插件通过 `ctx.root.get('qqgmWebui')` 注册筛选器、统计卡、表格、动作与取数函数；
- 新增通用接口 `/api/pages`、`/api/page`、`/api/page/action`，统一鉴权、分页、下载与上传；
- 前端新增动态导航与通用渲染器，插件页面零前端代码；
- 插件清单改为读取 `package.json` 的 `koishi.webui` 清单，删除硬编码列表，只显示已安装插件；
- 保留原有配置读写、主插件配置、记忆库、监控、日志、插件安装与导入导出能力。

## 0.4.0

### WebUI SDK：插件自注册页面

- 新增 `lib/sdk.js`（契约 v1）：附属插件通过 `ctx.root.get('qqgmWebui')` 注册页面；
- 页面声明包含筛选器、统计卡、表格列、分页、动作（下载/上传/普通按钮）与取数函数；
- 新增通用接口 `/api/pages`、`/api/page`、`/api/page/action`，统一走 WebUI 鉴权；
- 前端新增动态导航与通用渲染器，插件改页面只需改自己的声明，WebUI 不用动；
- 插件清单改为读取 `package.json` 的 `koishi.webui` 清单，删除 `KNOWN` 硬编码，只显示已安装插件；
- 修复「迁移 MD → SQLite」仍引用已删除的 `qqgm-memory` 的问题，改为使用 `qqgmDb` / `qqgm-sqlite`。

## 0.3.4

### chat-style 1.2.0 配置迁移

- 读取 chat-style 配置时，把旧的 `amount`（0/25/50/75）换算成 `probability`（0/0.25/0.5/0.75）显示；
- 保存后旧字段自动消失，配置页统一显示概率；
- 分群配置里的 `extraStyles` 同步迁移。

## 0.3.3

### 监控：每日数据保留 + 一键/定期导出

- 监控汇总合并 `calls` 原始明细与 `daily` 归档表：监控插件清理过期明细后，历史每日数据仍在；
- 监控页新增「导出 7 天」「导出 30 天」按钮，直接下载 CSV（带合计行，Excel 可直接打开）；
- 新增 `/api/monitor/export?days=7|30&format=csv|json`，可导出任意 1–3650 天；
- 新增自动导出：每天指定时间后导出 7/30 天 CSV，按文件是否存在幂等，重启会补跑当天；
- 自动导出配置：开关、执行小时、目录（默认 `data/qqgm-monitor-exports`）、保留天数（默认 365）；
- 监控范围选择增加 30 天、90 天；趋势图同步读取归档数据，不再只剩今天。

### 测试

- 增加 daily + calls 合并、CSV 导出、自动导出幂等用例（16 项通过）。

## 0.3.2

### 兼容 chat-style 1.1.2 风格池

- 配置页支持数字型 union（`0 / 25 / 50 / 75`）：下拉正常显示，保存时按数字写回，不会写成字符串；
- 过滤 Schema 里 `hidden` / `deprecated` 的旧字段（例如 chat-style 旧的 `probability` / `enabled`），配置页不再出现；
- 数字 union 在对象列表/嵌套分群配置里同样生效。

### 测试

- 增加数字 union 与 hidden 字段用例（16 项通过）。

## 0.3.1

### 配置页：不再生搬 JSON

- 字符串列表（违禁词、删除词、白名单、QQ 号名单等）改为逐行编辑，支持 +/−；
- 对象列表改为可视化编辑：
  - 字面替换：原文 / 替换为 两列；
  - 术语解释：术语 / 含义；
  - 追加风格：风格、概率、启用、字数上限、行数上限；
  - 分群配置：群号卡片 + 组内字段，支持嵌套追加风格；
- 人设、系统提示词、私聊规则等长文本改用大文本框；
- 访问题目保留小眼睛；`hidden` 被 flex 覆盖导致折叠卡片自动展开的问题修复。

### 主插件配置：白名单可见

- 群规则卡片默认展开，不再需要点「展开」才能看到「该群违禁词白名单」；
- 群规则顶部加说明：每个群可单独设置违禁词、白名单、禁止项与自动管控，没填的跟随全局；
- 展开/收起按钮改成 ▸/▾，不再竖排换行。

### 记忆库：分页与筛选

- 服务端分页：`page` / `pageSize`（10、20、50、100 条/页），返回 `matched / pages / scopeTotal`；
- 范围、分类、搜索都走服务端筛选，切分类后计数跟随当前范围；
- 底部增加「筛选出 X 条 · 第 X / Y 页」、上一页/下一页、每页条数；
- 搜索改为 300ms 防抖后查全库，不再只过滤当前页 DOM。

### 测试

- `test/webui.test.mjs` 增加记忆分页/分类筛选、嵌套 Schema 控件识别用例（15 项通过）。

## 0.3.0

### 界面

- 左侧导航做手机适配：窄屏改为抽屉式菜单，带遮罩、关闭按钮和 Esc 关闭；不再挤成 64px 图标条；
- 移除没有意义的「插件」旁绿点、顶栏全局搜索、通知按钮；
- 顶栏「刷新」改为真正刷新页面数据，Bot 状态徽章改为读取 `ctx.bots` 的真实状态（离线会变灰/变红，带每个 Bot 的 platform/selfId/状态提示）；
- 侧栏底部改为真实的 Bot 在线数与运行时长；
- 主插件配置的 11 个分组加上图标，替换原来的 1/2/3/4 序号。

### 配置

- 附属配置改为读取插件导出的 Config Schema：字段名、默认值、说明全部来自源码，不再手写静态表单；
- 每个配置项显示功能描述；敏感字段（访问令牌等）提供小眼睛切换显示/隐藏；
- 保存附属配置会按字段写回 `koishi.yml`，写前备份；
- 记忆管理面板增加「主插件记忆后端」下拉（md / sqlite）和 SQLite 文件字段，直接联动主插件配置，并显示当前后端、SQLite 条数、MD 条数，解决“选项是死的、状态不同步”。

### 日志与图表

- 日志页接入进程内日志缓冲（reggol target），支持 INFO/WARN/ERROR 级别筛选、关键词过滤、暂停/继续、3 秒自动刷新；
- 调用趋势的「最近 7 天 / 30 天」切换会真正按天聚合重绘曲线与横轴；
- 监控页改为真实数据：今日/最近 7 天切换、调用/失败率/成本/余额、分群失败率、P50/P95/P99、调用明细与关键词过滤；
- 修复监控延迟里「模型耗时恒为 0ms」：`messages` 查询补上 `trace_id`，模型调用才能按 trace 关联；
- 插件页与总览的附属插件列表改为真实版本/安装/启用状态，不再显示写死的示例版本；
- 最近调用里的错误类型改为中文（空响应/超时/鉴权失败等）。

### 测试

- 新增 `test/webui.test.mjs`：拉起最小 HTTP 适配器，覆盖 Bot 状态、令牌鉴权、访问令牌读取、记忆后端联动写入、进程内日志、监控趋势、静态页面；
- `npm test` 一并跑 `memory-md` 与 WebUI 集成测试。

## 0.2.23

- 违禁词列表/群规则可视化编辑，图标与间距调整。
