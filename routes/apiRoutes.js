// ============================================================
// routes/apiRoutes.js — Semua Endpoint REST API (Non-Webhook)
//
//   /api/mikrotik/*    — Manajemen PPPoE & Hotspot (lengkap)
//   /api/portal/*      — Portal Pelanggan, WA Notifikasi
//   /api/hotspot/*     — Pembelian Voucher Hotspot (Web)
//   /api/wa/*          — Status & manajemen bot WA
//   /api/scheduler/*   — Trigger manual WA Blast
//
// Semua WA dikirim via Baileys (bukan Fonnte).
// Fonnte dihapus sepenuhnya dari file ini.
// ============================================================
const express          = require('express');
const router           = express.Router();
const rateLimit        = require('express-rate-limit');
const CONFIG           = require('../config');
const logger           = require('../utils/logger');
const mikrotikService  = require('../services/mikrotikService');
const gasService       = require('../services/gasService');
const baileyService    = require('../services/baileyService');
const { runWaBlast, runWaBlast18 } = require('../handlers/schedulerHandler');
const { normalizePhone, isValidPhone } = require('../utils/helpers');

// ─── Auth Middleware ─────────────────────────────────────────
const checkAuth = (req, res, next) => {
  const token = req.headers['authorization'];
  if (token !== `Bearer ${CONFIG.API_SECRET}`) {
    logger.warn('AUTH', `Akses ditolak: ${req.path}`);
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  next();
};

router.use(checkAuth);
router.use(rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Terlalu banyak permintaan. Coba lagi sebentar.' },
}));

// ============================================================
// MIKROTIK
// ============================================================

// ─── Daftar User (PPPoE & Hotspot) ──────────────────────────
router.post('/mikrotik/users', async (req, res) => {
  const { serviceType } = req.body;
  try {
    const { reqMtk } = mikrotikService;
    let data = [];

    if (serviceType === 'PPPoE') {
      const [secrets, active] = await Promise.all([
        reqMtk('GET', '/rest/ppp/secret'),
        reqMtk('GET', '/rest/ppp/active'),
      ]);
      if (secrets?.error) return res.json({ success: false, error: `MikroTik error: ${secrets.message}` });
      if (Array.isArray(secrets)) {
        const activeMap = new Map((Array.isArray(active) ? active : []).map(a => [a.name, a]));
        data = secrets.map(s => {
          const online = activeMap.get(s.name);
          return {
            name:          s.name,
            status:        (s.disabled === 'true' || s.disabled === true) ? 'Disabled' : (online ? 'Online' : 'Offline'),
            service:       'PPPoE',
            remoteAddress: s.profile,
            address:       online ? (online.address || online['caller-id'] || '-') : '-',
            callerId:      online ? online['caller-id'] : (s['caller-id'] || '-'),
            uptime:        online ? online.uptime : '-',
          };
        });
      }
    } else if (serviceType === 'Hotspot' || serviceType === 'hotspot') {
      const [users, active] = await Promise.all([
        reqMtk('GET', '/rest/ip/hotspot/user'),
        reqMtk('GET', '/rest/ip/hotspot/active'),
      ]);
      if (users?.error) return res.json({ success: false, error: `MikroTik error: ${users.message}` });
      if (Array.isArray(users)) {
        const activeMap = new Map((Array.isArray(active) ? active : []).map(a => [a.user, a]));
        data = users.map(u => {
          const online = activeMap.get(u.name);
          return {
            name:          u.name,
            status:        (u.disabled === 'true' || u.disabled === true) ? 'Disabled' : (online ? 'Online' : 'Offline'),
            service:       'Hotspot',
            remoteAddress: u.profile || '-',
            address:       online ? (online.address || '-') : (u.address || '-'),
            callerId:      online ? (online['mac-address'] || '-') : (u['mac-address'] || '-'),
            uptime:        online ? online.uptime : '-',
          };
        });
      }
    }
    res.json({ success: true, data });
  } catch (err) { res.json({ success: false, error: err.message }); }
});

