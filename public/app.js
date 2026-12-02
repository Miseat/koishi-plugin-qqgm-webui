const titles = {
  overview: ['总览', '今天 12-02 · 数据来自 qqgm-monitor SQLite'],
  plugins: ['插件', '自动扫描 koishi.yml 与 node_modules，只显示附属插件'],
  monitor: ['监控', '总失败率与分群失败率；延迟按回复消息拆阶段'],
  memory: ['记忆库', '默认 MD；安装 qqgm-memory 后可切换 SQLite'],
  'main-schema': ['主插件配置', '按主插件 Schema 分组，每组独立页面'],
  config: ['附属配置', '所有附属插件都在这里；未安装的也会显示，可一键安装'],
  logs: ['日志', '实时事件 + 文件日志；默认只保留最近 2000 行'],
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function showToast(text) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.remove('show'), 1800);
}

function go(page) {
  const monitorNav = $('.nav-item[data-page="monitor"]');
  if (page === 'monitor' && monitorNav && monitorNav.classList.contains('disabled')) {
    showToast('安装 qqgm-monitor 后可用');
    return;
  }
  $$('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.page === page));
  $$('.nav-sub').forEach((item) => item.classList.toggle('active', item.dataset.page === page));
  $$('.page').forEach((item) => item.classList.toggle('active', item.id === `page-${page}`));
  const meta = titles[page] || ['', ''];
  $('#pageTitle').textContent = meta[0];
  const sub = $('.page-head p', $(`#page-${page}`));
  if (sub) sub.textContent = meta[1];
  $('.content').scrollTop = 0;
}

$$('.nav-item').forEach((item) => item.addEventListener('click', () => go(item.dataset.page)));
$$('.nav-sub').forEach((item) => item.addEventListener('click', () => {
  const page = item.dataset.page;
  go(page);
  if (page === 'main-schema' && mainSchema) openMainGroup(activeMainGroup || 0);
}));
$$('[data-nav]').forEach((item) => item.addEventListener('click', (event) => {
  event.preventDefault();
  go(item.dataset.nav);
}));
$$('[data-toast]').forEach((item) => item.addEventListener('click', () => showToast(item.dataset.toast)));

// side config panels
$$('[data-config]').forEach((item) => item.addEventListener('click', () => {
  $$('[data-config]').forEach((x) => x.classList.remove('active'));
  item.classList.add('active');
  const key = item.dataset.config;
  $$('.side-panel').forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === key));
}));

// monitor installed / not installed preview
function setMonitorState(on) {
  const monitor = $('#overview-monitor');
  const welcome = $('#overview-welcome');
  if (!monitor || !welcome) return;
  monitor.hidden = !on;
  welcome.hidden = on;
  const nav = $('.nav-item[data-page="monitor"]');
  if (nav) nav.classList.toggle('disabled', !on);
  const title = $('#pageTitle');
  if (title && $('#page-overview.active')) title.textContent = '总览';
}
const demoNoMonitor = $('#demoNoMonitor');
const demoMonitor = $('#demoMonitor');
if (demoNoMonitor) demoNoMonitor.addEventListener('click', () => setMonitorState(false));
if (demoMonitor) demoMonitor.addEventListener('click', () => setMonitorState(true));
if (new URLSearchParams(location.search).get('monitor') === '0') setMonitorState(false);
const initialPage = new URLSearchParams(location.search).get('page');
if (initialPage && titles[initialPage]) go(initialPage);
const initialConfig = new URLSearchParams(location.search).get('config');
if (initialConfig) $('[data-config="' + initialConfig + '"]')?.click();

