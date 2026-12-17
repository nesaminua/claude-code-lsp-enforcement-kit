'use strict';

// A grep that lists files, counts or only tests for a match prints paths, numbers or nothing, so
// no LSP call replaces it and the guard lets it run. A command passes only when every grep in it
// lists; any content grep, or a grep the guard cannot place, keeps the old block. From #11.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sandbox, run, denied } = require('./helpers');

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
const blocked = (command) => denied(run(sandbox(), 'bash-grep-block.js', bash(command)));

// Quoted patterns: main already misses an unquoted symbol after a flag, which is #11's parser work.
const PASSES = [
  'grep -rl "getUserById" src/',
  'grep -rnl "getUserById" src/',
  'grep -c "handleSubmit" src/form.ts',
  'grep -q "UserService" src/api.ts && echo found',
  'grep --files-with-matches "getUserById" src/',
  'grep -L "getUserById" src/',
  'grep -E -l "getUserById|UserService" src/',
  'rg -l "getUserById" src',
  'rg --count-matches "UserService" src/',
  'ag -l "UserService" src',
  'ack -l "UserService" src',
  'find src -name "*.ts" -exec grep -l "getUserById" {} \\;',
];

const STILL_BLOCKED = [
  'grep -rn "getUserById" src/',
  'grep -l "getUserById" src | xargs grep -n "UserService"',
  'rg -L "getUserById" src/',
  'grep -e -l "getUserById" src/',
  'grep -m1 -rn "getUserById" src/',
  'echo "$(grep -n "getUserById" src/a.ts)"; grep -l "UserService" src',
];

for (const command of PASSES) {
  test(`listing grep runs: ${command}`, () => {
    assert.equal(blocked(command), false);
  });
}

for (const command of STILL_BLOCKED) {
  test(`content grep still blocked: ${command}`, () => {
    assert.equal(blocked(command), true);
  });
}
