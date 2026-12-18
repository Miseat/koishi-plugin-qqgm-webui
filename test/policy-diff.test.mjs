import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  extractPolicySnapshot,
  diffPolicyParams,
  summarizePolicyDiff,
  enrichPoliciesWithDiff,
  mergeRollbackToMainValues,
} = require('../lib/policy-diff.js');

test('extractPolicySnapshot: 仅抽取风控字段，剥离非风控 AI 聊天配置，兼容旧 bannedWordThreshold', () => {
  const snap = extractPolicySnapshot({
    aiModel: 'deepseek-flash',
    aiSystemPrompt: '你好',
    enableAiModeration: true,
    bannedWordThreshold: 75,
    bannedWords: ['刷单', '兼职'],
    groupRules: [
      {
        guildId: '765830007',
        enableAiReply: true,
        aiMessageThreshold: 8,
        dryRun: false,
        bannedWords: ['广告'],
      },
      {
        guildId: '1103369527',
        enableAiReply: false,
      },
    ],
  });

  assert.equal(snap.aiModel, undefined);
  assert.equal(snap.enableAiModeration, true);
  assert.equal(snap.bannedWordScoreThreshold, 75);
  assert.deepEqual(snap.bannedWords, ['刷单', '兼职']);
  assert.equal(snap.groupRules.length, 1);
  assert.equal(snap.groupRules[0].guildId, '765830007');
  assert.equal(snap.groupRules[0].enableAiReply, undefined);
  assert.equal(snap.groupRules[0].dryRun, false);
});

test('diffPolicyParams & enrichPoliciesWithDiff: 识别字段差异、无变化返回空数组、生成较上一版与较当前差异', () => {
  const v1 = { version: 1, active: false, params: { enableAiModeration: false, bannedWordScoreThreshold: 70, bannedWords: ['刷单'] } };
  const v2 = { version: 2, active: false, params: { enableAiModeration: false, bannedWordScoreThreshold: 70, bannedWords: ['刷单'] } };
  const v3 = {
    version: 3,
    active: true,
    params: {
      enableAiModeration: true,
      bannedWordScoreThreshold: 60,
      bannedWords: ['刷单', '兼职'],
      groupRules: [{ guildId: '765830007', dryRun: true }],
    },
  };

  // newest-first ordering as returned by listPolicyVersions
  const enriched = enrichPoliciesWithDiff([v3, v2, v1]);
  assert.equal(enriched[2].diffPrev, null); // v1 基线
  assert.deepEqual(enriched[1].diffPrev, []); // v2 vs v1 无风控变化
  assert.ok(enriched[0].diffPrev.length >= 4); // v3 vs v2
  const summary = summarizePolicyDiff(enriched[0].diffPrev, 3);
  assert.ok(summary.includes('AI 自动管控'));
  assert.ok(summary.includes('违禁词评分阈值'));
  // v1 对比当前生效版 v3 应能预览回滚变化
  assert.ok(enriched[2].diffActive.some((d) => d.key === 'enableAiModeration' && d.from === '开启' && d.to === '关闭'));
});

test('mergeRollbackToMainValues: 回滚风控字段时不覆盖 groupRules 里的 AI 聊天配置', () => {
  const current = {
    aiModel: 'deepseek-flash',
    enableAiModeration: true,
    bannedWordScoreThreshold: 60,
    groupRules: [
      {
        guildId: '765830007',
        enableAiReply: true,
        aiMessageThreshold: 12,
        dryRun: false,
        bannedWords: ['新词'],
      },
      {
        guildId: '343850842',
        enableAiReply: true,
        aiCooldownNotice: false,
      },
    ],
  };
  const target = {
    enableAiModeration: false,
    bannedWordScoreThreshold: 70,
    groupRules: [
      {
        guildId: '765830007',
        dryRun: true,
        bannedWords: ['旧词'],
      },
    ],
  };

  const merged = mergeRollbackToMainValues(current, target);
  assert.equal(merged.aiModel, 'deepseek-flash');
  assert.equal(merged.enableAiModeration, false);
  assert.equal(merged.bannedWordScoreThreshold, 70);
  const g1 = merged.groupRules.find((r) => r.guildId === '765830007');
  assert.equal(g1.enableAiReply, true);
  assert.equal(g1.aiMessageThreshold, 12);
  assert.equal(g1.dryRun, true);
  assert.deepEqual(g1.bannedWords, ['旧词']);
  const g2 = merged.groupRules.find((r) => r.guildId === '343850842');
  assert.equal(g2.enableAiReply, true);
  assert.equal(g2.aiCooldownNotice, false);
});
