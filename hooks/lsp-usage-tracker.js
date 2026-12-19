#!/usr/bin/env node
'use strict';

/**
 * lsp-usage-tracker.js — PostToolUse hook
 *
 * Tracks successful LSP-provider calls in ~/.claude/state/lsp-ready-<hash>.
 * Sibling hook lsp-first-read-guard.js reads this state to make gate
 * decisions.
 *
 * Provider-aware: counts calls from any known LSP MCP server (cclsp,
 * Serena, ...) via ./lib/detect-lsp-provider.js — not hardcoded to cclsp.
 */

const { isLspProviderTool } = require('./lib/detect-lsp-provider');
const { readFlag, writeFlag, emptyFlag } = require('./lib/lsp-flag');

// cclsp-specific upstream bug (ktnyt/cclsp#43). Serena has its own LSP
// wrapper and doesn't hit this class of error — skip the hint for non-cclsp.
function isColdStartError(resp) {
  const s = typeof resp === 'string' ? resp : JSON.stringify(resp || {});
  return /No Project\.|ThrowNoProject|TypeScript Server Error|Server not initialized|Project not loaded|tsserver.*starting|LSP server.*not ready/i.test(s);
}

function isAnyError(resp) {
  if (!resp) return true;
  if (resp.is_error === true || resp.isError === true || resp.error) return true;
  if (Array.isArray(resp.content)) {
    for (const item of resp.content) {
      if (item && (item.is_error === true || item.isError === true)) return true;
      if (item && item.type === 'tool_result_error') return true;
    }
  }
  const s = typeof resp === 'string' ? resp : JSON.stringify(resp);
  if (/^Error[: ]|Error searching|Error finding|Error at /i.test(s)) return true;
  if (typeof resp === 'object' && !Array.isArray(resp) && Object.keys(resp).length === 0) return true;
  return false;
}

// With deferred MCP tools, a ToolSearch that loads LSP schemas is the step bash-grep-block.js
// asks for; once it ran, LSP is reachable and the grep block turns into a one-time warning.
// Only the response counts: a query naming a tool that does not exist loads nothing.
function recordToolsLoaded(data) {
  const response = JSON.stringify(data.tool_response || {});
  const names = response.match(/mcp__[\w-]+__[\w-]+/g) || [];
  // The built-in tool shows up as a quoted bare name ("LSP", or \"LSP\" inside a text block).
  const builtin = /(^|[^\w])LSP\\?"/.test(response);
  if (!builtin && !names.some(isLspProviderTool)) return;
  writeFlag(data, { ...(readFlag(data) || emptyFlag(data)), tools_loaded: true });
}

// A server that is still loading the project answers a references call with the part it has loaded
// (2 of 4 on a 145-file project, all 4 some 20 seconds later) and nothing in the reply says so.
const LOADING_MS = 2 * 60 * 1000;
const REFERENCES = /__(find_references|find_referencing_symbols|get_incoming_calls)$/;

function mayBePartial(data, flag) {
  const isReferences = data.tool_name === 'LSP'
    ? ['findReferences', 'incomingCalls'].includes(data.tool_input?.operation)
    : REFERENCES.test(data.tool_name);
  if (!isReferences || flag.partial_hint) return false;
  return !flag.warmup_done || Date.now() - (flag.warmup_at || 0) < LOADING_MS;
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  try {
    const data = JSON.parse(raw);
    const toolName = data.tool_name || '';
    if (toolName === 'ToolSearch') { recordToolsLoaded(data); process.exit(0); }
    if (!isLspProviderTool(toolName)) process.exit(0);

    const resp = data.tool_response || data.result || {};

    // Cold-start hint only for cclsp (upstream bug)
    if (toolName.includes('cclsp__') && isColdStartError(resp)) {
      const isSymbolSearch = toolName.includes('find_workspace_symbols');
      console.log(JSON.stringify({ systemMessage:
        `⚠️ cclsp "No Project" error (known upstream bug ktnyt/cclsp#43)\n\n` +
        `${isSymbolSearch ? 'find_workspace_symbols does NOT prime the project context.\n' : ''}` +
        `Fix: call mcp__cclsp__get_diagnostics(<any .ts file>) first, then retry.\n` +
        `This is an ordering bug, not a timing issue. Do NOT fall back to Grep.`
      }));
      process.exit(0);
    }

    if (isAnyError(resp)) process.exit(0);

    const existing = readFlag(data) || emptyFlag(data);
    const next = existing.warmup_done
      ? { ...existing, nav_count: (existing.nav_count || 0) + 1 }
      : { ...existing, warmup_done: true, warmup_at: Date.now(), cold_start_retries: 0 };
    const partial = mayBePartial(data, existing);
    writeFlag(data, { ...next, last_tool: toolName, ...(partial ? { partial_hint: true } : {}) });
    if (partial) {
      console.log(JSON.stringify({ hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext:
          'The language server was started moments ago and may be still loading the project, so this references list ' +
          'can be partial. The same call repeated in about 20 seconds returns the full list.',
      } }));
    }
  } catch { /* a tracker failure only delays the unlock */ }
  process.exit(0);
});
