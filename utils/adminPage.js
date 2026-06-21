// utils/adminPage.js — Dashboard Admin Skylink Hotspot
'use strict';

const render = ({ status, waNumber, uptimeStr, memMB, now, CONFIG, envData }) => {
  const groqOk     = !!envData.GROQ_API_KEY;
  const midtransOk = !!envData.MIDTRANS_SERVER_KEY;
  const gasOk      = !!envData.GAS_URL;
  const mikrotikOk = !!envData.MIKROTIK_HOST;
  const allOk      = status === 'connected' && groqOk && midtransOk && gasOk && mikrotikOk;

  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Admin — Skylink Hotspot</title>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#0b0f1a;--panel:#111827;--panel2:#0f1623;--border:#1e293b;--border2:#243044;
  --sky:#38bdf8;--sky2:#0ea5e9;--green:#22c55e;--red:#ef4444;--amber:#f59e0b;
  --text:#e2e8f0;--muted:#64748b;--label:#94a3b8;--white:#fff;
}
body{background:var(--bg);color:var(--text);font-family:'Inter',system-ui,sans-serif;min-height:100vh;padding:0}
a{color:var(--sky);text-decoration:none}

/* ── Layout ── */
.app{display:flex;min-height:100vh}
.sidebar{width:220px;background:var(--panel2);border-right:1px solid var(--border);padding:20px 0;flex-shrink:0;position:sticky;top:0;height:100vh;display:flex;flex-direction:column}
.main{flex:1;padding:28px 32px;max-width:860px}
@media(max-width:700px){.app{flex-direction:column}.sidebar{width:100%;height:auto;position:static;flex-direction:row;overflow-x:auto;padding:10px 0}}

/* ── Sidebar ── */
.brand{padding:0 20px 20px;border-bottom:1px solid var(--border);margin-bottom:12px}
.brand-logo{display:flex;align-items:center;gap:10px}
.brand-icon{width:36px;height:36px;border-radius:50%;border:1.5px solid var(--sky);display:flex;align-items:center;justify-content:center;background:rgba(56,189,248,.08)}
.brand-name{font-size:.9rem;font-weight:600;color:var(--white)}
.brand-ver{font-size:.65rem;color:var(--muted);font-family:monospace}
.nav-item{display:flex;align-items:center;gap:10px;padding:10px 20px;font-size:.83rem;color:var(--muted);cursor:pointer;border-left:3px solid transparent;transition:all .15s}
.nav-item:hover{color:var(--text);background:rgba(255,255,255,.03)}
.nav-item.active{color:var(--sky);border-left-color:var(--sky);background:rgba(56,189,248,.05)}
.nav-icon{width:16px;height:16px;flex-shrink:0}
.sidebar-foot{margin-top:auto;padding:16px 20px;font-size:.7rem;color:var(--muted);border-top:1px solid var(--border)}

/* ── Top bar ── */
.topbar{display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;padding-bottom:16px;border-bottom:1px solid var(--border)}
.topbar h1{font-size:1.1rem;font-weight:600;color:var(--white)}
.wa-badge{display:flex;align-items:center;gap:6px;padding:5px 12px;border-radius:8px;font-size:.75rem;font-weight:600;border:1px solid}
.wa-badge.on{background:rgba(34,197,94,.08);border-color:rgba(34,197,94,.25);color:var(--green)}
.wa-badge.off{background:rgba(239,68,68,.08);border-color:rgba(239,68,68,.25);color:var(--red)}
.wa-badge.connecting{background:rgba(245,158,11,.08);border-color:rgba(245,158,11,.25);color:var(--amber)}
.pulsedot{width:7px;height:7px;border-radius:50%;background:currentColor;animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}

/* ── Sections ── */
.section{display:none}.section.active{display:block}
.section-title{font-size:.7rem;font-weight:700;text-transform:uppercase;letter-spacing:.09em;color:var(--muted);margin-bottom:16px}

/* ── Stats row ── */
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:24px}
@media(max-width:600px){.stats{grid-template-columns:1fr 1fr}}
.stat-card{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:14px 16px}
.stat-label{font-size:.65rem;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:6px}
.stat-val{font-family:monospace;font-size:1.2rem;font-weight:700;color:var(--white)}
.stat-sub{font-size:.68rem;color:var(--muted);margin-top:3px}

/* ── Services list ── */
.svc-card{background:var(--panel);border:1px solid var(--border);border-radius:10px;overflow:hidden;margin-bottom:16px}
.svc-row{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--border)}
.svc-row:last-child{border-bottom:none}
.svc-info{}
.svc-name{font-size:.85rem;font-weight:500}
.svc-desc{font-size:.7rem;color:var(--muted);margin-top:2px;font-family:monospace}
.pill{display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:.72rem;font-weight:600}
.pill.g{background:rgba(34,197,94,.12);color:var(--green)}
.pill.r{background:rgba(239,68,68,.12);color:var(--red)}
.pill.a{background:rgba(245,158,11,.12);color:var(--amber)}
.dot{width:5px;height:5px;border-radius:50%;background:currentColor}

/* ── Config forms ── */
.config-card{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:20px;margin-bottom:16px}
.config-card h3{font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--sky);margin-bottom:16px;display:flex;align-items:center;gap:8px}
.field{margin-bottom:14px}
.field label{display:block;font-size:.75rem;font-weight:600;color:var(--label);margin-bottom:5px}
.field input,.field select{width:100%;background:#0b0f1a;border:1px solid var(--border2);border-radius:7px;padding:8px 12px;font-size:.82rem;color:var(--text);font-family:monospace;outline:none;transition:border-color .15s}
.field input:focus,.field select:focus{border-color:var(--sky)}
.field input[type=password]{letter-spacing:.1em}
.field .hint{font-size:.68rem;color:var(--muted);margin-top:4px}
.field-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:560px){.field-row{grid-template-columns:1fr}}

/* ── Buttons ── */
.btn{display:inline-flex;align-items:center;gap:6px;padding:8px 16px;border-radius:8px;font-size:.8rem;font-weight:600;cursor:pointer;border:none;transition:all .15s}
.btn-primary{background:var(--sky2);color:#000}
.btn-primary:hover{background:var(--sky)}
.btn-danger{background:rgba(239,68,68,.15);color:var(--red);border:1px solid rgba(239,68,68,.3)}
.btn-danger:hover{background:rgba(239,68,68,.25)}
.btn-ghost{background:transparent;color:var(--muted);border:1px solid var(--border2)}
.btn-ghost:hover{color:var(--text);border-color:var(--label)}
.btn:disabled{opacity:.45;cursor:not-allowed}
.btn-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}

/* ── Alert ── */
.alert{padding:10px 14px;border-radius:8px;font-size:.8rem;margin-bottom:16px;display:none}
.alert.success{background:rgba(34,197,94,.1);border:1px solid rgba(34,197,94,.3);color:var(--green)}
.alert.error{background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.3);color:var(--red)}
.alert.show{display:block}

