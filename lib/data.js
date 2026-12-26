/**
 * WebUI 后端数据读取：插件扫描、监控 SQLite、记忆 SQLite。
 * 只读；写操作后续单独做鉴权/备份。
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
let yamlParser = null;
try { yamlParser = require('js-yaml'); } catch { /* optional */ }
const { readMemoryConfig } = require('./config');
const { scan: scanMemoryMd } = require('./memory-md');
const { getSuiteRuntime, findSuiteInstance, suitePluginEnabled } = require('./suite');

const AUTHOR = 'Miseat';
const PLUGIN_PREFIX = '@nestim/koishi-plugin-';
const MAIN_PACKAGE = `${PLUGIN_PREFIX}qq-group-manager`;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/**
 * 插件自描述清单：package.json 的 koishi.webui。
 * WebUI 不认识具体插件，新增插件只改自己的 package.json。
 *
 *   "koishi": { "webui": { "title": "数据库", "icon": "database", "order": 60 } }
 *
 * 没写清单时回退到包名，仍然能安装、配置、显示。
 */
function manifestOf(name, pkg) {
  const meta = (pkg && pkg.koishi && pkg.koishi.webui) || {};
  const id = name.startsWith(PLUGIN_PREFIX) ? name.slice(PLUGIN_PREFIX.length) : name;
  return {
    id,
    package: name,
    title: String(meta.title || (name === MAIN_PACKAGE ? '主插件' : id)),
    description: String(meta.description || (pkg && pkg.koishi && pkg.koishi.description) || (pkg && pkg.description) || ''),
    icon: String(meta.icon || ''),
    order: Number.isFinite(Number(meta.order)) ? Number(meta.order) : (name === MAIN_PACKAGE ? 0 : 100),
  };
}

function pluginList(ctx) {
  const base = ctx.baseDir || process.cwd();
  const root = path.join(base, 'node_modules', '@nestim');
  const installed = new Map();
  if (fs.existsSync(root)) {
    for (const dir of fs.readdirSync(root)) {
      if (!dir.startsWith('koishi-plugin-')) continue;
      if (dir.includes('.bak')) continue;
      const pkg = readJson(path.join(root, dir, 'package.json'));
      if (!pkg || !pkg.name) continue;
      installed.set(pkg.name, pkg);
    }
  }
  const suiteRuntime = getSuiteRuntime(ctx);
  for (const item of (suiteRuntime && Array.isArray(suiteRuntime.packages) ? suiteRuntime.packages : [])) {
    if (item && item.name && item.packageJson && !installed.has(item.name)) {
      installed.set(item.name, item.packageJson);
    }
  }
  let yaml = '';
  try { yaml = fs.readFileSync(path.join(base, 'koishi.yml'), 'utf8'); } catch { /* ignore */ }
  let doc = null;
  if (yaml && yamlParser) {
    try { doc = yamlParser.load(yaml) || null; } catch { doc = null; }
  }
  const hasSuiteConfig = Boolean(findSuiteInstance(doc));
  const list = [];
  for (const [name, pkg] of installed) {
    const meta = manifestOf(name, pkg);
    const alias = `@nestim/${meta.id}`;
    const standaloneEnabled = yaml.includes(`${alias}:`) || yaml.includes(`${name}:`);
    const runtimeModule = suiteRuntime && suiteRuntime.modules && suiteRuntime.modules[name];
    const suiteEnabled = runtimeModule
      ? Boolean(runtimeModule.enabled)
      : (hasSuiteConfig ? suitePluginEnabled(doc, name) : false);
    list.push({
      ...meta,
      version: pkg.version || null,
      installed: true,
      enabled: standaloneEnabled || suiteEnabled,
      ...(suiteEnabled && !standaloneEnabled ? { managedBy: 'qq-chat-agent' } : {}),
    });
  }
  list.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'zh-CN'));
  return {
    list,
    installedCount: list.length,
    main: list.find((item) => item.package === MAIN_PACKAGE) || null,
    author: AUTHOR,
  };
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

function p3(values) {
  return { p50: percentile(values, 0.5), p95: percentile(values, 0.95), p99: percentile(values, 0.99) };
}

