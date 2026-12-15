/**
 * 风控策略版本快照提取、差异对比与安全回滚合并（纯函数，零外部依赖）。
 *
 * 解决三件事：
 * 1. 只抽取风控相关字段（全局 + groupRules 内风控项），避免修改 AI 聊天配置时误刷空风控版本；
 * 2. 生成可读的中文差异列表（较上一版 diffPrev / 较当前生效版 diffActive），支持历史旧快照（含 bannedWordThreshold 拼写兼容）；
 * 3. 回滚时只覆盖风控字段，保留 groupRules 里原有的 AI 回复/冷却/预算等非风控配置。
 */

const GLOBAL_RISK_META = {
  dryRun: { label: '演练模式', type: 'bool' },
  bannedWords: { label: '全局违禁词', type: 'list' },
  bannedWordScoreThreshold: { label: '违禁词评分阈值', type: 'number', unit: '分' },
  strongKeywords: { label: '全局强关键词', type: 'list' },
  blockCardMessage: { label: '禁止卡片消息', type: 'bool' },
  blockForwardMessage: { label: '禁止合并转发', type: 'bool' },
  autoDeleteViolation: { label: '违规自动撤回', type: 'bool' },
  sendViolationNotice: { label: '违规群内提示', type: 'bool' },
  enableAutoMute: { label: '自动禁言', type: 'bool' },
  autoMuteViolationThreshold: { label: '自动禁言阈值', type: 'number', unit: '次' },
  autoMuteMinutes: { label: '自动禁言时长', type: 'number', unit: '分钟' },
  enableAutoKick: { label: '自动踢人', type: 'bool' },
  autoKickViolationThreshold: { label: '自动踢人阈值', type: 'number', unit: '次' },
  autoViolationWindowMinutes: { label: '违规统计窗口', type: 'number', unit: '分钟' },
  enableAiModeration: { label: 'AI 自动管控', type: 'bool' },
  aiModerationModel: { label: 'AI 管控模型', type: 'string' },
  aiModerationMode: { label: 'AI 管控模式', type: 'enum', map: { all: '语义审查', hybrid: '兼容模式' } },
  aiModerationMaxMuteMinutes: { label: 'AI 禁言上限', type: 'number', unit: '分钟' },
  aiModerationAllowKickPropose: { label: 'AI 踢人审批', type: 'bool' },
  aiModerationApprovalTtlMinutes: { label: '审批单有效期', type: 'number', unit: '分钟' },
  aiModerationUserCooldownSeconds: { label: '同成员管控冷却', type: 'number', unit: '秒' },
  aiModerationBatchWindowMs: { label: 'AI 管控攒批窗口', type: 'number', unit: 'ms' },
  enableJoinRequestReview: { label: '入群审核', type: 'bool' },
  enableBlacklist: { label: '黑名单', type: 'bool' },
};

const GROUP_RISK_META = {
  bannedWords: { label: '违禁词', type: 'list' },
  whitelistKeywords: { label: '白名单', type: 'list' },
  strongKeywords: { label: '强关键词', type: 'list' },
  whitelistOnlyOwners: { label: '白名单仅管理', type: 'bool' },
  blockCardMessage: { label: '禁止卡片', type: 'bool' },
  blockForwardMessage: { label: '禁止合并转发', type: 'bool' },
  autoDeleteViolation: { label: '自动撤回', type: 'bool' },
  sendViolationNotice: { label: '违规提示', type: 'bool' },
  autoMuteEnabled: { label: '自动禁言', type: 'bool' },
  autoMuteThreshold: { label: '禁言阈值', type: 'number', unit: '次' },
  autoMuteMinutes: { label: '禁言时长', type: 'number', unit: '分钟' },
  autoKickEnabled: { label: '自动踢人', type: 'bool' },
  autoKickThreshold: { label: '踢人阈值', type: 'number', unit: '次' },
  autoViolationWindowMinutes: { label: '统计窗口', type: 'number', unit: '分钟' },
  dryRun: { label: '演练模式', type: 'bool' },
  aiModerationEnabled: { label: 'AI 管控', type: 'bool' },
  aiModerationMode: { label: 'AI 管控模式', type: 'enum', map: { all: '语义审查', hybrid: '兼容模式' } },
  aiModerationMaxMuteMinutes: { label: 'AI 禁言上限', type: 'number', unit: '分钟' },
  aiModerationAllowKickPropose: { label: 'AI 踢人审批', type: 'bool' },
  enableJoinRequestReview: { label: '入群审核', type: 'bool' },
  blacklistEnabled: { label: '黑名单', type: 'bool' },
};

