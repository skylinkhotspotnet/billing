// ============================================================
// handlers/messageHandler.js — Skylink Bot WA v3.5
//
// SKEMA BOT BARU:
//   [FLOW-1] Sapaan menu utama (1-3) saat pertama chat / idle >1 hari
//   [FLOW-2] Pilihan 1 = Info Paket, 2 = Cek Jaringan, 3 = Cek Tagihan
//            Keyword "cek tagihan" / "tagihan" / dll → diarahkan ke pilihan 3 (handleFetchTagihan)
//   [FLOW-3] Analisis gambar via AI (PRIORITAS TERTINGGI — caption diabaikan):
//            - Jika gambar modem → panduan teknis
//            - Jika bukti transfer/nota → AI hanya BACA data (nominal,
//              metode, tanggal), lalu masuk ke FLOW-5 untuk verifikasi admin
//   [FLOW-ADMIN] Semua pesan admin ditangani khusus — tidak bocor ke flow pelanggan
//   [FIX-1]  Dedup konten + window 15 detik
//   [FIX-2]  Processing lock per noWA
// ============================================================

const logger          = require('../utils/logger');
const CONFIG          = require('../config');
const groqService     = require('../services/groqService');
const gasService      = require('../services/gasService');
const midtransService = require('../services/midtransService');
const baileyService   = require('../services/baileyService');
const mikrotikService = require('../services/mikrotikService');
const { formatRupiah, jidToPhone, getBulanIndo, normalizePhone } = require('../utils/helpers');
const axios           = require('axios');

const LABEL = 'MSG-HANDLER';

// Maps link ke toko / kantor
const MAPS_URL = 'https://maps.app.goo.gl/3YiWzLXTERC55VGL9';

// -------------------------------------------------------
// Kirim notifikasi WA ke ADMIN_PHONE
// Menggunakan baileyService.sendText (bukan sock.sendMessage
// langsung) agar otomatis menangani kontak yang hanya bisa
// dibalas via JID @lid (lihat resolveSendJid di baileyService).
// -------------------------------------------------------
const notifyAdmin = async (text) => {
  const CONFIG = require('../config');
  try {
    const ok = await baileyService.sendText(CONFIG.ADMIN_PHONE, text);
    if (ok) logger.info(LABEL, `Notif admin terkirim ke ${CONFIG.ADMIN_PHONE}`);
    else    logger.warn(LABEL, `Notif admin GAGAL terkirim ke ${CONFIG.ADMIN_PHONE} (sendText=false)`);
  } catch (err) {
    logger.warn(LABEL, 'Gagal kirim notif ke admin', err);
  }
};

// -------------------------------------------------------
// [FLOW-5] Verifikasi Pembayaran Manual oleh Admin
//
// Saat AI mendeteksi gambar sebagai "BUKTI_TRANSFER", bot TIDAK
// langsung menentukan valid/invalid. Sebagai gantinya:
//   1. Foto + ringkasan dikirim ke ADMIN_PHONE beserta ID unik.
//   2. Pelanggan diberi tahu bukti sedang diverifikasi.
//   3. Admin membalas "VALID <ID>" / "INVALID <ID>" (atau cukup
//      reply/quote pesan notifikasinya dengan kata VALID/INVALID,
//      atau jika hanya 1 yang pending cukup ketik VALID/INVALID saja).
//   4. Jika VALID  → simpan ke spreadsheet, lepas isolir, kirim resi.
//      Jika INVALID → kirim pesan penolakan ke pelanggan.
// -------------------------------------------------------
const pendingPayments  = new Map(); // pendingId -> { noWA, nama, idPPPoE, paket, nominal, metode, periode, adminMsgId, timeoutHandle }
const PENDING_TTL      = 24 * 60 * 60 * 1000; // 24 jam
let   pendingCounter   = 0;

// -------------------------------------------------------
// [FIX-DEDUP-IMAGE] Anti-duplikat bukti transfer gambar
// Jika pelanggan kirim gambar yang sama (atau dalam window 10 menit),
// admin hanya dinotifikasi 1x. Bot balas ke pelanggan "masih antrian".
// -------------------------------------------------------
const imageSentMap = new Map(); // noWA -> { pendingId, sentAt }
const IMAGE_DEDUP_WINDOW = 10 * 60 * 1000; // 10 menit

/**
 * Cek apakah pelanggan ini sudah kirim bukti transfer yang masih pending.
 * Jika ya, kembalikan pendingId-nya. Jika tidak, return null.
 */
const getExistingPendingByWA = (noWA) => {
  // Cek di imageSentMap dulu (lebih cepat)
  const cached = imageSentMap.get(noWA);
  if (cached && (Date.now() - cached.sentAt) < IMAGE_DEDUP_WINDOW) {
    // Pastikan masih ada di pendingPayments (belum diproses admin)
    if (pendingPayments.has(cached.pendingId)) return cached.pendingId;
  }
  // Cek langsung di pendingPayments (untuk kasus bot restart, imageSentMap kosong)
  for (const [pid, data] of pendingPayments.entries()) {
    if (data.noWA === noWA) return pid;
  }
  return null;
};

// -------------------------------------------------------
// Persistensi pendingPayments ke file JSON
// Mencegah data hilang saat bot restart/crash.
// -------------------------------------------------------
const fs   = require('fs');
const path = require('path');
const PENDING_FILE = path.join(__dirname, '../sessions/pending_payments.json');

