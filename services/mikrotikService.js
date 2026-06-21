// ============================================================
// services/mikrotikService.js — Integrasi REST API MikroTik
//
// Cara koneksi disamakan persis dengan server.js yang terbukti bekerja:
//   - NODE_TLS_REJECT_UNAUTHORIZED = "0" diset lokal sebelum fetch
//   - Tidak pakai https.Agent (tidak kompatibel dengan fetch native)
//   - Timeout via AbortController 15 detik
//   - In-memory cache + request deduplication
// ============================================================

// Nonaktifkan SSL verification untuk koneksi MikroTik self-signed cert
// (sama persis dengan server.js yang terbukti bisa konek)
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const CONFIG = require('../config');
const logger = require('../utils/logger');

const LABEL = 'MIKROTIK';

// ─── IN-MEMORY CACHE ─────────────────────────────────────────
const mtkCache    = new Map();
const pendingReqs = new Map();

const MTK_CACHE_TTL = {
  'ppp/secret':              15000,
  'ip/hotspot/user':         15000,
  'ppp/profile':             60000,
  'ip/hotspot/user/profile': 60000,
  'ip/firewall/nat':         30000,
  'interface':               20000,
  'ppp/active':               5000,
  'ip/hotspot/active':        5000,
};

const getTtl = (endpoint) => {
  for (const [key, ttl] of Object.entries(MTK_CACHE_TTL)) {
    if (endpoint.includes(key)) return ttl;
  }
  return 5000;
};

// ─── INVALIDATE CACHE ────────────────────────────────────────
const invalidateCache = (...endpoints) => {
  for (const ep of endpoints) {
    for (const key of mtkCache.keys()) {
      if (key.includes(ep)) {
        mtkCache.delete(key);
        logger.debug(LABEL, `Cache invalidated: ${key}`);
      }
    }
  }
};

// ─── reqMtk — Core Request (identik dengan server.js) ───────
const reqMtk = async (method, endpoint, bodyObj = null) => {
  const isGet    = method === 'GET';
  const cacheKey = isGet ? `GET:${endpoint}` : null;

  if (isGet) {
    // 1. Cek cache
    const cached = mtkCache.get(cacheKey);
    if (cached && Date.now() < cached.expiry) {
      logger.debug(LABEL, `Cache HIT: ${endpoint}`);
      return cached.data;
    }
    // 2. Deduplication
    if (pendingReqs.has(cacheKey)) {
      logger.debug(LABEL, `Dedup wait: ${endpoint}`);
      return pendingReqs.get(cacheKey);
    }
  }

  logger.debug(LABEL, `${method} ${endpoint}`, bodyObj);

  const authHeader = 'Basic ' +
    Buffer.from(`${CONFIG.MIKROTIK.USER}:${CONFIG.MIKROTIK.PASS}`).toString('base64');

  const options = {
    method,
    headers: {
      'Authorization':  authHeader,
      'Content-Type':   'application/json',
    },
  };
  if (bodyObj) options.body = JSON.stringify(bodyObj);

  const fetchPromise = (async () => {
    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 15000);
    options.signal   = controller.signal;

    try {
      const r    = await fetch(CONFIG.MIKROTIK.HOST + endpoint, options);
      const text = await r.text();
      clearTimeout(timeoutId);

      logger.debug(LABEL, `Response ${method} ${endpoint} | HTTP ${r.status} | ${text.substring(0, 200)}`);

      if (!r.ok) {
        logger.error(LABEL, `HTTP ${r.status} pada ${endpoint}: ${text.substring(0, 300)}`);
        return { error: true, httpStatus: r.status, message: `HTTP ${r.status}: ${text.substring(0, 200)}` };
      }

      let result;
      if (!text || text.trim() === '') {
        result = {};
      } else {
        try {
          result = JSON.parse(text);
        } catch (e) {
          logger.error(LABEL, `JSON parse gagal pada ${endpoint}: ${text.substring(0, 300)}`);
          return { error: true, message: `Response bukan JSON: ${text.substring(0, 200)}` };
        }
      }

      logger.debug(LABEL, `OK ${endpoint} | ${Array.isArray(result) ? result.length + ' item' : JSON.stringify(result).substring(0, 100)}`);

      if (isGet && !result?.error) {
        mtkCache.set(cacheKey, { data: result, expiry: Date.now() + getTtl(endpoint) });
      }
      return result;

    } catch (e) {
      clearTimeout(timeoutId);
      const isTimeout = e.name === 'AbortError';
      logger.error(LABEL, `Request gagal: ${method} ${endpoint}`,
        isTimeout ? 'Timeout (>15 detik)' : e.message
      );
      return { error: true, message: isTimeout ? 'Timeout' : e.message };
    } finally {
      if (isGet) pendingReqs.delete(cacheKey);
    }
  })();

  if (isGet) pendingReqs.set(cacheKey, fetchPromise);
  return fetchPromise;
};

