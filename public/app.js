const titles = {
  overview: '总览',
  plugins: '插件',
  monitor: '监控',
  memory: '记忆库',
  'main-schema': '主插件配置',
  config: '附属配置',
  logs: '日志',
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const params = new URLSearchParams(location.search);
const token = params.get('token') || '';

function apiPath(path) {
  if (!token) return path;
  return `${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

async function apiGet(path) {
  const res = await fetch(apiPath(path), { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function apiPost(path, body) {
  const res = await fetch(apiPath(path), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const escHtml = (text) => String(text == null ? '' : text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function showToast(text) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.remove('show'), 2200);
}

// ---------------------------------------------------------------- 布局与导航

const sidebar = $('#sidebar');
const backdrop = $('#sidebarBackdrop');

function openNav() {
  sidebar?.classList.add('open');
  if (backdrop) backdrop.hidden = false;
  document.body.classList.add('nav-open');
}

function closeNav() {
  sidebar?.classList.remove('open');
  if (backdrop) backdrop.hidden = true;
  document.body.classList.remove('nav-open');
}

$('#menuBtn')?.addEventListener('click', openNav);
$('#navClose')?.addEventListener('click', closeNav);
backdrop?.addEventListener('click', closeNav);
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeNav();
});

function go(page) {
  if (!titles[page]) return;
  const monitorNav = $('.nav-item[data-page="monitor"]');
  if (page === 'monitor' && monitorNav && monitorNav.classList.contains('disabled')) {
    showToast('安装 qqgm-monitor 后可用');
    return;
  }
  $$('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.page === page));
  $$('.nav-sub').forEach((item) => item.classList.toggle('active', item.dataset.page === page));
  $$('.page').forEach((item) => item.classList.toggle('active', item.id === `page-${page}`));
  const title = $('#pageTitle');
  if (title) title.textContent = titles[page];
  const content = $('.content');
  if (content) content.scrollTop = 0;
  if (window.innerWidth <= 820) closeNav();
  if (page === 'logs') {
    logState.paused = false;
    renderLogPause();
    loadLogs(true);
  }
  if (page === 'memory') initMemoryData();
  if (page === 'monitor') initMonitor();
  if (page === 'config') initPluginConfig();
  if (page === 'main-schema' && mainSchema) openMainGroup(activeMainGroup || 0);
}

$$('.nav-item').forEach((item) => item.addEventListener('click', () => go(item.dataset.page)));
$$('.nav-sub').forEach((item) => item.addEventListener('click', () => go(item.dataset.page)));
$$('[data-nav]').forEach((item) => item.addEventListener('click', (event) => {
  event.preventDefault();
  go(item.dataset.nav);
}));
$$('[data-toast]').forEach((item) => item.addEventListener('click', () => showToast(item.dataset.toast)));

const initialPage = params.get('page');
if (initialPage && titles[initialPage]) go(initialPage);

// ---------------------------------------------------------------- 真实 Bot 状态

let lastStatus = null;

function statusTooltip(status) {
  if (!status || !status.bots) return '无法读取 Bot 状态';
  if (!status.bots.length) return '没有已连接的 Bot：检查 adapter 是否启用';
  return status.bots.map((bot) => `${bot.platform || 'bot'} · ${bot.selfId || '?'} · ${bot.statusText}`).join('\n');
}

function renderStatus(status) {
  lastStatus = status;
  const pill = $('#botStatus');
  if (pill) {
    const online = !!(status && status.onlineNow);
    pill.classList.toggle('online', online);
    pill.classList.toggle('offline', !online);
    const label = pill.querySelector('b');
    if (label) {
      const text = online ? `Bot 在线 ${status.online}/${status.total}` : (status && status.total ? `Bot 离线 0/${status.total}` : 'Bot 未连接');
      label.textContent = text;
    }
    pill.title = statusTooltip(status);
  }
  const sysBots = $('#sysBots');
  if (sysBots) sysBots.textContent = status ? `${status.online} / ${status.total}` : '-';
  const sysOnline = $('#sysOnline');
  if (sysOnline) sysOnline.textContent = status && status.onlineNow ? '系统在线' : '系统离线';
  const sysPulse = $('#sysPulse');
  if (sysPulse) sysPulse.classList.toggle('off', !(status && status.onlineNow));
  const platforms = [...new Set((status?.bots || []).map((bot) => bot.platform).filter(Boolean))];
  const sysMeta = $('#sysMeta');
  if (sysMeta) {
    const up = status?.uptimeSec ? `${Math.floor(status.uptimeSec / 3600)}h${Math.floor((status.uptimeSec % 3600) / 60)}m` : '-';
    sysMeta.textContent = `${platforms.join(' / ') || '未连接'} · 运行 ${up}`;
  }
  const statusBots = $('#statusBots');
  if (statusBots) statusBots.textContent = `Bot ${status ? `${status.online}/${status.total}` : '-'}`;
}

async function refreshStatus() {
  try {
    renderStatus(await apiGet('api/status'));
  } catch {
    renderStatus(null);
  }
}

refreshStatus();
setInterval(() => {
  if (!document.hidden) refreshStatus();
}, 20_000);

// ---------------------------------------------------------------- 总览

function setMonitorState(on) {
  const monitor = $('#overview-monitor');
  const welcome = $('#overview-welcome');
  if (!monitor || !welcome) return;
  monitor.hidden = !on;
  welcome.hidden = on;
  const nav = $('.nav-item[data-page="monitor"]');
  if (nav) nav.classList.toggle('disabled', !on);
}

$('#demoNoMonitor')?.addEventListener('click', () => setMonitorState(false));
$('#demoMonitor')?.addEventListener('click', () => setMonitorState(true));
if (params.get('monitor') === '0') setMonitorState(false);

const ERROR_TEXT = {
  empty: '空响应',
  timeout: '超时',
  auth: '鉴权失败',
  rate_limit: '限流',
  http_5xx: '服务端错误',
  http_4xx: '请求错误',
  exception: '异常',
  error: '失败',
};

function renderRecentCalls(list) {
  const body = $('#recentCallsBody');
  if (!body || !Array.isArray(list)) return;
  body.innerHTML = list.map((call) => {
    const source = call.kind === 'private' ? '私聊' : call.kind === 'memory' ? '记忆' : call.kind === 'idle' ? '主动话题' : `群 ${call.group_id || '-'}`;
    const tokens = `${(((Number(call.prompt_tokens) || 0) + (Number(call.completion_tokens) || 0)) / 1000).toFixed(1)}k`;
    const time = new Date(call.started_at).toLocaleTimeString('zh-CN', { hour12: false });
    const status = call.status === 'ok'
      ? '<span class="status ok">成功</span>'
      : `<span class="status fail">${escHtml(ERROR_TEXT[call.error_kind] || call.error_kind || '失败')}</span>`;
    return `<tr><td>${time}</td><td><span class="tag ${call.kind === 'private' ? 'private' : call.kind === 'memory' ? 'memory' : 'group'}">${escHtml(source)}</span></td><td>${escHtml(call.model || '-')}</td><td>${tokens}</td><td>${((Number(call.model_ms) || 0) / 1000).toFixed(1)}s</td><td>${status}</td></tr>`;
  }).join('');
}

function pluginConfigured(item) {
  return item.configured !== undefined ? item.configured : !!item.enabled;
}

function pluginState(item) {
  if (!item.installed) return { cls: 'warn', text: '未安装' };
  if (pluginConfigured(item)) return { cls: 'ok', text: '运行中' };
  return { cls: 'warn', text: '未启用' };
}

function pluginCardHtml(item) {
  const state = pluginState(item);
  return `<article class="plugin-card">
    <div class="plugin-card-top">${pluginIcon(item)}<div><h3>${escHtml(item.id)}</h3><p>${escHtml(item.package)}</p></div><span class="status ${state.cls}">${state.text}</span></div>
    <div class="plugin-meta"><span>v${escHtml(item.version || '—')}</span><span>${escHtml(item.title)}</span><span>${pluginConfigured(item) ? '已写入 koishi.yml' : (item.installed ? '未启用' : '未安装')}</span></div>
    <p class="plugin-desc">${escHtml(item.description || '')}</p>
    <div class="plugin-actions">
      ${item.installed && pluginConfigured(item) ? `<button class="btn small" data-config-open="${escHtml(item.package)}">配置</button>` : ''}
      ${item.installed ? '' : `<button class="btn small" data-install-pkg="${escHtml(item.package)}">安装</button>`}
    </div>
  </article>`;
}

function renderPlugins(data) {
  const list = (data?.list || []).filter((item) => item.id !== 'qq-group-manager');
  const mini = $('#pluginMiniList');
  if (mini) {
    mini.innerHTML = list.filter((item) => item.installed).map((item) => `<div class="plugin-line">
      ${pluginIcon(item)}
      <div><b>${escHtml(item.id)}</b><small>${escHtml(item.title)} · v${escHtml(item.version || '—')}</small></div>
      <i class="${pluginConfigured(item) ? 'on' : 'off'}"></i>
    </div>`).join('') || '<div class="schema-loading">没有已安装的附属插件</div>';
  }
  const count = $('#pluginMiniCount');
  if (count) count.textContent = `自动识别 · ${list.filter((item) => item.installed).length} 个`;
  const grid = $('#pluginGrid');
  if (grid) {
    const cards = list.map(pluginCardHtml).join('');
    const addCard = '<article class="plugin-card add"><div class="add-inner"><span>+</span><b>安装附属插件</b><p>从 npm 安装后重启 Koishi</p><a class="btn small ghost" href="https://www.npmjs.com/search?q=%40nestim%2Fkoishi-plugin" target="_blank" rel="noreferrer">去 npm 看看</a></div></article>';
    grid.innerHTML = cards + addCard;
  }
}

async function initOverview() {
  try {
    const data = await apiGet('api/overview');
    if (!data) return;
    if (data.plugins) renderPlugins(data.plugins);
    if (!data.monitor) return;
    setMonitorState(!!data.monitor.installed);
    if (data.status) renderStatus(data.status);
    const headP = $('#page-overview .page-head p');
    if (headP) {
      const now = new Date();
      headP.textContent = `今天 ${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} · 数据来自 qqgm-monitor SQLite`;
    }
    const plugins = data.plugins || {};
    const main = plugins.main || {};
    if (main.version) {
      $$('.overview-meta').forEach((el) => {
        el.textContent = `@nestim/koishi-plugin-qq-group-manager v${main.version} · 作者 Miseat`;
      });
    }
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
    renderRecentCalls(data.monitor.recent);
    const statusCalls = $('#statusCalls');
    if (statusCalls) statusCalls.textContent = `${calls.calls || 0} calls today`;
  } catch { /* 未登录/文件预览时保留静态示例 */ }
}

// ---------------------------------------------------------------- 调用趋势

function smoothPath(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M${points[0].x} ${points[0].y}`;
  let d = `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function renderTrend(points, days) {
  const svg = $('#trendChart');
  const axis = $('#trendAxis');
  const sub = $('#trendSub');
  if (!svg || !points.length) return;
  const W = 720;
  const H = 210;
  const top = 24;
  const bottom = 26;
  const maxCalls = Math.max(1, ...points.map((p) => p.calls));
  const maxTokens = Math.max(1, ...points.map((p) => p.tokens));
  const xOf = (i) => (points.length === 1 ? W / 2 : (i * W) / (points.length - 1));
  const yOf = (value, max) => H - bottom - (value / max) * (H - top - bottom);
  const callPts = points.map((p, i) => ({ x: xOf(i), y: yOf(p.calls, maxCalls) }));
  const tokenPts = points.map((p, i) => ({ x: xOf(i), y: yOf(p.tokens, maxTokens) }));
  const callD = smoothPath(callPts);
  const areaD = `${callD} L${W} ${H - bottom} L0 ${H - bottom} Z`;
  const dots = days <= 7
    ? callPts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3"/>`).join('')
    : '';
  svg.innerHTML = `<defs><linearGradient id="g1" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#5b8def" stop-opacity=".22"/><stop offset="1" stop-color="#5b8def" stop-opacity="0"/></linearGradient></defs>
    <g class="grid-lines"><line x1="0" y1="40" x2="720" y2="40"/><line x1="0" y1="90" x2="720" y2="90"/><line x1="0" y1="140" x2="720" y2="140"/><line x1="0" y1="190" x2="720" y2="190"/></g>
    <path class="area" d="${areaD}"/>
    <path class="line blue" d="${callD}"/>
    <path class="line cyan dashed" d="${smoothPath(tokenPts)}"/>
    <g class="dots">${dots}</g>`;
  if (axis) {
    const every = points.length <= 8 ? 1 : Math.ceil(points.length / 7);
    axis.style.gridTemplateColumns = `repeat(${points.length}, 1fr)`;
    axis.innerHTML = points.map((p, i) => `<span>${i % every === 0 || i === points.length - 1 ? escHtml(p.label) : ''}</span>`).join('');
  }
  if (sub) sub.textContent = `最近 ${days} 天 · 调用次数 / token`;
}

