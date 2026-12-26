const titles = {
  overview: '总览',
  plugins: '插件',
  monitor: '监控',
  agent: '处置复盘',
  memory: '记忆库',
  database: '数据库',
  'group-config': '分群配置',
  'main-schema': '主插件配置',
  logs: '日志',
};

// 分群配置页：按后端 Schema 自动标记的 section 动态归类，不再用静态白名单隐藏新字段。
const GROUP_FUNCTION_SECTIONS = [
  { id: 'ai', title: 'AI 回复' },
  { id: 'words', title: '词库' },
  { id: 'moderation', title: '消息管控' },
  { id: 'join', title: '入群审核' },
  { id: 'blacklist', title: '黑名单' },
  { id: 'other', title: '其他' },
];
const GROUP_FUNCTION_IDS = new Set(GROUP_FUNCTION_SECTIONS.map((item) => item.id));
const LEGACY_GROUP_AI_KEYS = ['enableAiReply', 'aiMessageThreshold', 'aiRandomReplyProbability', 'aiPseudoRandom', 'aiPseudoRandomStep', 'aiMinReplyIntervalSeconds', 'aiCooldownNotice'];
let groupConfig = null;
const agentState = { days: 7, status: '', groupId: '', undoTargetId: '' };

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
  if (typeof page === 'string' && page.startsWith('dyn:')) {
    openDynamicPage(page.slice(4));
    return;
  }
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
  if (page === 'database') initDatabaseData();
  if (page === 'monitor') initMonitor();
  if (page === 'agent') loadAgentDecisions();
  if (page === 'main-schema' && mainSchema) openMainGroup(activeMainGroup || 0);
  if (page === 'group-config') initGroupConfig();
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
    const cost = Number(calls.cost) || 0;
    const promptTokens = Number(calls.prompt) || 0;
    const completionTokens = Number(calls.completion) || 0;
    if (cards[3]) cards[3].textContent = cost > 0 ? `¥${cost.toFixed(2)}` : '—';
    const hint = $('#overviewCostHint');
    if (hint) hint.textContent = cost > 0 ? '按 token' : '待计价';
    const costFoot = $('#overviewCostFoot');
    if (costFoot) {
      const tokenText = `入 ${(promptTokens / 1000).toFixed(1)}k / 出 ${(completionTokens / 1000).toFixed(1)}k`;
      const balanceText = data.monitor.balance
        ? ` · 余额 ¥${Number(data.monitor.balance.total || 0).toFixed(2)}`
        : '';
      costFoot.textContent = `${tokenText} · ${cost > 0 ? '按单价估算' : '成本未配置'}${balanceText}`;
    }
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

function localDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function fmtCost(value, digits = 4) {
  const n = Number(value) || 0;
  if (n <= 0) return '¥0.00';
  if (n >= 1) return `¥${n.toFixed(2)}`;
  if (n >= 0.01) return `¥${n.toFixed(3)}`;
  return `¥${n.toFixed(digits)}`;
}

function renderTrendChart(svg, axis, sub, legend, tooltip, data, fallbackDays) {
  const points = Array.isArray(data?.points) ? data.points : [];
  if (!svg) return;
  if (!points.length) {
    svg.innerHTML = '<text x="360" y="110" text-anchor="middle" class="axis-label">暂无趋势数据</text>';
    if (axis) { axis.innerHTML = ''; axis.hidden = true; }
    return;
  }
  const hasCost = Boolean(data?.hasCost) || points.some((p) => Number(p.cost) > 0);
  const W = 720;
  const H = 220;
  const padL = 28;
  const padR = 28;
  const top = 22;
  const bottom = 30;
  const plotW = W - padL - padR;
  const maxCalls = Math.max(1, ...points.map((p) => Number(p.calls) || 0));
  const maxTokens = Math.max(1, ...points.map((p) => Number(p.tokens) || 0));
  const maxCost = Math.max(0.0001, ...points.map((p) => Number(p.cost) || 0));
  const xOf = (i) => (points.length === 1 ? W / 2 : padL + (i * plotW) / (points.length - 1));
  const yOf = (value, max) => H - bottom - (value / max) * (H - top - bottom);
  const callPts = points.map((p, i) => ({ x: xOf(i), y: yOf(Number(p.calls) || 0, maxCalls) }));
  const tokenPts = points.map((p, i) => ({ x: xOf(i), y: yOf(Number(p.tokens) || 0, maxTokens) }));
  const costPts = hasCost ? points.map((p, i) => ({ x: xOf(i), y: yOf(Number(p.cost) || 0, maxCost) })) : [];
  const baseY = H - bottom;
  const callD = points.length === 1 ? '' : smoothPath(callPts);
  const areaD = points.length === 1
    ? ''
    : `${callD} L${callPts[callPts.length - 1].x.toFixed(1)} ${baseY} L${callPts[0].x.toFixed(1)} ${baseY} Z`;

  const step = points.length <= 8 ? 1 : Math.ceil(points.length / 7);
  const tickIndices = [];
  for (let i = 0; i < points.length; i += 1) {
    if (i === 0 || i === points.length - 1 || i % step === 0) {
      if (tickIndices.length && i === points.length - 1 && i - tickIndices[tickIndices.length - 1] < Math.max(1, Math.floor(step / 2))) {
        tickIndices[tickIndices.length - 1] = i;
      } else {
        tickIndices.push(i);
      }
    }
  }
  const guides = tickIndices.map((i) => `<line class="guide-line" x1="${xOf(i).toFixed(1)}" y1="${top}" x2="${xOf(i).toFixed(1)}" y2="${baseY}"/>`).join('');
  const labels = tickIndices.map((i) => `<text class="axis-label" x="${xOf(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${escHtml(points[i].label || String(points[i].date || '').slice(5))}</text>`).join('');

  const showAllDots = points.length <= 14;
  const callDots = (showAllDots ? callPts : callPts.filter((_, i) => tickIndices.includes(i)))
    .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3"/>`).join('');
  const costDots = hasCost
    ? (showAllDots ? costPts : costPts.filter((_, i) => tickIndices.includes(i)))
      .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6"/>`).join('')
    : '';
  const hitDots = points.map((p, i) => {
    const cx = xOf(i).toFixed(1);
    const cy = callPts[i].y.toFixed(1);
    const tokK = ((Number(p.tokens) || 0) / 1000).toFixed(1);
    const costStr = fmtCost(p.cost);
    const tipText = `${p.date} · 调用 ${p.calls} 次 · Token ${tokK}k · ${costStr}`;
    return `<circle class="hit-dot" cx="${cx}" cy="${cy}" r="11" data-idx="${i}"><title>${escHtml(tipText)}</title></circle>`;
  }).join('');

  const gradId = `g_${svg.id || 'trend'}`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.removeAttribute('preserveAspectRatio');
  svg.innerHTML = `<defs><linearGradient id="${gradId}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#5b8def" stop-opacity=".22"/><stop offset="1" stop-color="#5b8def" stop-opacity="0"/></linearGradient></defs>
    <g class="grid-lines"><line x1="${padL}" y1="36" x2="${W - padR}" y2="36"/><line x1="${padL}" y1="88" x2="${W - padR}" y2="88"/><line x1="${padL}" y1="140" x2="${W - padR}" y2="140"/><line x1="${padL}" y1="${baseY}" x2="${W - padR}" y2="${baseY}"/></g>
    <g class="guides">${guides}</g>
    ${areaD ? `<path class="area" style="fill:url(#${gradId})" d="${areaD}"/>` : ''}
    ${callD ? `<path class="line blue" d="${callD}"/>` : ''}
    ${points.length > 1 ? `<path class="line cyan dashed" d="${smoothPath(tokenPts)}"/>` : ''}
    ${hasCost && points.length > 1 ? `<path class="line amber" d="${smoothPath(costPts)}"/>` : ''}
    <g class="dots">${callDots}</g>
    ${costDots ? `<g class="dots amber">${costDots}</g>` : ''}
    <g class="axis-labels">${labels}</g>
    <g class="hit-layer">${hitDots}</g>`;

  if (axis) {
    axis.innerHTML = '';
    axis.hidden = true;
  }
  if (legend) {
    legend.innerHTML = `<span><i class="dot blue"></i>调用</span><span><i class="dot cyan"></i>token</span>${hasCost ? '<span><i class="dot amber"></i>金额 (¥)</span>' : ''}`;
  }
  if (sub) {
    const startDate = data?.startDate || points[0]?.date || '';
    const endDate = data?.endDate || points[points.length - 1]?.date || '';
    const span = Number(data?.days) || fallbackDays || points.length;
    sub.textContent = `${startDate && endDate ? `${startDate} 至 ${endDate}` : `最近 ${span} 天`} · ${span} 天 · 调用 / token${hasCost ? ' / 金额' : ''}`;
  }
  if (tooltip) {
    tooltip.hidden = true;
    svg.querySelectorAll('.hit-dot').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        const idx = Number(el.getAttribute('data-idx'));
        const p = points[idx];
        if (!p) return;
        const pctX = (xOf(idx) / W) * 100;
        const pctY = (callPts[idx].y / H) * 100;
        const tokK = ((Number(p.tokens) || 0) / 1000).toFixed(1);
        const pK = ((Number(p.prompt_tokens) || 0) / 1000).toFixed(1);
        const cK = ((Number(p.completion_tokens) || 0) / 1000).toFixed(1);
        const cacheK = ((Number(p.cache_tokens) || 0) / 1000).toFixed(1);
        tooltip.innerHTML = `<b>${escHtml(p.date)}</b><br/>调用 ${Number(p.calls) || 0} 次 · Token ${tokK}k（入 ${pK}k / 出 ${cK}k / 缓 ${cacheK}k）${hasCost ? `<br/>费用 ${escHtml(fmtCost(p.cost))}` : ''}`;
        tooltip.style.left = `${Math.max(14, Math.min(86, pctX))}%`;
        tooltip.style.top = `${Math.max(18, pctY)}%`;
        tooltip.hidden = false;
      });
      el.addEventListener('mouseleave', () => { tooltip.hidden = true; });
    });
  }
}

function renderTrend(data, days) {
  const payload = Array.isArray(data) ? { points: data, days } : data;
  renderTrendChart($('#trendChart'), $('#trendAxis'), $('#trendSub'), $('#trendLegend'), $('#trendTooltip'), payload, days);
}