// ─── Flush Cache Manual ──────────────────────────────────────
const flushCache = () => {
  const count = mtkCache.size;
  mtkCache.clear();
  logger.info(LABEL, `Cache flushed (${count} entries)`);
  return count;
};

// ─── PPPoE: Ambil semua user ─────────────────────────────────
const getPPPoEUsers = async () => {
  const [secrets, active] = await Promise.all([
    reqMtk('GET', '/rest/ppp/secret'),
    reqMtk('GET', '/rest/ppp/active'),
  ]);
  if (!Array.isArray(secrets)) return [];
  const activeList = Array.isArray(active) ? active : [];
  const activeMap  = new Map(activeList.map(a => [a.name, a]));
  return secrets.map(s => {
    const online = activeMap.get(s.name);
    return {
      name:    s.name,
      profile: s.profile,
      status:  s.disabled === 'true' ? 'Disabled' : (online ? 'Online' : 'Offline'),
      uptime:  online?.uptime  || '-',
      address: online?.address || '-',
    };
  });
};

// ─── PPPoE: Cari secret by name ──────────────────────────────
const findPPPoESecret = async (name) => {
  const secrets = await reqMtk('GET', '/rest/ppp/secret');
  if (secrets?.error) return secrets; // kembalikan error object agar handler tahu MTK tidak bisa diakses
  if (!Array.isArray(secrets)) return null;
  return secrets.find(s => s.name === name) || null;
};

// ─── PPPoE: Cek status online ────────────────────────────────
const checkPPPoEActive = async (idPPPoE) => {
  const active = await reqMtk('GET', '/rest/ppp/active');
  if (!Array.isArray(active) && active?.error) {
    return { online: false, uptime: '-', address: '-', error: true, errorMessage: active.message || 'Gagal menghubungi MikroTik' };
  }
  const sesi = (Array.isArray(active) ? active : []).find(a => a.name === idPPPoE);
  if (sesi) return { online: true, uptime: sesi.uptime || '-', address: sesi.address || '-', error: false, errorMessage: '' };
  return { online: false, uptime: '-', address: '-', error: false, errorMessage: '' };
};

// ─── PPPoE: Isolir ───────────────────────────────────────────
const isolirPPPoE = async (name) => {
  try {
    const secret = await findPPPoESecret(name);
    if (!secret || secret.error) return { success: false, message: `User PPPoE "${name}" tidak ditemukan atau MikroTik tidak bisa diakses.` };
    await reqMtk('POST', '/rest/ppp/secret/set', {
      '.id': secret['.id'] || secret.id,
      profile: CONFIG.MIKROTIK.ISOLIR_PROFILE,
    });
    invalidateCache('ppp/secret');
    const active = await reqMtk('GET', '/rest/ppp/active');
    if (Array.isArray(active)) {
      const sesi = active.find(a => a.name === name);
      if (sesi) {
        await reqMtk('POST', '/rest/ppp/active/remove', { '.id': sesi['.id'] || sesi.id });
        invalidateCache('ppp/active');
      }
    }
    logger.info(LABEL, `Isolir berhasil: ${name}`);
    return { success: true, message: `User "${name}" berhasil diisolir.` };
  } catch (err) {
    logger.error(LABEL, `Isolir gagal: ${name}`, err);
    return { success: false, message: err.message };
  }
};

// ─── PPPoE: De-Isolir ────────────────────────────────────────
const deIsolirPPPoE = async (name, targetProfile = null) => {
  try {
    const secret = await findPPPoESecret(name);
    if (!secret || secret.error) return { success: false, message: `User PPPoE "${name}" tidak ditemukan atau MikroTik tidak bisa diakses.` };
    const profile = targetProfile || CONFIG.MIKROTIK.SERVER_PROFILE;
    await reqMtk('POST', '/rest/ppp/secret/set', {
      '.id': secret['.id'] || secret.id,
      profile,
    });
    invalidateCache('ppp/secret');
    logger.info(LABEL, `De-isolir berhasil: ${name} → ${profile}`);
    return { success: true, message: `Isolir user "${name}" berhasil dibuka (profile: ${profile}).` };
  } catch (err) {
    logger.error(LABEL, `De-isolir gagal: ${name}`, err);
    return { success: false, message: err.message };
  }
};

// ─── PPPoE: Cek apakah user sedang diisolir ─────────────────
const isUserIsolated = async (name) => {
  const secret = await findPPPoESecret(name);
  if (!secret || secret.error) return false;
  return String(secret.profile).toUpperCase().includes('ISOLIR');
};

module.exports = {
  reqMtk,
  invalidateCache,
  flushCache,
  getPPPoEUsers,
  findPPPoESecret,
  checkPPPoEActive,
  isolirPPPoE,
  deIsolirPPPoE,
  isUserIsolated,
};
