/**
 * qqgm-webui 0.2.0：静态页面 + 只读 API。
 *
 * 已接：插件扫描、监控 SQLite、记忆 SQLite、日志文件。
 * 未接：配置写回、一键安装（下一阶段，需鉴权/备份/重载）。
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Schema } = require('koishi');
const { pluginList, monitor, memory } = require('./lib/data');
const { readMemoryConfig, writeMemoryConfig } = require('./lib/config');
const { scan: scanMemoryMd, scopeOfFile } = require('./lib/memory-md');
const { groups: mainGroups, readMainConfig, writeMainValues } = require('./lib/main-schema');
const run = promisify(execFile);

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
});

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function apply(ctx, config) {
  if (config.enabled === false) return;
  const logger = ctx.logger('qqgm-webui');
  const root = path.join(__dirname, 'public');
  const route = String(config.route || '/qqgm').replace(/\/+$/, '') || '/qqgm';

  if (!ctx.server || typeof ctx.server.get !== 'function') {
    logger.warn('未找到 Koishi server 插件：请启用 server 后再加载 WebUI');
    return;
  }

  const isLocal = (koa) => {
    const ip = String(koa.request.ip || koa.ip || '');
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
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

  ctx.server.get(`${route}/api/health`, (koa) => json(koa, {
    ok: true,
    name,
    version: '0.2.21',
    route,
    tokenRequired: !!config.token,
    remoteAllowed: !!config.allowRemote,
  }));

  ctx.server.get(`${route}/api/overview`, (koa) => {
    json(koa, {
      plugins: pluginList(ctx),
      monitor: monitor(ctx),
      generatedAt: Date.now(),
    });
  });

  ctx.server.get(`${route}/api/plugins`, (koa) => json(koa, pluginList(ctx)));

  ctx.server.get(`${route}/api/config/main`, (koa) => {
    const schema = mainGroups();
    const cfg = readMainConfig(ctx);
    json(koa, {
      available: schema.length > 0,
      groups: schema,
      values: cfg.values,
    });
  });

  ctx.server.post(`${route}/api/config/main`, async (koa) => {
    if (!guard(koa)) return;
    const body = await readBody(koa);
    try {
      const result = writeMainValues(ctx, body.values || {});
      json(koa, { ok: true, ...result, restartRequired: true });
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
      limit: koa.query.limit || 50,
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
      json(koa, { ok: true, ...result, restartRequired: true });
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
    const abs = path.resolve(ctx.baseDir || process.cwd(), dbFile);
    let Store;
    try {
      Store = require('@nestim/koishi-plugin-qqgm-memory/lib/store').SqliteMemoryStore;
    } catch {
      koa.status = 501;
      koa.body = { ok: false, error: '请先安装 qqgm-memory' };
      return;
    }
    const md = scanMemoryMd(ctx.baseDir || process.cwd());
    if (!md.entries.length) {
      koa.status = 400;
      koa.body = { ok: false, error: '没有找到 Memory_*.md' };
      return;
    }
    let store;
    try {
      store = new Store(abs);
      for (const file of md.files) {
        const content = fs.readFileSync(path.join(ctx.baseDir || process.cwd(), file.file), 'utf8');
        store.replaceFromMarkdown({ kind: file.kind, id: file.id }, content);
      }
      const stats = store.stats();
      store.close();
      let configResult = null;
      if (body.switchBackend !== false) {
        configResult = writeMemoryConfig(ctx, { backend: 'sqlite', dbFile });
      }
      json(koa, {
        ok: true,
        imported: md.entries.length,
        total: stats.total,
        mdFiles: md.files.length,
        switchBackend: !!configResult,
        backup: configResult && configResult.backup,
        restartRequired: !!configResult,
      });
    } catch (error) {
      try { if (store) store.close(); } catch { /* ignore */ }
      koa.status = 500;
      koa.body = { ok: false, error: String(error && error.message || error) };
    }
  });

  ctx.server.get(`${route}/api/logs`, (koa) => {
    const file = path.join(ctx.baseDir || process.cwd(), 'data', 'logs', 'qqgm.log');
    let lines = [];
    try {
      lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(-200);
    } catch { /* no log file */ }
    json(koa, { file, lines });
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

module.exports = { name, inject, Config, apply };
