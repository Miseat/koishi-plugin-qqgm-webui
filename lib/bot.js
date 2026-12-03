/**
 * 真实 Bot 状态：直接读 Koishi 的 ctx.bots，不再用假的“在线”徽章。
 *
 * Bot.Status: 0 离线 / 1 在线 / 2 连接中 / 3 断开中 / 4 重连中。
 */
const STATUS_TEXT = {
  0: '离线',
  1: '在线',
  2: '连接中',
  3: '断开中',
  4: '重连中',
};

function botList(ctx) {
  const bots = Array.isArray(ctx.bots) ? ctx.bots : [];
  return bots.map((bot) => {
    const status = Number(bot && bot.status);
    const selfId = String(bot?.selfId || bot?.user?.id || '');
    return {
      selfId,
      platform: String(bot?.platform || ''),
      status: Number.isFinite(status) ? status : 0,
      statusText: STATUS_TEXT[status] || '未知',
      online: status === 1,
      nickname: String(bot?.user?.nick || bot?.user?.name || ''),
    };
  });
}

function botStatus(ctx) {
  const bots = botList(ctx);
  const online = bots.filter((bot) => bot.online).length;
  return {
    bots,
    online,
    total: bots.length,
    /** 一个也没有时为 false，前端据此显示“离线/未连接” */
    onlineNow: online > 0,
    uptimeSec: Math.round(process.uptime()),
    at: Date.now(),
  };
}

module.exports = { botStatus, botList };
