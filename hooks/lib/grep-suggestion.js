'use strict';

// LSP equivalent of a grep for a name. A grep matches a name where it is defined, where it is used
// and inside longer names, so no single call replaces it and the casing says nothing about intent.
// Each provider gets two calls with its real parameter names: find the symbol by name or substring,
// then list the references of the symbol that find returned. The references call needs the file
// (and for Serena the exact name path, for the built-in tool the position) that only find gives.

const { PROVIDERS, detectProviders, buildSuggestion } = require('./detect-lsp-provider');

const FROM_FIND = {
  file: '<file from find>',
  name: '<name from find>',
  namePath: '<name_path from find>',
  line: '<line from find>',
  character: '<character from find>',
};
const PLACEHOLDERS = new Set(Object.values(FROM_FIND));

const GREP_STEPS = {
  builtin: {
    find: { tool: 'LSP', args: (sym) => ({ operation: 'workspaceSymbol', query: sym, filePath: '<any project file>', line: 1, character: 1 }) },
    uses: { tool: 'LSP', args: () => ({ operation: 'findReferences', filePath: FROM_FIND.file, line: FROM_FIND.line, character: FROM_FIND.character }) },
  },
  cclsp: {
    find: { tool: 'mcp__cclsp__find_workspace_symbols', args: (sym) => ({ query: sym }) },
    uses: { tool: 'mcp__cclsp__find_references', args: () => ({ file_path: FROM_FIND.file, symbol_name: FROM_FIND.name }) },
  },
  serena: {
    find: { tool: 'mcp__serena__find_symbol', args: (sym) => ({ name_path_pattern: sym, substring_matching: true }) },
    uses: { tool: 'mcp__serena__find_referencing_symbols', args: () => ({ name_path: FROM_FIND.namePath, relative_path: FROM_FIND.file }) },
  },
};

// The Grep guard's dotted shape also matches file names (utils.ts): a symbol search for "ts"
// would return every symbol that contains it.
const FILE_EXTENSIONS = new Set([
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'json', 'md', 'py', 'go', 'rs',
  'java', 'kt', 'rb', 'php', 'cs', 'css', 'scss', 'html', 'yml', 'yaml', 'toml',
  'lock', 'txt', 'sh', 'vue', 'svelte', 'sql', 'xml', 'env',
]);

function isFileName(symbol) {
  const parts = String(symbol).split('.');
  return parts.length > 1 && FILE_EXTENSIONS.has(parts.pop().toLowerCase());
}

// Symbol names hold no dots: `router.refresh` is found as `refresh`.
function searchName(symbol) {
  return String(symbol).split('.').pop();
}

function formatCall(tool, args) {
  const list = Object.entries(args)
    .map(([k, v]) => `${k}: ${PLACEHOLDERS.has(v) ? v : JSON.stringify(v)}`)
    .join(', ');
  return `${tool}(${list})`;
}

function grepSteps(symbol) {
  if (isFileName(symbol)) return [];
  const name = searchName(symbol);
  return detectProviders().flatMap((key) => {
    const steps = GREP_STEPS[key];
    if (!steps) return [];
    return ['find', 'uses'].map((step) => {
      const { tool, args } = steps[step];
      const a = args(name);
      return {
        provider: key,
        label: PROVIDERS[key].label,
        step,
        tool,
        args: a,
        fromFind: Object.keys(a).filter((k) => PLACEHOLDERS.has(a[k])),
        displayTool: formatCall(tool, a),
      };
    });
  });
}

function buildGrepSuggestion(symbol, indent = '  ') {
  if (detectProviders().length === 0) return buildSuggestion(symbol, 'references', indent);
  if (isFileName(symbol)) return `${indent}(a file name, not a symbol: no LSP call finds it)`;
  return grepSteps(symbol)
    .map((s) => `${indent}${s.step}: ${s.displayTool}  (${s.label})`)
    .join('\n');
}

module.exports = { buildGrepSuggestion, grepSteps };