let trendToken = 0;
async function loadTrend(days) {
  const mine = ++trendToken;
  try {
    const data = await apiGet(`api/monitor/trend?days=${days}`);
    if (mine !== trendToken) return;
    if (!data || !data.installed || !data.points?.length) return;
    renderTrend(data, Number(data.days) || days);
  } catch { /* 保留当前曲线 */ }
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

const monitorState = {
  days: 1,
  startDate: '',
  endDate: '',
  custom: false,
  groupId: '',
};

function syncMonitorDateInputs(startDate, endDate) {
  const startEl = $('#monitorStartDate');
  const endEl = $('#monitorEndDate');
  if (startEl && startDate) startEl.value = startDate;
  if (endEl && endDate) endEl.value = endDate;
}

function renderMonitor(data, days) {
  const calls = data.calls || {};
  const total = Number(calls.calls) || 0;
  const fail = Number(calls.fail) || 0;
  const promptTokens = Number(calls.prompt) || 0;
  const completionTokens = Number(calls.completion) || 0;
  const cacheTokens = Number(calls.cache) || 0;
  const tokens = promptTokens + completionTokens;
  const activeGroup = String(data.groupId || '').trim();
  const rangeInfo = data.range || null;
  if (rangeInfo?.startDate && rangeInfo?.endDate) {
    syncMonitorDateInputs(rangeInfo.startDate, rangeInfo.endDate);
  }
  const rangeText = rangeInfo?.custom
    ? (rangeInfo.startDate === rangeInfo.endDate ? rangeInfo.startDate : `${rangeInfo.startDate} ~ ${rangeInfo.endDate}`)
    : (days === 1 ? '今日' : `最近 ${days} 天`);
  const label = `${rangeText}${activeGroup ? ` · 群 ${activeGroup}` : ''}`;
  const rangeLabel = $('#monitorRangeLabel');
  if (rangeLabel) rangeLabel.textContent = label;
  const callsEl = $('#monitorCalls');
  if (callsEl) callsEl.textContent = String(total);
  const tokensEl = $('#monitorTokens');
  if (tokensEl) tokensEl.textContent = `Token ${(tokens / 1000).toFixed(1)}k · ${calls.cost > 0 ? `成本 ${fmtCost(calls.cost)}` : '成本未配置'}`;
  const rate = total ? ((fail / total) * 100).toFixed(1) : '0.0';
  const rateEl = $('#monitorFailRate');
  if (rateEl) rateEl.textContent = `${rate}%`;
  const failEl = $('#monitorFail');
  if (failEl) failEl.innerHTML = `${fail} <small>次</small>`;
  const failFoot = $('#monitorFailFoot');
  if (failFoot) failFoot.textContent = `解析 ${calls.parse_fail || 0} · 超时 ${calls.timeout || 0} · 其他 ${Math.max(0, fail - (calls.parse_fail || 0) - (calls.timeout || 0))}`;

  const cachePctNum = promptTokens > 0 ? Math.min(100, (cacheTokens / promptTokens) * 100) : 0;
  const cacheRateEl = $('#monitorCacheRate');
  if (cacheRateEl) cacheRateEl.innerHTML = `${cachePctNum.toFixed(1)}<small>%</small>`;
  const cacheFootEl = $('#monitorCacheFoot');
  if (cacheFootEl) cacheFootEl.textContent = `命中 ${(cacheTokens / 1000).toFixed(1)}k / 输入 ${(promptTokens / 1000).toFixed(1)}k`;
  const cacheBarEl = $('#monitorCacheBar');
  if (cacheBarEl) cacheBarEl.style.width = `${cachePctNum.toFixed(1)}%`;
  const cacheHintEl = $('#monitorCacheHint');
  if (cacheHintEl) cacheHintEl.textContent = activeGroup ? `群 ${activeGroup}` : '全群均值';

  const costEl = $('#monitorCost');
  if (costEl) costEl.textContent = calls.cost > 0 ? fmtCost(calls.cost) : '—';
  const balanceEl = $('#monitorBalance');
  if (balanceEl) {
    const tokenText = `入 ${(promptTokens / 1000).toFixed(1)}k / 出 ${(completionTokens / 1000).toFixed(1)}k`;
    const balanceText = data.balance
      ? `余额 ${data.balance.currency === 'CNY' || !data.balance.currency ? '¥' : ''}${Number(data.balance.total || 0).toFixed(2)}`
      : '余额未识别';
    balanceEl.textContent = `${tokenText} · ${balanceText}`;
  }

  const dailyRows = Array.isArray(data.dailyBreakdown) ? data.dailyBreakdown : [];
  const dailyCount = $('#monitorDailyCount');
  if (dailyCount) dailyCount.textContent = `${dailyRows.length} 天`;
  const dailySub = $('#monitorDailySub');
  if (dailySub) dailySub.textContent = `${rangeText}${activeGroup ? ` · 群 ${activeGroup}` : ''} · 每日费用与 Token 汇总`;
  const dailyBody = $('#monitorDailyBody');
  if (dailyBody) {
    dailyBody.innerHTML = dailyRows.length ? dailyRows.map((row) => {
      const pTok = Number(row.prompt_tokens) || 0;
      const cTok = Number(row.completion_tokens) || 0;
      const cacheTok = Number(row.cache_tokens) || 0;
      const rTok = Number(row.reasoning_tokens) || 0;
      const hitPct = pTok > 0 ? `${Math.min(100, (cacheTok / pTok) * 100).toFixed(1)}%` : '0.0%';
      return `<tr><td><code>${escHtml(row.day)}</code></td><td>${Number(row.calls) || 0}</td><td>${(pTok / 1000).toFixed(1)}k</td><td>${(cTok / 1000).toFixed(1)}k</td><td>${(cacheTok / 1000).toFixed(1)}k <small class="muted">(${hitPct})</small></td><td>${(rTok / 1000).toFixed(1)}k</td><td><b>${escHtml(fmtCost(row.cost))}</b></td></tr>`;
    }).join('') : '<tr><td colspan="7">所选日期范围暂无数据</td></tr>';
  }

  const groups = data.groups || [];
  const groupSelect = $('#monitorGroup');
  if (groupSelect) {
    const options = ['<option value="">全部群</option>'];
    const seen = new Set();
    for (const g of groups) {
      const gid = String(g.group_id || '').trim();
      if (!gid || seen.has(gid)) continue;
      seen.add(gid);
      options.push(`<option value="${escHtml(gid)}">群 ${escHtml(gid)} (${g.calls}次)</option>`);
    }
    if (activeGroup && !seen.has(activeGroup)) {
      options.push(`<option value="${escHtml(activeGroup)}">群 ${escHtml(activeGroup)}</option>`);
    }
    groupSelect.innerHTML = options.join('');
    groupSelect.value = activeGroup;
  }

  const groupBody = $('#monitorGroups');
  if (groupBody) {
    groupBody.innerHTML = groups.length ? groups.map((group) => {
      const gid = String(group.group_id || '');
      const groupFail = Number(group.fail) || 0;
      const groupCalls = Number(group.calls) || 0;
      const groupRate = groupCalls ? ((groupFail / groupCalls) * 100).toFixed(1) : '0.0';
      const gPrompt = Number(group.prompt_tokens) || 0;
      const gCache = Number(group.cache_tokens) || 0;
      const gCachePct = gPrompt > 0 ? Math.min(100, (gCache / gPrompt) * 100) : 0;
      const cacheCls = gCachePct >= 40 ? 'ok' : (gCachePct > 0 ? 'warn' : '');
      const selectedStyle = activeGroup && activeGroup === gid ? ' style="background:rgba(91,141,239,.10);cursor:pointer"' : ' style="cursor:pointer"';
      return `<tr data-monitor-group="${escHtml(gid)}"${selectedStyle}><td><code>${escHtml(gid)}</code></td><td>${groupCalls}</td><td>${groupFail}</td><td><span class="status ${groupFail ? 'fail' : 'ok'}">${groupRate}%</span></td><td><span class="status ${cacheCls}" title="命中 ${(gCache / 1000).toFixed(1)}k / 输入 ${(gPrompt / 1000).toFixed(1)}k">${gCachePct.toFixed(1)}%</span></td><td>${((Number(group.tokens) || 0) / 1000).toFixed(1)}k</td></tr>`;
    }).join('') : '<tr><td colspan="6">暂无数据</td></tr>';
    groupBody.querySelectorAll('tr[data-monitor-group]').forEach((row) => {
      row.addEventListener('click', () => {
        const gid = row.getAttribute('data-monitor-group') || '';
        const next = activeGroup === gid ? '' : gid;
        if (groupSelect) groupSelect.value = next;
        initMonitor(monitorState.custom ? undefined : monitorState.days, next, monitorState.custom ? { startDate: monitorState.startDate, endDate: monitorState.endDate } : null);
      });
    });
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
      const source = call.kind === 'private' ? '私聊' : call.kind === 'memory' ? '记忆' : call.kind === 'idle' ? '主动话题' : call.kind === 'moderation' ? 'AI管控' : `群 ${call.group_id || '-'}`;
      const status = call.status === 'ok'
        ? '<span class="status ok">成功</span>'
        : `<span class="status fail">${escHtml(ERROR_TEXT[call.error_kind] || call.error_kind || '失败')}</span>`;
      const text = `${source} ${call.model || ''} ${call.status}`;
      const pTok = Number(call.prompt_tokens) || 0;
      const cTok = Number(call.cache_tokens) || 0;
      const cacheTag = pTok > 0 && cTok > 0 ? ` <small class="muted">(缓存 ${Math.round(Math.min(100, (cTok / pTok) * 100))}%)</small>` : '';
      return `<tr data-search="${escHtml(text.toLowerCase())}"><td>${new Date(call.started_at).toLocaleTimeString('zh-CN', { hour12: false })}</td><td><code>${escHtml(String(call.trace_id || '').slice(-8))}</code></td><td>${escHtml(source)}</td><td>${escHtml(call.model || '-')}</td><td>${(pTok / 1000).toFixed(1)}k${cacheTag} / ${call.completion_tokens || 0}</td><td>${fmtDuration(call.model_ms)}</td><td>${status}</td></tr>`;
    }).join('') : '<tr><td colspan="7">暂无数据</td></tr>';
  }

  const mods = data.moderations || [];
  const modCount = $('#monitorModCount');
  if (modCount) modCount.textContent = `${mods.length} 条`;
  const modBody = $('#monitorModerations');
  if (modBody) {
    const ACTION_TEXT = {
      warn: '警告',
      delete: '撤回',
      mute: '禁言',
      kick: '踢人',
      propose_kick: '提议踢人',
      none: '放行',
    };
    const STATUS_TEXT = {
      executed: ['ok', '已执行'],
      dry_run: ['warn', '演练'],
      pending_approval: ['warn', '待审批'],
      approved: ['ok', '已批准'],
      rejected: ['fail', '已驳回'],
      expired: ['fail', '已过期'],
      failed: ['fail', '失败'],
    };
    modBody.innerHTML = mods.length ? mods.map((item) => {
      const time = new Date(item.at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
      const src = `${item.source === 'ai' ? 'AI' : '规则'}${item.dry_run ? '·演练' : ''}`;
      const actBase = ACTION_TEXT[item.action] || item.action || '-';
      const actExtra = [
        item.deleted && item.action !== 'delete' ? '+撤回' : '',
        item.duration_min ? `${item.duration_min}分钟` : '',
        item.ticket_id ? `#${item.ticket_id}` : '',
      ].filter(Boolean).join(' ');
      const [cls, stLabel] = STATUS_TEXT[item.status] || ['ok', item.status || '-'];
      const stText = item.approver_id ? `${stLabel}(${item.approver_id})` : stLabel;
      return `<tr><td>${escHtml(time)}</td><td>${escHtml(item.group_id || '-')}</td><td>${escHtml(item.user_name || item.user_id || '-')}</td><td>${escHtml(src)}</td><td>${escHtml(actExtra ? `${actBase} ${actExtra}` : actBase)}</td><td><span class="status ${cls}">${escHtml(stText)}</span></td><td>${escHtml(item.reason || '-')}</td></tr>`;
    }).join('') : '<tr><td colspan="7">暂无记录</td></tr>';
  }
}

async function initMonitor(days, groupId, customRange) {
  let range = days;
  let gid = groupId !== undefined ? String(groupId || '').trim() : String($('#monitorGroup')?.value || monitorState.groupId || '').trim();
  let useCustom = monitorState.custom;
  let startDate = monitorState.startDate;
  let endDate = monitorState.endDate;

  if (customRange && (customRange.startDate || customRange.endDate)) {
    useCustom = true;
    startDate = customRange.startDate || customRange.endDate;
    endDate = customRange.endDate || customRange.startDate;
  } else if (days != null) {
    useCustom = false;
    range = Number(days) || 1;
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (range - 1));
    startDate = localDateStr(start);
    endDate = localDateStr(end);
  } else if (!useCustom) {
    range = Number($('#monitorRange')?.value) || monitorState.days || 1;
  }

  monitorState.groupId = gid;
  monitorState.custom = useCustom;
  monitorState.startDate = startDate;
  monitorState.endDate = endDate;
  if (!useCustom && range) monitorState.days = range;

  const qs = new URLSearchParams();
  if (useCustom && startDate && endDate) {
    qs.set('startDate', startDate);
    qs.set('endDate', endDate);
  } else {
    qs.set('days', String(range || 1));
  }
  if (gid) qs.set('groupId', gid);

  const trendQs = new URLSearchParams(qs.toString());
  if (!useCustom && (Number(range) || 1) === 1) {
    trendQs.set('days', '7');
  }

  try {
    const [data, trend] = await Promise.all([
      apiGet(`api/monitor?${qs.toString()}`),
      apiGet(`api/monitor/trend?${trendQs.toString()}`).catch(() => null),
    ]);
    if (!data || !data.installed) {
      showToast('安装并启用 qqgm-monitor 后才有数据');
      return;
    }
    renderMonitor(data, Number(data.days) || range || 1);
    if (trend && trend.installed) {
      renderTrendChart(
        $('#monitorTrendChart'),
        $('#monitorTrendAxis'),
        $('#monitorTrendSub'),
        $('#monitorTrendLegend'),
        $('#monitorTrendTooltip'),
        trend,
        Number(trend.days) || 7,
      );
    }
  } catch (error) {
    showToast(`监控数据读取失败：${String(error.message || error)}`);
  }
}

$('#monitorRange')?.addEventListener('change', (event) => {
  initMonitor(Number(event.target.value) || 1, undefined, null);
});
$('#monitorGroup')?.addEventListener('change', (event) => {
  if (monitorState.custom) {
    initMonitor(undefined, event.target.value, { startDate: monitorState.startDate, endDate: monitorState.endDate });
  } else {
    initMonitor(Number($('#monitorRange')?.value) || monitorState.days || 1, event.target.value);
  }
});

function applyMonitorCustomDates() {
  const startDate = String($('#monitorStartDate')?.value || '').trim();
  const endDate = String($('#monitorEndDate')?.value || '').trim();
  if (!startDate && !endDate) {
    showToast('请先选择开始或结束日期');
    return;
  }
  initMonitor(undefined, undefined, { startDate: startDate || endDate, endDate: endDate || startDate });
}

