'use strict';

// #8: with CLAUDE_CONFIG_DIR, .claude.json and settings.json live in that directory
// (code.claude.com/docs/en/claude-directory). The hooks read the providers there and keep their
// state there, so a moved config is not mistaken for "no LSP".

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, run, denied } = require('./helpers');

const symbolGrep = { tool_name: 'Bash', tool_input: { command: 'grep -rn "getUserById" src/' } };

function movedConfig() {
  const box = sandbox();
  fs.writeFileSync(path.join(box.home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
  const config = path.join(box.root, 'config');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, '.claude.json'), JSON.stringify({ mcpServers: { cclsp: {} } }));
  return { box, config };
}

test('config dir: cclsp registered only in $CLAUDE_CONFIG_DIR/.claude.json is found', () => {
  const { box, config } = movedConfig();
  const r = run(box, 'bash-grep-block.js', symbolGrep, { CLAUDE_CONFIG_DIR: config });
  assert.ok(denied(r));
  assert.match(r.stdout, /mcp__cclsp__find_workspace_symbols/);
});

test('config dir: without the variable the same box has no provider and stays silent', () => {
  const { box } = movedConfig();
  const r = run(box, 'bash-grep-block.js', symbolGrep);
  assert.equal(denied(r), false);
});

test('config dir: hook state is kept under $CLAUDE_CONFIG_DIR/state', () => {
  const { box, config } = movedConfig();
  const tracked = { tool_name: 'mcp__cclsp__find_workspace_symbols', tool_input: { query: 'x' }, tool_response: { content: [] } };
  run(box, 'lsp-usage-tracker.js', tracked, { CLAUDE_CONFIG_DIR: config });
  assert.ok(fs.existsSync(path.join(config, 'state')));
  assert.equal(fs.existsSync(path.join(box.home, '.claude', 'state')), false);
});