// ─── Traffic Monitor ─────────────────────────────────────────
router.post('/mikrotik/traffic', async (req, res) => {
  const { name, service } = req.body;
  const { reqMtk } = mikrotikService;
  try {
    if (service === 'PPPoE' || service === 'pppoe') {
      const [active, interfaces] = await Promise.all([
        reqMtk('GET', '/rest/ppp/active'),
        reqMtk('GET', '/rest/interface'),
      ]);
      const user = Array.isArray(active) ? active.find(a => a.name === name) : null;
      if (!user) return res.json({ success: false, error: 'User tidak online' });

      const interfaceName = `<pppoe-${name}>`;
      const trafficRes = await reqMtk('POST', '/rest/interface/monitor-traffic', { interface: interfaceName, once: 'yes' });

      const formatBps = (bits) => {
        if (bits >= 1000000) return (bits / 1000000).toFixed(2) + ' Mbps';
        if (bits >= 1000)    return (bits / 1000).toFixed(2) + ' Kbps';
        return bits + ' bps';
      };
      let download = '0 bps', upload = '0 bps';
      if (Array.isArray(trafficRes) && trafficRes.length > 0) {
        download = formatBps(parseInt(trafficRes[0]['tx-bits-per-second']) || 0);
        upload   = formatBps(parseInt(trafficRes[0]['rx-bits-per-second']) || 0);
      }

      let lastUp = user.uptime, lastDown = '-';
      if (Array.isArray(interfaces)) {
        const iface = interfaces.find(i => i.name === interfaceName);
        if (iface) { lastUp = iface['last-link-up-time'] || user.uptime; lastDown = iface['last-link-down-time'] || '-'; }
      }
      return res.json({ success: true, data: { download, upload, uptime: user.uptime, lastUp, lastDown } });

    } else if (service === 'Hotspot' || service === 'hotspot') {
      const active = await reqMtk('GET', '/rest/ip/hotspot/active');
      const user = Array.isArray(active) ? active.find(a => a.user === name) : null;
      if (user) return res.json({ success: true, data: { download: '-', upload: '-', uptime: user.uptime, lastUp: '-', lastDown: '-' } });
      return res.json({ success: false, error: 'User tidak online' });
    }
    res.json({ success: false, error: 'Tipe service tidak dikenali.' });
  } catch (err) { res.json({ success: false, error: err.message }); }
});

// ─── Remote Router via NAT ───────────────────────────────────
router.post('/mikrotik/remote', async (req, res) => {
  const { ip } = req.body;
  const { reqMtk, invalidateCache } = mikrotikService;
  if (!ip || ip === '-') return res.json({ success: false, error: 'IP Address router tidak valid.' });
  try {
    const nats = await reqMtk('GET', '/rest/ip/firewall/nat');
    if (nats?.error) throw new Error(nats.message);
    const rule = Array.isArray(nats) ? nats.find(n => n.comment === 'Remote') : null;
    if (!rule) return res.json({ success: false, error: 'Rule NAT "Remote" tidak ditemukan.' });
    await reqMtk('POST', '/rest/ip/firewall/nat/set', { '.id': rule['.id'] || rule.id, 'to-addresses': ip });
    invalidateCache('ip/firewall/nat');
    res.json({ success: true, redirectUrl: 'http://id-22.hostddns.us:5253/' });
  } catch (err) { res.json({ success: false, error: err.message }); }
});

