/**
 * 群列表：优先从已连接的 OneBot 适配器读取（带群名），
 * 适配器不可用时退回 groupRules 里配置过的群号。
 */
const TIMEOUT_MS = 2000;

function withTimeout(promise, ms) {
  return Promise.race([
    Promise.resolve(promise),
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve([]), ms);
      if (timer.unref) timer.unref();
    }),
  ]);
}

function pickGuild(item) {
  const id = String(item?.guildId ?? item?.id ?? item?.group_id ?? '').trim();
  const name = String(item?.guildName ?? item?.name ?? item?.group_name ?? '').trim();
  return { id, name };
}

/** 适配器可能直接返回数组，也可能返回 { data: [...] }。 */
function toList(result) {
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.data)) return result.data;
  return [];
}

async function botGroups(ctx) {
  const bots = Array.isArray(ctx.bots) ? ctx.bots : [];
  const found = new Map();
  for (const bot of bots) {
    if (!bot) continue;
    let list = [];
    if (typeof bot.getGuildList === 'function') {
      try {
        list = toList(await withTimeout(bot.getGuildList(), TIMEOUT_MS));
      } catch { /* 回退到 internal */ }
    }
    if (!list.length && bot.internal && typeof bot.internal.getGroupList === 'function') {
      try {
        list = toList(await withTimeout(bot.internal.getGroupList(), TIMEOUT_MS));
      } catch { /* 保持空列表 */ }
    }
    for (const item of list) {
      const { id, name } = pickGuild(item);
      if (!id) continue;
      if (!found.has(id) || (!found.get(id) && name)) found.set(id, name);
    }
  }
  return found;
}

async function groupCatalog(ctx, rules) {
  const names = await botGroups(ctx);
  const list = Array.isArray(rules) ? rules : [];
  for (const rule of list) {
    const id = String(rule?.guildId ?? '').trim();
    if (id && !names.has(id)) names.set(id, '');
  }
  return {
    groups: [...names.entries()]
      .map(([guildId, name]) => ({ guildId, name }))
      .sort((a, b) => a.guildId.localeCompare(b.guildId)),
  };
}

module.exports = { groupCatalog };
