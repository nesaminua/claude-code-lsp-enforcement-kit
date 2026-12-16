'use strict';

const fs = require('fs');
const path = require('path');
const { stateDir, safeName, readJson, writePrivate } = require('./state');

// One additionalContext injection per (scope, key). A repeated warning costs tokens on every
// later turn and teaches nothing new; a block costs a whole wasted turn at full context,
// about 10x the Read it saved. Warn-once is the cheap middle.
const markerPath = (scope) => path.join(stateDir('warn-once'), `${safeName(scope || 'default')}.json`);

// Subagents share the session id but not the context window, so each gets its own nudge.
// Without a session id, cwd+day keeps unrelated callers apart instead of one shared bucket.
function sessionScope(data) {
  if (data.session_id) return `${data.session_id}:${data.agent_id || 'main'}`;
  const day = new Date().toISOString().slice(0, 10);
  return `nosid-${day}-${String(data.cwd || process.cwd()).replace(/[^\w.-]/g, '_').slice(-40)}:${data.agent_id || 'main'}`;
}

// Per-scope counters beside the warn-once keys (bash-grep-block counts its refusals here).
function bump(scope, key) {
  const file = markerPath(scope);
  const seen = readJson(file);
  const n = (Number(seen[key]) || 0) + 1;
  try { writePrivate(file, JSON.stringify({ ...seen, [key]: n })); } catch { /* best effort */ }
  return n;
}

function warnOncePayload({ sessionId, key, hookEventName, message }) {
  const file = markerPath(sessionId);
  const seen = readJson(file);
  if (seen[key]) return null;
  try { writePrivate(file, JSON.stringify({ ...seen, [key]: Date.now() })); } catch { /* best effort */ }
  return { hookSpecificOutput: { hookEventName: hookEventName || 'PreToolUse', additionalContext: message } };
}

// fs.writeSync(1): stdout is a pipe under the hook runner, and pipes are asynchronous on
// macOS, so a write followed by process.exit can be lost.
function warnOnce(opts) {
  const payload = warnOncePayload(opts);
  if (!payload) return false;
  fs.writeSync(1, JSON.stringify(payload));
  return true;
}

module.exports = { warnOnce, warnOncePayload, sessionScope, bump };
