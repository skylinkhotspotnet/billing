// ============================================================
// handlers/webhookHandler.js — Midtrans Webhook Processor
//
// Endpoint: POST /midtrans-webhook
//
// Alur setelah payment settlement:
//   1. Validasi signature key
//   2. Deduplikasi + verifikasi ke Midtrans
//   3. [Paralel] Simpan Spreadsheet + Buka Isolir MikroTik
//   4. Notifikasi WA via Baileys
//
// Ekspor phoneCache — dipakai apiRoutes untuk checkout Hotspot Web.
// Semua notifikasi WA menggunakan Baileys (tidak ada Fonnte).
// ============================================================
const express          = require('express');
const router           = express.Router();
const logger           = require('../utils/logger');
const midtransService  = require('../services/midtransService');
const gasService       = require('../services/gasService');
const mikrotikService  = require('../services/mikrotikService');
const baileyService    = require('../services/baileyService');
const CONFIG           = require('../config');
const { formatRupiah, getBulanIndo, normalizePhone } = require('../utils/helpers');

const LABEL = 'WEBHOOK';

// ─── Deduplikasi order ───────────────────────────────────────
const processedOrders = new Set();

// ─── phoneCache — shared dengan apiRoutes (hotspot web-checkout) ──
// Key: orderId | Value: { phone, nama }
const phoneCache = new Map();

// ─── Webhook Midtrans ────────────────────────────────────────
router.post('/midtrans-webhook', async (req, res) => {
  res.status(200).json({ status: 'received' });

  const body = req.body;
  logger.info(LABEL, `Notifikasi | Order: ${body.order_id} | Status: ${body.transaction_status}`);

  try {
    // 1. Validasi signature
    const isValid = midtransService.validateWebhookSignature(body);
    if (!isValid) {
      logger.warn(LABEL, `Signature tidak valid — diabaikan: ${body.order_id}`);
      return;
    }

    const { order_id, transaction_status, fraud_status, gross_amount, payment_type } = body;

    // 2. Filter status
    const isSettled =
      transaction_status === 'settlement' ||
      (transaction_status === 'capture' && fraud_status === 'accept');
    if (!isSettled) {
      logger.info(LABEL, `Status "${transaction_status}" — skip.`);
      return;
    }

    // 3. Deduplikasi in-memory
    if (processedOrders.has(order_id)) {
      logger.warn(LABEL, `Order ${order_id} sudah diproses — skip.`);
      return;
    }

    // 4. Verifikasi ke Midtrans
    const txStatus    = await midtransService.checkTransactionStatus(order_id);
    const txIsSettled =
      txStatus.transaction_status === 'settlement' ||
      (txStatus.transaction_status === 'capture' && txStatus.fraud_status === 'accept');
    if (!txIsSettled) {
      logger.warn(LABEL, `Verifikasi Midtrans: "${txStatus.transaction_status}" — skip.`);
      return;
    }

    processedOrders.add(order_id);
    setTimeout(() => processedOrders.delete(order_id), 24 * 60 * 60 * 1000);

    const jumlah  = parseInt(gross_amount) || 0;
    const metode  = formatPaymentType(payment_type);

    // ─── PRTL: Pembayaran Internet Pelanggan ──────────────
    if (order_id.startsWith('SKYLINK-') || order_id.startsWith('PRTL_')) {
      await prosesPortalPembayaran({ order_id, jumlah, metode, payment_type });
    }

    // ─── WEBHS: Voucher Hotspot via Web ───────────────────
    else if (order_id.startsWith('WEBHS_')) {
      await prosesHotspotWeb({ order_id, jumlah, payment_type });
    }

    else {
      logger.warn(LABEL, `Format order_id tidak dikenali: ${order_id}`);
    }

  } catch (err) {
    logger.error(LABEL, 'Error fatal di webhook handler', err);
  }
});

