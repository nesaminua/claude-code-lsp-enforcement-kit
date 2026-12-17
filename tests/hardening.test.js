'use strict';

// Security review of v2.4 (DS-2..DS-6): hooks must stay bounded, quote what they suggest,
// and never leave a block without a way out.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { sandbox, run, denied, context, reason, lines } = require('./helpers');

const bash = (command, extra = {}) => ({ tool_name: 'Bash', tool_input: { command }, ...extra });
const read = (file_path, extra = {}) => ({ tool_name: 'Read', tool_input: { file_path, ...extra } });

test('DS-2: the suggested grep command single-quotes the path', () => {
  const box = sandbox();
  const file = path.join(box.project, 'notes$(id).md');
  fs.writeFileSync(file, lines(400));
  const r = run(box, 'big-read-guard.js', read(file));
  assert.ok(reason(r).includes(`'${file}'`), reason(r));
});

test('DS-2: a quote in the path is escaped inside the single quotes', () => {
  const box = sandbox();
  const file = path.join(box.project, "it's.ts");
  fs.writeFileSync(file, lines(400));
  const r = run(box, 'big-read-guard.js', read(file));
  assert.ok(r.json.hookSpecificOutput.permissionDecisionReason.includes(`'${box.project}/it'\\''s.ts'`));
});

test('DS-3: a FIFO is never read (the hook returns at once)', () => {
  const box = sandbox();
  const fifo = path.join(box.project, 'pipe.ts');
  spawnSync('mkfifo', [fifo]);
  const started = Date.now();
  const r = run(box, 'big-read-guard.js', read(fifo));
  assert.ok(Date.now() - started < 3000, 'hook hung on a FIFO');
  assert.equal(denied(r), false);
});

test('DS-3: a huge sparse file is judged without reading it all', () => {
  const box = sandbox();
  const file = path.join(box.project, 'huge.log');
  const fd = fs.openSync(file, 'w');
  fs.writeSync(fd, lines(400));
  fs.ftruncateSync(fd, 1024 * 1024 * 1024);
  fs.closeSync(fd);
  const started = Date.now();
  const r = run(box, 'big-read-guard.js', read(file));
  assert.ok(Date.now() - started < 3000, 'hook read the whole file');
  assert.equal(denied(r), true);
});

test('DS-3: a file over 4 MB is counted up to the cap only, and the message says so', () => {
  const box = sandbox();
  const file = path.join(box.project, 'big.log');
  fs.writeFileSync(file, lines(400) + 'x'.repeat(5 * 1024 * 1024) + '\n' + lines(400));
  const r = run(box, 'big-read-guard.js', read(file));
  assert.equal(denied(r), true);
  assert.match(reason(r), /only the first 4 MB counted/);
});

test('DS-6: a state file left world-readable by an older version is made private', () => {
  const box = sandbox();
  const stateDir = path.join(box.home, '.claude', 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  run(box, 'lsp-usage-tracker.js', { tool_name: 'mcp__cclsp__get_diagnostics', tool_response: { content: [{ type: 'text', text: 'ok' }] } });
  const flag = fs.readdirSync(stateDir).map((f) => path.join(stateDir, f)).find((f) => path.basename(f).startsWith('lsp-ready-'));
  fs.chmodSync(flag, 0o644);
  run(box, 'lsp-usage-tracker.js', { tool_name: 'mcp__cclsp__find_references', tool_response: { content: [{ type: 'text', text: 'ok' }] } });
  assert.equal(fs.statSync(flag).mode & 0o077, 0);
});

// Was "only warns": without a provider an LSP hint is only noise, so the grep runs without one.
test('DS-4: with no LSP provider installed the shell grep runs without a refusal or hint', () => {
  const box = sandbox();
  fs.writeFileSync(path.join(box.home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
  const r = run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" src/'));
  assert.equal(denied(r), false);
  assert.equal(context(r), '');
});

test('DS-5: a ToolSearch that loaded nothing does not lift the grep block', () => {
  const box = sandbox();
  run(box, 'lsp-usage-tracker.js', {
    tool_name: 'ToolSearch',
    tool_input: { query: 'select:mcp__cclsp__find_references' },
    tool_response: { matches: [] },
  });
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" src/'))), true);
});

test('DS-6: hook state stays out of the shared tmp dir and is private', () => {
  const box = sandbox();
  const file = path.join(box.project, 'a.ts');
  fs.writeFileSync(file, lines(20));
  run(box, 'reread-guard.js', { hook_event_name: 'PostToolUse', ...read(file) });
  run(box, 'lsp-first-guard.js', { tool_name: 'Grep', tool_input: { pattern: 'handleSubmit' } });
  assert.deepEqual(fs.readdirSync(box.tmp), []);
  const stateDir = path.join(box.home, '.claude', 'state');
  const files = fs.readdirSync(stateDir, { recursive: true }).map((f) => path.join(stateDir, f)).filter((f) => fs.statSync(f).isFile());
  assert.ok(files.length >= 2, files.join(','));
  for (const f of files) assert.equal(fs.statSync(f).mode & 0o077, 0, `${f} is readable by others`);
});

test('DS-6: SessionStart prunes hook state older than a day', () => {
  const box = sandbox();
  const dir = path.join(box.home, '.claude', 'state', 'reread');
  fs.mkdirSync(dir, { recursive: true });
  const old = path.join(dir, 'old.json');
  const fresh = path.join(dir, 'fresh.json');
  fs.writeFileSync(old, '{}');
  fs.writeFileSync(fresh, '{}');
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  fs.utimesSync(old, twoDaysAgo, twoDaysAgo);
  run(box, 'lsp-session-reset.js', { hook_event_name: 'SessionStart' });
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(fresh), true);
});