$('#monitorApplyDates')?.addEventListener('click', applyMonitorCustomDates);
$('#monitorStartDate')?.addEventListener('change', applyMonitorCustomDates);
$('#monitorEndDate')?.addEventListener('change', applyMonitorCustomDates);

$('#monitorSearch')?.addEventListener('input', (event) => {
  const q = String(event.target.value || '').trim().toLowerCase();
  $$('#monitorRecent tr').forEach((row) => {
    if (!row.dataset.search) return;
    row.style.display = !q || row.dataset.search.includes(q) ? '' : 'none';
  });
});

async function downloadMonitorCsv(options = {}) {
  const qs = new URLSearchParams({ format: 'csv' });
  const groupId = String($('#monitorGroup')?.value || monitorState.groupId || '').trim();
  if (groupId) qs.set('groupId', groupId);
  let label = '';
  let filename = '';
  if (options.startDate || options.endDate) {
    const start = options.startDate || options.endDate;
    const end = options.endDate || options.startDate;
    qs.set('startDate', start);
    qs.set('endDate', end);
    label = start === end ? start : `${start} 至 ${end}`;
    filename = `qqgm-monitor-${start}_${end}${groupId ? `-${groupId}` : ''}.csv`;
  } else {
    const days = Number(options.days) || 7;
    qs.set('days', String(days));
    label = days === 1 ? '今日' : `最近 ${days} 天`;
    filename = `qqgm-monitor-${days}d-${localDateStr()}${groupId ? `-${groupId}` : ''}.csv`;
  }
  const res = await fetch(apiPath(`api/monitor/export?${qs.toString()}`), { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(`已导出 ${label} 监控数据`);
}

$('#monitorExport1')?.addEventListener('click', () => {
  downloadMonitorCsv({ days: 1 }).catch((error) => showToast(`导出失败：${String(error.message || error)}`));
});

$('#monitorExport7')?.addEventListener('click', () => {
  downloadMonitorCsv({ days: 7 }).catch((error) => showToast(`导出失败：${String(error.message || error)}`));
});

$('#monitorExport30')?.addEventListener('click', () => {
  downloadMonitorCsv({ days: 30 }).catch((error) => showToast(`导出失败：${String(error.message || error)}`));
});

$('#monitorExportCustom')?.addEventListener('click', () => {
  const startDate = String($('#monitorStartDate')?.value || '').trim();
  const endDate = String($('#monitorEndDate')?.value || '').trim();
  if (!startDate && !endDate) {
    showToast('请先在日历中选择开始或结束日期');
    return;
  }
  downloadMonitorCsv({ startDate: startDate || endDate, endDate: endDate || startDate })
    .catch((error) => showToast(`导出失败：${String(error.message || error)}`));
});

// ---------------------------------------------------------------- 记忆库

let memoryItems = [];
let memoryState = null;
const memoryQuery = { scope: '', category: '', q: '', page: 1, pageSize: 10 };

function renderMemoryList(items) {
  memoryItems = items || [];
  const list = $('#memoryList');
  if (!list) return;
  if (!memoryItems.length) {
    const filtered = memoryQuery.scope || memoryQuery.category;
    const title = memoryQuery.q ? '无搜索结果' : (filtered ? '无' : '没有记忆');
    const desc = memoryQuery.q
      ? '换个关键词试试。'
      : (filtered ? '当前范围下没有这个分类的记忆。' : '这个范围还没有记忆。');
    list.innerHTML = `<div class="memory-empty"><b>${title}</b><p>${desc}</p></div>`;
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
  const size = Number(data.pageSize) || 10;
  pager.innerHTML = `<div class="pager-info">共 <b>${data.matched || 0}</b> 条 · <b>${page}</b> / ${pages} 页</div>
    <div class="pager-actions">
      <select class="select tiny" id="memoryPageSize">${[10, 20, 50, 100].map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n} 条/页</option>`).join('')}</select>
      <button class="btn ghost small" data-memory-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
      <button class="btn ghost small" data-memory-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>下一页</button>
    </div>`;
}

function renderMemorySidebar(data) {
  const scopes = $('#memoryScopes');
  if (!scopes) return;
  const activeScope = memoryQuery.scope === 'global' ? 'global:' : memoryQuery.scope;
  const globalItem = (data.scopes || []).find((item) => item.scope_kind === 'global');
  const groups = (data.scopes || []).filter((item) => item.scope_kind !== 'global');
  const buttons = [
    `<div class="scope-global-box" title="旧版 Memory.md 迁移的未归属记忆；主插件当前不会自动读取"><button class="scope ${activeScope === 'global:' ? 'active' : ''} ${globalItem && globalItem.n ? '' : 'zero'}" data-scope="global:"><span>全局记忆</span><b>${globalItem ? globalItem.n : 0}</b></button></div>`,
    `<h3>群号</h3><button class="scope ${!activeScope ? 'active' : ''}" data-scope=""><span>总计</span><b>${data.scopePoolTotal || 0}</b></button>`,
  ];
  for (const item of groups) {
    const key = `${item.scope_kind}:${item.scope_id || ''}`;
    const label = item.scope_kind === 'group' ? `群 ${item.scope_id}` : `私聊 ${item.scope_id}`;
    buttons.push(`<button class="scope ${activeScope === key ? 'active' : ''} ${item.n ? '' : 'zero'}" data-scope="${key}"><span>${label}</span><b>${item.n}</b></button>`);
  }
  scopes.innerHTML = buttons.join('');
}

function renderMemoryFilters(data) {
  const box = $('#memoryFilters');
  if (!box) return;
  const activeCategory = memoryQuery.category;
  const chips = [`<button class="filter-chip ${!activeCategory ? 'active' : ''}" data-category="">全部 <b>${data.scopeTotal || 0}</b></button>`];
  for (const item of data.categories || []) {
    const category = item.category || '未分类';
    chips.push(`<button class="filter-chip ${activeCategory === category ? 'active' : ''} ${item.n ? '' : 'zero'}" data-category="${escHtml(category)}">${escHtml(category)} <b>${item.n}</b></button>`);
  }
  box.innerHTML = `<span class="filter-label">筛选记忆：</span>${chips.join('')}`;
}

function renderMemoryHeader(data) {
  const badge = $('.nav-badge');
  if (badge) badge.textContent = String(data.total || 0);
  const unified = data.backend === 'qqgm-sqlite';
  const headP = $('#page-memory .page-head p');
  if (headP) {
    headP.textContent = unified
      ? `当前统一数据库 · ${data.total || 0} 条；记忆/黑名单/词库共用`
      : (data.useSqlite
        ? `当前 SQLite · ${data.total || 0} 条；切换前备份 koishi.yml`
        : (data.md?.total
          ? `当前 MD · 识别到 ${data.md.total} 条旧记忆，可迁移到 SQLite`
          : '当前 MD · 没有识别到旧记忆文件'));
  }
  const pill = $('#memoryBackendPill');
  if (pill) {
    pill.textContent = unified
      ? `当前：统一数据库 · ${data.total || 0} 条`
      : (data.useSqlite ? `当前：SQLite · ${data.total || 0} 条` : `当前：MD · ${data.total || 0} 条`);
    pill.classList.toggle('sqlite', !!data.useSqlite);
  }
  const migrateBtn = $('#migrateMemory');
  const switchSqliteBtn = $('#switchSqlite');
  const switchBtn = $('#switchMd');
  if (migrateBtn) migrateBtn.hidden = unified || !(data.md?.total > 0);
  if (switchSqliteBtn) switchSqliteBtn.hidden = unified || !(data.backend === 'md' && (data.sqliteTotal || 0) > 0);
  if (switchBtn) switchBtn.hidden = unified || data.backend !== 'sqlite';
  const note = $('#memoryBackend');
  if (note) {
    note.innerHTML = unified
      ? '当前由 qqgm-sqlite 提供记忆数据；黑名单和词库也已接入。修改前会备份 <code>koishi.yml</code>。'
      : (data.useSqlite
        ? '当前使用 SQLite；修改前会备份 <code>koishi.yml</code>，旧 MD 文件保留可回滚。'
        : (data.md?.total
          ? `当前使用 MD，识别到 ${data.md.total} 条旧记忆、${data.md.files?.length || 0} 个文件。先点“迁移 MD → SQLite”导入，再点“切换到 SQLite”；迁移不会自动切换。`
          : '默认使用 MD；没有识别到旧记忆文件。'));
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
    renderMemoryFilters(data);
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
  const btn = event.target.closest('[data-scope]');
  if (!btn) return;
  // 切群号时保留当前标签，在某个群的记忆库内部继续筛选
  filterMemory(btn.dataset.scope || '', memoryQuery.category).catch(() => {});
});

$('#memoryFilters')?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-category]');
  if (!btn) return;
  // 切标签时保留当前群号，不会跳回总计
  filterMemory(memoryQuery.scope, btn.dataset.category || '').catch(() => {});
});

$('#memoryPager')?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-memory-page]');
  if (!button || button.disabled) return;
  memoryQuery.page = Number(button.dataset.memoryPage) || 1;
  loadMemory();
});

$('#memoryPager')?.addEventListener('change', (event) => {
  if (event.target.id !== 'memoryPageSize') return;
  memoryQuery.pageSize = Number(event.target.value) || 10;
  loadMemory(true);
});

function memoryScopeLabel(item) {
  if (item.scope_kind === 'group') return `群 ${item.scope_id}`;
  if (item.scope_kind === 'private') return `私聊 ${item.scope_id}`;
  return '全局记忆';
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

// ---------------------------------------------------------------- 数据库（只读查询）

const DB_KIND_LABELS = { blacklist: '黑名单', banned: '违禁词', strong: '强违禁词', whitelist: '白名单' };
const databaseQuery = { kind: 'blacklist', scope: '', q: '', page: 1, pageSize: 10 };
let databaseState = null;

function renderDatabaseScopes(data) {
  const box = $('#databaseScopes');
  if (!box) return;
  const active = databaseQuery.scope;
  const buttons = [`<h3>群号</h3><button class="scope ${!active ? 'active' : ''}" data-scope=""><span>总计</span><b>${data.total || 0}</b></button>`];
  if (databaseQuery.kind !== 'blacklist') {
    buttons.push(`<button class="scope ${active === 'global' ? 'active' : ''} ${data.globalCount ? '' : 'zero'}" data-scope="global"><span>全局</span><b>${data.globalCount || 0}</b></button>`);
  }
  for (const group of data.groups || []) {
    const key = `group:${group.id}`;
    buttons.push(`<button class="scope ${active === key ? 'active' : ''} ${group.n ? '' : 'zero'}" data-scope="${key}"><span>群 ${group.id}</span><b>${group.n}</b></button>`);
  }
  box.innerHTML = buttons.join('');
}

function renderDatabaseKinds(data) {
  const box = $('#databaseKinds');
  if (!box) return;
  const chips = Object.entries(DB_KIND_LABELS).map(([kind, label]) => {
    const count = data.kindCounts?.[kind] || 0;
    return `<button class="filter-chip ${databaseQuery.kind === kind ? 'active' : ''} ${count ? '' : 'zero'}" data-kind="${kind}">${label} <b>${count}</b></button>`;
  });
  box.innerHTML = `<span class="filter-label">筛选类型：</span>${chips.join('')}`;
}

function renderDatabaseList(data) {
  const list = $('#databaseList');
  if (!list) return;
  if (!data.installed) {
    list.innerHTML = `<div class="memory-empty"><b>未检测到统一数据库</b><p>安装并启用 qqgm-sqlite，并把主插件 databaseBackend 设为 qqgm-sqlite。</p></div>`;
    return;
  }
  if (!data.items?.length) {
    const title = databaseQuery.q ? '无搜索结果' : '无';
    const desc = databaseQuery.q ? '换个关键词试试。' : '当前群和类型下没有数据。';
    list.innerHTML = `<div class="memory-empty"><b>${title}</b><p>${desc}</p></div>`;
    return;
  }
  list.innerHTML = data.items.map((item) => {
    if (item.kind === 'blacklist') {
      return `<article class="memory-item">
        <div class="memory-head">
          <span class="tag group">${escHtml(item.scopeLabel)}</span>
          <span class="tag soft">黑名单</span>
          <time>${escHtml(item.at)}</time>
        </div>
        <p><b>${escHtml(item.sub)}</b>${item.text && item.text !== item.sub ? ` · ${escHtml(item.text)}` : ''}</p>
        <div class="memory-foot"><code>#${escHtml(item.sub)}</code><span>加入时间：${escHtml(item.at)}</span></div>
      </article>`;
    }
    return `<article class="memory-item">
      <div class="memory-head">
        <span class="tag ${item.scope_kind === 'global' ? 'soft' : 'group'}">${escHtml(item.scopeLabel)}</span>
        <span class="tag soft">${escHtml(item.kindLabel)}</span>
        <time>${escHtml(item.at)}</time>
      </div>
      <p>${escHtml(item.text)}</p>
      <div class="memory-foot">${item.score == null ? '' : `<code>分值 ${escHtml(item.score)}</code>`}<span>#${escHtml(item.id)}</span></div>
    </article>`;
  }).join('');
}

function renderDatabasePager(data) {
  const pager = $('#databasePager');
  if (!pager) return;
  const pages = Number(data.pages) || 1;
  const page = Number(data.page) || 1;
  const size = Number(data.pageSize) || 10;
  pager.innerHTML = `<div class="pager-info">共 <b>${data.total || 0}</b> 条 · <b>${page}</b> / ${pages} 页</div>
    <div class="pager-actions">
      <select class="select tiny" id="databasePageSize">${[10, 20, 50, 100].map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n} 条/页</option>`).join('')}</select>
      <button class="btn ghost small" data-database-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
      <button class="btn ghost small" data-database-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>下一页</button>
    </div>`;
}

function renderDatabaseHeader(data) {
  const pill = $('#databasePill');
  if (pill) pill.textContent = data.installed ? `统一数据库 · ${data.kindLabel}` : '未检测到统一数据库';
}

async function loadDatabase(resetPage = false) {
  if (resetPage) databaseQuery.page = 1;
  const params = new URLSearchParams({
    kind: databaseQuery.kind,
    scope: databaseQuery.scope,
    q: databaseQuery.q,
    page: String(databaseQuery.page),
    pageSize: String(databaseQuery.pageSize),
  });
  let data;
  try {
    data = await apiGet(`api/database?${params.toString()}`);
  } catch (error) {
    data = { installed: false, items: [], total: 0, pages: 1, page: 1, pageSize: 10, groups: [], kindCounts: {}, kindLabel: DB_KIND_LABELS[databaseQuery.kind] };
    const list = $('#databaseList');
    if (list) list.innerHTML = `<div class="memory-empty"><b>读取失败</b><p>${escHtml(error.message || error)}</p></div>`;
  }
  databaseState = data;
  renderDatabaseHeader(data);
  renderDatabaseScopes(data);
  renderDatabaseKinds(data);
  renderDatabasePager(data);
  renderDatabaseList(data);
}

async function initDatabaseData() {
  await loadDatabase(true);
}

$('#databaseScopes')?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-scope]');
  if (!btn) return;
  databaseQuery.scope = btn.dataset.scope || '';
  loadDatabase(true).catch(() => {});
});

