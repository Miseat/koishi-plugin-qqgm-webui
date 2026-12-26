/**
 * WebUI 集成测试：起一个最小 HTTP 适配器，真实加载 index.js 的路由。
 *
 * 覆盖：Bot 状态、附属插件 Schema 配置（含访问令牌）、记忆后端联动写入、
 *       进程内日志、监控趋势、静态页面、令牌鉴权。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const WEBUI = path.resolve(import.meta.dirname, '..');
const MAIN = path.resolve(WEBUI, '..', 'nestim-qq-group-manager');
const SQLITE = path.resolve(WEBUI, '..', 'qqgm-sqlite');
const requireMain = createRequire(path.join(MAIN, 'package.json'));

let temp;
let server;
let base;
let ctx;
let routes = [];
let unregisterDemo = null;

function junction(target, link) {
  fs.mkdirSync(path.dirname(link), { recursive: true });
  if (!fs.existsSync(link)) fs.symlinkSync(target, link, 'junction');
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const source = path.join(from, name);
    const target = path.join(to, name);
    if (fs.statSync(source).isDirectory()) copyDir(source, target);
    else fs.copyFileSync(source, target);
  }
}

function writeKoishiYml() {
  const yml = [
    'plugins:',
    "  '@nestim/qq-group-manager:test1':",
    '    enableMemory: true',
    '    memoryBackend: md',
    '    memoryDbFile: data/qqgm-memory.sqlite',
    '    aiContextWindow: 30',
    "  '@nestim/qqgm-sqlite:sql1':",
    '    enabled: true',
    '    dbFile: data/qqgm-memory.sqlite',
    '    allowedUserIds:',
    "      - '692400912'",
    "  '@nestim/qqgm-webui:web1':",
    '    enabled: true',
    '    route: /qqgm',
    "    token: 'secret-token'",
    '    allowRemote: false',
    '    logLines: 500',
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(temp, 'koishi.yml'), yml, 'utf8');
}

function makeKoa(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  return {
    request: req,
    req,
    path: url.pathname,
    querystring: url.search.replace(/^\?/, ''),
    query: Object.fromEntries(url.searchParams),
    status: 200,
    type: '',
    body: null,
    headers: {},
    set(key, value) {
      this.headers[key] = value;
    },
    redirect(location) {
      res.statusCode = 302;
      res.setHeader('Location', location);
      res.end();
    },
  };
}

async function dispatch(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const route = routes.find((item) => item.method === req.method && item.path === url.pathname);
  const koa = makeKoa(req, res);
  if (!route) {
    res.statusCode = 404;
    res.end('not found');
    return;
  }
  try {
    await route.handler(koa);
  } catch (error) {
    res.statusCode = 500;
    res.end(String(error && error.stack || error));
    return;
  }
  if (res.writableEnded) return;
  res.statusCode = koa.status || 200;
  for (const [key, value] of Object.entries(koa.headers || {})) res.setHeader(key, value);
  if (koa.type) res.setHeader('Content-Type', koa.type);
  const body = koa.body;
  if (body && typeof body.pipe === 'function') {
    body.pipe(res);
    return;
  }
  if (body && typeof body === 'object') {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
    return;
  }
  res.end(body == null ? '' : String(body));
}

function url(pathname) {
  return `${base}${pathname}`;
}

async function getJson(pathname, withToken = true) {
  const target = withToken
    ? `${pathname}${pathname.includes('?') ? '&' : '?'}token=secret-token`
    : pathname;
  const res = await fetch(url(target));
  return { res, data: await res.json().catch(() => null) };
}

async function postJson(pathname, body, withToken = true) {
  const target = withToken
    ? `${pathname}${pathname.includes('?') ? '&' : '?'}token=secret-token`
    : pathname;
  const res = await fetch(url(target), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, res, data: await res.json().catch(() => null) };
}

before(async () => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qqgm-webui-test-'));
  fs.mkdirSync(path.join(temp, 'data'), { recursive: true });
  copyDir(path.join(WEBUI, 'lib'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-webui', 'lib'));
  copyDir(path.join(WEBUI, 'public'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-webui', 'public'));
  fs.copyFileSync(path.join(WEBUI, 'index.js'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-webui', 'index.js'));
  fs.copyFileSync(path.join(WEBUI, 'package.json'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-webui', 'package.json'));

  junction(path.join(MAIN), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qq-group-manager'));
  // 数据库插件复制进来，保证它 require('koishi') 能解析到临时目录里的 koishi
  copyDir(path.join(SQLITE, 'lib'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-sqlite', 'lib'));
  fs.copyFileSync(path.join(SQLITE, 'index.js'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-sqlite', 'index.js'));
  fs.copyFileSync(path.join(SQLITE, 'package.json'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-sqlite', 'package.json'));
  junction(path.join(MAIN, 'node_modules', 'koishi'), path.join(temp, 'node_modules', 'koishi'));
  junction(path.join(MAIN, 'node_modules', '.pnpm', 'js-yaml@4.3.2', 'node_modules', 'js-yaml'), path.join(temp, 'node_modules', 'js-yaml'));

  writeKoishiYml();

  routes = [];
  ctx = {
    baseDir: temp,
    bots: [
      { selfId: '3080427057', platform: 'onebot', status: 1, user: { name: 'QQGM Bot' } },
      { selfId: '1905541431', platform: 'qq', status: 0, user: { name: 'QQ Bot' } },
    ],
    logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
    root: { get() { return undefined; }, set() {} },
    server: {
      get(pathname, handler) { routes.push({ method: 'GET', path: pathname, handler }); },
      post(pathname, handler) { routes.push({ method: 'POST', path: pathname, handler }); },
    },
    on() {},
  };

  // SDK：模拟一个附属插件自注册页面，验证 WebUI 不写死插件也能渲染与执行动作。
  const { createRegistry } = requireMain(path.join(
    temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-webui', 'lib', 'sdk.js',
  ));
  unregisterDemo = createRegistry().registerPage({
    id: 'demo',
    plugin: '@nestim/koishi-plugin-qqgm-sqlite',
    title: '演示页',
    icon: 'database',
    order: 1,
    filters: [{ key: 'kind', label: '类型', type: 'select', source: 'kinds' }],
    stats: [{ key: 'total', label: '总数', format: 'number' }],
    table: {
      columns: [
        { key: 'name', label: '名称' },
        { key: 'at', label: '时间', format: 'time' },
      ],
    },
    actions: [
      { id: 'export', label: '导出', type: 'download' },
      { id: 'echo', label: '回声' },
    ],
    load: async (params) => ({
      stats: { total: 2 },
      rows: [{ name: `a-${params.kind || 'all'}`, at: 1700000000000 }],
      total: 2,
      page: 1,
      pages: 1,
      pageSize: 10,
      facets: { kinds: [{ value: 'a', label: 'A', n: 2 }] },
    }),
    api: {
      export: async () => ({ download: { filename: 'demo.txt', content: 'hello' } }),
      echo: async (input) => ({ echo: input.value }),
    },
  });

  const webui = requireMain(path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-webui', 'index.js'));
  webui.apply(ctx, {
    enabled: true,
    route: '/qqgm',
    token: 'secret-token',
    allowRemote: false,
    allowInstall: false,
    logLines: 500,
  });

  server = http.createServer((req, res) => { dispatch(req, res); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (unregisterDemo) unregisterDemo();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (temp) fs.rmSync(temp, { recursive: true, force: true });
});

test('静态页面：新增移动菜单，旧搜索/假状态已移除', async () => {
  const res = await fetch(url('/qqgm/?token=secret-token'));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /id="menuBtn"/);
  assert.match(html, /id="sidebarBackdrop"/);
  assert.match(html, /id="botStatus"/);
  assert.doesNotMatch(html, /globalSearch/);
  assert.doesNotMatch(html, /nav-dot/);
  assert.doesNotMatch(html, /Bot 在线<\/span>/);
});

test('令牌鉴权：不带 token 返回 401', async () => {
  const res = await fetch(url('/qqgm/api/status'));
  assert.equal(res.status, 401);
});

test('Bot 状态来自 ctx.bots，不再写死在线', async () => {
  const { res, data } = await getJson('/qqgm/api/status');
  assert.equal(res.status, 200);
  assert.equal(data.total, 2);
  assert.equal(data.online, 1);
  assert.equal(data.onlineNow, true);
  assert.equal(data.bots[0].statusText, '在线');
  assert.equal(data.bots[1].statusText, '离线');
});

test('附属插件列表带安装/启用状态', async () => {
  const { data } = await getJson('/qqgm/api/config/plugins');
  const names = data.plugins.map((item) => item.id);
  assert.ok(names.includes('qqgm-sqlite'));
  assert.ok(names.includes('qqgm-webui'));
  const sqlite = data.plugins.find((item) => item.id === 'qqgm-sqlite');
  assert.equal(sqlite.installed, true);
  assert.equal(sqlite.configured, true);
  assert.equal(sqlite.title, '数据库', '标题来自 package.json 的 koishi.webui 清单');
});

test('插件扫描：忽略 .bak / .bak. 备份目录', () => {
  const base = path.join(temp, 'scan');
  const root = path.join(base, 'node_modules', '@nestim');
  const real = path.join(root, 'koishi-plugin-foo');
  const backup = path.join(root, 'koishi-plugin-foo.bak.0.1.0');
  fs.mkdirSync(real, { recursive: true });
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(path.join(real, 'package.json'), JSON.stringify({
    name: '@nestim/koishi-plugin-foo',
    version: '2.0.0',
    koishi: { webui: { title: 'Foo' } },
  }));
  fs.writeFileSync(path.join(backup, 'package.json'), JSON.stringify({
    name: '@nestim/koishi-plugin-foo',
    version: '1.0.0',
  }));
  const { pluginList } = requireMain(path.join(WEBUI, 'lib', 'data.js'));
  const list = pluginList({ baseDir: base });
  const foo = list.list.find((item) => item.id === 'foo');
  assert.equal(foo.version, '2.0.0');
  assert.equal(foo.title, 'Foo');
});

test('SDK：插件自注册页面出现在 /api/pages', async () => {
  const { data } = await getJson('/qqgm/api/pages');
  assert.equal(data.version, 1);
  const demo = data.pages.find((page) => page.id === 'demo');
  assert.ok(demo);
  assert.equal(demo.title, '演示页');
  assert.equal(demo.plugin, '@nestim/koishi-plugin-qqgm-sqlite');
  assert.equal(demo.load, undefined, '页面描述不能把函数序列化给前端');
});

test('SDK：按页面描述取数，筛选参数原样透传', async () => {
  const { data } = await getJson('/qqgm/api/page?id=demo&kind=a');
  assert.equal(data.ok, true);
  assert.equal(data.data.stats.total, 2);
  assert.equal(data.data.rows[0].name, 'a-a');
  assert.equal(data.data.facets.kinds[0].value, 'a');
});

test('SDK：动作支持 JSON 返回与文件下载', async () => {
  const echo = await fetch(url('/qqgm/api/page/action?token=secret-token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'demo', action: 'echo', input: { value: 'hi' } }),
  });
  assert.equal(echo.status, 200);
  assert.equal((await echo.json()).echo, 'hi');

  const file = await fetch(url('/qqgm/api/page/action?token=secret-token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'demo', action: 'export', input: {} }),
  });
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition') || '', /attachment/);
  assert.equal(await file.text(), 'hello');
});

test('SDK：未知页面与未知动作分别返回 404/400', async () => {
  const missing = await getJson('/qqgm/api/page?id=nope');
  assert.equal(missing.res.status, 404);
  const badAction = await fetch(url('/qqgm/api/page/action?token=secret-token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'demo', action: 'nope', input: {} }),
  });
  assert.equal(badAction.status, 400);
});

test('访问令牌可以读取（前端用小眼睛切换显示）', async () => {
  const { data } = await getJson('/qqgm/api/config/plugin?name=@nestim/koishi-plugin-qqgm-webui');
  const tokenField = data.fields.find((field) => field.key === 'token');
  assert.ok(tokenField, '必须有 token 字段');
  assert.equal(tokenField.sensitive, true);
  assert.equal(data.values.token, 'secret-token');
});

test('数据库插件配置：总开关与库文件来自自身 Schema', async () => {
  const { data } = await getJson('/qqgm/api/config/plugin?name=@nestim/koishi-plugin-qqgm-sqlite');
  const enabled = data.fields.find((field) => field.key === 'enabled');
  assert.ok(enabled, '必须有总开关字段');
  assert.equal(enabled.type, 'boolean');
  const dbField = data.fields.find((field) => field.key === 'dbFile');
  assert.ok(dbField);
  assert.equal(data.values.dbFile, 'data/qqgm-memory.sqlite');
});

test('保存附属插件配置：只改目标插件字段，保留其它 yaml', async () => {
  const res = await fetch(url('/qqgm/api/config/plugin?token=secret-token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '@nestim/koishi-plugin-qqgm-sqlite',
      values: { dbFile: 'data/qqgm-memory.sqlite' },
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.ok(data.backup && fs.existsSync(data.backup));
  const yml = fs.readFileSync(path.join(temp, 'koishi.yml'), 'utf8');
  assert.match(yml, /@nestim\/qqgm-sqlite:sql1/);
  assert.match(yml, /allowedUserIds:/);
});

test('保存访问令牌后能读回新值', async () => {
  const res = await fetch(url('/qqgm/api/config/plugin?token=secret-token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '@nestim/koishi-plugin-qqgm-webui',
      values: { token: 'new-token-123' },
    }),
  });
  assert.equal(res.status, 200);
  const { data } = await getJson('/qqgm/api/config/plugin?name=@nestim/koishi-plugin-qqgm-webui');
  assert.equal(data.values.token, 'new-token-123');
});

test('日志：进程内日志能通过 /api/logs 读到', async () => {
  const Logger = requireMain('koishi').Logger;
  new Logger('qqgm-test').info('hello from test log');
  await new Promise((resolve) => setTimeout(resolve, 50));
  const { data } = await getJson('/qqgm/api/logs?lines=50');
  assert.ok(data.lines.some((line) => line.text.includes('hello from test log')));
  assert.equal(data.source, 'memory');
});

test('监控趋势：按天聚合，支持 7/30 天', async () => {
  const { DatabaseSync } = requireMain('node:sqlite');
  const db = new DatabaseSync(path.join(temp, 'data', 'qqgm-monitor.sqlite'));
  db.exec('CREATE TABLE calls (trace_id TEXT, kind TEXT, group_id TEXT, model TEXT, prompt_tokens INTEGER, completion_tokens INTEGER, cache_tokens INTEGER, reasoning_tokens INTEGER, cost REAL, retries INTEGER, model_ms REAL, status TEXT, error_kind TEXT, started_at INTEGER)');
  db.exec('CREATE TABLE messages (trace_id TEXT, received_at INTEGER, e2e_ms REAL, rendered_ms REAL, send_ms REAL)');
  db.exec('CREATE TABLE balance_snapshots (currency TEXT, total REAL, at INTEGER)');
  db.exec(`CREATE TABLE daily (
    day TEXT NOT NULL, group_id TEXT NOT NULL DEFAULT '', calls INTEGER DEFAULT 0,
    ok INTEGER DEFAULT 0, fail INTEGER DEFAULT 0, timeout INTEGER DEFAULT 0,
    parse_fail INTEGER DEFAULT 0, prompt_tokens INTEGER DEFAULT 0,
    completion_tokens INTEGER DEFAULT 0, cache_tokens INTEGER DEFAULT 0,
    reasoning_tokens INTEGER DEFAULT 0, cost REAL DEFAULT 0, retries INTEGER DEFAULT 0,
    PRIMARY KEY(day, group_id)
  )`);
  const now = Date.now();
  const insert = db.prepare('INSERT INTO calls VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  insert.run('trace-today', 'reply', '1103369527', 'deepseek-chat', 100, 20, 0, 0, 0.001, 0, 2100, 'ok', null, now);
  insert.run('trace-yesterday', 'reply', '1103369527', 'deepseek-chat', 50, 10, 0, 0, 0.001, 0, 1800, 'ok', null, now - 86400_000);
  db.prepare('INSERT INTO messages VALUES (?,?,?,?,?)').run('trace-today', now, 3000, 800, 200);
  db.prepare('INSERT INTO balance_snapshots VALUES (?,?,?)').run('CNY', 15.66, now);
  const old = new Date(now - 20 * 86400_000);
  const oldDay = `${old.getFullYear()}-${String(old.getMonth() + 1).padStart(2, '0')}-${String(old.getDate()).padStart(2, '0')}`;
  db.prepare(`INSERT INTO daily(day, group_id, calls, ok, fail, prompt_tokens, completion_tokens, cost)
    VALUES(?,?,?,?,?,?,?,?)`).run(oldDay, '343850842', 4, 4, 0, 400, 100, 0.002);
  db.close();

  const { data } = await getJson('/qqgm/api/monitor/trend?days=7');
  assert.equal(data.installed, true, data.error);
  assert.equal(data.points.length, 7);
  const totalCalls = data.points.reduce((sum, point) => sum + point.calls, 0);
  assert.equal(totalCalls, 2);
  const totalTokens = data.points.reduce((sum, point) => sum + point.tokens, 0);
  assert.equal(totalTokens, 180);

  const today = await getJson('/qqgm/api/monitor?days=1');
  assert.equal(today.data.installed, true);
  assert.equal(today.data.calls.calls, 1);
  assert.ok(today.data.latency.e2e.p50 >= 3000, 'E2E 分位要有值');
  assert.ok(today.data.latency.model.p50 >= 2100, '模型耗时要按 trace 关联，不能恒为 0');
  assert.ok(today.data.latency.render.p50 >= 800, '渲染耗时要有值');
  assert.equal(today.data.balance.total, 15.66);

  const month = await getJson('/qqgm/api/monitor?days=30');
  assert.equal(month.data.calls.calls, 6, '历史 daily 与原始 calls 要合并');
  assert.equal(month.data.calls.prompt, 550);
  assert.equal(month.data.calls.completion, 130);

  const exported = await getJson('/qqgm/api/monitor/export?days=30&format=json');
  assert.equal(exported.data.installed, true);
  assert.equal(exported.data.totals.calls, 6);
  assert.equal(exported.data.rows.length, 3);

  const csvRes = await fetch(url('/qqgm/api/monitor/export?days=30&format=csv&token=secret-token'));
  const csv = await csvRes.text();
  assert.match(csv, /日期,群号,调用/);
  assert.match(csv, /合计/);

  // 自定义日期范围查询、趋势（含金额）与导出
  const fmt = (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const todayStr = fmt(now);
  const yesterdayStr = fmt(now - 86400_000);

  const customMon = await getJson(`/qqgm/api/monitor?startDate=${yesterdayStr}&endDate=${todayStr}`);
  assert.equal(customMon.data.installed, true);
  assert.equal(customMon.data.range.custom, true);
  assert.equal(customMon.data.range.startDate, yesterdayStr);
  assert.equal(customMon.data.range.endDate, todayStr);
  assert.equal(customMon.data.calls.calls, 2);
  assert.equal(customMon.data.dailyBreakdown.length, 2);
  assert.ok(customMon.data.dailyBreakdown.every((row) => row.cost > 0));

  const customTrend = await getJson(`/qqgm/api/monitor/trend?startDate=${yesterdayStr}&endDate=${todayStr}`);
  assert.equal(customTrend.data.installed, true);
  assert.equal(customTrend.data.points.length, 2);
  assert.equal(customTrend.data.hasCost, true);
  assert.ok(customTrend.data.points.every((p) => p.cost > 0 && p.prompt_tokens > 0));

  const customCsvRes = await fetch(url(`/qqgm/api/monitor/export?startDate=${yesterdayStr}&endDate=${todayStr}&format=csv&token=secret-token`));
  assert.equal(customCsvRes.status, 200);
  const cd = customCsvRes.headers.get('content-disposition') || '';
  assert.ok(cd.includes(`${yesterdayStr}_${todayStr}`), `expected date range in filename: ${cd}`);
  const customCsv = await customCsvRes.text();
  assert.ok(customCsv.includes(todayStr) && customCsv.includes(yesterdayStr));
  assert.ok(!customCsv.includes(oldDay), 'custom export should exclude out-of-range days');

  const todayCsvRes = await fetch(url('/qqgm/api/monitor/export?days=1&format=csv&token=secret-token'));
  assert.equal(todayCsvRes.status, 200);
  const todayCsv = await todayCsvRes.text();
  assert.ok(todayCsv.includes(todayStr) && !todayCsv.includes(yesterdayStr));
  assert.match(csv, new RegExp(oldDay));

  const { exportMonitorFiles } = requireMain(path.join(
    temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-webui', 'index.js',
  ));
  const exportConfig = {
    monitorAutoExport: true,
    monitorAutoExportHour: 0,
    monitorExportDir: 'data/qqgm-monitor-exports',
    monitorExportRetentionDays: 365,
  };
  const files = exportMonitorFiles({ baseDir: temp }, exportConfig, { info() {}, warn() {} });
  assert.equal(files.length, 2, '应同时导出 7 天和 30 天');
  assert.ok(files.some((file) => file.includes('-7d-')));
  assert.ok(files.some((file) => file.includes('-30d-')));
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /日期,群号,调用/);
    assert.match(text, /合计/);
  }
  const again = exportMonitorFiles({ baseDir: temp }, exportConfig, { info() {}, warn() {} });
  assert.equal(again.length, 0, '同一天重复执行不应重复导出');
});

test('附属配置 Schema：嵌套数组/长文本识别为可视化控件', () => {
  const { Schema } = requireMain('koishi');
  const { flattenFields } = requireMain(path.join(WEBUI, 'lib', 'plugin-config.js'));
  const Extra = Schema.object({
    style: Schema.string(),
    probability: Schema.number(),
    enabled: Schema.boolean(),
  });
  const Group = Schema.object({
    groupId: Schema.string().required(),
    systemPrompt: Schema.string().role('textarea'),
    extraStyles: Schema.array(Extra),
  });
  const Config = Schema.object({
    groups: Schema.array(Group).default([]),
    bannedPatterns: Schema.array(String).default([]),
    replacements: Schema.array(Schema.object({ from: Schema.string(), to: Schema.string() })).default([]),
    glossary: Schema.array(Schema.object({ term: Schema.string(), meaning: Schema.string() })).default([]),
  });
  const fields = flattenFields(Config);
  const byKey = Object.fromEntries(fields.map((field) => [field.key, field]));

  assert.equal(byKey.bannedPatterns.list, true);
  assert.equal(byKey.bannedPatterns.json, false);

  assert.equal(byKey.replacements.objectList, true);
  assert.equal(byKey.replacements.json, false);
  assert.deepEqual(byKey.replacements.itemFields.map((field) => field.label), ['原文', '替换为']);

  assert.equal(byKey.glossary.objectList, true);
  assert.equal(byKey.glossary.itemFields.every((field) => field.type === 'string'), true);

  assert.equal(byKey.groups.objectList, true);
  const groupFields = Object.fromEntries(byKey.groups.itemFields.map((field) => [field.key, field]));
  assert.equal(groupFields.systemPrompt.long, true);
  assert.equal(groupFields.extraStyles.objectList, true);
  assert.equal(groupFields.extraStyles.itemFields.length, 3);
  assert.equal(groupFields.extraStyles.json, false);
});

test('附属配置 Schema：数字 union 与 hidden 旧字段', () => {
  const { Schema } = requireMain('koishi');
  const { flattenFields } = requireMain(path.join(WEBUI, 'lib', 'plugin-config.js'));
  const Style = Schema.object({
    style: Schema.string(),
    amount: Schema.union([Schema.const(0), Schema.const(25), Schema.const(50), Schema.const(75)]).default(50),
    probability: Schema.number().hidden().deprecated(),
  });
  const fields = flattenFields(Schema.object({ extraStyles: Schema.array(Style).default([]) }));
  const extra = fields.find((field) => field.key === 'extraStyles');
  const amount = extra.itemFields.find((field) => field.key === 'amount');
  assert.equal(amount.numericUnion, true);
  assert.deepEqual(amount.options, ['0', '25', '50', '75']);
  assert.equal(extra.itemFields.some((field) => field.key === 'probability'), false, 'hidden 字段不应出现');
});

test('chat-style 旧 amount 在读取时换算成 probability', () => {
  const { migrateStyleAmounts } = requireMain(path.join(WEBUI, 'lib', 'plugin-config.js'));
  const values = migrateStyleAmounts({
    extraStyles: [{ style: 'a', amount: 75 }, { style: 'b', probability: 0.2 }],
    groups: [{ groupId: 'g', extraStyles: [{ style: 'c', amount: 25 }] }],
  });
  assert.equal(values.extraStyles[0].probability, 0.75);
  assert.equal(values.extraStyles[1].probability, 0.2);
  assert.equal(values.groups[0].extraStyles[0].probability, 0.25);
});

test('主插件 Schema 分组可读，供图标化导航使用', async () => {
  const { data } = await getJson('/qqgm/api/config/main');
  assert.equal(data.available, true);
  assert.equal(data.groups.length, 14);
  assert.ok(data.groups.every((group) => typeof group.title === 'string' && group.fields.length));

  const byTitle = new Map(data.groups.map((group) => [group.title, group]));
  const base = byTitle.get('基础设置');
  assert.ok(base, '应包含基础设置');
  assert.equal(base.fields.length, 15);
  assert.ok(base.fields.some((f) => f.key === 'enableJoinRequestReview'));
  assert.ok(base.fields.some((f) => f.key === 'joinRequestReviewTtlMinutes'));
  assert.ok(base.fields.some((f) => f.key === 'pendingJoinFileName'));

  const fun = byTitle.get('娱乐与互动');
  assert.ok(fun, '应合并为娱乐与互动');
  assert.equal(fun.fields.length, 12);
  assert.ok(fun.fields.some((f) => f.key === 'enableFunInteractionTools'));
  assert.ok(fun.fields.some((f) => f.key === 'enableRepeater'));
  assert.equal(byTitle.has('娱乐设置'), false);
  assert.equal(byTitle.has('群聊互动'), false);

  const aiTitles = ['AI 模型与人设', 'AI 触发与冷却', 'AI 攒批与话题', 'AI 上下文与识图', 'AI 联网与读网页'];
  const aiTotal = aiTitles.reduce((sum, title) => sum + (byTitle.get(title)?.fields.length || 0), 0);
  assert.equal(aiTotal, 65);
  assert.ok(byTitle.get('AI 攒批与话题').fields.some((f) => f.key === 'aiBurstEnabled'));
  assert.equal(byTitle.has('AI 回复'), false);

  const groupRules = data.groups.flatMap((g) => g.fields).find((f) => f.key === 'groupRules');
  assert.ok(groupRules && Array.isArray(groupRules.itemFields));
  const sectionOf = (key) => groupRules.itemFields.find((item) => item.key === key)?.section;
  assert.equal(sectionOf('aiBurstEnabled'), 'ai');
  assert.equal(sectionOf('aiDailyGroupTokenLimit'), 'ai');
  assert.equal(sectionOf('aiModerationEnabled'), 'moderation');
  assert.equal(sectionOf('dryRun'), 'moderation');
  assert.equal(sectionOf('bannedWords'), 'words');
  assert.equal(sectionOf('enableJoinRequestReview'), 'join');
  assert.equal(sectionOf('blacklistEnabled'), 'blacklist');

  const { inferGroupRuleSection, splitLabelAndDesc } = requireMain(path.join(WEBUI, 'lib', 'main-schema.js'));
  assert.equal(inferGroupRuleSection('brandNewExperimentalFlag', '未定义新分组'), 'other');

  // 标题与说明自动去重拆分
  const splitBurst = splitLabelAndDesc('aiBurstEnabled', '等说完再回（多句合并）：开启后，群里有人连续发几句时先安静等一会儿。');
  assert.equal(splitBurst.label, '等说完再回（多句合并）');
  assert.equal(splitBurst.description, '开启后，群里有人连续发几句时先安静等一会儿。');

  const splitShort = splitLabelAndDesc('flag', '只显示一次。');
  assert.equal(splitShort.label, '只显示一次');
  assert.equal(splitShort.description, '');

  const splitUrl = splitLabelAndDesc('endpoint', 'https://api.example.com/v1 接口地址');
  assert.equal(splitUrl.label, 'endpoint');
  assert.equal(splitUrl.description, 'https://api.example.com/v1 接口地址');

  const burstGroup = byTitle.get('AI 攒批与话题');
  const burstField = burstGroup.fields.find((f) => f.key === 'aiBurstEnabled');
  const decayField = burstGroup.fields.find((f) => f.key === 'aiBurstDecayFactor');
  assert.equal(burstField.label, '等说完再回（多句合并）');
  assert.ok(!burstField.description.startsWith(burstField.label));
  assert.equal(decayField.label, '连续插话的等待缩短比例');
  assert.ok(!decayField.description.startsWith(decayField.label));
});

test('记忆库分页与分类筛选', async () => {
  const { DatabaseSync } = requireMain('node:sqlite');
  const db = new DatabaseSync(path.join(temp, 'data', 'qqgm-memory.sqlite'));
  db.exec(`CREATE TABLE memories (id INTEGER PRIMARY KEY AUTOINCREMENT, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL DEFAULT '', category TEXT, label TEXT, content TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1)`);
  const insert = db.prepare('INSERT INTO memories (scope_kind,scope_id,category,label,content,hash,created_at,updated_at,active) VALUES (?,?,?,?,?,?,?,?,1)');
  const now = Date.now();
  for (let i = 0; i < 18; i += 1) {
    const category = i % 3 === 0 ? '长期话题' : (i % 3 === 1 ? '群内黑话' : '人物关系');
    insert.run('group', '1103369527', category, '自动归纳', `测试记忆 ${i}`, `h${i}`, now - i * 1000, now - i * 1000);
  }
  db.close();

  const page2 = await getJson('/qqgm/api/memory?page=2&pageSize=10');
  assert.equal(page2.data.matched, 18);
  assert.equal(page2.data.pages, 2);
  assert.equal(page2.data.page, 2);
  assert.equal(page2.data.items.length, 8);

  const last = await getJson('/qqgm/api/memory?page=99&pageSize=10');
  assert.equal(last.data.page, 2);

  const jargon = await getJson(`/qqgm/api/memory?category=${encodeURIComponent('群内黑话')}&pageSize=10`);
  assert.equal(jargon.data.matched, 6);
  assert.ok(jargon.data.items.every((item) => item.category === '群内黑话'));
  assert.equal(jargon.data.categories.find((item) => item.category === '群内黑话').n, 6);
});

test('无 loader 时保存主配置兼容返回 reloaded=false, restartRequired=true', async () => {
  delete ctx.root.loader;
  delete ctx.loader;
  const { status, data } = await postJson('/qqgm/api/config/main', {
    values: { aiMessageThreshold: 12 },
  });
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.reloaded, false);
  assert.equal(data.restartRequired, true);
});

test('有 loader 时保存主配置与 WebUI 配置自动热重载，且 /api/reload 需鉴权并跳过自身', async () => {
  const calls = [];
  const entry = { id: 'entry' };
  const loader = {
    entry,
    config: { plugins: {} },
    async reload(parent, key, cfg) {
      calls.push({ parent, key, cfg });
    },
  };
  ctx.root.loader = loader;

  // 1) POST /api/config/main 自动热重载主插件
  const mainRes = await postJson('/qqgm/api/config/main', {
    values: { aiMessageThreshold: 16 },
  });
  assert.equal(mainRes.status, 200);
  assert.equal(mainRes.data.ok, true);
  assert.equal(mainRes.data.reloaded, true);
  assert.equal(mainRes.data.restartRequired, false);
  assert.deepEqual(mainRes.data.reloadedInstances, ['@nestim/qq-group-manager:test1']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].parent, entry);
  assert.equal(calls[0].key, '@nestim/qq-group-manager:test1');
  assert.equal(calls[0].cfg.aiMessageThreshold, 16);
  assert.equal(loader.config.plugins['@nestim/qq-group-manager:test1'].aiMessageThreshold, 16);

  // 2) POST /api/config/plugin 修改 WebUI 自身配置时延迟重载，不阻塞响应
  calls.length = 0;
  const selfRes = await postJson('/qqgm/api/config/plugin', {
    name: '@nestim/koishi-plugin-qqgm-webui',
    values: { logLines: 600 },
  });
  assert.equal(selfRes.status, 200);
  assert.equal(selfRes.data.ok, true);
  assert.equal(selfRes.data.restartRequired, false);
  assert.deepEqual(selfRes.data.deferredInstances, ['@nestim/qqgm-webui:web1']);
  assert.equal(calls.length, 0, 'WebUI 自身重载应延迟执行');
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].key, '@nestim/qqgm-webui:web1');
  assert.equal(calls[0].cfg.logLines, 600);

  // 3) POST /api/reload 未带 token 返回 401
  const unauth = await fetch(`${base}/qqgm/api/reload`, { method: 'POST' });
  assert.equal(unauth.status, 401);

  // 4) POST /api/reload 带 token 重载主插件与附属插件，跳过 qqgm-webui 自身
  calls.length = 0;
  const reloadRes = await postJson('/qqgm/api/reload', {});
  assert.equal(reloadRes.status, 200);
  assert.equal(reloadRes.data.ok, true);
  assert.ok(reloadRes.data.reloaded.includes('@nestim/qq-group-manager:test1'));
  assert.ok(reloadRes.data.reloaded.includes('@nestim/qqgm-sqlite:sql1'));
  assert.ok(!reloadRes.data.reloaded.includes('@nestim/qqgm-webui:web1'));
  assert.ok(!calls.some((item) => item.key === '@nestim/qqgm-webui:web1'));

  delete ctx.root.loader;
});
