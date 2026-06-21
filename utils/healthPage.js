// utils/healthPage.js — Renderer halaman HTML untuk /health endpoint
'use strict';

/**
 * Render halaman health check sebagai HTML string.
 * @param {object} opts
 * @param {boolean} opts.allOk       - true jika semua layanan normal
 * @param {string}  opts.now         - waktu sekarang (string locale id-ID)
 * @param {string}  opts.waStatus    - 'connected' | 'disconnected'
 * @param {string|null} opts.waNumber - nomor WA bot
 * @param {string}  opts.uptimeStr   - string uptime (mis. "2j 15m 30d")
 * @param {string}  opts.memMB       - pemakaian memori RSS dalam MB
 * @param {object}  opts.CONFIG      - config.js object
 */
const render = ({ allOk, now, waStatus, waNumber, uptimeStr, memMB, CONFIG }) => {
  const pill = (ok, labelOk = 'Terkonfigurasi', labelNo = 'Belum diset') =>
    `<div class="pill ${ok ? 'green' : 'red'}"><span class="pill-dot"></span>${ok ? labelOk : labelNo}</div>`;

  const waDisplay = waNumber ? waNumber.replace(/:.*/, '') : '—';

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Status Sistem — Skylink Hotspot</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;600&display=swap');

    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    :root {
      --bg:     #0b0f1a;
      --panel:  #111827;
      --border: #1e293b;
      --sky:    #38bdf8;
      --green:  #22c55e;
      --red:    #ef4444;
      --text:   #e2e8f0;
      --muted:  #64748b;
    }

    body {
      background: var(--bg);
      color: var(--text);
      font-family: 'Inter', system-ui, sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 40px 16px 60px;
    }

    /* ── Header ── */
    header {
      width: 100%; max-width: 680px;
      margin-bottom: 32px;
      display: flex; align-items: center; gap: 16px;
    }
    .logo-ring {
      width: 52px; height: 52px;
      border-radius: 50%;
      border: 2px solid var(--sky);
      display: flex; align-items: center; justify-content: center;
      background: rgba(56,189,248,.08);
      flex-shrink: 0;
    }
    .logo-ring svg { width: 26px; height: 26px; }
    .header-text h1 { font-size: 1.25rem; font-weight: 600; letter-spacing: -.3px; color: #fff; }
    .header-text p  { font-size: .8rem; color: var(--muted); margin-top: 2px; font-family: 'JetBrains Mono', monospace; }

    /* ── Banner ── */
    .banner {
      width: 100%; max-width: 680px;
      border-radius: 12px;
      padding: 18px 22px;
      display: flex; align-items: center; gap: 14px;
      margin-bottom: 20px;
      border: 1px solid;
    }
    .banner.ok   { background: rgba(34,197,94,.07);  border-color: rgba(34,197,94,.25); }
    .banner.warn { background: rgba(239,68,68,.07);  border-color: rgba(239,68,68,.25); }
    .pulse {
      width: 14px; height: 14px; border-radius: 50%; flex-shrink: 0; position: relative;
    }
    .pulse.green { background: var(--green); }
    .pulse.red   { background: var(--red); }
    .pulse::after {
      content: ''; position: absolute; inset: -4px;
      border-radius: 50%;
      animation: ring 1.6s ease-out infinite;
    }
    .pulse.green::after { border: 2px solid var(--green); }
    .pulse.red::after   { border: 2px solid var(--red); }
    @keyframes ring {
      0%   { transform: scale(.8); opacity: .8; }
      100% { transform: scale(1.8); opacity: 0; }
    }
    .banner-text strong { font-size: 1rem; font-weight: 600; }
    .banner-text span   { display: block; font-size: .78rem; color: var(--muted); margin-top: 2px; }

    /* ── Refresh bar ── */
    .refresh-bar {
      width: 100%; max-width: 680px;
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 20px;
      font-size: .72rem; color: var(--muted);
    }
    #countdown { font-family: 'JetBrains Mono', monospace; color: var(--sky); }
    .refresh-track { flex: 1; height: 2px; background: var(--border); margin: 0 12px; border-radius: 1px; overflow: hidden; }
    .refresh-fill  { height: 100%; background: var(--sky); border-radius: 1px; animation: drain 30s linear forwards; }
    @keyframes drain { from { width: 100%; } to { width: 0%; } }

    /* ── Cards ── */
    .grid {
      width: 100%; max-width: 680px;
      display: grid; grid-template-columns: 1fr 1fr; gap: 12px;
      margin-bottom: 12px;
    }
    @media (max-width: 480px) { .grid { grid-template-columns: 1fr; } }

    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px 20px;
    }
    .card.full { grid-column: 1 / -1; }

    .card-label {
      font-size: .7rem; font-weight: 600;
      text-transform: uppercase; letter-spacing: .08em;
      color: var(--muted); margin-bottom: 10px;
    }
    .card-value { font-family: 'JetBrains Mono', monospace; font-size: 1.35rem; font-weight: 600; color: #fff; word-break: break-all; }
    .card-sub   { font-size: .73rem; color: var(--muted); margin-top: 4px; }

    /* ── Pills ── */
    .pill {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 11px; border-radius: 999px;
      font-size: .75rem; font-weight: 600; margin-top: 6px;
    }
    .pill.green { background: rgba(34,197,94,.12);  color: var(--green); }
    .pill.red   { background: rgba(239,68,68,.12);  color: var(--red); }
    .pill-dot   { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }

    /* ── Service rows ── */
    .svc-list { display: flex; flex-direction: column; gap: 10px; }
    .svc-row {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 14px;
      background: rgba(30,41,59,.5);
      border-radius: 8px; border: 1px solid var(--border);
    }
    .svc-name { font-size: .85rem; font-weight: 500; }
    .svc-desc { font-size: .72rem; color: var(--muted); margin-top: 1px; }

    /* ── Footer ── */
    footer { margin-top: 36px; font-size: .72rem; color: var(--muted); text-align: center; font-family: 'JetBrains Mono', monospace; }
  </style>
</head>
<body>

  <header>
    <div class="logo-ring">
      <svg viewBox="0 0 24 24" fill="none" stroke="var(--sky)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 12.55a11 11 0 0 1 14.08 0"/>
        <path d="M1.42 9a16 16 0 0 1 21.16 0"/>
        <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>
        <circle cx="12" cy="20" r="1" fill="var(--sky)" stroke="none"/>
      </svg>
    </div>
    <div class="header-text">
      <h1>Skylink Hotspot</h1>
      <p>Backend v2.0 &nbsp;·&nbsp; Health Monitor</p>
    </div>
  </header>

  <div class="banner ${allOk ? 'ok' : 'warn'}">
    <div class="pulse ${allOk ? 'green' : 'red'}"></div>
    <div class="banner-text">
      <strong>${allOk ? 'Semua sistem berjalan normal' : 'Ada layanan yang tidak terhubung'}</strong>
      <span>Terakhir dicek: ${now} WIB</span>
    </div>
  </div>

  <div class="refresh-bar">
    <span>Auto-refresh dalam</span>
    <div class="refresh-track"><div class="refresh-fill"></div></div>
    <span><span id="countdown">30</span>d</span>
  </div>

  <div class="grid">

    <div class="card" id="wa-status-card">
      <div class="card-label">WhatsApp Bot</div>
      <div class="card-value" id="wa-value" style="font-size:1rem">${waDisplay}</div>
      <div id="wa-pill" class="pill ${waStatus === 'connected' ? 'green' : 'red'}">
        <span class="pill-dot"></span>${waStatus === 'connected' ? 'Terhubung' : 'Terputus'}
      </div>
    </div>

    <div class="card">
      <div class="card-label">Uptime Server</div>
      <div class="card-value">${uptimeStr}</div>
      <div class="card-sub">Sejak server terakhir restart</div>
    </div>

    <div class="card">
      <div class="card-label">Memori Dipakai</div>
      <div class="card-value">${memMB} <span style="font-size:.85rem;color:var(--muted)">MB</span></div>
      <div class="card-sub">RSS · Node.js process</div>
    </div>

    <div class="card">
      <div class="card-label">Port Aktif</div>
      <div class="card-value">${CONFIG.PORT}</div>
      <div class="card-sub">Express HTTP server</div>
    </div>

    <div class="card full">
      <div class="card-label">Integrasi Layanan</div>
      <div class="svc-list">
        <div class="svc-row">
          <div>
            <div class="svc-name">Groq AI</div>
            <div class="svc-desc">Model · ${CONFIG.GROQ.MODEL}</div>
          </div>
          ${pill(!!CONFIG.GROQ.API_KEY)}
        </div>
        <div class="svc-row">
          <div>
            <div class="svc-name">Midtrans Payment</div>
            <div class="svc-desc">Mode · ${CONFIG.MIDTRANS.IS_PRODUCTION ? 'Production' : 'Sandbox'}</div>
          </div>
          ${pill(!!CONFIG.MIDTRANS.SERVER_KEY)}
        </div>
        <div class="svc-row">
          <div>
            <div class="svc-name">Google Apps Script</div>
            <div class="svc-desc">Spreadsheet · Data Pelanggan &amp; Laporan</div>
          </div>
          ${pill(!!CONFIG.GAS_URL)}
        </div>
        <div class="svc-row">
          <div>
            <div class="svc-name">MikroTik RouterOS</div>
            <div class="svc-desc">Host · ${CONFIG.MIKROTIK.HOST || 'belum diset'}</div>
          </div>
          ${pill(!!CONFIG.MIKROTIK.HOST)}
        </div>
      </div>
    </div>

  </div>

  <footer>
    <p>${CONFIG.BISNIS.NAMA} &nbsp;·&nbsp; ${CONFIG.BISNIS.TAGLINE}</p>
    <p style="margin-top:6px">${CONFIG.BISNIS.ALAMAT} &nbsp;·&nbsp; ${CONFIG.BISNIS.TELEPON}</p>
    <p style="margin-top:10px"><a href="/admin" style="color:var(--sky);text-decoration:none">→ Buka Dashboard Admin</a></p>
  </footer>

  <script>
    // ── Auto-refresh countdown ──
    let t = 30;
    const el = document.getElementById('countdown');
    setInterval(() => { el.textContent = --t; if (t <= 0) location.reload(); }, 1000);

    // ── Live WA Status polling ──
    const WA_CARD = document.getElementById('wa-status-card');
    const WA_PILL = document.getElementById('wa-pill');
    const WA_VAL  = document.getElementById('wa-value');

    var WA_SECRET = "${CONFIG.API_SECRET || ''}";

    async function pollWAStatus() {
      try {
        const r = await fetch('/admin/wa/status?secret=' + encodeURIComponent(WA_SECRET));
        if (!r.ok) return;
        const j = await r.json();
        const connected = j.status === 'connected';
        const number    = j.number ? j.number.replace(/:.*\//, '') : '\u2014';

        if (WA_VAL)  WA_VAL.textContent  = number;
        if (WA_PILL) {
          WA_PILL.className = 'pill ' + (connected ? 'green' : 'red');
          WA_PILL.innerHTML = '<span class=\"pill-dot\"></span>' + (connected ? 'Terhubung' : 'Terputus');
        }
        if (WA_CARD) {
          WA_CARD.style.borderColor = connected ? 'rgba(34,197,94,.2)' : '';
        }
      } catch (_) {}
    }

    // Poll setiap 4 detik
    setInterval(pollWAStatus, 4000);
  </script>
</body>
</html>`;
};

module.exports = { render };
