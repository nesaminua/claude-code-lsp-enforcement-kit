'use strict';

// Shared by big-read-guard.js (Read tool) and bash-big-read-guard.js (cat/head/sed -n): a text
// file over MAX_LINES read whole is refused once per file, channel and session scope, with the
// way to find the part. The repeat passes, so a file really needed whole costs one extra call.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stateDir, writePrivate } = require('./state');
const { claudeDir } = require('./claude-dir');

const MAX_LINES = 300;
const SCAN_BYTES = 4 * 1024 * 1024;
const CHUNK = 64 * 1024;

// Regular files only (a FIFO or device would block or never end), and at most SCAN_BYTES read:
// a 400 MB log used to cost 1 GB of memory. `partial` = the count stopped at the byte cap.
function lineCount(file) {
  let fd;
  try {
    if (!fs.statSync(file).isFile()) return { lines: 0, partial: false };
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(CHUNK);
    let lines = 0, total = 0, last = 10, n;
    while (total < SCAN_BYTES && (n = fs.readSync(fd, buf, 0, CHUNK, null)) > 0) {
      for (let i = 0; i < n; i++) if (buf[i] === 10) lines++;
      last = buf[n - 1];
      total += n;
    }
    const partial = total >= SCAN_BYTES && fs.fstatSync(fd).size > total;
    return { lines: lines + (last !== 10 && total > 0 ? 1 : 0), partial };
  } catch { return { lines: 0, partial: false }; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// A tool output Claude Code saved because it was too large for the context
// (<config>/projects/<project>/<session>/tool-results/<id>.txt): Claude Code itself tells the model to
// read it, so a refusal only costs a turn before the same read.
function isToolOutput(file) {
  const rel = path.relative(path.join(claudeDir(), 'projects'), file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return rel.split(path.sep).includes('tool-results');
}

// True the first time this scope asks for this file on this channel; the marker lets the repeat through.
function firstAsk(channel, scope, file) {
  const key = crypto.createHash('sha1').update(`${channel}\0${scope}\0${file}`).digest('hex').slice(0, 16);
  const marker = path.join(stateDir('big-read-guard'), key);
  if (fs.existsSync(marker)) return false;
  writePrivate(marker, '1');
  return true;
}

// Single quotes, so a file named `$(...)` stays a name in a command the model may copy.
const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

function howToFind(file) {
  if (/\.mdx?$/i.test(file)) return `Find the heading first: grep -n '^#' ${shellQuote(file)}\n`;
  return `Find the part first: grep -n '<symbol or text>' ${shellQuote(file)}, or, for a code symbol, an LSP symbol search.\n`;
}

const describe = ({ lines, partial }) =>
  partial ? `over ${lines} lines (only the first 4 MB counted)` : `${lines} lines (~${Math.round(lines * 12 / 1000)}k tokens)`;

module.exports = { MAX_LINES, lineCount, firstAsk, howToFind, describe, shellQuote, isToolOutput };
