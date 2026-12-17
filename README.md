# qqgm-webui（1.2.0）

> **这是主插件 [`@nestim/koishi-plugin-qq-group-manager`](https://github.com/Miseat/koishi-plugin-qq-group-manager) 的附属插件，不是独立 Bot。**
> 主插件负责群管、AI 回复与扩展点；本插件只提供图形化管理台，需要先安装并启用主插件。

QQGM 附属插件的图形化管理台：看 Bot 状态、装/配插件、看监控与记忆、改主插件配置、读日志。
从 1.0.0 起，附属插件通过稳定契约自注册页面，新增或修改插件不再需要改 WebUI。

## 相关插件

| 插件 | 作用 |
| --- | --- |
| [`@nestim/koishi-plugin-qq-group-manager`](https://github.com/Miseat/koishi-plugin-qq-group-manager) | **主插件**：群管、消息管控、记忆、AI 回复、识图、定时提醒 |
| **[`@nestim/koishi-plugin-qqgm-webui`](https://github.com/Miseat/koishi-plugin-qqgm-webui)** | **本插件**：图形化管理台 |
| [`@nestim/koishi-plugin-qqgm-sqlite`](https://github.com/Miseat/koishi-plugin-qqgm-sqlite) | 统一数据库：记忆 / 黑名单 / 违禁词 |
| [`@nestim/koishi-plugin-qqgm-monitor`](https://github.com/Miseat/koishi-plugin-qqgm-monitor) | 监控与计费：Token、成本、延迟、失败率、余额 |
| [`@nestim/koishi-plugin-qqgm-chat-style`](https://github.com/Miseat/koishi-plugin-qqgm-chat-style) | 聊天风格：主风格 + 概率追加风格 |
| [`@nestim/koishi-plugin-qqgm-meme`](https://github.com/Miseat/koishi-plugin-qqgm-meme) | 表情包：按情绪标签抽图补发 |
| [`@nestim/koishi-plugin-qqgm-private`](https://github.com/Miseat/koishi-plugin-qqgm-private) | 私聊：AI 自动回复 + 定时主动私发 |

- 首页、插件、监控、记忆页接**真实 API**（监控 SQLite、记忆 SQLite、插件扫描、`ctx.bots`）；
- 主插件配置、附属插件配置、访问令牌都直接读写 `koishi.yml`（写前备份）；
- 配置页按 Schema 生成可视化控件：列表逐行编辑、对象列表用卡片、长文本用大文本框，不把数组/对象塞成 JSON；
- 记忆库支持服务端分页（10/20/50/100 条/页）与范围/分类/关键词筛选；
- 日志页接进程内日志缓冲，支持级别/关键词过滤与暂停；
- 左侧导航适配手机（抽屉式），顶栏 Bot 状态来自真实连接状态；
- 默认只在 `/qqgm` 提供页面，公网访问必须设置 token。

![prototype](./prototype.png)

## 为什么单独做插件

- 主插件只负责群管/AI/记忆内核，不把 Web 框架、鉴权、前端构建塞进去；
- WebUI 可以独立发布、独立回滚；
- 通过主插件 1.5+ 的 `qqgmSdk` 拿事件、存储、配置，不碰主插件内部；
- 后续新插件通过 manifest 自动出现在侧栏，不用改 WebUI 代码。

## 插件页面 SDK（v1）

附属插件不需要写前端，也不用改 WebUI。插件在 `package.json` 里自报名称/图标：

```json
"koishi": {
  "webui": { "title": "数据库", "icon": "database", "order": 50 }
}
```

需要自定义数据页时，通过 `ctx.root.get('qqgmWebui')` 注册（WebUI 未安装时返回空，插件可静默跳过）：

```js
const ui = ctx.root.get('qqgmWebui');
ui?.registerPage({
  id: 'database',
  plugin: '@nestim/koishi-plugin-qqgm-sqlite',
  title: '数据库',
  filters: [{ key: 'kind', label: '类型', type: 'select', source: 'kinds' }],
  stats: [{ key: 'total', label: '总数', format: 'number' }],
  table: { columns: [{ key: 'text', label: '内容' }, { key: 'at', label: '时间', format: 'time' }] },
  actions: [{ id: 'export', label: '导出', type: 'download' }],
  load: async (params) => ({ stats, rows, total, page, pages, facets }),
  api: { export: async () => ({ download: { filename: 'export.csv', content: '...' } }) },
});
```

WebUI 负责导航、鉴权、筛选、分页、表格和下载；插件只提供描述与取数。


## 页面结构

| 页面 | 内容 |
| --- | --- |
| 总览 | 装了监控：调用/成功率/E2E/余额；没装：欢迎页 + 安装引导 |
| 插件 | 自动识别已安装附属插件；版本/状态/入口 |
| 监控 | 总失败率、分群失败率、延迟分位、缓存命中率（全局 + 分群）、顶栏分群筛选、调用明细 |
| 处置复盘 | 主插件 2.0.0+：AI 管控 / 群管决策列表、状态徽标、时间线、反思记忆卡片、撤销误判、手动撤回、策略版本对比与一键回滚 |
| 记忆库 | 主插件 `databaseBackend=qqgm-sqlite` 时读统一库；否则 MD/SQLite；搜索/编辑 |
| 群管 | 主插件：命令前缀、权限、入群欢迎、默认动作 |
| AI 回复 | 主插件：触发模式、阈值/概率、上下文、模型与人设 |
| 自动管控 | 主插件：复读/广告/刷屏、入群审核 |
| 违禁词 | 主插件：词库、匹配方式、命中动作 |
| 附属插件 | 左侧只列已安装插件；点进去自动按 Schema 渲染配置；未安装不显示 |
| 日志 | INFO/WARN/ERROR 过滤；事件 + 文件日志 |

## 首页两种状态

- **已装监控**：正常看板；右下角小字显示主插件版本与作者。
- **未装监控**：欢迎页，步骤 01/02/03 引导安装；角落小字提示“安装监控后可在首页查看运行总览”。
- 监控插件只影响总览/监控页，不影响主插件与其它附属插件。

开关由 WebUI 后端探测 `qqgm-monitor` 是否存在决定，不靠前端猜。

## 主插件配置拆分

主插件不再把所有字段塞在一个长表单里：

- 群管 / AI 回复 / 自动管控 / 违禁词各自独立页面；
- 每个页面只显示该模块字段，保存只影响该模块；
- 附属插件统一去“附属配置”，与主插件功能分开。

## 附属配置

- 已安装：显示版本、状态、表单；
- 未安装：仍出现在列表，点开是“未安装插件”空态，提供一键安装、GitHub、npm；
- 这样用户不用去插件市场猜还缺什么。

## 插件自动识别（正式版）

1. 读 `koishi.yml` 的插件实例（含 `$if`、分组）；
2. 扫 `node_modules/@nestim/koishi-plugin-*` 的 `package.json`，拿 `koishi.description`、版本；
3. 已知插件映射到内置图标/颜色/页面；
4. 未知插件显示通用卡片，不隐藏；
5. **扩展点**：插件在 `package.json` 里声明 `qqgm.webui`：
   ```json
   {
     "qqgm": {
       "webui": {
         "title": "表情包",
         "icon": "meme",
         "panels": [{ "id": "gallery", "title": "图库", "api": "/api/meme/list" }]
       }
     }
   }
   ```
   WebUI 读 manifest 生成入口，新插件不用改 WebUI。

## 记忆库

- 主插件 `databaseBackend=builtin` 时按 `memoryBackend` 使用 MD / SQLite；
- `databaseBackend=qqgm-sqlite` 时由 `qqgm-sqlite` 接管记忆、黑名单、词库，WebUI 直接读统一库；
- WebUI 记忆页可筛选范围/分类、搜索、查看详情；
- 迁移 MD → SQLite 只导入不切换，切换前备份 `koishi.yml`；
- 在「插件 → qqgm-sqlite」配置页改数据库设置，记忆页顶部会显示当前后端。

## 处置复盘（主插件 2.0.0+）

`?page=agent` 读取主插件 Agent 决策数据：装 `qqgm-sqlite 1.2.0+` 时读统一库，未装时回落主插件内置 `agentStore`。

- 决策列表支持状态筛选与语义徽标（`dry_run` / `pending_approval` / `executed` / `revoked` / `upheld`）；
- 时间线展示判定理由、工具结果、踢人审批与撤销记录；
- **反思记忆**卡片支持「撤销 ↔ 恢复」：撤销后写入指纹，主插件不再沉淀同类错误结论，随时可恢复；
- **策略版本**卡片展示与上一版 / 当前生效版的差异，可展开「对比当前」并一键安全回滚（仅合并风控字段，不覆盖 AI 聊天 / 冷却 / 预算等配置）；
- 顶栏「实时推送」通过 `GET /api/stream`（SSE）刷新，断线时 20 秒兜底轮询。

配套版本：主插件 `2.0.0+`、`qqgm-sqlite 1.2.0+`、`qqgm-monitor 1.3.0+`（缓存命中率）。

## 日志

- WebUI 启动时给 reggol Logger 挂一个内存 target，保留最近 `logLines` 条（默认 2000）；
- 页面支持全部 / INFO / WARN / ERROR、关键词过滤、暂停/继续、3 秒自动刷新；
- 没有内存日志时回退读取旧的 `data/logs/qqgm.log`；
- 插件卸载时会摘掉 target，热重载不会重复收集。

## 配置写入

- 读取插件导出的 `Config` Schema，字段名、类型、默认值、说明都来自源码；
- 只改白名单字段，写前复制 `koishi.yml.bak-<ts>`；
- 写后用 js-yaml 回读校验，失败不落盘；
- 主插件和附属插件分开写：主插件走 `writeMainValues`，附属插件走 `writePluginConfig`；
- 记忆面板的 `memoryBackend` / `memoryDbFile` 标为「主插件」字段，保存时写回主插件块。

## 安全

- 默认只允许本机；公网访问必须设置 token；
- 所有写接口校验 token；
- 访问令牌在配置页可读取（管理员本来就能看到），密码框默认隐藏，点小眼睛才显示；
- 不提供任意 shell / 文件浏览；一键安装只允许 `@nestim/koishi-plugin-*`。

## 测试

```sh
npm test
```

测试会从相邻目录加载主插件与 `qqgm-sqlite`；不在同一工作区时请先把这两个仓库 clone 到同级目录。

`test/webui.test.mjs` 会拉起一个最小 HTTP 适配器，真实加载 `index.js` 的路由，覆盖：

- 静态页面包含移动菜单、移除旧搜索/假状态；
- 无 token 返回 401；
- `ctx.bots` → Bot 在线/离线状态；
- 附属插件 Schema 与当前值（含访问令牌）；
- 记忆后端下拉与主插件字段联动写回，保留其它 YAML；
- 进程内日志读取；
- 监控趋势按天聚合（7 / 30 天）；
- 主插件 Schema 分组可读。
