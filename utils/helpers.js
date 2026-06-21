// ============================================================
// utils/helpers.js — Fungsi Pembantu Umum
// ============================================================

/**
 * Format angka menjadi Rupiah
 * @param {number} amount
 * @returns {string}  e.g. "Rp 150.000"
 */
const formatRupiah = (amount) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
  }).format(Number(amount) || 0);

/**
 * Normalisasi nomor WhatsApp ke format 62xxxxxxx
 * @param {string} phone
 * @returns {string}
 */
const normalizePhone = (phone) => {
  if (!phone) return '';
  let p = String(phone).replace(/\D/g, '');
  if (p.startsWith('0'))  p = '62' + p.substring(1);
  if (p.startsWith('+'))  p = p.substring(1);
  if (!p.startsWith('62')) p = '62' + p;
  return p;
};

/**
 * Ekstrak nomor telepon dari JID Baileys (format: 628xxx@s.whatsapp.net)
 * @param {string} jid
 * @returns {string}
 */
const jidToPhone = (jid) => {
  if (!jid) return '';
  return jid.split('@')[0].replace(/[^0-9]/g, '');
};

/**
 * Konversi nomor telepon ke format JID Baileys
 * @param {string} phone
 * @returns {string}
 */
const phoneToJid = (phone) => {
  const normalized = normalizePhone(phone);
  return `${normalized}@s.whatsapp.net`;
};

/**
 * Generate Order ID Midtrans yang unik dan representatif
 * @param {string} idPPPoE  - ID PPPoE pelanggan
 * @param {string} [suffix] - Opsional suffix (QRIS, BRIVA, dll)
 * @returns {string}  e.g. "SKYLINK-PLG001-062025-1718000000000"
 */
const generateOrderId = (idPPPoE, suffix = '') => {
  const now = new Date();
  const bulan = String(now.getMonth() + 1).padStart(2, '0');
  const tahun = String(now.getFullYear()); // [FIXED #3] Gunakan 4 digit tahun (misal 2026, bukan 26)
  const ts = Date.now();
  const id = String(idPPPoE).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `SKYLINK-${id}-${bulan}${tahun}${suffix ? '-' + suffix : ''}-${ts}`;
};

/**
 * Mendapatkan nama bulan dalam Bahasa Indonesia
 * @param {Date|null} date
 * @returns {string}
 */
const getBulanIndo = (date = new Date()) => {
  const bulan = ['Januari','Februari','Maret','April','Mei','Juni',
                 'Juli','Agustus','September','Oktober','November','Desember'];
  return `${bulan[date.getMonth()]} ${date.getFullYear()}`;
};

/**
 * Delay / sleep
 * @param {number} ms
 * @returns {Promise<void>}
 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Validasi apakah sebuah string adalah nomor WA yang valid (min 9 digit)
 * @param {string} phone
 * @returns {boolean}
 */
const isValidPhone = (phone) => {
  const p = String(phone || '').replace(/\D/g, '');
  return p.length >= 9 && p.length <= 15;
};

module.exports = {
  formatRupiah,
  normalizePhone,
  jidToPhone,
  phoneToJid,
  generateOrderId,
  getBulanIndo,
  sleep,
  isValidPhone,
};
