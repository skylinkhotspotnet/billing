# Skylink Hotspot Backend v2.1 — Integrated

## Perubahan dari v2.0

### ✅ Fonnte → Baileys (100%)
Seluruh pengiriman WhatsApp kini menggunakan **Baileys** (nomor bot sendiri).
Tidak ada lagi ketergantungan ke Fonnte / API pihak ketiga berbayar.

| Fitur | Sebelumnya | Sekarang |
|-------|-----------|----------|
| WA Blast tagihan bulanan | Fonnte | Baileys |
| Notif bayar (webhook) | Fonnte fallback | Baileys |
| WA Aktivasi pelanggan | Fonnte | Baileys |
| Kirim WA bebas `/portal/send-wa` | Fonnte | Baileys |
| Notif tiket gangguan | Fonnte | Baileys |
| Voucher Hotspot web | Fonnte | Baileys |

### ✅ MikroTik Service Ditingkatkan
`services/mikrotikService.js` kini dilengkapi dari Mikrotik Automation:

- **In-memory cache** per endpoint (TTL berbeda: active=5s, secret=15s, profile=60s)
- **Request deduplication** — request yang sama tidak dobel hit MikroTik
- **Cache invalidation** otomatis setelah operasi tulis (POST/PATCH/DELETE)
- **`invalidateCache()`** dan **`flushCache()`** diekspor untuk dipakai routes

### ✅ Endpoint API Baru
| Endpoint | Fungsi |
|----------|--------|
| `POST /api/mikrotik/traffic` | Monitor traffic real-time PPPoE/Hotspot |
| `POST /api/mikrotik/remote` | Redirect NAT untuk akses remote router |
| `POST /api/mikrotik/action` (delete) | Hapus user PPPoE dari MikroTik |
| `POST /api/mikrotik/action` (Hotspot: semua) | Kick, disable, enable, add, isolir Hotspot |
| `POST /api/mikrotik/flush-cache` | Hapus cache MikroTik manual |
| `POST /api/mikrotik/refresh-network` | Restart koneksi modem PPPoE |
| `POST /api/wa/send` | Kirim WA manual via API |

---

## Struktur File

```
skylink-integrated/
├── index.js                      # Entry point
├── config.js                     # Konfigurasi (env vars)
├── .env                          # Environment variables
├── package.json
├── services/
│   ├── baileyService.js          # ★ WA Bot + sendWa() + sendWaImage()
│   ├── mikrotikService.js        # ★ MikroTik REST + Cache + Deduplication
│   ├── midtransService.js
│   ├── gasService.js
│   └── groqService.js
├── handlers/
│   ├── messageHandler.js         # Handler pesan WA masuk
│   ├── webhookHandler.js         # ★ Webhook Midtrans (export phoneCache)
│   └── schedulerHandler.js       # ★ WA Blast via Baileys
├── routes/
│   └── apiRoutes.js              # ★ Semua API endpoint (lengkap)
└── utils/
    ├── helpers.js
    └── logger.js
```

---

## Setup & Jalankan

```bash
# 1. Install dependencies
npm install

# 2. Konfigurasi .env (edit sesuai data Anda)
cp .env.example .env  # atau edit langsung .env yang sudah ada

# 3. Jalankan
npm start

# atau mode development (auto-restart)
npm run dev
```

Saat pertama kali dijalankan, scan QR di terminal untuk login WhatsApp Bot.
Setelah login, sesi tersimpan di folder `sessions/` dan tidak perlu scan ulang.

---

## Catatan Penting

- **Bot harus login** sebelum fitur WA Blast / notifikasi berjalan.
- Jika bot belum konek, `sendWa()` akan log warning dan **tidak crash** — server tetap jalan.
- `phoneCache` di `webhookHandler.js` diakses oleh `apiRoutes.js` untuk menyimpan data hotspot web-checkout sebelum pembayaran selesai.
- Endpoint `/api/hotspot/web-checkout` membutuhkan `require('../handlers/webhookHandler').phoneCache` — sudah diekspor di `webhookHandler.js`.
