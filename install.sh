#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
HOOKS_DIR="$CLAUDE_DIR/hooks"
RULES_DIR="$CLAUDE_DIR/rules"
STATE_DIR="$CLAUDE_DIR/state"
SETTINGS="$CLAUDE_DIR/settings.json"

echo "=== LSP Enforcement Kit — Install ==="
echo ""

# 1. Create directories
mkdir -p "$HOOKS_DIR" "$HOOKS_DIR/lib" "$RULES_DIR" "$STATE_DIR"
echo "[1/4] Directories ready"

# 2. Copy hooks + shared lib + rule
cp "$SCRIPT_DIR/hooks/"*.js "$HOOKS_DIR/"
cp "$SCRIPT_DIR/hooks/lib/"*.js "$HOOKS_DIR/lib/"
cp "$SCRIPT_DIR/rules/lsp-first.md" "$RULES_DIR/"
echo "[2/4] Copied 10 hooks + lib + 1 rule"

# 3. Merge into settings.json (node for safe JSON manipulation)
SETTINGS="$SETTINGS" CUSTOM_HOOKS_DIR="${CLAUDE_CONFIG_DIR:+$HOOKS_DIR}" node -e "
const fs = require('fs');
const path = process.env.SETTINGS;

// A settings.json that does not parse (BOM, comment, trailing comma) is never rewritten:
// merging into {} would wipe the user's permissions, env and other hooks.
let settings = {};
const original = fs.existsSync(path) ? fs.readFileSync(path, 'utf8') : '';
if (original.trim()) {
  try { settings = JSON.parse(original); } catch (e) {
    console.error('settings.json is not valid JSON, not touching it: ' + e.message);
    console.error('Fix it (or move it away) and re-run the installer.');
    process.exit(1);
  }
}

// Enable plugin
if (!settings.enabledPlugins) settings.enabledPlugins = {};
settings.enabledPlugins['typescript-lsp@claude-plugins-official'] = true;

// Hook entries to add. With CLAUDE_CONFIG_DIR the hooks live there, so the command names that
// path; without it the command stays the one earlier installs wrote, so a re-install adds no twin.
const cmd = (file) => process.env.CUSTOM_HOOKS_DIR
  ? 'node ' + JSON.stringify(process.env.CUSTOM_HOOKS_DIR + '/' + file)
  : 'node ~/.claude/hooks/' + file;
// Bash, and the MCP tools context-mode runs shell commands through.
const SHELL_TOOLS = 'Bash|mcp__.*__ctx_(execute|batch|batch_execute)';
const GREP_GUARD = cmd('bash-grep-block.js');
const preToolUse = [
  { matcher: 'Grep', hooks: [{ type: 'command', command: cmd('lsp-first-guard.js') }] },
  { matcher: 'Glob', hooks: [{ type: 'command', command: cmd('lsp-first-glob-guard.js') }] },
  { matcher: SHELL_TOOLS, hooks: [{ type: 'command', command: GREP_GUARD }] },
  { matcher: 'Read', hooks: [{ type: 'command', command: cmd('lsp-first-read-guard.js') }] },
  { matcher: 'Agent', hooks: [{ type: 'command', command: cmd('lsp-pre-delegation.js') }] },
  { matcher: 'Read', hooks: [{ type: 'command', command: cmd('big-read-guard.js') }] },
  { matcher: 'Read', hooks: [{ type: 'command', command: cmd('reread-guard.js') }] },
  { matcher: 'Bash', hooks: [{ type: 'command', command: cmd('bash-big-read-guard.js') }] },
];

// Every LSP provider, standalone or plugin-wrapped: the string getTrackerToolNameRegex() returns.
const TRACKER = cmd('lsp-usage-tracker.js');
const LSP_TOOLS = 'LSP|mcp__(plugin_[^_]+_)?(cclsp|serena)__.*';
const OLD_LSP_TOOLS = [
  'mcp__cclsp__find_definition|mcp__cclsp__find_references|mcp__cclsp__find_workspace_symbols|mcp__cclsp__find_implementation|mcp__cclsp__get_hover|mcp__cclsp__get_diagnostics|mcp__cclsp__get_incoming_calls|mcp__cclsp__get_outgoing_calls',
  'mcp__(plugin_[^_]+_)?(cclsp|serena)__.*',
];

const postToolUse = [
  { matcher: LSP_TOOLS, hooks: [{ type: 'command', command: TRACKER }] },
  { matcher: 'ToolSearch', hooks: [{ type: 'command', command: TRACKER }] },
  { matcher: 'Read', hooks: [{ type: 'command', command: cmd('reread-guard.js') }] },
];

const sessionStart = [
  { hooks: [{ type: 'command', command: cmd('lsp-session-reset.js') }] },
];

if (!settings.hooks) settings.hooks = {};
if (!settings.hooks.PreToolUse) settings.hooks.PreToolUse = [];
if (!settings.hooks.PostToolUse) settings.hooks.PostToolUse = [];
if (!settings.hooks.SessionStart) settings.hooks.SessionStart = [];

