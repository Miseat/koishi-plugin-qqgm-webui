import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const TEST_DIR = import.meta.dirname;
const MAIN_NODE_MODULES = path.resolve(TEST_DIR, '../../nestim-qq-group-manager/node_modules');
const PNPM_DIR = path.join(MAIN_NODE_MODULES, '.pnpm');
const extraPaths = [MAIN_NODE_MODULES];
if (fs.existsSync(PNPM_DIR)) {
  for (const dir of fs.readdirSync(PNPM_DIR)) {
    if (dir.startsWith('js-yaml@')) {
      extraPaths.push(path.join(PNPM_DIR, dir, 'node_modules'));
    }
  }
}
process.env.NODE_PATH = [process.env.NODE_PATH, ...extraPaths].filter(Boolean).join(path.delimiter);
Module._initPaths();
const req = createRequire(import.meta.url);
const yaml = req('js-yaml');
const { pluginList } = req('../lib/data');
const { groups: mainGroups, readMainConfig, writeMainValues } = req('../lib/main-schema');
const { readMemoryConfig, writeMemoryConfig } = req('../lib/config');
const { readPluginConfig, writePluginConfig } = req('../lib/plugin-config');

const siblingMap = {
  '@nestim/koishi-plugin-qq-group-manager': path.resolve(TEST_DIR, '../../nestim-qq-group-manager'),
  '@nestim/koishi-plugin-qqgm-sqlite': path.resolve(TEST_DIR, '../../qqgm-sqlite'),
  '@nestim/koishi-plugin-qqgm-webui': path.resolve(TEST_DIR, '..'),
  '@nestim/koishi-plugin-qqgm-monitor': path.resolve(TEST_DIR, '../../qqgm-monitor'),
  '@nestim/koishi-plugin-qqgm-chat-style': path.resolve(TEST_DIR, '../../qqgm-chat-style'),
  '@nestim/koishi-plugin-qqgm-meme': path.resolve(TEST_DIR, '../../qqgm-meme'),
  '@nestim/koishi-plugin-qqgm-private': path.resolve(TEST_DIR, '../../qqgm-private'),
};

function makeSuiteCtx(baseDir, modulesOverride = {}) {
  const packages = Object.entries(siblingMap).map(([name, dir]) => ({
    name,
    packageJson: JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')),
  }));
  const modules = {
    '@nestim/koishi-plugin-qq-group-manager': { enabled: true },
    '@nestim/koishi-plugin-qqgm-sqlite': { enabled: true },
    '@nestim/koishi-plugin-qqgm-webui': { enabled: true },
    '@nestim/koishi-plugin-qqgm-monitor': { enabled: true },
    '@nestim/koishi-plugin-qqgm-chat-style': { enabled: false },
    '@nestim/koishi-plugin-qqgm-meme': { enabled: false },
    '@nestim/koishi-plugin-qqgm-private': { enabled: false },
    ...modulesOverride,
  };
  const suite = {
    version: '1.0.0-1',
    packageName: 'koishi-plugin-qq-chat-agent',
    modules,
    packages,
    loadPackage: (pkg) => (siblingMap[pkg] ? req(siblingMap[pkg]) : null),
    loadPackageJson: (pkg) => (siblingMap[pkg] ? JSON.parse(fs.readFileSync(path.join(siblingMap[pkg], 'package.json'), 'utf8')) : null),
  };
  return {
    baseDir,
    root: {
      get: (k) => (k === 'qqChatAgentSuite' ? suite : undefined),
    },
  };
}

function makeTempDir(yamlContent) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqgm-webui-suite-'));
  fs.writeFileSync(path.join(dir, 'koishi.yml'), yamlContent, 'utf8');
  return dir;
}

