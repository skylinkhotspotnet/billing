// ============================================================
// index.js — Entry Point Utama Skylink Hotspot Backend v2.0
//
// Yang diinisialisasi di sini:
//   1. Express server (REST API + Webhook)
//   2. Baileys WhatsApp Bot (koneksi & event listener)
//   3. Groq AI message handler
//   4. Cron jobs (WA Blast bulanan)
// ============================================================
// [FIXED #8] Menonaktifkan SSL verification secara GLOBAL berbahaya (rentan MITM).
// Pengecualian SSL untuk MikroTik self-signed cert sudah dipindahkan ke
// services/mikrotikService.js menggunakan opsi httpsAgent per-request.
// Baris ini DIHAPUS agar koneksi ke Midtrans, Groq, GAS tetap aman.

require('dotenv').config();

const express   = require('express');
const cors      = require('cors');
const CONFIG    = require('./config');
const logger    = require('./utils/logger');

// ── Services ──────────────────────────────────────────────
const baileyService = require('./services/baileyService');
const envManager    = require('./utils/envManager');
const adminPage     = require('./utils/adminPage');

// ── Handlers ──────────────────────────────────────────────
const { handleMessage }  = require('./handlers/messageHandler');
const { registerJobs }   = require('./handlers/schedulerHandler');
const webhookRouter      = require('./handlers/webhookHandler');

// ── Routes ────────────────────────────────────────────────
const apiRoutes = require('./routes/apiRoutes');

// ──────────────────────────────────────────────────────────
// 1. EXPRESS SERVER
// ──────────────────────────────────────────────────────────
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ── Debug Logger Middleware ────────────────────────────────
app.use((req, _res, next) => {
  const safeBody = { ...req.body };
  if (safeBody.password) safeBody.password = '***';
  if (safeBody.server_key) safeBody.server_key = '***';
  logger.debug('HTTP', `${req.method} ${req.path}`, Object.keys(req.body).length ? safeBody : undefined);
  next();
});

// ── Routes ────────────────────────────────────────────────
// Webhook Midtrans (tanpa auth header — validasi via signature key)
app.use('/', webhookRouter);

// Semua API internal (dengan Bearer token auth)
app.use('/api', apiRoutes);

// ── Admin Auth Middleware ──────────────────────────────────
const adminAuth = (req, res, next) => {
  const secret = req.headers['x-admin-secret'] || req.query.secret;
  if (!secret || secret !== CONFIG.API_SECRET) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  next();
};

// ── Admin Dashboard ────────────────────────────────────────
app.get('/admin', (req, res) => {
  const sock      = baileyService.getSocket();
  const status    = baileyService.getConnectionStatus();
  const waNumber  = sock?.user?.id?.replace(/:.*/, '') || null;
  const uptime    = process.uptime();
  const uptimeStr = (() => {
    const h = Math.floor(uptime / 3600);
    const m = Math.floor((uptime % 3600) / 60);
    const s = Math.floor(uptime % 60);
    return `${h}j ${m}m ${s}d`;
  })();
  const memMB = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
  const now   = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'full', timeStyle: 'medium' });
  const envData = envManager.readEnv();

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(adminPage.render({ status, waNumber, uptimeStr, memMB, now, CONFIG, envData }));
});

// ── Admin: Simpan konfigurasi .env ────────────────────────
app.post('/admin/config', adminAuth, (req, res) => {
  try {
    const updates = req.body;
    const allowed = [
                     // Core
                     'GROQ_API_KEY','GAS_URL','PORT','ADMIN_PHONE','API_SECRET','ANTHROPIC_API_KEY',
                     // MikroTik
                     'MIKROTIK_HOST','MIKROTIK_USER','MIKROTIK_PASS','MIKROTIK_SERVER_PROFILE',
                     // Payment Gateway — pilihan aktif
                     'PAYMENT_GATEWAY_ACTIVE',
                     // Midtrans
                     'MIDTRANS_SERVER_KEY','MIDTRANS_IS_PRODUCTION','MIDTRANS_ENABLED',
                     // Tripay
                     'TRIPAY_API_KEY','TRIPAY_PRIVATE_KEY','TRIPAY_MERCHANT_CODE','TRIPAY_IS_PRODUCTION',
                     // Xendit
                     'XENDIT_SECRET_KEY','XENDIT_IS_PRODUCTION',
                     // Doku
                     'DOKU_CLIENT_ID','DOKU_SECRET_KEY','DOKU_IS_PRODUCTION',
                     // Duitku
                     'DUITKU_MERCHANT_CODE','DUITKU_API_KEY','DUITKU_IS_PRODUCTION',
                     // iPaymu
                     'IPAYMU_VA','IPAYMU_API_KEY','IPAYMU_IS_PRODUCTION',
                     // SuperPay
                     'SUPERPAY_MERCHANT_ID','SUPERPAY_SECRET_KEY','SUPERPAY_IS_PRODUCTION',
                     // Pembayaran Manual
                     'PAYMENT_NAMA','PAYMENT_BCA','PAYMENT_DANA','PAYMENT_GOPAY',
                    ];
    const filtered = {};
    for (const key of allowed) {
      if (key in updates && updates[key] !== undefined) filtered[key] = updates[key];
    }
    if (Object.keys(filtered).length === 0) {
      return res.json({ success: false, error: 'Tidak ada field yang valid.' });
    }
    envManager.writeEnv(filtered);
    // Hot-reload env vars yang tidak butuh restart
    for (const [k, v] of Object.entries(filtered)) process.env[k] = v;
    logger.info('ADMIN', 'Config diupdate:', Object.keys(filtered).join(', '));
    res.json({ success: true });
  } catch (err) {
    logger.error('ADMIN', 'Gagal simpan config', err);
    res.json({ success: false, error: err.message });
  }
});

