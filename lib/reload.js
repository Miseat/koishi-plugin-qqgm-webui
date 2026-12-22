/**
 * Koishi 插件配置热重载辅助：
 *
 * - 直接从磁盘 koishi.yml 读取最新插件配置（不调用 loader.readConfig()，
 *   因为 readConfig 会触发 writeConfig(true) 用 yaml.dump 重写整份文件并丢失注释）；
 * - 同步更新 loader.config.plugins[instanceKey]，再调用 loader.reload(loader.entry, key, nextConfig)
 *   （loader.reload 会设置 kUpdate 标记并调用 fork.update(config)，不会反向覆写 koishi.yml）。
 */
const fs = require('node:fs');
const path = require('node:path');
let yaml = null;
try { yaml = require('js-yaml'); } catch { /* optional */ }
const { findSuiteInstance } = require('./suite');

const QQGM_PLUGIN_RE = /^(?:@nestim\/(?:koishi-plugin-)?qq|(?:koishi-plugin-)?qq-chat-agent)$/;
const QQGM_PREFIX_RE = /^(?:@nestim\/(?:koishi-plugin-)?qq|(?:koishi-plugin-)?qq-chat-agent)/;

function getLoader(ctx) {
  try {
    if (ctx && ctx.root && ctx.root.loader) return ctx.root.loader;
  } catch { /* ignore */ }
  try {
    if (ctx && ctx.loader) return ctx.loader;
  } catch { /* ignore */ }
  try {
    if (ctx && ctx.root && typeof ctx.root.get === 'function') {
      const loader = ctx.root.get('loader');
      if (loader) return loader;
    }
  } catch { /* ignore */ }
  try {
    if (ctx && typeof ctx.get === 'function') {
      const loader = ctx.get('loader');
      if (loader) return loader;
    }
  } catch { /* ignore */ }
  return null;
}

function shortName(pkg) {
  return String(pkg || '').replace('@nestim/koishi-plugin-', '').replace('@nestim/', '');
}

function baseName(instanceKey) {
  return String(instanceKey || '').split(':')[0];
}

function isSelfWebuiInstance(instanceKey) {
  const base = baseName(instanceKey);
  return base === '@nestim/qqgm-webui' || base === '@nestim/koishi-plugin-qqgm-webui';
}

function resolveInstanceKey(doc, target) {
  const plugins = (doc && doc.plugins) || {};
  const raw = String(target || '').trim();
  if (!raw) return null;

  // 支持传入全家桶子键写法，例如 qq-chat-agent:abc.main -> qq-chat-agent:abc
  const dotIdx = raw.indexOf('.');
  const cleanTarget = dotIdx > 0 && !raw.startsWith('@') ? raw.slice(0, dotIdx) : raw;
  if (cleanTarget in plugins && !cleanTarget.startsWith('~')) return cleanTarget;

  // 若是全家桶子键且包名/实例名含 @nestim 或带前缀，例如 qq-chat-agent:abc.webui
  if (raw.includes(':')) {
    const beforeDot = raw.split('.')[0];
    if (beforeDot in plugins && !beforeDot.startsWith('~')) return beforeDot;
  }

  const short = shortName(cleanTarget);
  const aliases = new Set([cleanTarget, short, `@nestim/${short}`, `@nestim/koishi-plugin-${short}`]);
  for (const key of Object.keys(plugins)) {
    if (key.startsWith('~')) continue;
    if (aliases.has(baseName(key))) return key;
  }

  // 独立插件块不存在时，若为 QQGM 相关包且存在全家桶配置块，则重载全家桶实例
  if (QQGM_PREFIX_RE.test(cleanTarget) || QQGM_PLUGIN_RE.test(cleanTarget)) {
    const suiteKey = findSuiteInstance(doc);
    if (suiteKey && suiteKey in plugins && !suiteKey.startsWith('~')) return suiteKey;
  }

  return null;
}

function readKoishiDoc(ctx) {
  const file = path.join(ctx.baseDir || process.cwd(), 'koishi.yml');
  const text = fs.readFileSync(file, 'utf8');
  return yaml.load(text) || {};
}

