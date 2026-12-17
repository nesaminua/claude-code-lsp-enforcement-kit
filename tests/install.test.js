'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { sandbox } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const BACKUP = 'settings.json.lsp-kit-bak-';

function install(box) {
  const r = spawnSync('bash', [path.join(ROOT, 'install.sh')], {
    env: { ...process.env, HOME: box.home, CLAUDE_CONFIG_DIR: '' }, encoding: 'utf8',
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

test('DS-1: an unparseable settings.json aborts the install and stays byte-identical', () => {
  const box = sandbox();
  const settings = path.join(box.home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  const broken = '{ "permissions": { "allow": ["Bash(ls)"] }, "env": { "A": "1" }, }\n';
  fs.writeFileSync(settings, broken);
  const r = spawnSync('bash', [path.join(ROOT, 'install.sh')], { env: { ...process.env, HOME: box.home }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.equal(fs.readFileSync(settings, 'utf8'), broken);
});

test('DS-1: the installer backs up settings.json before writing it', () => {
  const box = sandbox();
  const settings = path.join(box.home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, '{"env":{"A":"1"}}');
  const { settings: after } = install(box);
  assert.deepEqual(after.env, { A: '1' });
  const backups = fs.readdirSync(path.dirname(settings)).filter((f) => f.startsWith(BACKUP));
  assert.equal(backups.length, 1);
  assert.equal(fs.statSync(path.join(path.dirname(settings), backups[0])).mode & 0o077, 0);
  assert.equal(fs.readFileSync(path.join(path.dirname(settings), backups[0]), 'utf8'), '{"env":{"A":"1"}}');
});

test('DS-11: the backup is private, only the last 3 kit backups are kept, hand-made ones stay', () => {
  const box = sandbox();
  const dir = path.join(box.home, '.claude');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(dir, `${BACKUP}2026010${i}T000000000`), '{}');
  // Backups an early v2.4 build wrote under the plain .bak- prefix count as the kit's own.
  fs.writeFileSync(path.join(dir, 'settings.json.bak-20261216T134000123'), '{}');
  fs.writeFileSync(path.join(dir, 'settings.json.bak-zz-mine'), '{"mine":1}');
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"env":{"API_KEY":"x"}}', { mode: 0o600 });
  install(box);
  assert.ok(fs.existsSync(path.join(dir, 'settings.json.bak-zz-mine')));
  assert.equal(fs.existsSync(path.join(dir, 'settings.json.bak-20261216T134000123')), false);
  const backups = fs.readdirSync(dir).filter((f) => f.startsWith(BACKUP)).sort();
  assert.equal(backups.length, 3);
  const newest = path.join(dir, backups[backups.length - 1]);
  assert.equal(fs.readFileSync(newest, 'utf8'), '{"env":{"API_KEY":"x"}}');
  assert.equal(fs.statSync(newest).mode & 0o077, 0);
});

test('R2-3: a re-run that changes nothing writes no backup', () => {
  const box = sandbox();
  install(box);
  install(box);
  const dir = path.join(box.home, '.claude');
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith(BACKUP)).length, 0);
});

test('DS-7: a kit hook under a customised matcher is not added twice', () => {
  const box = sandbox();
  const settings = path.join(box.home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify({ hooks: { PreToolUse: [
    { matcher: 'Bash|Shell', hooks: [{ type: 'command', command: 'node ~/.claude/hooks/bash-grep-block.js' }] },
  ] } }));
  const { settings: after } = install(box);
  const entries = after.hooks.PreToolUse.filter((e) => e.hooks.some((h) => h.command.endsWith('/bash-grep-block.js')));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].matcher, 'Bash|Shell');
});

const oldInstaller = spawnSync('git', ['-C', ROOT, 'show', 'v2.3.3:install.sh'], { encoding: 'utf8' });

test('upgrade from a v2.3 install adds the ToolSearch tracker entry', {
  skip: oldInstaller.status !== 0 && 'v2.3.3 tag not available (tarball or shallow clone)',
}, () => {
  const box = sandbox();
  const old = oldInstaller;
  const oldScript = path.join(box.root, 'install-old.sh');
  fs.writeFileSync(oldScript, old.stdout.replace('SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"', `SCRIPT_DIR="${ROOT}"`));
  const r = spawnSync('bash', [oldScript], { env: { ...process.env, HOME: box.home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { settings } = install(box);
  assert.equal(count(settings.hooks.PostToolUse, 'ToolSearch', 'lsp-usage-tracker.js'), 1);
  assert.equal(settings.hooks.PostToolUse.filter((e) => e.hooks.some((h) => h.command.endsWith('lsp-usage-tracker.js'))).length, 2);
});

// #8: with CLAUDE_CONFIG_DIR the CLI reads settings, plugins and .claude.json from there,
// so the installer puts the hooks there and the commands name that path.
test('#8: CLAUDE_CONFIG_DIR gets the hooks, the settings and commands that point at it', () => {
  const box = sandbox();
  const config = path.join(box.root, 'my config');
  const r = spawnSync('bash', [path.join(ROOT, 'install.sh')], {
    env: { ...process.env, HOME: box.home, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(config, 'hooks', 'lib', 'claude-dir.js')));
  assert.equal(fs.existsSync(path.join(box.home, '.claude', 'settings.json')), false);
  const settings = JSON.parse(fs.readFileSync(path.join(config, 'settings.json'), 'utf8'));
  const commands = settings.hooks.PreToolUse.flatMap((e) => e.hooks.map((h) => h.command));
  assert.ok(commands.includes(`node ${JSON.stringify(path.join(config, 'hooks', 'bash-grep-block.js'))}`));
  assert.ok(commands.every((c) => !c.includes('~/.claude')));
  const run = spawnSync('sh', ['-c', commands[0]], { input: '{}', encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('#8: without CLAUDE_CONFIG_DIR the commands stay ~/.claude/hooks, so re-installs add no twin', () => {
  const { settings } = install(sandbox());
  const commands = settings.hooks.PreToolUse.flatMap((e) => e.hooks.map((h) => h.command));
  assert.ok(commands.includes('node ~/.claude/hooks/bash-grep-block.js'));
});