/* ── QR Section ── */
.qr-wrap{text-align:center;padding:24px}
.qr-box{display:inline-block;background:#fff;padding:16px;border-radius:12px;margin:16px 0}
.qr-note{font-size:.78rem;color:var(--muted);max-width:300px;margin:0 auto}
.qr-spinner{width:48px;height:48px;border:3px solid var(--border);border-top-color:var(--sky);border-radius:50%;animation:spin .8s linear infinite;margin:20px auto}
@keyframes spin{to{transform:rotate(360deg)}}

/* ── Divider ── */
.divider{height:1px;background:var(--border);margin:20px 0}

/* ── Toggle password ── */
.pass-wrap{position:relative}
.pass-wrap input{padding-right:40px}
.eye-btn{position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:none;color:var(--muted);cursor:pointer;padding:4px;display:flex}
.eye-btn:hover{color:var(--text)}
</style>
</head>
<body>

<div class="app">

<!-- ── Sidebar ── -->
<aside class="sidebar">
  <div class="brand">
    <div class="brand-logo">
      <div class="brand-icon">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/>
          <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1" fill="#38bdf8" stroke="none"/>
        </svg>
      </div>
      <div>
        <div class="brand-name">Skylink Hotspot</div>
        <div class="brand-ver">Backend v2.0</div>
      </div>
    </div>
  </div>

  <nav>
    <div class="nav-item active" onclick="showSection('dashboard',this)">
      <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
      Dashboard
    </div>
    <div class="nav-item" onclick="showSection('whatsapp',this)">
      <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      WhatsApp Bot
    </div>
    <div class="nav-item" onclick="showSection('groq',this)">
      <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/></svg>
      Groq AI
    </div>
    <div class="nav-item" onclick="showSection('midtrans',this);setTimeout(function(){var s=document.getElementById('pg-active');if(s)onPgChange(s.value);},0)">
      <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
      Payment Gateway
    </div>
    <div class="nav-item" onclick="showSection('gas',this)">
      <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
      Google Sheets
    </div>
    <div class="nav-item" onclick="showSection('mikrotik',this)">
      <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>
      MikroTik
    </div>
    <div class="nav-item" onclick="showSection('server',this)">
      <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 4.93a10 10 0 0 0 0 14.14"/></svg>
      Server & API
    </div>
    <div class="nav-item" onclick="showSection('logs',this);loadLogs()">
      <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
      Log Sistem
    </div>
  </nav>

  <div class="sidebar-foot">
    ${CONFIG.BISNIS.NAMA}<br>${CONFIG.BISNIS.TELEPON}
  </div>
</aside>

<!-- ── Main ── -->
<main class="main">

  <div class="topbar">
    <h1 id="page-title">Dashboard</h1>
    <div class="wa-badge ${status === 'connected' ? 'on' : status === 'connecting' ? 'connecting' : 'off'}" id="wa-badge">
      <span class="pulsedot"></span>
      WA: ${status === 'connected' ? 'Terhubung' : status === 'connecting' ? 'Menghubungkan...' : 'Terputus'}
    </div>
  </div>

  <div id="alert-global" class="alert"></div>

  <!-- ═══════════════════════════════ DASHBOARD ═══════════════════════════ -->
  <div class="section active" id="sec-dashboard">
    <p class="section-title">Status Sistem</p>

    <div class="stats">
      <div class="stat-card">
        <div class="stat-label">Uptime</div>
        <div class="stat-val">${uptimeStr}</div>
        <div class="stat-sub">Sejak restart terakhir</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Memori RSS</div>
        <div class="stat-val">${memMB} MB</div>
        <div class="stat-sub">Node.js process</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Port</div>
        <div class="stat-val">${CONFIG.PORT}</div>
        <div class="stat-sub">Express HTTP</div>
      </div>
    </div>

    <p class="section-title">Integrasi</p>
    <div class="svc-card">
      <div class="svc-row">
        <div class="svc-info">
          <div class="svc-name">WhatsApp Bot (Baileys)</div>
          <div class="svc-desc">${waNumber || 'Belum terhubung'}</div>
        </div>
        <div class="pill ${status === 'connected' ? 'g' : status === 'connecting' ? 'a' : 'r'}">
          <span class="dot"></span>${status === 'connected' ? 'Terhubung' : status === 'connecting' ? 'QR Pending' : 'Terputus'}
        </div>
      </div>
      <div class="svc-row">
        <div class="svc-info">
          <div class="svc-name">Groq AI</div>
          <div class="svc-desc">${CONFIG.GROQ.MODEL}</div>
        </div>
        <div class="pill ${groqOk ? 'g' : 'r'}"><span class="dot"></span>${groqOk ? 'Terkonfigurasi' : 'Belum diset'}</div>
      </div>
      <div class="svc-row">
        <div class="svc-info">
          <div class="svc-name">Midtrans Payment</div>
          <div class="svc-desc">Mode: ${CONFIG.MIDTRANS.IS_PRODUCTION ? 'Production' : 'Sandbox'} · ${CONFIG.MIDTRANS.ENABLED ? 'QRIS Otomatis' : 'Rekening Manual'}</div>
        </div>
        <div class="pill ${CONFIG.MIDTRANS.ENABLED ? (midtransOk ? 'g' : 'r') : 'a'}"><span class="dot"></span>${CONFIG.MIDTRANS.ENABLED ? (midtransOk ? 'Terkonfigurasi' : 'Belum diset') : 'Nonaktif'}</div>
      </div>
      <div class="svc-row">
        <div class="svc-info">
          <div class="svc-name">Google Apps Script</div>
          <div class="svc-desc">${envData.GAS_URL ? envData.GAS_URL.slice(0, 55) + '…' : 'Belum diset'}</div>
        </div>
        <div class="pill ${gasOk ? 'g' : 'r'}"><span class="dot"></span>${gasOk ? 'Terkonfigurasi' : 'Belum diset'}</div>
      </div>
      <div class="svc-row">
        <div class="svc-info">
          <div class="svc-name">MikroTik RouterOS</div>
          <div class="svc-desc">${envData.MIKROTIK_HOST || 'Belum diset'}</div>
        </div>
        <div class="pill ${mikrotikOk ? 'g' : 'r'}"><span class="dot"></span>${mikrotikOk ? 'Terkonfigurasi' : 'Belum diset'}</div>
      </div>
    </div>

    <p style="font-size:.7rem;color:var(--muted)">Terakhir dicek: ${now} WIB &nbsp;·&nbsp; <a href="#" onclick="location.reload()">Refresh</a></p>
  </div>

  <!-- ═══════════════════════════════ WHATSAPP ════════════════════════════ -->
  <div class="section" id="sec-whatsapp">
    <p class="section-title">WhatsApp Bot</p>

    <div class="svc-card" style="margin-bottom:16px">
      <div class="svc-row" style="flex-direction:column;align-items:flex-start;gap:8px">
        <div style="display:flex;width:100%;justify-content:space-between;align-items:center">
          <div>
            <div class="svc-name">Status Koneksi</div>
            <div class="svc-desc" id="wa-number-display">${waNumber || 'Belum ada nomor'}</div>
          </div>
          <div class="pill ${status === 'connected' ? 'g' : status === 'connecting' ? 'a' : 'r'}" id="wa-status-pill">
            <span class="dot"></span><span id="wa-status-text">${status === 'connected' ? 'Terhubung' : status === 'connecting' ? 'Menunggu QR' : 'Terputus'}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- QR Section -->
    <div class="config-card" id="qr-section">
      <h3>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3"/><path d="M17 17h3"/><path d="M14 20h3"/></svg>
        Scan QR WhatsApp
      </h3>
      <!-- Status banner dinamis -->
      <div id="wa-connect-banner" style="display:none;padding:12px 16px;border-radius:8px;margin-bottom:14px;font-size:.82rem;text-align:center;font-weight:600"></div>
      <div class="qr-wrap" id="qr-wrap">
        ${status === 'connected'
          ? '<p style="color:var(--green);font-size:.85rem">✅ Bot sudah terhubung, tidak perlu scan QR.</p>'
          : '<div class="qr-spinner" id="qr-spinner"></div><p style="color:var(--muted);font-size:.78rem;text-align:center;margin-top:8px">Memuat QR Code...</p>'}
      </div>
      <p class="qr-note" style="margin-top:12px">Buka WhatsApp → Perangkat Tertaut → Tautkan Perangkat → Scan QR</p>
      <p id="qr-poll-status" style="font-size:.68rem;color:var(--muted);text-align:center;margin-top:6px;display:none"></p>
      <div class="btn-row">
        <button class="btn btn-primary" onclick="loadQR()" id="btn-load-qr" ${status === 'connected' ? 'disabled' : ''}>↻ Muat Ulang QR</button>
        <button class="btn btn-danger" onclick="logoutWA()" ${status !== 'connected' ? 'disabled' : ''} id="btn-logout">Logout Bot</button>
      </div>
    </div>
  </div>

  <!-- ═══════════════════════════════ GROQ ═══════════════════════════════ -->
  <div class="section" id="sec-groq">
    <p class="section-title">Konfigurasi Groq AI</p>
    <div id="alert-groq" class="alert"></div>
    <div class="config-card">
      <h3>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/></svg>
        API Key Groq
      </h3>
      <div class="field">
        <label>GROQ_API_KEY</label>
        <div class="pass-wrap">
          <input type="password" id="groq-key" value="${envData.GROQ_API_KEY || ''}" placeholder="gsk_..."/>
          <button class="eye-btn" onclick="togglePass('groq-key',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
        </div>
        <div class="hint">Dapatkan API key di <a href="https://console.groq.com" target="_blank">console.groq.com</a></div>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" onclick="saveConfig({GROQ_API_KEY:v('groq-key')},'alert-groq')">Simpan</button>
      </div>
    </div>
  </div>

  <!-- ══════════════════════════ PAYMENT GATEWAY ══════════════════════════ -->
  <div class="section" id="sec-midtrans">
    <p class="section-title">Payment Gateway</p>
    <div id="alert-midtrans" class="alert"></div>

    <!-- Pilih Provider -->
    <div class="config-card">
      <h3>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
        Provider Aktif
      </h3>
      <div class="field">
        <label>PAYMENT_GATEWAY_ACTIVE</label>
        <select id="pg-active" onchange="onPgChange(this.value)" style="font-size:.83rem;">
          <option value="manual"   ${(envData.PAYMENT_GATEWAY_ACTIVE||'manual')==='manual'   ? 'selected':''}>💳 Manual (Rekening / E-Wallet)</option>
          <option value="midtrans" ${(envData.PAYMENT_GATEWAY_ACTIVE||'')==='midtrans' ? 'selected':''}>🏦 Midtrans</option>
          <option value="tripay"   ${(envData.PAYMENT_GATEWAY_ACTIVE||'')==='tripay'   ? 'selected':''}>🔷 Tripay</option>
          <option value="xendit"   ${(envData.PAYMENT_GATEWAY_ACTIVE||'')==='xendit'   ? 'selected':''}>⚡ Xendit</option>
          <option value="doku"     ${(envData.PAYMENT_GATEWAY_ACTIVE||'')==='doku'     ? 'selected':''}>🟣 Doku</option>
          <option value="duitku"   ${(envData.PAYMENT_GATEWAY_ACTIVE||'')==='duitku'   ? 'selected':''}>🟢 Duitku</option>
          <option value="ipaymu"   ${(envData.PAYMENT_GATEWAY_ACTIVE||'')==='ipaymu'   ? 'selected':''}>🔵 iPaymu</option>
          <option value="superpay" ${(envData.PAYMENT_GATEWAY_ACTIVE||'')==='superpay' ? 'selected':''}>🟠 SuperPay</option>
        </select>
        <div class="hint">Pilih payment gateway yang akan digunakan bot untuk membuat QRIS / link pembayaran otomatis. ⚠️ Perubahan memerlukan restart server.</div>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" onclick="saveConfig({PAYMENT_GATEWAY_ACTIVE:v('pg-active')},'alert-midtrans')">Simpan Provider</button>
      </div>
    </div>

    <!-- ── Panel: Manual ─────────────────────────────── -->
    <div class="pg-panel" id="pg-panel-manual" style="display:none;">
      <div class="config-card">
        <h3>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20"/></svg>
          Rekening / E-Wallet (Pembayaran Manual)
        </h3>
        <p style="font-size:.75rem;color:var(--muted);margin-bottom:14px">Data ini dikirim ke pelanggan via WhatsApp saat mereka cek tagihan.</p>
        <div class="field">
          <label>Atas Nama</label>
          <input type="text" id="pay-nama" value="${envData.PAYMENT_NAMA || CONFIG.PAYMENT_MANUAL.NAMA_PEMILIK}" placeholder="Nama pemilik rekening"/>
        </div>
        <div class="field-row">
          <div class="field">
            <label>BCA</label>
            <input type="text" id="pay-bca" value="${envData.PAYMENT_BCA || CONFIG.PAYMENT_MANUAL.BCA}" placeholder="No. rekening BCA"/>
          </div>
          <div class="field">
            <label>DANA</label>
            <input type="text" id="pay-dana" value="${envData.PAYMENT_DANA || CONFIG.PAYMENT_MANUAL.DANA}" placeholder="No. DANA"/>
          </div>
        </div>
        <div class="field">
          <label>GoPay</label>
          <input type="text" id="pay-gopay" value="${envData.PAYMENT_GOPAY || CONFIG.PAYMENT_MANUAL.GOPAY}" placeholder="No. GoPay"/>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveConfig({PAYMENT_NAMA:v('pay-nama'),PAYMENT_BCA:v('pay-bca'),PAYMENT_DANA:v('pay-dana'),PAYMENT_GOPAY:v('pay-gopay')},'alert-midtrans')">Simpan</button>
        </div>
      </div>
    </div>

    <!-- ── Panel: Midtrans ───────────────────────────── -->
    <div class="pg-panel" id="pg-panel-midtrans" style="display:none;">
      <div class="config-card">
        <h3>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
          Midtrans — Server Key & Mode
        </h3>
        <div class="hint" style="margin-bottom:12px;">Dokumentasi: <a href="https://dashboard.midtrans.com" target="_blank" style="color:var(--sky)">dashboard.midtrans.com</a></div>
        <div class="field">
          <label>MIDTRANS_SERVER_KEY</label>
          <div class="pass-wrap">
            <input type="password" id="mt-key" value="${envData.MIDTRANS_SERVER_KEY || ''}" placeholder="SB-Mid-server-... atau Mid-server-..."/>
            <button class="eye-btn" onclick="togglePass('mt-key',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="mt-prod">
            <option value="false" ${!CONFIG.MIDTRANS.IS_PRODUCTION ? 'selected' : ''}>Sandbox (Testing)</option>
            <option value="true"  ${CONFIG.MIDTRANS.IS_PRODUCTION  ? 'selected' : ''}>Production (Live)</option>
          </select>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveConfig({MIDTRANS_SERVER_KEY:v('mt-key'),MIDTRANS_IS_PRODUCTION:v('mt-prod')},'alert-midtrans')">Simpan</button>
        </div>
      </div>
    </div>

    <!-- ── Panel: Tripay ─────────────────────────────── -->
    <div class="pg-panel" id="pg-panel-tripay" style="display:none;">
      <div class="config-card">
        <h3>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
          Tripay — API Keys
        </h3>
        <div class="hint" style="margin-bottom:12px;">Dokumentasi: <a href="https://tripay.co.id/developer" target="_blank" style="color:var(--sky)">tripay.co.id/developer</a></div>
        <div class="field">
          <label>TRIPAY_API_KEY</label>
          <div class="pass-wrap">
            <input type="password" id="tp-api-key" value="${envData.TRIPAY_API_KEY || ''}" placeholder="API Key dari dashboard Tripay"/>
            <button class="eye-btn" onclick="togglePass('tp-api-key',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
        <div class="field">
          <label>TRIPAY_PRIVATE_KEY</label>
          <div class="pass-wrap">
            <input type="password" id="tp-private-key" value="${envData.TRIPAY_PRIVATE_KEY || ''}" placeholder="Private Key dari dashboard Tripay"/>
            <button class="eye-btn" onclick="togglePass('tp-private-key',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
        <div class="field">
          <label>TRIPAY_MERCHANT_CODE</label>
          <input type="text" id="tp-merchant" value="${envData.TRIPAY_MERCHANT_CODE || ''}" placeholder="Kode merchant (contoh: T12345)"/>
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="tp-prod">
            <option value="false" ${(envData.TRIPAY_IS_PRODUCTION||'false')==='false' ? 'selected':''}>Sandbox (Testing)</option>
            <option value="true"  ${(envData.TRIPAY_IS_PRODUCTION||'')==='true'       ? 'selected':''}>Production (Live)</option>
          </select>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveConfig({TRIPAY_API_KEY:v('tp-api-key'),TRIPAY_PRIVATE_KEY:v('tp-private-key'),TRIPAY_MERCHANT_CODE:v('tp-merchant'),TRIPAY_IS_PRODUCTION:v('tp-prod')},'alert-midtrans')">Simpan</button>
        </div>
      </div>
    </div>

    <!-- ── Panel: Xendit ─────────────────────────────── -->
    <div class="pg-panel" id="pg-panel-xendit" style="display:none;">
      <div class="config-card">
        <h3>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
          Xendit — Secret Key
        </h3>
        <div class="hint" style="margin-bottom:12px;">Dokumentasi: <a href="https://dashboard.xendit.co/settings/developers" target="_blank" style="color:var(--sky)">dashboard.xendit.co</a></div>
        <div class="field">
          <label>XENDIT_SECRET_KEY</label>
          <div class="pass-wrap">
            <input type="password" id="xd-key" value="${envData.XENDIT_SECRET_KEY || ''}" placeholder="xnd_production_... atau xnd_development_..."/>
            <button class="eye-btn" onclick="togglePass('xd-key',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="xd-prod">
            <option value="false" ${(envData.XENDIT_IS_PRODUCTION||'false')==='false' ? 'selected':''}>Development (Testing)</option>
            <option value="true"  ${(envData.XENDIT_IS_PRODUCTION||'')==='true'       ? 'selected':''}>Production (Live)</option>
          </select>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveConfig({XENDIT_SECRET_KEY:v('xd-key'),XENDIT_IS_PRODUCTION:v('xd-prod')},'alert-midtrans')">Simpan</button>
        </div>
      </div>
    </div>

    <!-- ── Panel: Doku ───────────────────────────────── -->
    <div class="pg-panel" id="pg-panel-doku" style="display:none;">
      <div class="config-card">
        <h3>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
          Doku — Client ID & Secret Key
        </h3>
        <div class="hint" style="margin-bottom:12px;">Dokumentasi: <a href="https://developers.doku.com" target="_blank" style="color:var(--sky)">developers.doku.com</a></div>
        <div class="field">
          <label>DOKU_CLIENT_ID</label>
          <input type="text" id="dk-client-id" value="${envData.DOKU_CLIENT_ID || ''}" placeholder="Client ID dari portal Doku"/>
        </div>
        <div class="field">
          <label>DOKU_SECRET_KEY</label>
          <div class="pass-wrap">
            <input type="password" id="dk-secret" value="${envData.DOKU_SECRET_KEY || ''}" placeholder="Secret Key dari portal Doku"/>
            <button class="eye-btn" onclick="togglePass('dk-secret',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="dk-prod">
            <option value="false" ${(envData.DOKU_IS_PRODUCTION||'false')==='false' ? 'selected':''}>Sandbox (Testing)</option>
            <option value="true"  ${(envData.DOKU_IS_PRODUCTION||'')==='true'       ? 'selected':''}>Production (Live)</option>
          </select>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveConfig({DOKU_CLIENT_ID:v('dk-client-id'),DOKU_SECRET_KEY:v('dk-secret'),DOKU_IS_PRODUCTION:v('dk-prod')},'alert-midtrans')">Simpan</button>
        </div>
      </div>
    </div>

    <!-- ── Panel: Duitku ─────────────────────────────── -->
    <div class="pg-panel" id="pg-panel-duitku" style="display:none;">
      <div class="config-card">
        <h3>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
          Duitku — Merchant Code & API Key
        </h3>
        <div class="hint" style="margin-bottom:12px;">Dokumentasi: <a href="https://docs.duitku.com" target="_blank" style="color:var(--sky)">docs.duitku.com</a></div>
        <div class="field">
          <label>DUITKU_MERCHANT_CODE</label>
          <input type="text" id="du-merchant" value="${envData.DUITKU_MERCHANT_CODE || ''}" placeholder="Merchant Code (contoh: D1234)"/>
        </div>
        <div class="field">
          <label>DUITKU_API_KEY</label>
          <div class="pass-wrap">
            <input type="password" id="du-api-key" value="${envData.DUITKU_API_KEY || ''}" placeholder="API Key dari dashboard Duitku"/>
            <button class="eye-btn" onclick="togglePass('du-api-key',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="du-prod">
            <option value="false" ${(envData.DUITKU_IS_PRODUCTION||'false')==='false' ? 'selected':''}>Sandbox (Testing)</option>
            <option value="true"  ${(envData.DUITKU_IS_PRODUCTION||'')==='true'       ? 'selected':''}>Production (Live)</option>
          </select>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveConfig({DUITKU_MERCHANT_CODE:v('du-merchant'),DUITKU_API_KEY:v('du-api-key'),DUITKU_IS_PRODUCTION:v('du-prod')},'alert-midtrans')">Simpan</button>
        </div>
      </div>
    </div>

    <!-- ── Panel: iPaymu ────────────────────────────── -->
    <div class="pg-panel" id="pg-panel-ipaymu" style="display:none;">
      <div class="config-card">
        <h3>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
          iPaymu — VA & API Key
        </h3>
        <div class="hint" style="margin-bottom:12px;">Dokumentasi: <a href="https://ipaymu.com/api" target="_blank" style="color:var(--sky)">ipaymu.com/api</a></div>
        <div class="field">
          <label>IPAYMU_VA</label>
          <input type="text" id="ip-va" value="${envData.IPAYMU_VA || ''}" placeholder="Virtual Account iPaymu (contoh: 0000007xxxxxx)"/>
          <div class="hint">VA (Virtual Account) diperoleh dari dashboard iPaymu saat registrasi merchant.</div>
        </div>
        <div class="field">
          <label>IPAYMU_API_KEY</label>
          <div class="pass-wrap">
            <input type="password" id="ip-api-key" value="${envData.IPAYMU_API_KEY || ''}" placeholder="API Key dari dashboard iPaymu"/>
            <button class="eye-btn" onclick="togglePass('ip-api-key',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="ip-prod">
            <option value="false" ${(envData.IPAYMU_IS_PRODUCTION||'false')==='false' ? 'selected':''}>Sandbox (Testing)</option>
            <option value="true"  ${(envData.IPAYMU_IS_PRODUCTION||'')==='true'       ? 'selected':''}>Production (Live)</option>
          </select>
          <div class="hint">Sandbox: <code>sandbox.ipaymu.com</code> · Production: <code>my.ipaymu.com</code></div>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveConfig({IPAYMU_VA:v('ip-va'),IPAYMU_API_KEY:v('ip-api-key'),IPAYMU_IS_PRODUCTION:v('ip-prod')},'alert-midtrans')">Simpan</button>
        </div>
      </div>
    </div>

    <!-- ── Panel: SuperPay ───────────────────────────── -->
    <div class="pg-panel" id="pg-panel-superpay" style="display:none;">
      <div class="config-card">
        <h3>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
          SuperPay — Merchant ID & Secret Key
        </h3>
        <div class="hint" style="margin-bottom:12px;">Dokumentasi: <a href="https://superpay.id/developer" target="_blank" style="color:var(--sky)">superpay.id/developer</a></div>
        <div class="field">
          <label>SUPERPAY_MERCHANT_ID</label>
          <input type="text" id="sp-merchant-id" value="${envData.SUPERPAY_MERCHANT_ID || ''}" placeholder="Merchant ID dari dashboard SuperPay"/>
        </div>
        <div class="field">
          <label>SUPERPAY_SECRET_KEY</label>
          <div class="pass-wrap">
            <input type="password" id="sp-secret" value="${envData.SUPERPAY_SECRET_KEY || ''}" placeholder="Secret Key dari dashboard SuperPay"/>
            <button class="eye-btn" onclick="togglePass('sp-secret',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="sp-prod">
            <option value="false" ${(envData.SUPERPAY_IS_PRODUCTION||'false')==='false' ? 'selected':''}>Sandbox (Testing)</option>
            <option value="true"  ${(envData.SUPERPAY_IS_PRODUCTION||'')==='true'       ? 'selected':''}>Production (Live)</option>
          </select>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" onclick="saveConfig({SUPERPAY_MERCHANT_ID:v('sp-merchant-id'),SUPERPAY_SECRET_KEY:v('sp-secret'),SUPERPAY_IS_PRODUCTION:v('sp-prod')},'alert-midtrans')">Simpan</button>
        </div>
      </div>
    </div>

  </div>

  <!-- ═══════════════════════════════ GAS ════════════════════════════════ -->
  <div class="section" id="sec-gas">
    <p class="section-title">Google Apps Script</p>
    <div id="alert-gas" class="alert"></div>
    <div class="config-card">
      <h3>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
        URL Google Apps Script
      </h3>
      <div class="field">
        <label>GAS_URL</label>
        <input type="text" id="gas-url" value="${envData.GAS_URL || ''}" placeholder="https://script.google.com/macros/s/.../exec"/>
        <div class="hint">URL Web App dari Google Apps Script yang sudah di-deploy. Pastikan akses diset ke "Anyone".</div>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" onclick="saveConfig({GAS_URL:v('gas-url')},'alert-gas')">Simpan</button>
        <button class="btn btn-ghost" onclick="testGAS()">Test Koneksi</button>
      </div>
    </div>
  </div>

  <!-- ═══════════════════════════════ MIKROTIK ════════════════════════════ -->
  <div class="section" id="sec-mikrotik">
    <p class="section-title">Konfigurasi MikroTik</p>
    <div id="alert-mikrotik" class="alert"></div>
    <div class="config-card">
      <h3>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>
        RouterOS Connection
      </h3>
      <div class="field">
        <label>MIKROTIK_HOST</label>
        <input type="text" id="mtk-host" value="${envData.MIKROTIK_HOST || ''}" placeholder="https://192.168.1.1:8728"/>
        <div class="hint">URL + port RouterOS API. Contoh: https://remote4.fazznet.co.id:11740</div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>MIKROTIK_USER</label>
          <input type="text" id="mtk-user" value="${envData.MIKROTIK_USER || ''}" placeholder="admin"/>
        </div>
        <div class="field">
          <label>MIKROTIK_PASS</label>
          <div class="pass-wrap">
            <input type="password" id="mtk-pass" value="${envData.MIKROTIK_PASS || ''}" placeholder="password"/>
            <button class="eye-btn" onclick="togglePass('mtk-pass',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
          </div>
        </div>
      </div>
      <div class="field">
        <label>MIKROTIK_SERVER_PROFILE</label>
        <input type="text" id="mtk-profile" value="${envData.MIKROTIK_SERVER_PROFILE || 'BRIDGE'}" placeholder="BRIDGE"/>
        <div class="hint">Nama profil server Hotspot di RouterOS.</div>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" onclick="saveConfig({MIKROTIK_HOST:v('mtk-host'),MIKROTIK_USER:v('mtk-user'),MIKROTIK_PASS:v('mtk-pass'),MIKROTIK_SERVER_PROFILE:v('mtk-profile')},'alert-mikrotik')">Simpan</button>
        <button class="btn btn-ghost" onclick="testMikrotik()" id="btn-test-mtk">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          Test Koneksi
        </button>
      </div>
      <!-- Mikrotik test result detail -->
      <div id="mtk-test-result" style="display:none;margin-top:12px;padding:12px;border-radius:8px;font-size:.78rem;font-family:monospace;background:rgba(0,0,0,.3);border:1px solid var(--border)"></div>
    </div>
  </div>

  <!-- ═══════════════════════════════ SERVER ═══════════════════════════════ -->
  <div class="section" id="sec-server">
    <p class="section-title">Server & API</p>
    <div id="alert-server" class="alert"></div>
    <div class="config-card">
      <h3>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 4.93a10 10 0 0 0 0 14.14"/></svg>
        Konfigurasi Server
      </h3>
      <div class="field-row">
        <div class="field">
          <label>PORT</label>
          <input type="number" id="srv-port" value="${envData.PORT || 3000}" placeholder="3000"/>
        </div>
        <div class="field">
          <label>ADMIN_PHONE</label>
          <input type="text" id="srv-admin" value="${envData.ADMIN_PHONE || ''}" placeholder="628xxx"/>
          <div class="hint">Nomor WA admin (format 628xxx)</div>
        </div>
      </div>
      <div class="field">
        <label>API_SECRET</label>
        <div class="pass-wrap">
          <input type="password" id="srv-secret" value="${envData.API_SECRET || ''}" placeholder="API secret key"/>
          <button class="eye-btn" onclick="togglePass('srv-secret',this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
        </div>
        <div class="hint">⚠️ Ubah API Secret akan membutuhkan restart server.</div>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" onclick="saveConfig({PORT:v('srv-port'),ADMIN_PHONE:v('srv-admin'),API_SECRET:v('srv-secret')},'alert-server')">Simpan</button>
      </div>
    </div>

    <div class="config-card">
      <h3>⚠️ Danger Zone</h3>
      <p style="font-size:.78rem;color:var(--muted);margin-bottom:14px">Tindakan berikut tidak dapat dibatalkan.</p>
      <div class="btn-row">
        <button class="btn btn-danger" onclick="deleteSession()">Hapus Sesi WA & Logout</button>
      </div>
    </div>
  </div>

  <div class="section" id="sec-logs">
    <p class="section-title">Log Sistem</p>

    <!-- Toolbar -->
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
      <select id="log-filter-level" onchange="loadLogs()" style="background:var(--panel2);border:1px solid var(--border);color:var(--text);padding:5px 10px;border-radius:6px;font-size:.78rem;cursor:pointer;">
        <option value="">Semua Level</option>
        <option value="info">ℹ Info</option>
        <option value="success">✅ Success</option>
        <option value="warn">⚠ Warning</option>
        <option value="error">❌ Error</option>
        <option value="debug">🔍 Debug</option>
      </select>
      <input id="log-filter-label" oninput="loadLogs()" placeholder="Filter label (MSG-HANDLER, GROQ…)" style="background:var(--panel2);border:1px solid var(--border);color:var(--text);padding:5px 10px;border-radius:6px;font-size:.78rem;flex:1;min-width:140px;" />
      <label style="display:flex;align-items:center;gap:5px;font-size:.78rem;color:var(--muted);cursor:pointer;white-space:nowrap;">
        <input type="checkbox" id="log-auto-refresh" checked onchange="toggleLogRefresh()" style="accent-color:var(--sky);"/>
        Auto-refresh 5s
      </label>
      <button onclick="loadLogs()" class="btn btn-primary" style="padding:5px 12px;font-size:.78rem;">⟳ Refresh</button>
      <button onclick="clearLogView()" class="btn" style="padding:5px 12px;font-size:.78rem;background:var(--panel2);border:1px solid var(--border);">🗑 Clear View</button>
    </div>

    <!-- Stats bar -->
    <div id="log-stats" style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:10px;font-size:.72rem;"></div>

    <!-- Log container -->
    <div id="log-container" style="
      background:#0d1117;
      border:1px solid var(--border);
      border-radius:8px;
      padding:12px;
      font-family:'Cascadia Code','Fira Code','Consolas',monospace;
      font-size:.75rem;
      line-height:1.7;
      max-height:62vh;
      overflow-y:auto;
      color:#c9d1d9;
    ">
      <div style="color:#555;text-align:center;padding:40px 0;">Klik Refresh atau tunggu auto-load…</div>
    </div>

    <div style="margin-top:8px;font-size:.7rem;color:var(--muted);text-align:right;" id="log-footer"></div>
  </div>

</main>
</div>

<script>
// ── CDN qrcode.js ──
(function(){
  var s=document.createElement('script');
  s.src='https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
  s.onload=function(){ if(document.getElementById('sec-whatsapp').classList.contains('active')) loadQR(); };
  document.head.appendChild(s);
})();

const API = window.location.origin;
const SECRET = '${envData.API_SECRET || ''}';

const v = id => document.getElementById(id).value.trim();

function showSection(name, el){
  document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n=>n.classList.remove('active'));
  document.getElementById('sec-'+name).classList.add('active');
  el.classList.add('active');
  document.getElementById('page-title').textContent = el.textContent.trim();
  if(name==='whatsapp') loadQR();
  if(name==='midtrans'){
    const sel = document.getElementById('pg-active');
    if(sel) onPgChange(sel.value);
  }
}

