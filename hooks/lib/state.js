'use strict';

// Hook state lives under ~/.claude/state/<area> (or $CLAUDE_CONFIG_DIR/state/<area>), private to the user (0700 dirs, 0600 files).
// os.tmpdir() is /tmp on Linux, readable by other local users, and these files hold the paths
// of everything the session read. lsp-session-reset.js prunes old files at session start.

const fs = require('fs');
const path = require('path');
const { claudeDir } = require('./claude-dir');

const DAY_MS = 24 * 60 * 60 * 1000;

function stateDir(area) {
  const dir = path.join(claudeDir(), 'state', area);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

const safeName = (s) => String(s).replace(/[^\w.-]/g, '_');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; }
}

function writePrivate(file, text) {
  fs.writeFileSync(file, text, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function prune(area, maxAgeMs = DAY_MS) {
  const dir = path.join(claudeDir(), 'state', area);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  const cutoff = Date.now() - maxAgeMs;
  for (const name of names) {
    const file = path.join(dir, name);
    try { if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file); } catch { /* raced with another session */ }
  }
}

module.exports = { DAY_MS, stateDir, safeName, readJson, writePrivate, prune };
