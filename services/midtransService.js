// ============================================================
// services/midtransService.js — Midtrans Core API Integration
//
// Menggunakan Core API (v2/charge) — bukan Snap — agar server
// bisa mengontrol penuh alur pembayaran dan langsung
// mengirimkan QRIS ke WhatsApp pelanggan via Baileys.
// ============================================================
const CONFIG  = require('../config');
const logger  = require('../utils/logger');
const crypto  = require('crypto');
const { generateOrderId } = require('../utils/helpers');

const LABEL = 'MIDTRANS';

/** Header autentikasi Midtrans (Basic Auth: ServerKey + ":") */
const getAuthHeader = () =>
  'Basic ' + Buffer.from(CONFIG.MIDTRANS.SERVER_KEY + ':').toString('base64');

// -------------------------------------------------------
// Buat Transaksi QRIS (Core API)
// -------------------------------------------------------

/**
 * Membuat charge QRIS melalui Midtrans Core API
 * dan mengembalikan URL gambar QR Code.
 *
 * @param {object} params
 * @param {string} params.idPPPoE       - ID PPPoE pelanggan
 * @param {string} params.namaPelanggan - Nama pelanggan
 * @param {string} params.noWA          - Nomor WA pelanggan (62xxx)
 * @param {number} params.jumlah        - Nominal tagihan
 * @param {string} params.periode       - Periode pembayaran (e.g. "Juni 2025")
 * @returns {Promise<{
 *   success:  boolean,
 *   orderId:  string,
 *   qrUrl:    string|null,
 *   qrString: string|null,
 *   message:  string
 * }>}
 */
const createQrisCharge = async ({ idPPPoE, namaPelanggan, noWA, jumlah, periode }) => {
  const orderId = generateOrderId(idPPPoE);

  const payload = {
    payment_type: 'qris',
    transaction_details: {
      order_id:     orderId,
      gross_amount: parseInt(jumlah),
    },
    item_details: [{
      id:       `INET-${idPPPoE}`,
      price:    parseInt(jumlah),
      quantity: 1,
      name:     `Internet ${periode}`.substring(0, 50),
    }],
    customer_details: {
      first_name: namaPelanggan || 'Pelanggan',
      phone:      noWA || '',
      email:      `user_${idPPPoE.toLowerCase()}@skylink.net`,
    },
  };

  logger.info(LABEL, `Membuat QRIS charge untuk ${idPPPoE} | Order: ${orderId}`);
  logger.debug(LABEL, 'Payload QRIS:', payload);

  try {
    const res  = await fetch(CONFIG.MIDTRANS.CHARGE_URL, {
      method:  'POST',
      headers: {
        Accept:        'application/json',
        'Content-Type':'application/json',
        Authorization: getAuthHeader(),
      },
      body: JSON.stringify(payload),
    });
    const result = await res.json();

    logger.debug(LABEL, 'Response Midtrans:', result);

    if (result.status_code !== '201') {
      logger.error(LABEL, `Midtrans error: ${result.status_message}`, result);
      return {
        success: false,
        orderId,
        qrUrl:    null,
        qrString: null,
        message:  result.status_message || 'Gagal membuat transaksi.',
      };
    }

    // Ekstrak QR URL dari actions array
    const qrAction = result.actions?.find(a => a.name === 'generate-qr-code');
    const qrUrl    = qrAction?.url || null;

    // Beberapa versi Midtrans juga mengembalikan qr_string langsung
    const qrString = result.qr_string || null;

    if (!qrUrl && !qrString) {
      logger.warn(LABEL, 'QR URL/string tidak ditemukan di respons Midtrans.', result);
      return {
        success: false,
        orderId,
        qrUrl:   null,
        qrString:null,
        message: 'QR Code tidak tersedia dari Midtrans.',
      };
    }

    logger.success(LABEL, `QRIS berhasil dibuat | Order: ${orderId}`);
    return {
      success:  true,
      orderId,
      qrUrl,
      qrString,
      message:  'QRIS berhasil dibuat.',
    };

  } catch (err) {
    logger.error(LABEL, 'Fetch ke Midtrans gagal', err);
    return {
      success:  false,
      orderId,
      qrUrl:    null,
      qrString: null,
      message:  'Gagal menghubungi server Midtrans.',
    };
  }
};

// -------------------------------------------------------
// Validasi Signature Webhook
// -------------------------------------------------------

/**
 * Validasi signature key webhook Midtrans untuk memastikan
 * notifikasi benar-benar berasal dari Midtrans, bukan dari pihak lain.
 *
 * Rumus: SHA512(order_id + status_code + gross_amount + server_key)
 *
 * @param {object} webhookBody - Body request webhook Midtrans
 * @returns {boolean}
 */
const validateWebhookSignature = (webhookBody) => {
  const { order_id, status_code, gross_amount, signature_key } = webhookBody;

  if (!order_id || !status_code || !gross_amount || !signature_key) {
    logger.warn(LABEL, 'Webhook: field wajib tidak lengkap untuk validasi signature.');
    return false;
  }

  const expectedSignature = crypto
    .createHash('sha512')
    .update(`${order_id}${status_code}${gross_amount}${CONFIG.MIDTRANS.SERVER_KEY}`)
    .digest('hex');

  const isValid = expectedSignature === signature_key;
  if (!isValid) {
    logger.warn(LABEL, 'Webhook SIGNATURE TIDAK VALID!', {
      received: signature_key?.substring(0, 20) + '...',
      expected: expectedSignature?.substring(0, 20) + '...',
    });
  }
  return isValid;
};

/**
 * Cek status transaksi langsung ke Midtrans API
 * Berguna untuk re-verifikasi sebelum memproses pembayaran
 * @param {string} orderId
 * @returns {Promise<object>}
 */
const checkTransactionStatus = async (orderId) => {
  const baseUrl = CONFIG.MIDTRANS.IS_PRODUCTION
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';

  try {
    const res = await fetch(`${baseUrl}/v2/${orderId}/status`, {
      headers: { Authorization: getAuthHeader() },
    });
    return await res.json();
  } catch (err) {
    logger.error(LABEL, `checkTransactionStatus gagal: ${orderId}`, err);
    return { transaction_status: 'error', error: err.message };
  }
};

module.exports = {
  createQrisCharge,
  validateWebhookSignature,
  checkTransactionStatus,
};