function showAlert(id, msg, type){
  const el = document.getElementById(id);
  el.textContent = msg;
  el.className = 'alert '+type+' show';
  setTimeout(()=>{ el.classList.remove('show'); }, 4000);
}

function togglePass(id, btn){
  const inp = document.getElementById(id);
  inp.type = inp.type==='password' ? 'text' : 'password';
}

async function saveConfig(data, alertId){
  try{
    const r = await fetch(API+'/admin/config', {
      method:'POST',
      headers:{'Content-Type':'application/json','X-Admin-Secret': SECRET},
      body: JSON.stringify(data)
    });
    const j = await r.json();
    if(j.success){
      showAlert(alertId, '✅ Konfigurasi disimpan. Beberapa perubahan memerlukan restart server.', 'success');
    } else {
      showAlert(alertId, '❌ Gagal menyimpan: '+j.error, 'error');
    }
  } catch(e){
    showAlert(alertId, '❌ Error: '+e.message, 'error');
  }
}

// ── QR auto-poll state ──
let _qrPollInterval = null;
let _qrPollTick = 0;

function stopQRPoll() {
  if (_qrPollInterval) { clearInterval(_qrPollInterval); _qrPollInterval = null; }
  const st = document.getElementById('qr-poll-status');
  if (st) st.style.display = 'none';
}