// ─── Aksi (Kick, Disable, Enable, Isolir, changeProfile, Add, Delete) ──
router.post('/mikrotik/action', async (req, res) => {
  const { action, name, password, service, callerId, profile } = req.body;
  const { reqMtk, isolirPPPoE, deIsolirPPPoE, invalidateCache } = mikrotikService;
  try {
    // ─── HOTSPOT ───────────────────────────────────────────
    if (service === 'Hotspot' || service === 'hotspot') {

      if (action === 'kick') {
        const active = await reqMtk('GET', '/rest/ip/hotspot/active');
        const user   = Array.isArray(active) ? active.find(a => a.user === name) : null;
        if (user) {
          await reqMtk('POST', '/rest/ip/hotspot/active/remove', { '.id': user['.id'] || user.id });
          invalidateCache('ip/hotspot/active');
          return res.json({ success: true, message: `User Hotspot ${name} berhasil di-kick.` });
        }
        return res.json({ success: false, error: 'User sedang tidak aktif/online.' });
      }

      if (action === 'disable' || action === 'enable') {
        const users = await reqMtk('GET', '/rest/ip/hotspot/user');
        const user  = Array.isArray(users) ? users.find(s => s.name === name) : null;
        if (user) {
          const ep = action === 'disable' ? '/rest/ip/hotspot/user/disable' : '/rest/ip/hotspot/user/enable';
          await reqMtk('POST', ep, { '.id': user['.id'] || user.id });
          invalidateCache('ip/hotspot/user');
          if (action === 'disable') {
            const active = await reqMtk('GET', '/rest/ip/hotspot/active');
            const uA = Array.isArray(active) ? active.find(a => a.user === name) : null;
            if (uA) { await reqMtk('POST', '/rest/ip/hotspot/active/remove', { '.id': uA['.id'] || uA.id }); invalidateCache('ip/hotspot/active'); }
          }
          return res.json({ success: true, message: `Akses user Hotspot ${name} berhasil di-${action}.` });
        }
        return res.json({ success: false, error: 'User tidak ditemukan.' });
      }

      if (action === 'add') {
        await reqMtk('PUT', '/rest/ip/hotspot/user', { name, password, profile, 'mac-address': callerId || '' });
        invalidateCache('ip/hotspot/user');
        return res.json({ success: true, message: `User Hotspot ${name} berhasil ditambahkan.` });
      }

      if (action === 'isolir' || action === 'changeProfile') {
        const users = await reqMtk('GET', '/rest/ip/hotspot/user');
        const user  = Array.isArray(users) ? users.find(s => s.name === name) : null;
        if (user) {
          const targetProfile = action === 'isolir' ? 'ISOLIR' : (profile || CONFIG.MIKROTIK.SERVER_PROFILE);
          const [, active] = await Promise.all([
            reqMtk('PATCH', `/rest/ip/hotspot/user/${user['.id'] || user.id}`, { profile: targetProfile }),
            reqMtk('GET', '/rest/ip/hotspot/active'),
          ]);
          invalidateCache('ip/hotspot/user');
          const uA = Array.isArray(active) ? active.find(a => a.user === name) : null;
          if (uA) { await reqMtk('POST', '/rest/ip/hotspot/active/remove', { '.id': uA['.id'] || uA.id }); invalidateCache('ip/hotspot/active'); }
          return res.json({ success: true, message: `Profile user Hotspot ${name} → ${targetProfile}.` });
        }
        return res.json({ success: false, error: 'User tidak ditemukan.' });
      }

      return res.json({ success: false, error: 'Aksi tidak didukung untuk Hotspot.' });
    }

    // ─── PPPoE ─────────────────────────────────────────────
    if (action === 'isolir') {
      const result = await isolirPPPoE(name);
      return res.json(result);
    }

    if (action === 'changeProfile' || action === 'enable') {
      const result = await deIsolirPPPoE(name, profile);
      return res.json(result);
    }

    if (action === 'kick') {
      const active = await reqMtk('GET', '/rest/ppp/active');
      const user   = Array.isArray(active) ? active.find(a => a.name === name) : null;
      if (user) {
        await reqMtk('POST', '/rest/ppp/active/remove', { '.id': user['.id'] || user.id });
        invalidateCache('ppp/active');
        return res.json({ success: true, message: `Koneksi PPPoE ${name} berhasil diputuskan.` });
      }
      return res.json({ success: false, error: 'User sedang tidak online.' });
    }

    if (action === 'disable') {
      const secrets = await reqMtk('GET', '/rest/ppp/secret');
      const user    = Array.isArray(secrets) ? secrets.find(s => s.name === name) : null;
      if (user) {
        await reqMtk('POST', '/rest/ppp/secret/disable', { '.id': user['.id'] || user.id });
        invalidateCache('ppp/secret');
        const active = await reqMtk('GET', '/rest/ppp/active');
        const uA     = Array.isArray(active) ? active.find(a => a.name === name) : null;
        if (uA) { await reqMtk('POST', '/rest/ppp/active/remove', { '.id': uA['.id'] || uA.id }); invalidateCache('ppp/active'); }
        return res.json({ success: true, message: `User PPPoE ${name} berhasil di-disable.` });
      }
      return res.json({ success: false, error: 'User tidak ditemukan.' });
    }

    if (action === 'add') {
      await reqMtk('PUT', '/rest/ppp/secret', {
        name, password, service: 'pppoe',
        profile: profile || CONFIG.MIKROTIK.SERVER_PROFILE,
        'caller-id': callerId || '',
      });
      invalidateCache('ppp/secret');
      return res.json({ success: true, message: `User PPPoE ${name} berhasil ditambahkan.` });
    }

    if (action === 'delete') {
      const [active, secrets] = await Promise.all([
        reqMtk('GET', '/rest/ppp/active'),
        reqMtk('GET', '/rest/ppp/secret'),
      ]);
      const uA   = Array.isArray(active) ? active.find(a => a.name === name) : null;
      if (uA) { await reqMtk('POST', '/rest/ppp/active/remove', { '.id': uA['.id'] || uA.id }); invalidateCache('ppp/active'); }
      const user = Array.isArray(secrets) ? secrets.find(s => s.name === name) : null;
      if (!user) return res.json({ success: false, error: 'User PPPoE tidak ditemukan.' });
      const delRes = await reqMtk('DELETE', `/rest/ppp/secret/${user['.id'] || user.id}`);
      if (delRes?.error) return res.json({ success: false, error: delRes.message });
      invalidateCache('ppp/secret');
      return res.json({ success: true, message: `User PPPoE "${name}" berhasil dihapus.` });
    }

    res.json({ success: false, error: 'Aksi tidak dikenali.' });
  } catch (err) { res.json({ success: false, error: err.message }); }
});

