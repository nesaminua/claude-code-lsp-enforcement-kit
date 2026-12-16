'use strict';

// Shared by big-read-guard.js (Read tool) and bash-big-read-guard.js (cat/head/sed -n): a text
// file over MAX_LINES read whole is refused once per file, channel and session, with the way to
// find the part. The repeat passes, so a file that is really needed whole costs one extra call.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const MAX_LINES = 300;

function lineCount(file) {
  const text = fs.readFileSync(file, 'utf8');
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

function stateDir() {
  return process.env.BIG_READ_GUARD_STATE || path.join(os.homedir(), '.claude', 'state', 'big-read-guard');
}

// True the first time this session asks for this file on this channel; the marker lets the repeat through.
function firstAsk(channel, sessionId, file) {
  const key = crypto.createHash('sha1').update(`${channel}\0${sessionId}\0${file}`).digest('hex').slice(0, 16);
  const marker = path.join(stateDir(), key);
  if (fs.existsSync(marker)) return false;
  fs.mkdirSync(stateDir(), { recursive: true });
  fs.writeFileSync(marker, '1');
  return true;
}

function howToFind(file) {
  if (/\.mdx?$/i.test(file)) return `Find the heading first: grep -n '^#' ${file}\n`;
  return `Find the part first: grep -n '<symbol or text>' ${file}, or LSP find_workspace_symbols / find_definition for a symbol.\n`;
}

const tokensOf = (lines) => `~${Math.round(lines * 12 / 1000)}k tokens`;

module.exports = { MAX_LINES, lineCount, firstAsk, howToFind, tokensOf };
