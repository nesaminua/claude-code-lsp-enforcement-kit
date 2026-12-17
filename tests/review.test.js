'use strict';

// Code review of v2.4 (CR-3..CR-17): what each hook promises in the README, pinned.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { sandbox, run, denied, context, reason, lines, writeLspFlag } = require('./helpers');

const ROOT = path.join(__dirname, '..');
// The plugin's hooks.json: the same registrations as install.sh, with ${CLAUDE_PLUGIN_ROOT} paths.
const hooksJson = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const trackerMatchers = () => hooksJson().hooks.PostToolUse
  .filter((e) => e.hooks.some((h) => h.command.endsWith('lsp-usage-tracker.js"')))
  .map((e) => new RegExp(`^(?:${e.matcher})$`));
const bash = (command, extra = {}) => ({ tool_name: 'Bash', tool_input: { command }, ...extra });
const read = (file_path, extra = {}) => ({ tool_name: 'Read', tool_input: { file_path, ...extra } });
const symbolGrep = bash('grep -rn "handleSubmit" src/');

function bigFiles(box, ...names) {
  for (const name of names) fs.writeFileSync(path.join(box.project, name), lines(400));
}

test('CR-3: every refusal uses permissionDecision "deny", not the deprecated decision field', () => {
  const box = sandbox();
  bigFiles(box, 'big.ts');
  for (const r of [run(box, 'bash-big-read-guard.js', bash('cat big.ts')), run(box, 'bash-grep-block.js', symbolGrep)]) {
    assert.equal(r.json.hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(r.json.decision, undefined);
  }
});

test('CR-4: the tracker matcher in install.sh covers the built-in LSP, Serena and plugin-wrapped cclsp', () => {
  const box = sandbox();
  spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home } });
  const settings = JSON.parse(fs.readFileSync(path.join(box.home, '.claude', 'settings.json'), 'utf8'));
  const matchers = settings.hooks.PostToolUse
    .filter((e) => e.hooks.some((h) => h.command.endsWith('lsp-usage-tracker.js')))
    .map((e) => new RegExp(`^(?:${e.matcher})$`));
  for (const tool of ['LSP', 'mcp__cclsp__find_references', 'mcp__plugin_typescript-lsp_cclsp__find_references', 'mcp__serena__find_symbol', 'ToolSearch']) {
    assert.ok(matchers.some((m) => m.test(tool)), tool);
  }
});

test('CR-4: after two refusals in a session the grep block turns into a hint', () => {
  const box = sandbox();
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), true);
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('rg "UserService" src/'))), true);
  const third = run(box, 'bash-grep-block.js', bash('grep -rn "createOrder" src/'));
  assert.equal(denied(third), false);
});

