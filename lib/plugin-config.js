/**
 * 附属插件配置：直接读插件导出的 Config Schema，生成字段（含说明）。
 *
 * - 值来自 koishi.yml 的插件实例块（如 `@nestim/qqgm-memory:xxxx`）；
 * - 写入只改该块内的字段，保留其它插件与注释，写前备份；
 * - 没安装的插件返回 available:false，由前端给安装入口。
 */
const fs = require('node:fs');
const path = require('node:path');
let yaml = null;
try { yaml = require('js-yaml'); } catch { /* optional */ }
const {
  QUICK_MAIN_KEY_SET,
  SUB_KEY_MAP,
  getSuiteRuntime,
  findSuiteInstance,
  setSuiteField,
  readSuiteMainValues,
} = require('./suite');

const KNOWN = [
  { id: 'qq-group-manager', name: '@nestim/koishi-plugin-qq-group-manager', title: '主插件' },
  { id: 'qqgm-webui', name: '@nestim/koishi-plugin-qqgm-webui', title: 'WebUI' },
  { id: 'qqgm-sqlite', name: '@nestim/koishi-plugin-qqgm-sqlite', title: '数据库' },
  { id: 'qqgm-memory', name: '@nestim/koishi-plugin-qqgm-memory', title: '记忆管理' },
  { id: 'qqgm-monitor', name: '@nestim/koishi-plugin-qqgm-monitor', title: '监控' },
  { id: 'qqgm-meme', name: '@nestim/koishi-plugin-qqgm-meme', title: '表情包' },
  { id: 'qqgm-chat-style', name: '@nestim/koishi-plugin-qqgm-chat-style', title: '聊天风格' },
  { id: 'qqgm-private', name: '@nestim/koishi-plugin-qqgm-private', title: '私聊' },
];

