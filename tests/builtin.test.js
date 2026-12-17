'use strict';

// The built-in provider : Claude Code's own LSP tool, enabled by an official *-lsp plugin.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, run, denied, context, reason, writeLspFlag } = require('./helpers');

const bash = (command, extra = {}) => ({ tool_name: 'Bash', tool_input: { command }, ...extra });
const symbolGrep = bash('grep -rn "handleSubmit" src/');

// A machine with no MCP LSP server and the official plugins enabled in managed settings.
function builtinBox({ dropIn, marker = 'tsconfig.json' } = {}) {
  const box = sandbox();
  if (marker) fs.writeFileSync(path.join(box.project, marker), '{}');
  fs.writeFileSync(path.join(box.home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
  const managed = path.join(box.root, 'managed');
  fs.mkdirSync(path.join(managed, 'managed-settings.d'), { recursive: true });
  fs.writeFileSync(path.join(managed, 'managed-settings.json'), JSON.stringify({
    enabledPlugins: { 'typescript-lsp@claude-plugins-official': true, 'pyright-lsp@claude-plugins-official': true },
  }));
  if (dropIn) fs.writeFileSync(path.join(managed, 'managed-settings.d', '30-team.json'), JSON.stringify(dropIn));
  return box;
}

test('builtin: the official LSP plugin in managed settings is detected as the built-in LSP tool', () => {
  const r = run(builtinBox(), 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), true);
  assert.match(reason(r), /LSP\(operation: "workspaceSymbol", query: "handleSubmit"/);
  assert.match(reason(r), /ToolSearch\("select:LSP"\)/);
  assert.doesNotMatch(reason(r), /mcp__cclsp__/);
});

test('builtin: a project without a file of an enabled language server has no provider, so grep only warns', () => {
  const r = run(builtinBox({ marker: null }), 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), false);
});

test('builtin: a plugin counts only with its own project file (pyright: pyproject.toml, not package.json)', () => {
  const tsOff = { enabledPlugins: { 'typescript-lsp@claude-plugins-official': false } };
  assert.equal(denied(run(builtinBox({ dropIn: tsOff, marker: 'package.json' }), 'bash-grep-block.js', symbolGrep)), false);
  assert.equal(denied(run(builtinBox({ dropIn: tsOff, marker: 'pyproject.toml' }), 'bash-grep-block.js', symbolGrep)), true);
});

test('builtin: an LSP plugin without known project files (no server in the image) counts nowhere', () => {
  const box = builtinBox({ marker: 'Cargo.toml', dropIn: { enabledPlugins: {
    'typescript-lsp@claude-plugins-official': false, 'pyright-lsp@claude-plugins-official': false,
    'rust-analyzer-lsp@claude-plugins-official': true } } });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), false);
});

test('builtin: a drop-in that turns the LSP plugins off leaves no provider, so grep only warns', () => {
  const box = builtinBox({ dropIn: { enabledPlugins: {
    'typescript-lsp@claude-plugins-official': false, 'pyright-lsp@claude-plugins-official': false } } });
  const r = run(box, 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), false);
});

test('builtin: the typescript-lsp plugin in user settings no longer counts as cclsp', () => {
  const box = sandbox();
  fs.writeFileSync(path.join(box.home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
  fs.mkdirSync(path.join(box.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(box.home, '.claude', 'settings.json'), JSON.stringify({
    enabledPlugins: { 'typescript-lsp@claude-plugins-official': true } }));
  fs.writeFileSync(path.join(box.project, 'package.json'), '{}');
  const r = run(box, 'bash-grep-block.js', symbolGrep);
  assert.doesNotMatch(reason(r) + context(r), /mcp__cclsp__/);
  assert.match(reason(r) + context(r), /LSP\(operation:/);
});

test('builtin: a successful LSP call warms up, then grep only warns', () => {
  const box = builtinBox();
  run(box, 'lsp-usage-tracker.js', {
    tool_name: 'LSP',
    tool_input: { operation: 'documentSymbol', filePath: 'src/a.ts', line: 1, character: 1 },
    tool_response: { result: 'computeTotal (Function) - Line 1' },
  });
  const r = run(box, 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), false);
  assert.match(context(r), /handleSubmit/);
});

test('builtin: an LSP call that failed does not warm up', () => {
  const box = builtinBox();
  run(box, 'lsp-usage-tracker.js', {
    tool_name: 'LSP', tool_input: { operation: 'hover', filePath: 'src/a.ts', line: 1, character: 1 },
    tool_response: 'Error: No LSP server available for file type .ts',
  });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), true);
});

test('builtin: a ToolSearch that loaded LSP lifts the grep block', () => {
  const box = builtinBox();
  run(box, 'lsp-usage-tracker.js', {
    tool_name: 'ToolSearch', tool_input: { query: 'select:LSP' }, tool_response: { matches: ['LSP'] },
  });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), false);
});

