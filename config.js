// ============================================================
// config.js — Konfigurasi Terpusat Skylink Hotspot Backend
// ============================================================
require('dotenv').config();

const CONFIG = {
  // --- SERVER ---
  PORT: process.env.PORT || 3000,
  API_SECRET: (() => {
    if (!process.env.API_SECRET) throw new Error('[CONFIG] API_SECRET wajib diisi di file .env!');
    return process.env.API_SECRET;
  })(),

  // --- GROQ AI ---
  GROQ: {
    API_KEY:        process.env.GROQ_API_KEY || '',
    MODEL:          'llama-3.3-70b-versatile',
    MODEL_VISION:   'meta-llama/llama-4-scout-17b-16e-instruct',
    MAX_TOKENS:     1024,
    TEMPERATURE:    0.3,
  },

  // --- PAYMENT GATEWAY ---
  // PAYMENT_GATEWAY_ACTIVE: 'midtrans' | 'tripay' | 'xendit' | 'doku' | 'duitku' | 'manual'
  PAYMENT_GATEWAY_ACTIVE: process.env.PAYMENT_GATEWAY_ACTIVE || 'manual',

  // Midtrans
  MIDTRANS: {
    SERVER_KEY:    process.env.MIDTRANS_SERVER_KEY || '',
    IS_PRODUCTION: process.env.MIDTRANS_IS_PRODUCTION === 'true',
    ENABLED:       process.env.MIDTRANS_ENABLED !== 'false',
    get CHARGE_URL() {
      return this.IS_PRODUCTION
        ? 'https://api.midtrans.com/v2/charge'
        : 'https://api.sandbox.midtrans.com/v2/charge';
    },
    get SNAP_URL() {
      return this.IS_PRODUCTION
        ? 'https://app.midtrans.com/snap/v1/transactions'
        : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
    },
  },

  // Tripay
  TRIPAY: {
    API_KEY:       process.env.TRIPAY_API_KEY || '',
    PRIVATE_KEY:   process.env.TRIPAY_PRIVATE_KEY || '',
    MERCHANT_CODE: process.env.TRIPAY_MERCHANT_CODE || '',
    IS_PRODUCTION: process.env.TRIPAY_IS_PRODUCTION === 'true',
    get BASE_URL() {
      return this.IS_PRODUCTION
        ? 'https://tripay.co.id/api'
        : 'https://tripay.co.id/api-sandbox';
    },
  },

  // Xendit
  XENDIT: {
    SECRET_KEY:    process.env.XENDIT_SECRET_KEY || '',
    IS_PRODUCTION: process.env.XENDIT_IS_PRODUCTION === 'true',
    BASE_URL:      'https://api.xendit.co',
  },

  // Doku
  DOKU: {
    CLIENT_ID:     process.env.DOKU_CLIENT_ID || '',
    SECRET_KEY:    process.env.DOKU_SECRET_KEY || '',
    IS_PRODUCTION: process.env.DOKU_IS_PRODUCTION === 'true',
    get BASE_URL() {
      return this.IS_PRODUCTION
        ? 'https://api.doku.com'
        : 'https://api-sandbox.doku.com';
    },
  },

  // Duitku
  DUITKU: {
    MERCHANT_CODE: process.env.DUITKU_MERCHANT_CODE || '',
    API_KEY:       process.env.DUITKU_API_KEY || '',
    IS_PRODUCTION: process.env.DUITKU_IS_PRODUCTION === 'true',
    get BASE_URL() {
      return this.IS_PRODUCTION
        ? 'https://passport.duitku.com/webapi'
        : 'https://sandbox.duitku.com/webapi';
    },
  },

  // iPaymu
  IPAYMU: {
    VA:            process.env.IPAYMU_VA || '',
    API_KEY:       process.env.IPAYMU_API_KEY || '',
    IS_PRODUCTION: process.env.IPAYMU_IS_PRODUCTION === 'true',
    get BASE_URL() {
      return this.IS_PRODUCTION
        ? 'https://my.ipaymu.com/api/v2'
        : 'https://sandbox.ipaymu.com/api/v2';
    },
  },

  // SuperPay
  SUPERPAY: {
    MERCHANT_ID: process.env.SUPERPAY_MERCHANT_ID || '',
    SECRET_KEY:  process.env.SUPERPAY_SECRET_KEY || '',
    IS_PRODUCTION: process.env.SUPERPAY_IS_PRODUCTION === 'true',
    get BASE_URL() {
      return this.IS_PRODUCTION
        ? 'https://api.superpay.id/v1'
        : 'https://sandbox.superpay.id/v1';
    },
  },

  // --- PEMBAYARAN MANUAL (dikirim saat Midtrans dinonaktifkan) ---
  PAYMENT_MANUAL: {
    NAMA_PEMILIK: process.env.PAYMENT_NAMA  || 'Febrica Wahyu Handayani',
    BCA:          process.env.PAYMENT_BCA   || '0120528131',
    DANA:         process.env.PAYMENT_DANA  || '087887252515',
    GOPAY:        process.env.PAYMENT_GOPAY || '087887252515',
  },

  // --- GOOGLE APPS SCRIPT ---
  GAS_URL: process.env.GAS_URL || '',

  // --- MIKROTIK ---
  MIKROTIK: {
    HOST:           process.env.MIKROTIK_HOST || '',
    USER:           process.env.MIKROTIK_USER || '',
    PASS:           process.env.MIKROTIK_PASS || '',
    SERVER_PROFILE: process.env.MIKROTIK_SERVER_PROFILE || 'BRIDGE',
    ISOLIR_PROFILE: 'ISOLIR',
  },

  // --- ADMIN ---
  ADMIN_PHONE: process.env.ADMIN_PHONE || '6287887252515',

  // --- HOTSPOT PACKAGES ---
  HOTSPOT_PACKAGES: {
    'Paket-1-Hari':   { price: 5000,  name: 'Paket 1 Hari',   profile_mtk: 'Paket-1-Hari'   },
    'Paket-1-Minggu': { price: 15000, name: 'Paket 1 Minggu', profile_mtk: 'Paket-1-Minggu' },
    'Paket-1-Bulan':  { price: 50000, name: 'Paket 1 Bulan',  profile_mtk: 'Paket-1-Bulan'  },
  },

  // --- BISNIS ---
  BISNIS: {
    NAMA:    'Skylink Hotspot',
    TAGLINE: 'Penyedia Jasa Internet Terpercaya',
    ALAMAT:  'Desa Krompaan Rt. 08 / Rw. 04, Kec. Gemuh',
    TELEPON: '0851-9129-9839',
    PAKET: {
      BULANAN: {
        nama: 'Paket Bulanan (PPPoE)',
        deskripsi:
          '📶 Up To 10 Mbps  — Rp 135.000/bln\n' +
          '📶 Up To 15 Mbps  — Rp 160.000/bln\n' +
          '📶 Up To 20 Mbps  — Rp 235.000/bln\n' +
          '📶 Up To 30 Mbps  — Rp 285.000/bln\n' +
          'Cocok untuk rumahan, kerja dari rumah, & streaming.',
      },
      VOUCHER: {
        nama: 'Paket Voucher (Hotspot)',
        deskripsi:
          '🎟 1 Hari   — Rp 5.000\n' +
          '🎟 1 Minggu — Rp 15.000\n' +
          '🎟 1 Bulan  — Rp 50.000\n' +
          'Cocok untuk pengguna sesekali tanpa kontrak bulanan.',
      },
    },
  },
};

module.exports = CONFIG;