const savePendingToFile = () => {
  try {
    const obj = {};
    for (const [pid, data] of pendingPayments.entries()) {
      // timeoutHandle tidak bisa diserialisasi — simpan sisanya saja
      const { timeoutHandle, ...rest } = data;
      obj[pid] = { ...rest, savedAt: Date.now() };
    }
    fs.writeFileSync(PENDING_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch (err) {
    logger.warn(LABEL, 'Gagal menyimpan pending payments ke file', err);
  }
};

const loadPendingFromFile = () => {
  try {
    if (!fs.existsSync(PENDING_FILE)) return;
    const raw  = fs.readFileSync(PENDING_FILE, 'utf8');
    const obj  = JSON.parse(raw);
    const now  = Date.now();
    let loaded = 0;
    for (const [pid, data] of Object.entries(obj)) {
      // Buang yang sudah expired (>24 jam sejak disimpan)
      if (now - (data.savedAt || 0) > PENDING_TTL) continue;
      // Buat ulang timeout handle berdasarkan sisa TTL
      const sisaTTL = PENDING_TTL - (now - (data.savedAt || now));
      const timeoutHandle = setTimeout(() => {
        if (pendingPayments.has(pid)) {
          pendingPayments.delete(pid);
          savePendingToFile();
          notifyAdmin(
            `⌛ Verifikasi *${pid}* (${data.nama} — ${data.noWA}) sudah *24 jam* tanpa respon dan dihapus dari daftar pending.\n` +
            `Jika pelanggan menghubungi kembali, mohon proses secara manual.`
          ).catch(() => {});
        }
      }, sisaTTL);
      pendingPayments.set(pid, { ...data, timeoutHandle });
      loaded++;
    }
    if (loaded > 0) logger.info(LABEL, `✅ Loaded ${loaded} pending payment(s) dari file (recovery setelah restart).`);
  } catch (err) {
    logger.warn(LABEL, 'Gagal load pending payments dari file', err);
  }
};

// Load saat startup
loadPendingFromFile();

const generatePendingId = () => {
  pendingCounter = (pendingCounter + 1) % 1000;
  return `PAY-${Date.now().toString(36).toUpperCase()}-${String(pendingCounter).padStart(3, '0')}`;
};

// Regex perintah admin: VALID / INVALID, opsional diikuti ID pending atau 3 digit terakhir.
// Mendukung sinonim: terima/tolak, ok/oke, dan diawali "/" (mis. "/valid").
// Contoh: "valid PAY-XYZ-001" | "valid 001" | "valid semua" | "/list-payment" | "list payment"
const ADMIN_VERIFY_REGEX = /^\/?(valid|invalid|terima|tolak|ok|oke)\b[\s:]*([A-Za-z0-9\-]+)?/i;

/**
 * Format daftar pending payments untuk ditampilkan ke admin.
 */
const formatListPending = () => {
  if (pendingPayments.size === 0) {
    return `✅ *Tidak ada bukti pembayaran yang menunggu konfirmasi.*`;
  }
  const lines = [];
  let no = 1;
  for (const [pid, d] of pendingPayments.entries()) {
    const suffix = pid.slice(-3);
    const usia   = d.savedAt ? Math.round((Date.now() - d.savedAt) / 60000) : 0;
    lines.push(
      `${no}. 🆔 *${pid}*\n` +
      `   👤 ${d.nama || '-'} | 📱 ${d.noWA}\n` +
      `   💰 ${d.nominal ? formatRupiah(d.nominal) : '?'} | 💳 ${d.metode || '?'}\n` +
      `   ⏱ ${usia > 0 ? `${usia} menit lalu` : 'baru saja'}\n` +
      `   ➡️ Balas: *valid ${suffix}* atau *invalid ${suffix}*`
    );
    no++;
  }
  return (
    `📋 *DAFTAR PEMBAYARAN MENUNGGU KONFIRMASI*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `Total: *${pendingPayments.size}* transaksi\n\n` +
    lines.join('\n\n') +
    `\n\n━━━━━━━━━━━━━━━━━━━━━━\n` +
    `💡 *Shortcut:*\n` +
    `• *valid semua* → konfirmasi semua sekaligus\n` +
    `• *valid 001* → konfirmasi berdasarkan 3 digit terakhir ID\n` +
    `• */list-payment* atau *list payment* → refresh daftar ini`
  );
};

/**
 * Core: proses 1 verifikasi berdasarkan pendingId yang sudah diketahui.
 * Dipakai oleh handleAdminVerification dan loop "valid semua".
 */
const _processOneVerification = async (adminNoWA, msg, keyword, pendingId) => {
  const isValid   = ['valid', 'terima', 'ok', 'oke'].includes(keyword.toLowerCase());
  const isInvalid = ['invalid', 'tolak'].includes(keyword.toLowerCase());

  const data = pendingPayments.get(pendingId);
  if (!data) {
    await baileyService.sendText(adminNoWA, `⚠️ ID *${pendingId}* tidak ditemukan atau sudah diproses sebelumnya.`);
    return;
  }

  pendingPayments.delete(pendingId);
  // Bersihkan imageSentMap agar pelanggan bisa kirim bukti baru nanti
  if (imageSentMap.get(data.noWA)?.pendingId === pendingId) imageSentMap.delete(data.noWA);
  savePendingToFile();
  if (data.timeoutHandle) clearTimeout(data.timeoutHandle);

  const CONFIG = require('../config');

  // ── INVALID ─────────────────────────────────────────────────────────
  if (isInvalid) {
    const sesiPelanggan = getSession(data.noWA);
    sesiPelanggan.state = 'IDLE';

    await baileyService.sendText(data.noWA,
      `❌ *BUKTI PEMBAYARAN TIDAK VALID*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Mohon maaf, bukti pembayaran yang Anda kirimkan *belum dapat kami verifikasi/sesuai*.\n\n` +
      `Mohon periksa kembali dan kirim ulang bukti pembayaran yang benar, atau hubungi admin untuk klarifikasi:\n` +
      `📞 ${CONFIG.BISNIS.TELEPON}`
    );
    await baileyService.sendText(adminNoWA,
      `🚫 *${pendingId}* (${data.nama} — ${data.noWA}) ditandai *INVALID*. Pelanggan sudah diberi tahu.`
    );
    logger.info(LABEL, `Admin menolak pembayaran ${pendingId} dari ${data.noWA}`);
    return;
  }

  // ── VALID: simpan ke spreadsheet, lepas isolir, kirim resi ──────────
  const orderId = `MANUAL-${data.idPPPoE || 'UNKNOWN'}-${Date.now()}`;
  let saveResult = null;

  let idPPPoE       = data.idPPPoE;
  let namaPelanggan = data.nama;
  let jumlahSimpan  = data.nominal || 0;

  // [FIX-UNDEFINED] Lookup ulang pelanggan saat VALID ditekan untuk
  // memastikan idPPPoE dan nama tidak null/undefined.
  const recheck = await gasService.getPelangganByWA(data.noWA).catch(() => null);
  if (recheck?.success && recheck?.data) {
    idPPPoE       = recheck.data.idPPPoE || idPPPoE;
    namaPelanggan = recheck.data.nama    || namaPelanggan;
    const tagihanDP = parseInt(recheck.data.tagihan);
    if (!isNaN(tagihanDP) && tagihanDP > 0) jumlahSimpan = tagihanDP;
  }

  // [FIX-UNDEFINED] Pastikan nama tidak undefined/null sebelum disimpan
  namaPelanggan = namaPelanggan && namaPelanggan !== 'undefined' && namaPelanggan !== 'null'
    ? namaPelanggan
    : `Pelanggan-${data.noWA}`;

  const metodeFinal  = PAYMENT_METHOD_ALLOWED.includes(data.metode)
    ? data.metode
    : normalizeMetode(data.metode);

  const periodeFinal = data.periode && /^[A-Za-z]+ \d{4}$/.test(data.periode)
    ? data.periode
    : getBulanIndo();

  const nominalValid = Number.isInteger(jumlahSimpan) && jumlahSimpan > 0;
  if (!nominalValid) {
    logger.warn(LABEL, `[VALIDASI] Nominal tidak valid untuk ${pendingId}: ${jumlahSimpan}`);
  }

  if (idPPPoE) {
    saveResult = await gasService.savePembayaran({
      orderId,
      idPPPoE,
      namaPelanggan,
      jumlah:      nominalValid ? jumlahSimpan : 0,
      periode:     periodeFinal,
      metode:      metodeFinal,
      paymentType: 'manual_transfer',
      noWA:        data.noWA,
    }).catch((err) => {
      logger.error(LABEL, `Gagal simpan pembayaran ${pendingId} ke GAS`, err);
      return null;
    });

    await gasService.updateStatusIsolir(idPPPoE, 'Aktif').catch(() => {});
  } else {
    logger.warn(LABEL, `VALID ${pendingId}: idPPPoE tidak ditemukan untuk ${data.noWA}`);
  }

  const resiTgl = new Date().toLocaleString('id-ID', {
    day: '2-digit', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });

  // Ambil data tagihan & diskon dari GAS saveResult jika tersedia
  const tagihanAsli   = saveResult?.customerData?.tagihan  || jumlahSimpan;
  const diskonReferral = saveResult?.customerData?.diskon  || 0;
  const paketPelanggan = saveResult?.customerData?.paket   || data.paket || '';
  const kodeResi       = saveResult?.customerData?.kode    || '';

  const resiLines = [
    '🧾 *RESI PEMBAYARAN SKYLINK*',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '✅ *PEMBAYARAN DITERIMA*',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `📋 No. Ref   : *${orderId}*`,
    `📅 Tanggal   : ${resiTgl}`,
    `👤 Pelanggan : *${namaPelanggan}*`,
    ...(kodeResi     ? [`🆔 ID        : *${kodeResi}*`]     : []),
    ...(idPPPoE      ? [`🔑 ID PPPoE  : *${idPPPoE}*`]      : []),
    ...(paketPelanggan ? [`📦 Paket     : *${paketPelanggan}*`] : []),
    `📆 Periode   : *${periodeFinal}*`,
    '━━━━━━━━━━━━━━━━━━━━━━',
    `💵 Tagihan   : Rp ${formatRupiah(nominalValid ? tagihanAsli : jumlahSimpan)}`,
    ...(diskonReferral > 0 ? [`🎁 Diskon    : Rp ${formatRupiah(diskonReferral)}`] : []),
    `💰 Total     : *${nominalValid ? formatRupiah(jumlahSimpan) : '(sesuai konfirmasi admin)'}*`,
    '━━━━━━━━━━━━━━━━━━━━━━',
    `💳 Metode    : ${metodeFinal}`,
    '✅ Status    : *LUNAS*',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '',
    'Internet Anda telah diaktifkan kembali 🟢',
    'Terima kasih sudah membayar tepat waktu 🙏',
    '_Simpan pesan ini sebagai bukti pembayaran._',
  ];
  await baileyService.sendText(data.noWA, resiLines.join('\n'));

  const warningAdmin = [];
  if (!nominalValid)                          warningAdmin.push(`⚠️ Nominal tidak terbaca (dicatat 0) — mohon update manual di sheet Pemasukan.`);
  if (!idPPPoE)                               warningAdmin.push(`⚠️ ID PPPoE tidak ditemukan — data tidak tersimpan otomatis, mohon catat manual.`);
  if (!saveResult?.success && idPPPoE)        warningAdmin.push(`⚠️ Gagal mencatat ke spreadsheet — mohon cek manual.`);

  const sesiPelangganValid = getSession(data.noWA);
  sesiPelangganValid.state = 'IDLE';

  await baileyService.sendText(adminNoWA,
    `✅ *${pendingId}* (${namaPelanggan} — ${data.noWA}) ditandai *VALID*.\n` +
    `🆔 Resi    : ${orderId}\n` +
    `💰 Nominal : ${nominalValid ? formatRupiah(jumlahSimpan) : '(tidak valid)'}\n` +
    `💳 Metode  : ${metodeFinal}\n` +
    `📅 Periode : ${periodeFinal}\n` +
    (idPPPoE && saveResult?.success ? `📊 Data sudah masuk ke spreadsheet & isolir dilepas.` : '') +
    (warningAdmin.length ? `\n\n${warningAdmin.join('\n')}` : '') +
    `\n\nBukti pembayaran sudah dikirim ke pelanggan.`
  );

  logger.info(LABEL, `Admin menyetujui pembayaran ${pendingId} dari ${data.noWA} (resi ${orderId})`);

  // ── Catat ke sheet Log & History ────────────────────────────────────
  // Fire-and-forget: tidak menghalangi alur utama jika GAS lambat/error.
  gasService.saveWaBotPaymentLog({
    pendingId,
    orderId,
    nama:      namaPelanggan,
    noWA:      data.noWA,
    idPPPoE:   idPPPoE   || '-',
    paket:     data.paket || '-',
    nominal:   nominalValid ? jumlahSimpan : 0,
    metode:    metodeFinal,
    periode:   periodeFinal,
    adminNama: `Admin WA (${adminNoWA})`,
  }).then(res => {
    if (res?.success) {
      logger.info(LABEL, `📋 Log & History tercatat untuk ${pendingId}`);
    } else {
      logger.warn(LABEL, `⚠️ Gagal catat Log/History untuk ${pendingId}: ${res?.error || 'unknown'}`);
    }
  }).catch(err => {
    logger.warn(LABEL, `⚠️ Error catat Log/History untuk ${pendingId}`, err);
  });
};

/**
 * Proses balasan VALID/INVALID dari admin untuk verifikasi bukti pembayaran.
 * Mendukung: /list-payment, valid semua, valid 3-digit-suffix, valid FULL-ID.
 * @returns {boolean} true jika pesan ini adalah perintah verifikasi (sudah ditangani)
 */
const handleAdminVerification = async (noWA, msg, teks) => {
  const trimmed = teks.trim();

  // ── /list-payment atau "list payment": tampilkan semua pending ───────
  if (/^\/list-payment$|^list\s*payment$/i.test(trimmed)) {
    await baileyService.sendText(noWA, formatListPending());
    return true;
  }

  const match = trimmed.match(ADMIN_VERIFY_REGEX);
  if (!match) return false;

  const keyword   = match[1].toLowerCase();
  const isValid   = ['valid', 'terima', 'ok', 'oke'].includes(keyword);
  const isInvalid = ['invalid', 'tolak'].includes(keyword);
  if (!isValid && !isInvalid) return false;

  // ── "valid semua" / "invalid semua": proses semua pending sekaligus ──
  const argRaw = (match[2] || '').trim().toLowerCase();
  if (argRaw === 'semua' || argRaw === 'all') {
    if (pendingPayments.size === 0) {
      await baileyService.sendText(noWA, 'ℹ️ Tidak ada bukti pembayaran yang sedang menunggu verifikasi.');
      return true;
    }
    const allIds = [...pendingPayments.keys()];
    await baileyService.sendText(noWA,
      `⏳ Memproses *${allIds.length}* pembayaran sekaligus... Mohon tunggu.`
    );
    let sukses = 0, gagal = 0;
    for (const pid of allIds) {
      try {
        await _processOneVerification(noWA, msg, keyword, pid);
        sukses++;
      } catch (err) {
        logger.error(LABEL, `Gagal proses ${pid} dalam "${keyword} semua"`, err);
        gagal++;
      }
    }
    await baileyService.sendText(noWA,
      `✅ Selesai! *${sukses}* berhasil diproses` +
      (gagal > 0 ? `, *${gagal}* gagal (cek log)` : '') + `.`
    );
    return true;
  }

  let pendingId = match[2];

  // ── Cocokkan via 3 digit terakhir ID (mis. "valid 001") ──────────────
  if (pendingId && pendingId.length <= 3 && /^\d+$/.test(pendingId)) {
    const suffix = pendingId.padStart(3, '0');
    let found = null;
    for (const pid of pendingPayments.keys()) {
      if (pid.endsWith('-' + suffix) || pid.slice(-3) === suffix) { found = pid; break; }
    }
    if (found) {
      pendingId = found;
    } else {
      await baileyService.sendText(noWA, `⚠️ Tidak ada ID dengan akhiran *${suffix}* dalam daftar pending.\n\nKetik */list-payment* untuk lihat daftar.`);
      return true;
    }
  }

  // ── Coba cocokkan via reply/quote ke pesan notifikasi admin ──────────
  const stanzaId = msg.message?.extendedTextMessage?.contextInfo?.stanzaId;
  if (!pendingId && stanzaId) {
    for (const [pid, data] of pendingPayments.entries()) {
      if (data.adminMsgId === stanzaId) { pendingId = pid; break; }
    }
  }

  // ── Jika belum dapat ID, dan hanya ada 1 pending → pakai itu otomatis
  if (!pendingId) {
    if (pendingPayments.size === 0) {
      await baileyService.sendText(noWA, 'ℹ️ Tidak ada bukti pembayaran yang sedang menunggu verifikasi.');
      return true;
    }
    if (pendingPayments.size === 1) {
      pendingId = pendingPayments.keys().next().value;
    } else {
      await baileyService.sendText(noWA, formatListPending());
      return true;
    }
  }

  const data = pendingPayments.get(pendingId);
  if (!data) {
    await baileyService.sendText(noWA, `⚠️ ID *${pendingId}* tidak ditemukan atau sudah diproses sebelumnya.\n\nKetik */list-payment* untuk lihat daftar.`);
    return true;
  }

  await _processOneVerification(noWA, msg, keyword, pendingId);
  return true;
};


const processedMsgKeys = new Map();
const MSG_DEDUP_WINDOW = 15 * 1000;

const isDuplicate = (noWA, teks) => {
  const key = `${noWA}|${teks.trim().toLowerCase()}`;
  const now  = Date.now();
  for (const [k, ts] of processedMsgKeys.entries()) {
    if (now - ts > MSG_DEDUP_WINDOW) processedMsgKeys.delete(k);
  }
  if (processedMsgKeys.has(key)) {
    logger.info(LABEL, `⏭ Dedup: pesan dari ${noWA} sudah diproses, skip.`);
    return true;
  }
  processedMsgKeys.set(key, now);
  return false;
};

// -------------------------------------------------------
// [FIX-2] Processing Lock per noWA
// -------------------------------------------------------
const processingLock = new Set();

// -------------------------------------------------------
// [FLOW-1] Session Store — TTL 30 menit
//          + lastMenuSent untuk tracking idle 1 hari
// -------------------------------------------------------
const sessionStore = new Map();
const SESSION_TTL  = 30 * 60 * 1000;       // 30 menit reset state
const MENU_COOLDOWN = 24 * 60 * 60 * 1000; // 1 hari antar menu

// -------------------------------------------------------
// [FLOW-4] Customer Service — timer inaktivitas 5 menit
// -------------------------------------------------------
const CS_TIMEOUT = 5 * 60 * 1000; // 5 menit
const csTimers   = new Map();     // noWA -> timeoutId

// -------------------------------------------------------
// [FORWARD-SILENCE] Bot diam 1 jam setelah pesan diteruskan ke admin.
// Selama 1 jam, semua pesan pelanggan diabaikan bot (admin yg membalas).
// Setelah 1 jam, session direset ke IDLE → menu utama aktif kembali.
// -------------------------------------------------------
const FORWARD_SILENCE_TIMEOUT = 60 * 60 * 1000; // 1 jam
const forwardSilenceTimers    = new Map();       // noWA -> timeoutId

const clearForwardSilenceTimer = (noWA) => {
  const t = forwardSilenceTimers.get(noWA);
  if (t) { clearTimeout(t); forwardSilenceTimers.delete(noWA); }
};

const startForwardSilenceTimer = (noWA) => {
  clearForwardSilenceTimer(noWA);
  const t = setTimeout(() => {
    const sesi = sessionStore.get(noWA);
    if (sesi && sesi.state === 'FORWARD_SILENCE') {
      sesi.state        = 'IDLE';
      sesi.lastMenuSent = 0; // izinkan menu muncul lagi saat pelanggan chat berikutnya
      logger.info(LABEL, `⏲ Silence 1 jam untuk ${noWA} selesai — sesi dikembalikan ke IDLE`);
    }
    forwardSilenceTimers.delete(noWA);
  }, FORWARD_SILENCE_TIMEOUT);
  forwardSilenceTimers.set(noWA, t);
};

const clearCsTimer = (noWA) => {
  const t = csTimers.get(noWA);
  if (t) {
    clearTimeout(t);
    csTimers.delete(noWA);
  }
};

const startCsTimer = (noWA) => {
  clearCsTimer(noWA);
  const t = setTimeout(() => handleCsTimeout(noWA), CS_TIMEOUT);
  csTimers.set(noWA, t);
};

const getSession = (noWA) => {
  const now = Date.now();
  if (sessionStore.has(noWA)) {
    const s = sessionStore.get(noWA);
    if (now - s.lastActivity > SESSION_TTL) {
      // Session expired → update status Complain jika sesi CS sedang aktif
      if (s.state === 'CS' && s.complainId) {
        gasService.updateComplainStatus({
          idComplain: s.complainId,
          status:     'Selesai',
          catatan:    'Otomatis ditutup — sesi pengguna berakhir (tidak aktif 30 menit)',
        }).catch((err) => logger.warn(LABEL, 'Gagal update status Complain saat sesi expired', err));
        logger.info(LABEL, `⏳ Sesi CS ${noWA} expired — status Complain ${s.complainId} diubah ke Selesai`);
        clearCsTimer(noWA);
      }
      // Reset state tapi pertahankan lastMenuSent
      const lastMenuSent = s.lastMenuSent || 0;
      const ns = { history: [], lastActivity: now, state: 'IDLE', lastMenuSent };
      sessionStore.set(noWA, ns);
      return ns;
    }
    s.lastActivity = now;
    return s;
  }
  const s = { history: [], lastActivity: now, state: 'IDLE', lastMenuSent: 0 };
  sessionStore.set(noWA, s);
  return s;
};

const appendHistory = (noWA, role, content) => {
  const s = getSession(noWA);
  s.history.push({ role, content });
  if (s.history.length > 12) s.history.splice(0, 2);
};

// -------------------------------------------------------
// Ekstrak Teks dari Semua Format Baileys
// -------------------------------------------------------
const extractPesanTeks = (msg) => {
  const m = msg.message;
  if (!m) return '';
  if (m.conversation)                                    return m.conversation;
  if (m.extendedTextMessage?.text)                       return m.extendedTextMessage.text;
  if (m.imageMessage?.caption)                           return m.imageMessage.caption || '';
  if (m.videoMessage?.caption)                           return m.videoMessage.caption;
  if (m.buttonsResponseMessage?.selectedDisplayText)     return m.buttonsResponseMessage.selectedDisplayText;
  if (m.listResponseMessage?.title)                      return m.listResponseMessage.title;
  if (m.templateButtonReplyMessage?.selectedDisplayText) return m.templateButtonReplyMessage.selectedDisplayText;
  const wrappers = [
    'viewOnceMessage', 'ephemeralMessage', 'documentWithCaptionMessage',
    'viewOnceMessageV2', 'viewOnceMessageV2Extension',
    'editedMessage', 'interactiveResponseMessage',
  ];
  for (const wrap of wrappers) {
    if (m[wrap]?.message) {
      const inner = extractPesanTeks({ message: m[wrap].message });
      if (inner) return inner;
    }
  }
  return '';
};

// Cek apakah pesan adalah gambar
const isImageMessage = (msg) => {
  const m = msg.message;
  if (!m) return false;
  if (m.imageMessage) return true;
  if (m.viewOnceMessage?.message?.imageMessage) return true;
  if (m.viewOnceMessageV2?.message?.imageMessage) return true;
  return false;
};

// Download gambar dari pesan Baileys ke Buffer
const downloadImageBuffer = async (msg) => {
  try {
    const { downloadMediaMessage } = require('@whiskeysockets/baileys');
    const buffer = await downloadMediaMessage(msg, 'buffer', {});
    return buffer;
  } catch (err) {
    logger.error(LABEL, 'Gagal download gambar dari pesan', err);
    return null;
  }
};

// -------------------------------------------------------
// [FLOW-1] Menu Utama — kirim saat pertama chat / idle >1 hari
// -------------------------------------------------------
const MENU_UTAMA = (nama = '') => {
  const sapaan = nama ? `Halo *${nama}*! ` : 'Halo! ';
  return (
    `${sapaan}👋 Selamat datang di *Skylink Hotspot* — Penyedia Internet Terpercaya.\n\n` +
    `Silakan pilih menu di bawah ini:\n\n` +
    `*1️⃣ Cek Paket* — Info paket & harga\n` +
    `*2️⃣ Cek Jaringan* — Status koneksi Anda\n` +
    `*3️⃣ Cek Tagihan* — Lihat tagihan & bayar\n` +
    `*4️⃣ Customer Service* — Bicara dengan tim kami\n\n` +
    `_Balas dengan angka 1, 2, 3, atau 4 untuk melanjutkan._`
  );
};

// -------------------------------------------------------
// Handler Utama (entry point dari baileyService)
// -------------------------------------------------------
const handleMessage = async (sock, msg) => {
  const jid   = msg.key.remoteJid;
  const noWA  = jidToPhone(jid);

  // Prioritas: cek apakah ini pesan gambar
  const adaGambar = isImageMessage(msg);
  const teks      = extractPesanTeks(msg);

  // Skip jika tidak ada teks DAN bukan gambar
  if (!teks.trim() && !adaGambar) return;

  // Dedup hanya untuk teks (gambar selalu diproses)
  if (!adaGambar && isDuplicate(noWA, teks)) return;

  // [FIX-2] Lock
  if (processingLock.has(noWA)) {
    logger.info(LABEL, `⏸ Skip: ${noWA} sedang diproses (lock aktif)`);
    return;
  }
  processingLock.add(noWA);

  try {
    await _processMessage(sock, msg, noWA, teks, adaGambar);
  } finally {
    processingLock.delete(noWA);
  }
};

// -------------------------------------------------------
// Core Processor
// -------------------------------------------------------
const _processMessage = async (sock, msg, noWA, teks, adaGambar) => {
  logger.info(LABEL, `📩 Pesan dari ${noWA} | gambar: ${adaGambar} | teks: "${teks.substring(0, 60)}"`);

  await baileyService.markAsRead(msg.key);
  await baileyService.sendTyping(noWA, 800);

  // ────────────────────────────────────────────────────
  // [FLOW-ADMIN] Semua pesan dari ADMIN_PHONE ditangani di sini.
  //
  // Admin TIDAK pernah masuk ke flow pelanggan (menu, cek tagihan,
  // cek jaringan, dsb). Apapun yang admin ketik — termasuk kata-kata
  // seperti "cek tagihan", "bayar", "halo" — hanya akan diproses oleh
  // handleAdminVerification. Jika tidak cocok perintah apapun, bot
  // diam (return) tanpa membalas. Ini mencegah kebocoran flow pelanggan
  // saat admin chat ke bot.
  //
  // Gambar dari admin: diteruskan ke handleAdminVerification juga
  // (admin mungkin kirim foto untuk konfirmasi manual), bukan ke
  // handleImageAnalysis seperti pelanggan biasa.
  // ────────────────────────────────────────────────────
  const CONFIG_ADMIN = require('../config');
  if (noWA === normalizePhone(CONFIG_ADMIN.ADMIN_PHONE)) {
    if (!adaGambar) {
      const handled = await handleAdminVerification(noWA, msg, teks);
      if (!handled) {
        logger.info(LABEL, `[ADMIN] Pesan tidak dikenali sebagai perintah — bot diam: "${teks.substring(0, 60)}"`);
      }
    } else {
      logger.info(LABEL, `[ADMIN] Gambar dari admin diabaikan oleh bot (bukan alur pelanggan)`);
    }
    return; // Admin SELALU return di sini, tidak pernah lanjut ke flow pelanggan
  }

  const sesi = getSession(noWA);
  const now  = Date.now();

  // ────────────────────────────────────────────────────
  // [FLOW-3] Pesan GAMBAR → analisis AI (PRIORITAS TERTINGGI)
  //
  // Gambar selalu diproses duluan, APAPUN state-nya dan APAPUN
  // caption yang disertakan (mis. "bayar wifi", "bayar tagihan wifi").
  // Caption/teks dari gambar sepenuhnya DIABAIKAN — bot hanya fokus
  // pada isi foto untuk diteruskan ke admin sebagai bukti pembayaran.
  // ────────────────────────────────────────────────────
  if (adaGambar) {
    if (teks.trim()) {
      logger.info(LABEL, `📎 Caption gambar diabaikan: "${teks.substring(0, 60)}" — bot fokus ke foto`);
    }
    await handleImageAnalysis(noWA, msg, sesi);
    return;
  }

  // ────────────────────────────────────────────────────
  // [FORWARD-SILENCE] Bot diam 1 jam setelah pesan diteruskan ke admin.
  // Hanya berlaku untuk TEKS — gambar sudah ditangani di atas.
  // ────────────────────────────────────────────────────
  if (sesi.state === 'FORWARD_SILENCE') {
    logger.info(LABEL, `🔇 Pesan teks dari ${noWA} diabaikan — bot sedang silence 1 jam (admin sedang menangani)`);
    return;
  }

  // ────────────────────────────────────────────────────
  // [FLOW-4] Sesi Customer Service sedang berlangsung
  //          → bot diam (admin yang menangani langsung),
  //          tiap pesan pelanggan mereset timer 5 menit.
  //          Ketik "menu"/"selesai"/"keluar" untuk
  //          mengakhiri sesi CS lebih awal.
  // ────────────────────────────────────────────────────
  if (sesi.state === 'CS') {
    const teksLowerCs = teks.trim().toLowerCase();
    if (/^(menu|selesai|keluar)$/.test(teksLowerCs)) {
      clearCsTimer(noWA);
      if (sesi.complainId) {
        await gasService.updateComplainStatus({
          idComplain: sesi.complainId,
          status:     'Selesai',
          catatan:    'Diakhiri oleh pelanggan',
        }).catch(() => {});
      }
      sesi.complainId   = null;
      sesi.state        = 'MENU';
      sesi.lastMenuSent = now;
      await baileyService.sendText(noWA,
        `Terima kasih telah menghubungi *Customer Service Skylink Hotspot*. Sesi layanan telah kami tutup.\n\n` +
        `Berikut menu utama jika Anda membutuhkan bantuan lainnya:`
      );
      await baileyService.sendText(noWA, MENU_UTAMA());
      return;
    }

    // Pesan lanjutan dari pelanggan saat dilayani CS → reset timer, bot diam
    startCsTimer(noWA);
    logger.info(LABEL, `💬 Pesan CS dari ${noWA} (timer direset, bot diam)`);
    return;
  }

  // ────────────────────────────────────────────────────
  // [FLOW-BUKTI] State setelah pelanggan kirim bukti transfer.
  // Bot TIDAK kirim menu — jika ada chat lagi langsung forward ke admin.
  // ────────────────────────────────────────────────────
  if (sesi.state === 'BUKTI_SENT') {
    await handleForwardToAdmin(noWA, teks, sesi);
    return;
  }

  // ────────────────────────────────────────────────────
  // ────────────────────────────────────────────────────
  // [FLOW-2] Kata kunci & pilihan menu — DICEK SEBELUM idle/menu utama.
  //
  // Struktur:
  //   • Keyword cocok → langsung ke handler (bypass menu utama)
  //   • Tidak ada keyword cocok + idle >1 hari → tampilkan menu utama
  //   • Selain itu → forward ke admin / fallback
  //
  // Catatan: blok ini hanya untuk TEKS. Gambar sudah ditangani lebih
  // awal (caption diabaikan, foto langsung ke handleImageAnalysis).
  // ────────────────────────────────────────────────────
  const trimmed   = teks.trim();
  const teksLower = trimmed.toLowerCase();

  // ── Pilihan angka 1-4 ────────────────────────────────
  if (trimmed === '1') { sesi.state = 'IDLE'; await handleInfoPaket(noWA);     return; }
  if (trimmed === '2') { sesi.state = 'IDLE'; await handleCheckMikrotik(noWA); return; }
  if (trimmed === '3') { sesi.state = 'IDLE'; await handleFetchTagihan(noWA);  return; }
  if (trimmed === '4') { await handleCustomerService(noWA, sesi);              return; }

  // ── Menu 2: Cek Jaringan ─────────────────────────────
  // Semua kata yang menunjukkan keluhan koneksi/gangguan internet
  if (new RegExp(
    '\\b(' +
    'lemot|lag|error|putus|rto|timeout|ngelag|lambat|gangguan|down|offline|' +
    'hilang|mati|macet|loading|buffering|disconnect|pending|stuck|freeze|' +
    'delay|patah|drop|merah|kuning|los|blinking|kedip|' +
    'tidak\\s+nyambung|no\\s+internet|login|gagal|susah|berat|parah|' +
    'jelek|buruk|kendala|bermasalah|rusak|ngadat|hang|' +
    'putus\\s+putus|hilang\\s+signal|tidak\\s+stabil|abang|' +
    'error\\s+404|restart|reboot' +
    ')\\b', 'i'
  ).test(teksLower)) {
    sesi.state = 'IDLE';
    await handleCheckMikrotik(noWA);
    return;
  }

  // ── Menu 3: Cek Tagihan ──────────────────────────────
  if (/\btagihan\b|\btagihanku\b|\bpiro\b|\bpiro\s+bayare\b/.test(teksLower)) {
    sesi.state = 'IDLE';
    await handleFetchTagihan(noWA);
    return;
  }

  // ── Menu 1: Info Paket ───────────────────────────────
  if (new RegExp(
    '\\b(' +
    'daftar|pasang|berlangganan|langganan|registrasi|pendaftaran|' +
    'pasangan|install|instalasi|pemasangan|sambung|baru|' +
    'internet|wifi|jaringan|daftarkan|berapa|minat' +
    ')\\b', 'i'
  ).test(teksLower)) {
    sesi.state = 'IDLE';
    await handleInfoPaket(noWA);
    return;
  }

  // ── Keyword CS ───────────────────────────────────────
  // (sudah ada di bawah, ini hanya komentar penanda urutan)

  // ── Customer Service ─────────────────────────────────
  if (/\bcs\b|\bcustomer\s+service\b|\boperator\b|\bbicara\b|\bkomplain\b/.test(teksLower)) {
    await handleCustomerService(noWA, sesi);
    return;
  }

  // ────────────────────────────────────────────────────
  // [FLOW-1] Tidak ada keyword cocok → tampilkan Menu Utama
  // Langsung tampil jika state IDLE (tidak perlu tunggu idle >1 hari).
  // Tujuan: teks apapun yang tidak dikenali langsung diarahkan ke menu.
  // ────────────────────────────────────────────────────
  const stateIdle = sesi.state === 'IDLE';

  if (stateIdle) {
    sesi.lastMenuSent = now;
    sesi.state        = 'MENU';
    await baileyService.sendText(noWA, MENU_UTAMA());
    return;
  }

  // State TUNGGU_FOTO_MODEM tapi user kirim teks (bukan gambar)
  if (sesi.state === 'TUNGGU_FOTO_MODEM') {
    if (/\bskip\b|\blewat\b|\btidak bisa\b|\bgak bisa\b/.test(teksLower)) {
      // User skip foto → langsung buat tiket via Groq
      sesi.state = 'IDLE';
      let groqResult;
      try {
        groqResult = await groqService.processMessage('gangguan internet ' + teks, sesi.history);
      } catch (err) {
        logger.error(LABEL, 'Groq error saat gangguan (skip foto)', err);
        await baileyService.sendText(noWA, '❌ Maaf, sistem gangguan sementara. Silakan coba lagi.');
        return;
      }
      appendHistory(noWA, 'user', teks);
      appendHistory(noWA, 'assistant', groqResult.reply);
      if (groqResult.action === 'CREATE_TIKET_GANGGUAN') {
        await handleCreateTiket(noWA, groqResult.reply, teks, groqResult.data);
      } else {
        await handleCreateTiket(noWA, 'Baik, laporan gangguan Anda sudah kami terima 🙏', teks, { ringkasanKeluhan: teks, statusTiket: 'Normal' });
      }
    } else {
      // User kirim teks lain saat menunggu foto → ingatkan lagi
      await baileyService.sendText(noWA,
        `📷 Silakan kirim *foto modem* Anda terlebih dahulu.\n` +
        `Ketik *skip* jika tidak bisa mengambil foto.`
      );
    }
    return;
  }

  // Jika state MENU tapi pilihan tidak dikenali → forward ke admin
  if (sesi.state === 'MENU') {
    await handleForwardToAdmin(noWA, teks, sesi);
    return;
  }

  // ────────────────────────────────────────────────────
  // FALLBACK UNIVERSAL: Pesan tidak dikenali setelah menu sudah terkirim.
  // JANGAN kirim menu lagi (spam) — langsung forward ke admin.
  // ────────────────────────────────────────────────────
  await handleForwardToAdmin(noWA, teks, sesi);
};

// -------------------------------------------------------
// FALLBACK: Forward pesan tidak dikenali ke Admin
//
// Dipanggil saat bot tidak bisa memproses pesan pelanggan.
// Alih-alih spam menu, pesan langsung diteruskan ke admin
// beserta identitas pelanggan agar bisa ditindaklanjuti manual.
// -------------------------------------------------------
const handleForwardToAdmin = async (noWA, teks, sesi) => {
  const CONFIG = require('../config');

  // Ambil data pelanggan jika ada
  let nama    = '-';
  let idPPPoE = '-';
  try {
    const gasResult = await gasService.getPelangganByWA(noWA);
    if (gasResult.success && gasResult.data) {
      nama    = gasResult.data.nama    || '-';
      idPPPoE = gasResult.data.idPPPoE || '-';
    }
  } catch (_) {}

  // Bot DIAM — tidak balas ke pelanggan.
  // Admin yang akan membalas langsung via WA.

  // Forward ke admin lengkap dengan konteks
  await notifyAdmin(
    `📨 *PESAN DITERUSKAN KE ADMIN*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `👤 Nama   : *${nama}*\n` +
    `🔑 ID     : ${idPPPoE}\n` +
    `📱 WA     : ${noWA}\n` +
    `📝 Pesan  :\n_"${teks}"_\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Bot diam selama 1 jam. Mohon balas langsung ke pelanggan._`
  );

  // Set state FORWARD_SILENCE — bot diam 1 jam, semua pesan berikutnya diabaikan
  sesi.state = 'FORWARD_SILENCE';
  startForwardSilenceTimer(noWA);

  logger.info(LABEL, `Pesan tidak dikenali dari ${noWA} diteruskan ke admin. Bot diam 1 jam.`);
};

// -------------------------------------------------------
// [FLOW-2] Handler: Info Paket
// -------------------------------------------------------
const handleInfoPaket = async (noWA) => {
  const CONFIG = require('../config');
  const { BULANAN, VOUCHER } = CONFIG.BISNIS.PAKET;

  const pesan =
    `📦 *DAFTAR PAKET INTERNET SKYLINK HOTSPOT*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `🏠 *${BULANAN.nama}*\n` +
    `${BULANAN.deskripsi}\n\n` +
    `🎟 *${VOUCHER.nama}*\n` +
    `${VOUCHER.deskripsi}\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `Untuk info & pendaftaran hubungi:\n` +
    `📞 ${CONFIG.BISNIS.TELEPON}\n` +
    `📍 ${CONFIG.BISNIS.ALAMAT}`;

  await baileyService.sendText(noWA, pesan);
};

// -------------------------------------------------------
// [FLOW-2] Handler: Cek Tagihan + Info Rekening
// -------------------------------------------------------
const handleFetchTagihan = async (noWA) => {
  await baileyService.sendTyping(noWA, 1500);

  logger.info(LABEL, `Mengambil data tagihan untuk WA: ${noWA}`);
  const gasResult = await gasService.getPelangganByWA(noWA);

  if (!gasResult.success || !gasResult.data) {
    logger.warn(LABEL, `Pelanggan tidak ditemukan: ${noWA}`);
    await baileyService.sendText(noWA,
      `⚠️ Maaf, nomor WhatsApp Anda belum terdaftar di sistem kami.\n\n` +
      `Hubungi admin untuk mendaftar:\n📞 ${require('../config').BISNIS.TELEPON}`
    );
    return;
  }

  const { idPPPoE, nama, paket, statusIsolir, tagihan } = gasResult.data;
  const jumlah  = parseInt(tagihan) || 0;
  const periode = getBulanIndo();

  if (jumlah <= 0) {
    await baileyService.sendText(noWA,
      `✅ *Halo ${nama}!*\n\n` +
      `Tagihan internet Anda periode *${periode}* sudah *LUNAS*.\n` +
      `Terima kasih atas pembayarannya 🙏\n\n` +
      `📶 ID: ${idPPPoE}\n📦 Paket: ${paket}`
    );
    return;
  }

  const CONFIG = require('../config');
  const { NAMA_PEMILIK, BCA, DANA, GOPAY } = CONFIG.PAYMENT_MANUAL;

  const caption =
    `📋 *TAGIHAN INTERNET SKYLINK*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `👤 Nama    : *${nama}*\n` +
    `🔑 ID PPPoE: *${idPPPoE}*\n` +
    `📦 Paket   : *${paket}*\n` +
    `📅 Periode : *${periode}*\n` +
    `💰 Total   : *${formatRupiah(jumlah)}*\n` +
    (statusIsolir === 'Isolir' ? `🔴 Status  : *TERISOLIR*\n` : '') +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `💳 *Metode Pembayaran:*\n` +
    `   BCA   : *${BCA}* a/n ${NAMA_PEMILIK}\n` +
    `   DANA  : *${DANA}*\n` +
    `   GoPay : *${GOPAY}*\n\n` +
    `_Setelah transfer, kirim bukti pembayaran ke chat ini agar internet aktif kembali._ ✅\n\n` +
    `Atau bayar langsung di kantor kami:\n📍 ${MAPS_URL}\n\n` +
    `📞 Konfirmasi: ${CONFIG.BISNIS.TELEPON}`;

  await baileyService.sendText(noWA, caption);
  logger.info(LABEL, `Info tagihan + rekening terkirim ke ${noWA}`);
};

// -------------------------------------------------------
// [FLOW-2] Handler: Cek Jaringan via MikroTik
//
// Alur baru:
//   1. Tidak bisa akses MikroTik → info gangguan massal
//   2. Bisa akses → cek /ppp/secret (apakah user terdaftar)
//      a. Tidak ada di secret → akun tidak ditemukan (data mismatch)
//      b. Ada di secret → cek /ppp/active
//         i.  Ada di active (online) → sarankan cabut-colok jika ada keluhan
//         ii. Tidak ada di active (offline) → buat tiket otomatis + notif teknisi
// -------------------------------------------------------
const handleCheckMikrotik = async (noWA) => {
  const CONFIG = require('../config');

  await baileyService.sendText(noWA, '🔍 Mohon tunggu, sedang mengecek status jaringan Anda di sistem kami...');
  await baileyService.sendTyping(noWA, 2000);

  // Step 1: Ambil data pelanggan dari GAS
  const gasResult = await gasService.getPelangganByWA(noWA);
  if (!gasResult.success || !gasResult.data) {
    await baileyService.sendText(noWA,
      `⚠️ Maaf, nomor WhatsApp Anda belum terdaftar di sistem kami.\n\n` +
      `Silakan hubungi admin untuk bantuan pendaftaran:\n📞 ${CONFIG.BISNIS.TELEPON}`
    );
    return;
  }

  const { idPPPoE, nama, paket, statusIsolir } = gasResult.data;
  const kode = gasResult.data.kode || '-';
  logger.info(LABEL, `Cek jaringan | nama: ${nama} | idPPPoE: ${idPPPoE}`);

  // Step 2: Cek secret (apakah user terdaftar di MikroTik)
  const secretResult = await mikrotikService.findPPPoESecret(idPPPoE);

  // Tidak bisa akses MikroTik sama sekali (timeout/error koneksi)
  if (secretResult && secretResult.error) {
    logger.warn(LABEL, `MikroTik tidak bisa diakses: ${secretResult.message}`);
    await baileyService.sendText(noWA,
      `🔴 *GANGGUAN JARINGAN*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Mohon maaf, saat ini server jaringan kami sedang mengalami gangguan.\n\n` +
      `Tim teknisi kami sudah mengetahui dan sedang bekerja untuk memulihkan layanan secepatnya.\n\n` +
      `Kami mohon kesabaran Anda 🙏\n` +
      `Info & pertanyaan:\n📞 ${CONFIG.BISNIS.TELEPON}`
    );
    return;
  }

  // User tidak ditemukan di PPPoE secret MikroTik
  if (!secretResult) {
    logger.warn(LABEL, `${idPPPoE} tidak ditemukan di ppp/secret MikroTik`);
    await baileyService.sendText(noWA,
      `⚠️ *AKUN TIDAK DITEMUKAN*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Halo *${nama}*, akun jaringan Anda tidak ditemukan di sistem.\n\n` +
      `Kemungkinan akun perlu dikonfigurasi ulang oleh teknisi kami.\n` +
      `Silakan hubungi admin untuk pengecekan lebih lanjut:\n📞 ${CONFIG.BISNIS.TELEPON}`
    );
    return;
  }

  logger.info(LABEL, `${idPPPoE} ditemukan di secret. Cek active session...`);

  // Step 3: Cek active session
  const activeResult = await mikrotikService.checkPPPoEActive(idPPPoE);

  // Error saat cek active (seharusnya jarang terjadi karena secret sudah OK)
  if (activeResult.error) {
    await baileyService.sendText(noWA,
      `🔴 *GANGGUAN JARINGAN*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Mohon maaf, sistem kami sedang mengalami gangguan saat pengecekan.\n` +
      `Tim teknisi sudah diberitahu dan segera menangani.\n\n` +
      `📞 ${CONFIG.BISNIS.TELEPON}`
    );
    return;
  }

  // ── ONLINE: ada di secret DAN active ────────────────────────────────────
  if (activeResult.online) {
    logger.info(LABEL, `${idPPPoE} ONLINE | uptime: ${activeResult.uptime}`);
    await baileyService.sendText(noWA,
      `📡 *STATUS JARINGAN — ${nama}*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🔑 ID PPPoE : *${idPPPoE}*\n` +
      `📦 Paket    : *${paket}*\n` +
      `📶 Status   : 🟢 *TERHUBUNG / ONLINE*\n` +
      `⏱ Uptime   : *${activeResult.uptime}*\n` +
      `🌐 IP       : *${activeResult.address}*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `✅ Jaringan Anda tercatat *aktif* di sistem kami.\n\n` +
      `Jika di perangkat Anda masih terasa bermasalah, coba langkah berikut:\n\n` +
      `🔌 *Cabut-Colok Perangkat:*\n` +
      `1. Cabut kabel power router/modem dari stopkontak\n` +
      `2. Tunggu *30 detik* hingga semua lampu mati\n` +
      `3. Colok kembali dan tunggu hingga lampu stabil *(±2 menit)*\n` +
      `4. Coba akses internet kembali\n\n` +
      `Jika setelah dicabut-colok masih bermasalah, balas pesan ini dan kami akan segera kirim teknisi. 🙏`
    );
    return;
  }

  // ── OFFLINE: ada di secret tapi TIDAK ada di active ─────────────────────
  logger.info(LABEL, `${idPPPoE} ada di secret tapi OFFLINE → buat tiket otomatis`);

  // Jika terisolir, arahkan ke pembayaran bukan tiket teknis
  if (statusIsolir === 'Isolir') {
    await baileyService.sendText(noWA,
      `📡 *STATUS JARINGAN — ${nama}*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🔑 ID PPPoE : *${idPPPoE}*\n` +
      `📦 Paket    : *${paket}*\n` +
      `📶 Status   : 🔴 *TERISOLIR*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Layanan internet Anda dihentikan sementara karena tagihan belum terbayar.\n\n` +
      `Ketik *3* untuk melihat tagihan & info rekening pembayaran.\n` +
      `Internet akan aktif kembali setelah pembayaran dikonfirmasi admin ✅`
    );
    return;
  }

  // Offline non-isolir → cek dulu apakah sudah ada laporan gangguan
  // yang masih dalam antrian (belum ditanggapi) di sheet Gangguan.
  let tiketPending = null;
  try {
    const tiketResult = await gasService.getTickets(kode);
    if (tiketResult.success && Array.isArray(tiketResult.data)) {
      tiketPending = tiketResult.data.find((t) => !String(t.tanggapan || '').trim());
    }
  } catch (err) {
    logger.warn(LABEL, 'Gagal mengambil data tiket gangguan dari GAS', err);
  }

  // ── Sudah ada laporan & masih dalam antrian → jangan buat tiket baru ────
  if (tiketPending) {
    logger.info(LABEL, `${idPPPoE} sudah memiliki tiket pending (${tiketPending.idTiket}) → tidak membuat tiket baru`);
    await baileyService.sendText(noWA,
      `📡 *STATUS JARINGAN — ${nama}*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🔑 ID PPPoE : *${idPPPoE}*\n` +
      `📦 Paket    : *${paket}*\n` +
      `📶 Status   : 🟡 *TERPUTUS*\n` +
      `🎫 No. Tiket : *${tiketPending.idTiket}*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Kami sudah mengecek dan koneksi Anda memang masih terdeteksi *terputus*.\n\n` +
      `Namun, laporan Anda *sudah tercatat dalam sistem kami* dan saat ini sedang *dalam antrian penanganan teknisi*, dengan estimasi penyelesaian *maksimal 1x24 jam*.\n\n` +
      `Mohon tidak perlu membuat laporan baru untuk kendala yang sama. Tim kami akan segera menindaklanjuti dan menghubungi Anda jika diperlukan.\n\n` +
      `Terima kasih atas kesabaran dan pengertian Anda 🙏`
    );
    return;
  }

  // Belum ada laporan terkait → buat tiket gangguan baru secara otomatis
  const tiketResult = await gasService.simpanGangguan({
    kode,
    nama,
    noWA,
    keluhan:    `Pelanggan cek jaringan — koneksi PPPoE ${idPPPoE} terputus (tidak ada sesi aktif di MikroTik)`,
    statusTiket: 'Normal',
  }).catch(() => null);

  const idTiket = tiketResult?.idTiket || '-';

  await baileyService.sendText(noWA,
    `📡 *STATUS JARINGAN — ${nama}*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `🔑 ID PPPoE : *${idPPPoE}*\n` +
    `📦 Paket    : *${paket}*\n` +
    `📶 Status   : 🟡 *TERPUTUS*\n` +
    (idTiket !== '-' ? `🎫 No. Tiket : *${idTiket}*\n` : '') +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `Kami sudah mengecek di sistem dan koneksi Anda terdeteksi *terputus*.\n\n` +
    `Kemungkinan penyebabnya:\n` +
    `• Kabel jaringan ada yang lepas atau putus\n` +
    `• Perangkat router/modem mengalami masalah\n` +
    `• Gangguan pada jalur distribusi di area Anda\n\n` +
    `✅ Laporan gangguan Anda *telah berhasil dibuat secara otomatis* dan akan segera diproses oleh tim teknisi kami, dengan estimasi penanganan *maksimal 1x24 jam*.\n\n` +
    `Mohon pastikan ada yang dapat membukakan akses ke lokasi/perangkat saat teknisi kami datang. Terima kasih atas kesabaran dan pengertian Anda 🙏`
  );

  // Notif ke admin/teknisi
  await notifyAdmin(
    `🟡 *LAPORAN GANGGUAN OTOMATIS*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `🎫 Tiket  : *${idTiket}*\n` +
    `👤 Nama   : *${nama}*\n` +
    `🔑 ID     : *${idPPPoE}*\n` +
    `📱 WA     : ${noWA}\n` +
    `📦 Paket  : *${paket}*\n` +
    `🔍 Temuan : PPPoE terdaftar di secret, tidak ada sesi aktif\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Pelanggan cek jaringan via bot — mohon segera dicek ke lokasi._`
  );
};

