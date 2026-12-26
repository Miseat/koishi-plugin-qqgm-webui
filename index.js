/**
 * qqgm-webui：静态页面 + 管理 API。
 *
 * 已接：插件扫描、监控 SQLite、记忆 SQLite、真实 Bot 状态、进程内日志、
 *       主插件配置、附属插件 Schema 配置（含访问令牌）、监控趋势。
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Schema } = require('koishi');
const { pluginList, monitor, monitorTrend, monitorExport, memory, database } = require('./lib/data');
const { readMemoryConfig, writeMemoryConfig } = require('./lib/config');
const { scan: scanMemoryMd } = require('./lib/memory-md');
const { groups: mainGroups, readMainConfig, writeMainValues } = require('./lib/main-schema');
const { groupCatalog } = require('./lib/groups');
const { readPluginConfig, writePluginConfig } = require('./lib/plugin-config');
const { botStatus } = require('./lib/bot');
const { createLogBuffer } = require('./lib/logbuf');
const { createRegistry, publicPage } = require('./lib/sdk');
const { reloadInstances, reloadAllQqgmPlugins, summarizeReloadResult } = require('./lib/reload');
const {
  extractPolicySnapshot,
  diffPolicyParams,
  summarizePolicyDiff,
  enrichPoliciesWithDiff,
  mergeRollbackToMainValues,
} = require('./lib/policy-diff');
const run = promisify(execFile);

const PKG = require('./package.json');

async function readBody(koa) {
  const parsed = koa.request && koa.request.body;
  if (parsed && typeof parsed === 'object') return parsed;
  if (typeof parsed === 'string' && parsed.trim()) {
    try { return JSON.parse(parsed); } catch { return {}; }
  }
  let raw = '';
  try {
    for await (const chunk of koa.req) raw += chunk;
  } catch { /* body already consumed */ }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

const name = 'qqgm-webui';
const inject = ['server'];

const Config = Schema.object({
  enabled: Schema.boolean().default(true).description('启用 WebUI。'),
  route: Schema.string().default('/qqgm').description('挂载路径，需以 / 开头。'),
  token: Schema.string().default('').description('访问令牌；公网必须设置。'),
  allowRemote: Schema.boolean().default(false).description('是否允许非本机访问。'),
  allowInstall: Schema.boolean().default(true).description('允许一键安装 @nestim 附属插件（npm install）。'),
  logLines: Schema.natural().default(2000).description('日志页在内存里保留的条数（50–10000），重启后重置。'),
  monitorAutoExport: Schema.boolean().default(true)
    .description('每天自动导出监控 CSV（7 天、30 天各一份），重启后按文件是否已存在补跑。'),
  monitorAutoExportHour: Schema.natural().min(0).max(23).default(4)
    .description('自动导出在每天几点后执行（0–23，默认 4 点；当天错过会补跑）。'),
  monitorExportDir: Schema.string().default('data/qqgm-monitor-exports')
    .description('自动导出目录，相对 Koishi 数据目录。'),
  monitorExportRetentionDays: Schema.natural().min(1).max(3650).default(365)
    .description('自动导出的 CSV 保留天数，默认 365 天。'),
});

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const MONITOR_COLUMNS = [
  ['日期', 'day'],
  ['群号', 'group_id'],
  ['调用', 'calls'],
  ['成功', 'ok'],
  ['失败', 'fail'],
  ['超时', 'timeout'],
  ['解析失败', 'parse_fail'],
  ['输入Token', 'prompt_tokens'],
  ['输出Token', 'completion_tokens'],
  ['缓存Token', 'cache_tokens'],
  ['推理Token', 'reasoning_tokens'],
  ['费用', 'cost'],
  ['重试', 'retries'],
];

