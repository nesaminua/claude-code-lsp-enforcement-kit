'use strict';

// Where the built-in LSP tool counts: plugins enabled in any settings layer, managed included, and only in a
// project the plugin's language server can serve. Where no provider counts, the LSP hooks stay silent.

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

test('scope: the official LSP plugin in managed settings is detected as the built-in LSP tool', () => {
  const r = run(builtinBox(), 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), true);
  assert.match(reason(r), /LSP\(operation: "workspaceSymbol", query: "handleSubmit"/);
  assert.match(reason(r), /ToolSearch\("select:LSP"\)/);
  assert.doesNotMatch(reason(r), /mcp__cclsp__/);
});

test('scope: a project without a file of an enabled language server has no provider, so grep is not refused', () => {
  const r = run(builtinBox({ marker: null }), 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), false);
});

test('scope: rust-analyzer counts with a Cargo.toml', () => {
  const box = builtinBox({ marker: 'Cargo.toml', dropIn: { enabledPlugins: {
    'typescript-lsp@claude-plugins-official': false, 'pyright-lsp@claude-plugins-official': false,
    'rust-analyzer-lsp@claude-plugins-official': true } } });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), true);
});

test('scope: a plugin counts only with its own project file (pyright: pyproject.toml, not package.json)', () => {
  const tsOff = { enabledPlugins: { 'typescript-lsp@claude-plugins-official': false } };
  assert.equal(denied(run(builtinBox({ dropIn: tsOff, marker: 'package.json' }), 'bash-grep-block.js', symbolGrep)), false);
  assert.equal(denied(run(builtinBox({ dropIn: tsOff, marker: 'pyproject.toml' }), 'bash-grep-block.js', symbolGrep)), true);
});

test('scope: an LSP plugin without known project files counts nowhere', () => {
  const box = builtinBox({ marker: 'Cargo.toml', dropIn: { enabledPlugins: {
    'typescript-lsp@claude-plugins-official': false, 'pyright-lsp@claude-plugins-official': false,
    'example-lsp@claude-plugins-official': true } } });
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep)), false);
});

test('scope: a drop-in that turns the LSP plugins off leaves no provider, so grep is not refused', () => {
  const box = builtinBox({ dropIn: { enabledPlugins: {
    'typescript-lsp@claude-plugins-official': false, 'pyright-lsp@claude-plugins-official': false } } });
  const r = run(box, 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), false);
});

test('scope: the pre-delegation refusal names the active provider, not cclsp', () => {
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
test('scope: without any LSP provider a worktree agent is neither refused nor hinted', () => {
  const box = builtinBox({ dropIn: { enabledPlugins: {
    'typescript-lsp@claude-plugins-official': false, 'pyright-lsp@claude-plugins-official': false } } });
  const agent = { tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', isolation: 'worktree', prompt: 'x'.repeat(300) } };
  const first = run(box, 'lsp-pre-delegation.js', agent);
  assert.equal(denied(first), false);
  assert.equal(first.stdout.trim(), '');
});

// where no LSP can answer (a docs, shell or Rust project), the LSP hints are noise that costs tokens:
// the four LSP-first hooks stay silent, and no text points to cclsp or Serena.
test('scope: without an LSP provider the LSP-first hooks say nothing', () => {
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

test('scope: the big-read hint names no cclsp tool', () => {
  const box = builtinBox();
  fs.mkdirSync(path.join(box.project, 'src'), { recursive: true });
  const file = path.join(box.project, 'src', 'big.ts');
  fs.writeFileSync(file, Array.from({ length: 900 }, (_, i) => `export const v${i} = ${i};`).join('\n'));
  const r = run(box, 'big-read-guard.js', { tool_name: 'Read', tool_input: { file_path: file } });
  assert.equal(denied(r), true);
  assert.doesNotMatch(reason(r), /find_workspace_symbols|find_definition|cclsp|Serena/);
});

test('scope: with the built-in LSP the Grep hint names no cclsp tool', () => {
  const r = run(builtinBox(), 'lsp-first-guard.js', { tool_name: 'Grep', tool_input: { pattern: 'handleSubmit', path: 'src' } });
  const out = context(r);
  assert.match(out, /LSP\(operation: "/);
  assert.doesNotMatch(out, /find_references|find_definition|find_workspace_symbols|cclsp|Serena/);
  assert.ok(out.includes('find: LSP(operation: "workspaceSymbol", query: "handleSubmit"'));
  assert.ok(out.includes('uses: LSP(operation: "findReferences", filePath: <file from find>, line: <line from find>, character: <character from find>)'));
});

test('scope: a plugin whose language server is not installed counts nowhere', () => {
  const box = builtinBox();
  fs.unlinkSync(path.join(box.bin, 'typescript-language-server'));
  fs.unlinkSync(path.join(box.bin, 'pyright-langserver'));
  // Only the sandbox bin, so a server installed on the machine running the tests cannot stand in.
  assert.equal(denied(run(box, 'bash-grep-block.js', symbolGrep, { PATH: box.bin })), false);
});

test('scope: the Read-3 warning names no cclsp call with the built-in LSP', () => {
  const box = builtinBox();
  writeLspFlag(box, { warmup_done: true, nav_count: 0,
    read_files: [path.join(box.project, 'src', 'a.ts'), path.join(box.project, 'src', 'b.ts')] });
  const file = path.join(box.project, 'src', 'c.ts');
  fs.writeFileSync(file, 'export const c = 1;\n');
  const r = run(box, 'lsp-first-read-guard.js', { tool_name: 'Read', tool_input: { file_path: file } });
  assert.match(r.stdout, /WARNING \(Read 3\)/);
  assert.doesNotMatch(r.stdout, /cclsp|get_diagnostics/);
});
