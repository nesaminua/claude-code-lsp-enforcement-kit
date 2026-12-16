'use strict';

// The per-project LSP state file: written by lsp-usage-tracker.js, read by the Read gate and the
// Bash grep guard, cleared by lsp-session-reset.js. Keyed by CLAUDE_PROJECT_DIR, the project root
// that stays put for the whole session; the input `cwd` follows every `cd`, so a `cd src` used to
// lose the state. The input cwd is the fallback when the variable is unset.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stateDir, writePrivate } = require('./state');

const EXPIRY_MS = 24 * 60 * 60 * 1000;

const projectDir = (data) => String(process.env.CLAUDE_PROJECT_DIR || (data && data.cwd) || process.cwd());

function flagPath(data) {
  const cwd = projectDir(data);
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
  return { cwd: projectDir(data), warmup_done: false, nav_count: 0, read_count: 0, read_files: [] };
}

const lspReady = (data) => {
  const flag = readFlag(data);
  return Boolean(flag && (flag.warmup_done || flag.tools_loaded));
};

module.exports = { flagPath, readFlag, writeFlag, clearFlag, emptyFlag, lspReady };