// ─── Proses Pembayaran Portal (Internet Bulanan) ─────────────
const prosesPortalPembayaran = async ({ order_id, jumlah, metode, payment_type }) => {
  const parsed = parseOrderId(order_id);
  if (!parsed) { logger.warn(LABEL, `parseOrderId gagal: ${order_id}`); return; }

  const { idPPPoE } = parsed;
  const periode     = getBulanIndo();

  logger.info(LABEL, `Portal settlement | ID PPPoE: ${idPPPoE} | Rp ${jumlah.toLocaleString('id-ID')}`);

  // Ambil data pelanggan dari Spreadsheet
  const gasSearch    = await gasService.callGAS('getPelangganByIdPPPoE', { idPPPoE });
  const pelanggan    = gasSearch?.data || null;
  const namaPelanggan= pelanggan?.nama || 'Pelanggan';
  const noWA         = pelanggan?.noWA || null;

  // Paralel: simpan pembayaran + buka isolir
  const [gasSave, isolirResult] = await Promise.allSettled([
    gasService.savePembayaran({
      orderId:     order_id,
      idPPPoE,
      namaPelanggan,
      jumlah,
      periode,
      metode,
      paymentType: payment_type,
      noWA:        noWA || '-',
      tanggal:     new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
    }),
    (async () => {
      const terisolir = await mikrotikService.isUserIsolated(idPPPoE);
      if (terisolir) {
        logger.info(LABEL, `Membuka isolir: ${idPPPoE}`);
        const result = await mikrotikService.deIsolirPPPoE(idPPPoE);
        await gasService.updateStatusIsolir(idPPPoE, 'Aktif');
        return result;
      }
      return { success: true, message: 'Tidak dalam isolir.' };
    })(),
  ]);

  if (gasSave.status === 'fulfilled')    logger.success(LABEL, `Spreadsheet: ${gasSave.value?.success ? 'OK' : 'GAGAL'}`);
  else                                   logger.error(LABEL, 'Spreadsheet gagal', gasSave.reason);
  if (isolirResult.status === 'fulfilled') logger.success(LABEL, `MikroTik: ${isolirResult.value?.message}`);
  else                                   logger.error(LABEL, 'MikroTik gagal', isolirResult.reason);

  // Kirim struk WA via Baileys
  if (noWA) {
    const tgl = new Date().toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta', day: '2-digit', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
    // Ambil tagihan & diskon dari hasil simpan GAS (webhookSavePemasukan)
    const gasCustomer    = gasSave?.value?.customerData || {};
    const tagihanAsli    = gasCustomer.tagihan  || jumlah;
    const diskonReferral = gasCustomer.diskon   || 0;
    const kodeResi       = gasCustomer.kode     || '';
    const paketResi      = gasCustomer.paket    || '';

    const resiLines = [
      '🧾 *RESI PEMBAYARAN SKYLINK*',
      '━━━━━━━━━━━━━━━━━━━━━━',
      '✅ *PEMBAYARAN DITERIMA*',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `📋 No. Ref   : *${order_id}*`,
      `📅 Tanggal   : ${tgl} WIB`,
      `👤 Pelanggan : *${namaPelanggan}*`,
      ...(kodeResi  ? [`🆔 ID        : *${kodeResi}*`]  : []),
      ...(idPPPoE   ? [`🔑 ID PPPoE  : *${idPPPoE}*`]   : []),
      ...(paketResi ? [`📦 Paket     : *${paketResi}*`]  : []),
      `📆 Periode   : *${periode}*`,
      '━━━━━━━━━━━━━━━━━━━━━━',
      `💵 Tagihan   : Rp ${formatRupiah(tagihanAsli)}`,
      ...(diskonReferral > 0 ? [`🎁 Diskon    : Rp ${formatRupiah(diskonReferral)}`] : []),
      `💰 Total     : *${formatRupiah(jumlah)}*`,
      '━━━━━━━━━━━━━━━━━━━━━━',
      `💳 Metode    : ${metode}`,
      '✅ Status    : *LUNAS*',
      '━━━━━━━━━━━━━━━━━━━━━━',
      '',
      '🚀 Layanan internet Anda sudah aktif!',
      'Terima kasih sudah membayar tepat waktu 🙏',
      '_Simpan pesan ini sebagai bukti pembayaran._',
    ];
    const pesanStruk = resiLines.join('\n');

    const ok = await baileyService.sendWa(noWA, pesanStruk);
    if (ok) logger.success(LABEL, `Struk terkirim ke ${noWA}`);
    else    logger.warn(LABEL, `Struk tidak terkirim ke ${noWA} (bot belum konek?)`);
  }
};

