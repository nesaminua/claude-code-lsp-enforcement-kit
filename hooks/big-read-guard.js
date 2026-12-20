#!/usr/bin/env node
'use strict';

// big-read-guard.js — PreToolUse hook (matcher: Read)
// The first whole-file Read of a text file over 300 lines in a session is refused with the way
// to find the part (grep -n, LSP) and read it by offset/limit. The same Read repeated passes.
// An advisory version of this was followed 3 times out of 82; refuse-once is what changed the
// habit. The shell route (cat/head/sed -n) is bash-big-read-guard.js. Fail-open.

const fs = require('fs');
const path = require('path');
const big = require('./lib/big-file');
const { sessionScope } = require('./lib/warn-once');

const NOT_TEXT = /\.(?:png|jpe?g|gif|webp|bmp|ico|pdf|ipynb)$/i;

function main(input) {
  const ti = input.tool_input || {};
  if (input.tool_name !== 'Read' || !ti.file_path || NOT_TEXT.test(ti.file_path)) return;
  if (ti.offset !== undefined || ti.limit !== undefined) return;
  const file = path.resolve(input.cwd || process.cwd(), String(ti.file_path));
  if (big.isToolOutput(file)) return;
  const count = big.lineCount(file);
  if (count.lines <= big.MAX_LINES || !big.firstAsk('read', sessionScope(input), file)) return;
  fs.writeSync(1, JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `BIG READ: ${path.basename(file)} is ${big.describe(count)}, read whole. ` +
        big.howToFind(file) +
        'Then Read with offset/limit (30-80 lines around the match). Truly need the whole file → repeat the same Read once; it passes.',
    },
  }));
}

try { main(JSON.parse(fs.readFileSync(0, 'utf8')) || {}); } catch { /* fail-open: a broken guard never blocks a Read */ }
process.exit(0);
