'use strict';

// The per-project LSP state file: written by lsp-usage-tracker.js, read by the Read gate and the
// Bash grep guard, cleared by lsp-session-reset.js. Keyed by the session's cwd from the hook
// input: the hook process cwd can differ (a `cd` inside the session, a worktree), and the four
// hooks once hashed different directories.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stateDir, writePrivate } = require('./state');

const EXPIRY_MS = 24 * 60 * 60 * 1000;

function flagPath(data) {
  const cwd = String((data && data.cwd) || process.cwd());
  const hash = crypto.createHash('md5').update(cwd).digest('hex').slice(0, 12);
  return path.join(stateDir(''), `lsp-ready-${hash}`);
}

function readFlag(data) {
  try {
    const flag = JSON.parse(fs.readFileSync(flagPath(data), 'utf8'));
    return Date.now() - (flag.timestamp || 0) > EXPIRY_MS ? null : flag;
  } catch { return null; }
}

function writeFlag(data, flag) {
  writePrivate(flagPath(data), JSON.stringify({ ...flag, timestamp: Date.now() }));
}

function clearFlag(data) {
  try { fs.unlinkSync(flagPath(data)); } catch { /* nothing to clear */ }
}

function emptyFlag(data) {
  return { cwd: String((data && data.cwd) || process.cwd()), warmup_done: false, nav_count: 0, read_count: 0, read_files: [] };
}

const lspReady = (data) => {
  const flag = readFlag(data);
  return Boolean(flag && (flag.warmup_done || flag.tools_loaded));
};

module.exports = { flagPath, readFlag, writeFlag, clearFlag, emptyFlag, lspReady };
