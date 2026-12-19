'use strict';

/**
 * detect-lsp-provider.js — shared helper for LSP enforcement hooks
 *
 * Detects which LSP-providing MCP servers the user has installed and
 * maps high-level navigation intents ("find definition", "find references")
 * to the correct provider-specific tool names.
 *
 * Supports:
 *   - built-in      (Claude Code's own `LSP` tool, fed by the official *-lsp
 *                    plugins: typescript-lsp, pyright-lsp, gopls-lsp, ...)
 *   - cclsp         (standalone MCP server)
 *   - Serena        (https://github.com/oraios/serena — MIT, high-level
 *                    symbol tools, multi-language)
 *   - generic       (fallback — shows neutral hints)
 *
 * Why provider-aware? Before this helper, block messages hardcoded
 * `mcp__cclsp__*` tool names. Users running Serena (or both) saw broken
 * suggestions like "use mcp__cclsp__find_workspace_symbols" even though
 * their LSP tools were actually `mcp__serena__find_symbol`.
 *
 * Detection reads Claude Code config files only (user, project and managed settings). No network,
 * no MCP runtime introspection, no dependency on either provider being
 * installed.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { claudeDir, claudeJson } = require('./claude-dir');

const HOME = os.homedir();

// ── Provider registry ──────────────────────────────────────────────────────
// Each entry maps abstract navigation intents to concrete tool names.
// Add new providers here when their MCP servers become popular.
//
// Claude Code MCP tool naming has two forms (verified via anthropics/claude-code docs):
//   mcp__<server>__<tool>                          — standalone server (in ~/.claude.json mcpServers)
//   mcp__plugin_<plugin>_<server>__<tool>          — plugin-bundled server
//
// We handle both by matching the server-name token anywhere after an `mcp__`
// prefix, rather than requiring a fixed prefix string.
const PROVIDERS = {
  // Claude Code's own `LSP` tool: one tool, the operation is an argument, and every operation
  // needs a file and a 1-based position (workspaceSymbol takes a query too). No MCP prefix.
  builtin: {
    label:        'built-in LSP',
    prefix:       '',
    toolName:     'LSP',
    tools: {
      definition:       'goToDefinition',
      references:       'findReferences',
      symbol_search:    'workspaceSymbol',
      implementation:   'goToImplementation',
      hover:            'hover',
      diagnostics:      null,
      incoming_calls:   'incomingCalls',
      outgoing_calls:   'outgoingCalls',
      overview:         'documentSymbol',
    },
    warmup: { tool: 'documentSymbol', note: "lists the file's symbols and starts its language server" },
  },
  cclsp: {
    label:        'cclsp',
    // Preferred prefix for generating NEW suggestions (standalone form).
    prefix:       'mcp__cclsp__',
    // Server-name token for matching EXISTING tool calls. Matches both
    // `mcp__cclsp__*` and `mcp__plugin_*cclsp*__*` variants.
    matchToken:   'cclsp',
    // abstract intent → cclsp tool name
    tools: {
      definition:       'find_definition',
      references:       'find_references',
      symbol_search:    'find_workspace_symbols',
      implementation:   'find_implementation',
      hover:            'get_hover',
      diagnostics:      'get_diagnostics',
      incoming_calls:   'get_incoming_calls',
      outgoing_calls:   'get_outgoing_calls',
    },
    // First call to make on session start — primes the TS project
    warmup: { tool: 'get_diagnostics', note: 'primes TS server (cclsp upstream bug #43 workaround)' },
  },
  serena: {
    label:        'Serena',
    prefix:       'mcp__serena__',
    matchToken:   'serena',
    tools: {
      // Serena's find_symbol is unified: returns definitions with optional body
      definition:       'find_symbol',
      references:       'find_referencing_symbols',
      symbol_search:    'find_symbol',
      // Serena has no direct cclsp equivalents for these, fall back to find_symbol
      implementation:   'find_symbol',
      hover:             null,
      diagnostics:       null,
      incoming_calls:   'find_referencing_symbols',
      outgoing_calls:    null,
      // Serena-only: high-level "start here" tool
      overview:         'get_symbols_overview',
    },
    // Serena's recommended "first tool to call when understanding a file"
    warmup: { tool: 'get_symbols_overview', note: "Serena's 'first tool to understand a file'" },
  },
};

// ── Config-file readers ────────────────────────────────────────────────────
function readJsonSilent(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function collectMcpServerNames() {
  const names = new Set();
  const candidates = [
    claudeJson(),                              // primary Claude Code MCP config
    path.join(claudeDir(), 'settings.json'),
    path.join(claudeDir(), 'mcp.json'),
    path.join(HOME, '.mcp.json'),              // project-level (cwd fallback)
    path.join(process.cwd(), '.mcp.json'),
  ];

  for (const p of candidates) {
    const data = readJsonSilent(p);
    const servers = data?.mcpServers;
    if (servers && typeof servers === 'object') {
      for (const name of Object.keys(servers)) {
        names.add(String(name).toLowerCase());
      }
    }
  }

  return names;
}

// The official *-lsp plugins (typescript-lsp, pyright-lsp, gopls-lsp, ...) declare lspServers,
// which Claude Code serves through its built-in LSP tool. They do not bundle cclsp.
// Their switches are merged the way Claude Code merges settings: user, project, local, then managed
// (main file, then the drop-ins in managed-settings.d in name order), a later layer winning per key.
// Teams often enable them only in managed settings.
const MANAGED_DIR = process.env.LSP_KIT_MANAGED_DIR
  || (process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode'
    : process.platform === 'win32' ? 'C:\\Program Files\\ClaudeCode' : '/etc/claude-code');
const OFFICIAL_LSP_PLUGIN = /-lsp@claude-plugins-official$/;

// The top-level project files that show a plugin's language server has work there. A plugin not
// listed counts nowhere: in a project without such a file (docs, shell, another language) an LSP
// call finds nothing, so blocking grep there would only cost turns.
const LSP_PROJECT_FILES = {
  'typescript-lsp': ['tsconfig.json', 'jsconfig.json', 'package.json'],
  'pyright-lsp': ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'Pipfile', 'pyrightconfig.json'],
  'gopls-lsp': ['go.mod', 'go.work'],
  'rust-analyzer-lsp': ['Cargo.toml'],
  'csharp-lsp': ['*.sln', '*.slnx', '*.csproj'],
};

// `*.sln` and `*.csproj` often sit below the root (src/App/App.csproj): look two levels down. The
// folder cap keeps a hook cheap when it runs somewhere huge, like a home directory.
const MARKER_DEPTH = 2;
const MARKER_MAX_DIRS = 200;
const SKIPPED_DIRS = /^(\..*|node_modules|bin|obj)$/i;

function hasFileWithSuffix(root, suffixes) {
  const queue = [{ dir: root, depth: 0 }];
  for (let i = 0; i < queue.length && i < MARKER_MAX_DIRS; i++) {
    const { dir, depth } = queue[i];
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    if (entries.some((e) => !e.isDirectory() && suffixes.some((s) => e.name.endsWith(s)))) return true;
    if (depth === MARKER_DEPTH) continue;
    for (const e of entries) {
      if (e.isDirectory() && !SKIPPED_DIRS.test(e.name)) queue.push({ dir: path.join(dir, e.name), depth: depth + 1 });
    }
  }
  return false;
}

// The server each plugin starts (its lspServers command). Without it on PATH the plugin is enabled but
// LSP cannot answer, so it must not count.
const LSP_SERVER = {
  'typescript-lsp': 'typescript-language-server',
  'pyright-lsp': 'pyright-langserver',
  'gopls-lsp': 'gopls',
  'rust-analyzer-lsp': 'rust-analyzer',
  'csharp-lsp': 'csharp-ls',
};

function onPath(command) {
  const exts = process.platform === 'win32' ? ['.cmd', '.exe', ''] : [''];
  return String(process.env.PATH || '').split(path.delimiter).some((dir) => dir && exts.some((ext) => {
    try { fs.accessSync(path.join(dir, command + ext), fs.constants.X_OK); return true; } catch { return false; }
  }));
}

function hasLspPlugin() {
  const project = String(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const layers = [
    path.join(claudeDir(), 'settings.json'),
    path.join(project, '.claude', 'settings.json'),
    path.join(project, '.claude', 'settings.local.json'),
    path.join(MANAGED_DIR, 'managed-settings.json'),
  ];
  try {
    const dropIns = path.join(MANAGED_DIR, 'managed-settings.d');
    for (const name of fs.readdirSync(dropIns).filter((n) => n.endsWith('.json')).sort()) layers.push(path.join(dropIns, name));
  } catch { /* no drop-ins */ }
  const enabled = {};
  for (const file of layers) {
    const plugins = readJsonSilent(file)?.enabledPlugins;
    if (plugins && typeof plugins === 'object') Object.assign(enabled, plugins);
  }
  // `*.csproj` and the like are named after the project: matched by suffix, the rest by exact name
  const has = (names) => {
    const suffixes = names.filter((n) => n.startsWith('*')).map((n) => n.slice(1));
    if (suffixes.length > 0 && hasFileWithSuffix(project, suffixes)) return true;
    return names.some((n) => !n.startsWith('*') && fs.existsSync(path.join(project, n)));
  };
  return Object.entries(enabled).some(([key, on]) => {
    if (on !== true || !OFFICIAL_LSP_PLUGIN.test(key)) return false;
    const name = key.split('@')[0];
    const markers = LSP_PROJECT_FILES[name];
    return Boolean(markers) && has(markers) && onPath(LSP_SERVER[name]);
  });
}