// ─── Profiles ────────────────────────────────────────────────
router.post('/mikrotik/profiles', async (req, res) => {
  const { serviceType } = req.body;
  const ep = (serviceType === 'Hotspot' || serviceType === 'hotspot')
    ? '/rest/ip/hotspot/user/profile'
    : '/rest/ppp/profile';
  try {
    const profiles = await mikrotikService.reqMtk('GET', ep);
    const data     = Array.isArray(profiles) ? profiles.map(p => ({ name: p.name })) : [];
    res.json({ success: true, data });
  } catch (err) { res.json({ success: false, error: err.message }); }
});

// ─── Flush Cache ─────────────────────────────────────────────
router.post('/mikrotik/flush-cache', (req, res) => {
  const count = mikrotikService.flushCache();
  res.json({ success: true, message: `Cache dihapus (${count} entri).` });
});

// ─── Refresh Network (Restart Modem PPPoE) ───────────────────
router.post('/mikrotik/refresh-network', async (req, res) => {
  const { idPPPoE } = req.body;
  const { reqMtk, invalidateCache } = mikrotikService;
  try {
    const active = await reqMtk('GET', '/rest/ppp/active');
    const user   = Array.isArray(active) ? active.find(a => a.name === idPPPoE) : null;
    if (user) {
      await reqMtk('POST', '/rest/ppp/active/remove', { '.id': user['.id'] || user.id });
      invalidateCache('ppp/active');
      return res.json({ success: true, message: 'Modem sedang direstart...' });
    }
    res.json({ success: false, error: 'Router tidak sedang online.' });
  } catch (err) { res.json({ success: false, error: err.message }); }
});

// ============================================================
// PORTAL — Notifikasi & WA (semua via Baileys)
// ============================================================

// ─── Kirim WA Aktivasi Pelanggan Baru ────────────────────────
router.post('/portal/send-wa-aktivasi', async (req, res) => {
  const { noWaPelanggan, namaPelanggan, kodePelanggan, paketPelanggan, noWaReferral, namaReferral, bonusReferral } = req.body;
  if (!noWaPelanggan) return res.json({ success: false, error: 'Nomor WA wajib diisi.' });

  const { formatRupiah } = require('../utils/helpers');
  const results = { pelanggan: false, referral: false };

  const pesanPlg =
    `Halo *${namaPelanggan}* 👋\n\n` +
    `Selamat! Pendaftaran layanan internet Anda telah berhasil diproses. 🎉\n\n` +
    `📦 *Detail Langganan:*\n` +
    `- ID Pelanggan : *${kodePelanggan}*\n` +
    `- Paket        : *${paketPelanggan}*\n\n` +
    `✅ Internet Anda sudah *AKTIF* dan siap digunakan!\n\n` +
    `Ketik *"cek tagihan"* kapan saja untuk cek dan bayar tagihan langsung di sini.\n\n` +
    `Terima kasih telah memilih *Skylink Hotspot*! 🚀`;

  results.pelanggan = await baileyService.sendWa(noWaPelanggan, pesanPlg);

  if (noWaReferral && namaReferral && bonusReferral > 0) {
    const pesanRef =
      `Halo *${namaReferral}* 👋\n\n` +
      `Terima kasih telah merekomendasikan teman/saudara ke *Skylink Hotspot*! 🙏\n\n` +
      `🎁 *Bonus Referral:* Diskon *${formatRupiah(bonusReferral)}* telah ditambahkan ke akun Anda dan akan dipotong otomatis pada tagihan berikutnya. 😊✨`;
    results.referral = await baileyService.sendWa(noWaReferral, pesanRef);
  }

  res.json({ success: true, results });
});

// ─── Kirim WA Bebas (Nota / Pengumuman) ──────────────────────
router.post('/portal/send-wa', async (req, res) => {
  const { phone, message } = req.body;
  if (!phone || !message) return res.json({ success: false, error: 'phone dan message wajib diisi.' });
  const ok = await baileyService.sendWa(phone, message);
  if (ok) res.json({ success: true, message: 'WhatsApp terkirim.' });
  else    res.json({ success: false, error: 'Gagal mengirim. Cek apakah bot sudah terhubung.' });
});

