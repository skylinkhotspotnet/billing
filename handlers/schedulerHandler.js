// ============================================================
// handlers/schedulerHandler.js — Tugas Terjadwal (Cron Jobs)
//
// Jadwal:
//   - Tanggal 14 jam 10:00 WIB: WA Blast tagihan ke semua
//     pelanggan aktif yang belum bayar (+ info jatuh tempo tgl 18)
//   - Tanggal 18 jam 10:00 WIB: WA Blast pengingat hari terakhir
//     jatuh tempo ke pelanggan yang masih belum bayar
//
// Semua WA dikirim via Baileys — Fonnte tidak digunakan lagi.
//
// [FIX] Catch-up otomatis:
//   Jika server restart/down saat cron seharusnya jalan
//   (tanggal 14 atau 18, jam 10:00 WIB), bot akan otomatis menjalankan
//   blast saat server kembali online (selama masih tanggal 14/18
//   & belum pernah dijalankan hari itu). Status terakhir
//   disimpan di file lokal `.last-blast-14.json` / `.last-blast-18.json`
//   agar tidak dobel kirim setelah restart berkali-kali.
//   Admin juga akan menerima notifikasi WA setiap kali blast
//   selesai (berhasil/gagal) agar mudah dipantau.
// ============================================================
const cron          = require('node-cron');
const fs            = require('fs');
const path          = require('path');
const logger        = require('../utils/logger');
const gasService    = require('../services/gasService');
const baileyService = require('../services/baileyService');
const CONFIG        = require('../config');
const { formatRupiah, normalizePhone, getBulanIndo, sleep } = require('../utils/helpers');

const LABEL = 'SCHEDULER';

// ─── Penanda Eksekusi Terakhir (untuk catch-up) ──────────────
const LAST_RUN_FILE_14 = path.join(__dirname, '..', '.last-blast-14.json');
const LAST_RUN_FILE_18 = path.join(__dirname, '..', '.last-blast-18.json');

const readLastRun = (file) => {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const writeLastRun = (file, dateStr) => {
  try {
    fs.writeFileSync(file, JSON.stringify({ lastRunDate: dateStr }), 'utf8');
  } catch (err) {
    logger.warn(LABEL, 'Gagal menyimpan penanda last-run blast', err.message);
  }
};

// Format tanggal lokal Asia/Jakarta -> "YYYY-MM-DD" (untuk pembanding harian)
const todayJakartaStr = (date = new Date()) => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date); // -> "2026-06-14"
};

// Kirim notifikasi ringkas ke admin setiap blast selesai (atau gagal)
const notifyAdminBlast = async (text) => {
  try {
    const ok = await baileyService.sendText(CONFIG.ADMIN_PHONE, text);
    if (!ok) logger.warn(LABEL, 'Notifikasi blast ke admin gagal terkirim (bot belum konek?)');
  } catch (err) {
    logger.warn(LABEL, 'Gagal kirim notifikasi blast ke admin', err.message);
  }
};

