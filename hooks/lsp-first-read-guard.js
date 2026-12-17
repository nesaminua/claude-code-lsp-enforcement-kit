#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { buildWarmupInstructions, buildFileWarmupCall, detectProviders } = require('./lib/detect-lsp-provider');
const { warnOncePayload, sessionScope } = require('./lib/warn-once');
const lspFlag = require('./lib/lsp-flag');
const big = require('./lib/big-file');

/**
 * Build a copy-pasteable warmup call parametrized by the exact file the
 * agent is about to Read. This is project-agnostic: it uses the file path
 * from the hook input instead of guessing a symbol name from the filename,
 * so it works in any project regardless of export conventions.
 */
function buildConcreteCall(filePath) {
  const call = buildFileWarmupCall(filePath, '  ');
  if (!call) return '';
  return `\nCONCRETE CALL FOR THIS FILE (works in any project):\n${call}\n`;
}

const CODE_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|swift|vue|svelte|cpp|c|h|hpp)$/i;
const ALLOW_NON_CODE_EXT = /\.(md|txt|log|json|jsonc|yaml|yml|env|csv|toml|xml|sql|sh|css|scss|html|lock|ini|conf|cfg)$/i;
const ALLOW_CONFIG_PATTERNS = /(\.config\.|tsconfig|next\.config|vite\.config|webpack\.config|rollup\.config|babel\.config|jest\.config|vitest\.config|tailwind\.config|postcss\.config|eslint|prettier|package\.json|pnpm-lock|yarn\.lock)/i;
const ALLOW_PATH_PATTERNS = /(^|\/)(\.task|\.claude|\.git|node_modules|build|dist|out|public|scripts|docs?|knowledge-vault|supabase\/migrations|coverage|\.next|\.turbo|__tests__|__mocks__)(\/|$)/i;
const ALLOW_TEST_PATTERNS = /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs|py)$/i;

const FREE_READS = 2;
const WARN_AT = 3;
const REQUIRE_NAV_2_AT = 6;

let data = {};
function writeFlag(flag) {
  try { lspFlag.writeFlag(data, flag); } catch { /* the next Read retries */ }
}

