// ============================================================
// services/gasService.js — Integrasi Google Apps Script API
// Semua komunikasi data dengan Google Spreadsheet melalui
// satu fungsi callGAS() yang memanggil endpoint doPost().
// ============================================================
const CONFIG  = require('../config');
const logger  = require('../utils/logger');

const LABEL = 'GAS';

/**
 * Panggil Google Apps Script (GAS) dengan action tertentu
 * @param {string} action   - Nama fungsi GAS (contoh: 'getPelangganByWA')
 * @param {object} payload  - Data yang dikirim ke GAS
 * @returns {Promise<{success:boolean, data?:any, error?:string}>}
 */
const callGAS = async (action, payload = {}) => {
  if (!CONFIG.GAS_URL) {
    logger.warn(LABEL, 'GAS_URL belum dikonfigurasi di .env');
    return { success: false, error: 'GAS_URL tidak terkonfigurasi.' };
  }

  try {
    logger.debug(LABEL, `Memanggil action: ${action}`, payload);
    const res  = await fetch(CONFIG.GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ action, payload }),
      // GAS redirect URL setelah deploy — follow otomatis
      redirect: 'follow',
    });
    const json = await res.json();
    logger.debug(LABEL, `Response action: ${action}`, json);
    return json;
  } catch (err) {
    logger.error(LABEL, `callGAS gagal [${action}]`, err);
    return { success: false, error: err.message };
  }
};

// -------------------------------------------------------
// Data Pelanggan
// -------------------------------------------------------

/**
 * Cari data pelanggan berdasarkan nomor WhatsApp
 * Menggunakan sheet "DP" (Data Pelanggan).
 * [FIX-5] Mengirim juga beberapa variasi format nomor (noWA_alt) agar
 * pencarian di sisi Spreadsheet lebih kuat — menangani kasus nomor
 * tersimpan dengan/tanpa kode negara, awalan 0, dsb.
 * @param {string} noWA - Nomor WA format 62xxx
 * @returns {Promise<{success:boolean, data?:object}>}
 *   data: { idPPPoE, nama, noWA, paket, statusIsolir, tagihan }
 */
const getPelangganByWA = async (noWA) => {
  const digits = String(noWA || '').replace(/\D/g, '');
  const alt = new Set();

  if (digits) {
    alt.add(digits);
    // Variasi 62xxx <-> 0xxx
    if (digits.startsWith('62'))      alt.add('0' + digits.slice(2));
    else if (digits.startsWith('0'))  alt.add('62' + digits.slice(1));
    else                               alt.add('62' + digits);
    // Variasi tanpa awalan 62/0 (nomor lokal mentah)
    if (digits.startsWith('62'))      alt.add(digits.slice(2));
    else if (digits.startsWith('0'))  alt.add(digits.slice(1));
  }
  alt.delete(digits); // hilangkan duplikat dari primary

  return callGAS('getPelangganByWA', { noWA, noWA_alt: [...alt] });
};

/**
 * Ambil semua data pelanggan dari sheet DP
 * @returns {Promise<{success:boolean, data?:Array}>}
 */
const getAllPelanggan = async () => {
  return callGAS('getPelangganData', {});
};

// -------------------------------------------------------
// Transaksi & Pembayaran
// -------------------------------------------------------

/**
 * Simpan pembayaran ke sheet Pemasukan setelah Midtrans settlement
 * Dipanggil oleh webhook handler.
 * @param {object} data
 * @param {string} data.orderId       - Order ID Midtrans
 * @param {string} data.idPPPoE       - ID PPPoE pelanggan
 * @param {string} data.namaPelanggan - Nama pelanggan
 * @param {number} data.jumlah        - Nominal dibayar
 * @param {string} data.periode       - Periode pembayaran (e.g. "Juni 2025")
 * @param {string} data.metode        - Metode bayar (e.g. "QRIS")
 * @param {string} data.paymentType   - payment_type dari Midtrans
 * @returns {Promise<{success:boolean}>}
 */
const savePembayaran = async (data) => {
  return callGAS('webhookSavePemasukan', data);
};

/**
 * Update status isolir pelanggan di sheet DP
 * @param {string} idPPPoE
 * @param {string} status - 'Aktif' | 'Isolir'
 * @returns {Promise<{success:boolean}>}
 */
