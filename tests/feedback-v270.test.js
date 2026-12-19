'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { sandbox, run, denied, context, reason, writeLspFlag } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const SHELL_MATCHER = 'Bash|mcp__.*__ctx_(execute|batch|batch_execute)';
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
const guard = (input) => run(sandbox(), 'bash-grep-block.js', input);

for (const command of [
  'grep -rn activateBoard src',
  'grep -rn activateBoard src/',
  'grep -A 3 -rn activateBoard src',
  'grep -rn --include=*.js activateBoard src',
  'grep -rn --include "*.js" activateBoard src',
  'grep -rne activateBoard src',
  'rg -t js activateBoard',
  'rg --type js activateBoard src',
  'cat src/a.js | grep -v "test" | grep activateBoard',
  'find src -name "*.js" | xargs grep -n activateBoard',
]) {
  test(`unquoted symbol is caught: ${command}`, () => {
    const r = guard(bash(command));
    assert.equal(denied(r), true);
    assert.match(reason(r), /\[activateBoard\]/);
  });
}

for (const command of [
  'grep -rn board src',
  'grep -rn $activateBoard src',
  'grep -v activateBoard src/a.js',
  'grep -l activateBoard -r src',
  'grep -n activateBoard notes.md',
  'cat src/view.ts; grep -n Threads docs/report.md',
  'grep -f activateBoard src/a.js',
  'grep -rn activateBoard node_modules/board',
  'grep -rn "activateBoard" node_modules/board',
]) {
  test(`unquoted grep still runs: ${command}`, () => {
    assert.equal(denied(guard(bash(command))), false);
  });
}

const CTX = 'mcp__plugin_context-mode_context-mode__';
const GREP = 'grep -rn "activateBoard" src/';

test('a symbol grep through context-mode is judged like Bash', () => {
  for (const input of [
    { tool_name: `${CTX}ctx_execute`, tool_input: { language: 'shell', code: GREP } },
    { tool_name: 'mcp__context-mode__ctx_execute', tool_input: { language: 'bash', code: GREP } },
    { tool_name: `${CTX}ctx_batch`, tool_input: { commands: ['git log -3', GREP], queries: ['x'] } },
    { tool_name: `${CTX}ctx_batch_execute`, tool_input: { commands: [{ label: 'uses', command: GREP }], queries: ['x'] } },
  ]) assert.equal(denied(guard(input)), true, JSON.stringify(input));
});

test('other context-mode calls pass', () => {
  for (const input of [
    { tool_name: `${CTX}ctx_execute`, tool_input: { language: 'javascript', code: `// ${GREP}` } },
    { tool_name: `${CTX}ctx_search`, tool_input: { queries: [GREP] } },
    { tool_name: `${CTX}ctx_batch`, tool_input: { commands: null } },
    { tool_name: `${CTX}ctx_execute` },
  ]) {
    const r = guard(input);
    assert.equal(r.stdout, '');
    assert.equal(r.code, 0);
  }
});

function install(box) {
  const r = spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home, CLAUDE_CONFIG_DIR: '' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(fs.readFileSync(path.join(box.home, '.claude', 'settings.json'), 'utf8'));
}
const grepGuards = (settings) => settings.hooks.PreToolUse.filter((e) => e.hooks[0].command.endsWith('bash-grep-block.js')).map((e) => e.matcher);

test('the grep guard matcher covers context-mode, in both installers', () => {
  const matcher = new RegExp(`^(?:${SHELL_MATCHER})$`);
  for (const tool of ['Bash', `${CTX}ctx_execute`, `${CTX}ctx_batch`, 'mcp__context-mode__ctx_batch_execute']) assert.ok(matcher.test(tool), tool);
  assert.deepEqual(grepGuards(install(sandbox())), [SHELL_MATCHER]);
  assert.ok(fs.readFileSync(path.join(ROOT, 'install.ps1'), 'utf8').includes(`$ShellTools  = '${SHELL_MATCHER}'`));
});

