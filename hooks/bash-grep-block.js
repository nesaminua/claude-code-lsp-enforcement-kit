#!/usr/bin/env node
'use strict';

// bash-grep-block.js — PreToolUse hook (matcher: Bash and context-mode's shell tools)
// grep/rg/ag/ack with code symbols over code paths. BLOCKS only while LSP is not ready this
// session (no successful LSP call, no ToolSearch that loaded the LSP tools): the fix is one call.
// Once LSP is ready it WARNS once per session: 244 blocks in 5 days of telemetry, each
// block + retry cost more than the grep it prevented. At most 2 refusals per session.
// Allows silently: git grep, listing greps (-l, -c, -q, rg --files), non-code paths, non-code file types.

const fs = require('fs');
const { buildPreloadLine, buildStructuredBlockResponse, detectProviders } = require('./lib/detect-lsp-provider');
const { buildGrepSuggestion, grepSteps } = require('./lib/grep-suggestion');
const { allListing } = require('./lib/listing-grep');
const { unquotedPatterns } = require('./lib/grep-pattern');
const { shellCommandOf } = require('./lib/shell-command');
const { warnOnce, sessionScope, bump } = require('./lib/warn-once');
const { lspReady } = require('./lib/lsp-flag');

// The block exists to make the one-call fix happen. It never applies when there is nothing to
// call (no provider detected, a subagent without ToolSearch), and after two refusals in a
// session it gives way: an LSP server that keeps erroring must not cost a turn per grep.
const MAX_REFUSALS = 2;

function mayBlock(data) {
  if (data.agent_id || lspReady(data) || detectProviders().length === 0) return false;
  return bump(sessionScope(data), 'bash-grep-refusals') <= MAX_REFUSALS;
}