// 真实数据：能连上 /api/overview 时覆盖 mock；没装监控就切欢迎页
async function initRealData() {
  try {
    const token = new URLSearchParams(location.search).get('token') || '';
    const res = await fetch(`api/overview${token ? `?token=${encodeURIComponent(token)}` : ''}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.monitor) return;
    setMonitorState(!!data.monitor.installed);
    if (!data.monitor.installed) return;
    const calls = data.monitor.calls || {};
    const cards = $$('#overview-monitor .metric-value');
    if (cards[0]) cards[0].innerHTML = `${calls.calls || 0} <small>次</small>`;
    if (cards[1] && calls.calls) cards[1].innerHTML = `${((calls.ok || 0) / calls.calls * 100).toFixed(1)}<small>%</small>`;
    if (cards[2] && data.monitor.latency?.e2e?.p95 != null) {
      cards[2].innerHTML = `${(data.monitor.latency.e2e.p95 / 1000).toFixed(1)}<small>s</small>`;
    }
    if (cards[3] && data.monitor.balance) cards[3].textContent = `¥${Number(data.monitor.balance.total || 0).toFixed(2)}`;
    const foots = $$('#overview-monitor .metric-foot');
    if (foots[0]) foots[0].textContent = `成功 ${calls.ok || 0} · 失败 ${calls.fail || 0}`;
    if (foots[1] && calls.calls) {
      foots[1].textContent = `失败率 ${((calls.fail || 0) / calls.calls * 100).toFixed(1)}% · 解析 ${calls.parse_fail || 0} · 超时 ${calls.timeout || 0}`;
    }
    const body = $('#recentCallsBody');
    if (body && Array.isArray(data.monitor.recent)) {
      const esc = (value) => String(value == null ? '' : value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      body.innerHTML = data.monitor.recent.map((call) => {
        const source = call.kind === 'private' ? '私聊' : call.kind === 'memory' ? '记忆' : call.kind === 'idle' ? '主动话题' : `群 ${call.group_id || '-'}`;
        const token = `${((Number(call.prompt_tokens) || 0) + (Number(call.completion_tokens) || 0)) / 1000}`;
        const time = new Date(call.started_at).toLocaleTimeString('zh-CN', { hour12: false });
        const status = call.status === 'ok'
          ? '<span class="status ok">成功</span>'
          : `<span class="status fail">${esc(call.error_kind || '失败')}</span>`;
        return `<tr><td>${time}</td><td><span class="tag ${call.kind === 'private' ? 'private' : call.kind === 'memory' ? 'memory' : 'group'}">${esc(source)}</span></td><td>${esc(call.model || '-')}</td><td>${token}k</td><td>${((Number(call.model_ms) || 0) / 1000).toFixed(1)}s</td><td>${status}</td></tr>`;
      }).join('');
    }
  } catch { /* 文件预览或未登录时保留 mock */ }
}
initRealData();

let memoryItems = [];
let memoryState = null;

function renderMemoryList(items) {
  memoryItems = items || [];
  const list = $('#memoryList');
  if (!list) return;
  if (!memoryItems.length) {
    list.innerHTML = '<div class="memory-empty"><b>没有匹配的记忆</b><p>换个范围/分类，或先迁移 MD 到 SQLite。</p></div>';
    return;
  }
  list.innerHTML = memoryItems.map((item, index) => `
    <article class="memory-item" data-memory-index="${index}">
      <div class="memory-head">
        <span class="tag ${item.scope_kind === 'private' ? 'private' : 'group'}">${item.scope_kind === 'group' ? '群' : item.scope_kind === 'private' ? '私聊' : '全局'} ${item.scope_id || ''}</span>
        <span class="tag soft">${item.category || '未分类'}</span>
        <time>${new Date(item.created_at).toLocaleString('zh-CN', { hour12: false })}</time>
      </div>
      <p>${String(item.content || '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</p>
      <div class="memory-foot"><code>${item.label || '记忆'}</code><span>#${item.id}</span><span class="memory-open">点击查看</span></div>
    </article>`).join('');
}

async function filterMemory(scope, category, activeButton) {
  const params = new URLSearchParams({ limit: '200' });
  if (scope) params.set('scope', scope);
  if (category) params.set('category', category);
  const token = new URLSearchParams(location.search).get('token') || '';
  if (token) params.set('token', token);
  try {
    const res = await fetch(`api/memory?${params}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    renderMemoryList(data.items || []);
    $$('#memoryScopes .scope').forEach((btn) => btn.classList.remove('active'));
    if (activeButton) activeButton.classList.add('active');
  } catch { showToast('筛选失败'); }
}

async function initMemoryData() {
  try {
    const token = new URLSearchParams(location.search).get('token') || '';
    const res = await fetch(`api/memory?limit=20${token ? `&token=${encodeURIComponent(token)}` : ''}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.installed) return;
    memoryItems = data.items || [];
    memoryState = data;
    const badge = $('.nav-badge');
    if (badge) badge.textContent = String(data.total || 0);
    const headP = $('#page-memory .page-head p');
    if (headP) {
      headP.textContent = data.useSqlite
        ? `当前 SQLite · ${data.total || 0} 条；切换前备份 koishi.yml`
        : (data.md?.total
          ? `当前 MD · 识别到 ${data.md.total} 条旧记忆，可迁移到 SQLite`
          : '当前 MD · 没有识别到旧记忆文件');
    }
    const pill = $('#memoryBackendPill');
    if (pill) {
      pill.textContent = data.useSqlite ? `当前：SQLite · ${data.total || 0} 条` : `当前：MD · ${data.total || 0} 条`;
      pill.classList.toggle('sqlite', !!data.useSqlite);
    }
    const migrateBtn = $('#migrateMemory');
    const switchSqliteBtn = $('#switchSqlite');
    const switchBtn = $('#switchMd');
    if (migrateBtn) migrateBtn.hidden = !(data.md?.total > 0);
    if (switchSqliteBtn) switchSqliteBtn.hidden = !(data.backend === 'md' && (data.sqliteTotal || 0) > 0);
    if (switchBtn) switchBtn.hidden = data.backend !== 'sqlite';
    const note = $('#memoryBackend');
    if (note) {
      note.innerHTML = data.useSqlite
        ? '当前使用 SQLite；修改前会备份 <code>koishi.yml</code>，旧 MD 文件保留可回滚。'
        : (data.md?.total
          ? `当前使用 MD，识别到 ${data.md.total} 条旧记忆、${data.md.files?.length || 0} 个文件。先点“迁移 MD → SQLite”导入，再点“切换到 SQLite”；迁移不会自动切换。`
          : '默认使用 MD；没有识别到旧记忆文件。');
    }
    const scopes = $('#memoryScopes');
    if (scopes) {
      const scopeButtons = [`<h3>范围</h3><button class="scope active" data-scope="" data-category=""><span>全部</span><b>${data.total || 0}</b></button>`];
      for (const item of data.scopes || []) {
        const label = item.scope_kind === 'group' ? `群 ${item.scope_id}` : item.scope_kind === 'private' ? `私聊 ${item.scope_id}` : `全局 ${item.scope_id || ''}`;
        scopeButtons.push(`<button class="scope" data-scope="${item.scope_kind}:${item.scope_id || ''}"><span>${label}</span><b>${item.n}</b></button>`);
      }
      scopeButtons.push('<h3 class="mt">分类</h3>');
      for (const item of data.categories || []) {
        scopeButtons.push(`<button class="scope" data-category="${String(item.category).replace(/"/g, '&quot;')}"><span>${item.category}</span><b>${item.n}</b></button>`);
      }
      scopes.innerHTML = scopeButtons.join('');
    }
    renderMemoryList(data.items);
  } catch { /* 文件预览保留 mock */ }
}
initMemoryData();