function escapeRe(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shortName(pkg) {
  return String(pkg || '').replace('@nestim/koishi-plugin-', '').replace('@nestim/', '');
}

function knownByPackage(pkg) {
  return KNOWN.find((item) => item.name === pkg) || null;
}

function instanceOf(doc, pkg) {
  const plugins = (doc && doc.plugins) || {};
  const short = shortName(pkg);
  const aliases = new Set([pkg, `@nestim/${short}`, `@nestim/koishi-plugin-${short}`]);
  for (const key of Object.keys(plugins)) {
    if (aliases.has(String(key).split(':')[0])) return key;
  }
  return null;
}

function splitLabelAndDesc(key, rawDescription) {
  const text = String(rawDescription || '').replace(/\s+/g, ' ').trim();
  if (!text) return { label: key, description: '' };
  const colonMatch = /^([^：:。！？!?]{2,24})[：:]\s*(.+)$/.exec(text);
  if (colonMatch && !/^https?$/i.test(colonMatch[1].trim())) {
    return {
      label: colonMatch[1].trim(),
      description: colonMatch[2].trim(),
    };
  }
  const first = text.split(/[：:（(，,。；;]/)[0].trim();
  const label = (first && first.length >= 2 && first.length <= 28 && !/^https?$/i.test(first)) ? first : key;
  const stripped = text.replace(/[。！!]+$/, '').trim();
  return {
    label,
    description: stripped === label ? '' : text,
  };
}

const LABELS = {
  from: '原文',
  to: '替换为',
  term: '术语',
  meaning: '含义',
  style: '风格',
  probability: '概率',
  enabled: '启用',
  maxChars: '字数上限',
  maxLines: '行数上限',
  groupId: '群号',
  systemPrompt: '系统提示词',
  primaryStyle: '主风格',
  extraStyles: '追加风格',
  bannedPatterns: '删除词/短语',
  replacements: '字面替换',
  glossary: '术语解释',
  allowedUsers: '只回复这些 QQ 号',
  blockedUsers: '不回复这些 QQ 号',
  allowedUserIds: '允许的用户 ID',
  dbFile: 'SQLite 文件',
  bannedWords: '违禁词',
  whitelistKeywords: '白名单关键词',
  strongKeywords: '强关键词',
  bannedWordScoreThreshold: '违禁词阈值',
};

function fieldInfo(key, field, groupTitle) {
  const meta = (field && field.meta) || {};
  const type = String((field && field.type) || 'string');
  const options = [];
  if (type === 'union') {
    for (const match of String(field).matchAll(/"([^"]+)"|(-?\d+(?:\.\d+)?)/g)) {
      options.push(match[1] ?? match[2]);
    }
  } else if (type === 'const') {
    const value = meta.default;
    if (value != null) options.push(String(value));
  }
  const split = splitLabelAndDesc(key, meta.description || '');
  const label = LABELS[key] || split.label;
  let description = split.description;
  if (LABELS[key]) {
    const rawText = String(meta.description || '').replace(/\s+/g, ' ').trim();
    const esc = LABELS[key].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefixRe = new RegExp(`^${esc}[：:]\\s*`);
    if (prefixRe.test(rawText)) description = rawText.replace(prefixRe, '').trim();
    else description = rawText.replace(/[。！!]+$/, '').trim() === LABELS[key] ? '' : rawText;
  }
  const defaultValue = meta.default;
  const long = type === 'string' && (
    meta.role === 'textarea'
    || /prompt|system|persona|template|greeting|welcome|instruction|rule|meaning/i.test(key)
    || (typeof defaultValue === 'string' && defaultValue.length > 60)
  );

  let list = false;
  let objectList = false;
  let itemFields = [];
  let objectFields = [];
  if (type === 'array') {
    if (/^string\[\]/.test(String(field))) {
      list = true;
    } else if (field.inner && field.inner.dict) {
      objectList = true;
      itemFields = Object.keys(field.inner.dict)
        .map((name) => fieldInfo(name, field.inner.dict[name], groupTitle))
        .filter((info) => !info.hidden);
    }
  } else if (type === 'object' && field.dict) {
    objectFields = Object.keys(field.dict)
      .map((name) => fieldInfo(name, field.dict[name], groupTitle))
      .filter((info) => !info.hidden);
  }

  return {
    key,
    group: groupTitle || '',
    label,
    type,
    description,
    default: defaultValue,
    options,
    numericUnion: type === 'union' && options.length > 0 && options.every((opt) => /^-?\d+(?:\.\d+)?$/.test(opt)),
    hidden: meta.hidden === true,
    sensitive: /key|token|secret|password/i.test(key),
    required: meta.required === true,
    long,
    list,
    objectList,
    itemFields,
    objectFields,
    scored: /bannedWords|strongKeywords/.test(key),
    json: !list && !objectList && !objectFields.length && (
      type === 'array' || type === 'object' || type === 'intersect'
    ),
  };
}

function loadPlugin(pkg, ctx) {
  try {
    const mod = require(pkg);
    return mod && typeof mod === 'object' ? mod : null;
  } catch {
    const suite = getSuiteRuntime(ctx);
    if (suite && typeof suite.loadPackage === 'function') {
      try {
        const mod = suite.loadPackage(pkg);
        return mod && typeof mod === 'object' ? mod : null;
      } catch { /* ignore */ }
    }
    return null;
  }
}

function pluginVersion(pkg, ctx) {
  try {
    const info = require(`${pkg}/package.json`);
    return info && info.version ? String(info.version) : null;
  } catch {
    const suite = getSuiteRuntime(ctx);
    if (suite && typeof suite.loadPackageJson === 'function') {
      try {
        const info = suite.loadPackageJson(pkg);
        return info && info.version ? String(info.version) : null;
      } catch { /* ignore */ }
    }
    return null;
  }
}

function flattenFields(config) {
  if (!config) return [];
  if (Array.isArray(config.list)) {
    const out = [];
    for (const group of config.list) {
      const title = (group.meta && group.meta.description) || '';
      const dict = group.dict || {};
      for (const key of Object.keys(dict)) {
        const info = fieldInfo(key, dict[key], title);
        if (!info.hidden) out.push(info);
      }
    }
    return out;
  }
  const dict = config.dict || {};
  return Object.keys(dict)
    .map((key) => fieldInfo(key, dict[key], ''))
    .filter((field) => !field.hidden);
}

function readFile(ctx) {
  const file = path.join(ctx.baseDir || process.cwd(), 'koishi.yml');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* ignore */ }
  return { file, text };
}

function readDoc(text) {
  if (!yaml) return {};
  try { return yaml.load(text) || {}; } catch { return {}; }
}

function findBlock(lines, instance) {
  const re = new RegExp(`^(\\s*)'?${escapeRe(instance)}'?\\s*:\\s*$`);
  const start = lines.findIndex((line) => re.test(line));
  if (start < 0) throw new Error(`未找到插件配置块 ${instance}`);
  const indent = (lines[start].match(/^\s*/) || [''])[0].length;
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (!line.trim()) { end += 1; continue; }
    const current = (line.match(/^\s*/) || [''])[0].length;
    if (current <= indent && !line.trim().startsWith('#')) break;
    end += 1;
  }
  return { start, end, indent };
}