function startOfDay() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function dayKey(ms) {
  const d = new Date(Number(ms) || 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 按天/群的监控汇总：原始 calls + 已归档 daily 合并。
 * 监控插件 prune 时会把过期明细写进 daily 再删 calls；这里相加，
 * 保证重启、清理后历史仍然完整。
 */
function monitorDailyRows(db, from, to) {
  const startDay = dayKey(from);
  const endDay = dayKey(to - 1);
  // 部分精简容器（如 Alpine 未装 tzdata）中 SQLite 'localtime' 会静默回退为 UTC，
  // 导致与 Node.js TZ=Asia/Shanghai 差 8 小时；改为显式传入 Node 时区偏移秒数。
  const tzOffsetSec = -new Date().getTimezoneOffset() * 60;
  const raw = db.prepare(`
    SELECT date(started_at/1000 + ?, 'unixepoch') day,
      COALESCE(group_id, '') group_id,
      COUNT(*) calls,
      COALESCE(SUM(CASE WHEN status='ok' THEN 1 ELSE 0 END),0) ok,
      COALESCE(SUM(CASE WHEN status!='ok' THEN 1 ELSE 0 END),0) fail,
      COALESCE(SUM(CASE WHEN error_kind='timeout' THEN 1 ELSE 0 END),0) timeout,
      COALESCE(SUM(CASE WHEN error_kind='empty' THEN 1 ELSE 0 END),0) parse_fail,
      COALESCE(SUM(prompt_tokens),0) prompt_tokens,
      COALESCE(SUM(completion_tokens),0) completion_tokens,
      COALESCE(SUM(cache_tokens),0) cache_tokens,
      COALESCE(SUM(reasoning_tokens),0) reasoning_tokens,
      COALESCE(SUM(cost),0) cost,
      COALESCE(SUM(retries),0) retries
    FROM calls WHERE started_at>=? AND started_at<?
    GROUP BY day, group_id
  `).all(tzOffsetSec, from, to);
  let archived = [];
  try {
    archived = db.prepare(`
      SELECT day, group_id, calls, ok, fail, timeout, parse_fail,
        prompt_tokens, completion_tokens, cache_tokens, reasoning_tokens, cost, retries
      FROM daily WHERE day>=? AND day<=?
    `).all(startDay, endDay);
  } catch { archived = []; }

  const fields = ['calls', 'ok', 'fail', 'timeout', 'parse_fail', 'prompt_tokens',
    'completion_tokens', 'cache_tokens', 'reasoning_tokens', 'cost', 'retries'];
  const map = new Map();
  for (const row of [...archived, ...raw]) {
    const key = `${row.day}|${row.group_id || ''}`;
    const item = map.get(key) || {
      day: row.day,
      group_id: row.group_id || '',
      calls: 0, ok: 0, fail: 0, timeout: 0, parse_fail: 0,
      prompt_tokens: 0, completion_tokens: 0, cache_tokens: 0,
      reasoning_tokens: 0, cost: 0, retries: 0,
    };
    for (const field of fields) item[field] += Number(row[field]) || 0;
    map.set(key, item);
  }
  return [...map.values()].sort((a, b) => a.day.localeCompare(b.day) || a.group_id.localeCompare(b.group_id));
}

function sumDaily(rows) {
  const out = {
    calls: 0, ok: 0, fail: 0, timeout: 0, parse_fail: 0,
    prompt_tokens: 0, completion_tokens: 0, cache_tokens: 0,
    reasoning_tokens: 0, cost: 0, retries: 0,
  };
  for (const row of rows) {
    for (const key of Object.keys(out)) out[key] += Number(row[key]) || 0;
  }
  return out;
}

function parseDateInput(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date.getTime();
}

function resolveDateRange({ days, startDate, endDate, defaultDays = 1, maxDays = 3650 } = {}) {
  const startRaw = parseDateInput(startDate);
  const endRaw = parseDateInput(endDate);
  if (startRaw != null || endRaw != null) {
    let from = startRaw != null ? startRaw : endRaw;
    let endStart = endRaw != null ? endRaw : startRaw;
    if (from > endStart) [from, endStart] = [endStart, from];
    let spanDays = Math.round((endStart - from) / 86400_000) + 1;
    if (spanDays > maxDays) {
      from = endStart - (maxDays - 1) * 86400_000;
      spanDays = maxDays;
    }
    return {
      from,
      to: endStart + 86400_000,
      startDay: dayKey(from),
      endDay: dayKey(endStart),
      days: spanDays,
      custom: true,
    };
  }
  const count = Math.max(1, Math.min(maxDays, Number(days) || defaultDays));
  const endStart = startOfDay();
  const from = endStart - (count - 1) * 86400_000;
  return {
    from,
    to: endStart + 86400_000,
    startDay: dayKey(from),
    endDay: dayKey(endStart),
    days: count,
    custom: false,
  };
}

function buildDailyBreakdown(rows) {
  const byDay = new Map();
  const numFields = [
    'calls', 'ok', 'fail', 'timeout', 'parse_fail',
    'prompt_tokens', 'completion_tokens', 'cache_tokens',
    'reasoning_tokens', 'cost', 'retries',
  ];
  for (const row of rows) {
    const key = String(row.day || '');
    if (!key) continue;
    let item = byDay.get(key);
    if (!item) {
      item = {
        day: key,
        calls: 0, ok: 0, fail: 0, timeout: 0, parse_fail: 0,
        prompt_tokens: 0, completion_tokens: 0, cache_tokens: 0,
        reasoning_tokens: 0, cost: 0, retries: 0,
      };
      byDay.set(key, item);
    }
    for (const field of numFields) item[field] += Number(row[field]) || 0;
  }
  return [...byDay.values()]
    .map((item) => ({
      ...item,
      cost: Number((Number(item.cost) || 0).toFixed(6)),
      cache_hit_rate: item.prompt_tokens > 0
        ? Number(Math.max(0, Math.min(1, item.cache_tokens / item.prompt_tokens)).toFixed(4))
        : 0,
    }))
    .sort((a, b) => b.day.localeCompare(a.day));
}

function monitor(ctx, options = {}) {
  const base = ctx.baseDir || process.cwd();
  const file = path.join(base, 'data', 'qqgm-monitor.sqlite');
  const range = resolveDateRange({
    days: options.days,
    startDate: options.startDate,
    endDate: options.endDate,
    defaultDays: 1,
    maxDays: 365,
  });
  const days = range.days;
  const groupId = String(options.groupId || '').trim();
  if (!fs.existsSync(file)) {
    return {
      installed: false,
      days,
      groupId,
      range: { startDate: range.startDay, endDate: range.endDay, days: range.days, custom: range.custom },
      dailyBreakdown: [],
    };
  }
  let db;
  try { db = new DatabaseSync(file); } catch {
    return {
      installed: false,
      days,
      groupId,
      range: { startDate: range.startDay, endDate: range.endDay, days: range.days, custom: range.custom },
      dailyBreakdown: [],
      error: 'SQLite 打开失败',
    };
  }
  try {
    const from = range.from;
    const to = range.to;
    const allHistory = monitorDailyRows(db, from, to);
    const history = groupId
      ? allHistory.filter((row) => String(row.group_id || '') === groupId)
      : allHistory;
    const totals = sumDaily(history);
    const dailyBreakdown = buildDailyBreakdown(history);
    const rateOf = (cache, prompt) => {
      const p = Number(prompt) || 0;
      const c = Number(cache) || 0;
      return p > 0 ? Number(Math.max(0, Math.min(1, c / p)).toFixed(4)) : 0;
    };
    const calls = {
      calls: totals.calls,
      ok: totals.ok,
      fail: totals.fail,
      timeout: totals.timeout,
      parse_fail: totals.parse_fail,
      prompt: totals.prompt_tokens,
      completion: totals.completion_tokens,
      cache: totals.cache_tokens,
      cache_hit_rate: rateOf(totals.cache_tokens, totals.prompt_tokens),
      cost: Number((Number(totals.cost) || 0).toFixed(6)),
      retries: totals.retries,
    };
    let hasHumanDelay = false;
    try {
      hasHumanDelay = db.prepare('PRAGMA table_info(messages)').all()
        .some((col) => col.name === 'human_delay_ms');
    } catch { /* 老库或表还没建 */ }
    const humanDelayCol = hasHumanDelay ? 'human_delay_ms' : '0 AS human_delay_ms';
    const messages = groupId
      ? db.prepare(`
          SELECT trace_id, e2e_ms, rendered_ms, send_ms, ${humanDelayCol} FROM messages
          WHERE received_at>=? AND received_at<? AND e2e_ms IS NOT NULL AND group_id=?
        `).all(from, to, groupId)
      : db.prepare(`
          SELECT trace_id, e2e_ms, rendered_ms, send_ms, ${humanDelayCol} FROM messages
          WHERE received_at>=? AND received_at<? AND e2e_ms IS NOT NULL
        `).all(from, to);
    const modelRows = groupId
      ? db.prepare(`
          SELECT c.trace_id, SUM(c.model_ms) model_ms FROM calls c
          JOIN messages m ON m.trace_id=c.trace_id
          WHERE m.received_at>=? AND m.received_at<? AND m.group_id=? AND c.kind='reply'
          GROUP BY c.trace_id
        `).all(from, to, groupId)
      : db.prepare(`
          SELECT c.trace_id, SUM(c.model_ms) model_ms FROM calls c
          JOIN messages m ON m.trace_id=c.trace_id
          WHERE m.received_at>=? AND m.received_at<? AND c.kind='reply'
          GROUP BY c.trace_id
        `).all(from, to);
    const modelByTrace = new Map(modelRows.map((row) => [row.trace_id, Number(row.model_ms) || 0]));
    const groupMap = new Map();
    for (const row of allHistory) {
      if (!row.group_id) continue;
      const item = groupMap.get(row.group_id) || {
        group_id: row.group_id,
        calls: 0,
        fail: 0,
        prompt_tokens: 0,
        cache_tokens: 0,
        tokens: 0,
      };
      item.calls += Number(row.calls) || 0;
      item.fail += Number(row.fail) || 0;
      item.prompt_tokens += Number(row.prompt_tokens) || 0;
      item.cache_tokens += Number(row.cache_tokens) || 0;
      item.tokens += (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0);
      groupMap.set(row.group_id, item);
    }
    const groups = [...groupMap.values()]
      .map((item) => ({ ...item, cache_hit_rate: rateOf(item.cache_tokens, item.prompt_tokens) }))
      .sort((a, b) => b.calls - a.calls)
      .slice(0, 12);
    const e2e = messages.map((m) => Math.max(0, (Number(m.e2e_ms) || 0) - (Number(m.human_delay_ms) || 0)));
    const models = messages.map((m) => modelByTrace.get(m.trace_id) || 0);
    const queues = messages.map((m) => Math.max(0, (Number(m.e2e_ms) || 0)
      - (Number(m.human_delay_ms) || 0)
      - (modelByTrace.get(m.trace_id) || 0)
      - (Number(m.rendered_ms) || 0)
      - (Number(m.send_ms) || 0)));
    const renders = messages.map((m) => Number(m.rendered_ms) || 0);
    const sends = messages.map((m) => Number(m.send_ms) || 0);
    const latestBalance = db.prepare('SELECT currency,total,at FROM balance_snapshots ORDER BY at DESC LIMIT 1').get();
    const recent = range.custom
      ? (groupId
        ? db.prepare(`
            SELECT trace_id, kind, group_id, model, prompt_tokens, completion_tokens, cache_tokens,
              model_ms, status, error_kind, started_at
            FROM calls WHERE group_id=? AND started_at>=? AND started_at<? ORDER BY started_at DESC LIMIT 20
          `).all(groupId, from, to)
        : db.prepare(`
            SELECT trace_id, kind, group_id, model, prompt_tokens, completion_tokens, cache_tokens,
              model_ms, status, error_kind, started_at
            FROM calls WHERE started_at>=? AND started_at<? ORDER BY started_at DESC LIMIT 20
          `).all(from, to))
      : (groupId
        ? db.prepare(`
            SELECT trace_id, kind, group_id, model, prompt_tokens, completion_tokens, cache_tokens,
              model_ms, status, error_kind, started_at
            FROM calls WHERE group_id=? ORDER BY started_at DESC LIMIT 8
          `).all(groupId)
        : db.prepare(`
            SELECT trace_id, kind, group_id, model, prompt_tokens, completion_tokens, cache_tokens,
              model_ms, status, error_kind, started_at
            FROM calls ORDER BY started_at DESC LIMIT 8
          `).all());
    let moderations = [];
    try {
      moderations = groupId
        ? db.prepare(`
            SELECT action_id, ticket_id, at, source, group_id, user_id, user_name,
              snippet, action, deleted, duration_min, reason, status, approver_id, dry_run
            FROM moderation_actions
            WHERE at>=? AND at<? AND group_id=?
            ORDER BY at DESC LIMIT 30
          `).all(from, to, groupId)
        : db.prepare(`
            SELECT action_id, ticket_id, at, source, group_id, user_id, user_name,
              snippet, action, deleted, duration_min, reason, status, approver_id, dry_run
            FROM moderation_actions
            WHERE at>=? AND at<?
            ORDER BY at DESC LIMIT 30
          `).all(from, to);
    } catch { moderations = []; }
    return {
      installed: true,
      days,
      groupId,
      range: { startDate: range.startDay, endDate: range.endDay, days: range.days, custom: range.custom },
      calls,
      dailyBreakdown,
      groups,
      recent,
      moderations,
      historyDays: dailyBreakdown.length,
      replyMessages: messages.length,
      latency: { e2e: p3(e2e), model: p3(models), queue: p3(queues), render: p3(renders), send: p3(sends) },
      balance: latestBalance ? { currency: latestBalance.currency, total: latestBalance.total, at: latestBalance.at } : null,
    };
  } catch (error) {
    return { installed: false, error: String(error) };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function parseScope(text) {
  const value = String(text || '').trim();
  if (!value || value === 'all') return null;
  const match = /^(group|private|global):(.*)$/.exec(value);
  if (match) return { kind: match[1], id: match[2] };
  if (value === 'global') return { kind: 'global', id: '' };
  return { kind: 'group', id: value };
}

function memory(ctx, {
  scope = '', query = '', category = '', limit = 0, page = 1, pageSize = 10,
} = {}) {
  const base = ctx.baseDir || process.cwd();
  const cfg = readMemoryConfig(ctx);
  const file = path.resolve(base, cfg.dbFile || path.join('data', 'qqgm-memory.sqlite'));
  const md = scanMemoryMd(base);
  let sqliteItems = [];
  let sqliteInstalled = false;
  if (fs.existsSync(file)) {
    let db;
    try { db = new DatabaseSync(file); } catch { db = null; }
    if (db) {
      sqliteInstalled = true;
      try {
        sqliteItems = db.prepare('SELECT * FROM memories WHERE active=1 ORDER BY created_at DESC').all();
      } catch { sqliteItems = []; }
      try { db.close(); } catch { /* ignore */ }
    }
  }

  // databaseBackend=qqgm-sqlite 时统一库优先；内置后端仍按 memoryBackend 判断
  const unified = cfg.databaseBackend === 'qqgm-sqlite';
  const useSqlite = unified ? sqliteItems.length > 0 : (cfg.backend === 'sqlite' && sqliteItems.length > 0);
  const source = useSqlite ? sqliteItems : (md.entries.length ? md.entries : sqliteItems);
  const parsed = parseScope(scope);
  let filtered = source;
  if (parsed) filtered = filtered.filter((item) => item.scope_kind === parsed.kind && String(item.scope_id) === String(parsed.id));

  const scopeFiltered = filtered;

  // 分类列表固定按全库总量排序，切群号时只改数字，不重排、不消失
  const categoryTotals = new Map();
  for (const item of source) {
    const key = item.category || '未分类';
    categoryTotals.set(key, (categoryTotals.get(key) || 0) + 1);
  }
  const categoryKeys = [...categoryTotals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([key]) => key);
  const categories = categoryKeys.map((name) => ({
    category: name,
    n: scopeFiltered.reduce((count, item) => count + ((item.category || '未分类') === name ? 1 : 0), 0),
  }));

  // 群号列表也固定按全库总量排序，切分类时只改数字，不重排、不消失
  const scopeTotals = new Map();
  for (const item of source) {
    const key = `${item.scope_kind}:${item.scope_id || ''}`;
    scopeTotals.set(key, (scopeTotals.get(key) || 0) + 1);
  }
  const scopeKeys = [...scopeTotals.keys()]
    .sort((a, b) => (scopeTotals.get(b) - scopeTotals.get(a)) || a.localeCompare(b));
  const categoryFiltered = category
    ? source.filter((item) => (item.category || '未分类') === category)
    : source;
  const scopeCounts = new Map();
  for (const item of categoryFiltered) {
    const key = `${item.scope_kind}:${item.scope_id || ''}`;
    scopeCounts.set(key, (scopeCounts.get(key) || 0) + 1);
  }
  const scopes = scopeKeys.map((key) => {
    const [scope_kind, scope_id] = key.split(':');
    return { scope_kind, scope_id, n: scopeCounts.get(key) || 0 };
  });

  if (category) filtered = filtered.filter((item) => (item.category || '未分类') === category);
  if (query) filtered = filtered.filter((item) => String(item.content).includes(query) || String(item.label || '').includes(query));

  const size = Math.max(1, Math.min(100, Number(limit) || Number(pageSize) || 10));
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.max(1, Math.min(pages, Number(page) || 1));
  const items = filtered.slice((current - 1) * size, current * size);

  return {
    installed: sqliteInstalled || md.entries.length > 0,
    backend: unified ? 'qqgm-sqlite' : cfg.backend,
    sqliteInstalled,
    sqliteTotal: sqliteItems.length,
    useSqlite,
    needsMigration: !unified && md.entries.length > 0 && !useSqlite,
    items,
    total: source.length,
    scopeTotal: scopeFiltered.length,
    scopePoolTotal: categoryFiltered.length,
    matched: filtered.length,
    page: current,
    pageSize: size,
    pages,
    md: { files: md.files, total: md.entries.length },
    scopes,
    categories,
  };
}

const DB_KINDS = ['blacklist', 'banned', 'strong', 'whitelist'];
const DB_KIND_LABEL = { blacklist: '黑名单', banned: '违禁词', strong: '强违禁词', whitelist: '白名单' };

function parseDbScope(value) {
  const text = String(value || '').trim();
  if (!text) return { kind: 'all', id: '' };
  if (text === 'global') return { kind: 'global', id: '' };
  const match = /^group:(\d+)$/.exec(text);
  if (match) return { kind: 'group', id: match[1] };
  if (/^\d+$/.test(text)) return { kind: 'group', id: text };
  return { kind: 'all', id: '' };
}

/**
 * 统一数据库只读查询：黑名单 / 违禁词 / 强违禁词 / 白名单。
 * 支持按群、按类型、关键词和分页，供 WebUI「数据库」页使用。
 */
function database(ctx, { kind = 'blacklist', scope = '', query = '', page = 1, pageSize = 10 } = {}) {
  const base = ctx.baseDir || process.cwd();
  const cfg = readMemoryConfig(ctx);
  const file = path.resolve(base, cfg.dbFile || path.join('data', 'qqgm-memory.sqlite'));
  const selected = DB_KINDS.includes(kind) ? kind : 'blacklist';
  const parsed = parseDbScope(scope);
  const keyword = String(query || '').trim();
  const empty = { installed: false, backend: cfg.databaseBackend, kind: selected, kindLabel: DB_KIND_LABEL[selected], scope, query: keyword, items: [], total: 0, matched: 0, page: 1, pages: 1, pageSize: 10, groups: [], kindCounts: {}, globalCount: 0 };
  if (!fs.existsSync(file)) return empty;

  let db;
  try { db = new DatabaseSync(file); } catch { return { ...empty, error: 'SQLite 打开失败' }; }
  try {
    const hasTable = (name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
    if (!hasTable('blacklist') && !hasTable('word_rules')) return empty;

    const countSql = (sql, params) => Number(db.prepare(sql).get(...params)?.n || 0);
    const blacklistWhere = () => {
      let where = 'active=1';
      const params = [];
      if (parsed.kind === 'global') {
        where += ' AND 0';
      } else if (parsed.kind === 'group') {
        where += ' AND scope_id=?';
        params.push(parsed.id);
      }
      if (keyword) {
        where += ' AND (qq LIKE ? OR name LIKE ?)';
        params.push(`%${keyword}%`, `%${keyword}%`);
      }
      return { where, params };
    };
    const wordWhere = (wordKind) => {
      let where = 'active=1 AND kind=?';
      const params = [wordKind];
      if (parsed.kind === 'global') {
        where += " AND scope_kind='global'";
      } else if (parsed.kind === 'group') {
        where += " AND scope_kind='group' AND scope_id=?";
        params.push(parsed.id);
      }
      if (keyword) {
        where += ' AND keyword LIKE ?';
        params.push(`%${keyword}%`);
      }
      return { where, params };
    };

    const blacklistPart = blacklistWhere();
    const kindCounts = {
      blacklist: hasTable('blacklist') ? countSql(`SELECT COUNT(*) n FROM blacklist WHERE ${blacklistPart.where}`, blacklistPart.params) : 0,
    };
    for (const wordKind of ['banned', 'strong', 'whitelist']) {
      const part = wordWhere(wordKind);
      kindCounts[wordKind] = hasTable('word_rules') ? countSql(`SELECT COUNT(*) n FROM word_rules WHERE ${part.where}`, part.params) : 0;
    }

    const groupSet = new Set();
    if (hasTable('blacklist')) {
      for (const row of db.prepare('SELECT DISTINCT scope_id FROM blacklist WHERE active=1').all()) groupSet.add(String(row.scope_id));
    }
    if (hasTable('word_rules')) {
      for (const row of db.prepare("SELECT DISTINCT scope_id FROM word_rules WHERE active=1 AND scope_kind='group'").all()) groupSet.add(String(row.scope_id));
    }
    if (hasTable('word_scope_state')) {
      for (const row of db.prepare("SELECT scope_id FROM word_scope_state WHERE scope_kind='group'").all()) groupSet.add(String(row.scope_id));
    }
    const groupIds = [...groupSet].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));

    const groupCounts = new Map();
    if (selected === 'blacklist' && hasTable('blacklist')) {
      let where = 'active=1';
      const params = [];
      if (keyword) { where += ' AND (qq LIKE ? OR name LIKE ?)'; params.push(`%${keyword}%`, `%${keyword}%`); }
      for (const row of db.prepare(`SELECT scope_id, COUNT(*) n FROM blacklist WHERE ${where} GROUP BY scope_id`).all(...params)) {
        groupCounts.set(String(row.scope_id), Number(row.n) || 0);
      }
    } else if (hasTable('word_rules')) {
      let where = "active=1 AND scope_kind='group' AND kind=?";
      const params = [selected];
      if (keyword) { where += ' AND keyword LIKE ?'; params.push(`%${keyword}%`); }
      for (const row of db.prepare(`SELECT scope_id, COUNT(*) n FROM word_rules WHERE ${where} GROUP BY scope_id`).all(...params)) {
        groupCounts.set(String(row.scope_id), Number(row.n) || 0);
      }
    }
    const groups = groupIds.map((id) => ({ id, n: groupCounts.get(id) || 0 }));

    let globalCount = 0;
    if (selected !== 'blacklist' && hasTable('word_rules')) {
      let where = "active=1 AND scope_kind='global' AND kind=?";
      const params = [selected];
      if (keyword) { where += ' AND keyword LIKE ?'; params.push(`%${keyword}%`); }
      globalCount = countSql(`SELECT COUNT(*) n FROM word_rules WHERE ${where}`, params);
    }

    const total = kindCounts[selected] || 0;
    const size = Math.max(1, Math.min(100, Number(pageSize) || 10));
    const pages = Math.max(1, Math.ceil(total / size));
    const current = Math.max(1, Math.min(pages, Number(page) || 1));
    const offset = (current - 1) * size;

    let items = [];
    if (selected === 'blacklist' && hasTable('blacklist')) {
      const part = blacklistWhere();
      const rows = db.prepare(`
        SELECT id, scope_kind, scope_id, qq, name, created_at FROM blacklist
        WHERE ${part.where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
      `).all(...part.params, size, offset);
      items = rows.map((row) => ({
        id: row.id,
        kind: 'blacklist',
        kindLabel: '黑名单',
        scope_kind: row.scope_kind,
        scope_id: row.scope_id,
        scopeLabel: `群 ${row.scope_id}`,
        text: row.name || row.qq,
        sub: row.qq,
        at: new Date(Number(row.created_at) || Date.now()).toLocaleString('zh-CN', { hour12: false }),
      }));
    } else if (hasTable('word_rules')) {
      const part = wordWhere(selected);
      const rows = db.prepare(`
        SELECT id, scope_kind, scope_id, keyword, score, updated_at FROM word_rules
        WHERE ${part.where} ORDER BY scope_kind='group', scope_id, id LIMIT ? OFFSET ?
      `).all(...part.params, size, offset);
      items = rows.map((row) => ({
        id: row.id,
        kind: selected,
        kindLabel: DB_KIND_LABEL[selected],
        scope_kind: row.scope_kind,
        scope_id: row.scope_id,
        scopeLabel: row.scope_kind === 'global' ? '全局' : `群 ${row.scope_id}`,
        text: row.keyword,
        score: row.score,
        at: new Date(Number(row.updated_at) || Date.now()).toLocaleString('zh-CN', { hour12: false }),
      }));
    }

    return {
      installed: true,
      backend: cfg.databaseBackend,
      kind: selected,
      kindLabel: DB_KIND_LABEL[selected],
      scope: parsed.kind === 'group' ? `group:${parsed.id}` : (parsed.kind === 'global' ? 'global' : ''),
      query: keyword,
      items,
      total,
      matched: total,
      page: current,
      pages,
      pageSize: size,
      groups,
      globalCount,
      kindCounts,
    };
  } catch (error) {
    return { ...empty, error: String(error && error.message || error) };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function monitorTrend(ctx, daysOrOptions = 7) {
  const base = ctx.baseDir || process.cwd();
  const file = path.join(base, 'data', 'qqgm-monitor.sqlite');
  const opts = (daysOrOptions && typeof daysOrOptions === 'object')
    ? daysOrOptions
    : { days: daysOrOptions };
  const range = resolveDateRange({
    days: opts.days,
    startDate: opts.startDate,
    endDate: opts.endDate,
    defaultDays: 7,
    maxDays: 365,
  });
  const count = range.days;
  const groupId = String(opts.groupId || '').trim();
  if (!fs.existsSync(file)) {
    return {
      installed: false,
      days: count,
      startDate: range.startDay,
      endDate: range.endDay,
      groupId,
      hasCost: false,
      points: [],
    };
  }
  let db;
  try { db = new DatabaseSync(file); } catch {
    return {
      installed: false,
      days: count,
      startDate: range.startDay,
      endDate: range.endDay,
      groupId,
      hasCost: false,
      points: [],
      error: 'SQLite 打开失败',
    };
  }
  try {
    const rawRows = monitorDailyRows(db, range.from, range.to);
    const rows = groupId
      ? rawRows.filter((row) => String(row.group_id || '') === groupId)
      : rawRows;
    const buckets = new Map();
    for (let i = 0; i < count; i += 1) {
      const d = new Date(range.from + i * 86400_000);
      const key = dayKey(d.getTime());
      buckets.set(key, {
        date: key,
        label: key.slice(5),
        calls: 0,
        tokens: 0,
        prompt_tokens: 0,
        completion_tokens: 0,
        cache_tokens: 0,
        reasoning_tokens: 0,
        cost: 0,
      });
    }
    for (const row of rows) {
      const bucket = buckets.get(row.day);
      if (!bucket) continue;
      bucket.calls += Number(row.calls) || 0;
      bucket.prompt_tokens += Number(row.prompt_tokens) || 0;
      bucket.completion_tokens += Number(row.completion_tokens) || 0;
      bucket.cache_tokens += Number(row.cache_tokens) || 0;
      bucket.reasoning_tokens += Number(row.reasoning_tokens) || 0;
      bucket.tokens += (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0);
      bucket.cost = Number((bucket.cost + (Number(row.cost) || 0)).toFixed(6));
    }
    const points = [...buckets.values()];
    return {
      installed: true,
      days: count,
      startDate: range.startDay,
      endDate: range.endDay,
      groupId,
      hasCost: points.some((p) => p.cost > 0),
      points,
    };
  } catch (error) {
    return {
      installed: false,
      days: count,
      startDate: range.startDay,
      endDate: range.endDay,
      groupId,
      hasCost: false,
      points: [],
      error: String(error),
    };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function monitorExport(ctx, { days = 3650, startDate = '', endDate = '', groupId = '' } = {}) {
  const base = ctx.baseDir || process.cwd();
  const file = path.join(base, 'data', 'qqgm-monitor.sqlite');
  const range = resolveDateRange({
    days,
    startDate,
    endDate,
    defaultDays: 3650,
    maxDays: 3650,
  });
  const gid = String(groupId || '').trim();
  if (!fs.existsSync(file)) {
    return {
      installed: false,
      days: range.days,
      startDate: range.startDay,
      endDate: range.endDay,
      custom: range.custom,
      rows: [],
      totals: null,
    };
  }
  let db;
  try { db = new DatabaseSync(file); } catch {
    return {
      installed: false,
      days: range.days,
      startDate: range.startDay,
      endDate: range.endDay,
      custom: range.custom,
      rows: [],
      totals: null,
      error: 'SQLite 打开失败',
    };
  }
  try {
    const rawRows = monitorDailyRows(db, range.from, range.to);
    const rows = gid
      ? rawRows.filter((row) => String(row.group_id || '') === gid)
      : rawRows;
    return {
      installed: true,
      days: range.days,
      startDate: range.startDay,
      endDate: range.endDay,
      custom: range.custom,
      groupId: gid,
      from: range.from,
      to: range.to,
      generatedAt: Date.now(),
      rows,
      totals: sumDaily(rows),
    };
  } catch (error) {
    return {
      installed: false,
      days: range.days,
      startDate: range.startDay,
      endDate: range.endDay,
      custom: range.custom,
      rows: [],
      totals: null,
      error: String(error),
    };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

module.exports = { pluginList, monitor, monitorTrend, monitorExport, resolveDateRange, memory, database, AUTHOR };
