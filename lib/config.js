/**
 * 只改主插件记忆相关的两个字段；先备份，再原子写。
 * 不重写整份 YAML，保留注释和插件顺序。
 */
const fs = require('node:fs');
const path = require('node:path');
let yaml = null;
try { yaml = require('js-yaml'); } catch { /* 没装 js-yaml 时跳过语法校验 */ }
const { findSuiteInstance, setSuiteField, readSuiteMainValues } = require('./suite');

const KEY_RE = /^(\s*)'?@nestim\/(?:koishi-plugin-)?qq-group-manager(?::[^']*)?'?\s*:\s*$/;

function findBlock(lines) {
  const start = lines.findIndex((line) => KEY_RE.test(line));
  if (start < 0) throw new Error('未找到主插件配置块 @nestim/qq-group-manager');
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

function readValue(lines, block, key) {
  const re = new RegExp(`^\\s*${key}\\s*:\\s*(.*)$`);
  for (let i = block.start + 1; i < block.end; i += 1) {
    const match = re.exec(lines[i]);
    if (match) return match[1].replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '');
  }
  return null;
}

function setValue(lines, key, value) {
  const block = findBlock(lines);
  const re = new RegExp(`^(\\s*)${key}\\s*:\\s*.*$`);
  let found = false;
  for (let i = block.start + 1; i < block.end; i += 1) {
    const match = re.exec(lines[i]);
    if (match) {
      lines[i] = `${match[1]}${key}: ${value}`;
      found = true;
      break;
    }
  }
  if (!found) {
    const indent = ' '.repeat(block.indent + 2);
    lines.splice(block.end, 0, `${indent}${key}: ${value}`);
  }
}

function readMemoryConfig(ctx) {
  const file = path.join(ctx.baseDir || process.cwd(), 'koishi.yml');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* ignore */ }
  const lines = text.split(/\r?\n/);
  let backend = 'md';
  let dbFile = 'data/qqgm-memory.sqlite';
  let databaseBackend = 'builtin';
  try {
    const block = findBlock(lines);
    backend = readValue(lines, block, 'memoryBackend') || backend;
    dbFile = readValue(lines, block, 'memoryDbFile') || dbFile;
    databaseBackend = readValue(lines, block, 'databaseBackend') || databaseBackend;
  } catch {
    if (yaml && text) {
      try {
        const doc = yaml.load(text) || {};
        const suiteInstance = findSuiteInstance(doc);
        if (suiteInstance) {
          const main = readSuiteMainValues(doc.plugins[suiteInstance]);
          backend = main.memoryBackend || backend;
          dbFile = main.memoryDbFile || dbFile;
          databaseBackend = main.databaseBackend || databaseBackend;
        }
      } catch { /* ignore */ }
    }
  }
  return { backend, dbFile, databaseBackend, file };
}

function writeMemoryConfig(ctx, { backend, dbFile }) {
  if (!['md', 'sqlite'].includes(backend)) throw new Error('memoryBackend 只能是 md 或 sqlite');
  if (!/^[A-Za-z0-9_./-]+\.sqlite$/.test(dbFile)) throw new Error('memoryDbFile 必须是 .sqlite 路径');
  const file = path.join(ctx.baseDir || process.cwd(), 'koishi.yml');
  const before = fs.readFileSync(file, 'utf8');
  const lines = before.split(/\r?\n/);
  const hasStandalone = lines.some((line) => KEY_RE.test(line));
  if (hasStandalone) {
    setValue(lines, 'memoryBackend', backend);
    setValue(lines, 'memoryDbFile', dbFile);
  } else {
    const doc = yaml ? (yaml.load(before) || {}) : {};
    const suiteInstance = findSuiteInstance(doc);
    if (!suiteInstance) throw new Error('未找到主插件配置块 @nestim/qq-group-manager');
    setSuiteField(lines, suiteInstance, 'main', 'memoryBackend', backend);
    setSuiteField(lines, suiteInstance, 'main', 'memoryDbFile', dbFile);
  }
  const next = lines.join('\n');
  if (yaml) yaml.load(next);
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const backup = `${file}.bak-memory-${stamp}`;
  fs.copyFileSync(file, backup);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, next, 'utf8');
  fs.renameSync(tmp, file);
  return { backup, backend, dbFile };
}

module.exports = { readMemoryConfig, writeMemoryConfig };