test('CR-4: compact and resume keep the LSP-ready flag, startup clears it', () => {
  const box = sandbox();
  for (const [source, kept] of [['compact', true], ['resume', true], ['startup', false]]) {
    writeLspFlag(box, { warmup_done: true });
    run(box, 'lsp-session-reset.js', { hook_event_name: 'SessionStart', source });
    assert.equal(denied(run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" src/', { session_id: `s-${source}` }))), !kept, source);
  }
});

test('CR-5: copies, quoted text and commit messages are not reads', () => {
  const box = sandbox();
  bigFiles(box, 'big.ts');
  for (const command of ['cat big.ts > copy.ts', 'echo "done; cat big.ts"', 'git commit -m "fix\nmore big.ts handling"']) {
    assert.equal(denied(run(box, 'bash-big-read-guard.js', bash(command))), false, command);
  }
});

test('CR-6: two big files in one command are refused together, the repeat passes', () => {
  const box = sandbox();
  bigFiles(box, 'a.ts', 'b.ts');
  const first = run(box, 'bash-big-read-guard.js', bash('cat a.ts b.ts'));
  assert.match(reason(first), /a\.ts/);
  assert.match(reason(first), /b\.ts/);
  assert.equal(denied(run(box, 'bash-big-read-guard.js', bash('cat a.ts b.ts'))), false);
});

test('CR-17: a here-string does not hide the next line', () => {
  const box = sandbox();
  bigFiles(box, 'big.ts');
  assert.equal(denied(run(box, 'bash-big-read-guard.js', bash('cat <<< x\ncat big.ts'))), true);
});

test('CR-7: Grep and Glob hints carry the ToolSearch preload', () => {
  const box = sandbox();
  assert.match(context(run(box, 'lsp-first-guard.js', { tool_name: 'Grep', tool_input: { pattern: 'handleSubmit' } })), /ToolSearch\("select:/);
  assert.match(context(run(box, 'lsp-first-glob-guard.js', { tool_name: 'Glob', tool_input: { pattern: '**/*UserService*' } })), /ToolSearch\("select:/);
});

test('CR-9: the hooks read the LSP flag of data.cwd, not of the process cwd', () => {
  const box = sandbox();
  writeLspFlag(box, { warmup_done: true });
  const r = run(box, 'bash-grep-block.js', symbolGrep, {}, path.join(box.project, 'src'));
  assert.equal(denied(r), false);
});

test('R2-1: a cd into a subdirectory keeps the project LSP state (hook cwd follows cd)', () => {
  const box = sandbox();
  writeLspFlag(box, { warmup_done: true });
  const sub = path.join(box.project, 'src');
  assert.equal(denied(run(box, 'bash-grep-block.js', { ...symbolGrep, cwd: sub }, {}, sub)), false);
});

test('R2-4: the installed tracker matcher is the one detect-lsp-provider exports', () => {
  const box = sandbox();
  spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home } });
  const settings = JSON.parse(fs.readFileSync(path.join(box.home, '.claude', 'settings.json'), 'utf8'));
  const { getTrackerToolNameRegex } = require('../hooks/lib/detect-lsp-provider');
  assert.ok(settings.hooks.PostToolUse.some((e) => e.matcher === getTrackerToolNameRegex()));
});

test('R3-2: install.ps1 writes the same tracker matcher as install.sh', () => {
  const ps1 = fs.readFileSync(path.join(ROOT, 'install.ps1'), 'utf8');
  const { getTrackerToolNameRegex } = require('../hooks/lib/detect-lsp-provider');
  assert.match(ps1, new RegExp(`\\$LspTools\\s*=\\s*'${getTrackerToolNameRegex().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`));
});

test('R3-1: lsp-status.sh finds the project state from a subdirectory', () => {
  const box = sandbox();
  spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home } });
  writeLspFlag(box, { warmup_done: true, nav_count: 3 });
  const r = spawnSync('bash', [path.join(ROOT, 'scripts', 'lsp-status.sh')], {
    cwd: path.join(box.project, 'src'), env: { ...process.env, HOME: box.home, CLAUDE_PROJECT_DIR: box.project }, encoding: 'utf8',
  });
  assert.match(r.stdout, /Warmup done:\s+yes/);
});

test('CR-15: a whole Read of a big code file gets no Gate 1 nudge (big-read-guard refuses it)', () => {
  const box = sandbox();
  const big = path.join(box.project, 'src', 'big.ts');
  const small = path.join(box.project, 'src', 'small.ts');
  fs.writeFileSync(big, lines(400));
  fs.writeFileSync(small, 'export const x = 1;\n');
  assert.equal(context(run(box, 'lsp-first-read-guard.js', read(big))), '');
  assert.match(context(run(box, 'lsp-first-read-guard.js', read(small))), /warmup/i);
});

test('LR-1: a big whole Read still counts toward Gates 4/5 once LSP is warm', () => {
  const box = sandbox();
  writeLspFlag(box, { warmup_done: true, nav_count: 0 });
  const big = path.join(box.project, 'src', 'big.ts');
  fs.writeFileSync(big, lines(400));
  run(box, 'lsp-first-read-guard.js', read(big));
  run(box, 'lsp-first-read-guard.js', read(big));
  const crypto = require('crypto');
  const flagFile = path.join(box.home, '.claude', 'state', `lsp-ready-${crypto.createHash('md5').update(box.project).digest('hex').slice(0, 12)}`);
  assert.equal(JSON.parse(fs.readFileSync(flagFile, 'utf8')).read_count, 1);
});