const updateStatusIsolir = async (idPPPoE, status) => {
  return callGAS('updateStatusIsolir', { idPPPoE, status });
};

/**
 * Ambil data pemasukan (riwayat pembayaran)
 * @returns {Promise<{success:boolean, data?:Array}>}
 */
const getPemasukan = async () => {
  return callGAS('getPemasukan', {});
};

/**
 * Ambil settings/konfigurasi dari sheet Pengaturan di Spreadsheet
 * @returns {Promise<{success:boolean, data?:object}>}
 */
const getSettings = async () => {
  return callGAS('getSettings', {});
};

/**
 * Simpan laporan gangguan/tiket dari pelanggan
 * @param {object} data
 * @param {string} data.kode        - Kode pelanggan (dari sheet DP kolom B)
 * @param {string} data.nama        - Nama pelanggan (dari sheet DP kolom C)
 * @param {string} data.noWA        - Nomor WhatsApp pelanggan
 * @param {string} data.keluhan     - Ringkasan keluhan
 * @param {string} data.statusTiket - 'Urgent' atau 'Normal' (dari analisa AI)
 */
const simpanGangguan = async (data) => {
  return callGAS('submitTicket', data);
};

/**
 * Ambil daftar tiket gangguan milik seorang pelanggan dari sheet Gangguan.
 * @param {string} kode - Kode pelanggan (dari sheet DP kolom B)
 * @returns {Promise<{success:boolean, data?:Array}>}
 *   data[]: { idTiket, tanggal, kode, nama, keluhan, status, tanggapan }
 */
const getTickets = async (kode) => {
  return callGAS('getTickets', { kode });
};

// -------------------------------------------------------
// Customer Service (Complain)
// -------------------------------------------------------

/**
 * Catat sesi Customer Service baru ke sheet Complain saat pelanggan
 * memilih menu "Customer Service".
 * @param {object} data
 * @param {string} data.noWA - Nomor WhatsApp pelanggan
 * @param {string} data.nama - Nama pelanggan (opsional)
 * @returns {Promise<{success:boolean, idComplain?:string}>}
 */
const simpanComplain = async (data) => {
  return callGAS('submitComplain', data);
};

/**
 * Perbarui status sesi Customer Service (misal jadi 'Selesai'
 * saat pelanggan tidak ada respon dalam 5 menit).
 * @param {object} data
 * @param {string} data.idComplain - ID sesi CS (CS-XXXXXXXXXXXX)
 * @param {string} data.status     - 'Sedang Dilayani' | 'Selesai'
 * @param {string} [data.catatan]  - Catatan tambahan (opsional)
 * @returns {Promise<{success:boolean}>}
 */
const updateComplainStatus = async (data) => {
  return callGAS('updateComplainStatus', data);
};

/**
 * Catat inputan pemasukan WA Bot ke sheet Log dan History.
 * Dipanggil setelah admin konfirmasi VALID.
 *
 * @param {object} data
 * @param {string} data.pendingId   - ID Verifikasi (mis. PAY-M4X7F-001)
 * @param {string} data.orderId     - No. Resi pembayaran
 * @param {string} data.nama        - Nama pelanggan
 * @param {string} data.noWA        - Nomor WA pelanggan
 * @param {string} data.idPPPoE     - ID PPPoE pelanggan
 * @param {string} data.paket       - Nama paket
 * @param {number} data.nominal     - Nominal yang dibayar
 * @param {string} data.metode      - Metode pembayaran
 * @param {string} data.periode     - Periode (mis. "Juni 2026")
 * @param {string} data.adminNama   - Nama/ID admin yang mengkonfirmasi (opsional)
 * @returns {Promise<{success:boolean}>}
 */
const saveWaBotPaymentLog = async (data) => {
  return callGAS('saveWaBotPaymentLog', data);
};

module.exports = {
  callGAS,
  getPelangganByWA,
  getAllPelanggan,
  savePembayaran,
  updateStatusIsolir,
  getPemasukan,
  getSettings,
  simpanGangguan,
  getTickets,
  simpanComplain,
  updateComplainStatus,
  saveWaBotPaymentLog,
};