function callName(prov, tool) {
  return prov.toolName || `${prov.prefix}${tool}`;
}

// The built-in tool needs a position even for a symbol search; line 1, character 1 of any
// project file is enough for workspaceSymbol.
function renderSymbolCall(prov, tool, symbol) {
  if (!prov.toolName) return `${prov.prefix}${tool}("${symbol}")`;
  const search = `${prov.toolName}(operation: "workspaceSymbol", query: "${symbol}", filePath: "<any project file>", line: 1, character: 1)`;
  return tool === 'workspaceSymbol' ? search : `${search}, then ${tool} at the hit`;
}

function renderFileCall(prov, tool, file) {
  if (!prov.toolName) return `${prov.prefix}${tool}("${file}")`;
  return `${prov.toolName}(operation: "${tool}", filePath: "${file}", line: 1, character: 1)`;
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Returns an array of provider keys active on this machine, e.g. ['cclsp'],
 * ['serena'], ['cclsp', 'serena'], or [] if none detected.
 */
function detectProviders() {
  const active = new Set();
  const mcpNames = collectMcpServerNames();

  if (hasLspPlugin()) active.add('builtin');

  if (mcpNames.has('cclsp')) active.add('cclsp');

  // Serena: standalone MCP server registered under the conventional key
  if (mcpNames.has('serena')) {
    active.add('serena');
  }

  return Array.from(active);
}

/**
 * Build a multi-line suggestion block for a given symbol and navigation intent.
 * Shows suggestions for ALL detected providers (or a generic hint if none).
 *
 * @param {string} symbol  The code symbol to navigate to
 * @param {string} intent  One of: 'definition', 'references', 'symbol_search',
 *                         'implementation', 'overview'
 * @param {string} indent  Leading whitespace for each line (default "  ")
 */
function buildSuggestion(symbol, intent, indent = '  ') {
  const providers = detectProviders();

  if (providers.length === 0) {
    return (
      `${indent}(no LSP for this project: plain search is fine)`
    );
  }

  const lines = [];
  for (const key of providers) {
    const prov = PROVIDERS[key];
    if (!prov) continue;
    const toolName = prov.tools[intent] || prov.tools.symbol_search;
    if (!toolName) continue;
    lines.push(`${indent}${renderSymbolCall(prov, toolName, symbol)}  (${prov.label})`);
  }
  return lines.join('\n');
}

/**
 * Get warmup call instructions for Gate 1 in lsp-first-read-guard.js.
 * Returns an array of human-readable lines.
 */
function buildWarmupInstructions(indent = '  ') {
  const providers = detectProviders();

  if (providers.length === 0) {
    return [
      `${indent}No LSP for this project: nothing to warm up.`,
    ];
  }

  const lines = [];
  for (const key of providers) {
    const prov = PROVIDERS[key];
    if (!prov?.warmup) continue;
    lines.push(`${indent}${renderFileCall(prov, prov.warmup.tool, '<any project file>')}`);
    lines.push(`${indent}  → ${prov.warmup.note}`);
  }
  const preload = buildPreloadLine(indent);
  if (preload) {
    lines.push(`${indent}If the LSP tools are deferred in this session, load their schemas first (once):`);
    lines.push(preload);
  }
  return lines;
}

/**
 * When Claude Code defers MCP tools (tool search), `mcp__cclsp__*` is listed but not callable
 * until ToolSearch loads its schema. A suggestion that names such a tool without the preload
 * is uncallable, and the model quietly falls back to grep. Returns one ToolSearch line for
 * every detected provider, or '' when none is installed.
 */
function buildPreloadLine(indent = '  ') {
  const order = ['symbol_search', 'references', 'definition', 'diagnostics', 'hover', 'implementation'];
  const names = [];
  for (const key of detectProviders()) {
    const prov = PROVIDERS[key];
    if (!prov) continue;
    for (const intent of order) {
      const tool = prov.tools[intent];
      const full = tool ? callName(prov, tool) : '';
      if (full && !names.includes(full)) names.push(full);
    }
  }
  if (names.length === 0) return '';
  return `${indent}ToolSearch("select:${names.join(',')}")`;
}

/**
 * Build a copy-pasteable warmup call parametrized by the actual file the
 * agent is about to read. File-parametrized calls work in any project
 * without guessing symbol names from filenames — the file path is given
 * by the hook input, and each provider's warmup tool accepts a file arg:
 *   cclsp  → get_diagnostics("<path>")       primes the TS project
 *   serena → get_symbols_overview("<path>")  returns the file's top-level symbols
 *
 * Both calls also count as nav calls for the gate counters, so this
 * simultaneously unblocks Gate 1 and contributes to Gates 4/5.
 *
 * Returns a multi-line string (one line per active provider) or '' if
 * no providers are detected or filePath is empty.
 */
function buildFileWarmupCall(filePath, indent = '  ') {
  if (!filePath) return '';
  const providers = detectProviders();
  if (providers.length === 0) return '';
  const safeFile = String(filePath).replace(/"/g, '\\"');
  const lines = [];
  for (const key of providers) {
    const prov = PROVIDERS[key];
    if (!prov?.warmup) continue;
    lines.push(`${indent}${renderFileCall(prov, prov.warmup.tool, safeFile)}  (${prov.label})`);
  }
  return lines.join('\n');
}

/**
 * Returns a regex fragment that matches tool_name strings for all known
 * providers (used in PostToolUse matcher generation). Matches both
 * standalone and plugin-wrapped forms.
 */
function getTrackerToolNameRegex() {
  const tokens = Object.values(PROVIDERS).map(p => p.matchToken).filter(Boolean);
  const builtins = Object.values(PROVIDERS).map(p => p.toolName).filter(Boolean);
  // The built-in tool by its exact name, then `mcp__<token>__*` or `mcp__plugin_<plugin>_<token>__*`.
  // The installers write this exact string as the tracker's PostToolUse matcher
  // (tests/review.test.js R2-4 pins the two together).
  return `${builtins.join('|')}|mcp__(plugin_[^_]+_)?(${tokens.join('|')})__.*`;
}

// Pre-compile plugin-wrapped regexes once at module load (perf: avoid
// new RegExp() on every tool call). Keyed by provider matchToken.
const PLUGIN_WRAPPED_RE = new Map();
for (const key of Object.keys(PROVIDERS)) {
  const token = PROVIDERS[key].matchToken;
  if (!token) continue;
  PLUGIN_WRAPPED_RE.set(token, new RegExp(`^mcp__plugin_[^_]+_${token}__`));
}

/**
 * Check whether a tool_name string belongs to any known LSP provider.
 * Handles both standalone and plugin-wrapped MCP server naming:
 *   mcp__cclsp__find_definition                       → true (standalone)
 *   mcp__plugin_typescript-lsp_cclsp__find_definition → true (plugin-wrapped)
 *   mcp__serena__find_symbol                          → true
 *   mcp__foo__bar                                     → false
 */
function isLspProviderTool(toolName) {
  if (!toolName || typeof toolName !== 'string') return false;
  if (Object.values(PROVIDERS).some(p => p.toolName === toolName)) return true;
  if (!toolName.startsWith('mcp__')) return false;
  for (const key of Object.keys(PROVIDERS)) {
    const token = PROVIDERS[key].matchToken;
    if (!token) continue;
    // Standalone form: mcp__<token>__
    if (toolName.startsWith(`mcp__${token}__`)) return true;
    // Plugin-wrapped form: mcp__plugin_<plugin>_<token>__  (cached regex)
    const pluginRegex = PLUGIN_WRAPPED_RE.get(token);
    if (pluginRegex && pluginRegex.test(toolName)) return true;
  }
  return false;
}

/**
 * Build a structured list of suggestion objects for programmatic consumers
 * (monitoring, dashboards, IDE plugins). Shape:
 *   [{ provider, label, tool, args, displayTool }]
 *
 * Consumers can render any field or invoke the tool directly from the
 * structured data without parsing human-readable strings.
 */
function buildStructuredSuggestions(symbol, intent) {
  const providers = detectProviders();
  const out = [];
  // Escape embedded quotes so `displayTool` remains a well-formed single
  // call-expression string even if the symbol contains a literal quote.
  // Consumers that invoke programmatically should use `tool` + `args`;
  // `displayTool` is explicitly for human rendering.
  const safeSym = String(symbol).replace(/"/g, '\\"');
  for (const key of providers) {
    const prov = PROVIDERS[key];
    if (!prov) continue;
    const toolName = prov.tools[intent] || prov.tools.symbol_search;
    if (!toolName) continue;
    out.push({
      provider:    key,
      label:       prov.label,
      tool:        callName(prov, toolName),
      args:        prov.toolName ? { operation: 'workspaceSymbol', query: String(symbol) } : { query: String(symbol) },
      displayTool: renderSymbolCall(prov, toolName, safeSym),
    });
  }
  return out;
}

/**
 * Assemble a structured block response that blocking hooks can emit via
 * console.log(JSON.stringify(...)): a PreToolUse deny (hookSpecificOutput) plus
 * metadata: `hook`, `symbols`, `intent`, `providers`, `suggestions[]`. Until v2.4
 * it carried the deprecated top-level `decision` / `reason` pair instead.
 *
 * @param {object} params
 * @param {string} params.hook       hook filename identifier (e.g. 'lsp-first-guard')
 * @param {string[]} params.symbols  detected code symbols from user input
 * @param {string} params.intent     navigation intent for suggestions
 * @param {string} params.reason     human-readable reason (goes into `permissionDecisionReason`)
 * @param {function} [params.suggestionsFor]  symbol -> structured suggestions; defaults to
 *                                   buildStructuredSuggestions(symbol, intent)
 * @returns {object} JSON-serialisable block response
 */
function buildStructuredBlockResponse({ hook, symbols, intent, reason, suggestionsFor }) {
  const providers = detectProviders();
  const suggestions = [];
  const symbolList = Array.isArray(symbols) ? symbols : [];
  for (const sym of symbolList) {
    const built = suggestionsFor ? suggestionsFor(sym) : buildStructuredSuggestions(sym, intent);
    for (const s of built) {
      suggestions.push({ symbol: String(sym), ...s });
    }
  }
  // PreToolUse deprecated the top-level decision/reason pair; permissionDecision is the current form.
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: String(reason ?? ''),
    },
    hook:     String(hook ?? ''),
    symbols:  symbolList.map(String),
    intent:   String(intent ?? ''),
    providers,
    suggestions,
  };
}

module.exports = {
  PROVIDERS,
  detectProviders,
  buildSuggestion,
  buildWarmupInstructions,
  buildPreloadLine,
  buildFileWarmupCall,
  getTrackerToolNameRegex,
  isLspProviderTool,
  buildStructuredSuggestions,
  buildStructuredBlockResponse,
};
