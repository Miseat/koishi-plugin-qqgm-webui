/**
 * 全家桶元包（koishi-plugin-qq-chat-agent）兼容辅助：
 * - 读取运行时契约 ctx.root.get('qqChatAgentSuite')
 * - 定位 koishi.yml 中的 qq-chat-agent 配置块并支持顶层快捷字段与嵌套子插件块读写
 */
let yaml = null;
try { yaml = require('js-yaml'); } catch { /* optional */ }

const SUITE_KEY_RE = /^(\s*)'?(?:koishi-plugin-)?qq-chat-agent(?::[^']*)?'?\s*:\s*(?:\{\s*\}\s*)?$/;

const QUICK_MAIN_KEYS = [
  'enableAiReply',
  'aiProvider',
  'aiBaseUrl',
  'aiApiKey',
  'aiModel',
  'aiAgentName',
  'aiSystemPrompt',
  'enableAiModeration',
];

const QUICK_MAIN_KEY_SET = new Set(QUICK_MAIN_KEYS);

const SUB_KEY_MAP = {
  '@nestim/koishi-plugin-qq-group-manager': 'main',
  '@nestim/koishi-plugin-qqgm-sqlite': 'sqlite',
  '@nestim/koishi-plugin-qqgm-memory': 'sqlite',
  '@nestim/koishi-plugin-qqgm-webui': 'webui',
  '@nestim/koishi-plugin-qqgm-monitor': 'monitor',
  '@nestim/koishi-plugin-qqgm-chat-style': 'chatStyle',
  '@nestim/koishi-plugin-qqgm-meme': 'meme',
  '@nestim/koishi-plugin-qqgm-private': 'private',
};

const SUITE_TOGGLE_DEFAULTS = {
  '@nestim/koishi-plugin-qq-group-manager': [null, true],
  '@nestim/koishi-plugin-qqgm-sqlite': ['enableSqlite', true],
  '@nestim/koishi-plugin-qqgm-webui': ['enableWebui', true],
  '@nestim/koishi-plugin-qqgm-monitor': ['enableMonitor', true],
  '@nestim/koishi-plugin-qqgm-chat-style': ['enableChatStyle', false],
  '@nestim/koishi-plugin-qqgm-meme': ['enableMeme', false],
  '@nestim/koishi-plugin-qqgm-private': ['enablePrivate', false],
};