$('#memoryScopes')?.addEventListener('click', (event) => {
  const btn = event.target.closest('.scope');
  if (!btn) return;
  if (btn.dataset.scope === undefined && btn.dataset.category === undefined) return;
  filterMemory(btn.dataset.scope || '', btn.dataset.category || '', btn).catch(() => {});
});

function memoryScopeLabel(item) {
  if (item.scope_kind === 'group') return `群 ${item.scope_id}`;
  if (item.scope_kind === 'private') return `私聊 ${item.scope_id}`;
  return '全局';
}

function openMemoryModal(index) {
  const item = memoryItems[index];
  if (!item) return;
  const modal = $('#memoryModal');
  if (!modal) return;
  $('#memoryModalTitle').textContent = String(item.content || '记忆').slice(0, 24) || '记忆';
  $('#memoryModalMeta').textContent = `${memoryScopeLabel(item)} · ${item.category || '未分类'} · ${new Date(item.created_at).toLocaleString('zh-CN', { hour12: false })}`;
  $('#memoryModalContent').textContent = String(item.content || '');
  $('#memoryModalSource').textContent = item.source === 'md' ? '来源：MD（只读；迁移到 SQLite 后可编辑）' : `来源：SQLite · #${item.id}`;
  modal.hidden = false;
}
function closeMemoryModal() {
  const modal = $('#memoryModal');
  if (modal) modal.hidden = true;
}
$('#memoryList')?.addEventListener('click', (event) => {
  const item = event.target.closest('[data-memory-index]');
  if (item) openMemoryModal(Number(item.dataset.memoryIndex));
});
$('#memoryModalClose')?.addEventListener('click', closeMemoryModal);
$('#memoryModalClose2')?.addEventListener('click', closeMemoryModal);
$('#memoryModal')?.addEventListener('click', (event) => {
  if (event.target.id === 'memoryModal') closeMemoryModal();
});

