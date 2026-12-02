/**
 * qqgm-webui 0.2.0锛氶潤鎬侀〉闈?+ 鍙 API銆?
 *
 * 宸叉帴锛氭彃浠舵壂鎻忋€佺洃鎺?SQLite銆佽蹇?SQLite銆佹棩蹇楁枃浠躲€?
 * 鏈帴锛氶厤缃啓鍥炪€佷竴閿畨瑁咃紙涓嬩竴闃舵锛岄渶閴存潈/澶囦唤/閲嶈浇锛夈€?
 */
const fs = require('node:fs');
const path = require('node:path');
const { Schema } = require('koishi');
const { pluginList, monitor, memory } = require('./lib/data');

const name = 'qqgm-webui';
const inject = ['server'];

const Config = Schema.object({
  enabled: Schema.boolean().default(true).description('鍚敤 WebUI銆?),
  route: Schema.string().default('/qqgm').description('鎸傝浇璺緞锛岄渶浠?/ 寮€澶淬€?),
  token: Schema.string().default('').description('璁块棶浠ょ墝锛涘叕缃戝繀椤昏缃€?),
  allowRemote: Schema.boolean().default(false).description('鏄惁鍏佽闈炴湰鏈鸿闂€?),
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
    logger.warn('鏈壘鍒?Koishi server 鎻掍欢锛氳鍚敤 server 鍚庡啀鍔犺浇 WebUI');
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
    version: '0.2.7',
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

  ctx.server.get(`${route}/api/memory`, (koa) => {
    json(koa, memory(ctx, {
      scope: koa.query.scope || '',
      query: koa.query.q || '',
      limit: koa.query.limit || 50,
    }));
  });

  ctx.server.get(`${route}/api/logs`, (koa) => {
    const file = path.join(ctx.baseDir || process.cwd(), 'data', 'logs', 'qqgm.log');
    let lines = [];
    try {
      lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(-200);
    } catch { /* no log file */ }
    json(koa, { file, lines });
  });

  // 鍐欐搷浣滀笅涓€闃舵锛氶渶瑕?token + 澶囦唤 + schema 鏍￠獙銆?
  ctx.server.post(`${route}/api/install`, (koa) => json(koa, {
    ok: false,
    error: 'prototype: install API not enabled',
  }, 501));

  logger.info(`WebUI 宸叉寕杞斤細${route}锛坱oken=${config.token ? '宸茶缃? : '鏈缃?}锛塦);
}

module.exports = { name, inject, Config, apply };