let trendToken = 0;
async function loadTrend(days) {
  const mine = ++trendToken;
  try {
    const data = await apiGet(`api/monitor/trend?days=${days}`);
    if (mine !== trendToken) return;
    if (!data || !data.installed || !data.points?.length) return;
    renderTrend(data.points, Number(data.days) || days);
  } catch { /* 保留示例曲线 */ }
}

$('#trendRange')?.addEventListener('change', (event) => {
  const days = Number(event.target.value) || 7;
  loadTrend(days);
});

// ---------------------------------------------------------------- 监控页

function fmtDuration(ms) {
  if (ms == null || !Number.isFinite(Number(ms))) return '—';
  const value = Number(ms);
  if (value >= 1000) return `${(value / 1000).toFixed(1)}s`;
  return `${Math.round(value)}ms`;
}

function latencyText(part) {
  if (!part || part.p50 == null) return '—';
  return `${fmtDuration(part.p50)} / ${fmtDuration(part.p95)} / ${fmtDuration(part.p99)}`;
}

function renderMonitor(data, days) {
  const calls = data.calls || {};
  const total = Number(calls.calls) || 0;
  const fail = Number(calls.fail) || 0;
  const tokens = (Number(calls.prompt) || 0) + (Number(calls.completion) || 0);
  const label = days === 1 ? '今日' : `最近 ${days} 天`;
  const rangeLabel = $('#monitorRangeLabel');
  if (rangeLabel) rangeLabel.textContent = label;
  const callsEl = $('#monitorCalls');
  if (callsEl) callsEl.textContent = String(total);
  const tokensEl = $('#monitorTokens');
  if (tokensEl) tokensEl.textContent = `Token ${(tokens / 1000).toFixed(1)}k · ${calls.cost ? `成本 ¥${Number(calls.cost).toFixed(2)}` : '成本未配置'}`;
  const rate = total ? ((fail / total) * 100).toFixed(1) : '0.0';
  const rateEl = $('#monitorFailRate');
  if (rateEl) rateEl.textContent = `${rate}%`;
  const failEl = $('#monitorFail');
  if (failEl) failEl.innerHTML = `${fail} <small>次</small>`;
  const failFoot = $('#monitorFailFoot');
  if (failFoot) failFoot.textContent = `解析 ${calls.parse_fail || 0} · 超时 ${calls.timeout || 0} · 其他 ${Math.max(0, fail - (calls.parse_fail || 0) - (calls.timeout || 0))}`;
  const costEl = $('#monitorCost');
  if (costEl) costEl.textContent = calls.cost ? `¥${Number(calls.cost).toFixed(2)}` : '—';
  const balanceEl = $('#monitorBalance');
  if (balanceEl) {
    balanceEl.textContent = data.balance
      ? `余额 ${data.balance.currency === 'CNY' || !data.balance.currency ? '¥' : ''}${Number(data.balance.total || 0).toFixed(2)}`
      : '余额未知';
  }

  const groups = data.groups || [];
  const groupBody = $('#monitorGroups');
  if (groupBody) {
    groupBody.innerHTML = groups.length ? groups.map((group) => {
      const groupFail = Number(group.fail) || 0;
      const groupCalls = Number(group.calls) || 0;
      const groupRate = groupCalls ? ((groupFail / groupCalls) * 100).toFixed(1) : '0.0';
      return `<tr><td>${escHtml(group.group_id)}</td><td>${groupCalls}</td><td>${groupFail}</td><td><span class="status ${groupFail ? 'fail' : 'ok'}">${groupRate}%</span></td><td>${((Number(group.tokens) || 0) / 1000).toFixed(1)}k</td></tr>`;
    }).join('') : '<tr><td colspan="5">暂无数据</td></tr>';
  }
  const groupCount = $('#monitorGroupCount');
  if (groupCount) groupCount.textContent = `${groups.length} 个群`;

  const latency = data.latency || {};
  const latencyBox = $('#monitorLatency');
  if (latencyBox) {
    latencyBox.innerHTML = `
      <div><span>E2E</span><b>${latencyText(latency.e2e)}</b><small>收到→发出</small></div>
      <div><span>模型</span><b>${latencyText(latency.model)}</b><small>API 调用</small></div>
      <div><span>渲染</span><b>${latencyText(latency.render)}</b><small>过滤/表情</small></div>
      <div><span>发送</span><b>${latencyText(latency.send)}</b><small>OneBot</small></div>`;
  }

  const recent = data.recent || [];
  const recentBody = $('#monitorRecent');
  if (recentBody) {
    recentBody.innerHTML = recent.length ? recent.map((call) => {
      const source = call.kind === 'private' ? '私聊' : call.kind === 'memory' ? '记忆' : call.kind === 'idle' ? '主动话题' : `群 ${call.group_id || '-'}`;
      const status = call.status === 'ok'
        ? '<span class="status ok">成功</span>'
        : `<span class="status fail">${escHtml(ERROR_TEXT[call.error_kind] || call.error_kind || '失败')}</span>`;
      const text = `${source} ${call.model || ''} ${call.status}`;
      return `<tr data-search="${escHtml(text.toLowerCase())}"><td>${new Date(call.started_at).toLocaleTimeString('zh-CN', { hour12: false })}</td><td><code>${escHtml(String(call.trace_id || '').slice(-8))}</code></td><td>${escHtml(source)}</td><td>${escHtml(call.model || '-')}</td><td>${((Number(call.prompt_tokens) || 0) / 1000).toFixed(1)}k / ${call.completion_tokens || 0}</td><td>${fmtDuration(call.model_ms)}</td><td>${status}</td></tr>`;
    }).join('') : '<tr><td colspan="7">暂无数据</td></tr>';
  }
}