$('#databaseKinds')?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-kind]');
  if (!btn) return;
  databaseQuery.kind = btn.dataset.kind || 'blacklist';
  if (databaseQuery.kind === 'blacklist' && databaseQuery.scope === 'global') databaseQuery.scope = '';
  loadDatabase(true).catch(() => {});
});

$('#databasePager')?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-database-page]');
  if (!btn || btn.disabled) return;
  databaseQuery.page = Number(btn.dataset.databasePage) || 1;
  loadDatabase().catch(() => {});
});

$('#databasePager')?.addEventListener('change', (event) => {
  if (event.target.id !== 'databasePageSize') return;
  databaseQuery.pageSize = Number(event.target.value) || 10;
  loadDatabase(true).catch(() => {});
});

let databaseSearchTimer = null;
$('#databaseSearch')?.addEventListener('input', () => {
  clearTimeout(databaseSearchTimer);
  databaseSearchTimer = setTimeout(() => {
    databaseQuery.q = $('#databaseSearch').value.trim();
    loadDatabase(true).catch(() => {});
  }, 260);
});

$('#databaseConfigBtn')?.addEventListener('click', () => {
  openPluginPage('@nestim/koishi-plugin-qqgm-sqlite', 'database');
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

function saveResultToast(data, prefix = '已保存') {
  if (data && (data.reloaded || (Array.isArray(data.deferredInstances) && data.deferredInstances.length))) {
    return `${prefix}并已热重载生效`;
  }
  if (data && data.reloadError) {
    return `${prefix}，热重载失败（${data.reloadError}），请重启 Koishi`;
  }
  return `${prefix}，重启 Koishi 后生效`;
}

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
    const data = await apiPost('api/memory/config', { backend: 'sqlite' });
    showToast(saveResultToast(data, '已切换'));
    setTimeout(() => location.reload(), 1600);
  } catch (error) {
    showToast(`切换失败：${String(error.message || error)}`);
  }
});

$('#switchMd')?.addEventListener('click', async () => {
  if (!confirm('把主插件记忆后端切回 md？SQLite 数据不会删除，可随时切回。')) return;
  try {
    const data = await apiPost('api/memory/config', { backend: 'md' });
    showToast(saveResultToast(data, '已切回 md'));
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
    await initDynamicNav(true);
    initPluginNav(true);
    showToast('已重新扫描');
  } catch (error) {
    showToast(`扫描失败：${String(error.message || error)}`);
  }
});

document.addEventListener('click', (event) => {
  const configButton = event.target.closest('[data-config-open]');
  if (configButton) {
    openPluginPage(configButton.dataset.configOpen);
    return;
  }
  const installButton = event.target.closest('[data-install-pkg]');
  if (installButton) installPackage(installButton.dataset.installPkg);
});

// ---------------------------------------------------------------- 分群配置

function groupConfigHasValue(rule) {
  return Object.entries(rule || {}).some(([key, value]) => {
    if (key === 'guildId') return false;
    if (value === undefined || value === null || value === '') return false;
    if (Array.isArray(value) && !value.length) return false;
    return true;
  });
}

function groupConfigMergeGroups(catalog, rules) {
  const map = new Map();
  for (const item of catalog || []) {
    const id = String(item?.guildId || '').trim();
    if (id) map.set(id, { guildId: id, name: String(item?.name || '') });
  }
  for (const rule of rules || []) {
    const id = String(rule?.guildId || '').trim();
    if (id && !map.has(id)) map.set(id, { guildId: id, name: '' });
  }
  return [...map.values()].sort((a, b) => a.guildId.localeCompare(b.guildId));
}

function groupConfigRule(guildId) {
  return (groupConfig?.rules || []).find((rule) => String(rule?.guildId || '').trim() === guildId) || null;
}

function inferGroupFieldSection(field) {
  if (field && GROUP_FUNCTION_IDS.has(field.section)) return field.section;
  const name = String(field?.key || '').trim();
  if (['bannedWords', 'whitelistKeywords', 'strongKeywords', 'whitelistOnlyOwners'].includes(name)
    || /(?:bannedWord|strongKeyword|whitelist)/i.test(name)) {
    return 'words';
  }
  if (/joinrequest/i.test(name)) return 'join';
  if (/blacklist/i.test(name)) return 'blacklist';
  if (/^aiModeration/i.test(name)) return 'moderation';
  if (/^(?:enableAi|ai[A-Z]|topicCache)/.test(name)) return 'ai';
  if (/^(?:dryRun|block|autoDelete|sendViolation|autoMute|autoKick|autoViolation)/i.test(name)) {
    return 'moderation';
  }
  return 'other';
}

function groupConfigFunctions() {
  const fields = groupConfig?.fields || [];
  const hasOther = fields.some((field) => inferGroupFieldSection(field) === 'other');
  return GROUP_FUNCTION_SECTIONS.filter((item) => item.id !== 'other' || hasOther);
}

function groupConfigCurrentFunction() {
  const sections = groupConfigFunctions();
  return sections.find((item) => item.id === groupConfig.selectedFunction) || sections[0];
}

function groupConfigFields() {
  const fn = groupConfigCurrentFunction();
  return (groupConfig.fields || []).filter((field) => inferGroupFieldSection(field) === fn.id);
}

async function initGroupConfig(force = false) {
  if (groupConfig?.loaded && !force) {
    renderGroupConfig();
    return;
  }
  const body = $('#groupConfigBody');
  if (body) body.innerHTML = '<div class="memory-empty">读取中…</div>';
  try {
    const [main, catalog] = await Promise.all([
      apiGet('api/config/main'),
      apiGet('api/groups').catch(() => ({ groups: [] })),
    ]);
    const groupField = (main.groups || [])
      .flatMap((group) => group.fields || [])
      .find((field) => field.key === 'groupRules');
    if (!groupField?.itemFields?.length) throw new Error('主插件缺少 groupRules 定义');

    const rules = Array.isArray(main.values?.groupRules)
      ? main.values.groupRules.map((rule) => ({ ...rule }))
      : [];
    // 兼容 1.7.5 预览版遗留的 aiGroupRules：读取时并回对应群。
    const legacyAi = Array.isArray(main.values?.aiGroupRules) ? main.values.aiGroupRules : [];
    for (const item of legacyAi) {
      const id = String(item?.guildId || '').trim();
      if (!id) continue;
      let rule = rules.find((entry) => String(entry?.guildId || '').trim() === id);
      if (!rule) {
        rule = { guildId: id };
        rules.push(rule);
      }
      for (const key of LEGACY_GROUP_AI_KEYS) {
        if (rule[key] === undefined && item[key] !== undefined && item[key] !== null) rule[key] = item[key];
      }
    }

    const groups = groupConfigMergeGroups(catalog.groups, rules);
    groupConfig = {
      fields: groupField.itemFields,
      rules,
      groups,
      selectedGroup: groups[0]?.guildId || '',
      selectedFunction: GROUP_FUNCTION_SECTIONS[0].id,
      search: '',
      loaded: true,
    };
    const search = $('#groupConfigSearch');
    if (search) search.value = '';
    renderGroupConfig();
  } catch (error) {
    if (body) body.innerHTML = `<div class="memory-empty">读取失败：${escHtml(error.message || error)}</div>`;
  }
}

function groupConfigMatches(item) {
  const query = String(groupConfig.search || '').trim().toLowerCase();
  if (!query) return true;
  return String(item.guildId).toLowerCase().includes(query)
    || String(item.name || '').toLowerCase().includes(query);
}

function renderGroupPicker() {
  const list = $('#groupPickerList');
  if (!list) return;
  const items = groupConfig.groups.filter(groupConfigMatches);
  list.innerHTML = items.length
    ? items.map((item) => `<button type="button" class="group-picker-item ${item.guildId === groupConfig.selectedGroup ? 'active' : ''}" data-group-pick="${escHtml(item.guildId)}"><b>${escHtml(item.name || '未获取群名')}</b><span>${escHtml(item.guildId)}</span></button>`).join('')
    : '<div class="group-picker-empty">没有匹配的群</div>';
  const label = $('#groupPickerLabel');
  const current = groupConfig.groups.find((item) => item.guildId === groupConfig.selectedGroup);
  if (label) label.textContent = current ? (current.name || current.guildId) : '选择群';
}

function renderGroupFunctionFilters() {
  const box = $('#groupFunctionFilters');
  if (!box) return;
  box.innerHTML = '<span class="filter-label">筛选功能：</span>'
    + groupConfigFunctions().map((fn) => {
      const count = (groupConfig.fields || []).filter((field) => inferGroupFieldSection(field) === fn.id).length;
      return `<button type="button" class="filter-chip ${fn.id === groupConfig.selectedFunction ? 'active' : ''}" data-group-function="${fn.id}">${escHtml(fn.title)} <b>${count}</b></button>`;
    }).join('');
}

function renderGroupConfigPanel() {
  const body = $('#groupConfigBody');
  if (!body) return;
  const guildId = groupConfig.selectedGroup;
  if (!guildId) {
    body.innerHTML = '<div class="memory-empty">先选择一个群</div>';
    return;
  }
  const group = groupConfig.groups.find((item) => item.guildId === guildId);
  const fn = groupConfigCurrentFunction();
  const fields = groupConfigFields();
  const rule = groupConfigRule(guildId) || {};
  body.innerHTML = `<div class="group-config-head">
      <div><h2>${escHtml(group?.name || '未获取群名')}</h2><p>群号 ${escHtml(guildId)} · ${escHtml(fn.title)} · ${fields.length} 项</p></div>
      <span class="badge soft">${rule.guildId ? '已配置' : '未配置'}</span>
    </div>
    <div class="group-config-fields">${fields.map((field) => groupFieldHtml(field, rule[field.key])).join('')}</div>`;
}

function renderGroupConfig() {
  if (!groupConfig) return;
  renderGroupPicker();
  renderGroupFunctionFilters();
  renderGroupConfigPanel();
}

function collectGroupFields(fields, root) {
  const values = {};
  for (const field of fields) {
    if (field.list) {
      const list = collectList(root.querySelector(`[data-list-key="${field.key}"]`), field);
      if (list.length) values[field.key] = list;
      continue;
    }
    const input = root.querySelector(`[data-group-field="${field.key}"]`);
    if (!input || input.value === '') continue;
    if (field.type === 'boolean') values[field.key] = input.value === 'true';
    else if (field.type === 'number') values[field.key] = Number(input.value);
    else if (field.json) {
      try { values[field.key] = JSON.parse(input.value); } catch { /* 忽略非法 JSON */ }
    } else values[field.key] = input.value;
  }
  return values;
}

