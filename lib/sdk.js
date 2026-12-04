/**
 * qqgm WebUI SDK v1
 *
 * 稳定契约：附属插件把自己的页面「声明」给 WebUI，页面由 WebUI 统一渲染。
 * 插件不依赖本文件的实现，只通过 ctx.root.get('qqgmWebui') 拿到注册表。
 *
 * 契约版本升级时保留旧字段，新增字段只能追加；WebUI 忽略不认识的字段。
 *
 * 页面声明：
 *   {
 *     id: 'database',              // 全局唯一，建议用插件前缀避免冲突
 *     plugin: '@nestim/...',       // 页面所属插件包名；用于显示「插件配置」入口
 *     title: '数据库',
 *     icon: 'database',            // 可选，WebUI 内置图标名
 *     order: 60,
 *     description: '...',
 *     filters: [{ key, label, type: 'select'|'search', options?, source?, placeholder? }],
 *     stats: [{ key, label, format?: 'number'|'text' }],
 *     table: { columns: [{ key, label, format?: 'text'|'time'|'number'|'tag' }], empty? },
 *     actions: [{ id, label, type: 'button'|'confirm'|'download'|'upload', confirm?, accept?, variant? }],
 *     pageSize: 10,
 *     load: async (params) => ({ stats, rows, total, page, pages, facets }),
 *     api: { [actionId]: async (input) => result },
 *   }
 *
 * 动作返回：
 *   { download: { filename, content, mime? } }  → 浏览器下载
 *   其它对象                                      → 原样返回 JSON
 */
const REGISTRY_KEY = Symbol.for('qqgm.webui.registry');
const VERSION = 1;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function text(value, fallback = '') {
  return value == null ? fallback : String(value);
}

function normalizeFilter(filter) {
  if (!filter || typeof filter !== 'object') return null;
  const key = text(filter.key).trim();
  if (!key) return null;
  return {
    key,
    label: text(filter.label, key),
    type: filter.type === 'search' ? 'search' : 'select',
    source: text(filter.source),
    placeholder: text(filter.placeholder),
    options: Array.isArray(filter.options)
      ? filter.options.map((item) => ({
        value: text(item && item.value != null ? item.value : item),
        label: text(item && item.label != null ? item.label : item),
      }))
      : [],
  };
}

function normalizeAction(action) {
  if (!action || typeof action !== 'object') return null;
  const id = text(action.id).trim();
  if (!id) return null;
  const type = ['button', 'confirm', 'download', 'upload'].includes(action.type) ? action.type : 'button';
  return {
    id,
    label: text(action.label, id),
    type,
    variant: action.variant === 'primary' ? 'primary' : 'ghost',
    confirm: text(action.confirm),
    accept: text(action.accept),
  };
}

function normalizePage(page) {
  const id = text(page.id).trim();
  if (!ID_RE.test(id)) throw new Error(`页面 id 不合法：${id || '(空)'}；只允许字母、数字、下划线和短横线`);
  if (typeof page.load !== 'function') throw new Error(`页面 ${id} 缺少 load(params) 取数函数`);
  const columns = Array.isArray(page.table && page.table.columns)
    ? page.table.columns.filter((item) => item && item.key).map((item) => ({
      key: text(item.key),
      label: text(item.label, item.key),
      format: text(item.format, 'text'),
    }))
    : [];
  return {
    id,
    plugin: text(page.plugin),
    title: text(page.title, id),
    icon: text(page.icon),
    order: Number.isFinite(Number(page.order)) ? Number(page.order) : 100,
    description: text(page.description),
    filters: Array.isArray(page.filters) ? page.filters.map(normalizeFilter).filter(Boolean) : [],
    stats: Array.isArray(page.stats)
      ? page.stats.filter((item) => item && item.key).map((item) => ({
        key: text(item.key),
        label: text(item.label, item.key),
        format: text(item.format, 'text'),
      }))
      : [],
    table: { columns, empty: text(page.table && page.table.empty, '暂无数据') },
    actions: Array.isArray(page.actions) ? page.actions.map(normalizeAction).filter(Boolean) : [],
    pageSize: Math.max(1, Math.min(100, Number(page.pageSize) || 10)),
    load: page.load,
    api: page.api && typeof page.api === 'object' ? page.api : {},
  };
}

/** 去掉函数，返回可以 JSON 序列化的页面描述。 */
function publicPage(page) {
  const { load, api, ...meta } = page;
  return meta;
}

/**
 * 取得进程级注册表。
 * 用 globalThis 保存：WebUI 热重载或晚于插件加载时，已注册页面不会丢。
 */
function createRegistry() {
  const store = globalThis;
  if (!store[REGISTRY_KEY]) {
    store[REGISTRY_KEY] = { version: VERSION, pages: new Map(), listeners: new Set() };
  }
  const state = store[REGISTRY_KEY];
  const notify = () => {
    for (const listener of [...state.listeners]) {
      try { listener(); } catch { /* 单个监听失败不影响其它 */ }
    }
  };

  return {
    version: VERSION,
    onChange(handler) {
      if (typeof handler !== 'function') return () => {};
      state.listeners.add(handler);
      return () => state.listeners.delete(handler);
    },
    registerPage(page) {
      const normalized = normalizePage(page || {});
      const previous = state.pages.get(normalized.id);
      state.pages.set(normalized.id, normalized);
      notify();
      return () => {
        if (state.pages.get(normalized.id) === normalized) {
          if (previous) state.pages.set(normalized.id, previous);
          else state.pages.delete(normalized.id);
          notify();
        }
      };
    },
    unregisterPage(id) {
      const key = text(id).trim();
      if (!key) return false;
      const removed = state.pages.delete(key);
      if (removed) notify();
      return removed;
    },
    getPage(id) {
      return state.pages.get(text(id).trim()) || null;
    },
    getPages() {
      return [...state.pages.values()].sort((a, b) => (
        a.order - b.order || a.title.localeCompare(b.title, 'zh-CN')
      ));
    },
  };
}

module.exports = { VERSION, createRegistry, publicPage };