function startQRPoll() {
  stopQRPoll();
  _qrPollTick = 0;
  const pollEl = document.getElementById('qr-poll-status');
  if (pollEl) { pollEl.style.display = 'block'; pollEl.textContent = 'Menunggu scan QR...'; }
  _qrPollInterval = setInterval(async () => {
    _qrPollTick++;
    try {
      const r = await fetch(API+'/admin/wa/status', {headers:{'X-Admin-Secret':SECRET}});
      const j = await r.json();
      if (pollEl) pollEl.textContent = 'Cek status... ('+_qrPollTick+')';
      if (j.status === 'connected') {
        stopQRPoll();
        onWAConnected(j.number);
      }
    } catch(e) {}
    if (_qrPollTick >= 60) stopQRPoll(); // max 5 menit
  }, 5000);
}

function onWAConnected(number) {
  // Update banner
  const banner = document.getElementById('wa-connect-banner');
  if (banner) {
    banner.style.display = 'block';
    banner.style.background = 'rgba(34,197,94,.12)';
    banner.style.color = 'var(--green)';
    banner.style.border = '1px solid rgba(34,197,94,.3)';
    banner.textContent = '✅ WhatsApp berhasil terhubung!' + (number ? ' ('+number+')' : '');
  }
  // Update QR wrap
  document.getElementById('qr-wrap').innerHTML = '<p style="color:var(--green);font-size:.85rem;text-align:center;font-weight:600">✅ Bot sudah terhubung! Tidak perlu scan QR.</p>';
  // Update badge topbar
  updateWABadge('connected','Terhubung');
  // Update status pill di WA section
  const pill = document.getElementById('wa-status-pill');
  if (pill) { pill.className='pill g'; pill.innerHTML='<span class="dot"></span><span id="wa-status-text">Terhubung</span>'; }
  const numDisp = document.getElementById('wa-number-display');
  if (numDisp && number) numDisp.textContent = number;
  // Update buttons
  const btnLoad = document.getElementById('btn-load-qr');
  const btnOut  = document.getElementById('btn-logout');
  if (btnLoad) btnLoad.disabled = true;
  if (btnOut)  btnOut.disabled  = false;
}

