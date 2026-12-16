#!/usr/bin/env node
'use strict';

// big-read-guard.js — PreToolUse hook (matcher: Read)
// The first whole-file Read of a text file over 300 lines in a session is refused with the way
// to find the part (grep -n, LSP) and read it by offset/limit. The same Read repeated passes.
// An advisory version of this was followed 3 times out of 82; refuse-once is what changed the
// habit. The shell route (cat/head/sed -n) is bash-big-read-guard.js. Fail-open.

const fs = require('fs');
const path = require('path');
const { MAX_LINES, lineCount, firstAsk, howToFind, tokensOf } = require('./lib/big-file');

const NOT_TEXT = /\.(?:png|jpe?g|gif|webp|bmp|ico|pdf|ipynb)$/i;

function reason(file, lines) {
  return `BIG READ: ${path.basename(file)} is ${lines} lines (${tokensOf(lines)}), read whole. ` +
    howToFind(file) +
    'Then Read with offset/limit (30-80 lines around the match). Truly need the whole file → repeat the same Read once; it passes.';
}

function main(input) {
  const ti = input.tool_input || {};
  if (input.tool_name !== 'Read' || !ti.file_path || NOT_TEXT.test(ti.file_path)) return;
  if (ti.offset !== undefined || ti.limit !== undefined) return;
  const file = path.resolve(input.cwd || process.cwd(), String(ti.file_path));
  const lines = lineCount(file);
  if (lines <= MAX_LINES || !firstAsk('read', input.session_id || '', file)) return;
  fs.writeSync(1, JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason(file, lines) },
  }));
}

try { main(JSON.parse(fs.readFileSync(0, 'utf8')) || {}); } catch { /* fail-open: a broken guard never blocks a Read */ }
process.exit(0);
