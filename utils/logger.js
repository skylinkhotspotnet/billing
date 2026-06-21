// ============================================================
// utils/logger.js — Logger Terpusat dengan Timestamp & Label
// ============================================================

const LOG_COLORS = {
  RESET:   '\x1b[0m',
  BOLD:    '\x1b[1m',
  DIM:     '\x1b[2m',
  CYAN:    '\x1b[36m',
  GREEN:   '\x1b[32m',
  YELLOW:  '\x1b[33m',
  RED:     '\x1b[31m',
  MAGENTA: '\x1b[35m',
  BLUE:    '\x1b[34m',
  GRAY:    '\x1b[90m',
  BG_RED:  '\x1b[41m',
  BG_YEL:  '\x1b[43m',
};

// -------------------------------------------------------
// In-memory log buffer (untuk Admin Page)
// -------------------------------------------------------
const LOG_BUFFER_MAX = 500;
const logBuffer = [];

const pushLog = (level, label, msg, extra) => {
  logBuffer.push({
    ts:    Date.now(),
    level,       // 'info' | 'success' | 'warn' | 'error' | 'debug'
    label,
    msg,
    extra: extra || null,
  });
  if (logBuffer.length > LOG_BUFFER_MAX) logBuffer.shift();
};

/**
 * Ambil log buffer (untuk endpoint API).
 * @param {number} limit  - max entri (default 200)
 * @param {string} level  - filter level ('', 'info', 'warn', 'error', ...)
 * @param {string} label  - filter label (case-insensitive substring)
 */
const getLogs = (limit = 200, level = '', label = '') => {
  let result = logBuffer;
  if (level)  result = result.filter(l => l.level === level);
  if (label)  result = result.filter(l => l.label.toLowerCase().includes(label.toLowerCase()));
  return result.slice(-Math.min(limit, LOG_BUFFER_MAX));
};

/**
 * Format timestamp WIB untuk log
 */
const timestamp = () =>
  new Date().toLocaleString('id-ID', {
    timeZone:  'Asia/Jakarta',
    day:    '2-digit', month:  '2-digit', year: 'numeric',
    hour:   '2-digit', minute: '2-digit', second: '2-digit',
  });

// Lebar terminal (untuk separator)
const TW = 72;
const SEP = '\x1b[90m' + '─'.repeat(TW) + '\x1b[0m';

// Label padded agar kolom rata
const padLabel = (label) => {
  const s = '[' + label + ']';
  return s.length <= 16 ? s.padEnd(16) : s.substring(0, 15) + '…]';
};

const logger = {
  /**
   * Info log — peristiwa normal
   */
  info(label, msg, data) {
    const extra = data ? JSON.stringify(data).substring(0, 300) : null;
    const extraStr = extra ? '\n  ' + LOG_COLORS.DIM + extra + LOG_COLORS.RESET : '';
    console.log(
      SEP + '\n' +
      LOG_COLORS.GRAY + timestamp() + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.CYAN + LOG_COLORS.BOLD + padLabel(label) + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.GREEN + 'ℹ ' + LOG_COLORS.RESET + msg +
      extraStr
    );
    pushLog('info', label, msg, extra);
  },

  /**
   * Success log — operasi berhasil
   */
  success(label, msg, data) {
    const extra = data ? JSON.stringify(data).substring(0, 300) : null;
    const extraStr = extra ? '\n  ' + LOG_COLORS.DIM + extra + LOG_COLORS.RESET : '';
    console.log(
      SEP + '\n' +
      LOG_COLORS.GRAY + timestamp() + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.CYAN + LOG_COLORS.BOLD + padLabel(label) + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.GREEN + LOG_COLORS.BOLD + '✅ ' + LOG_COLORS.RESET + LOG_COLORS.GREEN + msg + LOG_COLORS.RESET +
      extraStr
    );
    pushLog('success', label, msg, extra);
  },

  /**
   * Warning log — kondisi tidak ideal tapi tidak error kritis
   */
  warn(label, msg, data) {
    const extra = data ? JSON.stringify(data).substring(0, 300) : null;
    const extraStr = extra ? '\n  ' + LOG_COLORS.DIM + extra + LOG_COLORS.RESET : '';
    console.warn(
      SEP + '\n' +
      LOG_COLORS.GRAY + timestamp() + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.CYAN + LOG_COLORS.BOLD + padLabel(label) + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.YELLOW + LOG_COLORS.BOLD + '⚠ ' + LOG_COLORS.RESET + LOG_COLORS.YELLOW + msg + LOG_COLORS.RESET +
      extraStr
    );
    pushLog('warn', label, msg, extra);
  },

  /**
   * Error log — error perlu perhatian
   */
  error(label, msg, err) {
    const detail = err instanceof Error
      ? 'Error: ' + err.message + '  │  ' + (err.stack?.split('\n')[1]?.trim() || '')
      : (err ? JSON.stringify(err).substring(0, 300) : null);
    const detailStr = detail ? '\n  ' + LOG_COLORS.DIM + LOG_COLORS.RED + detail + LOG_COLORS.RESET : '';
    console.error(
      SEP + '\n' +
      LOG_COLORS.GRAY + timestamp() + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.CYAN + LOG_COLORS.BOLD + padLabel(label) + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.BG_RED + LOG_COLORS.BOLD + ' ❌ ERROR ' + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.RED + msg + LOG_COLORS.RESET +
      detailStr
    );
    pushLog('error', label, msg, detail);
  },

  /**
   * Debug log — detail proses internal (hanya tampil jika DEBUG=true)
   */
  debug(label, msg, data) {
    if (process.env.DEBUG !== 'true') return;
    const extra = data ? JSON.stringify(data).substring(0, 500) : null;
    const extraStr = extra ? '\n  ' + LOG_COLORS.DIM + extra + LOG_COLORS.RESET : '';
    console.log(
      SEP + '\n' +
      LOG_COLORS.GRAY + timestamp() + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.CYAN + LOG_COLORS.BOLD + padLabel(label) + LOG_COLORS.RESET + '  ' +
      LOG_COLORS.MAGENTA + '🔍 ' + LOG_COLORS.RESET + msg +
      extraStr
    );
    pushLog('debug', label, msg, extra);
  },

  getLogs,
};

module.exports = logger;