test('suite: pluginList discovers non-hoisted packages and active status from qqChatAgentSuite', (t) => {
  const dir = makeTempDir(`plugins:
  qq-chat-agent:abc123:
    enableAiReply: true
    enableChatStyle: false
`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const ctx = makeSuiteCtx(dir);
  const res = pluginList(ctx);
  assert.equal(res.installedCount, 7);
  assert.ok(res.main);
  assert.equal(res.main.enabled, true);
  assert.equal(res.main.managedBy, 'qq-chat-agent');

  const byPkg = Object.fromEntries(res.list.map((p) => [p.package, p]));
  assert.equal(byPkg['@nestim/koishi-plugin-qqgm-webui'].enabled, true);
  assert.equal(byPkg['@nestim/koishi-plugin-qqgm-sqlite'].enabled, true);
  assert.equal(byPkg['@nestim/koishi-plugin-qqgm-chat-style'].enabled, false);
});

test('suite: readMainConfig & writeMainValues support top-level quick keys and nested main block', (t) => {
  const dir = makeTempDir(`# 顶部注释保留
plugins:
  adapter-onebot:o1:
    protocol: ws
  qq-chat-agent:bot1:
    enableAiReply: true
    aiModel: deepseek-chat
    enableSqlite: true
    monitor: {}
`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const ctx = makeSuiteCtx(dir);
  assert.ok(mainGroups(ctx).length > 0);

  const initial = readMainConfig(ctx);
  assert.equal(initial.values.aiModel, 'deepseek-chat');
  assert.equal(initial.values.enableAiReply, true);
  assert.equal(initial.values.databaseBackend, 'qqgm-sqlite');

  const wrote = writeMainValues(ctx, {
    aiModel: 'gpt-4o-mini',
    aiTemperature: 0.6,
    enableMemory: false,
  });
  assert.equal(wrote.keys.length, 3);
  assert.ok(fs.existsSync(wrote.backup));

  const rawText = fs.readFileSync(path.join(dir, 'koishi.yml'), 'utf8');
  assert.ok(rawText.includes('# 顶部注释保留'));
  const parsed = yaml.load(rawText);
  assert.equal(parsed.plugins['adapter-onebot:o1'].protocol, 'ws');
  assert.equal(parsed.plugins['qq-chat-agent:bot1'].aiModel, 'gpt-4o-mini');
  assert.equal(parsed.plugins['qq-chat-agent:bot1'].main.aiTemperature, 0.6);
  assert.equal(parsed.plugins['qq-chat-agent:bot1'].main.enableMemory, false);

  const reread = readMainConfig(ctx);
  assert.equal(reread.values.aiModel, 'gpt-4o-mini');
  assert.equal(reread.values.aiTemperature, 0.6);
  assert.equal(reread.values.enableMemory, false);
});

test('suite: readMemoryConfig & writeMemoryConfig work against nested main block', (t) => {
  const dir = makeTempDir(`plugins:
  qq-chat-agent:bot1:
    enableSqlite: true
`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const ctx = makeSuiteCtx(dir);
  const before = readMemoryConfig(ctx);
  assert.equal(before.backend, 'md');
  assert.equal(before.databaseBackend, 'qqgm-sqlite');

  writeMemoryConfig(ctx, { backend: 'sqlite', dbFile: 'data/custom.sqlite' });
  const after = readMemoryConfig(ctx);
  assert.equal(after.backend, 'sqlite');
  assert.equal(after.dbFile, 'data/custom.sqlite');
});

test('suite: readPluginConfig & writePluginConfig handle empty {}, nested fields, and preserve siblings', (t) => {
  const dir = makeTempDir(`plugins:
  qq-chat-agent:bot1: {}
`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const ctx = makeSuiteCtx(dir);

  const monInfo = readPluginConfig(ctx, '@nestim/koishi-plugin-qqgm-monitor');
  assert.equal(monInfo.installed, true);
  assert.equal(monInfo.configured, true);
  assert.equal(monInfo.instance, 'qq-chat-agent:bot1.monitor');

  writePluginConfig(ctx, '@nestim/koishi-plugin-qqgm-monitor', {
    usdToCny: 7.35,
    retentionDays: 60,
  });

  writePluginConfig(ctx, '@nestim/koishi-plugin-qqgm-webui', {
    route: '/agent-ui',
    allowRemote: true,
  });

  const parsed = yaml.load(fs.readFileSync(path.join(dir, 'koishi.yml'), 'utf8'));
  assert.equal(parsed.plugins['qq-chat-agent:bot1'].monitor.usdToCny, 7.35);
  assert.equal(parsed.plugins['qq-chat-agent:bot1'].monitor.retentionDays, 60);
  assert.equal(parsed.plugins['qq-chat-agent:bot1'].webui.route, '/agent-ui');
  assert.equal(parsed.plugins['qq-chat-agent:bot1'].webui.allowRemote, true);
});
