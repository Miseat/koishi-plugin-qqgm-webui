/**
 * 旧 Memory_*.md 的识别与解析。
 * 只读，不改原文件；迁移时交给 SQLite store。
 */
const fs = require('node:fs');
const path = require('node:path');

const FILE_RE = /^Memory(_.+_(群聊|私聊))?\.md$/;

function scopeOfFile(file) {
  const match = /^Memory_(.+)_(群聊|私聊)\.md$/.exec(file);
  if (!match) return { kind: 'global', id: '' };
  return { kind: match[2] === '私聊' ? 'private' : 'group', id: match[1] };
}

function parseBlocks(text, file, scope) {
  return String(text || '')
    .split(/\r?\n---\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, index) => {
      const match = /^##\s+(.+?)\s+·\s+(.+?)\n([\s\S]*)$/.exec(block);
      if (!match) return null;
      const [, stamp, label, content] = match;
      const parts = label.split(/\s*·\s*/);
      const category = parts.length > 1 ? parts.pop() : '未分类';
      return {
        id: `md:${file}:${index}`,
        source: 'md',
        file,
        scope_kind: scope.kind,
        scope_id: scope.id,
        category,
        label: parts.join(' · ') || '记忆',
        content: content.trim(),
        created_at: Date.parse(stamp) || Date.now(),
        order: index,
        hash: null,
      };
    })
    .filter(Boolean);
}

function scan(baseDir) {
  const files = [];
  const entries = [];
  try {
    for (const file of fs.readdirSync(baseDir)) {
      if (!FILE_RE.test(file)) continue;
      const scope = scopeOfFile(file);
      const full = path.join(baseDir, file);
      let text = '';
      try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
      const parsed = parseBlocks(text, file, scope);
      files.push({ file, ...scope, entries: parsed.length });
      entries.push(...parsed);
    }
  } catch { /* ignore */ }
  return { files, entries };
}

module.exports = { scan, parseBlocks, scopeOfFile };
