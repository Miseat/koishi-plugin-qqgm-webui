/**
 * WebUI 后端数据读取：插件扫描、监控 SQLite、记忆 SQLite。
 * 只读；写操作后续单独做鉴权/备份。
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { readMemoryConfig } = require('./config');
const { scan: scanMemoryMd } = require('./memory-md');

const AUTHOR = 'Miseat';
const KNOWN = [
  { id: 'qq-group-manager', pkg: '@nestim/koishi-plugin-qq-group-manager', title: '主插件', desc: '群管、AI 回复、记忆、识图' },
  { id: 'qqgm-monitor', pkg: '@nestim/koishi-plugin-qqgm-monitor', title: '监控', desc: 'Token/成本、延迟分位、失败率' },
  { id: 'qqgm-meme', pkg: '@nestim/koishi-plugin-qqgm-meme', title: '表情包', desc: '编号目录 + 语义选图' },
  { id: 'qqgm-chat-style', pkg: '@nestim/koishi-plugin-qqgm-chat-style', title: '聊天风格', desc: '主风格 + 概率追加' },
  { id: 'qqgm-private', pkg: '@nestim/koishi-plugin-qqgm-private', title: '私聊', desc: '私聊回复 + 定时主动' },
  { id: 'qqgm-memory', pkg: '@nestim/koishi-plugin-qqgm-memory', title: '记忆管理', desc: 'SQLite 记忆库管理/迁移' },
  { id: 'qqgm-webui', pkg: '@nestim/koishi-plugin-qqgm-webui', title: 'WebUI', desc: '本管理台' },
];

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function pluginList(ctx) {
  const base = ctx.baseDir || process.cwd();
  const root = path.join(base, 'node_modules', '@nestim');
  const installed = new Map();
  if (fs.existsSync(root)) {
    for (const dir of fs.readdirSync(root)) {
      if (!dir.startsWith('koishi-plugin-')) continue;
      if (dir.includes('.bak-')) continue;
      const pkg = readJson(path.join(root, dir, 'package.json'));
      if (!pkg) continue;
      installed.set(pkg.name, pkg);
    }
  }
  let yaml = '';
  try { yaml = fs.readFileSync(path.join(base, 'koishi.yml'), 'utf8'); } catch { /* ignore */ }
  const list = KNOWN.map((item) => {
    const pkg = installed.get(item.pkg);
    const alias = item.pkg.replace('@nestim/koishi-plugin-', '@nestim/');
    const configured = yaml.includes(`${alias}:`) || yaml.includes(`${item.pkg}:`);
    return {
      id: item.id,
      package: item.pkg,
      title: item.title,
      description: pkg?.koishi?.description || item.desc,
      version: pkg?.version || null,
      installed: !!pkg,
      enabled: configured,
    };
  });
  return {
    list,
    installedCount: list.filter((x) => x.installed).length,
    main: list.find((x) => x.id === 'qq-group-manager') || null,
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
  const raw = db.prepare(`
    SELECT date(started_at/1000, 'unixepoch', 'localtime') day,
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
  `).all(from, to);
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

function monitor(ctx, options = {}) {
  const base = ctx.baseDir || process.cwd();
  const file = path.join(base, 'data', 'qqgm-monitor.sqlite');
  const days = Math.max(1, Math.min(90, Number(options.days) || 1));
  if (!fs.existsSync(file)) return { installed: false, days };
  let db;
  try { db = new DatabaseSync(file); } catch { return { installed: false, days, error: 'SQLite 打开失败' }; }
  try {
    const dayStart = startOfDay();
    const from = dayStart - (days - 1) * 86400_000;
    const to = dayStart + 86400_000;
    const history = monitorDailyRows(db, from, to);
    const totals = sumDaily(history);
    const calls = {
      calls: totals.calls,
      ok: totals.ok,
      fail: totals.fail,
      timeout: totals.timeout,
      parse_fail: totals.parse_fail,
      prompt: totals.prompt_tokens,
      completion: totals.completion_tokens,
      cache: totals.cache_tokens,
      cost: totals.cost,
      retries: totals.retries,
    };
    const messages = db.prepare(`
      SELECT trace_id, e2e_ms, rendered_ms, send_ms FROM messages
      WHERE received_at>=? AND received_at<? AND e2e_ms IS NOT NULL
    `).all(from, to);
    const modelRows = db.prepare(`
      SELECT c.trace_id, SUM(c.model_ms) model_ms FROM calls c
      JOIN messages m ON m.trace_id=c.trace_id
      WHERE m.received_at>=? AND m.received_at<? AND c.kind='reply'
      GROUP BY c.trace_id
    `).all(from, to);
    const modelByTrace = new Map(modelRows.map((row) => [row.trace_id, Number(row.model_ms) || 0]));
    const groupMap = new Map();
    for (const row of history) {
      if (!row.group_id) continue;
      const item = groupMap.get(row.group_id) || { group_id: row.group_id, calls: 0, fail: 0, tokens: 0 };
      item.calls += Number(row.calls) || 0;
      item.fail += Number(row.fail) || 0;
      item.tokens += (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0);
      groupMap.set(row.group_id, item);
    }
    const groups = [...groupMap.values()].sort((a, b) => b.calls - a.calls).slice(0, 8);
    const e2e = messages.map((m) => Number(m.e2e_ms) || 0);
    const models = messages.map((m) => modelByTrace.get(m.trace_id) || 0);
    const queues = messages.map((m) => Math.max(0, (Number(m.e2e_ms) || 0)
      - (modelByTrace.get(m.trace_id) || 0)
      - (Number(m.rendered_ms) || 0)
      - (Number(m.send_ms) || 0)));
    const renders = messages.map((m) => Number(m.rendered_ms) || 0);
    const sends = messages.map((m) => Number(m.send_ms) || 0);
    const latestBalance = db.prepare('SELECT currency,total,at FROM balance_snapshots ORDER BY at DESC LIMIT 1').get();
    const recent = db.prepare(`
      SELECT trace_id, kind, group_id, model, prompt_tokens, completion_tokens,
        model_ms, status, error_kind, started_at
      FROM calls ORDER BY started_at DESC LIMIT 8
    `).all();
    return {
      installed: true,
      days,
      calls,
      groups,
      recent,
      historyDays: history.length,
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
  const match = /^(group|private):(.+)$/.exec(value);
  if (match) return { kind: match[1], id: match[2] };
  return { kind: 'group', id: value };
}

function memory(ctx, {
  scope = '', query = '', category = '', limit = 0, page = 1, pageSize = 20,
} = {}) {
  const base = ctx.baseDir || process.cwd();
  const file = path.join(base, 'data', 'qqgm-memory.sqlite');
  const cfg = readMemoryConfig(ctx);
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

  // 主插件后端是 sqlite 且已有数据才展示 SQLite；否则优先识别旧 MD
  const useSqlite = cfg.backend === 'sqlite' && sqliteItems.length > 0;
  const source = useSqlite ? sqliteItems : (md.entries.length ? md.entries : sqliteItems);
  const parsed = parseScope(scope);
  let filtered = source;
  if (parsed) filtered = filtered.filter((item) => item.scope_kind === parsed.kind && String(item.scope_id) === String(parsed.id));

  // 分类计数跟随当前范围，切范围时计数不会对不上
  const scopeFiltered = filtered;
  const categories = new Map();
  for (const item of scopeFiltered) {
    const key = item.category || '未分类';
    categories.set(key, (categories.get(key) || 0) + 1);
  }

  if (category) filtered = filtered.filter((item) => (item.category || '未分类') === category);
  if (query) filtered = filtered.filter((item) => String(item.content).includes(query) || String(item.label || '').includes(query));

  const size = Math.max(1, Math.min(100, Number(limit) || Number(pageSize) || 20));
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.max(1, Math.min(pages, Number(page) || 1));
  const items = filtered.slice((current - 1) * size, current * size);

  const scopes = new Map();
  for (const item of source) {
    const key = `${item.scope_kind}:${item.scope_id || ''}`;
    scopes.set(key, (scopes.get(key) || 0) + 1);
  }
  return {
    installed: sqliteInstalled || md.entries.length > 0,
    backend: cfg.backend,
    sqliteInstalled,
    sqliteTotal: sqliteItems.length,
    useSqlite,
    needsMigration: md.entries.length > 0 && !useSqlite,
    items,
    total: source.length,
    scopeTotal: scopeFiltered.length,
    matched: filtered.length,
    page: current,
    pageSize: size,
    pages,
    md: { files: md.files, total: md.entries.length },
    scopes: [...scopes].map(([key, n]) => {
      const [scope_kind, scope_id] = key.split(':');
      return { scope_kind, scope_id, n };
    }),
    categories: [...categories].map(([category, n]) => ({ category, n })),
  };
}

function monitorTrend(ctx, days = 7) {
  const base = ctx.baseDir || process.cwd();
  const file = path.join(base, 'data', 'qqgm-monitor.sqlite');
  const count = Math.max(2, Math.min(90, Number(days) || 7));
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (count - 1)).getTime();
  if (!fs.existsSync(file)) return { installed: false, days: count, points: [] };
  let db;
  try { db = new DatabaseSync(file); } catch { return { installed: false, days: count, points: [], error: 'SQLite 打开失败' }; }
  try {
    const rows = monitorDailyRows(db, start, end);
    const buckets = new Map();
    for (let i = 0; i < count; i += 1) {
      const d = new Date(start + i * 86400_000);
      const key = dayKey(d.getTime());
      buckets.set(key, { date: key, label: key.slice(5), calls: 0, tokens: 0 });
    }
    for (const row of rows) {
      const bucket = buckets.get(row.day);
      if (!bucket) continue;
      bucket.calls += Number(row.calls) || 0;
      bucket.tokens += (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0);
    }
    return { installed: true, days: count, points: [...buckets.values()] };
  } catch (error) {
    return { installed: false, days: count, points: [], error: String(error) };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function monitorExport(ctx, { days = 3650 } = {}) {
  const base = ctx.baseDir || process.cwd();
  const file = path.join(base, 'data', 'qqgm-monitor.sqlite');
  const count = Math.max(1, Math.min(3650, Number(days) || 3650));
  const from = startOfDay() - (count - 1) * 86400_000;
  const to = startOfDay() + 86400_000;
  if (!fs.existsSync(file)) return { installed: false, days: count, rows: [], totals: null };
  let db;
  try { db = new DatabaseSync(file); } catch {
    return { installed: false, days: count, rows: [], totals: null, error: 'SQLite 打开失败' };
  }
  try {
    const rows = monitorDailyRows(db, from, to);
    return {
      installed: true,
      days: count,
      from,
      to,
      generatedAt: Date.now(),
      rows,
      totals: sumDaily(rows),
    };
  } catch (error) {
    return { installed: false, days: count, rows: [], totals: null, error: String(error) };
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

module.exports = { pluginList, monitor, monitorTrend, monitorExport, memory, AUTHOR };