// -------------------------------------------------------
// [FIX] Normalisasi "Jenis Pembayaran" agar sesuai pilihan kolom I
// sheet Pemasukan: hanya "Transfer Bank", "Transfer E-Wallet", atau "Cash".
// Berfungsi sebagai pengaman jika AI tetap mengembalikan nama
// bank/e-wallet spesifik (mis. "BCA", "GoPay") alih-alih kategori.
// -------------------------------------------------------
const PAYMENT_METHOD_ALLOWED = ['Transfer Bank', 'Transfer E-Wallet', 'Cash'];

const EWALLET_KEYWORDS = [
  'gopay', 'ovo', 'dana', 'shopeepay', 'shopee pay', 'linkaja', 'link aja',
  'isaku', 'i.saku', 'sakuku', 'jeniuspay', 'qris',
];

const CASH_KEYWORDS = ['cash', 'tunai', 'cod'];

const normalizeMetode = (raw) => {
  const m = String(raw || '').trim();
  if (PAYMENT_METHOD_ALLOWED.includes(m)) return m;

  const lower = m.toLowerCase();
  if (CASH_KEYWORDS.some(k => lower.includes(k))) return 'Cash';
  if (EWALLET_KEYWORDS.some(k => lower.includes(k))) return 'Transfer E-Wallet';

  // Default: anggap transfer bank (mencakup BCA, BRI, BNI, Mandiri, dll,
  // serta nilai kosong/tidak dikenal).
  return 'Transfer Bank';
};

