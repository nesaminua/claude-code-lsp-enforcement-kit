#!/usr/bin/env node
'use strict';

/**
 * lsp-session-reset.js — SessionStart hook
 *
 * startup / clear: wipes the LSP state for the session's cwd. Without this, `nav_count`
 * persists for 24h and a new session inherits "surgical mode" from yesterday's work.
 *
 * compact: keeps the LSP state (LSP was really used in this session), but drops this
 * session's re-read ledger and one-time hints: what they assumed is in the context was
 * summarized away. resume: keeps everything.
 *
 * Every start also prunes hook state older than a day (re-read ledgers, hint markers,
 * big-read markers). Failure is silent: the hook never blocks a session start.
 *
 * Every start but resume also announces the ToolSearch preload line for the detected providers.
 */

const fs = require('fs');
const path = require('path');
const { clearFlag } = require('./lib/lsp-flag');
const { DAY_MS, stateDir, safeName, prune } = require('./lib/state');
const { buildPreloadLine } = require('./lib/detect-lsp-provider');

const AREAS = ['reread', 'warn-once', 'big-read-guard'];

function dropSession(sessionId) {
  const prefix = `${safeName(sessionId)}_`;
  for (const area of ['reread', 'warn-once']) {
    const dir = stateDir(area);
    for (const name of fs.readdirSync(dir)) if (name.startsWith(prefix)) fs.unlinkSync(path.join(dir, name));
  }
}

// The LSP tools are often deferred (tool search): listed, but not callable until ToolSearch loads
// them. Saying so once at the start costs a few hundred cached tokens; without it the model greps
// first and the grep block costs a whole turn. Resume keeps the earlier context, so it stays quiet.
function announcePreload() {
  const preload = buildPreloadLine('  ');
  if (!preload) return;
  fs.writeSync(1, JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext:
        'LSP-FIRST: if the LSP tools are deferred in this session, load them with ONE call ' +
        `before the first code search:\n${preload}\n` +
        'Then find symbols and references with LSP. Grep for a code symbol is the fallback.',
    },
  }));
}

function main(data) {
  const source = String(data.source || 'startup');
  if (source === 'startup' || source === 'clear') clearFlag(data);
  if (source === 'compact' && data.session_id) dropSession(data.session_id);
  for (const area of AREAS) prune(area, DAY_MS);
  if (source !== 'resume') announcePreload();
}

try { main(JSON.parse(fs.readFileSync(0, 'utf8') || '{}') || {}); } catch { /* never block a session start */ }
process.exit(0);