function escapeRe(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getSuiteRuntime(ctx) {
  try {
    if (ctx && ctx.root && typeof ctx.root.get === 'function') {
      const value = ctx.root.get('qqChatAgentSuite');
      if (value) return value;
    }
  } catch { /* ignore */ }
  try {
    if (ctx && typeof ctx.get === 'function') {
      return ctx.get('qqChatAgentSuite') || null;
    }
  } catch { /* ignore */ }
  return null;
}

function findSuiteInstance(doc) {
  const plugins = (doc && doc.plugins) || {};
  for (const key of Object.keys(plugins)) {
    const raw = String(key);
    if (raw.startsWith('~')) continue;
    const base = raw.split(':')[0];
    if (base === 'qq-chat-agent' || base === 'koishi-plugin-qq-chat-agent') {
      return raw;
    }
  }
  return null;
}

function suitePluginEnabled(doc, pkg) {
  const instance = findSuiteInstance(doc);
  if (!instance) return false;
  const spec = SUITE_TOGGLE_DEFAULTS[pkg];
  if (!spec) return false;
  const [toggleKey, defaultVal] = spec;
  if (!toggleKey) return true;
  const obj = doc.plugins[instance] || {};
  if (typeof obj[toggleKey] === 'boolean') return obj[toggleKey];
  return defaultVal;
}

function serializeYamlScalar(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function findBlockInRange(lines, headerRe, rangeStart, rangeEnd) {
  let start = -1;
  for (let i = rangeStart; i < rangeEnd; i += 1) {
    if (headerRe.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  const indent = (lines[start].match(/^\s*/) || [''])[0].length;
  let end = start + 1;
  while (end < rangeEnd) {
    const line = lines[end];
    if (!line.trim()) {
      end += 1;
      continue;
    }
    const current = (line.match(/^\s*/) || [''])[0].length;
    if (current <= indent && !line.trim().startsWith('#')) break;
    end += 1;
  }
  return { start, end, indent };
}

function insertAtEndOfBlock(lines, block, newLines) {
  let pos = block.end;
  while (pos > block.start + 1 && !lines[pos - 1].trim()) {
    pos -= 1;
  }
  lines.splice(pos, 0, ...newLines);
}

function normalizeInlineEmptyBlockHeader(lines, headerIdx) {
  const line = lines[headerIdx];
  const emptyObjMatch = /^(\s*[^:]+(?::[^:{}]*)?\s*:)\s*\{\s*\}\s*$/.exec(line);
  if (emptyObjMatch) {
    lines[headerIdx] = emptyObjMatch[1];
    return;
  }
  const inlineMatch = /^(\s*)([^:]+(?::[^:{}]*)?)\s*:\s*(\{.+\})\s*$/.exec(line);
  if (inlineMatch && yaml) {
    try {
      const parsed = yaml.load(inlineMatch[3]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const childIndent = ' '.repeat(inlineMatch[1].length + 2);
        const expanded = [`${inlineMatch[1]}${inlineMatch[2]}:`];
        for (const [k, v] of Object.entries(parsed)) {
          expanded.push(`${childIndent}${k}: ${serializeYamlScalar(v)}`);
        }
        lines.splice(headerIdx, 1, ...expanded);
      }
    } catch { /* ignore */ }
  }
}

function setFieldInBlock(lines, block, key, value) {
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
  const line = `${fieldIndent}${key}: ${serializeYamlScalar(value)}`;
  if (index < 0) {
    insertAtEndOfBlock(lines, block, [`${indent}${key}: ${serializeYamlScalar(value)}`]);
    return;
  }
  let end = index + 1;
  while (end < block.end) {
    const current = (lines[end].match(/^\s*/) || [''])[0].length;
    if (!lines[end].trim() || current > fieldIndent.length) {
      end += 1;
      continue;
    }
    break;
  }
  lines.splice(index, end - index, line);
}

/**
 * 在 koishi.yml 的 `qq-chat-agent` 实例块中写入字段。
 * subKey 为 null 时写到实例块顶层；否则写到 `subKey:` 嵌套子块下（不存在则自动创建）。
 */
function setSuiteField(lines, suiteInstance, subKey, key, value) {
  const suiteHeaderRe = new RegExp(`^(\\s*)'?${escapeRe(suiteInstance)}'?\\s*:\\s*(?:\\{.*\\}\\s*)?$`);
  let suiteBlock = findBlockInRange(lines, suiteHeaderRe, 0, lines.length);
  if (!suiteBlock) throw new Error(`未找到全家桶配置块 ${suiteInstance}`);
  normalizeInlineEmptyBlockHeader(lines, suiteBlock.start);
  suiteBlock = findBlockInRange(lines, suiteHeaderRe, 0, lines.length);

  if (!subKey) {
    setFieldInBlock(lines, suiteBlock, key, value);
    return;
  }

  const subHeaderRe = new RegExp(`^(\\s*)${escapeRe(subKey)}\\s*:\\s*(?:\\{.*\\}\\s*)?$`);
  let subBlock = findBlockInRange(lines, subHeaderRe, suiteBlock.start + 1, suiteBlock.end);
  if (!subBlock) {
    const subIndent = ' '.repeat(suiteBlock.indent + 2);
    const fieldIndent = ' '.repeat(suiteBlock.indent + 4);
    insertAtEndOfBlock(lines, suiteBlock, [
      `${subIndent}${subKey}:`,
      `${fieldIndent}${key}: ${serializeYamlScalar(value)}`,
    ]);
    return;
  }

  normalizeInlineEmptyBlockHeader(lines, subBlock.start);
  suiteBlock = findBlockInRange(lines, suiteHeaderRe, 0, lines.length);
  subBlock = findBlockInRange(lines, subHeaderRe, suiteBlock.start + 1, suiteBlock.end);
  setFieldInBlock(lines, subBlock, key, value);
}

function readSuiteMainValues(suiteObj) {
  const src = suiteObj && typeof suiteObj === 'object' ? suiteObj : {};
  const main = src.main && typeof src.main === 'object' ? { ...src.main } : {};
  for (const key of QUICK_MAIN_KEYS) {
    if (src[key] !== undefined) main[key] = src[key];
  }
  if (main.enableAiReply === undefined) main.enableAiReply = true;
  if (src.enableSqlite !== false && (main.databaseBackend == null || main.databaseBackend === 'builtin')) {
    main.databaseBackend = 'qqgm-sqlite';
  }
  return main;
}

module.exports = {
  SUITE_KEY_RE,
  QUICK_MAIN_KEYS,
  QUICK_MAIN_KEY_SET,
  SUB_KEY_MAP,
  getSuiteRuntime,
  findSuiteInstance,
  suitePluginEnabled,
  setSuiteField,
  readSuiteMainValues,
};
