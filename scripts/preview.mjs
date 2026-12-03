/**
 * 本地预览：把 WebUI 装进一个临时 Koishi 目录，起 HTTP 服务并写入演示数据。
 *
 * 用法：node scripts/preview.mjs [port]
 * 然后打开 http://127.0.0.1:PORT/qqgm/?token=preview
 *
 * 仅用于开发/截图验证，不发布到 npm。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const WEBUI = path.resolve(import.meta.dirname, '..');
const MAIN = path.resolve(WEBUI, '..', 'nestim-qq-group-manager');
const MEMORY = path.resolve(WEBUI, '..', 'qqgm-memory');
const CHAT_STYLE = path.resolve(WEBUI, '..', 'qqgm-chat-style');
const PRIVATE = path.resolve(WEBUI, '..', 'qqgm-private');
const requireMain = createRequire(path.join(MAIN, 'package.json'));
const PORT = Number(process.argv[2]) || 7311;
const TOKEN = 'preview';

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

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qqgm-webui-preview-'));
fs.mkdirSync(path.join(temp, 'data'), { recursive: true });

const pluginDir = path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-webui');
copyDir(path.join(WEBUI, 'lib'), path.join(pluginDir, 'lib'));
copyDir(path.join(WEBUI, 'public'), path.join(pluginDir, 'public'));
fs.copyFileSync(path.join(WEBUI, 'index.js'), path.join(pluginDir, 'index.js'));
fs.copyFileSync(path.join(WEBUI, 'package.json'), path.join(pluginDir, 'package.json'));

junction(MAIN, path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qq-group-manager'));
copyDir(path.join(MEMORY, 'lib'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-memory', 'lib'));
fs.copyFileSync(path.join(MEMORY, 'index.js'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-memory', 'index.js'));
fs.copyFileSync(path.join(MEMORY, 'package.json'), path.join(temp, 'node_modules', '@nestim', 'koishi-plugin-qqgm-memory', 'package.json'));

for (const [source, name] of [[CHAT_STYLE, 'qqgm-chat-style'], [PRIVATE, 'qqgm-private']]) {
  if (!fs.existsSync(path.join(source, 'index.js'))) continue;
  const target = path.join(temp, 'node_modules', '@nestim', `koishi-plugin-${name}`);
  fs.mkdirSync(target, { recursive: true });
  if (fs.existsSync(path.join(source, 'lib'))) copyDir(path.join(source, 'lib'), path.join(target, 'lib'));
  fs.copyFileSync(path.join(source, 'index.js'), path.join(target, 'index.js'));
  fs.copyFileSync(path.join(source, 'package.json'), path.join(target, 'package.json'));
}
junction(path.join(MAIN, 'node_modules', 'koishi'), path.join(temp, 'node_modules', 'koishi'));
junction(path.join(MAIN, 'node_modules', '.pnpm', 'js-yaml@4.3.2', 'node_modules', 'js-yaml'), path.join(temp, 'node_modules', 'js-yaml'));

fs.writeFileSync(path.join(temp, 'koishi.yml'), [
  'plugins:',
  "  '@nestim/qq-group-manager:test1':",
  '    enableMemory: true',
  '    memoryBackend: sqlite',
  '    memoryDbFile: data/qqgm-memory.sqlite',
  '    aiContextWindow: 30',
  '    groupRules:',
  "      - guildId: '1103369527'",
  '        enableAiReply: true',
  '        bannedWords:',
  '          - 领红包',
  '        whitelistKeywords:',
  '          - 宣传部',
  '          - 招新',
  '        strongKeywords:',
  '          - 有没有美女',
  "  '@nestim/qqgm-memory:mem1':",
  '    enabled: true',
  '    dbFile: data/qqgm-memory.sqlite',
  '    allowedUserIds:',
  "      - '692400912'",
  "  '@nestim/qqgm-monitor:mon1':",
  '    enabled: true',
  '    dbFile: data/qqgm-monitor.sqlite',
  "  '@nestim/qqgm-meme:meme1':",
  '    memeRoot: data/memes',
  '    minIntervalSeconds: 15',
  "  '@nestim/qqgm-chat-style:style1':",
  '    primaryStyle: northern-netizen-chat',
  '    extraStyles:',
  '      - style: naruto-mobile-chat',
  '        probability: 0.3',
  '        enabled: true',
  '    bannedPatterns:',
  '      - 作为一个AI',
  '      - 你细品',
  '    replacements:',
  '      - from: "……"',
  '        to: "..."',
  '    glossary:',
  '      - term: ml',
  '        meaning: 二游语境指 master love（角色只爱玩家），不是 machine learning',
  "  '@nestim/qqgm-private:private1':",
  '    enabled: true',
  '    allowedUsers:',
  "      - '692400912'",
  '    blockedUsers: []',
  '    systemPrompt: 你是私聊里的朋友，说话自然。',
  '    minIntervalSeconds: 2',
  '    maxContext: 20',
  "  '@nestim/qqgm-webui:web1':",
  '    enabled: true',
  '    route: /qqgm',
  `    token: '${TOKEN}'`,
  '    allowRemote: false',
  '    logLines: 800',
].join('\n') + '\n', 'utf8');

// ---- 监控演示库
{
  const { DatabaseSync } = requireMain('node:sqlite');
  const db = new DatabaseSync(path.join(temp, 'data', 'qqgm-monitor.sqlite'));
  db.exec(`
    CREATE TABLE calls (trace_id TEXT, kind TEXT, group_id TEXT, model TEXT, prompt_tokens INTEGER, completion_tokens INTEGER, cache_tokens INTEGER, cost REAL, retries INTEGER, model_ms REAL, status TEXT, error_kind TEXT, started_at INTEGER);
    CREATE TABLE messages (trace_id TEXT, received_at INTEGER, e2e_ms REAL, rendered_ms REAL, send_ms REAL);
    CREATE TABLE balance_snapshots (currency TEXT, total REAL, at INTEGER);
  `);
  const now = Date.now();
  const call = db.prepare('INSERT INTO calls VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const msg = db.prepare('INSERT INTO messages VALUES (?,?,?,?,?)');
  for (let day = 0; day < 30; day += 1) {
    const base = now - day * 86400_000;
    for (let i = 0; i < 3 + (day % 5); i += 1) {
      const id = `t${day}-${i}`;
      call.run(id, i === 2 ? 'memory' : 'reply', '1103369527', 'deepseek-chat', 1800 + i * 120, 320, 900, 0.002, 0, 2100 + i * 400, i === 1 && day === 0 ? 'fail' : 'ok', i === 1 && day === 0 ? 'empty' : null, base - i * 60000);
      if (i !== 2) msg.run(id, base - i * 60000, 3000 + i * 900, 820, 210);
    }
  }
  db.prepare('INSERT INTO balance_snapshots VALUES (?,?,?)').run('CNY', 15.66, now);
  db.close();
}

// ---- 记忆演示库
{
  const { DatabaseSync } = requireMain('node:sqlite');
  const db = new DatabaseSync(path.join(temp, 'data', 'qqgm-memory.sqlite'));
  db.exec(`CREATE TABLE memories (id INTEGER PRIMARY KEY AUTOINCREMENT, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL DEFAULT '', category TEXT, label TEXT, content TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1)`);
  const insert = db.prepare('INSERT INTO memories (scope_kind,scope_id,category,label,content,hash,created_at,updated_at,active) VALUES (?,?,?,?,?,?,?,?,1)');
  const now = Date.now();
  insert.run('group', '1103369527', '人物关系', '自动归纳', '大嫂是群主，玩绝区零，说话直。', 'h1', now - 3600_000, now - 3600_000);
  insert.run('group', '1103369527', '偏好立场', '自动归纳', 'Demon 喜欢原神，常和 Nestim 争哪个更好玩。', 'h2', now - 7200_000, now - 7200_000);
  insert.run('group', '1103369527', '群内黑话', '自动归纳', 'zmd 指终末地，群友用它代称游戏。', 'h3', now - 86400_000, now - 86400_000);
  insert.run('private', '692400912', '长期话题', '自动归纳', '每周五晚上固定开黑打排位。', 'h4', now - 172800_000, now - 172800_000);
  db.close();
}

const routes = [];
const ctx = {
  baseDir: temp,
  bots: [
    { selfId: '3080427057', platform: 'onebot', status: 1, user: { name: 'QQGM Bot' } },
    { selfId: '1905541431', platform: 'qq', status: 0, user: { name: 'QQ Bot' } },
  ],
  logger: (name) => ({
    info: (...args) => console.log(`[${name}]`, ...args),
    warn: (...args) => console.warn(`[${name}]`, ...args),
    error: (...args) => console.error(`[${name}]`, ...args),
    debug() {},
  }),
  server: {
    get(pathname, handler) { routes.push({ method: 'GET', path: pathname, handler }); },
    post(pathname, handler) { routes.push({ method: 'POST', path: pathname, handler }); },
  },
  on() {},
};

const webui = requireMain(path.join(pluginDir, 'index.js'));
webui.apply(ctx, { enabled: true, route: '/qqgm', token: TOKEN, allowRemote: false, allowInstall: false, logLines: 800 });

const { Logger } = requireMain('koishi');
const logger = new Logger('qqgm-monitor');
logger.info('ai.request.end kind=reply status=ok model_ms=2410 usage=2.1k/320');
logger.info('记忆已写入 scope=group:1103369527 category=人物关系');
logger.warn('model call slow: 8.8s (trace=m8k2n4 kind=reply)');

function makeKoa(req, res) {
  const parsed = new URL(req.url, 'http://127.0.0.1');
  return {
    request: req,
    req,
    ip: req.socket.remoteAddress,
    path: parsed.pathname,
    querystring: parsed.search.replace(/^\?/, ''),
    query: Object.fromEntries(parsed.searchParams),
    status: 200,
    type: '',
    body: null,
    redirect(location) {
      res.statusCode = 302;
      res.setHeader('Location', location);
      res.end();
    },
  };
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, 'http://127.0.0.1');
  const route = routes.find((item) => item.method === req.method && item.path === parsed.pathname);
  if (!route) { res.statusCode = 404; res.end('not found'); return; }
  const koa = makeKoa(req, res);
  try { await route.handler(koa); } catch (error) {
    res.statusCode = 500;
    res.end(String(error && error.stack || error));
    return;
  }
  if (res.writableEnded) return;
  res.statusCode = koa.status || 200;
  if (koa.type) res.setHeader('Content-Type', koa.type);
  if (koa.body && typeof koa.body.pipe === 'function') { koa.body.pipe(res); return; }
  if (koa.body && typeof koa.body === 'object') {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(koa.body));
    return;
  }
  res.end(koa.body == null ? '' : String(koa.body));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[preview] http://127.0.0.1:${PORT}/qqgm/?token=${TOKEN}`);
  console.log(`[preview] baseDir=${temp}`);
});