// ── Admin: Status WA ──────────────────────────────────────
app.get('/admin/wa/status', adminAuth, (req, res) => {
  const sock   = baileyService.getSocket();
  const status = baileyService.getConnectionStatus();
  res.json({ status, number: sock?.user?.id?.replace(/:.*/, '') || null });
});

// ── Admin: Ambil QR ───────────────────────────────────────
app.get('/admin/wa/qr', adminAuth, (req, res) => {
  const status = baileyService.getConnectionStatus();
  if (status === 'connected') return res.json({ status: 'connected', qr: null });
  const qr = baileyService.getLatestQR();
  if (!qr) return res.json({ status, qr: null });
  res.json({ status, qr });
});

// ── Admin: Logout WA ─────────────────────────────────────
app.post('/admin/wa/logout', adminAuth, async (req, res) => {
  try {
    const sock = baileyService.getSocket();
    if (!sock) return res.json({ success: false, error: 'Bot tidak terhubung.' });
    await sock.logout();
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// ── Admin: Hapus Sesi WA ─────────────────────────────────
app.post('/admin/wa/delete-session', adminAuth, async (req, res) => {
  try {
    const fs   = require('fs');
    const path = require('path');
    const sessionDir = path.join(__dirname, 'sessions');

    // 1. Matikan socket aktif (best-effort, tanpa logout ke server WA)
    try {
      const sock = baileyService.getSocket();
      if (sock) sock.end(undefined);
    } catch (_) {}

    // 2. Hapus seluruh folder sessions/ secara rekursif
    if (fs.existsSync(sessionDir)) {
      fs.rmSync(sessionDir, { recursive: true, force: true });
      logger.info('ADMIN', 'Folder sessions/ dihapus.');
    }

    // 3. Kirim respons ke client
    res.json({ success: true, message: 'Sesi dihapus. Koneksi WA dimulai ulang...' });

    // 4. Mulai ulang WA saja — Express tetap jalan
    logger.info('ADMIN', 'Memulai ulang koneksi WhatsApp...');
    setTimeout(() => {
      baileyService.startWhatsApp(require('./handlers/messageHandler').handleMessage)
        .catch(e => logger.error('ADMIN', 'Gagal restart WA', e));
    }, 1500);

  } catch (err) {
    logger.error('ADMIN', 'Gagal hapus sesi', err);
    res.json({ success: false, error: err.message });
  }
});

// ── Admin: Test koneksi GAS ──────────────────────────────
app.post('/admin/test/gas', adminAuth, async (req, res) => {
  try {
    const { url } = req.body;
    if (!url) return res.json({ success: false, error: 'URL diperlukan.' });
    const axios = require('axios');
    const r = await axios.get(url + '?action=ping', { timeout: 8000, validateStatus: null });
    res.json({ success: r.status < 500, status: r.status });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// ── Admin: Test koneksi MikroTik ────────────────────────────
app.post('/admin/test/mikrotik', adminAuth, async (req, res) => {
  try {
    const { host, user, pass } = req.body;
    if (!host) return res.json({ success: false, error: 'Host diperlukan.' });

    const https  = require('https');
    const axios  = require('axios');
    const agent  = new https.Agent({ rejectUnauthorized: false });

    const baseUrl  = host.replace(/\/$/, '');
    const authStr  = Buffer.from(`${user || 'admin'}:${pass || ''}`).toString('base64');
    const headers  = { Authorization: `Basic ${authStr}`, 'Content-Type': 'application/json' };

    // Coba ambil identitas router
    const r = await axios.get(baseUrl + '/rest/system/identity', {
      headers, httpsAgent: agent, timeout: 8000, validateStatus: null
    });

    if (r.status === 401) return res.json({ success: false, error: 'Autentikasi gagal — cek username/password.' });
    if (r.status >= 400) return res.json({ success: false, error: `Server merespons HTTP ${r.status}.` });

    const identity = r.data?.name || null;

    // Ambil versi RouterOS
    let version = null, board = null;
    try {
      const rv = await axios.get(baseUrl + '/rest/system/resource', {
        headers, httpsAgent: agent, timeout: 5000, validateStatus: null
      });
      if (rv.status === 200) {
        version = rv.data?.version || null;
        board   = rv.data?.['board-name'] || null;
      }
    } catch (_) {}

    res.json({ success: true, identity, version, board });
  } catch (err) {
    const msg = err.code === 'ECONNREFUSED' ? 'Koneksi ditolak — periksa host/port.'
               : err.code === 'ETIMEDOUT'   ? 'Koneksi timeout — host tidak terjangkau.'
               : err.code === 'ENOTFOUND'   ? 'Host tidak ditemukan — periksa alamat IP.'
               : err.message;
    res.json({ success: false, error: msg });
  }
});

// ── Admin: Log Buffer ────────────────────────────────────
app.get('/admin/logs', adminAuth, (req, res) => {
  const limit = parseInt(req.query.limit) || 200;
  const level = req.query.level || '';
  const label = req.query.label || '';
  try {
    const logs = logger.getLogs(limit, level, label);
    res.json({ success: true, count: logs.length, logs });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// Health check — halaman HTML informatif
app.get('/health', (_req, res) => {
  const sock      = baileyService.getSocket();
  const waStatus  = sock ? 'connected' : 'disconnected';
  const waNumber  = sock?.user?.id || null;
  const uptime    = process.uptime();
  const uptimeStr = (() => {
    const h = Math.floor(uptime / 3600);
    const m = Math.floor((uptime % 3600) / 60);
    const s = Math.floor(uptime % 60);
    return `${h}j ${m}m ${s}d`;
  })();
  const memMB     = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
  const now       = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'full', timeStyle: 'medium' });
  const allOk     = waStatus === 'connected';

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(require('./utils/healthPage').render({ allOk, now, waStatus, waNumber, uptimeStr, memMB, CONFIG }));
});

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ success: false, error: 'Endpoint tidak ditemukan.' });
});

// Global error handler
app.use((err, _req, res, _next) => {
  logger.error('EXPRESS', 'Unhandled error', err);
  res.status(500).json({ success: false, error: 'Internal server error.' });
});

// ── Start HTTP Server ──────────────────────────────────────
const PORT = CONFIG.PORT;
app.listen(PORT, () => {
  logger.success('SERVER', `🚀 Skylink Backend berjalan di port ${PORT}`);
  logger.info('SERVER', `Health check: http://localhost:${PORT}/health`);
});

// ──────────────────────────────────────────────────────────
// 2. BAILEYS WHATSAPP BOT
// ──────────────────────────────────────────────────────────
logger.info('STARTUP', '📱 Memulai WhatsApp Bot (Baileys)...');
baileyService.startWhatsApp(handleMessage)
  .then(() => {
    logger.success('STARTUP', 'Baileys service aktif dan mendengarkan pesan masuk.');
  })
  .catch(err => {
    logger.error('STARTUP', 'Gagal memulai Baileys', err);
    // Jangan crash server — Express tetap jalan tanpa WA bot
  });

// ──────────────────────────────────────────────────────────
// 3. CRON JOBS
// ──────────────────────────────────────────────────────────
registerJobs();

// ──────────────────────────────────────────────────────────
// 4. GRACEFUL SHUTDOWN
// ──────────────────────────────────────────────────────────
const shutdown = async (signal) => {
  logger.info('SHUTDOWN', `Menerima signal ${signal} — menutup server...`);
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

process.on('uncaughtException', (err) => {
  logger.error('PROCESS', 'Uncaught Exception', err);
  // Jangan exit — biarkan server tetap berjalan
});

process.on('unhandledRejection', (reason) => {
  logger.error('PROCESS', 'Unhandled Promise Rejection', reason);
});