// ─── Notifikasi Tiket Gangguan ke Admin ──────────────────────
router.post('/portal/notify-ticket', async (req, res) => {
  const { kode, nama, keluhan } = req.body;
  const tgl = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  const pesan =
    `⚠️ *LAPORAN GANGGUAN BARU*\n\n` +
    `ID: ${kode} | Nama: ${nama}\nWaktu: ${tgl} WIB\n\nKeluhan:\n"${keluhan}"`;
  await baileyService.sendWa(CONFIG.ADMIN_PHONE, pesan);
  res.json({ success: true });
});

// ─── Refresh Network (lewat portal pelanggan) ────────────────
router.post('/portal/refresh-network', async (req, res) => {
  const { idPPPoE } = req.body;
  const { reqMtk, invalidateCache } = mikrotikService;
  try {
    const active = await reqMtk('GET', '/rest/ppp/active');
    const user   = Array.isArray(active) ? active.find(a => a.name === idPPPoE) : null;
    if (user) {
      await reqMtk('POST', '/rest/ppp/active/remove', { '.id': user['.id'] || user.id });
      invalidateCache('ppp/active');
      return res.json({ success: true, message: 'Modem sedang direstart ulang...' });
    }
    res.json({ success: false, error: 'Router tidak sedang online.' });
  } catch (err) { res.json({ success: false, error: err.message }); }
});

// ============================================================
// HOTSPOT — Voucher Web Checkout
// ============================================================
router.post('/hotspot/web-checkout', async (req, res) => {
  const { phone, pkgKey, returnUrl, nama } = req.body;
  if (!phone || !isValidPhone(phone)) return res.json({ success: false, error: 'Nomor WhatsApp tidak valid.' });
  const pkg = CONFIG.HOTSPOT_PACKAGES[pkgKey];
  if (!pkg) return res.json({ success: false, error: 'Paket tidak ditemukan.' });

  const cleanPhone = normalizePhone(phone);
  const orderId    = `WEBHS_${cleanPhone}_${pkgKey}_${Date.now()}`;

  // Simpan ke phoneCache (diakses webhookHandler)
  const { phoneCache } = require('../handlers/webhookHandler');
  phoneCache.set(orderId, { phone: cleanPhone, nama: nama || 'Pelanggan' });

  const authHeader = 'Basic ' + Buffer.from(CONFIG.MIDTRANS.SERVER_KEY + ':').toString('base64');
  try {
    const resp = await fetch(CONFIG.MIDTRANS.SNAP_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({
        transaction_details: { order_id: orderId, gross_amount: pkg.price },
        item_details: [{ id: pkgKey, price: pkg.price, quantity: 1, name: `Voucher: ${pkg.name}`.substring(0, 50) }],
        customer_details: { first_name: nama || 'Pelanggan', last_name: 'Hotspot', phone: cleanPhone },
        callbacks: { finish: returnUrl || 'https://google.com' },
      }),
    });
    const result = await resp.json();
    if (result?.token) res.json({ success: true, checkout_url: result.redirect_url, token: result.token });
    else res.json({ success: false, error: JSON.stringify(result) });
  } catch (err) { res.json({ success: false, error: err.message }); }
});

// ============================================================
// WA BOT — Status
// ============================================================
router.get('/wa/status', (req, res) => {
  const sock   = baileyService.getSocket();
  const userId = sock?.user?.id || null;
  res.json({
    success:   true,
    connected: !!sock,
    userId,
    message:   sock ? `Bot terhubung sebagai ${userId}` : 'Bot belum terhubung (scan QR di terminal).',
  });
});

// ─── Kirim WA Manual via API ─────────────────────────────────
router.post('/wa/send', async (req, res) => {
  const { phone, message } = req.body;
  if (!phone || !message) return res.json({ success: false, error: 'phone dan message wajib diisi.' });
  const ok = await baileyService.sendWa(phone, message);
  res.json({ success: ok, message: ok ? 'Terkirim.' : 'Gagal kirim — cek apakah bot sudah terhubung.' });
});

// ============================================================
// SCHEDULER — WA Blast Manual
// ============================================================
router.post('/scheduler/blast-manual', async (req, res) => {
  res.json({ success: true, message: 'WA Blast tanggal 14 manual dimulai di background.' });
  runWaBlast('manual', '14').catch(err => logger.error('API', 'Manual blast-14 error', err));
});

// Blast manual tanggal 18 (pengingat hari terakhir jatuh tempo)
router.post('/scheduler/blast-manual-18', async (req, res) => {
  res.json({ success: true, message: 'WA Blast tanggal 18 (hari terakhir) manual dimulai di background.' });
  runWaBlast18('manual').catch(err => logger.error('API', 'Manual blast-18 error', err));
});

module.exports = router;