// ─── WA Blast Tagihan Bulanan ────────────────────────────────
const runWaBlast = async (trigger = 'cron', blastType = '14') => {
  const blastFile = blastType === '18' ? LAST_RUN_FILE_18 : LAST_RUN_FILE_14;
  logger.info(LABEL, `🔔 Memulai WA Blast tagihan bulanan... (trigger: ${trigger}, tipe: tgl-${blastType})`);

  try {
    const now    = new Date();
    const bulan  = String(now.getMonth() + 1).padStart(2, '0'); // "06"
    const tahun  = String(now.getFullYear());                    // "2026"
    const periode = getBulanIndo(now);                           // "Juni 2026"

    // ── Ambil data pelanggan belum bayar langsung dari GAS ───
    // getUnpaidCustomers melakukan filter di sisi Spreadsheet —
    // lebih akurat karena format periode di sheet cukup berisi
    // nama bulan saja (mis. "Juni"), dan matching dilakukan
    // dengan includes() di GAS. Tidak perlu filter ulang di Node.
    logger.info(LABEL, `📡 Memanggil getUnpaidCustomers GAS (bulan: ${bulan}, tahun: ${tahun})...`);
    const resUnpaid = await gasService.callGAS('getUnpaidCustomers', { month: bulan, year: tahun });

    if (!resUnpaid || !resUnpaid.success || !Array.isArray(resUnpaid.data)) {
      logger.error(LABEL, 'Gagal ambil data pelanggan belum bayar dari Spreadsheet', resUnpaid);
      await notifyAdminBlast(
        `⚠️ *WA BLAST GAGAL* (trigger: ${trigger})\n` +
        `Tidak bisa mengambil data pelanggan dari Spreadsheet.\n` +
        `Error: ${resUnpaid?.error || 'Tidak ada respon dari GAS'}\n\n` +
        `Mohon cek koneksi GAS_URL & coba jalankan ulang manual via /api/scheduler/blast-manual.`
      );
      return;
    }

    // Tandai sudah dijalankan hari ini SETELAH GAS berhasil diakses
    writeLastRun(blastFile, todayJakartaStr(now));

    // getUnpaidCustomers di GAS tidak filter status Nonaktif,
    // jadi kita filter di sini sekalian
    const semuaBelumBayar = resUnpaid.data;
    const belumBayar = semuaBelumBayar.filter(p => {
      const status = String(p.status || '').trim().toLowerCase();
      return status !== 'nonaktif';
    });

    logger.info(LABEL, `📋 GAS mengembalikan ${semuaBelumBayar.length} pelanggan belum bayar, ${belumBayar.length} aktif`);

    if (belumBayar.length === 0) {
      logger.info(LABEL, '✅ Semua pelanggan aktif sudah lunas. WA Blast tidak diperlukan.');
      await notifyAdminBlast(
        `✅ *WA BLAST* (trigger: ${trigger})\n` +
        `Semua pelanggan aktif sudah lunas periode *${periode}*. Tidak ada pesan dikirim.`
      );
      return;
    }

    logger.info(LABEL, `📤 Mengirim ke ${belumBayar.length} pelanggan belum bayar...`);

    let berhasil = 0;
    let gagal    = 0;

    for (const p of belumBayar) {
      // getUnpaidCustomers mengembalikan field 'nomorHp' (sudah di-strip non-digit)
      const rawPhone = String(p.nomorHp || p.noWa || '').trim();
      if (!rawPhone || rawPhone.length < 9) {
        logger.warn(LABEL, `Skip ${p.kode} (${p.nama}) — nomor HP kosong/tidak valid: "${rawPhone}"`);
        gagal++;
        continue;
      }

      const phone  = normalizePhone(rawPhone);
      const nama   = p.nama || 'Bapak/Ibu';

      // getUnpaidCustomers hanya mengembalikan jumlahtagihan (formatted string),
      // tidak mengembalikan tagihan (number), saldoReferral, tagihanAkhir.
      // Parse jumlahtagihan → angka, saldoReferral default 0.
      const tagihan       = parseInt(String(p.jumlahtagihan || '0').replace(/[^0-9]/g, '')) || 0;
      const saldoReferral = parseInt(p.saldoReferral) || 0;
      const totalBayar    = saldoReferral > 0
        ? Math.max(0, tagihan - saldoReferral)
        : tagihan;

      const pesan = buildPesanTagihan(nama, periode, tagihan, saldoReferral, totalBayar, blastType);

      const ok = await baileyService.sendWa(phone, pesan);
      if (ok) {
        berhasil++;
        logger.debug(LABEL, `✅ Terkirim ke ${phone} (${nama})`);
      } else {
        gagal++;
        logger.warn(LABEL, `❌ Gagal kirim ke ${phone} (${nama}) — bot belum konek?`);
      }

      // Delay antar pengiriman untuk hindari rate limit WhatsApp
      await sleep(3000);
    }

    logger.success(LABEL, `WA Blast selesai | Berhasil: ${berhasil}/${belumBayar.length}`);
    await notifyAdminBlast(
      `✅ *WA BLAST SELESAI* (trigger: ${trigger})\n` +
      `Periode: *${periode}*\n` +
      `Terkirim : *${berhasil}* pelanggan\n` +
      `Gagal    : *${gagal}* pelanggan\n` +
      `Total    : *${belumBayar.length}* belum bayar`
    );

  } catch (err) {
    logger.error(LABEL, 'WA Blast error', err);
    await notifyAdminBlast(
      `❌ *WA BLAST ERROR* (trigger: ${trigger})\n` +
      `${err.message || err}\n\n` +
      `Mohon cek log server / jalankan ulang manual via /api/scheduler/blast-manual.`
    );
  }
};