async function saveGroupConfig() {
  if (!groupConfig?.selectedGroup) {
    showToast('先选择一个群');
    return;
  }
  const guildId = groupConfig.selectedGroup;
  const fields = groupConfigFields();
  const collected = collectGroupFields(fields, $('#groupConfigBody'));
  let rule = groupConfigRule(guildId);
  if (!rule) {
    rule = { guildId };
    groupConfig.rules.push(rule);
  }
  for (const field of fields) {
    if (collected[field.key] === undefined) delete rule[field.key];
    else rule[field.key] = collected[field.key];
  }
  groupConfig.rules = groupConfig.rules.filter((entry) => groupConfigHasValue(entry));
  try {
    const data = await apiPost('api/config/main', { values: { groupRules: groupConfig.rules } });
    showToast(saveResultToast(data, '已保存'));
    renderGroupConfig();
  } catch (error) {
    showToast(`保存失败：${String(error.message || error)}`);
  }
}

function addGroupConfigGroup() {
  const input = $('#groupAddInput');
  const guildId = String(input?.value || '').trim();
  if (!/^\d{5,12}$/.test(guildId)) {
    showToast('请输入正确的群号');
    return;
  }
  if (!groupConfig.groups.some((item) => item.guildId === guildId)) {
    groupConfig.groups.push({ guildId, name: '' });
    groupConfig.groups.sort((a, b) => a.guildId.localeCompare(b.guildId));
  }
  groupConfig.selectedGroup = guildId;
  groupConfig.search = '';
  if (input) input.value = '';
  const search = $('#groupConfigSearch');
  if (search) search.value = '';
  const row = $('#groupAddRow');
  if (row) row.hidden = true;
  renderGroupConfig();
}