// Older trackers matched standalone cclsp only (before v2.4), or MCP tools only (v2.4, no
// built-in LSP tool): widen that entry in place.
for (const entry of settings.hooks.PostToolUse) {
  if (entry && OLD_LSP_TOOLS.includes(entry.matcher) &&(entry.hooks || []).some(h => h && h.command === TRACKER)) {
    entry.matcher = LSP_TOOLS;
  }
}

// Before v2.7 the grep guard matched Bash only: widen that entry in place.
for (const entry of settings.hooks.PreToolUse) {
  if (entry && entry.matcher === 'Bash' && (entry.hooks || []).length === 1 && entry.hooks[0].command === GREP_GUARD) {
    entry.matcher = SHELL_TOOLS;
  }
}

// Dedupe by command: a kit hook the user moved to another matcher is not added again.
// The tracker is the one command with two entries (LSP tools, ToolSearch), so it keys on both.
function hasHook(arr, command, matcher) {
  const byMatcher = command === TRACKER;
  return arr.some(entry =>
    (!byMatcher || entry.matcher === matcher) &&
    entry.hooks && entry.hooks.some(h => h.command === command)
  );
}

for (const entry of preToolUse) {
  if (!hasHook(settings.hooks.PreToolUse, entry.hooks[0].command, entry.matcher)) {
    settings.hooks.PreToolUse.push(entry);
  }
}

for (const entry of postToolUse) {
  if (!hasHook(settings.hooks.PostToolUse, entry.hooks[0].command, entry.matcher)) {
    settings.hooks.PostToolUse.push(entry);
  }
}

// SessionStart matchers filter on the session source (startup, resume, clear, compact, fork),
// so the matcher 'true' written by installs before v2.3.3 never fired. Drop it on upgrade.
for (const entry of settings.hooks.SessionStart) {
  if (entry && entry.matcher === 'true' && Array.isArray(entry.hooks)
      && entry.hooks.some(h => h && h.command === sessionStart[0].hooks[0].command)) {
    delete entry.matcher;
  }
}

for (const entry of sessionStart) {
  if (!hasHook(settings.hooks.SessionStart, entry.hooks[0].command)) {
    settings.hooks.SessionStart.push(entry);
  }
}

const next = JSON.stringify(settings, null, 2);
if (next === original) {
  console.log('[3/4] settings.json already up to date, not rewritten');
  process.exit(0);
}
// The backup holds whatever settings.json holds (env keys included): private, and only the kit's own
// last 3 are kept. Its own prefix, so a backup the user made by hand is never pruned.
if (original) {
  const dir = require('path').dirname(path);
  const prefix = 'settings.json.lsp-kit-bak-';
  const backup = require('path').join(dir, prefix + new Date().toISOString().replace(/[-:.]/g, '').slice(0, 18));
  fs.writeFileSync(backup, original, { mode: 0o600, flag: 'wx' });
  // An early v2.4 build wrote settings.json.bak-<yyyymmddThhmmss[mmm]>: those count as the kit's own too.
  const kitBackup = f => f.startsWith(prefix) || /^settings\\.json\\.bak-\\d{8}T\\d{6}(\\d{3})?$/.test(f);
  const backups = fs.readdirSync(dir).filter(kitBackup).sort();
  for (const old of backups.slice(0, -3)) fs.unlinkSync(require('path').join(dir, old));
  console.log('      backup: ' + backup);
}
fs.writeFileSync(path, next);
console.log('[3/4] settings.json updated (merged, not overwritten)');
"

# 4. Verify
echo "[4/4] Verifying..."
HOOKS_COUNT=$(ls "$HOOKS_DIR"/lsp-*.js "$HOOKS_DIR"/bash-grep-block.js "$HOOKS_DIR"/bash-big-read-guard.js \
  "$HOOKS_DIR"/big-read-guard.js "$HOOKS_DIR"/reread-guard.js 2>/dev/null | wc -l | tr -d ' ')
RULE_OK=$( [ -f "$RULES_DIR/lsp-first.md" ] && echo "yes" || echo "no" )
PLUGIN_OK=$(node -e "
  const s = JSON.parse(require('fs').readFileSync('$SETTINGS','utf8'));
  console.log(s.enabledPlugins?.['typescript-lsp@claude-plugins-official'] ? 'yes' : 'no');
")

echo ""
echo "  Hooks installed:  $HOOKS_COUNT/10"
echo "  Rule installed:   $RULE_OK"
echo "  Plugin enabled:   $PLUGIN_OK"
echo "  State directory:  $([ -d "$STATE_DIR" ] && echo 'yes' || echo 'no')"
echo ""

if [ "$HOOKS_COUNT" -eq 10 ] && [ "$RULE_OK" = "yes" ] && [ "$PLUGIN_OK" = "yes" ]; then
  echo "Done. Restart Claude Code to activate."
else
  echo "WARNING: Some components missing. Check output above."
fi
