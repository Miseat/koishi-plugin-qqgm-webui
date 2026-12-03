/**
 * 日志环形缓冲：Koishi 默认只把日志打到控制台，不落文件。
 * WebUI 通过给 reggol Logger 挂一个 record 目标拿到进程内日志，
 * 内存里只留最近 N 条，页面关掉也不影响主进程。
 *
 * 注意：target 是全局的，插件卸载时要 remove，否则热重载会重复收集。
 */
function loadLogger() {
  try {
    const koishi = require('koishi');
    if (koishi && koishi.Logger && Array.isArray(koishi.Logger.targets)) return koishi.Logger;
  } catch { /* ignore */ }
  try {
    const logger = require('reggol');
    if (logger && Array.isArray(logger.targets)) return logger;
  } catch { /* ignore */ }
  return null;
}

function createLogBuffer(options = {}) {
  const max = Math.max(50, Math.min(10_000, Number(options.max) || 2000));
  const lines = [];
  let dropped = 0;
  let target = null;
  const Logger = loadLogger();

  if (Logger) {
    target = {
      record(record) {
        try {
          lines.push({
            id: Number(record.id) || 0,
            time: Number(record.timestamp) || Date.now(),
            level: String(record.type || 'info'),
            name: String(record.name || ''),
            text: String(record.content || ''),
          });
          while (lines.length > max) {
            lines.shift();
            dropped += 1;
          }
        } catch { /* 任何异常都不能影响主进程日志 */ }
      },
    };
    Logger.targets.push(target);
  }

  return {
    available: !!Logger,
    /** 返回最近 limit 条，可按级别/关键词过滤 */
    snapshot({ limit = 400, level = '', query = '' } = {}) {
      const wanted = String(level || '').toLowerCase();
      const q = String(query || '').trim().toLowerCase();
      let list = lines;
      if (wanted && wanted !== 'all' && wanted !== '全部') {
        list = list.filter((line) => line.level.toLowerCase() === wanted);
      }
      if (q) {
        list = list.filter((line) => line.text.toLowerCase().includes(q)
          || line.name.toLowerCase().includes(q));
      }
      const n = Math.max(1, Math.min(max, Number(limit) || 400));
      return {
        lines: list.slice(-n),
        total: lines.length,
        dropped,
        limit: n,
      };
    },
    dispose() {
      if (!target || !Logger) return;
      const index = Logger.targets.indexOf(target);
      if (index >= 0) Logger.targets.splice(index, 1);
      target = null;
    },
  };
}

module.exports = { createLogBuffer };