test('an upgrade widens the old Bash matcher, a matcher the user changed stays', () => {
  for (const [before, after] of [['Bash', SHELL_MATCHER], ['Bash|Monitor', 'Bash|Monitor']]) {
    const box = sandbox();
    fs.mkdirSync(path.join(box.home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(box.home, '.claude', 'settings.json'), JSON.stringify({
      hooks: { PreToolUse: [{ matcher: before, hooks: [{ type: 'command', command: 'node ~/.claude/hooks/bash-grep-block.js' }] }] },
    }));
    assert.deepEqual(grepGuards(install(box)), [after]);
  }
});

const refs = { hook_event_name: 'PostToolUse', tool_name: 'mcp__cclsp__find_references', tool_input: {}, tool_response: { content: [{ type: 'text', text: 'Found 2 references' }] } };

test('the first references call after a cold start says the list may be partial, once', () => {
  const box = sandbox();
  assert.match(context(run(box, 'lsp-usage-tracker.js', refs)), /still loading/);
  assert.equal(run(box, 'lsp-usage-tracker.js', refs).stdout, '');
});

test('the hint also follows a first call that was a symbol search, and covers every provider', () => {
  for (const [tool_name, tool_input] of [
    ['mcp__cclsp__find_references', {}],
    ['mcp__serena__find_referencing_symbols', {}],
    ['LSP', { operation: 'findReferences' }],
    ['LSP', { operation: 'incomingCalls' }],
  ]) {
    const box = sandbox();
    assert.equal(run(box, 'lsp-usage-tracker.js', { ...refs, tool_name: 'mcp__cclsp__find_workspace_symbols' }).stdout, '');
    assert.match(context(run(box, 'lsp-usage-tracker.js', { ...refs, tool_name, tool_input })), /still loading/, tool_name);
  }
});

test('no hint once the server has had time to load, or for other LSP calls', () => {
  const box = sandbox();
  writeLspFlag(box, { warmup_done: true, warmup_at: Date.now() - 10 * 60 * 1000 });
  assert.equal(run(box, 'lsp-usage-tracker.js', refs).stdout, '');
  assert.equal(run(sandbox(), 'lsp-usage-tracker.js', { ...refs, tool_name: 'LSP', tool_input: { operation: 'hover' } }).stdout, '');
});

let n = 0;
const at = (t) => ({ timestamp: t });
const readCall = (id, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Read', input }] } });
const readResult = (id, content, startLine = 1) => ({
  type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
  toolUseResult: { type: 'text', file: { filePath: '/p/a.js', content, startLine, numLines: 1, totalLines: 1 } },
});
const readPair = (content, input = { file_path: '/p/a.js' }, time = '2026-12-01T10:00:00Z') => {
  const id = `t${++n}`;
  return [{ ...readCall(id, input), ...at(time) }, { ...readResult(id, content, input.offset), ...at(time) }];
};

function count(transcripts, args = []) {
  const box = sandbox();
  const dir = path.join(box.home, '.claude', 'projects', '-p-demo');
  fs.mkdirSync(dir, { recursive: true });
  transcripts.forEach((rows, i) => fs.writeFileSync(path.join(dir, `s${i}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'reread-count.js'), '--json', ...args], {
    env: { ...process.env, HOME: box.home, USERPROFILE: box.home, CLAUDE_CONFIG_DIR: '' }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('reread-count: only the same range with the same content in one context is a re-read', () => {
  const same = count([[...readPair('one'), ...readPair('one'), ...readPair('one')]]);
  assert.deepEqual([same.reads, same.rereads, same.rereadChars], [3, 2, 6]);
  assert.equal(count([[...readPair('one'), ...readPair('two')]]).rereads, 0);
  assert.equal(count([[...readPair('one'), ...readPair('one', { file_path: '/p/a.js', offset: 5, limit: 1 })]]).rereads, 0);
  assert.equal(count([readPair('one'), readPair('one')]).rereads, 0);
});

test('reread-count: a compaction empties the context', () => {
  const rows = [...readPair('one'), { type: 'system', subtype: 'compact_boundary' }, ...readPair('one')];
  assert.deepEqual([count([rows]).reads, count([rows]).rereads], [2, 0]);
});

test('reread-count: history copied by a resume is counted once', () => {
  const rows = [...readPair('one'), ...readPair('one')];
  const r = count([rows, [...rows, ...readPair('one')]]);
  assert.deepEqual([r.reads, r.rereads], [3, 2]);
});

test('reread-count: the bare copy a transcript keeps of a message is not a re-read and hides nothing', () => {
  const [call, result] = readPair('one');
  const copy = (row) => ({ type: row.type, sessionId: 's', hash: 'h', message: row.message });
  for (const rows of [[call, result, copy(call), copy(result)], [copy(call), copy(result), call, result]]) {
    const r = count([rows]);
    assert.deepEqual([r.reads, r.rereads], [1, 0]);
  }
});

test('reread-count: refusals of the guard are reported apart', () => {
  const refused = [
    { ...readCall('r1', { file_path: '/p/a.js' }), ...at('2026-12-01T10:00:00Z') },
    { type: 'user', ...at('2026-12-01T10:00:00Z'), message: { content: [{ type: 'tool_result', tool_use_id: 'r1', is_error: true, content: 'PreToolUse:Read hook error: REREAD: a.js (same range) was Read' }] }, toolUseResult: 'Error: REREAD: a.js' },
  ];
  const r = count([[...readPair('one'), ...refused]]);
  assert.deepEqual([r.reads, r.rereads, r.refused], [1, 0, 1]);
});

test('reread-count: --since and --until split before and after', () => {
  const rows = [...readPair('one'), ...readPair('one', undefined, '2026-12-05T10:00:00Z')];
  const after = count([rows], ['--since', '2026-12-03']);
  assert.deepEqual([after.reads, after.rereads], [1, 1]);
  const before = count([rows], ['--until', '2026-12-03']);
  assert.deepEqual([before.reads, before.rereads], [1, 0]);
});
