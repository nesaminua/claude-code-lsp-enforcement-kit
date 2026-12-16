#!/usr/bin/env node
'use strict';

// reread-guard.js — PreToolUse + PostToolUse hook (matcher: Read)
// A Read whose content is already in the context, unchanged, is pure context growth: in 40
// sessions 246 of 710 Reads were such repeats. PostToolUse records what was read; PreToolUse
// refuses the same file + range while its mtime and size are unchanged. Refused once only:
// the identical Read right after a refusal passes. Fail-open.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { sessionScope } = require('./lib/warn-once');

function ledgerPath(scope) {
  return path.join(os.tmpdir(), `claude-reread-${String(scope).replace(/[^\w.-]/g, '_')}.json`);
}

function readLedger(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; }
}

function stamp(filePath) {
  try { const s = fs.statSync(filePath); return `${s.mtimeMs}:${s.size}`; } catch { return null; }
}

function handle(data) {
  const input = data.tool_input || {};
  const raw = String(input.file_path || '').trim();
  if (data.tool_name !== 'Read' || !raw) return;
  const filePath = path.resolve(data.cwd || process.cwd(), raw);
  const now = stamp(filePath);
  if (!now) return;
  const key = JSON.stringify([filePath, input.offset ?? null, input.limit ?? null, input.pages ?? null]);
  const file = ledgerPath(sessionScope(data));
  const ledger = readLedger(file);
  const entry = ledger[key];
  const save = (value) => { try { fs.writeFileSync(file, JSON.stringify({ ...ledger, [key]: value })); } catch { /* one reread gets through */ } };

  if (data.hook_event_name === 'PostToolUse') { save({ stamp: now, at: Date.now() }); return; }
  if (!entry || entry.stamp !== now) return;
  if (entry.refused) { save({ ...entry, refused: false }); return; }
  save({ ...entry, refused: true });
  fs.writeSync(1, JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason:
        `REREAD: ${path.basename(filePath)} (same range) was Read at ${new Date(entry.at).toTimeString().slice(0, 8)} ` +
        'and has not changed since; its content is already in your context, use it. ' +
        'Need a different part → Read with offset/limit. Truly need it again → repeat the same Read once.',
    },
  }));
}

try { handle(JSON.parse(fs.readFileSync(0, 'utf8')) || {}); } catch { /* fail-open */ }
process.exit(0);
