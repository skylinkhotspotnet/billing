// ============================================================
// services/baileyService.js — WhatsApp Connection via Baileys
//
// BUGFIX v2.4 — Double response:
//   Root cause: sock.end() tidak menghapus event listeners lama.
//   Saat reconnect, socket lama & baru KEDUANYA aktif → 1 pesan diproses 2x.
//
//   Fix: socketId guard.
//   Setiap startWhatsApp() increment currentSocketId.
//   Listener lama capture socketId-nya sendiri saat dibuat.
//   Sebelum proses pesan, cek: "apakah socketId saya masih aktif?"
//   Jika tidak → listener lama otomatis berhenti tanpa perlu di-remove.
// ============================================================
const {
  default: makeWASocket,
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  Browsers,
} = require('@whiskeysockets/baileys');

const path   = require('path');
const fs     = require('fs');
const axios  = require('axios');
const qrcode = require('qrcode-terminal');
const logger = require('../utils/logger');
const { normalizePhone, phoneToJid, jidToPhone } = require('../utils/helpers');

const LABEL       = 'BAILEYS';
const SESSION_DIR = path.join(__dirname, '../sessions');

let sock            = null;
let currentSocketId  = 0; // Increment setiap kali startWhatsApp() dipanggil
let latestQR         = null;  // QR string terakhir untuk ditampilkan di dashboard
let connectionStatus = 'disconnected'; // 'disconnected' | 'connecting' | 'connected'

// ─── @lid Map ────────────────────────────────────────────────────────────
// WhatsApp "Linked Identifier" (@lid) — beberapa nomor kontak hanya bisa
// dikirimi pesan balik via JID @lid-nya, bukan via JID nomor telepon biasa
// (xxx@s.whatsapp.net). Jika kita balas ke JID nomor telepon untuk kontak
// semacam ini, Baileys akan timeout ("promiseTimeout di waitForMessage")
// saat mengambil identitas/prekey lawan chat.
//
// Map ini menyimpan: nomor telepon (hasil normalisasi) → JID @lid asli,
// agar fungsi-fungsi sendXxx() bisa mengirim balasan ke JID yang tepat.
const lidMap = new Map(); // phone -> "xxxxxxxxxxxxx@lid"

/**
 * Tentukan JID tujuan terbaik untuk mengirim pesan ke suatu nomor.
 * Jika nomor ini sebelumnya dikenali via @lid, gunakan JID @lid tersebut.
 * Selain itu, gunakan JID nomor telepon standar.
 */
const resolveSendJid = (phone) => {
  const normalized = normalizePhone(phone);
  return lidMap.get(normalized) || phoneToJid(normalized);
};

if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true });

// ─── Custom Logger — kompatibel dengan Baileys internal ──────────────────────
const buildBaileysLogger = () => {
  const noop = () => {};
  const obj = {
    level: 'silent',
    trace: noop, debug: noop, info: noop, fatal: noop,
    warn: (msg) => {
      const s = typeof msg === 'string' ? msg : JSON.stringify(msg || '');
      if (/SessionError|Bad MAC|decrypt/i.test(s)) return;
      logger.debug(LABEL, '[Baileys]', msg);
    },
    error: (msg) => {
      const s = typeof msg === 'string' ? msg : JSON.stringify(msg || '');
      if (/SessionError|Bad MAC|decrypt/i.test(s)) return;
      logger.warn(LABEL, '[Baileys Error]', msg);
    },
  };
  obj.child = () => ({ ...obj, child: obj.child });
  return obj;
};