// ─── Template Pesan Tagihan ──────────────────────────────────
const buildPesanTagihan = (nama, periode, tagihan, saldoReferral, totalBayar, blastType = '14') => {
  const { NAMA_PEMILIK, BCA, DANA, GOPAY } = CONFIG.PAYMENT_MANUAL;
  const infoRekening =
    `💳 *Pembayaran dapat dilakukan via:*\n` +
    `   BCA   : *${BCA}* a/n ${NAMA_PEMILIK}\n` +
    `   DANA  : *${DANA}*\n` +
    `   GoPay : *${GOPAY}*\n\n` +
    `_Setelah transfer, kirim bukti pembayaran ke chat ini agar internet aktif kembali._ ✅`;

  // ── Blast Tanggal 18: pengingat hari terakhir ──────────────
  if (blastType === '18') {
    if (saldoReferral > 0) {
      return (
        `*⚠️ PENGINGAT TERAKHIR SKYLINK HOTSPOT* 🌐\n\n` +
        `Yth. Bapak/Ibu *${nama}*,\n\n` +
        `Hari ini adalah *hari terakhir* pembayaran tagihan internet Anda untuk periode *${periode}*.\n\n` +
        `*🎁 Diskon Referral masih berlaku!*\n` +
        `*Rincian Tagihan:*\n` +
        `- Tagihan Normal  : *${formatRupiah(tagihan)}*\n` +
        `- Diskon Referral : *- ${formatRupiah(saldoReferral)}*\n` +
        `━━━━━━━━━━━━━━━━\n` +
        `- *Total Bayar    : ${formatRupiah(totalBayar)}*\n\n` +
        infoRekening + `\n\n` +
        `Mohon segera lakukan pembayaran *hari ini* agar layanan internet tidak terputus. 🙏`
      );
    }
    return (
      `*⚠️ PENGINGAT TERAKHIR SKYLINK HOTSPOT* 🌐\n\n` +
      `Yth. Bapak/Ibu *${nama}*,\n\n` +
      `Hari ini adalah *hari terakhir* pembayaran tagihan internet Anda untuk periode *${periode}* ` +
      `sebesar *${formatRupiah(tagihan)}*.\n\n` +
      infoRekening + `\n\n` +
      `Mohon segera lakukan pembayaran *hari ini* agar layanan internet Anda tidak terputus. 🙏`
    );
  }

  // ── Blast Tanggal 14: info tagihan + info jatuh tempo ─────
  const now         = new Date();
  const bulanIndo   = getBulanIndo(now);
  const infoDueDate = `📅 Pembayaran dapat dilakukan mulai tanggal *15 ${bulanIndo}* selambat-lambatnya *tanggal 18*.`;

  if (saldoReferral > 0) {
    return (
      `*INFO TAGIHAN SKYLINK HOTSPOT* 🌐\n\n` +
      `Yth. Bapak/Ibu *${nama}*,\n\n` +
      `Tagihan internet Anda untuk periode *${periode}* sudah jatuh tempo.\n\n` +
      `*🎁 Anda mendapat Diskon Referral!*\n` +
      `Terima kasih telah merekomendasikan teman/saudara untuk pemasangan WiFi kami.\n\n` +
      `*Rincian Tagihan:*\n` +
      `- Tagihan Normal  : *${formatRupiah(tagihan)}*\n` +
      `- Diskon Referral : *- ${formatRupiah(saldoReferral)}*\n` +
      `━━━━━━━━━━━━━━━━\n` +
      `- *Total Bayar    : ${formatRupiah(totalBayar)}*\n\n` +
      infoDueDate + `\n\n` +
      infoRekening + `\n\n` +
      `Terima kasih sudah menjadi pelanggan setia Skylink! 🙏✨`
    );
  }
  return (
    `*INFO TAGIHAN SKYLINK HOTSPOT* 🌐\n\n` +
    `Yth. Bapak/Ibu *${nama}*,\n\n` +
    `Ini adalah pengingat otomatis bahwa tagihan internet Anda untuk periode ` +
    `*${periode}* sebesar *${formatRupiah(tagihan)}* belum dibayarkan.\n\n` +
    infoDueDate + `\n\n` +
    infoRekening + `\n\n` +
    `Mohon segera melakukan pembayaran agar layanan internet tidak terputus. 🙏`
  );
};