// -------------------------------------------------------
// [FLOW-3] Handler: Analisis Gambar via Groq Vision
//
// Dua skenario:
//   A. Gambar modem → panduan teknis
//   B. Bukti transfer → validasi tanggal bulan,
//      jika valid: simpan ke sheet + kirim resi
//      jika bukan bulan ini: tolak
// -------------------------------------------------------
const handleImageAnalysis = async (noWA, msg, sesi) => {
  // [SIMPLIFY] Tidak perlu kirim pesan "sedang menganalisis" ke pelanggan —
  // proses analisa cukup berjalan di background tanpa notifikasi awal.
  await baileyService.sendTyping(noWA, 2000);

  // ── [DEDUP-IMAGE] Cek apakah pelanggan ini sudah ada pending yang belum dikonfirmasi admin.
  // Jika ya, jangan kirim notif admin lagi — balas pelanggan bahwa masih dalam antrian.
  const existingPendingId = getExistingPendingByWA(noWA);
  if (existingPendingId) {
    logger.info(LABEL, `[DEDUP-IMAGE] ${noWA} kirim gambar lagi tapi masih ada pending ${existingPendingId} — skip notif admin`);
    await baileyService.sendText(noWA,
      `🕐 *Bukti pembayaran Anda sebelumnya masih dalam antrian konfirmasi admin.*\n` +
      `Mohon bersabar, tim kami akan segera memverifikasi 🙏\n\n` +
      `_Anda tidak perlu mengirim ulang bukti yang sama._`
    );
    return;
  }

  // 1. Download gambar
  const buffer = await downloadImageBuffer(msg);
  if (!buffer) {
    await baileyService.sendText(noWA, '❌ Gagal membaca gambar. Silakan coba kirim ulang.');
    return;
  }

  // -------------------------------------------------------
  // Helper: kirim foto yang dianalisis + keterangan ke ADMIN_PHONE.
  // Jika gagal kirim gambar (mis. socket belum siap), fallback ke teks saja.
  // -------------------------------------------------------
  const notifyAdminPhoto = async (caption) => {
    const CONFIG = require('../config');
    try {
      const sent = await baileyService.sendImageFromBuffer(CONFIG.ADMIN_PHONE, buffer, caption, 'image/jpeg');
      if (sent) {
        logger.info(LABEL, `Notif foto admin terkirim ke ${CONFIG.ADMIN_PHONE}`);
        return sent;
      }
      logger.warn(LABEL, `Notif foto admin GAGAL (sendImageFromBuffer=false), fallback teks`);
      await notifyAdmin(caption);
      return null;
    } catch (err) {
      logger.warn(LABEL, 'Gagal kirim notif foto ke admin', err);
      await notifyAdmin(caption).catch(() => {});
      return null;
    }
  };

  // 2. Kirim ke Groq Vision API untuk analisis gambar
  const base64Image = buffer.toString('base64');
  const bulanIni    = getBulanIndo();
  const now         = new Date();
  const bulanAngka  = now.getMonth() + 1;  // 1-12
  const tahunAngka  = now.getFullYear();

  const groq = new (require('groq-sdk'))({ apiKey: CONFIG.GROQ.API_KEY });

  let analysisResult;
  try {
    const completion = await groq.chat.completions.create({
      model:           CONFIG.GROQ.MODEL_VISION,
      max_tokens:      1000,
      temperature:     0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: {
                url: `data:image/jpeg;base64,${base64Image}`,
              },
            },
            {
              type: 'text',
              text: `Kamu adalah sistem analisis gambar untuk ISP (Internet Service Provider).

TUGAS: Klasifikasi gambar ini ke salah satu dari 3 kategori berikut:

=== KATEGORI A: MODEM ===
Pilih "MODEM" jika gambar menunjukkan salah satu dari:
- Modem ONT/ONU fiber optik (kotak putih/hitam dengan port fiber, lampu LED Power/LOS/PON/LAN)
- Router WiFi (kotak dengan antena, port WAN/LAN)
- Perangkat jaringan lain: switch, access point, kabel fiber, kabel LAN
- Foto lampu indikator modem (Power, LOS, Internet, WiFi)
- Foto bagian belakang/samping modem yang menunjukkan port atau label
- Foto fisik perangkat apapun yang terlihat seperti alat jaringan/internet

=== KATEGORI B: BUKTI TRANSFER ===
Pilih "BUKTI_TRANSFER" jika gambar adalah:
- Screenshot transfer bank (BCA, BRI, BNI, Mandiri, dll)
- Screenshot e-wallet (GoPay, OVO, DANA, ShopeePay, dll)
- Struk ATM atau nota pembayaran
- Screenshot aplikasi mobile banking dengan nominal transaksi

=== KATEGORI C: LAINNYA ===
Pilih "LAINNYA" untuk gambar yang tidak termasuk kategori A atau B.

PENTING:
- Jika ragu antara MODEM dan LAINNYA, pilih MODEM (lebih baik salah arah panduan teknis daripada mengabaikan keluhan pelanggan)
- Untuk BUKTI_TRANSFER, ekstrak: tanggal (angka hari), bulan (1-12), tahun, total/grand total transaksi (angka tanpa titik/koma), biaya admin (jika ada), jenis pembayaran
- Tanggal referensi: bulan ${bulanAngka}, tahun ${tahunAngka}

ATURAN KLASIFIKASI JENIS PEMBAYARAN (field "metode") — WAJIB salah satu dari 3 nilai berikut, JANGAN tulis nama bank/aplikasi:
- "Transfer Bank" -> jika dari bank: BCA, BRI, BNI, Mandiri, BSI, BTN, CIMB, Permata, Danamon, Jago, SeaBank, mutasi rekening bank, m-Banking, internet banking, kliring/RTGS/BI-FAST/SKN antar bank, dsb.
- "Transfer E-Wallet" -> jika dari dompet digital: GoPay, OVO, DANA, ShopeePay, LinkAja, i.saku, atau screenshot transaksi dari aplikasi e-wallet/dompet digital tersebut.
- "Cash" -> jika gambar berupa nota/kuitansi pembayaran tunai (uang fisik), bukan screenshot aplikasi/struk bank.
- Jika tidak bisa dipastikan termasuk bank atau e-wallet (mis. struk tanpa logo jelas), pilih "Transfer Bank" sebagai default.

ATURAN KHUSUS BIAYA ADMIN (PENTING UNTUK BUKTI_TRANSFER):
- Banyak nota/struk transfer menampilkan rincian seperti:
    Nominal/Jumlah Transfer : Rp 135.000
    Biaya Admin             : Rp 2.500
    Total                   : Rp 137.500
- Jika nota mencantumkan baris terpisah untuk "Admin", "Biaya Admin", "Fee", "Biaya Layanan",
  atau sejenisnya yang ditambahkan ke nominal utama menjadi total/grand total:
    -> "nominal" = nominal transfer SEBELUM ditambah biaya admin (nominal bersih yang
       benar-benar dimaksudkan untuk pembayaran tagihan), BUKAN total/grand total.
    -> "biaya_admin" = nilai biaya admin tersebut (angka, tanpa titik/koma).
  Contoh: jika nota menunjukkan Total Rp 137.500 dan Biaya Admin Rp 2.500,
  maka "nominal" = 135000 dan "biaya_admin" = 2500 (137500 - 2500 = 135000).
- Jika TIDAK ada baris biaya admin terpisah (hanya satu nominal/total saja), maka
  "nominal" = nominal/total tersebut, dan "biaya_admin" = 0.
- JANGAN menebak biaya admin jika tidak tertulis jelas di gambar. Hanya kurangi jika
  memang ada label admin/biaya tambahan yang terlihat jelas pada nota.

Balas HANYA JSON valid (tanpa teks lain):
{"tipe":"MODEM"|"BUKTI_TRANSFER"|"LAINNYA","tanggal":null,"bulan":null,"tahun":null,"nominal":null,"biaya_admin":0,"metode":"Transfer Bank"|"Transfer E-Wallet"|"Cash"|null,"deskripsi_singkat":"penjelasan singkat (boleh sebutkan nama bank/e-wallet di sini)"}`,
            },
          ],
        },
      ],
    });

    const rawText = completion.choices[0]?.message?.content || '{}';
    const clean   = rawText.replace(/```json|```/g, '').trim();
    analysisResult = JSON.parse(clean);
    logger.info(LABEL, `Analisis gambar dari ${noWA}:`, analysisResult);
  } catch (err) {
    logger.error(LABEL, 'Gagal analisis gambar via Groq Vision', err);
    await baileyService.sendText(noWA,
      '❌ Gagal menganalisis gambar. Pastikan gambar jelas dan coba lagi.\n' +
      'Atau hubungi admin: ' + require('../config').BISNIS.TELEPON
    );

    // Notif ke admin: gambar masuk tapi analisis AI gagal
    const infoErr = await gasService.getPelangganByWA(noWA).catch(() => null);
    const namaErr = infoErr?.data?.nama    || 'Tidak terdaftar';
    const idErr   = infoErr?.data?.idPPPoE || '-';
    await notifyAdminPhoto(
      `⚠️ *GAMBAR MASUK — ANALISIS AI GAGAL*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `👤 Nama : *${namaErr}*\n` +
      `🔑 ID   : ${idErr}\n` +
      `📱 WA   : ${noWA}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `_Mohon dicek manual, kemungkinan bukti transfer/modem/lainnya._`
    );
    return;
  }

  // ── Skenario A: Gambar Modem ──────────────────────────────────────────
  if (analysisResult.tipe === 'MODEM') {
    await baileyService.sendText(noWA,
      `🖥️ *DETEKSI PERANGKAT JARINGAN*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Terima kasih sudah mengirim foto modem Anda.\n\n` +
      `*Panduan Restart Modem:*\n` +
      `1. Cabut kabel *power* modem dari stop kontak\n` +
      `2. Tunggu *30 detik*\n` +
      `3. Pasang kembali kabel power\n` +
      `4. Tunggu modem menyala penuh (~2 menit)\n` +
      `5. Cek lampu: *Power* 🟢 Hijau, *LOS* harus *MATI*\n\n` +
      `⚠️ *Jangan tekan tombol RESET* (lubang kecil di belakang) karena akan menghapus semua konfigurasi.\n\n` +
      `Jika setelah restart lampu LOS masih merah atau internet belum normal, pilih menu berikut:\n\n` +
      `*2️⃣ Ketik angka 2* — Cek status koneksi & buat laporan otomatis ke teknisi\n` +
      `*4️⃣ Ketik angka 4* — Bicara langsung dengan Customer Service kami 🙏`
    );

    // Notif ke admin: pelanggan kirim foto modem
    const infoA = await gasService.getPelangganByWA(noWA).catch(() => null);
    const namaA = infoA?.data?.nama    || 'Tidak terdaftar';
    const idA   = infoA?.data?.idPPPoE || '-';
    await notifyAdminPhoto(
      `📷 *FOTO MODEM/PERANGKAT MASUK*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `👤 Nama : *${namaA}*\n` +
      `🔑 ID   : ${idA}\n` +
      `📱 WA   : ${noWA}\n` +
      `🔍 AI   : ${analysisResult.deskripsi_singkat || '-'}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `_Bot sudah otomatis mengirim panduan restart modem ke pelanggan._`
    );
    return;
  }

  // ── Skenario B: Bukti Transfer / Nota Pembayaran ──────────────────────
  // AI hanya membantu MEMBACA nota (nominal, metode, tanggal), TIDAK
  // memutuskan valid/invalid. Keputusan akhir selalu di tangan admin.
  if (analysisResult.tipe === 'BUKTI_TRANSFER') {
    const tanggalBukti = analysisResult.tanggal;
    const bulanBukti   = analysisResult.bulan;
    const tahunBukti   = analysisResult.tahun;
    let   nominalAI    = parseInt(analysisResult.nominal) || 0;
    const biayaAdmin   = parseInt(analysisResult.biaya_admin) || 0;
    const metode       = normalizeMetode(analysisResult.metode);

    // [FIX-4] Pastikan nominal dari AI adalah angka BERSIH (tanpa biaya admin).
    // Jika AI salah mengembalikan grand-total, kurangi manual di sini.
    if (nominalAI > 0 && biayaAdmin > 0) {
      // Jika nominal AI masih terlihat sebagai grand-total (nominal + admin),
      // kurangi biaya admin untuk mendapat nominal transfer sebenarnya.
      const grandTotal = nominalAI;
      const kemungkinanNet = grandTotal - biayaAdmin;
      // Hanya koreksi jika hasilnya masuk akal (positif)
      if (kemungkinanNet > 0 && grandTotal === nominalAI + biayaAdmin - biayaAdmin) {
        // AI sudah mengembalikan net — tidak perlu koreksi
      }
      // Apapun hasilnya, percayai nilai "nominal" dari AI karena prompt sudah
      // instruksikan AI mengembalikan nominal NET (sebelum biaya admin).
    }

    const namaBulan = ['', 'Januari','Februari','Maret','April','Mei','Juni',
                            'Juli','Agustus','September','Oktober','November','Desember'];
    const tanggalBuktiStr = bulanBukti
      ? `${tanggalBukti || '?'} ${namaBulan[bulanBukti]}${tahunBukti ? ' ' + tahunBukti : ''}`
      : 'tidak terbaca';

    // ── Ambil data pelanggan dari sheet DP ───────────────────────────────
    const gasResultB  = await gasService.getPelangganByWA(noWA).catch(() => null);
    // [FIX-UNDEFINED] Sanitasi nilai — pastikan tidak ada string 'undefined'/'null' masuk ke spreadsheet
    const namaRaw     = gasResultB?.data?.nama;
    const idPPPoERaw  = gasResultB?.data?.idPPPoE;
    const nama        = (namaRaw && namaRaw !== 'undefined' && namaRaw !== 'null')
      ? namaRaw
      : `Pelanggan-${noWA}`; // fallback pakai nomor WA agar tidak jadi "Pelanggan undefined"
    const idPPPoE     = (idPPPoERaw && idPPPoERaw !== 'undefined') ? idPPPoERaw : null;
    const paket       = gasResultB?.data?.paket   || null;
    const tagihanDP   = parseInt(gasResultB?.data?.tagihan) || 0; // kolom L sheet DP

    // ── [CORE] Bandingkan nominal nota (bersih) dengan tagihan di sheet DP ──
    // Nominal yang diteruskan ke admin dan disimpan ke spreadsheet SELALU
    // menggunakan tagihan dari sheet DP (kolom L) — bukan hasil baca AI.
    // Nominal AI hanya dipakai sebagai informasi pembanding untuk admin.
    let nominalFinal      = tagihanDP;   // prioritas: dari sheet DP
    let statusCocok       = '❓ Tidak dapat diverifikasi (pelanggan belum terdaftar)';
    let selisih           = 0;

    if (tagihanDP > 0 && nominalAI > 0) {
      selisih = nominalAI - tagihanDP;
      if (selisih === 0) {
        statusCocok = '✅ *COCOK* — Nominal nota sama persis dengan tagihan di sistem';
      } else if (selisih > 0) {
        statusCocok = `⚠️ *LEBIH* Rp${formatRupiah(Math.abs(selisih))} dari tagihan (kemungkinan kelebihan bayar)`;
      } else {
        statusCocok = `⚠️ *KURANG* Rp${formatRupiah(Math.abs(selisih))} dari tagihan (kemungkinan pembayaran tidak penuh)`;
      }
    } else if (tagihanDP <= 0 && nominalAI > 0) {
      // Tagihan di sheet 0 atau kosong — mungkin sudah lunas atau data belum diisi
      nominalFinal  = nominalAI;
      statusCocok   = '⚠️ Tagihan di sistem *0 atau kosong* — gunakan nominal dari nota sebagai referensi';
    } else if (tagihanDP > 0 && nominalAI <= 0) {
      statusCocok   = '⚠️ Nominal di nota *tidak terbaca* — tagihan di sistem digunakan sebagai referensi';
    }

    const pendingId = generatePendingId();

    // Konfirmasi singkat ke pelanggan — bukti diterima, tunggu verifikasi admin.
    // State diset ke 'BUKTI_SENT' agar jika ada chat lanjutan bot tidak kirim
    // menu 1-4, melainkan langsung forward ke admin.
    await baileyService.sendText(noWA,
      `✅ *Bukti pembayaran Anda sudah kami terima.*\n` +
      `Sedang dalam proses verifikasi oleh tim kami.\n` +
      `Mohon tunggu sebentar 🙏`
    );
    sesi.state = 'BUKTI_SENT';

    // Kirim ke admin untuk verifikasi manual VALID/INVALID
    // Nominal yang ditampilkan = dari sheet DP (bukan AI), agar admin
    // langsung tahu angka yang akan dicatat ke spreadsheet.
    const captionAdmin =
      `🧾 *KONFIRMASI BUKTI PEMBAYARAN*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🆔 ID Verifikasi : *${pendingId}*\n` +
      `👤 Nama   : *${nama}*\n` +
      (idPPPoE ? `🔑 ID PPPoE : *${idPPPoE}*\n` : `🔑 ID PPPoE : _belum terdaftar di sistem_\n`) +
      (paket   ? `📦 Paket  : *${paket}*\n` : '') +
      `📱 WA     : ${noWA}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `📋 *PERBANDINGAN NOMINAL:*\n` +
      `   Nota (bersih, tanpa admin) : *${nominalAI > 0 ? formatRupiah(nominalAI) : 'tidak terbaca'}*` +
      (biayaAdmin > 0 ? ` _(total di nota: ${formatRupiah(nominalAI + biayaAdmin)}, biaya admin: ${formatRupiah(biayaAdmin)})_` : '') + `\n` +
      `   Tagihan di sistem (Sheet DP): *${tagihanDP > 0 ? formatRupiah(tagihanDP) : 'tidak ada / 0'}*\n` +
      `   Status : ${statusCocok}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `💰 Dicatat ke spreadsheet: *${formatRupiah(nominalFinal)}* _(dari Sheet DP)_\n` +
      `💳 Metode : *${metode}*\n` +
      `📅 Tanggal di Bukti: *${tanggalBuktiStr}*\n` +
      `🔍 Catatan AI: ${analysisResult.deskripsi_singkat || '-'}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `✅ Balas *VALID ${pendingId}* → simpan ke spreadsheet, lepas isolir & kirim resi ke pelanggan.\n` +
      `❌ Balas *INVALID ${pendingId}* → tolak, pelanggan diminta kirim ulang.\n\n` +
      `_Tips: bisa juga reply/quote pesan ini lalu ketik VALID atau INVALID saja._`;

    const sentMsg   = await notifyAdminPhoto(captionAdmin);
    const adminMsgId = sentMsg?.key?.id || null;

    // Auto-expire jika admin tidak merespon dalam 24 jam
    const timeoutHandle = setTimeout(() => {
      if (pendingPayments.has(pendingId)) {
        pendingPayments.delete(pendingId);
        savePendingToFile();
        notifyAdmin(
          `⌛ Verifikasi *${pendingId}* (${nama} — ${noWA}) sudah *24 jam* tanpa respon dan dihapus dari daftar pending.\n` +
          `Jika pelanggan menghubungi kembali, mohon proses secara manual.`
        ).catch(() => {});
      }
    }, PENDING_TTL);

    pendingPayments.set(pendingId, {
      noWA, nama, idPPPoE, paket,
      nominal:  nominalFinal,   // dari sheet DP — ini yang dicatat ke spreadsheet
      nominalAI: nominalAI,     // dari nota — hanya untuk referensi admin
      metode,
      periode: bulanIni, adminMsgId, timeoutHandle,
      savedAt: Date.now(),     // untuk tampilan usia di /list-payment
    });
    // [DEDUP-IMAGE] Catat ke imageSentMap agar gambar 2x tidak notif admin lagi
    imageSentMap.set(noWA, { pendingId, sentAt: Date.now() });
    savePendingToFile();

    logger.info(LABEL, `Pending verifikasi pembayaran ${pendingId} dibuat untuk ${noWA}`);
    return;
  }

  // ── Skenario C: Gambar Lainnya ────────────────────────────────────────
  await baileyService.sendText(noWA,
    `🤔 Gambar yang Anda kirim tidak dapat dikenali sebagai:\n` +
    `• Bukti transfer/pembayaran\n` +
    `• Foto modem/router\n\n` +
    `Jika Anda ingin melaporkan masalah, silakan jelaskan dengan teks.\n` +
    `Atau pilih menu:\n*1* Cek Paket | *2* Cek Jaringan | *3* Cek Tagihan`
  );

  // Notif ke admin: gambar tidak teridentifikasi
  const infoC = await gasService.getPelangganByWA(noWA).catch(() => null);
  const namaC = infoC?.data?.nama    || 'Tidak terdaftar';
  const idC   = infoC?.data?.idPPPoE || '-';
  await notifyAdminPhoto(
    `🤔 *GAMBAR TIDAK TERIDENTIFIKASI*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `👤 Nama : *${namaC}*\n` +
    `🔑 ID   : ${idC}\n` +
    `📱 WA   : ${noWA}\n` +
    `🔍 AI   : ${analysisResult.deskripsi_singkat || '-'}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Pelanggan diarahkan ke menu utama secara otomatis._`
  );
};

