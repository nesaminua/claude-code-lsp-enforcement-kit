'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, run, denied, lines } = require('./helpers');

const bash = (command, session_id) => ({ tool_name: 'Bash', tool_input: { command }, session_id });

// Claude Code saves a tool output too large for the context under <config>/projects/<project>/<session>/tool-results/
// and tells the model to read that file: refusing it costs a turn and the repeat reads it anyway.
function toolOutput(box) {
  const dir = path.join(box.home, '.claude', 'projects', '-work-app', 'session-1', 'tool-results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'b1x2y3.txt');
  fs.writeFileSync(file, lines(400));
  return file;
}

test('TO-1: a saved tool output is read whole without a refusal', () => {
  const box = sandbox();
  const file = toolOutput(box);
  assert.equal(denied(run(box, 'big-read-guard.js', { tool_name: 'Read', tool_input: { file_path: file } })), false);
  assert.equal(denied(run(box, 'bash-big-read-guard.js', bash(`cat ${file}`, 's'))), false);
});

test('TO-2: the same file outside the tool-results folder is still refused once', () => {
  const box = sandbox();
  const file = path.join(box.project, 'tool-results', 'b1x2y3.txt');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines(400));
  assert.equal(denied(run(box, 'big-read-guard.js', { tool_name: 'Read', tool_input: { file_path: file } })), true);
});

test('TO-3: CLAUDE_CONFIG_DIR moves the tool-results folder too', () => {
  const box = sandbox();
  const config = path.join(box.root, 'config');
  const dir = path.join(config, 'projects', '-work-app', 'session-1', 'tool-results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'b1.txt');
  fs.writeFileSync(file, lines(400));
  const env = { CLAUDE_CONFIG_DIR: config };
  assert.equal(denied(run(box, 'big-read-guard.js', { tool_name: 'Read', tool_input: { file_path: file } }, env)), false);
  assert.equal(denied(run(box, 'big-read-guard.js', { tool_name: 'Read', tool_input: { file_path: toolOutput(box) } }, env)), true,
    'with a moved config dir, ~/.claude/projects is an ordinary folder');
});