// ─── Inisialisasi & Auto-Reconnect ───────────────────────────────────────────
const startWhatsApp = async (onMessageHandler) => {
  // [FIX] Increment ID sebelum buat socket baru.
  // Semua listener dari socket sebelumnya akan cek mySocketId !== currentSocketId → berhenti.
  currentSocketId++;
  const mySocketId = currentSocketId;

  logger.info(LABEL, `Memulai socket #${mySocketId}...`);

  // Destroy socket lama (best-effort)
  if (sock) {
    try { sock.end(undefined); } catch { /* abaikan */ }
    sock = null;
  }

  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  const { version }          = await fetchLatestBaileysVersion();

  logger.info(LABEL, `Baileys versi: ${version.join('.')}`);

  const baileysLogger = buildBaileysLogger();

  sock = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys:  makeCacheableSignalKeyStore(state.keys, baileysLogger),
    },
    browser:             Browsers.macOS('Desktop'),
    printQRInTerminal:   false,
    syncFullHistory:     false,
    markOnlineOnConnect: false,
    connectTimeoutMs:    30_000,
    retryRequestDelayMs: 2_000,
    logger:              baileysLogger,
  });

  // ── Simpan Credentials ───────────────────────────────────────────────────
  sock.ev.on('creds.update', saveCreds);

  // ── Status Koneksi ───────────────────────────────────────────────────────
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    // [FIX] Guard: abaikan event dari socket yang sudah tidak aktif
    if (mySocketId !== currentSocketId) return;

    if (qr) {
      logger.info(LABEL, '📱 Scan QR untuk login WhatsApp:');
      qrcode.generate(qr, { small: true });
      latestQR         = qr;
      connectionStatus = 'connecting';
    }

    if (connection === 'close') {
      const code        = lastDisconnect?.error?.output?.statusCode;
      const reason      = DisconnectReason[code] || 'Unknown';
      const isLoggedOut = code === DisconnectReason.loggedOut;
      logger.warn(LABEL, `Socket #${mySocketId} terputus (${code}/${reason}). LoggedOut: ${isLoggedOut}`);

      connectionStatus = 'disconnected';
      if (isLoggedOut) {
        logger.warn(LABEL, '🔴 Bot ter-logout. Membersihkan sesi & memulai ulang koneksi WA...');
        latestQR         = null;
        sock             = null;
        connectionStatus = 'disconnected';

        // Hapus folder sessions/ agar QR bisa tampil lagi
        try {
          if (fs.existsSync(SESSION_DIR)) {
            fs.rmSync(SESSION_DIR, { recursive: true, force: true });
            logger.info(LABEL, 'Folder sessions/ dibersihkan.');
          }
        } catch (e) {
          logger.warn(LABEL, 'Gagal hapus sessions/', e.message);
        }

        // Mulai ulang koneksi WA (Express server tetap jalan)
        logger.info(LABEL, '🔄 Memulai ulang koneksi WhatsApp dalam 3 detik...');
        setTimeout(() => startWhatsApp(onMessageHandler), 3000);
      } else {
        logger.info(LABEL, '🔄 Reconnect dalam 5 detik...');
        setTimeout(() => startWhatsApp(onMessageHandler), 5000);
      }
    }

    if (connection === 'open') {
      logger.success(LABEL, `✅ WhatsApp terhubung | Socket #${mySocketId} | ${sock?.user?.id}`);
      latestQR         = null;
      connectionStatus = 'connected';
    }
  });

  // ── Pesan Masuk ──────────────────────────────────────────────────────────
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    // [FIX] Guard utama: jika socket ini bukan yang aktif sekarang → abaikan semua
    if (mySocketId !== currentSocketId) {
      logger.debug(LABEL, `Socket #${mySocketId} stale (aktif: #${currentSocketId}), skip.`);
      return;
    }

    logger.info(LABEL, `📨 [Socket #${mySocketId}] messages.upsert | type="${type}" | jumlah: ${messages.length}`);

    if (type !== 'notify') return;

    for (const msg of messages) {
      let jid = msg.key.remoteJid || '';

      logger.info(LABEL, `📩 Pesan | jid: ${jid} | fromMe: ${msg.key.fromMe} | keys: ${Object.keys(msg.message || {}).join(', ') || 'kosong'}`);

      if (msg.key.fromMe) continue;
      if (jid.endsWith('@g.us')) { logger.debug(LABEL, `Skip grup: ${jid}`); continue; }
      if (jid === 'status@broadcast' || jid.endsWith('@broadcast')) continue;

      // Handle @lid — WhatsApp Multi-Device
      if (jid.endsWith('@lid')) {
        const senderPn = msg.key?.senderPn || msg.key?.participant || null;
        if (senderPn) {
          logger.info(LABEL, `🔄 @lid resolved: ${jid} → ${senderPn}`);
          // Simpan mapping nomor → JID @lid asli, agar balasan dikirim
          // ke JID yang benar (lihat resolveSendJid)
          lidMap.set(normalizePhone(jidToPhone(senderPn)), jid);
          msg.key.remoteJid = senderPn;
          jid = senderPn;
        } else {
          logger.warn(LABEL, `⏭ Skip @lid tanpa senderPn: ${jid}`);
          continue;
        }
      }

      if (!msg.message) continue;

      logger.info(LABEL, `➡ Forward ke messageHandler: ${jid}`);

      try {
        await onMessageHandler(sock, msg);
      } catch (err) {
        logger.error(LABEL, `Error di messageHandler untuk ${jid}`, err);
      }
    }
  });

  return sock;
};