async function loadQR(){
  const currentStatus = document.getElementById('wa-badge').classList.contains('on') ? 'connected' : 'unknown';
  // Cek status dulu ke server
  try {
    const sr = await fetch(API+'/admin/wa/status', {headers:{'X-Admin-Secret':SECRET}});
    const sj = await sr.json();
    if (sj.status === 'connected') {
      onWAConnected(sj.number);
      return;
    }
  } catch(e) {}

  stopQRPoll();
  document.getElementById('qr-wrap').innerHTML = '<div class="qr-spinner"></div><p style="color:var(--muted);font-size:.78rem;text-align:center;margin-top:8px">Memuat QR...</p>';
  const banner = document.getElementById('wa-connect-banner');
  if (banner) banner.style.display = 'none';

  try{
    const r = await fetch(API+'/admin/wa/qr', {headers:{'X-Admin-Secret':SECRET}});
    const j = await r.json();
    if(j.qr){
      document.getElementById('qr-wrap').innerHTML = '<div class="qr-box" id="qr-canvas"></div>';
      new QRCode(document.getElementById('qr-canvas'),{text:j.qr,width:220,height:220,colorDark:'#000',colorLight:'#fff',correctLevel:QRCode.CorrectLevel.M});
      // Mulai auto-poll setelah QR tampil
      startQRPoll();
    } else if(j.status==='connected'){
      onWAConnected(null);
    } else {
      document.getElementById('qr-wrap').innerHTML = '<p style="color:var(--amber);font-size:.8rem;text-align:center">⏳ QR belum tersedia. Bot sedang menghubungkan...<br><br><button class="btn btn-ghost" onclick="loadQR()" style="margin-top:8px">Coba Lagi</button></p>';
    }
  } catch(e){
    document.getElementById('qr-wrap').innerHTML = '<p style="color:var(--red);font-size:.78rem;text-align:center">❌ Gagal memuat QR. Periksa koneksi server.</p>';
  }
}