// ─── Proses Voucher Hotspot via Web ──────────────────────────
const prosesHotspotWeb = async ({ order_id, jumlah, payment_type }) => {
  try {
    const parts      = order_id.split('_');
    const phoneTarget= parts[1];
    const pkgKey     = parts[2];
    const pkg        = CONFIG.HOTSPOT_PACKAGES[pkgKey];
    if (!pkg) { logger.warn(LABEL, `Paket "${pkgKey}" tidak ditemukan di config.`); return; }

    // Generate voucher acak 5 karakter
    const charset    = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let voucherCode  = '';
    for (let i = 0; i < 5; i++) voucherCode += charset.charAt(Math.floor(Math.random() * charset.length));

    // Buat user Hotspot di MikroTik
    await mikrotikService.reqMtk('PUT', '/rest/ip/hotspot/user', {
      name:     voucherCode,
      password: voucherCode,
      profile:  pkg.profile_mtk,
      comment:  `Web_WA:${phoneTarget}`,
    });
    mikrotikService.invalidateCache('ip/hotspot/user');

    const cacheData    = phoneCache.get(order_id);
    const namaPelanggan= cacheData?.nama || 'Pelanggan';

    // Simpan ke Spreadsheet (fire-and-forget)
    fetch(CONFIG.GAS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'saveVoucher',
        payload: {
          orderId: order_id, phoneTarget: `${namaPelanggan} (${phoneTarget})`,
          pkgName: pkg.name, price: pkg.price, paymentType: payment_type,
          voucherUser: voucherCode, voucherPass: voucherCode,
        },
      }),
    }).catch(err => logger.error(LABEL, 'saveVoucher Spreadsheet error', err.message));

    // Kirim voucher via Baileys
    const pesanVoucher =
      `Halo, *${namaPelanggan}* 👋\n\n` +
      `🎉 *PEMBAYARAN VOUCHER BERHASIL* 🎉\n\n` +
      `Terima kasih! Pembayaran untuk *${pkg.name}* telah kami terima.\n\n` +
      `Berikut detail login Hotspot Anda:\n\n` +
      `🔑 *Kode Voucher : ${voucherCode}*\n\n` +
      `Ketik kode voucher tersebut pada halaman login WiFi kami.\n` +
      `Selamat menikmati layanan internet Skylink! 🚀\n\n` +
      `📝 _Jika popup tidak muncul, buka browser dan akses *skylink.net*_`;

    const ok = await baileyService.sendWa(phoneTarget, pesanVoucher);
    if (ok) logger.success(LABEL, `Voucher ${voucherCode} terkirim ke ${phoneTarget}`);
    else    logger.warn(LABEL, `Voucher tidak terkirim ke ${phoneTarget} (bot belum konek?)`);

    phoneCache.delete(order_id);
  } catch (err) {
    logger.error(LABEL, 'prosesHotspotWeb error', err);
  }
};

// ─── Helpers ─────────────────────────────────────────────────
const parseOrderId = (orderId) => {
  if (!orderId) return null;
  if (orderId.startsWith('SKYLINK-')) {
    const parts = orderId.split('-');
    if (parts.length >= 2) return { idPPPoE: parts[1] };
  }
  if (orderId.startsWith('PRTL_')) {
    const parts = orderId.split('_');
    if (parts.length >= 2) return { idPPPoE: parts[1] };
  }
  return null;
};

const formatPaymentType = (type) => {
  const MAP = {
    qris: 'QRIS', bank_transfer: 'Transfer Bank', echannel: 'Mandiri Bill',
    gopay: 'GoPay', shopeepay: 'ShopeePay', cstore: 'Minimarket',
  };
  return MAP[type] || (type?.toUpperCase() || 'Unknown');
};

// Ekspor phoneCache agar bisa diakses apiRoutes (web-checkout)
module.exports = router;
module.exports.phoneCache = phoneCache;