const GLOBAL_RISK_KEYS = Object.keys(GLOBAL_RISK_META);
const GROUP_RISK_KEYS = Object.keys(GROUP_RISK_META);

function normalizeList(val) {
  if (!Array.isArray(val)) return [];
  return val.map((item) => String(item ?? '').trim()).filter(Boolean);
}

function normalizeScalar(val, meta) {
  if (val === undefined || val === null || val === '') return undefined;
  if (meta.type === 'bool') return Boolean(val);
  if (meta.type === 'number') {
    const n = Number(val);
    return Number.isFinite(n) ? n : undefined;
  }
  if (meta.type === 'list') return normalizeList(val);
  return String(val).trim();
}

function groupRuleId(rule) {
  return String(rule?.guildId || rule?.groupId || '').trim();
}

/** 从完整主插件配置或历史策略快照中提取标准化的纯风控快照 */
function extractPolicySnapshot(rawValues) {
  const src = (rawValues && typeof rawValues === 'object') ? rawValues : {};
  const out = {};
  for (const key of GLOBAL_RISK_KEYS) {
    let val = src[key];
    // 兼容旧版拼写 bannedWordThreshold
    if (key === 'bannedWordScoreThreshold' && val === undefined && src.bannedWordThreshold !== undefined) {
      val = src.bannedWordThreshold;
    }
    const norm = normalizeScalar(val, GLOBAL_RISK_META[key]);
    if (norm !== undefined) {
      if (GLOBAL_RISK_META[key].type === 'list' && norm.length === 0) continue;
      out[key] = norm;
    }
  }

  if (Array.isArray(src.groupRules)) {
    const groups = [];
    for (const rule of src.groupRules) {
      const gid = groupRuleId(rule);
      if (!gid) continue;
      const gOut = { guildId: gid };
      let hasRisk = false;
      for (const key of GROUP_RISK_KEYS) {
        if (!(key in rule)) continue;
        const norm = normalizeScalar(rule[key], GROUP_RISK_META[key]);
        if (norm === undefined) continue;
        if (GROUP_RISK_META[key].type === 'list' && norm.length === 0) continue;
        gOut[key] = norm;
        hasRisk = true;
      }
      if (hasRisk) groups.push(gOut);
    }
    groups.sort((a, b) => a.guildId.localeCompare(b.guildId));
    if (groups.length) out.groupRules = groups;
  }

  return out;
}

function formatValue(val, meta) {
  if (val === undefined || val === null || val === '') return '跟随默认';
  if (meta.type === 'bool') return val ? '开启' : '关闭';
  if (meta.type === 'enum') return (meta.map && meta.map[val]) || String(val);
  if (meta.type === 'number') return `${val}${meta.unit || ''}`;
  if (meta.type === 'list') {
    const arr = normalizeList(val);
    if (!arr.length) return '空';
    const preview = arr.slice(0, 3).join('、');
    return `${arr.length} 项${preview ? `（${preview}${arr.length > 3 ? '…' : ''}）` : ''}`;
  }
  return String(val);
}

function diffList(prevArr, currArr, label, key) {
  const a = normalizeList(prevArr);
  const b = normalizeList(currArr);
  if (a.length === b.length && a.every((v, i) => v === b[i])) return null;
  const setA = new Set(a);
  const setB = new Set(b);
  const added = b.filter((x) => !setA.has(x));
  const removed = a.filter((x) => !setB.has(x));
  if (!added.length && !removed.length) return null;
  const parts = [];
  if (added.length) {
    const sample = added.slice(0, 3).join('、');
    parts.push(`+${added.length}（${sample}${added.length > 3 ? '…' : ''}）`);
  }
  if (removed.length) {
    const sample = removed.slice(0, 3).join('、');
    parts.push(`-${removed.length}（${sample}${removed.length > 3 ? '…' : ''}）`);
  }
  return {
    key,
    label,
    from: `${a.length} 项`,
    to: `${b.length} 项`,
    summary: `${label}：${parts.join('，')}`,
  };
}

function sameValue(a, b, meta) {
  if (meta.type === 'list') {
    const la = normalizeList(a);
    const lb = normalizeList(b);
    return la.length === lb.length && la.every((v, i) => v === lb[i]);
  }
  return a === b;
}