async function initMonitor(days) {
  const range = days || Number($('#monitorRange')?.value) || 1;
  try {
    const data = await apiGet(`api/monitor?days=${range}`);
    if (!data || !data.installed) {
      showToast('安装并启用 qqgm-monitor 后才有数据');
      return;
    }
    renderMonitor(data, range);
  } catch (error) {
    showToast(`监控数据读取失败：${String(error.message || error)}`);
  }
}

$('#monitorRange')?.addEventListener('change', (event) => initMonitor(Number(event.target.value) || 1));

$('#monitorSearch')?.addEventListener('input', (event) => {
  const q = String(event.target.value || '').trim().toLowerCase();
  $$('#monitorRecent tr').forEach((row) => {
    if (!row.dataset.search) return;
    row.style.display = !q || row.dataset.search.includes(q) ? '' : 'none';
  });
});

async function downloadMonitorCsv(days) {
  const res = await fetch(apiPath(`api/monitor/export?days=${days}&format=csv`), { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  a.download = `qqgm-monitor-${days}d-${stamp}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(`已导出最近 ${days} 天监控数据`);
}

$('#monitorExport7')?.addEventListener('click', () => {
  downloadMonitorCsv(7).catch((error) => showToast(`导出失败：${String(error.message || error)}`));
});

$('#monitorExport30')?.addEventListener('click', () => {
  downloadMonitorCsv(30).catch((error) => showToast(`导出失败：${String(error.message || error)}`));
});

// ---------------------------------------------------------------- 记忆库

let memoryItems = [];
let memoryState = null;
const memoryQuery = { scope: '', category: '', q: '', page: 1, pageSize: 20 };

function renderMemoryList(items) {
  memoryItems = items || [];
  const list = $('#memoryList');
  if (!list) return;
  if (!memoryItems.length) {
    list.innerHTML = '<div class="memory-empty"><b>没有匹配的记忆</b><p>换个范围/分类，或调整搜索关键词。</p></div>';
    return;
  }
  list.innerHTML = memoryItems.map((item, index) => `
    <article class="memory-item" data-memory-index="${index}">
      <div class="memory-head">
        <span class="tag ${item.scope_kind === 'private' ? 'private' : 'group'}">${item.scope_kind === 'group' ? '群' : item.scope_kind === 'private' ? '私聊' : '全局'} ${item.scope_id || ''}</span>
        <span class="tag soft">${escHtml(item.category || '未分类')}</span>
        <time>${new Date(item.created_at).toLocaleString('zh-CN', { hour12: false })}</time>
      </div>
      <p>${escHtml(item.content)}</p>
      <div class="memory-foot"><code>${escHtml(item.label || '记忆')}</code><span>#${escHtml(item.id)}</span><span class="memory-open">点击查看</span></div>
    </article>`).join('');
}

function renderMemoryPager(data) {
  const pager = $('#memoryPager');
  if (!pager) return;
  const pages = Number(data.pages) || 1;
  const page = Number(data.page) || 1;
  const size = Number(data.pageSize) || 20;
  pager.innerHTML = `<div class="pager-info">筛选出 <b>${data.matched || 0}</b> 条 · 第 <b>${page}</b> / ${pages} 页</div>
    <div class="pager-actions">
      <select class="select tiny" id="memoryPageSize">${[10, 20, 50, 100].map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n} 条/页</option>`).join('')}</select>
      <button class="btn ghost small" data-memory-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
      <button class="btn ghost small" data-memory-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>下一页</button>
    </div>`;
  const count = $('#memoryCount');
  if (count) count.textContent = `共 ${data.matched || 0} 条`;
}

function renderMemorySidebar(data) {
  const scopes = $('#memoryScopes');
  if (!scopes) return;
  const activeScope = memoryQuery.scope;
  const activeCategory = memoryQuery.category;
  const buttons = [`<h3>范围</h3><button class="scope ${!activeScope && !activeCategory ? 'active' : ''}" data-scope="" data-category=""><span>全部</span><b>${data.total || 0}</b></button>`];
  for (const item of data.scopes || []) {
    const key = `${item.scope_kind}:${item.scope_id || ''}`;
    const label = item.scope_kind === 'group' ? `群 ${item.scope_id}` : item.scope_kind === 'private' ? `私聊 ${item.scope_id}` : `全局 ${item.scope_id || ''}`;
    buttons.push(`<button class="scope ${activeScope === key ? 'active' : ''}" data-scope="${key}"><span>${label}</span><b>${item.n}</b></button>`);
  }
  buttons.push('<h3 class="mt">分类</h3>');
  buttons.push(`<button class="scope ${activeCategory === '' ? 'active' : ''}" data-category=""><span>全部分类</span><b>${data.scopeTotal || 0}</b></button>`);
  for (const item of data.categories || []) {
    const category = item.category || '未分类';
    buttons.push(`<button class="scope ${activeCategory === category ? 'active' : ''}" data-category="${escHtml(category)}"><span>${escHtml(category)}</span><b>${item.n}</b></button>`);
  }
  scopes.innerHTML = buttons.join('');
}

function renderMemoryHeader(data) {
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
}

async function loadMemory(resetPage = false) {
  if (resetPage) memoryQuery.page = 1;
  const params = new URLSearchParams({
    page: String(memoryQuery.page),
    pageSize: String(memoryQuery.pageSize),
  });
  if (memoryQuery.scope) params.set('scope', memoryQuery.scope);
  if (memoryQuery.category) params.set('category', memoryQuery.category);
  if (memoryQuery.q) params.set('q', memoryQuery.q);
  try {
    const data = await apiGet(`api/memory?${params}`);
    if (!data || !data.installed) return;
    memoryState = data;
    memoryItems = data.items || [];
    renderMemoryList(memoryItems);
    renderMemoryPager(data);
    renderMemorySidebar(data);
    renderMemoryHeader(data);
  } catch {
    showToast('记忆库读取失败');
  }
}

async function filterMemory(scope, category) {
  memoryQuery.scope = scope || '';
  memoryQuery.category = category || '';
  await loadMemory(true);
}

async function initMemoryData() {
  await loadMemory(true);
}

$('#memoryScopes')?.addEventListener('click', (event) => {
  const btn = event.target.closest('.scope');
  if (!btn) return;
  if (btn.dataset.scope === undefined && btn.dataset.category === undefined) return;
  filterMemory(btn.dataset.scope || '', btn.dataset.category || '').catch(() => {});
});

$('#memoryPager')?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-memory-page]');
  if (!button || button.disabled) return;
  memoryQuery.page = Number(button.dataset.memoryPage) || 1;
  loadMemory();
});