// Zero-width / formatting chars that would split tokens invisibly and
// bypass ASCII regex symbol detection.
const ZERO_WIDTH = /[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF]/g;

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  let data;
  try { data = JSON.parse(raw) || {}; } catch { process.exit(0); }
  // String coercion: non-string command would throw on .trim() and fail-open.
  // Zero-width strip: prevents `grep\u200BUserFunc` evasion.
  const cmd = shellCommandOf(data).trim().replace(ZERO_WIDTH, '');
  // Case-insensitive to catch `GREP`, `RG` variants
  if (!/\b(grep|rg|ag|ack)\b/i.test(cmd)) process.exit(0);
  if (/\bgit\s+grep\b/i.test(cmd)) process.exit(0);
  if (allListing(cmd)) process.exit(0);
  if (/(?:^|[\/\\])(?:supabase[\/\\]migrations|\.task|\.claude|node_modules|knowledge-vault)(?:[\/\\]|$)/i.test(cmd)) process.exit(0);
  if (/[\s"'](?:supabase[\/\\]migrations|\.task|\.claude|node_modules|knowledge-vault)[\/\\]/i.test(cmd)) process.exit(0);
  if (/--include=?\S*\.(sql|md|json|yaml|yml|txt|env|sh|css|scss|log|csproj|slnx?|props|targets)\b/i.test(cmd)) process.exit(0);
  // A doc grep chained after a command that names a code file (`cat a.ts; grep -n "Foo" notes.md`)
  // is no code search. When every grep of a command list, judged alone, searches non-code files or
  // no symbol, the command runs; everything else keeps the whole-command check below.
  if (onlyDocGreps(cmd)) process.exit(0);

  const symbols = symbolsOf(cmd);

  // SECURITY: only allow the safe-prefix pipe bypass AFTER confirming no code symbols.
  // Previously `echo x | grep SomeCamelFunc` passed because the bypass ran before
  // symbol detection. Now: if symbols present, no bypass — always proceed to block.
  if (symbols.length === 0) {
    const targetsCodeEarly =
      /\bsrc[\\/]|\bapp[\\/]|components[\\/]|lib[\\/]|hooks[\\/]|utils[\\/]|services[\\/]|actions[\\/]/i.test(cmd) ||
      /\.tsx?\b|\.jsx?\b|\.cs\b/i.test(cmd);
    const hasNonCodeTargetEarly = /\.(sql|md|json|yaml|yml|txt|env|sh|css|scss|log|toml|xml|csproj|slnx?|props|targets)\b/i.test(cmd) && !targetsCodeEarly;
    if (hasNonCodeTargetEarly) process.exit(0);

    const isSimplePipe = /\|/.test(cmd) && !/xargs|exec/.test(cmd);
    const grepPos = cmd.search(/\b(grep|rg|ag|ack)\b/i);
    const pipePos = cmd.indexOf('|');
    if (isSimplePipe && pipePos !== -1 && pipePos < grepPos) {
      const beforePipe = cmd.substring(0, pipePos).trim();
      if (/^(git|npm|npx|pnpm|node|echo|cat\s+\S+\.(?:json|md|txt|log|ya?ml))/i.test(beforePipe) ||
          /^(ls|wc|head|tail|sort|uniq)\b/i.test(beforePipe)) {
        process.exit(0);
      }
    }
    process.exit(0);
  }

  const targetsCode =
    /\bsrc[\\/]|\bapp[\\/]|components[\\/]|lib[\\/]|hooks[\\/]|utils[\\/]|services[\\/]|actions[\\/]/i.test(cmd) ||
    /\.tsx?\b|\.jsx?\b|\.cs\b/i.test(cmd) ||
    /-t\s+(ts|tsx|js|jsx|typescript|javascript|cs|csharp)\b/i.test(cmd) ||
    /--type[= ](ts|tsx|js|jsx|typescript|cs|csharp)\b/i.test(cmd) ||
    /\bfind\b.*\b(src|app|components|lib)\b/.test(cmd) ||
    /\bxargs\b.*\b(grep|rg|ag|ack)\b/i.test(cmd) ||
    /-exec\s+(grep|rg|ag|ack)\b/i.test(cmd);

  const hasNonCodeTarget =
    /\.(sql|md|json|yaml|yml|txt|env|sh|css|scss|log|toml|xml|csproj|slnx?|props|targets)\b/i.test(cmd) &&
    !targetsCode;

  // Symbols are present — only bypass if the command is unambiguously
  // targeting non-code files AND doesn't touch code paths.
  if (hasNonCodeTarget && !targetsCode) process.exit(0);

  // no LSP provider here (no server for the project's language): an LSP hint is only noise
  if (detectProviders().length === 0) process.exit(0);

  const suggestions = symbols.map(sym => `  ${sym}:\n${buildGrepSuggestion(sym, '    ')}`).join('\n');

  const preload = buildPreloadLine('  ');
  const preloadHint = preload ? `\nIf the LSP tools are deferred, load them with ONE call first:\n${preload}` : '';
  if (!mayBlock(data)) {
    warnOnce({
      sessionId: sessionScope(data),
      key: 'bash-grep-symbols',
      message:
        `LSP-FIRST: grep pattern contains code symbol(s) [${symbols.join(', ')}]. This grep runs; ` +
        `for symbols LSP is exact and cheaper:\n${suggestions}${preloadHint}`,
    });
    process.exit(0);
  }

  fs.writeSync(1, JSON.stringify(buildStructuredBlockResponse({
    hook: 'bash-grep-block',
    symbols,
    intent: 'find_and_references',
    suggestionsFor: grepSteps,
    reason:
      `LSP-FIRST: grep for code symbol(s) [${symbols.join(', ')}] before any LSP call this session. Use LSP:\n${suggestions}` +
      preloadHint +
      '\nAfter the first LSP call this block becomes a one-time warning. Plain text search is not blocked.',
  })));
  process.exit(0);
});

