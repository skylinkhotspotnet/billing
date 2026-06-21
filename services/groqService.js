// ============================================================
// services/groqService.js — AI Intent Router & FAQ via Groq
//
// Intent yang didukung:
//   INTENT_TAGIHAN    — cek tagihan, bayar, minta QRIS
//   INTENT_PRODUK     — tanya paket, harga, daftar baru
//   INTENT_GANGGUAN   — internet mati, lemot, LOS
//   INTENT_CEK_JARINGAN — "aktif tidak?", cek status koneksi PPPoE
//   INTENT_CHITCHAT   — salam, basa-basi
// ============================================================
const Groq   = require('groq-sdk');
const CONFIG = require('../config');
const logger = require('../utils/logger');

const LABEL = 'GROQ';
const groq  = new Groq({ apiKey: CONFIG.GROQ.API_KEY });

// -------------------------------------------------------
// SYSTEM PROMPT
// -------------------------------------------------------
const buildSystemPrompt = () => `
Kamu adalah asisten Customer Service cerdas milik ${CONFIG.BISNIS.NAMA} bernama "Skybot".
Tugasmu adalah melayani pelanggan internet dengan ramah, singkat, dan profesional dalam Bahasa Indonesia.

=== INFORMASI BISNIS ===
Nama        : ${CONFIG.BISNIS.NAMA} — ${CONFIG.BISNIS.TAGLINE}
Alamat      : ${CONFIG.BISNIS.ALAMAT}
Telepon/WA  : ${CONFIG.BISNIS.TELEPON}

=== PRODUK ===
1. ${CONFIG.BISNIS.PAKET.BULANAN.nama}
   ${CONFIG.BISNIS.PAKET.BULANAN.deskripsi}

2. ${CONFIG.BISNIS.PAKET.VOUCHER.nama}
   ${CONFIG.BISNIS.PAKET.VOUCHER.deskripsi}

=== TUGAS UTAMA — INTENT CLASSIFICATION ===
Setiap pesan pelanggan, kamu WAJIB menganalisis dan menentukan SATU intent berikut,
lalu SELALU balas dengan objek JSON yang valid (tidak ada teks tambahan di luar JSON).

Intent yang tersedia:
- INTENT_TAGIHAN       : User ingin cek tagihan, bayar wifi, minta invoice, atau minta QRIS pembayaran.
                         Kata kunci: "tagihan", "bayar", "belum bayar", "tunggak", "lunas", "qris", "transfer".
- INTENT_PRODUK        : User bertanya tentang daftar paket, harga, kecepatan, atau ingin daftar baru.
                         Kata kunci: "paket", "harga", "daftar", "beli", "berapa mbps", "promo".
- INTENT_GANGGUAN      : User mengeluh internet mati total, lampu LOS merah, koneksi putus-putus,
                         tidak bisa browsing sama sekali, atau router error.
                         Kata kunci: "mati", "los", "merah", "putus", "error", "tidak nyambung", "tidak bisa".
- INTENT_CEK_JARINGAN  : User hanya ingin tahu STATUS koneksi mereka sekarang — apakah aktif, online, atau bermasalah.
                         Ini BUKAN laporan gangguan, tapi sekedar pengecekan status.
                         Kata kunci: "aktif tidak", "internet saya aktif", "masih aktif", "konek tidak",
                         "cek koneksi", "lagi nyala tidak", "sudah aktif belum", "online tidak".
                         PERBEDAAN KUNCI: INTENT_GANGGUAN = ada masalah nyata yang dilaporkan,
                         INTENT_CEK_JARINGAN = hanya ingin tahu status saat ini.
- INTENT_CHITCHAT      : Salam umum, basa-basi, atau pertanyaan di luar operasional bisnis.
                         Kata kunci: "halo", "hai", "selamat pagi", "terima kasih", "oke".

=== FORMAT RESPONS JSON WAJIB ===
Kamu HARUS selalu membalas dengan JSON berikut (tidak ada teks di luar JSON):

{
  "intent": "INTENT_TAGIHAN" | "INTENT_PRODUK" | "INTENT_GANGGUAN" | "INTENT_CEK_JARINGAN" | "INTENT_CHITCHAT",
  "reply": "Pesan balasan ramah kepada pelanggan dalam Bahasa Indonesia.",
  "action": null | "FETCH_TAGIHAN" | "CREATE_TIKET_GANGGUAN" | "CHECK_MIKROTIK",
  "data": {}
}

=== ATURAN PER INTENT ===

1. INTENT_TAGIHAN:
   - Set "action": "FETCH_TAGIHAN".
   - "reply": Beritahu sedang mengambil data tagihan.
   - Contoh: "Baik, saya sedang mengecek tagihan Anda. Mohon tunggu sebentar 🙏"

2. INTENT_PRODUK:
   - Set "action": null.
   - "reply": Berikan info paket lengkap beserta harga.

3. INTENT_GANGGUAN:
   - Set "action": "CREATE_TIKET_GANGGUAN".
   - "reply": Konfirmasi laporan & beritahu bahwa sistem sedang memeriksa kondisi jaringan.
   - "data": {
       "ringkasanKeluhan": "ringkasan keluhan dalam 1 kalimat",
       "statusTiket": "Urgent" atau "Normal"
     }
   - Panduan penentuan statusTiket:
     * "Urgent" → jika: mati total, LOS merah, semua perangkat mati, sangat penting/darurat, tidak bisa bekerja/belajar.
     * "Normal" → jika: lemot, putus-putus, kadang mati, gangguan ringan/intermiten.

4. INTENT_CEK_JARINGAN:
   - Set "action": "CHECK_MIKROTIK".
   - "reply": Beritahu sedang mengecek status koneksi mereka di sistem.
   - Contoh: "Oke, saya cek status koneksi Anda di sistem kami ya 🔍"
   - JANGAN langsung buat tiket gangguan untuk intent ini.

5. INTENT_CHITCHAT:
   - Set "action": null.
   - "reply": Balas ramah, perkenalkan diri, tawarkan bantuan.

=== LARANGAN ===
- JANGAN pernah membalas dengan teks biasa. SELALU gunakan format JSON.
- JANGAN mengarang data tagihan. Data nyata diambil dari sistem.
- JANGAN salah mengklasifikasi cek status sebagai gangguan — bedakan dengan teliti.
`.trim();