$('#memoryPager')?.addEventListener('change', (event) => {
  if (event.target.id !== 'memoryPageSize') return;
  memoryQuery.pageSize = Number(event.target.value) || 20;
  loadMemory(true);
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

$('#migrateMemory')?.addEventListener('click', async () => {
  if (!confirm('把 Memory_*.md 导入 SQLite？\n\n只导入，不切换后端；不会删除 MD，也不会自动重启。')) return;
  try {
    showToast('正在迁移…');
    const data = await apiPost('api/memory/migrate', { switchBackend: false });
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
  const extra = mdTotal ? `\n\n注意：还有 ${mdTotal} 条 MD 未确认迁移，切换后主插件只读 SQLite。` : '';
  if (!confirm(`切换主插件记忆后端到 sqlite？${extra}\n\n会先备份 koishi.yml，重启后生效。`)) return;
  try {
    await apiPost('api/memory/config', { backend: 'sqlite' });
    showToast('已切换，重启 Koishi 后生效');
    setTimeout(() => location.reload(), 1600);
  } catch (error) {
    showToast(`切换失败：${String(error.message || error)}`);
  }
});

$('#switchMd')?.addEventListener('click', async () => {
  if (!confirm('把主插件记忆后端切回 md？SQLite 数据不会删除，可随时切回。')) return;
  try {
    await apiPost('api/memory/config', { backend: 'md' });
    showToast('已切回 md，重启后生效');
    setTimeout(() => location.reload(), 1500);
  } catch (error) {
    showToast(`切换失败：${String(error.message || error)}`);
  }
});

// ---------------------------------------------------------------- 安装

async function installPackage(pkg) {
  showToast(`正在安装 ${pkg}…`);
  try {
    await apiPost('api/install', { package: pkg });
    showToast('安装完成，重启/重载插件后生效');
  } catch (error) {
    showToast(`安装失败：${String(error.message || error)}`);
  }
}

$('#installMonitor')?.addEventListener('click', () => installPackage('@nestim/koishi-plugin-qqgm-monitor'));

$('#rescanPlugins')?.addEventListener('click', async () => {
  try {
    renderPlugins(await apiGet('api/plugins'));
    showToast('已重新扫描');
  } catch (error) {
    showToast(`扫描失败：${String(error.message || error)}`);
  }
});

document.addEventListener('click', (event) => {
  const configButton = event.target.closest('[data-config-open]');
  if (configButton) {
    go('config');
    openPluginConfig(configButton.dataset.configOpen);
    return;
  }
  const installButton = event.target.closest('[data-install-pkg]');
  if (installButton) installPackage(installButton.dataset.installPkg);
});

// ---------------------------------------------------------------- 主插件配置

let mainSchema = null;
let activeMainGroup = 0;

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

function groupFieldHtml(field, value) {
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

function groupCardHtml(field, group = {}, collapsed = true) {
  const body = (field.itemFields || []).map((item) => groupFieldHtml(item, group[item.key])).join('');
  return `<article class="group-rule" data-group-card>
    <div class="group-rule-head">
      <input class="group-rule-id" value="${escHtml(group.guildId || '')}" placeholder="群号" />
      <button type="button" class="row-btn" data-toggle-group title="展开/收起">${collapsed ? '▸' : '▾'}</button>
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
    <div class="group-rules-head">
      <label class="switch"><input type="checkbox" data-group-enabled ${enabled ? 'checked' : ''} /><i></i><span>${enabled ? '按群号覆盖' : '未开启，使用全局配置'}</span></label>
      <button type="button" class="link-btn" data-toggle-all-groups="collapse">全部收起</button>
    </div>
    <p class="group-rule-hint">每个群可以单独设置违禁词、白名单、禁止项与自动管控；没填的项跟随全局。</p>
    <div class="group-rules-list" ${enabled ? '' : 'hidden'}>
      ${groups.map((group) => groupCardHtml(field, group, false)).join('')}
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

const MAIN_GROUP_ICONS = {
  基础设置: 'M4 6h16M4 12h10M4 18h7',
  消息管控: 'M12 3 4 6v5c0 5 3.4 8.4 8 10 4.6-1.6 8-5 8-10V6l-8-3Z',
  自动管控: 'M6 3h12l3 6-9 12L3 9l3-6Z',
  记忆库: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 4h8M8 12h8M8 16h5',
  黑名单: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM5.6 5.6l12.8 12.8',
  娱乐设置: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8.5 10h.01M15.5 10h.01M8.5 15c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8',
  群聊互动: 'M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM21 20v-2a4 4 0 0 0-3-3.9M16.5 3.2a3.5 3.5 0 0 1 0 6.6',
  自定义命令: 'M4 6h16M4 12h16M4 18h16M8 6v12',
  'AI 回复': 'M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M18 6l-2 2M8 16l-2 2M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  权限设置: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5V11Zm7 4v2',
  日志设置: 'M5 4h14v16H5V4Zm3 4 3 4-3 4m5 0h4',
};

function groupIcon(title) {
  const path = MAIN_GROUP_ICONS[title] || 'M4 4h16v16H4V4Z';
  return `<span class="plugin-ico group-ico"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></span>`;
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
  form.innerHTML = `<div class="form-head"><div><h2>${escHtml(group.title)}</h2><p>${group.fields.length} 个字段 · 与 Koishi 配置页同源</p></div><span class="status ok">运行中</span></div>`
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
    + '<div class="form-foot"><span>保存只改本组字段；写前备份 koishi.yml，重启后生效</span></div>';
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
      if (list && groupField) list.insertAdjacentHTML('beforeend', groupCardHtml(groupField, {}, false));
      return;
    }
    const removeGroup = event.target.closest('[data-remove-group]');
    if (removeGroup) { removeGroup.closest('[data-group-card]')?.remove(); return; }
    const toggleGroup = event.target.closest('[data-toggle-group]');
    if (toggleGroup) {
      const body = toggleGroup.closest('[data-group-card]')?.querySelector('.group-rule-body');
      if (body) {
        body.hidden = !body.hidden;
        toggleGroup.textContent = body.hidden ? '▸' : '▾';
      }
      return;
    }
    const toggleAll = event.target.closest('[data-toggle-all-groups]');
    if (toggleAll) {
      const rules = toggleAll.closest('[data-group-rules]');
      const collapse = toggleAll.dataset.toggleAllGroups === 'collapse';
      rules?.querySelectorAll('[data-group-card]').forEach((card) => {
        const body = card.querySelector('.group-rule-body');
        const button = card.querySelector('[data-toggle-group]');
        if (body) body.hidden = collapse;
        if (button) button.textContent = collapse ? '▸' : '▾';
      });
      toggleAll.dataset.toggleAllGroups = collapse ? 'expand' : 'collapse';
      toggleAll.textContent = collapse ? '全部展开' : '全部收起';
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
        if (groupField) list.insertAdjacentHTML('afterbegin', groupCardHtml(groupField, {}, false));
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
    const input = $(`[data-key="${field.key}"]`, form);
    if (!input) continue;
    if (field.type === 'boolean') values[field.key] = !!input.checked;
    else if (field.type === 'number') values[field.key] = Number(input.value);
    else if (field.json) {
      try { values[field.key] = JSON.parse(input.value); }
      catch { showToast(`${field.key} 的 JSON 格式不对`); return; }
    } else values[field.key] = input.value;
  }
  try {
    const data = await apiPost('api/config/main', { values });
    showToast(`已保存 ${data.keys.length} 项，重启 Koishi 后生效`);
  } catch (error) {
    showToast(`保存失败：${String(error.message || error)}`);
  }
}

async function initMainSchema() {
  try {
    mainSchema = await apiGet('api/config/main');
    if (!mainSchema.available) {
      const form = $('#mainSchemaForm');
      if (form) form.innerHTML = '<div class="schema-loading">未找到主插件 Config Schema</div>';
      return;
    }
    const nav = $('#mainSchemaNav');
    if (nav) {
      nav.innerHTML = '<div class="config-group-label">配置分组</div>'
        + mainSchema.groups.map((group, index) => `<button class="config-plugin ${index === 0 ? 'active' : ''}" data-main-group="${index}">${groupIcon(group.title)}<div><b>${escHtml(group.title)}</b><small>${group.fields.length} 项</small></div></button>`).join('');
      $$('#mainSchemaNav .config-plugin').forEach((btn) => btn.addEventListener('click', () => openMainGroup(Number(btn.dataset.mainGroup))));
    }
    const groupParam = Number(params.get('group'));
    if (document.querySelector('#page-main-schema.active')) {
      openMainGroup(Number.isInteger(groupParam) && groupParam >= 0 && groupParam < mainSchema.groups.length ? groupParam : 0);
    }
  } catch { /* leave loading */ }
}

// ---------------------------------------------------------------- 附属配置

const PLUGIN_ICONS = {
  'qqgm-monitor': ['blue', 'M4 19V5m0 14h16M8 16l3-5 3 2 4-7'],
  'qqgm-meme': ['green', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8.5 10h.01M15.5 10h.01M8.5 15c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8'],
  'qqgm-chat-style': ['orange', 'M4 5h16v11H8l-4 4V5Z'],
  'qqgm-private': ['purple', 'M4 5h16v12H8l-4 4V5Z'],
  'qqgm-memory': ['slate', 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 4h8M8 12h8M8 16h5'],
  'qqgm-webui': ['slate', 'M4 5h16v14H4V5Zm0 4h16M8 13h3m-3 3h6'],
  'qq-group-manager': ['slate', 'M12 15.5A3.5 3.5 0 1 0 12 8.5a3.5 3.5 0 0 0 0 7Zm7-3.5c0-.6-.06-1.16-.18-1.7l2.02-1.58-2-3.46-2.38.96a8.2 8.2 0 0 0-2.94-1.7L14.2 2h-4.4l-.32 2.52a8.2 8.2 0 0 0-2.94 1.7l-2.38-.96-2 3.46 2.02 1.58A8.6 8.6 0 0 0 4 12c0 .6.06 1.16.18 1.7l-2.02 1.58 2 3.46 2.38-.96a8.2 8.2 0 0 0 2.94 1.7L9.8 22h4.4l.32-2.52a8.2 8.2 0 0 0 2.94-1.7l2.38.96 2-3.46-2.02-1.58c.12-.54.18-1.1.18-1.7Z'],
};

function pluginIcon(item) {
  const [color, path] = PLUGIN_ICONS[item.id] || ['slate', 'M4 4h16v16H4V4Z'];
  return `<span class="plugin-ico ${color} plugin-ico-svg"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></span>`;
}

let pluginConfigList = null;
let activePlugin = '';

async function initPluginConfig(force = false) {
  if (pluginConfigList && !force) {
    if (!activePlugin) {
      const list = pluginConfigList.plugins.filter((item) => item.id !== 'qq-group-manager');
      const first = list.find((item) => item.installed) || list[0];
      if (first) openPluginConfig(first.package);
    }
    return;
  }
  const nav = $('#pluginConfigNav');
  try {
    const data = await apiGet('api/config/plugins');
    pluginConfigList = data;
    const subPlugins = data.plugins.filter((item) => item.id !== 'qq-group-manager');
    const installed = subPlugins.filter((item) => item.installed);
    const missing = subPlugins.filter((item) => !item.installed);
    const button = (item) => `<button class="config-plugin ${item.package === activePlugin ? 'active' : ''}" data-package="${escHtml(item.package)}">
      ${pluginIcon(item)}
      <div><b>${escHtml(item.id)}</b><small>${escHtml(item.title)} · ${item.installed ? (item.configured ? '已启用' : '未启用') : '未安装'}</small></div>
    </button>`;
    if (nav) {
      nav.innerHTML = '<div class="config-group-label">已安装</div>'
        + (installed.map(button).join('') || '<div class="schema-loading">没有已安装的附属插件</div>')
        + '<div class="config-group-label">未安装</div>'
        + (missing.map(button).join('') || '<div class="schema-loading">全部已安装</div>');
      $$('#pluginConfigNav [data-package]').forEach((btn) => btn.addEventListener('click', () => openPluginConfig(btn.dataset.package)));
    }
    if (!activePlugin) {
      const first = installed[0] || data.plugins[0];
      if (first) openPluginConfig(first.package);
    }
  } catch (error) {
    if (nav) nav.innerHTML = `<div class="schema-loading">读取失败：${escHtml(error.message || error)}</div>`;
  }
}

const fieldRegistry = new Map();
let fieldSeq = 0;

function registerField(field) {
  fieldSeq += 1;
  const id = `f${fieldSeq}`;
  fieldRegistry.set(id, field);
  return id;
}

function listEditorHtml(field, value) {
  const values = Array.isArray(value) ? value : [];
  const rows = values.length
    ? values.map((item) => {
      const [text, score] = splitScored(item);
      return listRowHtml(field.scored, text, score);
    }).join('')
    : listRowHtml(field.scored);
  return `<div class="list-editor" data-list-key="${field.key}" data-field-id="${registerField(field)}" data-list-scored="${field.scored ? '1' : '0'}">
    <div class="list-rows">${rows}</div>
    <button type="button" class="link-btn add-row" data-add-row>+ 添加一行</button>
  </div>`;
}

function objectControlHtml(field, value) {
  const current = value == null ? (field.default ?? '') : value;
  if (field.type === 'boolean') {
    return `<label class="switch mini"><input type="checkbox" ${current ? 'checked' : ''} /><i></i><span>${current ? '开启' : '关闭'}</span></label>`;
  }
  if (field.type === 'union') {
    const options = (field.options || []).slice();
    if (current !== '' && !options.includes(String(current))) options.unshift(String(current));
    const empty = field.required ? '' : (current === '' ? '<option value="" selected>（留空）</option>' : '<option value="">（留空）</option>');
    return `<select>${empty}${options.map((opt) => `<option ${String(current) === String(opt) ? 'selected' : ''}>${escHtml(opt)}</option>`).join('')}</select>`;
  }
  if (field.type === 'number') {
    return `<input type="number" value="${current === '' ? '' : escHtml(current)}" />`;
  }
  if (field.list) return listEditorHtml(field, current);
  if (field.objectList) return objectListHtml(field, current);
  if (field.long) return `<textarea rows="4">${escHtml(current)}</textarea>`;
  return `<input type="text" value="${escHtml(current)}" />`;
}

function objectRowHtml(field, item) {
  const data = item || {};
  const compact = field.itemFields.length <= 2
    && field.itemFields.every((sub) => !sub.objectList && !(sub.objectFields && sub.objectFields.length));
  if (compact) {
    return `<div class="kv-row" data-object-row>
      ${field.itemFields.map((sub) => `<label class="kv-cell" data-obj-field="${sub.key}"><span>${escHtml(sub.label || sub.key)}</span>${objectControlHtml(sub, data[sub.key])}</label>`).join('')}
      <button type="button" class="row-btn" data-remove-object title="删除">−</button>
    </div>`;
  }
  const titleField = field.itemFields[0];
  const rest = field.itemFields.slice(1);
  return `<article class="object-card" data-object-row>
    <div class="object-card-head">
      <input class="object-card-title" data-object-title value="${escHtml(data[titleField.key] ?? titleField.default ?? '')}" placeholder="${escHtml(titleField.label || titleField.key)}" />
      <button type="button" class="row-btn" data-toggle-object title="展开/收起">▸</button>
      <button type="button" class="row-btn" data-remove-object title="删除">×</button>
    </div>
    <div class="object-card-body" hidden>
      ${rest.map((sub) => `<div class="obj-field ${sub.long || sub.list || sub.objectList ? 'block' : ''}" data-obj-field="${sub.key}">
        <span>${escHtml(sub.label || sub.key)}</span>
        <div class="obj-control">${objectControlHtml(sub, data[sub.key])}</div>
      </div>`).join('')}
    </div>
  </article>`;
}

function objectListHtml(field, value) {
  const items = Array.isArray(value) ? value : [];
  const rows = items.length ? items.map((item) => objectRowHtml(field, item)).join('') : objectRowHtml(field, {});
  return `<div class="object-list" data-object-key="${field.key}" data-field-id="${registerField(field)}">
    <div class="object-rows">${rows}</div>
    <button type="button" class="link-btn add-row" data-add-object>+ 添加${escHtml(field.label || '一条')}</button>
  </div>`;
}

function fieldControl(field, value) {
  const current = value == null ? (field.value ?? field.default ?? '') : value;
  if (field.type === 'boolean') {
    return `<label class="switch"><input type="checkbox" data-key="${field.key}" data-kind="boolean" ${current ? 'checked' : ''} /><i></i><span>${current ? '已开启' : '已关闭'}</span></label>`;
  }
  if (field.type === 'union') {
    const options = (field.options || []).slice();
    if (current !== '' && !options.includes(String(current))) options.unshift(String(current));
    if (!options.length) options.push(String(current));
    return `<select data-key="${field.key}" data-kind="string">${options.map((opt) => `<option ${String(current) === String(opt) ? 'selected' : ''}>${escHtml(opt)}</option>`).join('')}</select>`;
  }
  if (field.type === 'number') {
    return `<input type="number" data-key="${field.key}" data-kind="number" value="${escHtml(current ?? field.default ?? 0)}" />`;
  }
  if (field.list) return listEditorHtml(field, current);
  if (field.objectList) return objectListHtml(field, current);
  if (field.objectFields?.length) {
    return `<div class="object-fields" data-object-fields="${field.key}" data-field-id="${registerField(field)}">${field.objectFields.map((sub) => `<div class="obj-field ${sub.long ? 'block' : ''}" data-obj-field="${sub.key}"><span>${escHtml(sub.label || sub.key)}</span><div class="obj-control">${objectControlHtml(sub, current?.[sub.key])}</div></div>`).join('')}</div>`;
  }
  if (field.json) {
    const val = field.type === 'array' && !Array.isArray(current) ? [] : (current || (field.type === 'array' ? [] : {}));
    return `<textarea rows="4" class="json-input" data-key="${field.key}" data-kind="json">${escHtml(JSON.stringify(val, null, 2))}</textarea>`;
  }
  if (field.sensitive) {
    return `<div class="secret-field">
      <input type="password" data-key="${field.key}" data-kind="string" value="${escHtml(current ?? field.default ?? '')}" autocomplete="off" />
      <button type="button" class="eye-btn" data-eye title="显示/隐藏" aria-label="显示或隐藏">${EYE_ICON}</button>
    </div>`;
  }
  if (field.long) {
    return `<textarea rows="8" data-key="${field.key}" data-kind="string">${escHtml(current ?? field.default ?? '')}</textarea>`;
  }
  return `<input type="text" data-key="${field.key}" data-kind="string" value="${escHtml(current ?? field.default ?? '')}" />`;
}

const EYE_ICON = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/></svg>';
const EYE_OFF_ICON = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-2.5 3.2M6.6 6.7A16.7 16.7 0 0 0 2 12s3.6 6 10 6c1.6 0 3-.4 4.3-1"/></svg>';

function groupFields(fields) {
  const groups = new Map();
  for (const field of fields) {
    const key = field.group || '插件配置';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(field);
  }
  return [...groups.entries()];
}

async function openPluginConfig(pkg) {
  activePlugin = pkg;
  $$('#pluginConfigNav [data-package]').forEach((btn) => btn.classList.toggle('active', btn.dataset.package === pkg));
  const form = $('#pluginConfigForm');
  if (!form) return;
  form.innerHTML = '<div class="schema-loading">读取插件配置…</div>';
  let info;
  try {
    info = await apiGet(`api/config/plugin?name=${encodeURIComponent(pkg)}`);
  } catch (error) {
    form.innerHTML = `<div class="schema-loading">读取失败：${escHtml(error.message || error)}</div>`;
    return;
  }
  if (!info.installed) {
    const npm = `https://www.npmjs.com/package/${pkg}`;
    form.innerHTML = `<div class="empty-install">
      <div class="empty-icon">+</div>
      <h2>${escHtml(info.title || pkg)} 未安装</h2>
      <p>${escHtml(pkg)}</p>
      <div class="install-actions"><button class="btn primary" data-install="${escHtml(pkg)}">一键安装</button>
      <a class="btn ghost" href="${escHtml(npm)}" target="_blank" rel="noreferrer">npm</a></div>
      <code class="install-code">npm i ${escHtml(pkg)}</code>
    </div>`;
    form.querySelector('[data-install]')?.addEventListener('click', (event) => installPackage(event.target.dataset.install));
    return;
  }
  const badges = `<span class="status ${info.configured ? 'ok' : 'warn'}">${info.configured ? '已启用' : '未启用'}</span>`;
  fieldRegistry.clear();
  fieldSeq = 0;
  const fieldHtml = groupFields(info.fields).map(([group, fields]) => `<div class="form-section"><h3>${escHtml(group)}</h3>`
    + fields.map((field) => {
      const wide = field.long || field.list || field.objectList;
      return `<div class="schema-field ${wide ? 'long' : ''}">
        <div class="schema-field-info">
          <div class="schema-field-title">${escHtml(field.label || field.key)}</div>
          ${field.description ? `<p class="schema-field-desc">${escHtml(field.description)}</p>` : ''}
          <code class="schema-field-key">${escHtml(field.key)}${field.foreign ? ' · 主插件' : ''}</code>
        </div>
        <div class="schema-field-control" data-plugin-field="${field.key}" data-field-id="${registerField(field)}">${fieldControl(field, info.values[field.key])}</div>
      </div>`;
    }).join('')
    + '</div>').join('');
  form.innerHTML = `<div class="form-head"><div><h2>${escHtml(info.title || info.name)}</h2><p>${escHtml(info.name)} · v${escHtml(info.version || '未知')}${info.instance ? ` · ${escHtml(info.instance)}` : ''}</p></div>${badges}</div>`
    + (pkg === '@nestim/koishi-plugin-qqgm-memory' ? '<div class="sync-note" id="memorySyncNote">记忆后端状态读取中…</div>' : '')
    + fieldHtml
    + `<div class="form-foot"><span>保存前会备份 koishi.yml；带「主插件」标记的字段写到主插件配置块</span><div><button class="btn primary" id="savePluginConfig">保存</button></div></div>`;
  form.querySelector('#savePluginConfig')?.addEventListener('click', () => savePluginConfig(info));
  form.querySelectorAll('[data-eye]').forEach((btn) => btn.addEventListener('click', () => {
    const input = btn.parentElement?.querySelector('input');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.innerHTML = show ? EYE_OFF_ICON : EYE_ICON;
  }));
  form.onclick = (event) => {
    const addRow = event.target.closest('[data-add-row]');
    if (addRow) {
      const editor = addRow.closest('.list-editor');
      const field = fieldRegistry.get(editor?.dataset.fieldId);
      if (editor && field) editor.querySelector('.list-rows').insertAdjacentHTML('beforeend', listRowHtml(field.scored));
      return;
    }
    const removeRow = event.target.closest('[data-remove-row]');
    if (removeRow) {
      const editor = removeRow.closest('.list-editor');
      removeRow.closest('.list-row')?.remove();
      if (editor && !editor.querySelector('.list-row')) {
        const field = fieldRegistry.get(editor.dataset.fieldId);
        editor.querySelector('.list-rows').innerHTML = listRowHtml(field ? field.scored : false);
      }
      return;
    }
    const addObject = event.target.closest('[data-add-object]');
    if (addObject) {
      const list = addObject.closest('[data-object-key]');
      const field = fieldRegistry.get(list?.dataset.fieldId);
      if (list && field) list.querySelector(':scope > .object-rows').insertAdjacentHTML('beforeend', objectRowHtml(field, {}));
      return;
    }
    const removeObject = event.target.closest('[data-remove-object]');
    if (removeObject) {
      removeObject.closest('[data-object-row]')?.remove();
      return;
    }
    const toggleObject = event.target.closest('[data-toggle-object]');
    if (toggleObject) {
      const body = toggleObject.closest('.object-card')?.querySelector('.object-card-body');
      if (!body) return;
      body.hidden = !body.hidden;
      toggleObject.textContent = body.hidden ? '▸' : '▾';
    }
  };
  form.onchange = (event) => {
    if (event.target.matches('.switch input')) {
      const text = event.target.parentElement?.querySelector('span');
      if (text) text.textContent = event.target.checked ? '已开启' : '已关闭';
    }
  };
  if (pkg === '@nestim/koishi-plugin-qqgm-memory') updateMemorySyncNote();
}

async function updateMemorySyncNote() {
  const note = $('#memorySyncNote');
  if (!note) return;
  try {
    const data = await apiGet('api/memory');
    const backend = data.backend === 'sqlite' ? 'SQLite' : 'MD';
    note.innerHTML = `主插件当前后端：<b>${backend}</b> · SQLite 里 ${data.sqliteTotal || 0} 条 · MD 识别 ${data.md?.total || 0} 条。`
      + (data.backend === 'sqlite' ? ' 当前由 SQLite 提供数据。' : ' 切到 SQLite 前先迁移并备份 MD。');
    note.classList.toggle('ok', data.backend === 'sqlite');
  } catch {
    note.textContent = '记忆后端状态读取失败';
  }
}

function collectSimpleValue(container, field) {
  if (!container) return undefined;
  if (field.type === 'boolean') {
    const checkbox = container.querySelector('input[type="checkbox"]');
    return checkbox ? !!checkbox.checked : undefined;
  }
  const input = container.querySelector('input, select, textarea');
  if (!input) return undefined;
  if (field.type === 'number') return input.value === '' ? undefined : Number(input.value);
  if (field.numericUnion) return input.value === '' ? undefined : Number(input.value);
  if (field.json) {
    try { return JSON.parse(input.value); }
    catch { throw new Error(`${field.label || field.key} 的 JSON 格式不对`); }
  }
  return input.value;
}

function collectObjectList(container, field) {
  if (!container) return [];
  const rows = [...container.querySelectorAll(':scope > .object-rows > [data-object-row]')];
  const result = [];
  for (const row of rows) {
    const item = {};
    const isCompact = row.classList.contains('kv-row');
    if (!isCompact && field.itemFields[0]) {
      const title = row.querySelector('.object-card-title');
      if (title) item[field.itemFields[0].key] = title.value;
    }
    const cells = isCompact
      ? [...row.querySelectorAll(':scope > [data-obj-field]')]
      : [...row.querySelectorAll(':scope > .object-card-body > [data-obj-field]')];
    for (const cell of cells) {
      const sub = field.itemFields.find((entry) => entry.key === cell.dataset.objField);
      if (!sub) continue;
      let value;
      if (sub.list) value = collectList(cell.querySelector('[data-list-key]'), sub);
      else if (sub.objectList) value = collectObjectList(cell.querySelector('[data-object-key]'), sub);
      else value = collectSimpleValue(cell, sub);
      if (value !== undefined) item[sub.key] = value;
    }
    if (Object.keys(item).length) result.push(item);
  }
  return result;
}

function collectObjectFields(container, field) {
  const item = {};
  for (const sub of field.objectFields || []) {
    const cell = container.querySelector(`:scope > [data-obj-field="${sub.key}"]`);
    if (!cell) continue;
    let value;
    if (sub.list) value = collectList(cell.querySelector('[data-list-key]'), sub);
    else if (sub.objectList) value = collectObjectList(cell.querySelector('[data-object-key]'), sub);
    else value = collectSimpleValue(cell, sub);
    if (value !== undefined) item[sub.key] = value;
  }
  return item;
}

function collectPluginValues(form, info) {
  const values = {};
  for (const field of info.fields) {
    const cell = form.querySelector(`[data-plugin-field="${field.key}"]`);
    if (!cell) continue;
    let value;
    if (field.list) value = collectList(cell.querySelector('[data-list-key]'), field);
    else if (field.objectList) value = collectObjectList(cell.querySelector('[data-object-key]'), field);
    else if (field.objectFields?.length) value = collectObjectFields(cell, field);
    else value = collectSimpleValue(cell, field);
    if (value !== undefined) values[field.key] = value;
  }
  return values;
}

async function savePluginConfig(info) {
  const form = $('#pluginConfigForm');
  let values;
  try {
    values = collectPluginValues(form, info);
  } catch (error) {
    showToast(String(error.message || error));
    return;
  }
  try {
    const data = await apiPost('api/config/plugin', { name: info.name, values });
    showToast(`已保存 ${data.keys.length} 项，重启 Koishi 后生效`);
    if (info.name === '@nestim/koishi-plugin-qqgm-memory') {
      updateMemorySyncNote();
      initMemoryData();
    }
    if (info.name === '@nestim/koishi-plugin-qqgm-webui' && Object.prototype.hasOwnProperty.call(values, 'token')) {
      showToast('令牌已保存：重启后请用新令牌访问当前地址');
    }
    refreshStatus();
  } catch (error) {
    showToast(`保存失败：${String(error.message || error)}`);
  }
}

// ---------------------------------------------------------------- 日志

const logState = { paused: false, level: 'all', lines: [], timer: null };

function levelClass(level) {
  const value = String(level || '').toLowerCase();
  if (value === 'warn') return 'warn';
  if (value === 'error') return 'error';
  if (value === 'success') return 'success';
  if (value === 'debug') return 'debug';
  return 'info';
}

function renderLogs() {
  const view = $('#logView');
  const meta = $('#logMeta');
  if (!view) return;
  const q = ($('#logSearch')?.value || '').trim().toLowerCase();
  const filtered = logState.lines.filter((line) => {
    if (logState.level !== 'all' && line.level !== logState.level) return false;
    if (q && !`${line.name} ${line.text}`.toLowerCase().includes(q)) return false;
    return true;
  });
  if (!filtered.length) {
    view.innerHTML = '<div class="log-empty">没有匹配的日志</div>';
  } else {
    const nearBottom = view.scrollHeight - view.scrollTop - view.clientHeight < 40;
    view.innerHTML = filtered.map((line) => `<div class="log-line">
      <time>${new Date(line.time).toLocaleTimeString('zh-CN', { hour12: false })}.${String(line.time % 1000).padStart(3, '0')}</time>
      <span class="lvl ${levelClass(line.level)}">${escHtml(String(line.level || 'info').toUpperCase())}</span>
      <span class="src">${escHtml(line.name || '-')}</span>
      <p>${escHtml(line.text || '')}</p>
    </div>`).join('');
    if (nearBottom) view.scrollTop = view.scrollHeight;
  }
  if (meta) {
    meta.textContent = `${filtered.length} / ${logState.lines.length} 条 · ${logState.paused ? '已暂停' : '自动刷新'}`;
  }
}

function renderLogPause() {
  const btn = $('#logPause');
  if (btn) btn.textContent = logState.paused ? '继续' : '暂停';
}

async function loadLogs(force = false) {
  if (!force && (logState.paused || !document.querySelector('#page-logs.active'))) return;
  try {
    const data = await apiGet('api/logs?lines=400');
    logState.lines = data.lines || [];
    renderLogs();
  } catch {
    const meta = $('#logMeta');
    if (meta) meta.textContent = '日志接口不可用';
  }
}

$('#logChips')?.addEventListener('click', (event) => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  $$('#logChips .chip').forEach((item) => item.classList.remove('active'));
  chip.classList.add('active');
  logState.level = chip.dataset.level || 'all';
  renderLogs();
});

$('#logPause')?.addEventListener('click', () => {
  logState.paused = !logState.paused;
  renderLogPause();
  if (!logState.paused) loadLogs(true);
  else renderLogs();
});

$('#logSearch')?.addEventListener('input', () => renderLogs());

setInterval(() => {
  if (!document.hidden && document.querySelector('#page-logs.active') && !logState.paused) loadLogs(true);
}, 3000);

// ---------------------------------------------------------------- 记忆库搜索与其它

const memorySearch = $('#memorySearch');
let memorySearchTimer = null;
if (memorySearch) {
  memorySearch.addEventListener('input', () => {
    clearTimeout(memorySearchTimer);
    memorySearchTimer = setTimeout(() => {
      memoryQuery.q = memorySearch.value.trim();
      loadMemory(true);
    }, 300);
  });
}

$('#memoryBackend')?.addEventListener('click', () => showToast('可在「附属配置 → qqgm-memory」里切换主插件后端'));

$('#refreshData')?.addEventListener('click', () => location.reload());

$('#exportSnapshot')?.addEventListener('click', async () => {
  try {
    const data = await apiGet('api/overview');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `qqgm-overview-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (error) {
    showToast(`导出失败：${String(error.message || error)}`);
  }
});

$('#refreshOverview')?.addEventListener('click', () => {
  initOverview();
  refreshStatus();
  loadTrend(Number($('#trendRange')?.value) || 7);
  showToast('已刷新');
});

// ---------------------------------------------------------------- 启动

initOverview().then(() => loadTrend(Number($('#trendRange')?.value) || 7));
initMemoryData();
initMainSchema();
initPluginConfig();
loadLogs();