// The code symbols a grep pattern in this text searches for.
function symbolsOf(text) {
  const cleaned = text.replace(/\\"/g, '"');
  const quotedMatch =
    cleaned.match(/\b(?:grep|rg|ag|ack)\s+(?:-\S+\s+)*"([^"]+)"/i) ||
    cleaned.match(/\b(?:grep|rg|ag|ack)\s+(?:-\S+\s+)*'([^']+)'/i);
  const unquoted = unquotedPatterns(cleaned);
  const anyWord = unquoted.found || quotedMatch ? null :
    cleaned.match(/\b(?:grep|rg|ag|ack)\s+(?:(?:-\w+\s+(?:[a-z]+\s+)?)*?)([A-Z][a-zA-Z]\w+)/i);

  const patterns = [...(quotedMatch || anyWord || []).slice(1, 2), ...unquoted.patterns];
  // Strip zero-width chars from the matched pattern (already stripped from cmd,
  // but an explicit safety for pattern extraction edge cases).
  // NOTE: split on BOTH `|` and `.` — previously we stripped dots, which merged
  // dotted expressions like `mcp.Tool` into `mcpTool` (camelCase false positive).
  // Now we split on dots so each side is evaluated independently.
  const parts = patterns
    .flatMap(p => p.split(/\\?\||\./))
    .map(p => p.replace(ZERO_WIDTH, '').replace(/[*+?^${}()[\]\\]/g, '').trim())
    .filter(Boolean);
  const symbols = parts.filter(p => {
    if (p.length < 4 || /\s/.test(p)) return false;
    const skip = [
      /^(TODO|FIXME|HACK|XXX|NOTE)/i,
      /^console\b/, /^import\b/, /^export\b/, /^http/i, /^\d/,
      /^[A-Z_]{3,}$/, /^[a-z]{1,8}$/, /^[a-z]+-[a-z]+/,
    ];
    if (skip.some(rx => rx.test(p))) return false;

    // NOTE: dotted-symbol regex removed — after splitting on `.` above,
    // no `p` can contain a dot, so the path was dead code.
    return (/^[a-z][a-zA-Z0-9]{3,}$/.test(p) && /[A-Z]/.test(p)) ||
           /^[A-Z][a-zA-Z][a-zA-Z0-9]{2,}$/.test(p) ||
           (/^[a-z]+(_[a-z]+){2,}$/.test(p) && p.length >= 9);
  });
  return symbols;
}

const CODE_TARGET = /\bsrc[\\/]|\bapp[\\/]|components[\\/]|lib[\\/]|hooks[\\/]|utils[\\/]|services[\\/]|actions[\\/]|\.tsx?\b|\.jsx?\b|\.cs\b|-t\s+(ts|tsx|js|jsx|typescript|javascript|cs|csharp)\b|--type[= ](ts|tsx|js|jsx|typescript|cs|csharp)\b|\b(xargs|find)\b|-exec\b/i;
const NON_CODE_TARGET = /\.(sql|md|json|yaml|yml|txt|env|sh|css|scss|log|toml|xml|csproj|slnx?|props|targets)\b/i;

function onlyDocGreps(cmd) {
  // heredocs and command substitution hide what a grep reads: keep the whole-command check
  if (/<<|\$\(|`/.test(cmd)) return false;
  const units = splitLists(cmd);
  if (units.length < 2) return false;
  const greps = units.filter((u) => /\b(grep|rg|ag|ack)\b/i.test(u) && !/\bgit\s+grep\b/i.test(u));
  return greps.length > 0 && greps.every((u) => {
    if (symbolsOf(u).length === 0) return true;
    // a redirection names the output, not what is searched
    const args = u.replace(/\d*(?:>>?|<)&?\s*\S+/g, ' ');
    return !CODE_TARGET.test(args) && NON_CODE_TARGET.test(args);
  });
}

// Split at `;`, `&&`, `||`, a lone `&` and newlines outside quotes. A pipeline stays one command, and
// an `&` that belongs to a redirection (`2>&1`, `&>`, `>&2`, `|&`) splits nothing.
function splitLists(cmd) {
  const units = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote && !(quote === '"' && cmd[i - 1] === '\\')) quote = null;
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === ';' || ch === '\n') { units.push(cur); cur = ''; continue; }
    if (ch === '|' && cmd[i + 1] === '|') { i++; units.push(cur); cur = ''; continue; }
    if (ch === '&') {
      if (cmd[i + 1] === '&') { i++; units.push(cur); cur = ''; continue; }
      const prev = cmd[i - 1];
      if (prev === '>' || prev === '<' || prev === '|' || cmd[i + 1] === '>') { cur += ch; continue; }
      units.push(cur); cur = ''; continue;
    }
    cur += ch;
  }
  return [...units, cur].map((u) => u.trim()).filter(Boolean);
}