function updateWABadge(status, label){
  const b = document.getElementById('wa-badge');
  b.className = 'wa-badge '+(status==='connected'?'on':status==='connecting'?'connecting':'off');
  b.querySelector('.pulsedot').nextSibling.textContent = ' WA: '+label;
}

async function logoutWA(){
  if(!confirm('Yakin logout bot WhatsApp? Bot akan dimulai ulang dan meminta scan QR baru.')) return;
  try{
    const r = await fetch(API+'/admin/wa/logout',{method:'POST',headers:{'X-Admin-Secret':SECRET}});
    const j = await r.json();
    if(j.success){
      showAlert('alert-global', '✅ Bot logout. Koneksi WA dimulai ulang... QR akan muncul dalam beberapa detik.', 'success');
      // Pindah ke tab WhatsApp dan load QR setelah socket restart
      setTimeout(()=>{
        showSection('whatsapp', document.querySelector('.nav-item:nth-child(2)'));
        setTimeout(loadQR, 2000);
      }, 5000);
    } else {
      showAlert('alert-global', '❌ '+j.error, 'error');
    }
  } catch(e){ showAlert('alert-global','❌ Error: '+e.message,'error'); }
}

async function deleteSession(){
  if(!confirm('Hapus semua file sesi WA? Bot akan dimulai ulang dan meminta scan QR baru.')) return;
  try{
    const r = await fetch(API+'/admin/wa/delete-session',{method:'POST',headers:{'X-Admin-Secret':SECRET}});
    const j = await r.json();
    if(j.success){
      showAlert('alert-global', '✅ Sesi dihapus. Koneksi WA dimulai ulang... QR akan muncul dalam beberapa detik.', 'success');
      // Pindah ke tab WhatsApp dan load QR setelah 4 detik (cukup waktu untuk restart socket)
      setTimeout(()=>{
        showSection('whatsapp', document.querySelector('.nav-item:nth-child(2)'));
        setTimeout(loadQR, 2000);
      }, 4000);
    } else {
      showAlert('alert-global', '❌ '+j.error, 'error');
    }
  } catch(e){ showAlert('alert-global','❌ Error: '+e.message,'error'); }
}