async function memoryPost(path, body) {
  const token = new URLSearchParams(location.search).get('token') || '';
  const res = await fetch(`${path}${token ? `?token=${encodeURIComponent(token)}` : ''}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

$('#migrateMemory')?.addEventListener('click', async () => {
  if (!confirm('把 Memory_*.md 导入 SQLite？\\n\\n只导入，不切换后端；不会删除 MD，也不会自动重启。')) return;
  try {
    showToast('正在迁移…');
    const data = await memoryPost('api/memory/migrate', { switchBackend: false });
    showToast(`已导入 ${data.imported} 条到 SQLite；现在可以点“切换到 SQLite”`);
    setTimeout(() => location.reload(), 1800);
  } catch (error) {
    showToast(`迁移失败：${String(error.message || error)}`);
  }
});

$('#switchSqlite')?.addEventListener('click', async () => {
  const sqliteTotal = memoryState?.sqliteTotal || 0;
  if (!sqliteTotal) {
    showToast('SQLite 里还没有数据：请先点“迁移 MD → SQLite”');
    return;
  }
  const mdTotal = memoryState?.md?.total || 0;
  const extra = mdTotal
    ? `\\n\\n注意：还有 ${mdTotal} 条 MD 未确认迁移，切换后主插件只读 SQLite。`
    : '';
  if (!confirm(`切换主插件记忆后端到 sqlite？${extra}\\n\\n会先备份 koishi.yml，重启后生效。`)) return;
  try {
    await memoryPost('api/config/memory', { backend: 'sqlite' });
    showToast('已切换，重启 Koishi 后生效');
    setTimeout(() => location.reload(), 1600);
  } catch (error) {
    showToast(`切换失败：${String(error.message || error)}`);
  }
});

$('#switchMd')?.addEventListener('click', async () => {
  if (!confirm('把主插件记忆后端切回 md？SQLite 数据不会删除，可随时切回。')) return;
  try {
    await memoryPost('api/config/memory', { backend: 'md' });
    showToast('已切回 md，重启后生效');
    setTimeout(() => location.reload(), 1500);
  } catch (error) {
    showToast(`切换失败：${String(error.message || error)}`);
  }
});

async function installPackage(pkg) {
  const token = new URLSearchParams(location.search).get('token') || '';
  showToast(`正在安装 ${pkg}…`);
  try {
    const res = await fetch(`api/install${token ? `?token=${encodeURIComponent(token)}` : ''}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ package: pkg }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    showToast('安装完成，重启/重载插件后生效');
  } catch (error) {
    showToast(`安装失败：${String(error.message || error)}`);
  }
}
$('#installMonitor')?.addEventListener('click', () => installPackage('@nestim/koishi-plugin-qqgm-monitor'));