function serialize(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function setField(lines, instance, key, value) {
  const block = findBlock(lines, instance);
  const indent = ' '.repeat(block.indent + 2);
  const re = new RegExp(`^(\\s*)${escapeRe(key)}\\s*:`);
  let index = -1;
  let fieldIndent = indent;
  for (let i = block.start + 1; i < block.end; i += 1) {
    const match = re.exec(lines[i]);
    if (match) {
      index = i;
      fieldIndent = match[1];
      break;
    }
  }
  const line = `${fieldIndent}${key}: ${serialize(value)}`;
  if (index < 0) {
    lines.splice(block.end, 0, `${indent}${key}: ${serialize(value)}`);
    return;
  }
  let end = index + 1;
  while (end < block.end) {
    const current = (lines[end].match(/^\s*/) || [''])[0].length;
    if (!lines[end].trim() || current > fieldIndent.length) { end += 1; continue; }
    break;
  }
  lines.splice(index, end - index, line);
}

function migrateStyleAmounts(values) {
  const fixList = (list) => (Array.isArray(list) ? list.map((item) => {
    if (!item || typeof item !== 'object') return item;
    if (item.probability == null && [0, 25, 50, 75].includes(Number(item.amount))) {
      return { ...item, probability: Number(item.amount) / 100 };
    }
    return item;
  }) : list);
  return {
    ...values,
    extraStyles: fixList(values.extraStyles),
    groups: Array.isArray(values.groups) ? values.groups.map((group) => ({
      ...group,
      extraStyles: fixList(group?.extraStyles),
    })) : values.groups,
  };
}

function readPluginConfig(ctx, pkg) {
  const known = knownByPackage(pkg);
  if (!known && !/^@nestim\/koishi-plugin-[a-z0-9-]+$/.test(pkg)) {
    throw new Error('只支持 @nestim/koishi-plugin-* 插件');
  }
  const mod = loadPlugin(pkg, ctx);
  const installed = !!mod;
  const { file, text } = readFile(ctx);
  const doc = readDoc(text);
  const instance = instanceOf(doc, pkg);
  const plugins = doc.plugins || {};
  const suiteInstance = !instance ? findSuiteInstance(doc) : null;
  const suiteSubKey = suiteInstance ? SUB_KEY_MAP[pkg] : null;
  let values = {};
  let resolvedInstance = instance;
  let configured = !!instance;
  if (instance) {
    values = plugins[instance] || {};
  } else if (suiteInstance && suiteSubKey) {
    const suiteObj = plugins[suiteInstance] || {};
    if (pkg === '@nestim/koishi-plugin-qq-group-manager') {
      values = readSuiteMainValues(suiteObj);
    } else {
      const subObj = suiteObj[suiteSubKey];
      values = subObj && typeof subObj === 'object' ? { ...subObj } : {};
    }
    resolvedInstance = `${suiteInstance}.${suiteSubKey}`;
    configured = true;
  }
  const fields = flattenFields(mod && mod.Config);
  if (pkg.includes('qqgm-chat-style')) values = migrateStyleAmounts(values);
  return {
    available: installed,
    installed,
    configured,
    name: pkg,
    title: known ? known.title : shortName(pkg),
    version: installed ? pluginVersion(pkg, ctx) : null,
    instance: resolvedInstance,
    suiteInstance: (!instance && suiteInstance && suiteSubKey) ? suiteInstance : null,
    suiteSubKey: (!instance && suiteInstance && suiteSubKey) ? suiteSubKey : null,
    file,
    fields,
    values: values && typeof values === 'object' ? values : {},
  };
}

function writePluginConfig(ctx, pkg, input) {
  const info = readPluginConfig(ctx, pkg);
  if (!info.installed) throw new Error(`${pkg} 未安装`);
  if (!info.instance) throw new Error(`${shortName(pkg)} 还没有在 koishi.yml 里启用，先在 Koishi 控制台启用它`);
  const allowed = new Set(info.fields.map((field) => field.key));
  const updates = {};
  for (const [key, value] of Object.entries(input || {})) {
    if (!allowed.has(key) || value === undefined) continue;
    if (info.fields.find((field) => field.key === key)?.sensitive && value === '__KEEP__') continue;
    updates[key] = value;
  }
  if (!Object.keys(updates).length) throw new Error('没有可写入的字段');
  const { file, text } = readFile(ctx);
  const lines = text.split(/\r?\n/);
  if (info.suiteInstance && info.suiteSubKey) {
    for (const [key, value] of Object.entries(updates)) {
      const targetSub = (pkg === '@nestim/koishi-plugin-qq-group-manager' && QUICK_MAIN_KEY_SET.has(key))
        ? null
        : info.suiteSubKey;
      setSuiteField(lines, info.suiteInstance, targetSub, key, value);
    }
  } else {
    for (const [key, value] of Object.entries(updates)) setField(lines, info.instance, key, value);
  }
  const next = lines.join('\n');
  if (yaml) yaml.load(next);
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const backup = `${file}.bak-plugin-${stamp}`;
  fs.copyFileSync(file, backup);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, next, 'utf8');
  fs.renameSync(tmp, file);
  return { backup, keys: Object.keys(updates), instance: info.instance };
}

module.exports = {
  KNOWN,
  readPluginConfig,
  writePluginConfig,
  flattenFields,
  migrateStyleAmounts,
  shortName,
};
