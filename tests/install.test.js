'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { sandbox } = require('./helpers');

const ROOT = path.join(__dirname, '..');

function install(box) {
  const r = spawnSync('bash', [path.join(ROOT, 'install.sh')], {
    env: { ...process.env, HOME: box.home }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return { out: r.stdout, settings: JSON.parse(fs.readFileSync(path.join(box.home, '.claude', 'settings.json'), 'utf8')) };
}

const count = (entries, matcher, file) =>
  entries.filter((e) => e.matcher === matcher && e.hooks.some((h) => h.command.endsWith(file))).length;

test('fresh install registers all 10 hooks', () => {
  const box = sandbox();
  const { out, settings } = install(box);
  assert.match(out, /Hooks installed: {2}10\/10/);
  const { PreToolUse: pre, PostToolUse: post } = settings.hooks;
  assert.equal(count(pre, 'Read', 'big-read-guard.js'), 1);
  assert.equal(count(pre, 'Read', 'reread-guard.js'), 1);
  assert.equal(count(post, 'Read', 'reread-guard.js'), 1);
  assert.equal(count(pre, 'Bash', 'bash-big-read-guard.js'), 1);
  assert.equal(count(post, 'ToolSearch', 'lsp-usage-tracker.js'), 1);
});

test('re-running the installer adds no duplicates', () => {
  const box = sandbox();
  const first = install(box).settings;
  const second = install(box).settings;
  assert.deepEqual(second.hooks, first.hooks);
});

test('upgrade from a v2.3 install adds the ToolSearch tracker entry', () => {
  const box = sandbox();
  const old = spawnSync('git', ['-C', ROOT, 'show', 'v2.3.3:install.sh'], { encoding: 'utf8' });
  assert.equal(old.status, 0, old.stderr);
  const oldScript = path.join(box.root, 'install-old.sh');
  fs.writeFileSync(oldScript, old.stdout.replace('SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"', `SCRIPT_DIR="${ROOT}"`));
  const r = spawnSync('bash', [oldScript], { env: { ...process.env, HOME: box.home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { settings } = install(box);
  assert.equal(count(settings.hooks.PostToolUse, 'ToolSearch', 'lsp-usage-tracker.js'), 1);
  assert.equal(settings.hooks.PostToolUse.filter((e) => e.hooks.some((h) => h.command.endsWith('lsp-usage-tracker.js'))).length, 2);
});
