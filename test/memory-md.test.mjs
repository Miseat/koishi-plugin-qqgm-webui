import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { scan } = require('../lib/memory-md.js');
const { readMemoryConfig, writeMemoryConfig } = require('../lib/config.js');

test('识别 Memory_*.md 并解析作用域/分类', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqgm-webui-md-'));
  try {
    writeFileSync(join(dir, 'Memory_1103369527_群聊.md'), `## 2026/12/2 19:00:00 · 自动归纳 · 偏好\n喜欢短句\n\n---\n\n## 2026/12/2 18:00:00 · 用户 1\n记住这句话\n`);
    writeFileSync(join(dir, 'Memory_42_私聊.md'), `## 2026/12/1 10:00:00 · 自动归纳 · 事实\n私聊事实\n`);
    const data = scan(dir);
    assert.equal(data.files.length, 2);
    assert.equal(data.entries.length, 3);
    const group = data.entries.find((item) => item.scope_id === '1103369527');
    assert.equal(group.scope_kind, 'group');
    assert.equal(group.category, '偏好');
    assert.match(group.content, /喜欢短句/);
    const priv = data.entries.find((item) => item.scope_id === '42');
    assert.equal(priv.scope_kind, 'private');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('只改主插件记忆字段，保留其他配置并备份', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqgm-webui-cfg-'));
  try {
    writeFileSync(join(dir, 'koishi.yml'), `plugins:\n  '@nestim/qq-group-manager:abc':\n    enableAiReply: true\n    memoryFileName: Memory.md\n  '@nestim/other:x':\n    foo: bar\n`);
    const ctx = { baseDir: dir };
    assert.equal(readMemoryConfig(ctx).backend, 'md');
    const result = writeMemoryConfig(ctx, { backend: 'sqlite', dbFile: 'data/qqgm-memory.sqlite' });
    assert.ok(result.backup);
    const next = readFileSync(join(dir, 'koishi.yml'), 'utf8');
    assert.match(next, /memoryBackend: sqlite/);
    assert.match(next, /memoryDbFile: data\/qqgm-memory\.sqlite/);
    assert.match(next, /enableAiReply: true/);
    assert.match(next, /'@nestim\/other:x':/);
    assert.equal(readMemoryConfig(ctx).backend, 'sqlite');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