// ─── Akses Socket ──────────────────────────────────────────────────────────
const getSocket           = () => sock;
const getLatestQR         = () => latestQR;
const getConnectionStatus = () => connectionStatus;

// ─── sendText ─────────────────────────────────────────────────────────────
const sendText = async (phone, text) => {
  const normalized = normalizePhone(phone);
  if (!normalized || normalized.length < 9) {
    logger.warn(LABEL, `sendText: nomor tidak valid → "${phone}"`);
    return false;
  }
  if (!sock) {
    logger.warn(LABEL, `sendText: socket belum siap, skip → ${normalized}`);
    return false;
  }
  try {
    const jid = resolveSendJid(normalized);
    await sock.sendMessage(jid, { text });
    logger.debug(LABEL, `✅ Teks terkirim → ${normalized}`);
    return true;
  } catch (err) {
    logger.error(LABEL, `Gagal kirim teks → ${normalized}: ${err.message}`);
    return false;
  }
};

const sendWa = sendText;

// ─── sendImageFromUrl ─────────────────────────────────────────────────────
const sendImageFromUrl = async (phone, imgUrl, caption = '') => {
  const normalized = normalizePhone(phone);
  if (!sock) {
    logger.warn(LABEL, `sendImageFromUrl: socket belum siap → ${normalized}`);
    return false;
  }
  try {
    logger.info(LABEL, `Kirim gambar → ${normalized}`);
    const response = await axios.get(imgUrl, { responseType: 'arraybuffer', timeout: 15000 });
    const buffer   = Buffer.from(response.data);
    const jid      = resolveSendJid(normalized);
    await sock.sendMessage(jid, { image: buffer, caption, mimetype: 'image/png' });
    logger.success(LABEL, `✅ Gambar terkirim → ${normalized}`);
    return true;
  } catch (err) {
    logger.error(LABEL, `Gagal kirim gambar → ${normalized}: ${err.message}`);
    return sendText(phone, `${caption}\n\n🔗 QR Code: ${imgUrl}`);
  }
};

const sendWaImage = sendImageFromUrl;

// ─── sendImageFromBuffer ─────────────────────────────────────────────────
// Mengembalikan objek pesan yang terkirim (berisi .key.id, dibutuhkan untuk
// mencocokkan balasan/reply dari admin), atau `false` jika gagal.
const sendImageFromBuffer = async (phone, buffer, caption = '', mimetype = 'image/png') => {
  const normalized = normalizePhone(phone);
  if (!sock) return false;
  try {
    const jid = resolveSendJid(normalized);
    const sent = await sock.sendMessage(jid, { image: buffer, caption, mimetype });
    return sent || true;
  } catch (err) {
    logger.error(LABEL, `Gagal kirim buffer → ${normalized}: ${err.message}`);
    return false;
  }
};

// ─── sendTyping ───────────────────────────────────────────────────────────
const sendTyping = async (phone, durationMs = 2000) => {
  if (!sock) return;
  try {
    const jid = resolveSendJid(phone);
    await sock.sendPresenceUpdate('composing', jid);
    await new Promise(r => setTimeout(r, durationMs));
    await sock.sendPresenceUpdate('paused', jid);
  } catch { /* tidak kritis */ }
};

// ─── markAsRead ───────────────────────────────────────────────────────────
const markAsRead = async (msgKey) => {
  if (!sock) return;
  try {
    await sock.readMessages([msgKey]);
  } catch { /* tidak kritis */ }
};

module.exports = {
  startWhatsApp,
  getSocket,
  getLatestQR,
  getConnectionStatus,
  sendText,
  sendWa,
  sendImageFromUrl,
  sendWaImage,
  sendImageFromBuffer,
  sendTyping,
  markAsRead,
};