// 主插件完整配置：Schema 驱动
let mainSchema = null;
let activeMainGroup = 0;

function tokenQuery() {
  const token = new URLSearchParams(location.search).get('token') || '';
  return token ? `?token=${encodeURIComponent(token)}` : '';
}

const escHtml = (text) => String(text == null ? '' : text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function splitScored(raw) {
  const text = String(raw == null ? '' : raw);
  const index = text.lastIndexOf('|');
  if (index > 0 && /^\d+$/.test(text.slice(index + 1).trim())) {
    return [text.slice(0, index), text.slice(index + 1).trim()];
  }
  return [text, ''];
}

function listRowHtml(scored, text = '', score = '') {
  return `<div class="list-row">
    <input class="list-text" value="${escHtml(text)}" placeholder="关键词" />
    ${scored ? `<input class="list-score" type="number" value="${escHtml(score)}" placeholder="分值" />` : ''}
    <button type="button" class="row-btn" data-remove-row title="删除">−</button>
    <button type="button" class="row-btn add" data-add-row title="新增一行">+</button>
  </div>`;
}

function renderListEditor(field, value) {
  const rows = Array.isArray(value) ? value : [];
  const html = rows.length
    ? rows.map((item) => {
      const [text, score] = splitScored(item);
      return listRowHtml(field.scored, text, score);
    }).join('')
    : listRowHtml(field.scored);
  return `<div class="list-editor" data-list-key="${field.key}" data-list-scored="${field.scored ? '1' : '0'}">
    <div class="list-rows">${html}</div>
    <button type="button" class="link-btn add-row" data-add-row>+ 添加一行</button>
  </div>`;
}

function collectList(root, field) {
  if (!root) return [];
  const values = [];
  for (const row of root.querySelectorAll('.list-row')) {
    const text = row.querySelector('.list-text')?.value.trim() || '';
    if (!text) continue;
    const score = field.scored ? (row.querySelector('.list-score')?.value.trim() || '') : '';
    values.push(score ? `${text}|${score}` : text);
  }
  return values;
}

function groupFieldHtml(field, value, index) {
  const current = value == null ? '' : value;
  if (field.type === 'boolean') {
    return `<label class="group-field"><span>${escHtml(field.label)}</span>
      <select data-group-field="${field.key}" data-group-kind="boolean">
        <option value="">跟随全局</option>
        <option value="true" ${current === true ? 'selected' : ''}>开启</option>
        <option value="false" ${current === false ? 'selected' : ''}>关闭</option>
      </select></label>`;
  }
  if (field.list) {
    return `<div class="group-field block"><span>${escHtml(field.label)}</span>${renderListEditor(field, Array.isArray(current) ? current : [])}</div>`;
  }
  if (field.json) {
    return `<div class="group-field block"><span>${escHtml(field.label)}</span><textarea rows="3" class="json-input" data-group-field="${field.key}" data-group-kind="json">${escHtml(JSON.stringify(current || (field.type === 'array' ? [] : {}), null, 2))}</textarea></div>`;
  }
  const type = field.type === 'number' ? 'number' : 'text';
  return `<label class="group-field"><span>${escHtml(field.label)}</span>
    <input type="${type}" data-group-field="${field.key}" data-group-kind="${type === 'number' ? 'number' : 'string'}" value="${escHtml(current)}" placeholder="留空=全局" /></label>`;
}

function groupCardHtml(field, group = {}, index = 0, collapsed = true) {
  const body = (field.itemFields || []).map((item) => groupFieldHtml(item, group[item.key], index)).join('');
  return `<article class="group-rule" data-group-card>
    <div class="group-rule-head">
      <input class="group-rule-id" value="${escHtml(group.guildId || '')}" placeholder="群号" />
      <button type="button" class="row-btn" data-toggle-group>${collapsed ? '展开' : '收起'}</button>
      <button type="button" class="row-btn" data-remove-group>×</button>
    </div>
    <div class="group-rule-body" ${collapsed ? 'hidden' : ''}>
      <p class="group-rule-hint">不改的项目默认使用全局配置。</p>
      ${body}
    </div>
  </article>`;
}

function renderGroupRules(field, value) {
  const groups = Array.isArray(value) ? value : [];
  const enabled = groups.length > 0;
  return `<div class="group-rules" data-group-rules>
    <label class="switch"><input type="checkbox" data-group-enabled ${enabled ? 'checked' : ''} /><i></i><span>${enabled ? '按群号覆盖' : '未开启，使用全局配置'}</span></label>
    <div class="group-rules-list" ${enabled ? '' : 'hidden'}>
      ${groups.map((group, index) => groupCardHtml(field, group, index, true)).join('')}
      <button type="button" class="link-btn" data-add-group>+ 添加群规则</button>
    </div>
  </div>`;
}

function collectGroupRules(field, form) {
  const root = form.querySelector('[data-group-rules]');
  if (!root || !root.querySelector('[data-group-enabled]')?.checked) return [];
  const groups = [];
  for (const card of root.querySelectorAll('[data-group-card]')) {
    const guildId = card.querySelector('.group-rule-id')?.value.trim() || '';
    if (!guildId) continue;
    const group = { guildId };
    for (const item of field.itemFields || []) {
      if (item.list) {
        const list = collectList(card.querySelector(`[data-list-key="${item.key}"]`), item);
        if (list.length) group[item.key] = list;
      } else {
        const input = card.querySelector(`[data-group-field="${item.key}"]`);
        if (!input || input.value === '') continue;
        if (item.type === 'boolean') group[item.key] = input.value === 'true';
        else if (item.type === 'number') group[item.key] = Number(input.value);
        else if (item.json) {
          try { group[item.key] = JSON.parse(input.value); } catch { /* skip invalid */ }
        } else group[item.key] = input.value;
      }
    }
    groups.push(group);
  }
  return groups;
}

function openMainGroup(index) {
  renderMainGroup(index);
}

function renderMainGroup(index) {
  if (!mainSchema || !mainSchema.groups[index]) return;
  activeMainGroup = index;
  const group = mainSchema.groups[index];
  const form = $('#mainSchemaForm');
  if (!form) return;
  $$('#mainSchemaNav .config-plugin').forEach((btn, i) => btn.classList.toggle('active', i === index));
  form.innerHTML = `<div class="form-head"><div><h2>${group.title}</h2><p>${group.fields.length} 个字段 · 与 Koishi 配置页同源</p></div><span class="status ok">运行中</span></div>`
    + group.fields.map((field) => {
      const value = mainSchema.values[field.key] ?? field.default;
      let control = '';
      if (field.key === 'groupRules' && field.itemFields?.length) {
        control = renderGroupRules(field, value);
      } else if (field.list) {
        control = renderListEditor(field, value);
      } else if (field.type === 'boolean') {
        control = `<label class="switch"><input type="checkbox" data-key="${field.key}" data-kind="boolean" ${value ? 'checked' : ''} /><i></i><span>${value ? '已开启' : '已关闭'}</span></label>`;
      } else if (field.type === 'union') {
        const options = (field.options.length ? field.options : [String(value || '')]).map((opt) => `<option ${String(value) === opt ? 'selected' : ''}>${opt}</option>`).join('');
        control = `<select data-key="${field.key}" data-kind="string">${options}</select>`;
      } else if (field.type === 'number') {
        control = `<input type="number" data-key="${field.key}" data-kind="number" value="${value ?? field.default ?? 0}" />`;
      } else if (field.json) {
        control = `<textarea rows="5" class="json-input" data-key="${field.key}" data-kind="json">${escHtml(JSON.stringify(value ?? field.default ?? (field.type === 'array' ? [] : {}), null, 2))}</textarea>`;
      } else if (field.long) {
        control = `<textarea rows="7" data-key="${field.key}" data-kind="string">${escHtml(value ?? field.default ?? '')}</textarea>`;
      } else {
        control = `<input ${field.sensitive ? 'type="password"' : ''} data-key="${field.key}" data-kind="string" value="${escHtml(value ?? field.default ?? '')}" />`;
      }
      return `<div class="schema-field ${field.long ? 'long' : ''}">
        <div class="schema-field-info">
          <div class="schema-field-title">${escHtml(field.label || field.key)}</div>
          <p class="schema-field-desc">${escHtml(field.description || '')}</p>
          <code class="schema-field-key">${field.key}</code>
        </div>
        <div class="schema-field-control">${control}</div>
      </div>`;
    }).join('')
    + `<div class="form-foot"><span>保存只改本组字段；写前备份 koishi.yml，重启后生效</span></div>`;
  const save = $('#saveMainSchemaGroup');
  if (save) save.onclick = () => saveMainGroup(group);

  form.onclick = (event) => {
    const addRow = event.target.closest('[data-add-row]');
    if (addRow) {
      const editor = addRow.closest('.list-editor');
      if (editor) editor.querySelector('.list-rows').insertAdjacentHTML('beforeend', listRowHtml(editor.dataset.listScored === '1'));
      return;
    }
    const removeRow = event.target.closest('[data-remove-row]');
    if (removeRow) {
      const editor = removeRow.closest('.list-editor');
      removeRow.closest('.list-row')?.remove();
      if (editor && !editor.querySelector('.list-row')) editor.querySelector('.list-rows').innerHTML = listRowHtml(editor.dataset.listScored === '1');
      return;
    }
    const addGroup = event.target.closest('[data-add-group]');
    if (addGroup) {
      const rules = addGroup.closest('[data-group-rules]');
      const groupField = group.fields.find((item) => item.key === 'groupRules');
      const list = rules?.querySelector('.group-rules-list');
      if (list && groupField) list.insertAdjacentHTML('beforeend', groupCardHtml(groupField, {}, 0, false));
      return;
    }
    const removeGroup = event.target.closest('[data-remove-group]');
    if (removeGroup) { removeGroup.closest('[data-group-card]')?.remove(); return; }
    const toggleGroup = event.target.closest('[data-toggle-group]');
    if (toggleGroup) {
      const body = toggleGroup.closest('[data-group-card]')?.querySelector('.group-rule-body');
      if (body) {
        body.hidden = !body.hidden;
        toggleGroup.textContent = body.hidden ? '展开' : '收起';
      }
    }
  };

  form.onchange = (event) => {
    if (event.target.matches('[data-group-enabled]')) {
      const rules = event.target.closest('[data-group-rules]');
      const list = rules?.querySelector('.group-rules-list');
      if (list) list.hidden = !event.target.checked;
      const text = event.target.parentElement?.querySelector('span');
      if (text) text.textContent = event.target.checked ? '按群号覆盖' : '未开启，使用全局配置';
      if (event.target.checked && list && !list.querySelector('[data-group-card]')) {
        const groupField = group.fields.find((item) => item.key === 'groupRules');
        if (groupField) list.insertAdjacentHTML('afterbegin', groupCardHtml(groupField, {}, 0, false));
      }
    }
    if (event.target.matches('.switch input')) {
      const text = event.target.parentElement?.querySelector('span');
      if (text) text.textContent = event.target.checked ? '已开启' : '已关闭';
    }
  };
}

async function saveMainGroup(group) {
  const values = {};
  const form = $('#mainSchemaForm');
  for (const field of group.fields) {
    if (field.key === 'groupRules' && field.itemFields?.length) {
      values[field.key] = collectGroupRules(field, form);
      continue;
    }
    if (field.list) {
      values[field.key] = collectList(form.querySelector(`[data-list-key="${field.key}"]`), field);
      continue;
    }
    const input = $(`[data-key="${field.key}"]`);
    if (!input) continue;
    if (field.type === 'boolean') values[field.key] = !!input.checked;
    else if (field.type === 'number') values[field.key] = Number(input.value);
    else if (field.json) {
      try { values[field.key] = JSON.parse(input.value); }
      catch { showToast(`${field.key} 的 JSON 格式不对`); return; }
    } else values[field.key] = input.value;
  }
  try {
    const res = await fetch(`api/config/main${tokenQuery()}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    showToast(`已保存 ${data.keys.length} 项，重启 Koishi 后生效`);
  } catch (error) {
    showToast(`保存失败：${String(error.message || error)}`);
  }
}

async function initMainSchema() {
  try {
    const res = await fetch(`api/config/main${tokenQuery()}`, { cache: 'no-store' });
    if (!res.ok) return;
    mainSchema = await res.json();
    if (!mainSchema.available) {
      $('#mainSchemaForm').innerHTML = '<div class="schema-loading">未找到主插件 Config Schema</div>';
      return;
    }
    const nav = $('#mainSchemaNav');
    if (nav) {
      nav.innerHTML = '<div class="config-group-label">配置分组</div>'
        + mainSchema.groups.map((group, index) => `<button class="config-plugin ${index === 0 ? 'active' : ''}" data-main-group="${index}"><span class="plugin-ico slate">${index + 1}</span><div><b>${group.title}</b><small>${group.fields.length} 项</small></div></button>`).join('');
      $$('#mainSchemaNav .config-plugin').forEach((btn) => btn.addEventListener('click', () => openMainGroup(Number(btn.dataset.mainGroup))));
    }
    const params = new URLSearchParams(location.search);
    const groupParam = Number(params.get('group'));
    if (document.querySelector('#page-main-schema.active')) {
      openMainGroup(Number.isInteger(groupParam) && groupParam >= 0 && groupParam < mainSchema.groups.length ? groupParam : 0);
    }
  } catch { /* leave loading */ }
}
initMainSchema();

// memory backend note
const memoryNote = $('#memoryBackend');
if (memoryNote) {
  memoryNote.addEventListener('click', () => showToast('SQLite 需要安装 qqgm-memory；默认仍用 MD'));
}

// memory search
const memorySearch = $('#memorySearch');
if (memorySearch) {
  memorySearch.addEventListener('input', () => {
    const q = memorySearch.value.trim().toLowerCase();
    $$('.memory-item').forEach((item) => {
      item.style.display = item.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  });
}

// log filter
const logSearch = $('#logSearch');
if (logSearch) {
  logSearch.addEventListener('input', () => {
    const q = logSearch.value.trim().toLowerCase();
    $$('.log-line').forEach((line) => {
      line.style.display = line.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  });
}
$$('.chip').forEach((chip) => chip.addEventListener('click', () => {
  $$('.chip').forEach((x) => x.classList.remove('active'));
  chip.classList.add('active');
  const level = chip.textContent.trim().toLowerCase();
  $$('.log-line').forEach((line) => {
    const lvl = $('.lvl', line)?.textContent.trim().toLowerCase() || '';
    line.style.display = level === '全部' || lvl === level ? '' : 'none';
  });
}));

// memory scope active
$$('.scope').forEach((item) => item.addEventListener('click', () => {
  $$('.scope').forEach((x) => x.classList.remove('active'));
  item.classList.add('active');
}));

// global search: jump to plugins or filter current table
const globalSearch = $('#globalSearch');
if (globalSearch) {
  globalSearch.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const q = globalSearch.value.trim();
    if (!q) return;
    if (/plugin|插件/i.test(q)) { go('plugins'); return; }
    if (/memory|记忆/i.test(q)) { go('memory'); memorySearch.value = q; memorySearch.dispatchEvent(new Event('input')); return; }
    go('monitor');
    const input = $('.small-search input');
    if (input) { input.value = q; input.dispatchEvent(new Event('input')); }
  });
}

// demo toast on save/refresh buttons
$$('.btn.primary').forEach((btn) => btn.addEventListener('click', () => {
  if (!btn.dataset.toast) showToast('原型交互：正式版会调用 API');
}));