async function testGAS(){
  const url = v('gas-url');
  if(!url){ showAlert('alert-gas','⚠️ Masukkan URL terlebih dahulu.','error'); return; }
  showAlert('alert-gas','⏳ Menguji koneksi...','success');
  try{
    const r = await fetch(API+'/admin/test/gas',{method:'POST',headers:{'Content-Type':'application/json','X-Admin-Secret':SECRET},body:JSON.stringify({url})});
    const j = await r.json();
    showAlert('alert-gas', j.success?'✅ Koneksi GAS berhasil!':'❌ Gagal: '+j.error, j.success?'success':'error');
  } catch(e){ showAlert('alert-gas','❌ Error: '+e.message,'error'); }
}

// Auto-poll WA status setiap 5 detik (topbar badge)
setInterval(async ()=>{
  try{
    const r = await fetch(API+'/admin/wa/status',{headers:{'X-Admin-Secret':SECRET}});
    const j = await r.json();
    const badge = document.getElementById('wa-badge');
    const st = j.status;
    badge.className = 'wa-badge '+(st==='connected'?'on':st==='connecting'?'connecting':'off');
    badge.innerHTML = '<span class="pulsedot"></span> WA: '+(st==='connected'?'Terhubung':st==='connecting'?'Menghubungkan...':'Terputus');
  } catch{}
}, 5000);

