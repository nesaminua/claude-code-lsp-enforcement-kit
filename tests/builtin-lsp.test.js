'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { sandbox, run, denied, reason, writeLspFlag } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
const symbolGrep = bash('grep -rn "handleSubmit" src/');

// Only an official *-lsp plugin, no cclsp or Serena MCP server: the built-in LSP tool is the provider.
function builtinBox() {
  const box = sandbox();
  fs.writeFileSync(path.join(box.home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
  fs.mkdirSync(path.join(box.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(box.home, '.claude', 'settings.json'),
    JSON.stringify({ enabledPlugins: { 'pyright-lsp@claude-plugins-official': true } }));
  // the plugin counts only in a project its language server can serve
  fs.writeFileSync(path.join(box.project, 'pyproject.toml'), '');
  return box;
}

const sessionContext = (r) => r.json?.hookSpecificOutput?.additionalContext || '';

test('SessionStart announces the ToolSearch preload for a detected provider', () => {
  const r = run(sandbox(), 'lsp-session-reset.js', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(r.json?.hookSpecificOutput?.hookEventName, 'SessionStart');
  assert.match(sessionContext(r), /ToolSearch\("select:mcp__cclsp__find_workspace_symbols/);
});

test('SessionStart stays silent when no LSP provider is installed', () => {
  const box = sandbox();
  fs.writeFileSync(path.join(box.home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
  const r = run(box, 'lsp-session-reset.js', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(r.stdout.trim(), '');
});

test('SessionStart stays silent on resume: the preload is already in the context', () => {
  const r = run(sandbox(), 'lsp-session-reset.js', { hook_event_name: 'SessionStart', source: 'resume' });
  assert.equal(r.stdout.trim(), '');
});

test('an official *-lsp plugin is the built-in LSP tool, not cclsp', () => {
  const r = run(builtinBox(), 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), true);
  assert.match(reason(r), /ToolSearch\("select:LSP"\)/);
  assert.match(reason(r), /LSP\(operation: "workspaceSymbol", query: "handleSubmit"/);
  assert.doesNotMatch(reason(r), /mcp__cclsp__/);
});

test('a successful built-in LSP call unlocks the grep block', () => {
  const box = builtinBox();
  const call = run(box, 'lsp-usage-tracker.js', {
    tool_name: 'LSP',
    tool_input: { operation: 'documentSymbol', filePath: 'src/app.py', line: 1, character: 1 },
    tool_response: { result: 'Found 3 symbols' },
  });
  assert.equal(call.code, 0);
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), false);
});

test('a failed built-in LSP call does not unlock the grep block', () => {
  const box = builtinBox();
  run(box, 'lsp-usage-tracker.js', {
    tool_name: 'LSP',
    tool_input: { operation: 'workspaceSymbol', filePath: 'src/app.py', line: 1, character: 1, query: 'x' },
    tool_response: { is_error: true, content: 'No LSP server available for file type: .py' },
  });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), true);
});

test('ToolSearch that loads the built-in LSP tool lifts the grep block', () => {
  const box = builtinBox();
  run(box, 'lsp-usage-tracker.js', {
    tool_name: 'ToolSearch',
    tool_input: { query: 'select:LSP' },
    tool_response: { matches: ['LSP'] },
  });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), false);
});

test('ToolSearch that loads an unrelated tool keeps the grep block', () => {
  const box = builtinBox();
  run(box, 'lsp-usage-tracker.js', {
    tool_name: 'ToolSearch',
    tool_input: { query: 'select:Monitor' },
    tool_response: { matches: ['Monitor'] },
  });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), true);
});

test('the Read warmup names a built-in LSP call on the file being read', () => {
  const box = builtinBox();
  writeLspFlag(box, { warmup_done: false });
  const file = path.join(box.project, 'src', 'app.py');
  fs.writeFileSync(file, 'x = 1\n');
  const r = run(box, 'lsp-first-read-guard.js', { tool_name: 'Read', tool_input: { file_path: file } });
  const ctx = r.json?.hookSpecificOutput?.additionalContext || '';
  assert.match(ctx, /LSP\(operation: "documentSymbol", filePath: ".*app\.py", line: 1, character: 1\)/);
});

test('the installed tracker matcher covers the built-in LSP tool', () => {
  const box = sandbox();
  spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home } });
  const settings = JSON.parse(fs.readFileSync(path.join(box.home, '.claude', 'settings.json'), 'utf8'));
  const matchers = settings.hooks.PostToolUse
    .filter((e) => e.hooks.some((h) => h.command.endsWith('lsp-usage-tracker.js')))
    .map((e) => new RegExp(`^(?:${e.matcher})$`));
  assert.ok(matchers.some((m) => m.test('LSP')));
  assert.ok(!matchers.some((m) => m.test('LSPX')));
});

test('an upgrade from v2.4 widens the tracker matcher in place', () => {
  const box = sandbox();
  const dir = path.join(box.home, '.claude');
  fs.mkdirSync(dir, { recursive: true });
  const tracker = 'node ~/.claude/hooks/lsp-usage-tracker.js';
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ hooks: { PostToolUse: [
    { matcher: 'mcp__(plugin_[^_]+_)?(cclsp|serena)__.*', hooks: [{ type: 'command', command: tracker }] },
  ] } }));
  spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home } });
  const settings = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  const { getTrackerToolNameRegex } = require('../hooks/lib/detect-lsp-provider');
  const trackers = settings.hooks.PostToolUse.filter((e) => e.matcher !== 'ToolSearch'
    && e.hooks.some((h) => h.command === tracker));
  assert.deepEqual(trackers.map((e) => e.matcher), [getTrackerToolNameRegex()]);
});
