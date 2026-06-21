// utils/envManager.js — Baca dan tulis file .env secara aman
'use strict';

const fs   = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '../.env');

/**
 * Baca .env dan kembalikan sebagai object key-value.
 * Baris komentar (#) dan baris kosong dilewati.
 */
const readEnv = () => {
  if (!fs.existsSync(ENV_PATH)) return {};
  const lines = fs.readFileSync(ENV_PATH, 'utf8').split('\n');
  const result = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx < 0) continue;
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim();
    result[key] = val;
  }
  return result;
};

/**
 * Update nilai key tertentu di .env tanpa merusak baris lain.
 * Jika key belum ada, tambahkan di akhir file.
 * @param {object} updates - { KEY: 'value', ... }
 */
const writeEnv = (updates) => {
  let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  const lines  = content.split('\n');
  const touched = new Set();

  const newLines = lines.map(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const idx = trimmed.indexOf('=');
    if (idx < 0) return line;
    const key = trimmed.slice(0, idx).trim();
    if (key in updates) {
      touched.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  // Tambahkan key baru yang belum ada
  for (const [key, val] of Object.entries(updates)) {
    if (!touched.has(key)) {
      newLines.push(`${key}=${val}`);
    }
  }

  fs.writeFileSync(ENV_PATH, newLines.join('\n'), 'utf8');
};

module.exports = { readEnv, writeEnv };
