'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, run, denied, context, reason, lines, writeLspFlag } = require('./helpers');

const grep = (pattern) => ({ tool_name: 'Grep', tool_input: { pattern, path: 'src' } });
const bash = (command, extra = {}) => ({ tool_name: 'Bash', tool_input: { command }, ...extra });
const read = (file_path, extra = {}) => ({ tool_name: 'Read', tool_input: { file_path, ...extra } });

test('Grep on a code symbol runs and warns once per session', () => {
  const box = sandbox();
  const first = run(box, 'lsp-first-guard.js', grep('handleSubmit'));
  assert.equal(denied(first), false);
  assert.match(context(first), /handleSubmit/);
  const second = run(box, 'lsp-first-guard.js', grep('handleSubmit'));
  assert.equal(denied(second), false);
  assert.equal(context(second), '');
});

test('Glob on a code symbol runs and warns once per session', () => {
  const box = sandbox();
  const first = run(box, 'lsp-first-glob-guard.js', { tool_name: 'Glob', tool_input: { pattern: '**/*UserService*' } });
  assert.equal(denied(first), false);
  assert.match(context(first), /UserService/);
  const second = run(box, 'lsp-first-glob-guard.js', { tool_name: 'Glob', tool_input: { pattern: '**/*UserService*' } });
  assert.equal(context(second), '');
});

test('code Read before LSP warmup runs with a one-time nudge', () => {
  const box = sandbox();
  const file = path.join(box.project, 'src', 'app.ts');
  fs.writeFileSync(file, 'export const a = 1;\n');
  const first = run(box, 'lsp-first-read-guard.js', read(file));
  assert.equal(denied(first), false);
  assert.match(context(first), /warmup/i);
  const second = run(box, 'lsp-first-read-guard.js', read(file));
  assert.equal(denied(second), false);
  assert.equal(context(second), '');
});

