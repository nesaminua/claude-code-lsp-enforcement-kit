'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const HOOKS = path.join(__dirname, '..', 'hooks');

// Each test gets its own HOME (state, MCP config) and TMPDIR (warn-once markers, reread ledger),
// with cclsp registered so provider-aware messages have something to name.
function sandbox() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-kit-test-')));
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const project = path.join(root, 'project');
  for (const dir of [home, tmp, path.join(project, 'src')]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { cclsp: {} } }));
  return { root, home, tmp, project };
}

function run(box, hook, input, extraEnv = {}) {
  const res = spawnSync('node', [path.join(HOOKS, hook)], {
    input: JSON.stringify({ session_id: 'test-session', cwd: box.project, ...input }),
    cwd: box.project,
    env: { ...process.env, HOME: box.home, USERPROFILE: box.home, TMPDIR: box.tmp, ...extraEnv },
    encoding: 'utf8',
  });
  let json = null;
  try { json = res.stdout.trim() ? JSON.parse(res.stdout.trim()) : null; } catch { json = { unparsed: res.stdout }; }
  return { code: res.status, stdout: res.stdout, stderr: res.stderr, json };
}

const denied = (r) => r.json?.hookSpecificOutput?.permissionDecision === 'deny' || r.json?.decision === 'block' || r.code === 2;
const context = (r) => r.json?.hookSpecificOutput?.additionalContext || '';

function lines(n) {
  return Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
}

// Same flag file lsp-usage-tracker.js writes: ~/.claude/state/lsp-ready-<md5(cwd)[0:12]>.
function writeLspFlag(box, flag) {
  const dir = path.join(box.home, '.claude', 'state');
  fs.mkdirSync(dir, { recursive: true });
  const hash = crypto.createHash('md5').update(box.project).digest('hex').slice(0, 12);
  fs.writeFileSync(path.join(dir, `lsp-ready-${hash}`), JSON.stringify({ timestamp: Date.now(), ...flag }));
}

module.exports = { sandbox, run, denied, context, lines, writeLspFlag };