// ─── Registrasi Cron Jobs ────────────────────────────────────
const registerJobs = () => {
  // Tanggal 14, jam 10:00 WIB — timezone sudah diset, gunakan jam lokal WIB
  cron.schedule('0 10 14 * *', () => {
    logger.info(LABEL, '⏰ Cron trigger: WA Blast tanggal 14');
    runWaBlast('cron', '14');
  }, { timezone: 'Asia/Jakarta' });

  // Tanggal 18, jam 10:00 WIB — Pengingat hari terakhir jatuh tempo
  cron.schedule('0 10 18 * *', () => {
    logger.info(LABEL, '⏰ Cron trigger: WA Blast tanggal 18 (hari terakhir jatuh tempo)');
    runWaBlast('cron', '18');
  }, { timezone: 'Asia/Jakarta' });

  logger.success(LABEL, '✅ Cron terdaftar: WA Blast tiap tanggal 14 & 18 jam 10:00 WIB');

  // ─── Catch-up saat startup ──────────────────────────────────
  // Jika server baru online di tanggal 14 atau 18 (WIB), jam sudah >= 10:00,
  // dan blast belum pernah dijalankan hari ini → jalankan otomatis.
  const checkCatchUp = () => {
    const now     = new Date();
    // Gunakan Intl.formatToParts — lebih reliable daripada toLocaleString di Node.js
    const parts   = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(now);
    const get     = (type) => parseInt(parts.find(p => p.type === type)?.value ?? '0');
    const tanggal = get('day');
    const jam     = get('hour');
    const todayStr = todayJakartaStr(now);

    if (jam < 10) {
      logger.info(LABEL, `Catch-up: jam ${jam}:xx WIB, belum jam 10 — skip.`);
      return;
    }

    if (tanggal === 14) {
      const last = readLastRun(LAST_RUN_FILE_14);
      if (last?.lastRunDate === todayStr) {
        logger.info(LABEL, 'Catch-up tgl-14: sudah pernah dijalankan hari ini, skip.');
        return;
      }
      logger.info(LABEL, '⏰ Catch-up: server online setelah jam 10:00 tanggal 14 & blast belum jalan — menjalankan sekarang.');
      runWaBlast('catch-up', '14');
    } else if (tanggal === 18) {
      const last = readLastRun(LAST_RUN_FILE_18);
      if (last?.lastRunDate === todayStr) {
        logger.info(LABEL, 'Catch-up tgl-18: sudah pernah dijalankan hari ini, skip.');
        return;
      }
      logger.info(LABEL, '⏰ Catch-up: server online setelah jam 10:00 tanggal 18 & blast belum jalan — menjalankan sekarang.');
      runWaBlast('catch-up', '18');
    } else {
      logger.info(LABEL, `Catch-up: tanggal ${tanggal}, bukan tgl 14/18 — skip.`);
    }
  };

  // Tunggu 15 detik agar Baileys & GAS siap sebelum catch-up jalan
  setTimeout(checkCatchUp, 15 * 1000);
};

module.exports = { registerJobs, runWaBlast, runWaBlast18: (trigger) => runWaBlast(trigger, '18') };