test('CR-10: after a compact the re-read ledger is gone', () => {
  const box = sandbox();
  const file = path.join(box.project, 'a.ts');
  fs.writeFileSync(file, lines(20));
  run(box, 'reread-guard.js', { hook_event_name: 'PostToolUse', ...read(file) });
  const grep = { tool_name: 'Grep', tool_input: { pattern: 'handleSubmit' } };
  run(box, 'lsp-first-guard.js', grep);
  run(box, 'lsp-session-reset.js', { hook_event_name: 'SessionStart', source: 'compact' });
  assert.equal(denied(run(box, 'reread-guard.js', { hook_event_name: 'PreToolUse', ...read(file) })), false);
  assert.match(context(run(box, 'lsp-first-guard.js', grep)), /handleSubmit/, 'the hint comes back after a compact');
});

test('CR-12: Gate 4 nudges once when code Reads pile up without navigation', () => {
  const box = sandbox();
  writeLspFlag(box, { warmup_done: true, nav_count: 0 });
  const files = ['a', 'b', 'c', 'd', 'e'].map((n) => path.join(box.project, 'src', `${n}.ts`));
  files.forEach((f) => fs.writeFileSync(f, 'export const x = 1;\n'));
  const results = files.map((f) => run(box, 'lsp-first-read-guard.js', read(f)));
  assert.ok(results.every((r) => !denied(r) && r.code === 0));
  assert.match(context(results[3]), /Gate 4/);
  assert.equal(context(results[4]), '');
});

test('CR-12: lsp-status.sh passes on a fresh install', () => {
  const box = sandbox();
  spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home } });
  const r = spawnSync('bash', [path.join(ROOT, 'scripts', 'lsp-status.sh')], { env: { ...process.env, HOME: box.home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /10\/10/);
});

test('CR-13: the non-blocking pre-delegation hint comes once per session', () => {
  const box = sandbox();
  const taskDir = path.join(box.project, '.task', '2026-12-16-x');
  fs.mkdirSync(taskDir, { recursive: true });
  fs.writeFileSync(path.join(taskDir, '00-task.md'), 'Phase: implement\n');
  const spawn = { tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', prompt: 'Implement the feature in src/app.ts. '.repeat(10) } };
  assert.match(context(run(box, 'lsp-pre-delegation.js', spawn)), /LSP CONTEXT/);
  assert.equal(context(run(box, 'lsp-pre-delegation.js', spawn)), '');
});

test('CR-14: a subagent gets its own refuse-once on a big Read', () => {
  const box = sandbox();
  const file = path.join(box.project, 'big.ts');
  fs.writeFileSync(file, lines(400));
  run(box, 'big-read-guard.js', read(file));
  assert.equal(denied(run(box, 'big-read-guard.js', read(file))), false);
  assert.equal(denied(run(box, 'big-read-guard.js', read(file, {}), {}, box.project)), false);
  assert.equal(denied(run(box, 'big-read-guard.js', { ...read(file), agent_id: 'agent-1' })), true);
});

// Plugin install: hooks/hooks.json must register what install.sh registers.
test('CR-4: the tracker matcher in hooks.json covers the built-in LSP, Serena and plugin-wrapped cclsp', () => {
  const matchers = trackerMatchers();
  for (const tool of ['LSP', 'mcp__cclsp__find_references', 'mcp__plugin_typescript-lsp_cclsp__find_references', 'mcp__serena__find_symbol', 'ToolSearch']) {
    assert.ok(matchers.some((m) => m.test(tool)), tool);
  }
  assert.ok(!matchers.some((m) => m.test('mcp__foo__LSP')));
});

test('R2-4: the hooks.json tracker matcher is the one detect-lsp-provider exports', () => {
  const { getTrackerToolNameRegex } = require('../hooks/lib/detect-lsp-provider');
  assert.ok(hooksJson().hooks.PostToolUse.some((e) => e.matcher === getTrackerToolNameRegex()));
});

test('PL-1: hooks.json registers every hook install.sh writes, on the same matcher', () => {
  const box = sandbox();
  spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home } });
  const settings = JSON.parse(fs.readFileSync(path.join(box.home, '.claude', 'settings.json'), 'utf8'));
  const flat = (hooks) => Object.entries(hooks).flatMap(([event, entries]) => entries.flatMap((e) =>
    e.hooks.map((h) => `${event} ${e.matcher || ''} ${path.basename(h.command.replace(/"$/, ''))}`))).sort();
  assert.deepEqual(flat(hooksJson().hooks), flat(settings.hooks));
});
