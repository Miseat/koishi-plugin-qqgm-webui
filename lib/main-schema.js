/**
 * 用主插件导出的 Config Schema 自动生成完整配置页，避免手写“残疾版”。
 * 写入仍是只改主插件配置块的字段级编辑，保留其他 YAML。
 */
const fs = require('node:fs');
const path = require('node:path');
let yaml = null;
try { yaml = require('js-yaml'); } catch { /* optional */ }
const {
  QUICK_MAIN_KEY_SET,
  getSuiteRuntime,
  findSuiteInstance,
  setSuiteField,
  readSuiteMainValues,
} = require('./suite');

const KEY_RE = /^(\s*)'?@nestim\/(?:koishi-plugin-)?qq-group-manager(?::[^']*)?'?\s*:\s*$/;

function loadMainPlugin(ctx) {
  try {
    return require('@nestim/koishi-plugin-qq-group-manager');
  } catch {
    const suite = getSuiteRuntime(ctx);
    if (suite && typeof suite.loadPackage === 'function') {
      try {
        return suite.loadPackage('@nestim/koishi-plugin-qq-group-manager') || null;
      } catch { /* ignore */ }
    }
    return null;
  }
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

function fieldInfo(key, field) {
  const meta = field.meta || {};
  const type = String(field.type || 'string');
  const options = [];
  if (type === 'union') {
    for (const match of String(field).matchAll(/"([^"]+)"/g)) options.push(match[1]);
  }
  const { label, description } = splitLabelAndDesc(key, meta.description || '');
  const defaultValue = meta.default;
  const long = type === 'string' && (
    /prompt|system|persona|template|greeting|welcome|instruction|rule/i.test(key)
    || (typeof defaultValue === 'string' && defaultValue.length > 60)
  );
  let arrayOf = null;
  let itemFields = [];
  if (type === 'array') {
    if (/^string\[\]/.test(String(field))) arrayOf = 'string';
    else if (field.inner && field.inner.dict) {
      arrayOf = 'object';
      itemFields = Object.keys(field.inner.dict)
        .filter((name) => name !== 'guildId')
        .map((name) => fieldInfo(name, field.inner.dict[name]));
    }
  }
  return {
    key,
    label,
    type,
    description,
    default: defaultValue,
    options,
    sensitive: /key|token|secret|password/i.test(key),
    hidden: meta.hidden === true,
    json: type === 'array' || type === 'object' || type === 'intersect',
    long,
    arrayOf,
    itemFields,
    list: arrayOf === 'string',
    objectList: arrayOf === 'object',
    scored: /bannedWords|strongKeywords/.test(key),
  };
}

function inferGroupRuleSection(key, topGroupTitle) {
  const name = String(key || '').trim();
  const groupTitle = String(topGroupTitle || '').trim();
  if (['bannedWords', 'whitelistKeywords', 'strongKeywords', 'whitelistOnlyOwners'].includes(name)
    || /(?:bannedWord|strongKeyword|whitelist)/i.test(name)) {
    return 'words';
  }
  if (/joinrequest/i.test(name)) return 'join';
  if (/blacklist/i.test(name)) return 'blacklist';
  // AI 语义管控优先归入消息管控，避免被 ai* 前缀或 AI 分组误判
  if (/^aiModeration/i.test(name)) return 'moderation';
  if (/^AI\b|AI\s*/i.test(groupTitle)) return 'ai';
  if (groupTitle === '消息管控' || groupTitle === '自动管控') return 'moderation';
  if (groupTitle === '黑名单') return 'blacklist';
  if (/^(?:enableAi|ai[A-Z]|topicCache)/.test(name)) return 'ai';
  if (/^(?:dryRun|block|autoDelete|sendViolation|autoMute|autoKick|autoViolation)/i.test(name)) {
    return 'moderation';
  }
  return 'other';
}

function groups(ctx) {
  const plugin = loadMainPlugin(ctx);
  if (!plugin || !plugin.Config || !Array.isArray(plugin.Config.list)) return [];
  const topGroupByKey = new Map();
  for (const group of plugin.Config.list) {
    const title = (group.meta && group.meta.description) || '配置';
    const dict = group.dict || {};
    for (const key of Object.keys(dict)) {
      if (!topGroupByKey.has(key)) topGroupByKey.set(key, title);
    }
  }
  return plugin.Config.list.map((group) => {
    const dict = group.dict || {};
    const fields = Object.keys(dict)
      .map((key) => fieldInfo(key, dict[key]))
      .filter((field) => !field.hidden);
    for (const field of fields) {
      if (field.key === 'groupRules' && Array.isArray(field.itemFields)) {
        for (const item of field.itemFields) {
          item.section = inferGroupRuleSection(item.key, topGroupByKey.get(item.key));
        }
      }
    }
    return {
      title: (group.meta && group.meta.description) || '配置',
      fields,
    };
  });
}

function findBlock(lines) {
  const start = lines.findIndex((line) => KEY_RE.test(line));
  if (start < 0) throw new Error('未找到主插件配置块');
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

function setField(lines, key, value) {
  const block = findBlock(lines);
  const indent = ' '.repeat(block.indent + 2);
  const re = new RegExp(`^(\\s*)${key}\\s*:`);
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
  // 删掉旧字段的多行子内容
  let end = index + 1;
  while (end < block.end) {
    const current = (lines[end].match(/^\s*/) || [''])[0].length;
    if (!lines[end].trim() || current > fieldIndent.length) { end += 1; continue; }
    break;
  }
  lines.splice(index, end - index, line);
}

function readMainConfig(ctx) {
  const file = path.join(ctx.baseDir || process.cwd(), 'koishi.yml');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* ignore */ }
  const values = {};
  if (yaml) {
    try {
      const doc = yaml.load(text) || {};
      const plugins = doc.plugins || {};
      const key = Object.keys(plugins).find((name) => (
        !String(name).startsWith('~')
        && (name.includes('@nestim/qq-group-manager') || name.includes('@nestim/koishi-plugin-qq-group-manager'))
      ));
      if (key) {
        Object.assign(values, plugins[key] || {});
      } else {
        const suiteInstance = findSuiteInstance(doc);
        if (suiteInstance) {
          Object.assign(values, readSuiteMainValues(plugins[suiteInstance]));
        }
      }
    } catch { /* ignore */ }
  }
  return { values, file };
}

function writeMainValues(ctx, input) {
  const schema = groups(ctx);
  const allowed = new Set();
  for (const group of schema) for (const field of group.fields) allowed.add(field.key);
  const updates = {};
  for (const [key, value] of Object.entries(input || {})) {
    if (!allowed.has(key) || value === undefined) continue;
    updates[key] = value;
  }
  if (!Object.keys(updates).length) throw new Error('没有可写入的主插件字段');
  const file = path.join(ctx.baseDir || process.cwd(), 'koishi.yml');
  const before = fs.readFileSync(file, 'utf8');
  const lines = before.split(/\r?\n/);
  const hasStandalone = lines.some((line) => KEY_RE.test(line));
  if (hasStandalone) {
    for (const [key, value] of Object.entries(updates)) setField(lines, key, value);
  } else {
    const doc = yaml ? (yaml.load(before) || {}) : {};
    const suiteInstance = findSuiteInstance(doc);
    if (!suiteInstance) throw new Error('未找到主插件配置块');
    for (const [key, value] of Object.entries(updates)) {
      const subKey = QUICK_MAIN_KEY_SET.has(key) ? null : 'main';
      setSuiteField(lines, suiteInstance, subKey, key, value);
    }
  }
  const next = lines.join('\n');
  if (yaml) yaml.load(next);
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const backup = `${file}.bak-mainconfig-${stamp}`;
  fs.copyFileSync(file, backup);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, next, 'utf8');
  fs.renameSync(tmp, file);
  return { backup, keys: Object.keys(updates) };
}

module.exports = { groups, readMainConfig, writeMainValues, inferGroupRuleSection, splitLabelAndDesc };
