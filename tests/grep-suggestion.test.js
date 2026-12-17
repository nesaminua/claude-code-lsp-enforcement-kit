'use strict';

// A grep finds a name where it is defined, where it is used and inside longer names, so the hint
// names two calls per provider: find the symbol, then list the references of what find returned,
// with the provider's real parameter names. Before this, cclsp and Serena got a references call
// with only the name, which neither tool can run (cclsp needs file_path, Serena relative_path).
// Ported from #12 by KoscheiiB.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, run, denied, context, reason } = require('./helpers');

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
const grep = (pattern) => ({ tool_name: 'Grep', tool_input: { pattern, output_mode: 'content' } });

const CCLSP_FIND = (n) => `mcp__cclsp__find_workspace_symbols(query: "${n}")`;
const CCLSP_USES = 'mcp__cclsp__find_references(file_path: <file from find>, symbol_name: <name from find>)';
const SERENA_FIND = (n) => `mcp__serena__find_symbol(name_path_pattern: "${n}", substring_matching: true)`;
const SERENA_USES = 'mcp__serena__find_referencing_symbols(name_path: <name_path from find>, relative_path: <file from find>)';

function withServers(servers) {
  const box = sandbox();
  fs.writeFileSync(path.join(box.home, '.claude.json'), JSON.stringify({ mcpServers: servers }));
  return box;
}

test('grep hint: cclsp gets find, then references with the file from find', () => {
  const r = run(sandbox(), 'bash-grep-block.js', bash('grep -rn "getUserById" src/'));
  assert.ok(denied(r));
  assert.ok(reason(r).includes(`find: ${CCLSP_FIND('getUserById')}  (cclsp)`));
  assert.ok(reason(r).includes(`uses: ${CCLSP_USES}  (cclsp)`));
  assert.doesNotMatch(reason(r), /find_references\("getUserById"\)/);
});

test('grep hint: a PascalCase name also gets references, not only a symbol search', () => {
  const r = run(sandbox(), 'bash-grep-block.js', bash('grep -in "DockOverview" src/Dock.tsx'));
  assert.ok(reason(r).includes(`find: ${CCLSP_FIND('DockOverview')}`));
  assert.ok(reason(r).includes(`uses: ${CCLSP_USES}`));
});

test('grep hint: Serena gets its own parameter names', () => {
  const r = run(withServers({ serena: {} }), 'bash-grep-block.js', bash('grep -rn "Overview" src/'));
  assert.ok(reason(r).includes(`find: ${SERENA_FIND('Overview')}  (Serena)`));
  assert.ok(reason(r).includes(`uses: ${SERENA_USES}  (Serena)`));
  assert.doesNotMatch(reason(r), /cclsp/);
});

test('grep hint: with both providers each gets its find and uses lines, in order', () => {
  const r = run(withServers({ cclsp: {}, serena: {} }), 'bash-grep-block.js', bash('grep -rn "getUserById" src/'));
  const steps = reason(r).split('\n').map((l) => l.trim()).filter((l) => /^(find|uses): /.test(l))
    .map((l) => l.slice(0, l.indexOf('(')));
  assert.deepEqual(steps, [
    'find: mcp__cclsp__find_workspace_symbols',
    'uses: mcp__cclsp__find_references',
    'find: mcp__serena__find_symbol',
    'uses: mcp__serena__find_referencing_symbols',
  ]);
});

test('grep hint: structured suggestions carry both steps and the args to fill from find', () => {
  const r = run(sandbox(), 'bash-grep-block.js', bash('grep -rn "getUserById" src/'));
  assert.equal(r.json.intent, 'find_and_references');
  assert.deepEqual(r.json.suggestions.map((s) => [s.symbol, s.step, s.tool, s.fromFind]), [
    ['getUserById', 'find', 'mcp__cclsp__find_workspace_symbols', []],
    ['getUserById', 'uses', 'mcp__cclsp__find_references', ['file_path', 'symbol_name']],
  ]);
  assert.deepEqual(r.json.suggestions[0].args, { query: 'getUserById' });
});

test('grep hint: a dotted name is searched by its last segment', () => {
  const r = run(sandbox(), 'lsp-first-guard.js', grep('router.refresh'));
  assert.ok(context(r).includes(CCLSP_FIND('refresh')));
  assert.ok(!context(r).includes('"router.refresh"'));
});

test('grep hint: a file name gets no symbol search', () => {
  const r = run(sandbox(), 'lsp-first-guard.js', grep('utils.ts'));
  assert.match(context(r), /a file name, not a symbol: no LSP call finds it/);
  assert.doesNotMatch(context(r), /query: "ts"|find: /);
});
