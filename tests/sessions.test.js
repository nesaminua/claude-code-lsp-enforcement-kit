'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox, run, denied } = require('./helpers');

const bash = (command, session_id) => ({ tool_name: 'Bash', tool_input: { command }, session_id });
const symbolGrep = (session_id) => bash('grep -rn "handleSubmit" src/', session_id);
const loadLsp = (session_id) => ({
  hook_event_name: 'PostToolUse', tool_name: 'ToolSearch', session_id,
  tool_input: { query: 'select:mcp__cclsp__find_workspace_symbols' },
  tool_response: { matches: ['mcp__cclsp__find_workspace_symbols'] },
});

// Several sessions in one project (parallel terminals, worktree tools, agent UIs) each have their own context.
test('SS-1: a session that loaded LSP keeps it when another session starts in the same project', () => {
  const box = sandbox();
  run(box, 'lsp-usage-tracker.js', loadLsp('a'));
  run(box, 'lsp-session-reset.js', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'b' });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep('a'))), false);
});

test('SS-2: LSP loaded in one session does not count for another session', () => {
  const box = sandbox();
  run(box, 'lsp-usage-tracker.js', loadLsp('a'));
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep('c'))), true);
});

test('SS-3: compact and resume keep the session\'s LSP state, a new session starts without it', () => {
  const box = sandbox();
  run(box, 'lsp-usage-tracker.js', loadLsp('a'));
  for (const source of ['compact', 'resume']) {
    run(box, 'lsp-session-reset.js', { hook_event_name: 'SessionStart', source, session_id: 'a' });
  }
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep('a'))), false);
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep('new'))), true);
});