// One stdout JSON per run, flushed synchronously at exit (pipes are async on
// macOS): systemMessage = user-only, free; additionalContext = the model, at
// most once per session per gate. Gates nudge instead of blocking — a block
// cost a whole turn at full context, ~10× the Read it saved (2026-09-06).
let output = {};
let scope = 'default';
function emitWarning(msg) { output = { ...output, systemMessage: msg }; }
function nudge(key, msg) {
  const payload = warnOncePayload({ sessionId: scope, key, message: msg });
  if (payload) output = { ...output, ...payload };
}
process.on('exit', () => {
  if (!Object.keys(output).length) return;
  try { fs.writeSync(1, JSON.stringify(output)); } catch { /* stdout gone */ }
});

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  try { data = JSON.parse(raw) || {}; } catch { process.exit(0); }
  if (data.tool_name !== 'Read') process.exit(0);
  scope = sessionScope(data);

  // String coercion: non-string input would throw on .trim() and fail-open.
  const filePath = String(data.tool_input?.file_path ?? '').trim();
  if (!filePath) process.exit(0);

  if (ALLOW_NON_CODE_EXT.test(filePath)) process.exit(0);
  if (ALLOW_CONFIG_PATTERNS.test(path.basename(filePath))) process.exit(0);
  if (ALLOW_PATH_PATTERNS.test(filePath)) process.exit(0);
  if (ALLOW_TEST_PATTERNS.test(filePath)) process.exit(0);
  if (!CODE_EXTENSIONS.test(filePath)) process.exit(0);
  // no LSP provider here (no server for the project's language): an LSP hint is only noise
  if (detectProviders().length === 0) process.exit(0);

  const flag = lspFlag.readFlag(data);

  if (!flag || !flag.warmup_done) {
    // big-read-guard.js refuses a whole Read of a big file, and a hint on a refused call may never reach
    // the model while its once-per-session key is spent: keep the warmup hint for a Read that runs.
    const whole = data.tool_input?.offset === undefined && data.tool_input?.limit === undefined;
    if (whole && big.lineCount(path.resolve(data.cwd || process.cwd(), filePath)).lines > big.MAX_LINES) process.exit(0);
    const warmupLines = buildWarmupInstructions('  ').join('\n');
    const concrete = buildConcreteCall(filePath);
    nudge('lsp-read-warmup',
      `LSP-FIRST (Gate 1 — no LSP warmup yet)\n\n` +
      `Code Reads before an LSP warmup. This Read runs; before the next one call one of:\n` +
      `${warmupLines}\n` +
      concrete +
      `\nAfter warmup: ${FREE_READS} free Reads, then a SEPARATE LSP navigation call (references, definition or hover) before scanning more files.\n\n` +
      `File: ${filePath}\n`
    );
    process.exit(0);
  }

  const readFiles = Array.isArray(flag.read_files) ? flag.read_files : [];
  const navCount = flag.nav_count || 0;
  const alreadyRead = readFiles.includes(filePath);
  const nextReadNum = alreadyRead ? readFiles.length : readFiles.length + 1;

  if (navCount >= 2 || alreadyRead) {
    if (!alreadyRead) {
      readFiles.push(filePath);
      flag.read_files = readFiles;
      flag.read_count = readFiles.length;
      flag.timestamp = Date.now();
      writeFlag(flag);
    }
    process.exit(0);
  }

  if (nextReadNum <= FREE_READS) {
    readFiles.push(filePath);
    flag.read_files = readFiles;
    flag.read_count = readFiles.length;
    flag.timestamp = Date.now();
    writeFlag(flag);
    process.exit(0);
  }

  if (nextReadNum === WARN_AT && navCount === 0) {
    emitWarning(
      `⚠️ LSP-FIRST WARNING (Read ${nextReadNum}) — consider LSP navigation.\n` +
      `Use an LSP symbol search or references before more Reads.\n` +
      // Says which calls it saw, or the message reads as "the hook missed my
      // cclsp call": the FIRST cclsp call of a session is consumed as the
      // warmup (cclsp #43) and is not navigation, so a session that primed and
      // then read three files is at nav_count 0 and cannot tell why (2026-09-10).
      `Nav calls so far: ${navCount}${navCount === 0 && flag.warmup_done
        ? ' — your first cclsp call was the WARMUP (get_diagnostics primes the TS server) and does not count'
        : ''}. Only .ts/.tsx/.py/... Reads are counted; .md/.sql/.json never are.\n` +
      `After 2 nav calls, all Reads are unlimited (surgical mode).`
    );
    readFiles.push(filePath);
    flag.read_files = readFiles;
    flag.read_count = readFiles.length;
    flag.timestamp = Date.now();
    writeFlag(flag);
    process.exit(0);
  }

  if (nextReadNum < REQUIRE_NAV_2_AT && navCount < 1) {
    nudge('lsp-read-gate4',
      `LSP-FIRST (Gate 4 — navigate, don't scan)\n\n` +
      `Read #${nextReadNum} without an LSP navigation call. This Read runs; make an LSP navigation call (references, definition or hover) before the next.\n` +
      buildConcreteCall(filePath) +
      `\nFile: ${filePath}\n`
    );
  }

  if (nextReadNum >= REQUIRE_NAV_2_AT && navCount < 2) {
    nudge('lsp-read-gate5',
      `LSP-FIRST (Gate 5 — surgical mode)\n\n` +
      `Read #${nextReadNum} with ${navCount}/2 LSP navigation calls. This Read runs; navigate with LSP (references, definition or hover) instead of scanning more files.\n` +
      buildConcreteCall(filePath) +
      `\nFile: ${filePath}\n`
    );
  }

  readFiles.push(filePath);
  flag.read_files = readFiles;
  flag.read_count = readFiles.length;
  flag.timestamp = Date.now();
  writeFlag(flag);
  process.exit(0);
});