async function reloadInstances(ctx, targets, options = {}) {
  const loader = getLoader(ctx);
  if (!loader || !loader.entry || typeof loader.reload !== 'function' || !yaml) {
    return {
      supported: false,
      reloaded: [],
      deferred: [],
      skipped: [],
      failed: [],
      reason: 'loader-unavailable',
    };
  }

  let doc;
  try {
    doc = readKoishiDoc(ctx);
  } catch (error) {
    return {
      supported: true,
      reloaded: [],
      deferred: [],
      skipped: [],
      failed: [{ instance: 'koishi.yml', error: String(error && error.message || error) }],
    };
  }

  const plugins = (doc && doc.plugins) || {};
  const includeSelf = options.includeSelf === true;
  const resolved = [];
  const seen = new Set();
  for (const target of Array.isArray(targets) ? targets : [targets]) {
    const key = resolveInstanceKey(doc, target);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    resolved.push(key);
  }

  const reloaded = [];
  const deferred = [];
  const skipped = [];
  const failed = [];

  for (const instanceKey of resolved) {
    if (!(instanceKey in plugins) || instanceKey.startsWith('~')) {
      skipped.push(instanceKey);
      continue;
    }
    const nextConfig = plugins[instanceKey];
    if (isSelfWebuiInstance(instanceKey)) {
      if (includeSelf) {
        const timer = setTimeout(() => {
          try {
            if (loader.config && loader.config.plugins) {
              loader.config.plugins[instanceKey] = nextConfig;
            }
            Promise.resolve(loader.reload(loader.entry, instanceKey, nextConfig)).catch(() => {});
          } catch { /* ignore */ }
        }, 150);
        if (timer.unref) timer.unref();
        deferred.push(instanceKey);
      } else {
        skipped.push(instanceKey);
      }
      continue;
    }

    try {
      if (loader.config && loader.config.plugins) {
        loader.config.plugins[instanceKey] = nextConfig;
      }
      await loader.reload(loader.entry, instanceKey, nextConfig);
      reloaded.push(instanceKey);
    } catch (error) {
      failed.push({ instance: instanceKey, error: String(error && error.message || error) });
    }
  }

  return { supported: true, reloaded, deferred, skipped, failed };
}

async function reloadAllQqgmPlugins(ctx) {
  const loader = getLoader(ctx);
  if (!loader || !loader.entry || typeof loader.reload !== 'function' || !yaml) {
    return {
      supported: false,
      reloaded: [],
      deferred: [],
      skipped: [],
      failed: [],
      reason: 'loader-unavailable',
    };
  }

  let doc;
  try {
    doc = readKoishiDoc(ctx);
  } catch (error) {
    return {
      supported: true,
      reloaded: [],
      deferred: [],
      skipped: [],
      failed: [{ instance: 'koishi.yml', error: String(error && error.message || error) }],
    };
  }

  const plugins = (doc && doc.plugins) || {};
  const targets = Object.keys(plugins).filter((key) => {
    if (key.startsWith('~')) return false;
    if (isSelfWebuiInstance(key)) return false;
    return QQGM_PREFIX_RE.test(baseName(key));
  });

  return reloadInstances(ctx, targets, { includeSelf: false });
}

function summarizeReloadResult(res) {
  const reloadedInstances = Array.isArray(res?.reloaded) ? res.reloaded : [];
  const deferredInstances = Array.isArray(res?.deferred) ? res.deferred : [];
  const failed = Array.isArray(res?.failed) ? res.failed : [];
  const didReload = reloadedInstances.length > 0;
  const didDefer = deferredInstances.length > 0;
  const reloadError = failed.length
    ? failed.map((item) => `${item.instance}: ${item.error}`).join('; ')
    : null;
  return {
    reloaded: didReload,
    reloadedInstances,
    deferredInstances,
    reloadError,
    restartRequired: !(didReload || didDefer),
  };
}

module.exports = {
  getLoader,
  resolveInstanceKey,
  isSelfWebuiInstance,
  reloadInstances,
  reloadAllQqgmPlugins,
  summarizeReloadResult,
};