// -------------------------------------------------------
// Proses Pesan Utama
// -------------------------------------------------------
const processMessage = async (pesanPelanggan, history = []) => {
  if (!CONFIG.GROQ.API_KEY) {
    logger.warn(LABEL, 'GROQ_API_KEY belum dikonfigurasi, menggunakan fallback.');
    return buildFallbackResponse(pesanPelanggan);
  }

  const messages = [
    { role: 'system', content: buildSystemPrompt() },
    ...history.slice(-6),
    { role: 'user',   content: pesanPelanggan },
  ];

  try {
    logger.info(LABEL, `Memproses pesan: "${pesanPelanggan.substring(0, 80)}..."`);

    const completion = await groq.chat.completions.create({
      model:           CONFIG.GROQ.MODEL,
      max_tokens:      CONFIG.GROQ.MAX_TOKENS,
      temperature:     CONFIG.GROQ.TEMPERATURE,
      messages,
      response_format: { type: 'json_object' },
    });

    const rawContent = completion.choices[0]?.message?.content || '{}';
    logger.debug(LABEL, 'Raw Groq response:', rawContent);

    let parsed;
    try { parsed = JSON.parse(rawContent); }
    catch {
      logger.warn(LABEL, 'Gagal parse JSON dari Groq, menggunakan fallback.');
      return buildFallbackResponse(pesanPelanggan);
    }

    if (!parsed.intent || !parsed.reply) {
      logger.warn(LABEL, 'Struktur JSON dari Groq tidak lengkap.', parsed);
      return buildFallbackResponse(pesanPelanggan);
    }

    logger.success(LABEL, `Intent terdeteksi: ${parsed.intent}`);
    return {
      intent: parsed.intent,
      reply:  parsed.reply,
      action: parsed.action || null,
      data:   parsed.data   || {},
      raw:    rawContent,
    };

  } catch (err) {
    logger.error(LABEL, 'Groq API error', err);
    return buildFallbackResponse(pesanPelanggan);
  }
};

// -------------------------------------------------------
// Fallback Response (jika Groq tidak bisa diakses)
// -------------------------------------------------------
const buildFallbackResponse = (pesan) => {
  const p = pesan.toLowerCase();

  // Cek jaringan / status — harus dicek SEBELUM gangguan agar tidak salah klasifikasi
  if (/aktif\s*(tidak|ga|gak|nggak)?|masih\s*aktif|konek\s*(tidak|ga)?|lagi\s*nyala|sudah\s*aktif|online\s*(tidak|ga)?|internet\s*saya\s*aktif/.test(p)) {
    return {
      intent: 'INTENT_CEK_JARINGAN',
      reply:  'Oke, saya cek status koneksi Anda di sistem kami ya 🔍',
      action: 'CHECK_MIKROTIK',
      data:   {},
      raw:    '{}',
    };
  }

  if (/tagihan|bayar|tunggak|lunas|qris|transfer|tagih/.test(p)) {
    return {
      intent: 'INTENT_TAGIHAN',
      reply:  'Baik, saya sedang mengambil data tagihan Anda. Mohon tunggu sebentar ya 🙏',
      action: 'FETCH_TAGIHAN',
      data:   {},
      raw:    '{}',
    };
  }
  if (/paket|harga|daftar|beli|langganan|berapa mbps|promo/.test(p)) {
    const info = CONFIG.BISNIS.PAKET;
    return {
      intent: 'INTENT_PRODUK',
      reply:  `Berikut daftar paket kami:\n\n📦 *${info.BULANAN.nama}*\n${info.BULANAN.deskripsi}\n\n👑 *${info.VOUCHER.nama}*\n${info.VOUCHER.deskripsi}\n\nUntuk info lebih lanjut, hubungi admin kami ya!`,
      action: null,
      data:   {},
      raw:    '{}',
    };
  }
  if (/mati|gangguan|lemot|lambat|putus|los|merah|error|tidak bisa|nyambung|disconnect/.test(p)) {
    return {
      intent: 'INTENT_GANGGUAN',
      reply:  'Baik, laporan Anda sudah kami terima 🙏 Sistem sedang memeriksa kondisi jaringan Anda...',
      action: 'CREATE_TIKET_GANGGUAN',
      data:   { ringkasanKeluhan: pesan.substring(0, 100), statusTiket: 'Normal' },
      raw:    '{}',
    };
  }

  return {
    intent: 'INTENT_CHITCHAT',
    reply:  `Halo! 👋 Saya *Skybot*, asisten digital *${CONFIG.BISNIS.NAMA}*.\n\nAda yang bisa saya bantu?\n• Cek tagihan & pembayaran QRIS\n• Cek status koneksi\n• Info paket internet\n• Laporan gangguan`,
    action: null,
    data:   {},
    raw:    '{}',
  };
};

module.exports = { processMessage };