test('shell grep for a code symbol is blocked while LSP is unused this session', () => {
  const box = sandbox();
  const r = run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" src/'));
  assert.equal(denied(r), true);
  assert.match(reason(r), /ToolSearch\("select:mcp__cclsp__/);
});

test('shell grep for a code symbol only warns once LSP has been used', () => {
  const box = sandbox();
  writeLspFlag(box, { warmup_done: true, nav_count: 0 });
  const first = run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" src/'));
  assert.equal(denied(first), false);
  assert.match(context(first), /handleSubmit/);
  const second = run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" src/'));
  assert.equal(denied(second), false);
  assert.equal(context(second), '');
});

test('ToolSearch that loads the LSP tools lifts the grep block', () => {
  const box = sandbox();
  const loaded = run(box, 'lsp-usage-tracker.js', {
    tool_name: 'ToolSearch',
    tool_input: { query: 'select:mcp__cclsp__find_references,mcp__cclsp__find_definition' },
    tool_response: { matches: ['mcp__cclsp__find_references', 'mcp__cclsp__find_definition'] },
  });
  assert.equal(loaded.code, 0);
  const r = run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" src/'));
  assert.equal(denied(r), false);
});

test('a subagent is never blocked on grep (it has no ToolSearch)', () => {
  const box = sandbox();
  const r = run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" src/', { agent_id: 'agent-1' }));
  assert.equal(denied(r), false);
});

test('shell grep over non-code files passes silently', () => {
  const box = sandbox();
  const r = run(box, 'bash-grep-block.js', bash('grep -rn "handleSubmit" docs/notes.md'));
  assert.equal(denied(r), false);
  assert.equal(context(r), '');
});

test('big Read: first whole Read over 300 lines refused, repeat passes', () => {
  const box = sandbox();
  const file = path.join(box.project, 'big.ts');
  fs.writeFileSync(file, lines(400));
  const first = run(box, 'big-read-guard.js', read(file));
  assert.equal(denied(first), true);
  assert.match(first.json.hookSpecificOutput.permissionDecisionReason, /400 lines/);
  const again = run(box, 'big-read-guard.js', read(file));
  assert.equal(denied(again), false);
});

test('big Read: a range and a small file pass', () => {
  const box = sandbox();
  const big = path.join(box.project, 'big.ts');
  const small = path.join(box.project, 'small.ts');
  fs.writeFileSync(big, lines(400));
  fs.writeFileSync(small, lines(300));
  assert.equal(denied(run(box, 'big-read-guard.js', read(big, { offset: 10, limit: 60 }))), false);
  assert.equal(denied(run(box, 'big-read-guard.js', read(small))), false);
});

test('re-read of an unchanged range is refused once, then passes', () => {
  const box = sandbox();
  const file = path.join(box.project, 'a.ts');
  fs.writeFileSync(file, lines(20));
  run(box, 'reread-guard.js', { hook_event_name: 'PostToolUse', ...read(file) });
  const first = run(box, 'reread-guard.js', { hook_event_name: 'PreToolUse', ...read(file) });
  assert.equal(denied(first), true);
  const again = run(box, 'reread-guard.js', { hook_event_name: 'PreToolUse', ...read(file) });
  assert.equal(denied(again), false);
});

test('re-read after the file changed passes', () => {
  const box = sandbox();
  const file = path.join(box.project, 'a.ts');
  fs.writeFileSync(file, lines(20));
  run(box, 'reread-guard.js', { hook_event_name: 'PostToolUse', ...read(file) });
  fs.writeFileSync(file, lines(21));
  const r = run(box, 'reread-guard.js', { hook_event_name: 'PreToolUse', ...read(file) });
  assert.equal(denied(r), false);
});

test('re-read of a different range passes', () => {
  const box = sandbox();
  const file = path.join(box.project, 'a.ts');
  fs.writeFileSync(file, lines(20));
  run(box, 'reread-guard.js', { hook_event_name: 'PostToolUse', ...read(file, { offset: 1, limit: 5 }) });
  const r = run(box, 'reread-guard.js', { hook_event_name: 'PreToolUse', ...read(file, { offset: 6, limit: 5 }) });
  assert.equal(denied(r), false);
});

test('shell whole read of a big file refused once, repeat passes', () => {
  const box = sandbox();
  fs.writeFileSync(path.join(box.project, 'big.ts'), lines(400));
  const first = run(box, 'bash-big-read-guard.js', bash('cat big.ts'));
  assert.equal(denied(first), true);
  assert.match(reason(first), /400 lines/);
  assert.equal(denied(run(box, 'bash-big-read-guard.js', bash('cat big.ts'))), false);
});

test('shell ranges, pipes and small files pass', () => {
  const box = sandbox();
  fs.writeFileSync(path.join(box.project, 'big.ts'), lines(400));
  fs.writeFileSync(path.join(box.project, 'small.ts'), lines(50));
  for (const command of ['sed -n 10,80p big.ts', 'head -40 big.ts', 'tail -n 50 big.ts', 'cat big.ts | grep line', 'cat small.ts']) {
    assert.equal(denied(run(box, 'bash-big-read-guard.js', bash(command))), false, command);
  }
});

test('shell reads wider than 300 lines count as whole', () => {
  const box = sandbox();
  fs.writeFileSync(path.join(box.project, 'big.ts'), lines(400));
  assert.equal(denied(run(box, 'bash-big-read-guard.js', bash('sed -n 1,400p big.ts'))), true);
  const other = sandbox();
  fs.writeFileSync(path.join(other.project, 'big.ts'), lines(400));
  assert.equal(denied(run(other, 'bash-big-read-guard.js', bash('cd src && head -n 350 ../big.ts'))), true);
});

test('heredoc write to a big file is not a read', () => {
  const box = sandbox();
  fs.writeFileSync(path.join(box.project, 'big.ts'), lines(400));
  assert.equal(denied(run(box, 'bash-big-read-guard.js', bash("cat > big.ts <<'EOF'\nx\nEOF"))), false);
});

test('pre-delegation warn branch uses additionalContext, not decision "warn"', () => {
  const box = sandbox();
  const taskDir = path.join(box.project, '.task', '2026-12-16-x');
  fs.mkdirSync(taskDir, { recursive: true });
  fs.writeFileSync(path.join(taskDir, '00-task.md'), 'Phase: implement\n');
  const r = run(box, 'lsp-pre-delegation.js', {
    tool_name: 'Agent',
    tool_input: { subagent_type: 'general-purpose', prompt: 'Implement the feature in src/app.ts. '.repeat(10) },
  });
  assert.notEqual(r.json?.decision, 'warn');
  assert.match(context(r), /LSP CONTEXT/);
});

test('shell grep over a doc file is judged on its own, not by a code file elsewhere in the command', () => {
  const box = sandbox();
  const r = run(box, 'bash-grep-block.js', bash('cat src/view.ts; grep -n "threads\\|Threads" docs/report.md'));
  assert.equal(denied(r), false);
});

test('a symbol grep over code still blocks when chained after other commands', () => {
  const box = sandbox();
  const r = run(box, 'bash-grep-block.js', bash('cat docs/report.md && grep -rn "handleSubmit" src/'));
  assert.equal(denied(r), true);
});

test('a pipeline stays one unit: grep on piped doc text passes, on piped code text blocks', () => {
  const box = sandbox();
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('cat docs/report.md | grep "Threads"', { session_id: 'p1' }))), false);
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('cat src/view.ts | grep "handleSubmit"', { session_id: 'p2' }))), true);
});

test('a redirection with & keeps the pipeline whole', () => {
  const box = sandbox();
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('cat src/a.ts 2>&1 | grep "UserService" > out.txt', { session_id: 'r1' }))), true);
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('cat src/a.ts |& grep "UserService" > out.txt', { session_id: 'r2' }))), true);
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('cat docs/a.md 2>&1 | grep "UserService"', { session_id: 'r3' }))), false);
});

test('a code location from an earlier command still counts', () => {
  const box = sandbox();
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('cd src/ && grep -rn "UserService" . > results.txt', { session_id: 'c1' }))), true);
  assert.equal(denied(run(box, 'bash-grep-block.js', bash('find src -name "*.ts" > files.txt; grep -n "UserService" $(cat files.txt)', { session_id: 'c2' }))), true);
});