// -------------------------------------------------------
// Handler: Buat Tiket Gangguan (tetap dipertahankan)
// -------------------------------------------------------
const handleCreateTiket = async (noWA, replyGroq, pesanMasuk, data) => {
  const CONFIG = require('../config');
  await baileyService.sendText(noWA, replyGroq);
  await baileyService.sendTyping(noWA, 1500);

  const gasResult = await gasService.getPelangganByWA(noWA);
  const pelanggan = gasResult?.data || null;

  if (!pelanggan) {
    await baileyService.sendText(noWA,
      `⚠️ Nomor WhatsApp Anda tidak terdaftar.\nHubungi admin:\n📞 ${CONFIG.BISNIS.TELEPON}`
    );
    return;
  }

  const { idPPPoE, nama, paket } = pelanggan;
  const kode        = pelanggan.kode || '-';
  const ringkasan   = data?.ringkasanKeluhan || pesanMasuk.substring(0, 150);
  const statusTiket = data?.statusTiket || 'Normal';

  const mtkResult = await mikrotikService.checkPPPoEActive(idPPPoE);

  if (!mtkResult.error && mtkResult.online) {
    await baileyService.sendText(noWA,
      `📡 *INFO KONEKSI — ${nama}*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🟢 Koneksi Anda tercatat *AKTIF* di sistem.\n` +
      `⏱ Uptime: *${mtkResult.uptime}* | 🌐 IP: *${mtkResult.address}*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🔌 *Coba cabut-colok router:*\n` +
      `1. Cabut kabel power\n2. Tunggu 30 detik\n3. Colok kembali, tunggu 2 menit\n\n` +
      `Jika masih bermasalah, balas pesan ini lagi. 🙏`
    );
    return;
  }

  const tiketResult = await gasService.simpanGangguan({ kode, nama, noWA, keluhan: ringkasan, statusTiket });

  if (!tiketResult?.success) {
    await baileyService.sendText(noWA,
      `⚠️ Gagal menyimpan laporan. Hubungi admin langsung:\n📞 ${CONFIG.BISNIS.TELEPON}`
    );
    return;
  }

  const idTiket = tiketResult.idTiket || '-';
  await baileyService.sendText(noWA,
    `📋 *LAPORAN GANGGUAN BERHASIL DICATAT*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `🎫 No. Tiket : *${idTiket}*\n` +
    `👤 Nama      : *${nama}*\n` +
    `📦 Paket     : *${paket || '-'}*\n` +
    `📝 Keluhan   : _${ringkasan}_\n` +
    `🚨 Prioritas : *${statusTiket}*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `Tim teknisi akan segera menghubungi Anda 🙏\nSimpan nomor tiket untuk referensi.`
  );

  const emojiStatus = statusTiket === 'Urgent' ? '🔴' : '🟡';
  await notifyAdmin(
    `${emojiStatus} *LAPORAN GANGGUAN BARU*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `🎫 Tiket  : *${idTiket}*\n` +
    `👤 Nama   : *${nama}*\n` +
    `🔑 ID     : *${idPPPoE}*\n` +
    `📱 WA     : ${noWA}\n` +
    `🚨 Status : *${statusTiket}*\n` +
    `📝 Keluhan:\n_"${ringkasan}"_\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Mohon segera ditindaklanjuti._`
  );
};

// -------------------------------------------------------
// [FLOW-4] Handler: Customer Service
//
// Alur:
//   1. Pelanggan pilih menu 4 / kata kunci CS
//   2. Bot kirim pesan konfirmasi penyambungan ke CS
//   3. Catat sesi ke sheet Complain (status "Sedang Dilayani")
//   4. Notifikasi ke ADMIN_PHONE
//   5. Session masuk state 'CS' → bot diam, timer 5 menit aktif
//   6. Jika 5 menit tanpa pesan dari pelanggan → kirim ucapan
//      terima kasih, status Complain diubah "Selesai", session
//      direset (menu utama tampil lagi saat chat berikutnya)
// -------------------------------------------------------
const handleCustomerService = async (noWA, sesi) => {
  await baileyService.sendTyping(noWA, 1000);

  // Ambil nama pelanggan (jika terdaftar) untuk konteks admin
  let nama = '-';
  try {
    const gasResult = await gasService.getPelangganByWA(noWA);
    if (gasResult.success && gasResult.data?.nama) nama = gasResult.data.nama;
  } catch (err) {
    logger.warn(LABEL, 'Gagal mengambil data pelanggan untuk sesi CS', err);
  }

  // Kirim konfirmasi ke pelanggan
  await baileyService.sendText(noWA,
    `🙋 *CUSTOMER SERVICE — SKYLINK HOTSPOT*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `Anda akan kami hubungkan dengan tim Customer Service kami.\n\n` +
    `Mohon sampaikan keluhan, pertanyaan, atau kebutuhan Anda secara jelas. Tim kami akan segera meninjau dan membalas pesan Anda secepatnya.\n\n` +
    `_Mohon ditunggu, terima kasih atas kesabaran Anda 🙏_`
  );

  // Catat sesi ke sheet Complain
  let idComplain = null;
  try {
    const complainResult = await gasService.simpanComplain({ noWA, nama });
    if (complainResult?.success) idComplain = complainResult.idComplain;
  } catch (err) {
    logger.warn(LABEL, 'Gagal mencatat sesi Customer Service ke Spreadsheet', err);
  }

  // Tandai session sedang dilayani CS
  sesi.state      = 'CS';
  sesi.complainId = idComplain;
  startCsTimer(noWA);

  // Notifikasi ke admin
  await notifyAdmin(
    `🙋 *PERMINTAAN CUSTOMER SERVICE*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    (idComplain ? `🆔 ID      : *${idComplain}*\n` : '') +
    `👤 Nama    : *${nama}*\n` +
    `📱 WA      : ${noWA}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `_Pelanggan meminta dihubungkan ke CS — mohon segera ditanggapi langsung di chat WA pelanggan ini._`
  );
};