$('#groupConfigSearch')?.addEventListener('input', (event) => {
  if (!groupConfig) return;
  groupConfig.search = event.target.value || '';
  renderGroupPicker();
});
$('#groupPickerBtn')?.addEventListener('click', () => {
  const list = $('#groupPickerList');
  if (list) list.hidden = !list.hidden;
});
$('#groupPickerList')?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-group-pick]');
  if (!button || !groupConfig) return;
  groupConfig.selectedGroup = button.dataset.groupPick;
  const list = $('#groupPickerList');
  if (list) list.hidden = true;
  renderGroupConfig();
});
$('#groupFunctionFilters')?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-group-function]');
  if (!button || !groupConfig) return;
  groupConfig.selectedFunction = button.dataset.groupFunction;
  renderGroupConfig();
});
$('#groupAddBtn')?.addEventListener('click', () => {
  const row = $('#groupAddRow');
  if (!row) return;
  row.hidden = !row.hidden;
  if (!row.hidden) $('#groupAddInput')?.focus();
});
$('#groupAddConfirm')?.addEventListener('click', addGroupConfigGroup);
$('#groupAddCancel')?.addEventListener('click', () => {
  const row = $('#groupAddRow');
  if (row) row.hidden = true;
});
$('#groupAddInput')?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') addGroupConfigGroup();
});
$('#saveGroupConfig')?.addEventListener('click', saveGroupConfig);
$('#groupConfigBody')?.addEventListener('click', (event) => {
  const addRow = event.target.closest('[data-add-row]');
  if (addRow) {
    const editor = addRow.closest('.list-editor');
    if (!editor) return;
    const html = listRowHtml(editor.dataset.listScored === '1');
    const row = addRow.closest('.list-row');
    if (row) {
      row.insertAdjacentHTML('afterend', html);
      row.nextElementSibling?.querySelector('.list-text')?.focus();
    } else {
      const list = editor.querySelector('.list-rows');
      list?.insertAdjacentHTML('beforeend', html);
      list?.lastElementChild?.querySelector('.list-text')?.focus();
    }
    return;
  }
  const removeRow = event.target.closest('[data-remove-row]');
  if (removeRow) {
    const editor = removeRow.closest('.list-editor');
    removeRow.closest('.list-row')?.remove();
    if (editor && !editor.querySelector('.list-row')) {
      editor.querySelector('.list-rows').innerHTML = listRowHtml(editor.dataset.listScored === '1');
    }
  }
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
    ${scored ? `<input class="list-score" type="number" value="${escHtml(score)}" placeholder="分值(默认40)" />` : ''}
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
  if (field.type === 'union') {
    const options = (field.options || []).slice();
    if (current !== '' && !options.includes(String(current))) options.unshift(String(current));
    return `<label class="group-field"><span>${escHtml(field.label)}</span>
      <select data-group-field="${field.key}" data-group-kind="string">
        <option value="">跟随全局</option>
        ${options.map((opt) => `<option value="${escHtml(opt)}" ${String(current) === String(opt) ? 'selected' : ''}>${escHtml(opt)}</option>`).join('')}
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
  return `<div class="group-rules" data-group-rules data-group-field-key="${field.key}">
    <div class="group-rules-head">
      <label class="switch"><input type="checkbox" data-group-enabled ${enabled ? 'checked' : ''} /><i></i><span>${enabled ? '按群号覆盖' : '未开启，使用全局配置'}</span></label>
      <button type="button" class="link-btn" data-toggle-all-groups="collapse">全部收起</button>
    </div>
    <p class="group-rule-hint">每个群可以单独设置 AI 回复、词库、消息管控、入群审核与黑名单；没填的项跟随全局。</p>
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
  娱乐与互动: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8.5 10h.01M15.5 10h.01M8.5 15c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8',
  群聊互动: 'M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM21 20v-2a4 4 0 0 0-3-3.9M16.5 3.2a3.5 3.5 0 0 1 0 6.6',
  自定义命令: 'M4 6h16M4 12h16M4 18h16M8 6v12',
  'AI 回复': 'M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M18 6l-2 2M8 16l-2 2M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  'AI 模型与人设': 'M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M18 6l-2 2M8 16l-2 2M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  'AI 触发与冷却': 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z',
  'AI 攒批与话题': 'M5 5h14v10H9l-4 4V5Zm4 4h6m-6 3h4',
  'AI 上下文与识图': 'M4 6h16v12H4V6Zm3 9 3-3 3 3 2-2 2 2M8.5 9.5h.01',
  'AI 联网与读网页': 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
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
      if (field.objectList && field.itemFields?.length) {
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
      const wide = field.long || field.list || field.objectList;
      return `<div class="schema-field ${wide ? 'long' : ''}">
        <div class="schema-field-info">
          <div class="schema-field-title">${escHtml(field.label || field.key)}</div>
          <p class="schema-field-desc">${escHtml(field.description || '')}</p>
          <code class="schema-field-key">${field.key}</code>
        </div>
        <div class="schema-field-control">${control}</div>
      </div>`;
    }).join('')
    + '<div class="form-foot"><span>保存只改本组字段；写前备份 koishi.yml 并自动热重载生效</span></div>';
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
      const groupField = group.fields.find((item) => item.key === rules?.dataset.groupFieldKey);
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
        const groupField = group.fields.find((item) => item.key === rules?.dataset.groupFieldKey);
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
  try {
    for (const field of group.fields) {
      if (field.objectList && field.itemFields?.length) {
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
    const data = await apiPost('api/config/main', { values });
    showToast(saveResultToast(data, `已保存 ${data.keys.length} 项`));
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

// ---------------------------------------------------------------- 插件配置

const PLUGIN_ICONS = {
  monitor: ['blue', 'M4 19V5m0 14h16M8 16l3-5 3 2 4-7'],
  meme: ['green', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8.5 10h.01M15.5 10h.01M8.5 15c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8'],
  style: ['orange', 'M4 5h16v11H8l-4 4V5Z'],
  private: ['purple', 'M4 5h16v12H8l-4 4V5Z'],
  database: ['slate', 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 4h8M8 12h8M8 16h5'],
  webui: ['slate', 'M4 5h16v14H4V5Zm0 4h16M8 13h3m-3 3h6'],
  default: ['slate', 'M4 4h16v16H4V4Z'],
  'qqgm-monitor': ['blue', 'M4 19V5m0 14h16M8 16l3-5 3 2 4-7'],
  'qqgm-meme': ['green', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8.5 10h.01M15.5 10h.01M8.5 15c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8'],
  'qqgm-chat-style': ['orange', 'M4 5h16v11H8l-4 4V5Z'],
  'qqgm-private': ['purple', 'M4 5h16v12H8l-4 4V5Z'],
  'qqgm-sqlite': ['slate', 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 4h8M8 12h8M8 16h5'],
  'qqgm-memory': ['slate', 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 4h8M8 12h8M8 16h5'],
  'qqgm-webui': ['slate', 'M4 5h16v14H4V5Zm0 4h16M8 13h3m-3 3h6'],
  'qq-group-manager': ['slate', 'M12 15.5A3.5 3.5 0 1 0 12 8.5a3.5 3.5 0 0 0 0 7Zm7-3.5c0-.6-.06-1.16-.18-1.7l2.02-1.58-2-3.46-2.38.96a8.2 8.2 0 0 0-2.94-1.7L14.2 2h-4.4l-.32 2.52a8.2 8.2 0 0 0-2.94 1.7l-2.38-.96-2 3.46 2.02 1.58A8.6 8.6 0 0 0 4 12c0 .6.06 1.16.18 1.7l-2.02 1.58 2 3.46 2.38-.96a8.2 8.2 0 0 0 2.94 1.7L9.8 22h4.4l.32-2.52a8.2 8.2 0 0 0 2.94-1.7l2.38.96 2-3.46-2.02-1.58c.12-.54.18-1.1.18-1.7Z'],
};

function pluginIcon(item) {
  const [color, path] = PLUGIN_ICONS[item.icon] || PLUGIN_ICONS[item.id] || PLUGIN_ICONS.default;
  return `<span class="plugin-ico ${color} plugin-ico-svg"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></span>`;
}

let pluginNavList = [];
let dynamicPages = new Map();
let dynamicPluginPages = new Map();
const dynamicState = new Map();

function dynamicIcon(icon) {
  const [, path] = PLUGIN_ICONS[icon] || PLUGIN_ICONS.default;
  return `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>`;
}

async function initDynamicNav(force = false) {
  const box = $('#dynamicNav');
  if (!box) return;
  if (box.dataset.loaded === '1' && !force) return;
  try {
    const data = await apiGet('api/pages');
    dynamicPages = new Map((data.pages || []).map((page) => [page.id, page]));
    dynamicPluginPages = new Map();
    for (const page of dynamicPages.values()) {
      if (page.plugin && !dynamicPluginPages.has(page.plugin)) dynamicPluginPages.set(page.plugin, page.id);
    }
    box.innerHTML = [...dynamicPages.values()].map((page) => `<button class="nav-sub nav-sub-icon" data-dyn-page="${escHtml(page.id)}">
      ${dynamicIcon(page.icon)}
      <span>${escHtml(page.title)}</span>
    </button>`).join('');
    box.querySelectorAll('[data-dyn-page]').forEach((btn) => {
      btn.addEventListener('click', () => openDynamicPage(btn.dataset.dynPage));
    });
    box.dataset.loaded = '1';
  } catch {
    box.innerHTML = '';
  }
}

function dynamicStateFor(id) {
  if (!dynamicState.has(id)) dynamicState.set(id, { params: {}, data: null });
  return dynamicState.get(id);
}

function dynamicShell(meta) {
  const actionButtons = (meta.actions || []).map((action) => (
    `<button class="btn ${action.variant === 'primary' ? 'primary' : 'ghost'}" data-dyn-action="${escHtml(action.id)}">${escHtml(action.label)}</button>`
  )).join('');
  const configButton = meta.plugin
    ? `<button class="btn ghost" data-dyn-config="${escHtml(meta.plugin)}">插件配置</button>`
    : '';
  const stats = (meta.stats || []).length ? '<div class="metrics" data-dyn-stats></div>' : '';
  const selects = (meta.filters || []).filter((filter) => filter.type === 'select');
  const search = (meta.filters || []).find((filter) => filter.type === 'search');
  const filters = selects.length
    ? `<div class="memory-filter-bar" data-dyn-filters><span class="filter-label">筛选：</span>${selects.map((filter) => `<select class="select tiny" data-dyn-filter="${escHtml(filter.key)}">
        <option value="">${escHtml(filter.label)} · 全部</option>
        ${(filter.options || []).map((option) => `<option value="${escHtml(option.value)}">${escHtml(option.label)}</option>`).join('')}
      </select>`).join('')}</div>`
    : '';
  const searchBar = `<div class="memory-toolbar">
    ${search ? `<label class="search wide"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></svg><input data-dyn-search placeholder="${escHtml(search.placeholder || '搜索…')}" /></label>` : '<span></span>'}
    <div class="memory-pager" data-dyn-pager></div>
  </div>`;
  const columns = (meta.table && meta.table.columns) || [];
  return `<div class="page-head">
      <div><h1>${escHtml(meta.title)}</h1><p>${escHtml(meta.description || '')}</p></div>
      <div class="head-actions">${configButton}${actionButtons}</div>
    </div>
    ${stats}
    <div class="card">
      ${filters}
      ${searchBar}
      <div class="dyn-table"><table class="table"><thead><tr>${columns.map((column) => `<th>${escHtml(column.label)}</th>`).join('')}</tr></thead>
        <tbody data-dyn-body><tr><td colspan="${Math.max(1, columns.length)}"><div class="memory-empty">读取中…</div></td></tr></tbody></table></div>
    </div>`;
}

function formatDynValue(value, format) {
  if (value == null || value === '') return '—';
  if (format === 'number') {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString('zh-CN') : String(value);
  }
  return String(value);
}

function formatDynCell(value, format) {
  if (value == null || value === '') return '—';
  if (format === 'time') {
    const stamp = Number(value);
    if (Number.isFinite(stamp) && stamp > 0) return escHtml(new Date(stamp).toLocaleString('zh-CN', { hour12: false }));
  }
  if (format === 'number') return escHtml(formatDynValue(value, 'number'));
  if (format === 'tag') return `<span class="tag soft">${escHtml(value)}</span>`;
  return escHtml(value);
}

function renderDynamicStats(meta, section, data) {
  const box = section.querySelector('[data-dyn-stats]');
  if (!box) return;
  const stats = data.stats;
  const items = Array.isArray(stats)
    ? stats
    : (meta.stats || []).map((item) => ({ ...item, value: stats ? stats[item.key] : undefined }));
  box.innerHTML = items.map((item) => `<article class="metric">
    <div class="metric-top"><span>${escHtml(item.label || item.key)}</span></div>
    <div class="metric-value">${escHtml(formatDynValue(item.value, item.format))}</div>
    ${item.foot ? `<div class="metric-foot">${escHtml(item.foot)}</div>` : ''}
  </article>`).join('');
}

function renderDynamicTable(meta, section, data) {
  const body = section.querySelector('[data-dyn-body]');
  if (!body) return;
  const columns = (meta.table && meta.table.columns) || [];
  const rows = Array.isArray(data.rows) ? data.rows : [];
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="${Math.max(1, columns.length)}"><div class="memory-empty"><b>暂无数据</b><p>${escHtml((meta.table && meta.table.empty) || '')}</p></div></td></tr>`;
    return;
  }
  body.innerHTML = rows.map((row) => `<tr>${columns.map((column) => `<td>${formatDynCell(row[column.key], column.format)}</td>`).join('')}</tr>`).join('');
}

function renderDynamicPager(meta, section, data) {
  const box = section.querySelector('[data-dyn-pager]');
  if (!box) return;
  const page = Number(data.page) || 1;
  const pages = Number(data.pages) || 1;
  const total = Number(data.total) || 0;
  const size = Number(data.pageSize) || meta.pageSize || 10;
  box.innerHTML = `<div class="pager-info">共 <b>${total}</b> 条 · <b>${page}</b> / ${pages} 页</div>
    <div class="pager-actions">
      <select class="select tiny" data-dyn-size>${[10, 20, 50, 100].map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n} 条/页</option>`).join('')}</select>
      <button class="btn ghost small" data-dyn-goto="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
      <button class="btn ghost small" data-dyn-goto="${page + 1}" ${page >= pages ? 'disabled' : ''}>下一页</button>
    </div>`;
}

function updateDynamicFilters(meta, section, data) {
  for (const filter of meta.filters || []) {
    if (filter.type !== 'select' || !filter.source) continue;
    const select = section.querySelector(`[data-dyn-filter="${filter.key}"]`);
    const options = data.facets && data.facets[filter.source];
    if (!select || !Array.isArray(options)) continue;
    const current = select.value;
    select.innerHTML = `<option value="">${escHtml(filter.label)} · 全部</option>`
      + options.map((option) => `<option value="${escHtml(option.value)}">${escHtml(option.label)}${option.n != null ? ` (${option.n})` : ''}</option>`).join('');
    select.value = current;
  }
}

function bindDynamicPage(meta, section) {
  section.querySelector('[data-dyn-config]')?.addEventListener('click', () => openPluginPage(meta.plugin));
  section.querySelectorAll('[data-dyn-action]').forEach((btn) => {
    btn.addEventListener('click', () => runDynamicAction(meta, btn.dataset.dynAction));
  });
  section.querySelectorAll('[data-dyn-filter]').forEach((select) => {
    select.addEventListener('change', () => {
      dynamicStateFor(meta.id).params[select.dataset.dynFilter] = select.value;
      loadDynamicPage(meta.id, true);
    });
  });
  const search = section.querySelector('[data-dyn-search]');
  if (search) {
    let timer = null;
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        dynamicStateFor(meta.id).params.q = search.value.trim();
        loadDynamicPage(meta.id, true);
      }, 260);
    });
  }
  section.addEventListener('change', (event) => {
    if (event.target.matches('[data-dyn-size]')) {
      dynamicStateFor(meta.id).params.pageSize = event.target.value;
      loadDynamicPage(meta.id, true);
    }
  });
  section.addEventListener('click', (event) => {
    const goto = event.target.closest('[data-dyn-goto]');
    if (!goto || goto.disabled) return;
    loadDynamicPage(meta.id, false, Number(goto.dataset.dynGoto));
  });
}

function openDynamicPage(id) {
  const meta = dynamicPages.get(id);
  if (!meta) {
    showToast('页面未就绪，请刷新');
    return;
  }
  let section = document.getElementById(`page-dyn-${id}`);
  if (!section) {
    section = document.createElement('section');
    section.className = 'page';
    section.id = `page-dyn-${id}`;
    $('.content')?.appendChild(section);
  }
  $$('.nav-item, .nav-sub').forEach((item) => item.classList.remove('active'));
  $(`[data-dyn-page="${id}"]`)?.classList.add('active');
  $$('.page').forEach((page) => page.classList.toggle('active', page === section));
  const title = $('#pageTitle');
  if (title) title.textContent = meta.title;
  const content = $('.content');
  if (content) content.scrollTop = 0;
  if (window.innerWidth <= 820) closeNav();
  if (section.dataset.rendered !== '1') {
    section.innerHTML = dynamicShell(meta);
    bindDynamicPage(meta, section);
    section.dataset.rendered = '1';
  }
  loadDynamicPage(id, true);
}

async function loadDynamicPage(id, reset = false, page = 0) {
  const meta = dynamicPages.get(id);
  const section = document.getElementById(`page-dyn-${id}`);
  if (!meta || !section) return;
  const state = dynamicStateFor(id);
  if (reset) {
    state.params.page = 1;
    state.params.pageSize = state.params.pageSize || meta.pageSize || 10;
  }
  if (page) state.params.page = page;
  if (!state.params.page) state.params.page = 1;
  const query = new URLSearchParams({ id });
  for (const [key, value] of Object.entries(state.params)) {
    if (value !== '' && value != null) query.set(key, String(value));
  }
  const body = section.querySelector('[data-dyn-body]');
  if (body) {
    const columns = (meta.table && meta.table.columns) || [];
    body.innerHTML = `<tr><td colspan="${Math.max(1, columns.length)}"><div class="memory-empty">读取中…</div></td></tr>`;
  }
  try {
    const result = await apiGet(`api/page?${query}`);
    const data = result.data || {};
    state.data = data;
    renderDynamicStats(meta, section, data);
    renderDynamicTable(meta, section, data);
    renderDynamicPager(meta, section, data);
    updateDynamicFilters(meta, section, data);
    state.params.page = Number(data.page) || state.params.page;
  } catch (error) {
    if (body) {
      const columns = (meta.table && meta.table.columns) || [];
      body.innerHTML = `<tr><td colspan="${Math.max(1, columns.length)}"><div class="memory-empty"><b>读取失败</b><p>${escHtml(error.message || error)}</p></div></td></tr>`;
    }
  }
}

function pickDynamicFile(accept = '') {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (accept) input.accept = accept;
    input.addEventListener('change', () => resolve(input.files && input.files[0] ? input.files[0] : null), { once: true });
    input.click();
  });
}

function saveDynamicDownload(blob, disposition, fallback) {
  let filename = fallback;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition || '');
  const plain = /filename="?([^";]+)"?/i.exec(disposition || '');
  if (encoded) {
    try { filename = decodeURIComponent(encoded[1]); } catch { /* 保持默认 */ }
  } else if (plain) {
    filename = plain[1];
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function runDynamicAction(meta, actionId) {
  const action = (meta.actions || []).find((item) => item.id === actionId);
  if (!action) return;
  const state = dynamicStateFor(meta.id);
  const input = {};
  if (action.type === 'upload') {
    const file = await pickDynamicFile(action.accept);
    if (!file) return;
    input.name = file.name;
    input.content = await file.text();
  }
  if ((action.type === 'confirm' || action.confirm) && !confirm(action.confirm || `确定执行「${action.label}」？`)) return;
  try {
    const res = await fetch(apiPath('api/page/action'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: meta.id, action: action.id, input, params: { ...state.params } }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    if (action.type === 'download' || /attachment/i.test(res.headers.get('content-disposition') || '')) {
      saveDynamicDownload(await res.blob(), res.headers.get('content-disposition'), `${meta.id}-${Date.now()}.txt`);
      showToast('已开始下载');
      return;
    }
    const data = await res.json().catch(() => ({}));
    showToast(data.message || '操作完成');
    loadDynamicPage(meta.id, false);
  } catch (error) {
    showToast(`操作失败：${String(error.message || error)}`);
  }
}

async function initPluginNav(force = false) {
  const box = $('#pluginNav');
  if (!box) return;
  if (box.dataset.loaded === '1' && !force) return;
  try {
    const data = await apiGet('api/config/plugins');
    pluginNavList = (data.plugins || []).filter((item) => (
      item.installed && item.id !== 'qq-group-manager' && item.id !== 'qqgm-webui'
      && !dynamicPluginPages.has(item.package)
    ));
    box.innerHTML = pluginNavList.map((item) => `<button class="nav-sub nav-sub-icon" data-plugin-package="${escHtml(item.package)}">
      <svg viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/></svg>
      <span>${escHtml(item.title || item.id)}</span>
    </button>`).join('');
    box.querySelectorAll('[data-plugin-package]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pkg = btn.dataset.pluginPackage;
        const pageId = dynamicPluginPages.get(pkg);
        if (pageId) openDynamicPage(pageId);
        else if (pkg === '@nestim/koishi-plugin-qqgm-sqlite') openDatabasePage();
        else openPluginPage(pkg);
      });
    });
    box.dataset.loaded = '1';
  } catch {
    box.innerHTML = '';
  }
}

$('#pluginConfigBack')?.addEventListener('click', () => {
  if (pluginConfigBackTo === 'database') openDatabasePage();
});

function openDatabasePage() {
  $$('.nav-item, .nav-sub').forEach((item) => item.classList.remove('active'));
  $$('#pluginNav [data-plugin-package]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.pluginPackage === '@nestim/koishi-plugin-qqgm-sqlite');
  });
  $$('.page').forEach((item) => item.classList.toggle('active', item.id === 'page-database'));
  const title = $('#pageTitle');
  if (title) title.textContent = '数据库';
  const content = $('.content');
  if (content) content.scrollTop = 0;
  if (window.innerWidth <= 820) closeNav();
  initDatabaseData();
}

let pluginConfigBackTo = '';