test('builtin: a ToolSearch that loaded something else keeps the block', () => {
  const box = builtinBox();
  run(box, 'lsp-usage-tracker.js', {
    tool_name: 'ToolSearch', tool_input: { query: 'select:WebFetch' }, tool_response: { matches: ['WebFetch'] },
  });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), true);
});

test('builtin: the read warmup names a concrete LSP call for the file', () => {
  const box = builtinBox();
  fs.writeFileSync(path.join(box.project, 'src', 'a.ts'), 'export const a = 1;\n');
  const r = run(box, 'lsp-first-read-guard.js', { tool_name: 'Read', tool_input: { file_path: path.join(box.project, 'src', 'a.ts') } });
  assert.match(context(r), /LSP\(operation: "documentSymbol", filePath: ".*src\/a\.ts", line: 1, character: 1\)/);
});

test('builtin: the pre-delegation refusal names the active provider, not cclsp', () => {
  const box = builtinBox();
  const r = run(box, 'lsp-pre-delegation.js', {
    tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', isolation: 'worktree', prompt: 'x'.repeat(300) },
  });
  assert.equal(denied(r), true);
  assert.doesNotMatch(reason(r), /mcp__cclsp__/);
  assert.match(reason(r), /LSP\(operation: "workspaceSymbol"/);
  writeLspFlag(box, { warmup_done: true });
});

// like bash-grep-block's own rule, nothing when there is nothing to call (no provider, e.g. all
// *-lsp plugins switched off): the worktree agent starts, without a refusal and without a hint.
test('builtin: without any LSP provider a worktree agent is neither refused nor hinted', () => {
  const box = builtinBox({ dropIn: { enabledPlugins: {
    'typescript-lsp@claude-plugins-official': false, 'pyright-lsp@claude-plugins-official': false } } });
  const agent = { tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', isolation: 'worktree', prompt: 'x'.repeat(300) } };
  const first = run(box, 'lsp-pre-delegation.js', agent);
  assert.equal(denied(first), false);
  assert.equal(first.stdout.trim(), '');
});

// where no LSP can answer (a docs, shell or Rust project), the LSP hints are noise that costs tokens:
// the four LSP-first hooks stay silent, and no text points to cclsp or Serena.
test('builtin: without an LSP provider the LSP-first hooks say nothing', () => {
  const box = builtinBox({ marker: null });
  fs.mkdirSync(path.join(box.project, 'src'), { recursive: true });
  fs.writeFileSync(path.join(box.project, 'src', 'a.ts'), 'export const a = 1;\n');
  const outs = [
    run(box, 'bash-grep-block.js', symbolGrep),
    run(box, 'lsp-first-guard.js', { tool_name: 'Grep', tool_input: { pattern: 'handleSubmit', path: 'src' } }),
    run(box, 'lsp-first-glob-guard.js', { tool_name: 'Glob', tool_input: { pattern: '**/*UserService*' } }),
    run(box, 'lsp-first-read-guard.js', { tool_name: 'Read', tool_input: { file_path: path.join(box.project, 'src', 'a.ts') } }),
  ];
  for (const r of outs) assert.equal(r.stdout.trim(), '', r.stdout);
});

test('builtin: the big-read hint names no cclsp tool', () => {
  const box = builtinBox();
  fs.mkdirSync(path.join(box.project, 'src'), { recursive: true });
  const file = path.join(box.project, 'src', 'big.ts');
  fs.writeFileSync(file, Array.from({ length: 900 }, (_, i) => `export const v${i} = ${i};`).join('\n'));
  const r = run(box, 'big-read-guard.js', { tool_name: 'Read', tool_input: { file_path: file } });
  assert.equal(denied(r), true);
  assert.doesNotMatch(reason(r), /find_workspace_symbols|find_definition|cclsp|Serena/);
});

test('builtin: with the built-in LSP the Grep hint names no cclsp tool', () => {
  const r = run(builtinBox(), 'lsp-first-guard.js', { tool_name: 'Grep', tool_input: { pattern: 'handleSubmit', path: 'src' } });
  const out = context(r);
  assert.match(out, /LSP\(operation: "/);
  assert.doesNotMatch(out, /find_references|find_definition|find_workspace_symbols|cclsp|Serena/);
});
