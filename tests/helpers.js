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
  // Stand-ins for the language servers the official *-lsp plugins start: a plugin counts only when its
  // server is on PATH. A test removes one to see the plugin not count.
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  for (const name of ['typescript-language-server', 'pyright-langserver', 'gopls', 'rust-analyzer', 'csharp-ls']) {
    fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n', { mode: 0o755 });
  }
  return { root, home, tmp, project, bin };
}

function run(box, hook, input, extraEnv = {}, spawnCwd = box.project) {
  const res = spawnSync(process.execPath, [path.join(HOOKS, hook)], {
    input: JSON.stringify({ session_id: 'test-session', cwd: box.project, ...input }),
    cwd: spawnCwd,
    env: { ...process.env, HOME: box.home, USERPROFILE: box.home, TMPDIR: box.tmp, TEMP: box.tmp, TMP: box.tmp, CLAUDE_PROJECT_DIR: box.project, CLAUDE_CONFIG_DIR: '', LSP_KIT_MANAGED_DIR: path.join(box.root, 'managed'), PATH: `${box.bin}${path.delimiter}${process.env.PATH}`, ...extraEnv },
    encoding: 'utf8',
    timeout: 10000,
  });
  let json = null;
  try { json = res.stdout.trim() ? JSON.parse(res.stdout.trim()) : null; } catch { json = { unparsed: res.stdout }; }
  return { code: res.status, stdout: res.stdout, stderr: res.stderr, json };
}

// Only the current PreToolUse form counts: top-level `decision: "block"` and exit 2 are deprecated.
const denied = (r) => r.json?.hookSpecificOutput?.permissionDecision === 'deny';
const context = (r) => r.json?.hookSpecificOutput?.additionalContext || '';
const reason = (r) => r.json?.hookSpecificOutput?.permissionDecisionReason || '';

function lines(n) {
  return Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
}

// Same flag file lsp-usage-tracker.js writes: ~/.claude/state/lsp-ready/lsp-ready-<md5(project + NUL + session)[0:12]>.
// `run` sends session 'test-session' unless the input names another.
function lspFlagFile(box, session = 'test-session', project = box.project) {
  const hash = crypto.createHash('md5').update(`${project}\0${session}`).digest('hex').slice(0, 12);
  return path.join(box.home, '.claude', 'state', 'lsp-ready', `lsp-ready-${hash}`);
}

function writeLspFlag(box, flag, session, project) {
  const file = lspFlagFile(box, session, project);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ cwd: project || box.project, timestamp: Date.now(), ...flag }));
}

module.exports = { sandbox, run, denied, context, reason, lines, writeLspFlag, lspFlagFile };