function openPluginPage(pkg, backTo = '') {
  pluginConfigBackTo = backTo;
  const back = $('#pluginConfigBack');
  if (back) back.hidden = backTo !== 'database';
  const meta = pluginNavList.find((item) => item.package === pkg);
  const label = meta?.title || meta?.id || pkg.replace('@nestim/koishi-plugin-', '');
  $$('.nav-item, .nav-sub').forEach((item) => item.classList.remove('active'));
  $$('#pluginNav [data-plugin-package]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.pluginPackage === pkg);
  });
  $$('.page').forEach((item) => item.classList.toggle('active', item.id === 'page-plugin-config'));
  const title = $('#pageTitle');
  if (title) title.textContent = label;
  const heading = $('#pluginConfigTitle');
  if (heading) heading.textContent = label;
  const desc = $('#pluginConfigDesc');
  if (desc) desc.textContent = pkg;
  const content = $('.content');
  if (content) content.scrollTop = 0;
  if (window.innerWidth <= 820) closeNav();
  openPluginConfig(pkg);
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
  const fieldRow = (field) => {
    const wide = field.long || field.list || field.objectList;
    return `<div class="schema-field ${wide ? 'long' : ''}">
        <div class="schema-field-info">
          <div class="schema-field-title">${escHtml(field.label || field.key)}</div>
          ${field.description ? `<p class="schema-field-desc">${escHtml(field.description)}</p>` : ''}
          <code class="schema-field-key">${escHtml(field.key)}${field.foreign ? ' · 主插件' : ''}</code>
        </div>
        <div class="schema-field-control" data-plugin-field="${field.key}" data-field-id="${registerField(field)}">${fieldControl(field, info.values[field.key])}</div>
      </div>`;
  };
  // 总开关（enabled）固定放最上方，其余字段按原分组显示。
  const switchField = info.fields.find((field) => field.key === 'enabled' && field.type === 'boolean');
  const restFields = switchField ? info.fields.filter((field) => field !== switchField) : info.fields;
  const fieldHtml = (switchField ? `<div class="form-section form-toggle"><h3>总开关</h3>${fieldRow(switchField)}</div>` : '')
    + groupFields(restFields).map(([group, fields]) => `<div class="form-section"><h3>${escHtml(group)}</h3>`
      + fields.map(fieldRow).join('')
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
    const unified = data.backend === 'qqgm-sqlite';
    const backend = unified ? '统一数据库（qqgm-sqlite）' : (data.backend === 'sqlite' ? 'SQLite' : 'MD');
    note.innerHTML = `主插件当前后端：<b>${backend}</b> · SQLite 里 ${data.sqliteTotal || 0} 条 · MD 识别 ${data.md?.total || 0} 条。`
      + (unified ? ' 记忆/黑名单/词库当前由统一数据库提供。' : (data.backend === 'sqlite' ? ' 当前由 SQLite 提供数据。' : ' 切到 SQLite 前先迁移并备份 MD。'));
    note.classList.toggle('ok', unified || data.backend === 'sqlite');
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
    showToast(saveResultToast(data, `已保存 ${data.keys.length} 项`));
    if (info.name === '@nestim/koishi-plugin-qqgm-memory') {
      updateMemorySyncNote();
      initMemoryData();
    }
    if (info.name === '@nestim/koishi-plugin-qqgm-webui' && Object.prototype.hasOwnProperty.call(values, 'token')) {
      showToast(data.deferredInstances?.length ? '令牌已保存，热重载后请用新令牌访问当前地址' : '令牌已保存：重启后请用新令牌访问当前地址');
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

$('#memoryBackend')?.addEventListener('click', () => showToast('可在左侧 qqgm-memory 里切换主插件后端'));

$('#refreshData')?.addEventListener('click', async (event) => {
  const btn = event.currentTarget;
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;
  showToast('正在重载 Bot 配置…');
  try {
    const res = await apiPost('api/reload', {});
    if (res && res.ok) {
      const count = Array.isArray(res.reloaded) ? res.reloaded.length : 0;
      showToast(count > 0 ? `已重载 ${count} 个插件配置，正在刷新页面` : '没有需要重载的插件，正在刷新页面');
    } else {
      const reason = (res && res.error)
        || (Array.isArray(res?.failed) && res.failed.length ? res.failed.map((item) => `${item.instance}: ${item.error}`).join('; ') : '重载失败');
      showToast(`配置重载失败：${reason}`);
    }
  } catch (error) {
    showToast(`配置重载失败：${String(error.message || error)}`);
  } finally {
    refreshActivePageSilently('all');
    refreshStatus();
    setTimeout(() => location.reload(), 600);
  }
});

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

// ---------------------------------------------------------------- 处置复盘（v2.0）

const AGENT_STATUS_LABELS = {
  executed: '已执行',
  upheld: '已确认',
  revoked: '已撤销',
  rejected: '已驳回',
  pending_approval: '待审批',
  dry_run: '演练',
  expired: '已过期',
  failed: '失败',
};

const AGENT_SOURCE_LABELS = { ai: 'AI', rule: '规则', human: '人工' };
const AGENT_OUTCOME_LABELS = {
  upheld: '确认有效',
  revoked: '撤销回滚',
  rejected: '驳回审批',
  expired: '超时过期',
  reflected: '异步反思',
  appealed: '用户申诉',
  reopened: '恢复待复核',
};

function fmtActionLabel(d) {
  const act = String(d.action || '');
  if (act === 'mute') return d.duration_min ? `禁言 ${d.duration_min} 分钟` : '禁言';
  if (act === 'delete') return d.source === 'human' ? '人工撤回' : '撤回消息';
  if (act === 'warn') return '警告提醒';
  if (act === 'propose_kick') return '提议踢人';
  if (act === 'blacklist_add') return '加入黑名单';
  return act || '处置';
}

function fmtTime(ts) {
  if (!ts) return '-';
  try {
    return new Date(Number(ts)).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '-';
  }
}

async function loadAgentDecisions() {
  const listEl = $('#agentDecisionList');
  const policyEl = $('#agentPolicyList');
  if (!listEl) return;
  const qs = new URLSearchParams();
  qs.set('days', String(agentState.days));
  if (agentState.groupId) qs.set('groupId', agentState.groupId);
  if (agentState.status) qs.set('status', agentState.status);
  qs.set('_t', String(Date.now()));
  try {
    const data = await apiGet(`api/agent/decisions?${qs.toString()}`);
    const badge = $('#agentBackendBadge');
    if (badge) {
      badge.textContent = data.backend === 'qqgm-sqlite' ? 'SQLite' : data.backend === 'builtin' ? '内置存储' : '未就绪';
      badge.classList.toggle('sqlite', data.backend === 'qqgm-sqlite');
    }
    if (!data.available) {
      listEl.innerHTML = `<div class="memory-empty">${escHtml(data.error || '决策存储未就绪')}</div>`;
      return;
    }
    const s = data.stats || {};
    const revokePct = Number((Number(s.revokeRate || 0) * 100).toFixed(1));
    if ($('#agentRangeTag')) $('#agentRangeTag').textContent = `近 ${agentState.days} 天`;
    if ($('#agentTotal')) $('#agentTotal').textContent = String(s.total ?? 0);
    if ($('#agentTotalFoot')) $('#agentTotalFoot').textContent = `已执行 ${s.executed ?? 0} · 待审批 ${s.pending_approval ?? 0} · 演练 ${s.dry_run ?? 0}`;
    if ($('#agentUpheld')) $('#agentUpheld').textContent = String(s.upheld ?? 0);
    if ($('#agentRevoked')) $('#agentRevoked').textContent = String(s.revoked ?? 0);
    if ($('#agentRevokeRate')) $('#agentRevokeRate').textContent = `${revokePct}%`;
    if ($('#agentRevokeBar')) $('#agentRevokeBar').style.width = `${Math.min(100, revokePct)}%`;
    const revokeBadge = $('#agentRevokeBadge');
    if (revokeBadge) {
      revokeBadge.classList.toggle('danger', revokePct > 10);
      revokeBadge.classList.toggle('up', revokePct <= 10 && (s.effectiveTotal || 0) > 0);
    }

    const decisions = Array.isArray(data.decisions) ? data.decisions : [];
    if (!decisions.length) {
      listEl.innerHTML = '<div class="memory-empty">当前筛选条件下暂无处置记录</div>';
    } else {
      listEl.innerHTML = decisions.map((d) => {
        const stLabel = AGENT_STATUS_LABELS[d.status] || d.status;
        const srcLabel = AGENT_SOURCE_LABELS[d.source] || d.source;
        const canUndo = d.status !== 'revoked';
        const canUphold = d.status === 'executed';
        const canReopen = d.status === 'upheld' || d.status === 'revoked';
        const canRecall = Boolean(d.message_id && !d.deleted && d.status !== 'revoked');
        const outcomes = Array.isArray(d.outcomes) ? d.outcomes : [];
        const reflection = outcomes.find((o) => o.type === 'reflected');
        const timelineHtml = outcomes.length ? `
          <div class="review-timeline" hidden data-timeline="${escHtml(d.decision_id)}">
            ${outcomes.map((o) => `
              <div class="review-tl-item">
                <span><b>${escHtml(AGENT_OUTCOME_LABELS[o.type] || o.type)}</b>${escHtml(o.reason || '无备注')}${o.operator_name ? ` · ${escHtml(o.operator_name)}` : ''}</span>
                <span class="review-tl-time">${escHtml(fmtTime(o.created_at))}</span>
              </div>
            `).join('')}
          </div>` : '';
        return `
          <article class="review-row">
            <div class="review-row-top">
              <div class="review-tags">
                <span class="r-badge ${escHtml(d.status)}">${escHtml(stLabel)}</span>
                <span class="r-action">${escHtml(fmtActionLabel(d))}</span>
                <span class="r-src">${escHtml(srcLabel)}</span>
              </div>
              <div class="review-meta-right">
                <span class="review-id">#${escHtml(d.decision_id)}</span>
                <span>${escHtml(fmtTime(d.created_at))}</span>
              </div>
            </div>
            <div class="review-target">
              <strong>${escHtml(d.user_name || d.user_id || '未知成员')}</strong>
              <span class="review-group">群 ${escHtml(d.group_id)}</span>
              <span>${escHtml(d.reason || '无处置说明')}</span>
            </div>
            ${d.snippet ? `<div class="review-snippet">${escHtml(d.snippet)}</div>` : ''}
            ${reflection ? `<div class="review-reflection"><b>反思沉淀：</b>${escHtml(reflection.reason || '')}</div>` : ''}
            <div class="review-foot">
              ${outcomes.length ? `<button type="button" class="review-toggle" data-toggle-tl="${escHtml(d.decision_id)}">复盘时间线（${outcomes.length}）▾</button>` : '<span></span>'}
              <div class="review-actions">
                ${canRecall ? `<button class="btn ghost small" data-agent-recall="${escHtml(d.decision_id)}">补撤原消息</button>` : ''}
                ${canReopen ? `<button class="btn ghost small" data-agent-reopen="${escHtml(d.decision_id)}">恢复待复核</button>` : ''}
                ${canUphold ? `<button class="btn ghost small" data-agent-uphold="${escHtml(d.decision_id)}">确认有效</button>` : ''}
                ${canUndo ? `<button class="btn danger-ghost small" data-agent-undo="${escHtml(d.decision_id)}">撤销回滚</button>` : ''}
              </div>
            </div>
            ${timelineHtml}
          </article>`;
      }).join('');
    }

    const policies = Array.isArray(data.policies) ? data.policies : [];
    if (policyEl) {
      if (!policies.length) {
        policyEl.innerHTML = '<div class="memory-empty">保存一次风控配置后将自动留档</div>';
      } else {
        policyEl.innerHTML = policies.map((p) => {
          const prevList = Array.isArray(p.diffPrev) ? p.diffPrev : null;
          const activeList = Array.isArray(p.diffActive) ? p.diffActive : [];
          let diffPrevHtml = '';
          if (prevList === null) {
            diffPrevHtml = '<div class="policy-diff-empty">初始基线快照</div>';
          } else if (!prevList.length) {
            diffPrevHtml = '<div class="policy-diff-empty">较上一版无风控参数变化</div>';
          } else {
            const shown = prevList.slice(0, 4).map((d) => `<span class="policy-diff-chip">${escHtml(d.summary)}</span>`).join('');
            const more = prevList.length > 4 ? `<span class="policy-diff-more">+${prevList.length - 4} 项</span>` : '';
            diffPrevHtml = `<div class="policy-diff-chips">${shown}${more}</div>`;
          }
          const comparePanelId = `policy-cmp-${p.version}`;
          const compareHtml = !p.active
            ? `<div class="policy-compare-panel" id="${escHtml(comparePanelId)}" hidden>${
              activeList.length
                ? `<div class="policy-compare-title">回滚到此版本将产生以下变更：</div>${activeList.map((d) => `<div class="policy-compare-item">• ${escHtml(d.summary)}</div>`).join('')}`
                : '<div class="policy-compare-title">与当前生效版本的风控参数一致</div>'
            }</div>`
            : '';
          return `
          <div class="policy-row">
            <div class="policy-info">
              <div class="policy-ver">
                <strong>v${escHtml(p.version)}</strong>
                ${p.active ? '<span class="r-badge upheld">当前生效</span>' : ''}
              </div>
              <div class="policy-meta">${escHtml(p.reason || '配置更新')} · ${escHtml(fmtTime(p.created_at))}</div>
              ${diffPrevHtml}
              ${compareHtml}
            </div>
            <div class="policy-actions">
              ${p.active ? '' : `<button class="btn ghost small" data-policy-compare="${escHtml(comparePanelId)}">对比当前</button>`}
              ${p.active ? '' : `<button class="btn ghost small" data-policy-rollback="${escHtml(p.version)}">回滚</button>`}
            </div>
          </div>`;
        }).join('');
      }
    }

    const reflEl = $('#agentReflectionList');
    if (reflEl) {
      const refls = Array.isArray(data.reflections) ? data.reflections : [];
      if (!refls.length) {
        reflEl.innerHTML = '<div class="memory-empty">暂无反思记忆</div>';
      } else {
        reflEl.innerHTML = refls.map((r) => `
          <div class="policy-row" style="${r.active ? '' : 'opacity:0.55'}">
            <div class="policy-info">
              <div class="policy-ver">
                <strong>${escHtml(r.category || '反思')}</strong>
                ${r.active ? '<span class="r-badge upheld">生效中</span>' : '<span class="r-badge revoked">已撤销</span>'}
              </div>
              <div class="policy-meta" style="color:var(--ink);margin-top:2px">${escHtml(r.content || '')}</div>
              <div class="policy-meta">${r.scope_id ? `群 ${escHtml(r.scope_id)} · ` : ''}${escHtml(fmtTime(r.created_at))}</div>
            </div>
            ${r.active
              ? `<button class="btn ghost small" style="white-space:nowrap;flex-shrink:0" data-reflection-revoke="${escHtml(r.id)}">撤销</button>`
              : `<button class="btn ghost small" style="white-space:nowrap;flex-shrink:0" data-reflection-restore="${escHtml(r.id)}">恢复</button>`}
          </div>
        `).join('');
      }
    }
  } catch (error) {
    listEl.innerHTML = `<div class="memory-empty">加载失败：${escHtml(error.message || error)}</div>`;
  }
}

function openReviewUndoModal(decisionId) {
  agentState.undoTargetId = decisionId;
  const modal = $('#reviewUndoModal');
  if ($('#reviewUndoTitle')) $('#reviewUndoTitle').textContent = `撤销处置 #${decisionId}`;
  const input = $('#reviewUndoInput');
  if (input) input.value = '';
  if (modal) modal.hidden = false;
  input?.focus();
}

function closeReviewUndoModal() {
  agentState.undoTargetId = '';
  const modal = $('#reviewUndoModal');
  if (modal) modal.hidden = true;
}

$('#refreshAgent')?.addEventListener('click', async () => {
  await loadAgentDecisions();
  showToast('已刷新处置复盘');
});

$('#agentDaysSeg')?.addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-days]');
  if (!btn) return;
  agentState.days = Number(btn.dataset.days) || 7;
  $$('#agentDaysSeg button').forEach((b) => b.classList.toggle('active', b === btn));
  loadAgentDecisions();
});