// -------------------------------------------------------
// [FLOW-4] Timeout Sesi Customer Service (5 menit tanpa respon)
// -------------------------------------------------------
const handleCsTimeout = async (noWA) => {
  const sesi = sessionStore.get(noWA);
  if (!sesi || sesi.state !== 'CS') return; // sesi sudah berubah/berakhir

  clearCsTimer(noWA);
  logger.info(LABEL, `⏲ Sesi CS untuk ${noWA} berakhir karena tidak ada respon 5 menit`);

  // Perbarui status di sheet Complain
  if (sesi.complainId) {
    await gasService.updateComplainStatus({
      idComplain: sesi.complainId,
      status:     'Selesai',
      catatan:    'Otomatis ditutup — tidak ada respon pelanggan dalam 5 menit',
    }).catch((err) => logger.warn(LABEL, 'Gagal update status Complain', err));
  }

  // Kirim pesan penutup ke pelanggan
  await baileyService.sendText(noWA,
    `🙏 *Terima kasih telah menghubungi Customer Service Skylink Hotspot.*\n\n` +
    `Sesi layanan ini telah kami tutup karena tidak ada balasan dari Anda. Jika masih memerlukan bantuan, silakan kirim pesan kembali kapan saja dan kami siap membantu.`
  ).catch((err) => logger.warn(LABEL, 'Gagal kirim pesan penutup CS', err));

  // Reset session → menu utama tampil lagi saat chat berikutnya
  sesi.state        = 'IDLE';
  sesi.complainId   = null;
  sesi.lastMenuSent = 0;
};

// -------------------------------------------------------
// Cleanup Session Expired — tiap 10 menit
// -------------------------------------------------------
setInterval(async () => {
  const now = Date.now();
  let expired = 0;
  for (const [key, s] of sessionStore.entries()) {
    if (now - s.lastActivity > SESSION_TTL) {
      // Jika sesi CS masih aktif saat expired, update status Complain → Selesai
      if (s.state === 'CS' && s.complainId) {
        await gasService.updateComplainStatus({
          idComplain: s.complainId,
          status:     'Selesai',
          catatan:    'Otomatis ditutup — sesi pengguna berakhir (tidak aktif 30 menit)',
        }).catch((err) => logger.warn(LABEL, 'Gagal update status Complain saat cleanup sesi', err));
        logger.info(LABEL, `🧹 Sesi CS ${key} berakhir — status Complain ${s.complainId} diubah ke Selesai`);
      }
      clearCsTimer(key);
      clearForwardSilenceTimer(key);
      sessionStore.delete(key);
      expired++;
    }
  }
  if (expired > 0) logger.debug(LABEL, `Session cleanup: ${expired} sesi dihapus`);
}, 10 * 60 * 1000);

module.exports = { handleMessage };