function csvCell(value) {
  const text = String(value == null ? '' : value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function monitorCsv(data) {
  const lines = [MONITOR_COLUMNS.map(([title]) => csvCell(title)).join(',')];
  const rows = Array.isArray(data.rows) ? data.rows : [];
  for (const row of rows) {
    lines.push(MONITOR_COLUMNS.map(([, key]) => csvCell(row[key])).join(','));
  }
  const totals = data.totals || {};
  lines.push(MONITOR_COLUMNS.map(([title, key]) => (
    key === 'day' ? '合计' : key === 'group_id' ? '' : csvCell(totals[key])
  )).join(','));
  return lines.join('\r\n');
}

function localDayStamp(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

/** 导出 7/30 天 CSV；按文件名幂等，重启后当天只会补一次。 */
function exportMonitorFiles(ctx, config, logger) {
  const files = [];
  if (config.monitorAutoExport === false) return files;
  const hour = Number(config.monitorAutoExportHour);
  if (Number.isFinite(hour) && new Date().getHours() < hour) return files;
  const exportDir = path.resolve(
    ctx.baseDir || process.cwd(),
    String(config.monitorExportDir || 'data/qqgm-monitor-exports'),
  );
  try {
    fs.mkdirSync(exportDir, { recursive: true });
    for (const days of [7, 30]) {
      const file = path.join(exportDir, `qqgm-monitor-${days}d-${localDayStamp()}.csv`);
      if (fs.existsSync(file)) continue;
      const data = monitorExport(ctx, { days });
      if (!data.installed) continue;
      const temp = `${file}.tmp`;
      fs.writeFileSync(temp, `\uFEFF${monitorCsv(data)}`, 'utf8');
      fs.renameSync(temp, file);
      files.push(file);
      logger?.info?.(`[monitor-export] 已导出 ${path.basename(file)}（${data.rows.length} 行）`);
    }
    const cutoff = Date.now() - Math.max(1, Number(config.monitorExportRetentionDays) || 365) * 86400_000;
    for (const name of fs.readdirSync(exportDir)) {
      if (!/^qqgm-monitor-(7|30)d-\d{4}-\d{2}-\d{2}\.csv$/.test(name)) continue;
      const full = path.join(exportDir, name);
      try {
        if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
      } catch { /* ignore */ }
    }
  } catch (error) {
    logger?.warn?.(`[monitor-export] 自动导出失败：${String(error)}`);
  }
  return files;
}

function apply(ctx, config) {
  if (config.enabled === false) return;
  const logger = ctx.logger('qqgm-webui');
  const root = path.join(__dirname, 'public');
  const route = String(config.route || '/qqgm').replace(/\/+$/, '') || '/qqgm';

  if (!ctx.server || typeof ctx.server.get !== 'function') {
    logger.warn('未找到 Koishi server 插件：请启用 server 后再加载 WebUI');
    return;
  }

  // 插件页面注册表：附属插件用 ctx.root.get('qqgmWebui') 自注册，WebUI 不认识具体插件。
  const registry = createRegistry();
  try {
    if (ctx.root && typeof ctx.root.set === 'function') ctx.root.set('qqgmWebui', registry);
  } catch { /* 非 Koishi 环境（测试）忽略 */ }

  // 进程内日志：reggol 的全局 target，卸载时必须摘掉，避免热重载重复收集。
  const logBuffer = createLogBuffer({ max: Number(config.logLines) || 2000 });
  if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => {
      try { logBuffer.dispose(); } catch { /* ignore */ }
    });
  }

  const isLocal = (koa) => {
    const raw = String(
      koa.ip
      || koa.request?.ip
      || koa.req?.socket?.remoteAddress
      || '',
    );
    const ip = raw.replace(/^::ffff:/, '');
    return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
  };

  const guard = (koa) => {
    if (!config.allowRemote && !isLocal(koa)) {
      koa.status = 403;
      koa.body = 'forbidden: set allowRemote=true and token';
      return false;
    }
    if (config.token) {
      const header = String(koa.request.headers.authorization || '');
      const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
      const query = String(koa.query && koa.query.token || '');
      if (bearer !== config.token && query !== config.token) {
        koa.status = 401;
        koa.body = 'unauthorized';
        return false;
      }
    }
    return true;
  };

  const sendFile = (koa, file, needGuard = true) => {
    if (needGuard && !guard(koa)) return;
    const full = path.join(root, file);
    if (!full.startsWith(root) || !fs.existsSync(full)) {
      koa.status = 404;
      koa.body = 'not found';
      return;
    }
    koa.type = TYPES[path.extname(full)] || 'application/octet-stream';
    // 静态页面改动频繁，避免浏览器用旧缓存（曾导致新按钮看不到）。
    koa.set('Cache-Control', 'no-store');
    koa.body = fs.createReadStream(full);
  };

  const json = (koa, value, status = 200) => {
    if (!guard(koa)) return;
    koa.status = status;
    koa.type = 'application/json; charset=utf-8';
    koa.body = value;
  };

  ctx.server.get(route, (koa) => {
    if (koa.path !== route) return sendFile(koa, 'index.html');
    if (!guard(koa)) return;
    const qs = koa.querystring ? `?${koa.querystring}` : '';
    koa.redirect(`${route}/${qs}`);
  });
  ctx.server.get(`${route}/`, (koa) => sendFile(koa, 'index.html'));
  ctx.server.get(`${route}/styles.css`, (koa) => sendFile(koa, 'styles.css', false));
  ctx.server.get(`${route}/app.js`, (koa) => sendFile(koa, 'app.js', false));

  // ---------------------------------------------------------------- SSE 实时事件流

  const sseClients = new Set();
  const broadcastEvent = (topic, detail = {}) => {
    if (!sseClients.size) return;
    const payload = `event: update\ndata: ${JSON.stringify({ topic, at: Date.now(), ...detail })}\n\n`;
    for (const res of [...sseClients]) {
      try {
        if (res.writableEnded || res.destroyed) {
          sseClients.delete(res);
          continue;
        }
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const sdkEventUnsubs = [];
  const bindSdkEvents = () => {
    if (sdkEventUnsubs.length) return;
    try {
      const sdk = ctx.root?.get?.('qqgmSdk') || null;
      if (!sdk?.events?.on) return;
      const map = [
        ['ai.request.end', 'monitor'],
        ['ai.reply.sent', 'monitor'],
        ['moderation.action', 'agent'],
        ['moderation.approval', 'agent'],
        ['agent.updated', 'agent'],
        ['memory.updated', 'memory'],
      ];
      for (const [ev, topic] of map) {
        const off = sdk.events.on(ev, (p) => broadcastEvent(topic, { event: ev, groupId: p?.groupId || '' }));
        if (typeof off === 'function') sdkEventUnsubs.push(off);
      }
    } catch { /* ignore */ }
  };
  bindSdkEvents();
  const sseHeartbeat = setInterval(() => {
    bindSdkEvents();
    if (!sseClients.size) return;
    for (const res of [...sseClients]) {
      try {
        if (res.writableEnded || res.destroyed) { sseClients.delete(res); continue; }
        res.write(': ping\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 25_000);
  if (sseHeartbeat.unref) sseHeartbeat.unref();
  if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => {
      clearInterval(sseHeartbeat);
      for (const off of sdkEventUnsubs) { try { off(); } catch { /* ignore */ } }
      sdkEventUnsubs.length = 0;
      for (const res of [...sseClients]) { try { res.end(); } catch { /* ignore */ } }
      sseClients.clear();
    });
  }

  ctx.server.get(`${route}/api/stream`, (koa) => {
    if (!guard(koa)) return;
    bindSdkEvents();
    koa.respond = false;
    const res = koa.res;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, at: Date.now() })}\n\n`);
    sseClients.add(res);
    const cleanup = () => sseClients.delete(res);
    koa.req.on('close', cleanup);
    koa.req.on('aborted', cleanup);
    res.on('error', cleanup);
  });

  ctx.server.get(`${route}/api/health`, (koa) => json(koa, {
    ok: true,
    name,
    version: PKG.version,
    route,
    tokenRequired: !!config.token,
    remoteAllowed: !!config.allowRemote,
    logs: logBuffer.available ? 'memory' : 'file',
  }));

  ctx.server.get(`${route}/api/status`, (koa) => json(koa, {
    ...botStatus(ctx),
    plugins: pluginList(ctx),
    generatedAt: Date.now(),
  }));

  ctx.server.get(`${route}/api/overview`, (koa) => {
    json(koa, {
      plugins: pluginList(ctx),
      monitor: monitor(ctx),
      status: botStatus(ctx),
      generatedAt: Date.now(),
    });
  });

  ctx.server.get(`${route}/api/plugins`, (koa) => json(koa, pluginList(ctx)));

  // ---------------------------------------------------------------- 插件自注册页面（SDK v1）

  const pageParams = (koa) => {
    const params = { ...(koa.query || {}) };
    delete params.token;
    delete params.id;
    return params;
  };

  const sendDownload = (koa, file) => {
    const filename = String(file.filename || 'download.txt').replace(/[\r\n"]/g, '_');
    const ascii = filename.replace(/[^\x20-\x7e]/g, '_');
    koa.set('Content-Type', file.mime || 'text/plain; charset=utf-8');
    koa.set(
      'Content-Disposition',
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    koa.body = file.content == null ? '' : file.content;
  };

  ctx.server.get(`${route}/api/pages`, (koa) => json(koa, {
    version: registry.version,
    pages: registry.getPages().map(publicPage),
  }));

  ctx.server.get(`${route}/api/page`, async (koa) => {
    if (!guard(koa)) return;
    const page = registry.getPage(koa.query.id);
    if (!page) {
      koa.status = 404;
      koa.body = { ok: false, error: '页面不存在或对应插件未启用' };
      return;
    }
    try {
      const data = await page.load(pageParams(koa));
      json(koa, { ok: true, page: publicPage(page), data: data || {} });
    } catch (error) {
      koa.status = 500;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.post(`${route}/api/page/action`, async (koa) => {
    if (!guard(koa)) return;
    const length = Number(koa.request?.headers?.['content-length'] || 0);
    if (length > 5 * 1024 * 1024) {
      koa.status = 413;
      koa.body = { ok: false, error: '请求体超过 5MB' };
      return;
    }
    const body = await readBody(koa);
    const page = registry.getPage(body.id);
    if (!page) {
      koa.status = 404;
      koa.body = { ok: false, error: '页面不存在或对应插件未启用' };
      return;
    }
    const action = String(body.action || '');
    const handler = page.api && page.api[action];
    if (typeof handler !== 'function') {
      koa.status = 400;
      koa.body = { ok: false, error: `页面 ${page.id} 没有动作 ${action || '(空)'}` };
      return;
    }
    try {
      const result = await handler(body.input || {}, { params: body.params || {} });
      if (result && result.download) {
        sendDownload(koa, result.download);
        return;
      }
      json(koa, { ok: true, ...(result && typeof result === 'object' ? result : {}) });
    } catch (error) {
      koa.status = 500;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.get(`${route}/api/monitor/trend`, (koa) => json(
    koa,
    monitorTrend(ctx, {
      days: Number(koa.query.days) || 7,
      startDate: String(koa.query.startDate || '').trim(),
      endDate: String(koa.query.endDate || '').trim(),
      groupId: String(koa.query.groupId || '').trim(),
    }),
  ));

  ctx.server.get(`${route}/api/monitor`, (koa) => json(
    koa,
    monitor(ctx, {
      days: Number(koa.query.days) || 1,
      startDate: String(koa.query.startDate || '').trim(),
      endDate: String(koa.query.endDate || '').trim(),
      groupId: String(koa.query.groupId || '').trim(),
    }),
  ));

  ctx.server.get(`${route}/api/monitor/export`, (koa) => {
    if (!guard(koa)) return;
    const days = Math.max(1, Math.min(3650, Number(koa.query.days) || 7));
    const startDate = String(koa.query.startDate || '').trim();
    const endDate = String(koa.query.endDate || '').trim();
    const groupId = String(koa.query.groupId || '').trim();
    const data = monitorExport(ctx, { days, startDate, endDate, groupId });
    if (!data.installed) {
      koa.status = 404;
      koa.body = { ok: false, error: data.error || '未安装 qqgm-monitor 或没有数据' };
      return;
    }
    if (koa.query.format === 'json') {
      json(koa, data);
      return;
    }
    const filename = data.custom
      ? `qqgm-monitor-${data.startDate}_${data.endDate}${groupId ? `-${groupId}` : ''}.csv`
      : `qqgm-monitor-${days}d-${localDayStamp()}${groupId ? `-${groupId}` : ''}.csv`;
    koa.set('Content-Type', 'text/csv; charset=utf-8');
    koa.set(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    koa.body = `\uFEFF${monitorCsv(data)}`;
  });

  // 每天自动导出 7 天 / 30 天 CSV；按文件是否存在判断，重启后会补跑当天。
  const exportOnce = () => exportMonitorFiles(ctx, config, logger);
  const exportTimer = setInterval(exportOnce, 10 * 60_000);
  if (exportTimer.unref) exportTimer.unref();
  const exportStart = setTimeout(exportOnce, 30_000);
  if (exportStart.unref) exportStart.unref();
  if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => {
      clearInterval(exportTimer);
      clearTimeout(exportStart);
    });
  }

  ctx.server.get(`${route}/api/config/main`, (koa) => {
    const schema = mainGroups(ctx);
    const cfg = readMainConfig(ctx);
    json(koa, {
      available: schema.length > 0,
      groups: schema,
      values: cfg.values,
    });
  });

  // 群列表：优先取 OneBot 适配器的群（带群名），失败时退回已配置的群号。
  ctx.server.get(`${route}/api/groups`, async (koa) => {
    if (!guard(koa)) return;
    const cfg = readMainConfig(ctx);
    json(koa, await groupCatalog(ctx, cfg.values.groupRules));
  });

  ctx.server.post(`${route}/api/config/main`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    try {
      const result = writeMainValues(ctx, body.values || {});
      let policySaved = false;
      try {
        const db = ctx.root?.get?.('qqgmDb') || ctx.get?.('qqgmDb');
        const sdk = ctx.root?.get?.('qqgmSdk') || null;
        const agentStore = db?.agent || sdk?.agentStore || null;
        if (agentStore?.savePolicyVersion) {
          const fullValues = readMainConfig(ctx).values || body.values || {};
          const snapshot = extractPolicySnapshot(fullValues);
          const existing = agentStore.listPolicyVersions
            ? agentStore.listPolicyVersions({ scopeKind: 'global', scopeId: '', limit: 15 })
            : [];
          const activePolicy = (existing || []).find((p) => p && p.active) || (existing || [])[0] || null;
          const diffs = activePolicy ? diffPolicyParams(activePolicy.params, snapshot) : null;
          // 仅在首次留档或风控字段确实发生变化时才写入新版本，避免修改 AI 聊天配置时刷出重复空版本
          if (Object.keys(snapshot).length && (!activePolicy || (diffs && diffs.length > 0))) {
            const autoReason = diffs && diffs.length
              ? summarizePolicyDiff(diffs, 3)
              : 'WebUI 初始风控基线';
            agentStore.savePolicyVersion({
              scopeKind: 'global',
              scopeId: '',
              params: snapshot,
              reason: String(body.reason || '').trim() || autoReason,
              createdBy: 'webui',
            });
            policySaved = true;
          }
        }
      } catch { /* 策略快照失败不影响主配置保存 */ }
      const reloadRes = await reloadInstances(ctx, ['@nestim/koishi-plugin-qq-group-manager'], { includeSelf: false });
      const reloadInfo = summarizeReloadResult(reloadRes);
      if (reloadInfo.reloaded) {
        logger.info(`[reload] 已热重载插件：${reloadInfo.reloadedInstances.join(', ')}`);
      } else if (reloadInfo.reloadError) {
        logger.warn(`[reload] 热重载失败：${reloadInfo.reloadError}`);
      }
      json(koa, { ok: true, ...result, policySaved, ...reloadInfo });
      if (policySaved) broadcastEvent('agent', { event: 'policy.saved' });
    } catch (error) {
      koa.status = 400;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  // ---------------------------------------------------------------- Agent 决策闭环与回滚（2.0.0-1）

  const getAgentDb = () => {
    try {
      const db = ctx.root?.get?.('qqgmDb') || ctx.get?.('qqgmDb');
      if (db && db.agent) return { store: db.agent, backend: 'qqgm-sqlite' };
      const sdk = ctx.root?.get?.('qqgmSdk') || null;
      if (sdk && sdk.agentStore) return { store: sdk.agentStore, backend: 'builtin' };
      return null;
    } catch {
      return null;
    }
  };

  ctx.server.get(`${route}/api/agent/decisions`, (koa) => {
    const resolved = getAgentDb();
    if (!resolved) {
      json(koa, { ok: true, available: false, backend: 'none', error: '主插件与 qqgm-sqlite 均未就绪', stats: null, decisions: [], policies: [] });
      return;
    }
    const agent = resolved.store;
    const groupId = String(koa.query.groupId || '').trim();
    const status = String(koa.query.status || '').trim();
    const source = String(koa.query.source || '').trim();
    const limit = Math.max(1, Math.min(200, Number(koa.query.limit) || 60));
    const stats = agent.stats({ groupId: groupId || undefined, days: Number(koa.query.days) || 30 });
    const decisions = agent.listDecisions({
      groupId: groupId || undefined,
      status: status || undefined,
      source: source || undefined,
      limit,
    });
    const policies = enrichPoliciesWithDiff(
      agent.listPolicyVersions({ scopeKind: 'global', scopeId: '', limit: 15 }),
    );
    let reflections = [];
    try {
      const db = ctx.root?.get?.('qqgmDb') || ctx.get?.('qqgmDb');
      if (db?.memory?.listReflections) {
        reflections = db.memory.listReflections({ groupId: groupId || '', includeInactive: true, limit: 30 });
      } else if (agent.listReflections) {
        reflections = agent.listReflections({ groupId: groupId || '', includeInactive: true, limit: 30 });
      }
    } catch { reflections = []; }
    json(koa, { ok: true, available: true, backend: resolved.backend, stats, decisions, policies, reflections });
  });

  ctx.server.post(`${route}/api/agent/reflections/revoke`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const id = Number(body.id || 0);
    if (!id) {
      koa.status = 400;
      koa.body = { ok: false, error: '缺少反思记忆 ID' };
      return;
    }
    try {
      const db = ctx.root?.get?.('qqgmDb') || ctx.get?.('qqgmDb');
      let res = null;
      if (db?.memory?.rejectReflection) {
        res = db.memory.rejectReflection(id, { operator: 'webui' });
      } else {
        const resolved = getAgentDb();
        if (resolved?.store?.rejectReflection) {
          res = resolved.store.rejectReflection(id, { operator: 'webui' });
        }
      }
      if (!res || !res.ok) {
        koa.status = 404;
        koa.body = { ok: false, error: res?.error || '未找到该条反思记忆' };
        return;
      }
      json(koa, { ok: true, id, message: '已撤销该条反思记忆，并将禁止同类错误结论再次写入' });
      broadcastEvent('agent', { event: 'reflection.revoked', id });
      broadcastEvent('memory', { event: 'reflection.revoked', id });
    } catch (error) {
      koa.status = 500;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.post(`${route}/api/agent/reflections/restore`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const id = Number(body.id || 0);
    if (!id) {
      koa.status = 400;
      koa.body = { ok: false, error: '缺少反思记忆 ID' };
      return;
    }
    try {
      const db = ctx.root?.get?.('qqgmDb') || ctx.get?.('qqgmDb');
      let res = null;
      if (db?.memory?.restoreReflection) {
        res = db.memory.restoreReflection(id, { operator: 'webui' });
      } else {
        const resolved = getAgentDb();
        if (resolved?.store?.restoreReflection) {
          res = resolved.store.restoreReflection(id, { operator: 'webui' });
        }
      }
      if (!res || !res.ok) {
        koa.status = 404;
        koa.body = { ok: false, error: res?.error || '未找到该条反思记忆' };
        return;
      }
      json(koa, { ok: true, id, message: '已恢复该条反思记忆生效，并解除防重写限制' });
      broadcastEvent('agent', { event: 'reflection.restored', id });
      broadcastEvent('memory', { event: 'reflection.restored', id });
    } catch (error) {
      koa.status = 500;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.post(`${route}/api/agent/decisions/rollback`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const decisionId = String(body.decisionId || '').trim();
    const reason = String(body.reason || '').trim() || 'WebUI 一键撤销';
    if (!decisionId) {
      koa.status = 400;
      koa.body = { ok: false, error: '缺少 decisionId' };
      return;
    }
    const sdk = ctx.root?.get?.('qqgmSdk') || null;
    if (sdk && typeof sdk.rollbackDecision === 'function') {
      try {
        const result = await sdk.rollbackDecision(decisionId, {
          operatorId: 'webui',
          operatorName: 'WebUI管理员',
          reason,
        });
        json(koa, result, result.ok ? 200 : 400);
        if (result.ok) broadcastEvent('agent', { event: 'decision.rollback', decisionId });
        return;
      } catch (error) {
        koa.status = 500;
        koa.body = { ok: false, error: String(error && error.message || error) };
        return;
      }
    }
    const resolved = getAgentDb();
    const agent = resolved ? resolved.store : null;
    if (!agent) {
      koa.status = 400;
      koa.body = { ok: false, error: '决策存储未就绪' };
      return;
    }
    const updated = agent.addOutcome(decisionId, {
      type: 'revoked',
      operatorId: 'webui',
      operatorName: 'WebUI管理员',
      reason,
      updateStatus: 'revoked',
    });
    if (!updated) {
      koa.status = 404;
      koa.body = { ok: false, error: `未找到决策 #${decisionId}` };
      return;
    }
    json(koa, { ok: true, decision: updated, message: `已标记撤销 #${updated.decision_id}` });
    broadcastEvent('agent', { event: 'decision.rollback', decisionId: updated.decision_id });
  });

  ctx.server.post(`${route}/api/agent/decisions/uphold`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const decisionId = String(body.decisionId || '').trim();
    const reason = String(body.reason || '').trim() || 'WebUI 人工确认有效';
    const resolved = getAgentDb();
    const agent = resolved ? resolved.store : null;
    if (!agent || !decisionId) {
      koa.status = 400;
      koa.body = { ok: false, error: !agent ? '决策存储未就绪' : '缺少 decisionId' };
      return;
    }
    const updated = agent.addOutcome(decisionId, {
      type: 'upheld',
      operatorId: 'webui',
      operatorName: 'WebUI管理员',
      reason,
      updateStatus: 'upheld',
    });
    if (!updated) {
      koa.status = 404;
      koa.body = { ok: false, error: `未找到决策 #${decisionId}` };
      return;
    }
    json(koa, { ok: true, decision: updated, message: `已确认有效 #${updated.decision_id}` });
    broadcastEvent('agent', { event: 'decision.upheld', decisionId: updated.decision_id });
  });

  ctx.server.post(`${route}/api/agent/decisions/reopen`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const decisionId = String(body.decisionId || '').trim();
    const reason = String(body.reason || '').trim() || 'WebUI 恢复待复核（撤回上次复盘状态）';
    const resolved = getAgentDb();
    const agent = resolved ? resolved.store : null;
    if (!agent || !decisionId) {
      koa.status = 400;
      koa.body = { ok: false, error: !agent ? '决策存储未就绪' : '缺少 decisionId' };
      return;
    }
    const updated = agent.addOutcome(decisionId, {
      type: 'reopened',
      operatorId: 'webui',
      operatorName: 'WebUI管理员',
      reason,
      updateStatus: 'executed',
    });
    if (!updated) {
      koa.status = 404;
      koa.body = { ok: false, error: `未找到决策 #${decisionId}` };
      return;
    }
    json(koa, { ok: true, decision: updated, message: `已恢复待复核 #${updated.decision_id}` });
    broadcastEvent('agent', { event: 'decision.reopened', decisionId: updated.decision_id });
  });

  ctx.server.post(`${route}/api/agent/decisions/recall`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const decisionId = String(body.decisionId || '').trim();
    let groupId = String(body.groupId || '').trim();
    let messageId = String(body.messageId || '').trim();
    if ((!groupId || !messageId) && decisionId) {
      const resolved = getAgentDb();
      const rec = resolved?.store?.getDecision?.(decisionId);
      if (rec) {
        groupId = groupId || String(rec.group_id || '');
        messageId = messageId || String(rec.message_id || '');
      }
    }
    if (!groupId || !messageId) {
      koa.status = 400;
      koa.body = { ok: false, error: '缺少 groupId 或 messageId' };
      return;
    }
    const sdk = ctx.root?.get?.('qqgmSdk') || null;
    if (!sdk || typeof sdk.recallMessage !== 'function') {
      koa.status = 400;
      koa.body = { ok: false, error: '主插件未就绪，无法执行撤回' };
      return;
    }
    try {
      const result = await sdk.recallMessage(groupId, messageId, {
        decisionId,
        operatorId: 'webui',
        reason: String(body.reason || 'WebUI 手动撤回'),
      });
      json(koa, result, result.ok ? 200 : 400);
    } catch (error) {
      koa.status = 500;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.post(`${route}/api/agent/policies/rollback`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const resolved = getAgentDb();
    const agent = resolved ? resolved.store : null;
    const targetVersion = Number(body.targetVersion || 0);
    if (!agent || !targetVersion) {
      koa.status = 400;
      koa.body = { ok: false, error: !agent ? '决策存储未就绪' : '缺少目标版本号 targetVersion' };
      return;
    }
    const rolled = agent.rollbackPolicyVersion({
      scopeKind: String(body.scopeKind || 'global'),
      scopeId: String(body.scopeId || ''),
      targetVersion,
      createdBy: 'webui',
      reason: String(body.reason || 'WebUI 一键回滚策略'),
    });
    if (!rolled) {
      koa.status = 404;
      koa.body = { ok: false, error: `未找到策略版本 v${targetVersion}` };
      return;
    }
    let configApplied = false;
    let reloadInfo = { reloaded: false, reloadedInstances: [], deferredInstances: [], reloadError: null, restartRequired: false };
    try {
      if (rolled.params && Object.keys(rolled.params).length) {
        const currentValues = readMainConfig(ctx).values || {};
        const merged = mergeRollbackToMainValues(currentValues, rolled.params);
        writeMainValues(ctx, merged);
        configApplied = true;
        const reloadRes = await reloadInstances(ctx, ['@nestim/koishi-plugin-qq-group-manager'], { includeSelf: false });
        reloadInfo = summarizeReloadResult(reloadRes);
        if (reloadInfo.reloaded) {
          logger.info(`[reload] 策略回滚已热重载插件：${reloadInfo.reloadedInstances.join(', ')}`);
        } else if (reloadInfo.reloadError) {
          logger.warn(`[reload] 策略回滚热重载失败：${reloadInfo.reloadError}`);
        }
      }
    } catch { /* ignore */ }
    json(koa, {
      ok: true,
      policy: rolled,
      configApplied,
      ...reloadInfo,
      restartRequired: configApplied ? reloadInfo.restartRequired : false,
      message: `已生成策略 v${rolled.version}（回滚自 v${targetVersion}）${configApplied ? (reloadInfo.reloaded ? '，已写回配置并热重载生效' : '，已写回配置') : ''}`,
    });
  });

  // ---------------------------------------------------------------- 附属插件配置

  ctx.server.get(`${route}/api/config/plugins`, (koa) => {
    const list = pluginList(ctx);
    json(koa, {
      plugins: list.list.map((item) => {
        const config = (() => {
          try {
            const info = readPluginConfig(ctx, item.package);
            return {
              installed: info.installed,
              configured: info.configured,
              instance: info.instance,
              fields: info.fields.length,
            };
          } catch {
            return { installed: item.installed, configured: false, instance: null, fields: 0 };
          }
        })();
        return { ...item, ...config };
      }),
    });
  });

  ctx.server.get(`${route}/api/config/plugin`, (koa) => {
    const pkg = String(koa.query.name || '');
    if (!/^@nestim\/koishi-plugin-[a-z0-9-]+$/.test(pkg)) {
      koa.status = 400;
      koa.body = { ok: false, error: '只支持 @nestim/koishi-plugin-* 插件' };
      return;
    }
    try {
      const info = readPluginConfig(ctx, pkg);
      // 记忆管理面板要能直接切换主插件的后端，并显示当前状态。
      const extras = [];
      if (pkg === '@nestim/koishi-plugin-qqgm-memory') {
        const main = readMainConfig(ctx).values;
        const memCfg = readMemoryConfig(ctx);
        extras.push({
          key: 'memoryBackend',
          group: '与主插件联动',
          label: '主插件记忆后端',
          type: 'union',
          options: ['md', 'sqlite'],
          default: 'md',
          value: main.memoryBackend || memCfg.backend || 'md',
          description: '主插件 memoryBackend：改这里等于改主插件，重启后生效；切到 sqlite 后本插件才接管数据。',
          foreign: 'main',
        });
        extras.push({
          key: 'memoryDbFile',
          group: '与主插件联动',
          label: '主插件 SQLite 文件',
          type: 'string',
          default: 'data/qqgm-memory.sqlite',
          value: main.memoryDbFile || memCfg.dbFile || 'data/qqgm-memory.sqlite',
          description: '主插件 memoryDbFile，必须和上面的 SQLite 文件一致。',
          foreign: 'main',
        });
      }
      json(koa, { ...info, fields: [...extras, ...info.fields] });
    } catch (error) {
      koa.status = 400;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.post(`${route}/api/config/plugin`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const pkg = String(body.name || '');
    if (!/^@nestim\/koishi-plugin-[a-z0-9-]+$/.test(pkg)) {
      koa.status = 400;
      koa.body = { ok: false, error: '只支持 @nestim/koishi-plugin-* 插件' };
      return;
    }
    try {
      const values = body.values || {};
      const local = {};
      const foreign = {};
      for (const [key, value] of Object.entries(values)) {
        if (key === 'memoryBackend' || key === 'memoryDbFile') foreign[key] = value;
        else local[key] = value;
      }
      const result = { keys: [] };
      if (Object.keys(local).length) {
        const wrote = writePluginConfig(ctx, pkg, local);
        result.backup = wrote.backup;
        result.instance = wrote.instance;
        result.keys.push(...wrote.keys);
      }
      if (Object.keys(foreign).length) {
        const wrote = writeMainValues(ctx, foreign);
        result.backup = result.backup || wrote.backup;
        result.keys.push(...wrote.keys);
      }
      if (!result.keys.length) throw new Error('没有可写入的字段');
      const reloadTargets = [];
      if (Object.keys(local).length) reloadTargets.push(pkg);
      if (Object.keys(foreign).length) reloadTargets.push('@nestim/koishi-plugin-qq-group-manager');
      const reloadRes = await reloadInstances(ctx, reloadTargets, { includeSelf: true });
      const reloadInfo = summarizeReloadResult(reloadRes);
      if (reloadInfo.reloaded) {
        logger.info(`[reload] 已热重载插件：${reloadInfo.reloadedInstances.join(', ')}`);
      }
      if (reloadInfo.deferredInstances.length) {
        logger.info(`[reload] 已安排延迟热重载：${reloadInfo.deferredInstances.join(', ')}`);
      }
      if (reloadInfo.reloadError) {
        logger.warn(`[reload] 热重载失败：${reloadInfo.reloadError}`);
      }
      json(koa, { ok: true, ...result, ...reloadInfo });
      broadcastEvent('agent', { event: 'policy.saved' });
    } catch (error) {
      koa.status = 400;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.get(`${route}/api/memory`, (koa) => {
    json(koa, memory(ctx, {
      scope: koa.query.scope || '',
      query: koa.query.q || '',
      category: koa.query.category || '',
      page: koa.query.page || 1,
      pageSize: koa.query.pageSize || koa.query.limit || 10,
    }));
  });

  ctx.server.get(`${route}/api/database`, (koa) => {
    json(koa, database(ctx, {
      kind: koa.query.kind || 'blacklist',
      scope: koa.query.scope || '',
      query: koa.query.q || '',
      page: koa.query.page || 1,
      pageSize: koa.query.pageSize || 10,
    }));
  });

  ctx.server.get(`${route}/api/memory/config`, (koa) => {
    const cfg = readMemoryConfig(ctx);
    const md = scanMemoryMd(ctx.baseDir || process.cwd());
    json(koa, { ...cfg, md: { files: md.files, total: md.entries.length } });
  });

  ctx.server.post(`${route}/api/config/memory`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const backend = String(body.backend || '');
    const dbFile = String(body.dbFile || readMemoryConfig(ctx).dbFile);
    try {
      const result = writeMemoryConfig(ctx, { backend, dbFile });
      const reloadRes = await reloadInstances(ctx, ['@nestim/koishi-plugin-qq-group-manager'], { includeSelf: false });
      const reloadInfo = summarizeReloadResult(reloadRes);
      if (reloadInfo.reloaded) {
        logger.info(`[reload] 已热重载插件：${reloadInfo.reloadedInstances.join(', ')}`);
      } else if (reloadInfo.reloadError) {
        logger.warn(`[reload] 热重载失败：${reloadInfo.reloadError}`);
      }
      json(koa, { ok: true, ...result, ...reloadInfo });
      broadcastEvent('agent', { event: 'policy.saved' });
    } catch (error) {
      koa.status = 400;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.post(`${route}/api/memory/migrate`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const cfg = readMemoryConfig(ctx);
    const dbFile = String(body.dbFile || cfg.dbFile || 'data/qqgm-memory.sqlite');
    let db = null;
    try {
      db = ctx.root && typeof ctx.root.get === 'function' ? ctx.root.get('qqgmDb') : null;
    } catch { db = null; }
    let owned = false;
    if (!db || !db.memory) {
      try {
        const { QqgmDatabase } = require('@nestim/koishi-plugin-qqgm-sqlite/lib/db');
        db = new QqgmDatabase(ctx.baseDir || process.cwd(), { dbFile });
        owned = true;
      } catch {
        koa.status = 501;
        koa.body = { ok: false, error: '请先安装并启用 qqgm-sqlite' };
        return;
      }
    }
    const md = scanMemoryMd(ctx.baseDir || process.cwd());
    if (!md.entries.length) {
      if (owned) db.close();
      koa.status = 400;
      koa.body = { ok: false, error: '没有找到 Memory_*.md' };
      return;
    }
    try {
      for (const file of md.files) {
        const content = fs.readFileSync(path.join(ctx.baseDir || process.cwd(), file.file), 'utf8');
        db.memory.replaceFromMarkdown({ kind: file.kind, id: file.id }, content);
      }
      const stats = db.memory.stats();
      if (owned) db.close();
      let configResult = null;
      let reloadInfo = { reloaded: false, reloadedInstances: [], deferredInstances: [], reloadError: null, restartRequired: false };
      if (body.switchBackend !== false) {
        configResult = writeMemoryConfig(ctx, { backend: 'sqlite', dbFile });
        const reloadRes = await reloadInstances(ctx, ['@nestim/koishi-plugin-qq-group-manager'], { includeSelf: false });
        reloadInfo = summarizeReloadResult(reloadRes);
        if (reloadInfo.reloaded) {
          logger.info(`[reload] 记忆迁移已热重载插件：${reloadInfo.reloadedInstances.join(', ')}`);
        } else if (reloadInfo.reloadError) {
          logger.warn(`[reload] 记忆迁移热重载失败：${reloadInfo.reloadError}`);
        }
      }
      json(koa, {
        ok: true,
        imported: md.entries.length,
        total: stats.total,
        mdFiles: md.files.length,
        switchBackend: !!configResult,
        backup: configResult && configResult.backup,
        ...reloadInfo,
        restartRequired: configResult ? reloadInfo.restartRequired : false,
      });
    } catch (error) {
      try { if (owned) db.close(); } catch { /* ignore */ }
      koa.status = 500;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.post(`${route}/api/reload`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    const hasTargets = Array.isArray(body.targets) && body.targets.length > 0;
    const res = hasTargets
      ? await reloadInstances(ctx, body.targets, { includeSelf: false })
      : await reloadAllQqgmPlugins(ctx);
    if (!res.supported) {
      json(koa, { ok: false, supported: false, error: '当前运行环境不支持热重载，请重启 Koishi' });
      return;
    }
    if (res.reloaded.length) {
      logger.info(`[reload] 手动热重载插件：${res.reloaded.join(', ')}`);
    }
    if (res.failed.length) {
      logger.warn(`[reload] 手动热重载部分失败：${res.failed.map((item) => `${item.instance}:${item.error}`).join('; ')}`);
    }
    json(koa, { ok: res.failed.length === 0, ...res });
  });

  ctx.server.get(`${route}/api/logs`, (koa) => {
    const snapshot = logBuffer.snapshot({
      limit: koa.query.lines || 400,
      level: koa.query.level || '',
      query: koa.query.q || '',
    });
    if (snapshot.lines.length) {
      json(koa, { source: 'memory', ...snapshot });
      return;
    }
    // 没有内存日志时回退到可选的文件日志（兼容旧部署）
    const file = path.join(ctx.baseDir || process.cwd(), 'data', 'logs', 'qqgm.log');
    const lines = [];
    try {
      for (const line of fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(-400)) {
        const match = /^\[(\d{4}-\d{2}-\d{2}[^\]]*)\]\s+(\w+)\s+([^\s]+)\s+(.*)$/.exec(line);
        if (match) {
          lines.push({ time: Date.parse(match[1]) || Date.now(), level: match[2].toLowerCase(), name: match[3], text: match[4] });
        } else if (line.trim()) {
          lines.push({ time: Date.now(), level: 'info', name: 'file', text: line });
        }
      }
    } catch { /* no log file */ }
    json(koa, { source: 'file', lines, total: lines.length, dropped: 0, limit: 400 });
  });

  // 写操作下一阶段：需要 token + 备份 + schema 校验。
  ctx.server.post(`${route}/api/install`, async (koa) => {
    if (!guard(koa)) return;
    if (!config.allowInstall) {
      koa.status = 403;
      koa.body = { ok: false, error: 'install disabled' };
      return;
    }
    let body = {};
    try {
      let raw = '';
      for await (const chunk of koa.req) raw += chunk;
      body = raw ? JSON.parse(raw) : {};
    } catch { /* invalid body */ }
    const pkg = String(body.package || '');
    if (!/^@nestim\/koishi-plugin-[a-z0-9-]+$/.test(pkg)) {
      koa.status = 400;
      koa.body = { ok: false, error: 'only @nestim/koishi-plugin-* packages are allowed' };
      return;
    }
    try {
      const result = await run('npm', ['install', pkg, '--no-audit', '--no-fund'], {
        cwd: ctx.baseDir || process.cwd(),
        timeout: 120_000,
        windowsHide: true,
      });
      koa.body = {
        ok: true,
        package: pkg,
        restartRequired: true,
        output: String(result.stdout || '').slice(-2000),
      };
    } catch (error) {
      koa.status = 500;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  logger.info(`WebUI 已挂载：${route}（token=${config.token ? '已设置' : '未设置'}）`);
}

module.exports = { name, inject, Config, apply, exportMonitorFiles };