$('#agentStatusChips')?.addEventListener('click', (event) => {
  const chip = event.target.closest('button[data-status]');
  if (!chip) return;
  agentState.status = chip.dataset.status || '';
  $$('#agentStatusChips .chip').forEach((c) => c.classList.toggle('active', c === chip));
  loadAgentDecisions();
});

let agentGroupTimer = null;
$('#agentGroupFilter')?.addEventListener('input', (event) => {
  clearTimeout(agentGroupTimer);
  agentGroupTimer = setTimeout(() => {
    agentState.groupId = String(event.target.value || '').trim();
    loadAgentDecisions();
  }, 260);
});

$('#reviewQuickReasons')?.addEventListener('click', (event) => {
  const chip = event.target.closest('button[data-reason]');
  if (!chip) return;
  const input = $('#reviewUndoInput');
  if (input) input.value = chip.dataset.reason || '';
});

$('#reviewUndoClose')?.addEventListener('click', closeReviewUndoModal);
$('#reviewUndoCancel')?.addEventListener('click', closeReviewUndoModal);

function closeReviewRecallModal() {
  const modal = $('#reviewRecallModal');
  if (modal) modal.hidden = true;
}

$('#openManualRecall')?.addEventListener('click', () => {
  const modal = $('#reviewRecallModal');
  if ($('#reviewRecallGroup') && !$('#reviewRecallGroup').value && agentState.groupId) {
    $('#reviewRecallGroup').value = agentState.groupId;
  }
  if ($('#reviewRecallMsgId')) $('#reviewRecallMsgId').value = '';
  if ($('#reviewRecallReason')) $('#reviewRecallReason').value = '';
  if (modal) modal.hidden = false;
  $('#reviewRecallGroup')?.focus();
});
$('#reviewRecallClose')?.addEventListener('click', closeReviewRecallModal);
$('#reviewRecallCancel')?.addEventListener('click', closeReviewRecallModal);
$('#reviewRecallModal')?.addEventListener('click', (event) => {
  if (event.target.id === 'reviewRecallModal') closeReviewRecallModal();
});
$('#reviewRecallConfirm')?.addEventListener('click', async () => {
  const groupId = ($('#reviewRecallGroup')?.value || '').trim();
  const messageId = ($('#reviewRecallMsgId')?.value || '').trim();
  const reason = ($('#reviewRecallReason')?.value || '').trim() || 'WebUI 手动撤回';
  if (!groupId || !messageId) {
    showToast('请填写群号和消息 ID');
    return;
  }
  closeReviewRecallModal();
  try {
    const res = await apiPost('api/agent/decisions/recall', { groupId, messageId, reason });
    showToast(res.message || '已撤回');
    loadAgentDecisions();
  } catch (error) {
    showToast(`撤回失败：${error.message || error}`);
  }
});
$('#reviewUndoModal')?.addEventListener('click', (event) => {
  if (event.target.id === 'reviewUndoModal') closeReviewUndoModal();
});
$('#reviewUndoConfirm')?.addEventListener('click', async () => {
  const decisionId = agentState.undoTargetId;
  if (!decisionId) return;
  const reason = ($('#reviewUndoInput')?.value || '').trim() || 'WebUI 撤销回滚';
  closeReviewUndoModal();
  try {
    const res = await apiPost('api/agent/decisions/rollback', { decisionId, reason });
    showToast(res.message || '已撤销');
    loadAgentDecisions();
  } catch (error) {
    showToast(`撤销失败：${error.message || error}`);
  }
});

$('#agentDecisionList')?.addEventListener('click', async (event) => {
  const toggleBtn = event.target.closest('[data-toggle-tl]');
  if (toggleBtn) {
    const id = toggleBtn.getAttribute('data-toggle-tl');
    const tl = document.querySelector(`[data-timeline="${CSS.escape(id)}"]`);
    if (tl) tl.hidden = !tl.hidden;
    return;
  }
  const undoBtn = event.target.closest('[data-agent-undo]');
  if (undoBtn) {
    openReviewUndoModal(undoBtn.getAttribute('data-agent-undo'));
    return;
  }
  const upholdBtn = event.target.closest('[data-agent-uphold]');
  if (upholdBtn) {
    const decisionId = upholdBtn.getAttribute('data-agent-uphold');
    try {
      const res = await apiPost('api/agent/decisions/uphold', { decisionId, reason: 'WebUI 人工确认有效' });
      showToast(res.message || '已确认有效');
      loadAgentDecisions();
    } catch (error) {
      showToast(`操作失败：${error.message || error}`);
    }
    return;
  }
  const recallBtn = event.target.closest('[data-agent-recall]');
  if (recallBtn) {
    const decisionId = recallBtn.getAttribute('data-agent-recall');
    try {
      const res = await apiPost('api/agent/decisions/recall', { decisionId, reason: 'WebUI 补撤原消息' });
      showToast(res.message || '已撤回原消息');
      loadAgentDecisions();
    } catch (error) {
      showToast(`撤回失败：${error.message || error}`);
    }
    return;
  }
  const reopenBtn = event.target.closest('[data-agent-reopen]');
  if (reopenBtn) {
    const decisionId = reopenBtn.getAttribute('data-agent-reopen');
    try {
      const res = await apiPost('api/agent/decisions/reopen', { decisionId, reason: 'WebUI 恢复待复核' });
      showToast(res.message || '已恢复待复核');
      loadAgentDecisions();
    } catch (error) {
      showToast(`恢复失败：${error.message || error}`);
    }
  }
});

$('#agentPolicyList')?.addEventListener('click', async (event) => {
  const cmpBtn = event.target.closest('[data-policy-compare]');
  if (cmpBtn) {
    const panelId = cmpBtn.getAttribute('data-policy-compare');
    const panel = panelId ? document.getElementById(panelId) : null;
    if (panel) {
      const opening = panel.hidden;
      panel.hidden = !opening;
      cmpBtn.textContent = opening ? '收起对比' : '对比当前';
    }
    return;
  }
  const btn = event.target.closest('[data-policy-rollback]');
  if (!btn) return;
  const targetVersion = Number(btn.getAttribute('data-policy-rollback'));
  try {
    const res = await apiPost('api/agent/policies/rollback', { targetVersion, reason: 'WebUI 回滚策略' });
    showToast(res.message || '已回滚策略');
    loadAgentDecisions();
  } catch (error) {
    showToast(`策略回滚失败：${error.message || error}`);
  }
});

$('#agentReflectionList')?.addEventListener('click', async (event) => {
  const revokeBtn = event.target.closest('[data-reflection-revoke]');
  if (revokeBtn) {
    const id = Number(revokeBtn.getAttribute('data-reflection-revoke'));
    if (!id) return;
    try {
      const res = await apiPost('api/agent/reflections/revoke', { id });
      showToast(res.message || '已撤销反思记忆');
      loadAgentDecisions();
    } catch (error) {
      showToast(`撤销失败：${error.message || error}`);
    }
    return;
  }
  const restoreBtn = event.target.closest('[data-reflection-restore]');
  if (restoreBtn) {
    const id = Number(restoreBtn.getAttribute('data-reflection-restore'));
    if (!id) return;
    try {
      const res = await apiPost('api/agent/reflections/restore', { id });
      showToast(res.message || '已恢复反思记忆');
      loadAgentDecisions();
    } catch (error) {
      showToast(`恢复失败：${error.message || error}`);
    }
  }
});

// ---------------------------------------------------------------- SSE 实时推送与低频兜底

const liveState = { enabled: true, connected: false, source: null, timer: null, debounce: null };

function renderLivePill() {
  const pill = $('#liveStreamToggle');
  if (!pill) return;
  pill.classList.toggle('online', liveState.enabled && liveState.connected);
  pill.classList.toggle('offline', !liveState.enabled);
  const b = pill.querySelector('b');
  if (b) {
    b.textContent = !liveState.enabled ? '实时已暂停' : (liveState.connected ? '实时推送' : '连接中');
  }
}

function isModalOpen() {
  return Boolean(
    ($('#reviewUndoModal') && !$('#reviewUndoModal').hidden)
    || ($('#reviewRecallModal') && !$('#reviewRecallModal').hidden)
    || ($('#memoryModal') && !$('#memoryModal').hidden),
  );
}

function refreshActivePageSilently(topic = 'all') {
  if (!liveState.enabled || document.hidden || isModalOpen()) return;
  clearTimeout(liveState.debounce);
  liveState.debounce = setTimeout(() => {
    if (!liveState.enabled || document.hidden || isModalOpen()) return;
    if (document.querySelector('#page-agent.active') && (topic === 'agent' || topic === 'all')) {
      loadAgentDecisions();
    } else if (document.querySelector('#page-overview.active') && (topic === 'monitor' || topic === 'all')) {
      initOverview();
      loadTrend(Number($('#trendRange')?.value) || 7);
    } else if (document.querySelector('#page-monitor.active') && (topic === 'monitor' || topic === 'all')) {
      initMonitor();
    } else if (document.querySelector('#page-memory.active') && (topic === 'memory' || topic === 'all')) {
      loadMemory(false);
    }
    if (topic === 'all') refreshStatus();
  }, 350);
}

function connectLiveStream() {
  if (!liveState.enabled || typeof EventSource !== 'function') return;
  try { liveState.source?.close(); } catch { /* ignore */ }
  const es = new EventSource(apiPath('api/stream'));
  liveState.source = es;
  es.addEventListener('connected', () => {
    liveState.connected = true;
    renderLivePill();
  });
  es.addEventListener('update', (event) => {
    liveState.connected = true;
    renderLivePill();
    let topic = 'all';
    try { topic = JSON.parse(event.data || '{}').topic || 'all'; } catch { /* ignore */ }
    refreshActivePageSilently(topic);
  });
  es.onerror = () => {
    liveState.connected = false;
    renderLivePill();
  };
}

$('#liveStreamToggle')?.addEventListener('click', () => {
  liveState.enabled = !liveState.enabled;
  if (!liveState.enabled) {
    try { liveState.source?.close(); } catch { /* ignore */ }
    liveState.source = null;
    liveState.connected = false;
    showToast('已暂停实时推送');
  } else {
    connectLiveStream();
    refreshActivePageSilently('all');
    showToast('已恢复实时推送');
  }
  renderLivePill();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && liveState.enabled) refreshActivePageSilently('all');
});

setInterval(() => {
  if (liveState.enabled && !document.hidden) refreshActivePageSilently('all');
}, 20_000);

renderLivePill();
connectLiveStream();

// ---------------------------------------------------------------- 启动

initOverview().then(() => loadTrend(Number($('#trendRange')?.value) || 7));
initMemoryData();
initMainSchema();
initDynamicNav().then(() => {
  initPluginNav();
  const target = params.get('page');
  if (target && target.startsWith('dyn:')) go(target);
});
loadLogs();