/** 计算两个策略快照之间的结构化差异 */
function diffPolicyParams(prevRaw, currRaw) {
  const prev = extractPolicySnapshot(prevRaw);
  const curr = extractPolicySnapshot(currRaw);
  const diffs = [];

  for (const key of GLOBAL_RISK_KEYS) {
    const meta = GLOBAL_RISK_META[key];
    const a = prev[key];
    const b = curr[key];
    if (sameValue(a, b, meta)) continue;
    if (meta.type === 'list') {
      const item = diffList(a, b, meta.label, key);
      if (item) diffs.push(item);
    } else {
      const from = formatValue(a, meta);
      const to = formatValue(b, meta);
      diffs.push({
        key,
        label: meta.label,
        from,
        to,
        summary: `${meta.label}：${from} → ${to}`,
      });
    }
  }

  const prevGroups = new Map((prev.groupRules || []).map((g) => [g.guildId, g]));
  const currGroups = new Map((curr.groupRules || []).map((g) => [g.guildId, g]));
  const allGids = [...new Set([...prevGroups.keys(), ...currGroups.keys()])].sort();

  for (const gid of allGids) {
    const gPrev = prevGroups.get(gid) || {};
    const gCurr = currGroups.get(gid) || {};
    for (const key of GROUP_RISK_KEYS) {
      const meta = GROUP_RISK_META[key];
      const a = gPrev[key];
      const b = gCurr[key];
      if (sameValue(a, b, meta)) continue;
      const fullLabel = `群 ${gid} · ${meta.label}`;
      const fullKey = `groupRules.${gid}.${key}`;
      if (meta.type === 'list') {
        const item = diffList(a, b, fullLabel, fullKey);
        if (item) diffs.push(item);
      } else {
        const from = formatValue(a, meta);
        const to = formatValue(b, meta);
        diffs.push({
          key: fullKey,
          label: fullLabel,
          from,
          to,
          summary: `${fullLabel}：${from} → ${to}`,
        });
      }
    }
  }

  return diffs;
}

function summarizePolicyDiff(diffs, maxItems = 3) {
  if (!Array.isArray(diffs) || !diffs.length) return '';
  const head = diffs.slice(0, maxItems).map((d) => d.summary);
  if (diffs.length > maxItems) head.push(`等共 ${diffs.length} 项变更`);
  return head.join('；');
}

/** 为按版本号倒序排列的策略列表补充 diffPrev（较上一版）与 diffActive（回滚到该版相对当前的变化） */
function enrichPoliciesWithDiff(policies) {
  if (!Array.isArray(policies) || !policies.length) return [];
  const activePolicy = policies.find((p) => p && p.active) || policies[0];
  return policies.map((p, idx) => {
    const prev = policies[idx + 1] || null;
    const diffPrev = prev ? diffPolicyParams(prev.params, p.params) : null;
    const diffActive = (activePolicy && p.version !== activePolicy.version)
      ? diffPolicyParams(activePolicy.params, p.params)
      : [];
    return {
      ...p,
      diffPrev,
      diffActive,
    };
  });
}

/**
 * 回滚时仅把 targetParams 里的风控字段合并进 currentValues，
 * 保留 groupRules 中原有的 AI 回复、随机概率、冷却、日预算等非风控配置。
 */
function mergeRollbackToMainValues(currentValues, targetParams) {
  const base = (currentValues && typeof currentValues === 'object') ? { ...currentValues } : {};
  const snap = extractPolicySnapshot(targetParams);

  for (const key of GLOBAL_RISK_KEYS) {
    if (key in snap) {
      base[key] = snap[key];
    } else if (GLOBAL_RISK_META[key].type === 'list' && key in base) {
      base[key] = [];
    }
  }

  if (Array.isArray(targetParams?.groupRules)) {
    const existingRules = Array.isArray(base.groupRules) ? base.groupRules.map((r) => ({ ...r })) : [];
    const byGid = new Map();
    for (const r of existingRules) {
      const gid = groupRuleId(r);
      if (gid) byGid.set(gid, r);
    }
    const targetByGid = new Map((snap.groupRules || []).map((g) => [g.guildId, g]));

    for (const [gid, tRule] of targetByGid) {
      const cur = byGid.get(gid) || { guildId: gid };
      for (const key of GROUP_RISK_KEYS) {
        if (key in tRule) {
          cur[key] = tRule[key];
        } else {
          delete cur[key];
        }
      }
      if (!byGid.has(gid)) {
        existingRules.push(cur);
        byGid.set(gid, cur);
      }
    }
    // 对于原配置有、但目标风控快照里没有任何风控项的群：只清理其风控字段，保留 AI 聊天字段
    for (const r of existingRules) {
      const gid = groupRuleId(r);
      if (!gid || targetByGid.has(gid)) continue;
      for (const key of GROUP_RISK_KEYS) delete r[key];
    }
    base.groupRules = existingRules;
  }

  return base;
}

module.exports = {
  GLOBAL_RISK_KEYS,
  GROUP_RISK_KEYS,
  extractPolicySnapshot,
  diffPolicyParams,
  summarizePolicyDiff,
  enrichPoliciesWithDiff,
  mergeRollbackToMainValues,
};