// ── Test Koneksi MikroTik ──
async function testMikrotik(){
  const btn = document.getElementById('btn-test-mtk');
  const resultEl = document.getElementById('mtk-test-result');
  const host = v('mtk-host');
  const user = v('mtk-user');
  const pass = document.getElementById('mtk-pass').value.trim();

  if(!host){ showAlert('alert-mikrotik','⚠️ Isi Host MikroTik terlebih dahulu.','error'); return; }

  btn.disabled = true;
  btn.textContent = '⏳ Testing...';
  resultEl.style.display = 'none';

  try {
    const r = await fetch(API+'/admin/test/mikrotik', {
      method: 'POST',
      headers: {'Content-Type':'application/json','X-Admin-Secret':SECRET},
      body: JSON.stringify({ host, user, pass })
    });
    const j = await r.json();
    resultEl.style.display = 'block';
    if(j.success){
      resultEl.style.background = 'rgba(34,197,94,.08)';
      resultEl.style.borderColor = 'rgba(34,197,94,.3)';
      resultEl.style.color = 'var(--green)';
      var NL = String.fromCharCode(10);
      var detail = '✅ Koneksi berhasil!';
      if(j.identity) detail += NL + 'Router   : ' + j.identity;
      if(j.version)  detail += NL + 'RouterOS : ' + j.version;
      if(j.board)    detail += NL + 'Board    : ' + j.board;
      resultEl.textContent = detail;
      showAlert('alert-mikrotik', '✅ MikroTik terhubung!', 'success');
    } else {
      resultEl.style.background = 'rgba(239,68,68,.08)';
      resultEl.style.borderColor = 'rgba(239,68,68,.3)';
      resultEl.style.color = 'var(--red)';
      resultEl.textContent = '❌ Gagal: ' + (j.error || 'Unknown error');
      showAlert('alert-mikrotik', '❌ Koneksi gagal: ' + (j.error || 'cek detail di bawah'), 'error');
    }
  } catch(e) {
    resultEl.style.display = 'block';
    resultEl.textContent = '❌ Error: ' + e.message;
    showAlert('alert-mikrotik', '❌ Error: ' + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg> Test Koneksi';
  }
}

// ============================================================
// PAYMENT GATEWAY — Panel switcher
// ============================================================
const PG_PANELS = ['manual','midtrans','tripay','xendit','doku','duitku','ipaymu','superpay'];

function onPgChange(val) {
  PG_PANELS.forEach(p => {
    const el = document.getElementById('pg-panel-' + p);
    if (el) el.style.display = (p === val) ? 'block' : 'none';
  });
}

// Init: jalankan langsung (script berada setelah DOM)
(function() {
  const sel = document.getElementById('pg-active');
  if (sel) onPgChange(sel.value);
})();

// ============================================================
// LOG VIEWER
// ============================================================
let _logRefreshTimer = null;

function toggleLogRefresh() {
  const checked = document.getElementById('log-auto-refresh').checked;
  if (checked) {
    _logRefreshTimer = setInterval(loadLogs, 5000);
  } else {
    clearInterval(_logRefreshTimer);
    _logRefreshTimer = null;
  }
}

function clearLogView() {
  document.getElementById('log-container').innerHTML =
    '<div style="color:#555;text-align:center;padding:40px 0;">Log view dibersihkan. Klik Refresh untuk muat ulang.</div>';
  document.getElementById('log-stats').innerHTML = '';
  document.getElementById('log-footer').textContent = '';
}

async function loadLogs() {
  const level = document.getElementById('log-filter-level')?.value || '';
  const label = document.getElementById('log-filter-label')?.value?.trim() || '';
  const container = document.getElementById('log-container');
  if (!container) return;

  try {
    const params = new URLSearchParams({ limit: 300 });
    if (level) params.set('level', level);
    if (label) params.set('label', label);

    const r = await fetch(API + '/admin/logs?' + params.toString(), {
      headers: { 'X-Admin-Secret': SECRET }
    });
    const j = await r.json();
    if (!j.success) { container.innerHTML = '<div style="color:#f85149;padding:20px;">Gagal memuat log: ' + (j.error || 'Unknown') + '</div>'; return; }

    const logs = j.logs;

    // Stats
    const counts = { info:0, success:0, warn:0, error:0, debug:0 };
    logs.forEach(l => { if (counts[l.level] !== undefined) counts[l.level]++; });
    const statsEl = document.getElementById('log-stats');
    if (statsEl) statsEl.innerHTML =
      badge('ℹ Info', counts.info, '#58a6ff') +
      badge('✅ OK', counts.success, '#3fb950') +
      badge('⚠ Warn', counts.warn, '#d29922') +
      badge('❌ Error', counts.error, '#f85149') +
      (counts.debug > 0 ? badge('🔍 Debug', counts.debug, '#bc8cff') : '');

    // Render
    const wasAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 60;

    if (logs.length === 0) {
      container.innerHTML = '<div style="color:#555;text-align:center;padding:40px 0;">Tidak ada log yang cocok dengan filter.</div>';
    } else {
      container.innerHTML = logs.map(renderLogEntry).join('');
    }

    // Auto-scroll ke bawah jika sebelumnya sudah di bawah
    if (wasAtBottom) container.scrollTop = container.scrollHeight;

    const footer = document.getElementById('log-footer');
    if (footer) footer.textContent = logs.length + ' entri' + (level || label ? ' (filter aktif)' : '') + ' · terakhir dimuat ' + new Date().toLocaleTimeString('id-ID');

  } catch(e) {
    container.innerHTML = '<div style="color:#f85149;padding:20px;">Error: ' + e.message + '</div>';
  }
}

function badge(label, count, color) {
  return '<span style="background:' + color + '18;color:' + color + ';border:1px solid ' + color + '44;border-radius:4px;padding:2px 8px;">' + label + ' <b>' + count + '</b></span>';
}

function renderLogEntry(log) {
  const cfg = levelConfig(log.level);
  const ts = new Date(log.ts).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day:'2-digit', month:'2-digit', year:'numeric',
    hour:'2-digit', minute:'2-digit', second:'2-digit'
  });

  const labelStr = ('[' + log.label + ']').padEnd(18);
  const extraHtml = log.extra
    ? '<div style="margin-left:2ch;color:#8b949e;font-size:.72rem;word-break:break-all;margin-top:1px;">' + escHtml(log.extra) + '</div>'
    : '';

  return (
    '<div style="border-left:3px solid ' + cfg.border + ';padding:4px 4px 4px 10px;margin-bottom:2px;border-radius:0 4px 4px 0;background:' + cfg.bg + ';">' +
    '<span style="color:#484f58;">' + escHtml(ts) + '</span>  ' +
    '<span style="color:#79c0ff;font-weight:600;">' + escHtml(labelStr) + '</span>  ' +
    '<span style="color:' + cfg.color + ';">' + cfg.icon + '</span>  ' +
    '<span style="color:' + cfg.msgColor + ';">' + escHtml(log.msg) + '</span>' +
    extraHtml +
    '</div>'
  );
}

function levelConfig(level) {
  switch(level) {
    case 'success': return { icon:'✅', color:'#3fb950', msgColor:'#aff', border:'#3fb95066', bg:'rgba(63,185,80,.04)' };
    case 'warn':    return { icon:'⚠ ', color:'#d29922', msgColor:'#ffd', border:'#d2992266', bg:'rgba(210,153,34,.06)' };
    case 'error':   return { icon:'❌', color:'#f85149', msgColor:'#fcc', border:'#f8514966', bg:'rgba(248,81,73,.07)' };
    case 'debug':   return { icon:'🔍', color:'#bc8cff', msgColor:'#ddd', border:'#bc8cff44', bg:'rgba(188,140,255,.03)' };
    default:        return { icon:'ℹ ', color:'#58a6ff', msgColor:'#c9d1d9', border:'#58a6ff44', bg:'transparent' };
  }
}

function escHtml(str) {
  return String(str||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// Mulai auto-refresh saat halaman load
if (document.getElementById('log-auto-refresh')?.checked) {
  _logRefreshTimer = setInterval(loadLogs, 5000);
}
</script>
</body>
</html>`;
};

module.exports = { render };
