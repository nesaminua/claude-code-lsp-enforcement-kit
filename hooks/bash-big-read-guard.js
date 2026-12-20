#!/usr/bin/env node
'use strict';

// bash-big-read-guard.js — PreToolUse hook (matcher: Bash)
// The shell twin of big-read-guard.js: a text file over 300 lines read whole through the shell
// (cat/bat/nl/less/more, head/tail past 300 lines or `-n +K`, sed -n to $ or wider than 300
// lines) is refused once per file and session scope. A range (`sed -n 10,80p`, `head -40`), a
// pipe (`cat f | grep x`), a copy (`cat f > g`), quoted text and small files pass, and so does
// the same command repeated. Known blind spots (cost tokens, never a false refusal): env
// prefixes (`LC_ALL=C cat f`), `$(cat f)`, multi-range sed scripts. Fail-open.

const fs = require('fs');
const os = require('os');
const path = require('path');
const big = require('./lib/big-file');
const { sessionScope } = require('./lib/warn-once');

const WHOLE_READER = /^(?:sudo\s+)?(?:cat|bat|nl|less|more|head|tail|sed\s+-n)\b/;

// Heredoc bodies are data: drop the lines after `<<WORD` up to WORD. `<<<` (here-string) and
// `1 << 3` (arithmetic) open no body.
function stripHeredocs(cmd) {
  const out = [];
  let end = null;
  for (const line of cmd.split('\n')) {
    if (end) { if (line.trim() === end) end = null; continue; }
    out.push(line);
    const m = /(?<!<)<<-?(?!<)\s*['"]?([A-Za-z_]\w*)['"]?/.exec(line);
    if (m) end = m[1];
  }
  return out.join('\n');
}

// Split on ; && || and newlines outside quotes. A segment with an unquoted `|` is a pipe.
function segments(shell) {
  const out = [];
  let cur = '', quote = null, piped = false;
  const flush = () => { if (cur.trim()) out.push({ text: cur.trim(), piped }); cur = ''; piped = false; };
  for (let i = 0; i < shell.length; i++) {
    const c = shell[i], two = shell.slice(i, i + 2);
    if (quote) { cur += c; if (c === quote) quote = null; else if (c === '\\' && quote === '"') cur += shell[++i] || ''; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (two === '&&' || two === '||') { flush(); i++; continue; }
    if (c === ';' || c === '\n') { flush(); continue; }
    if (c === '|') piped = true;
    cur += c;
  }
  flush();
  return out;
}

const writesOutput = (text) => /(?:^|[^&\d>=<])>{1,2}\s*(?!\/dev\/null\b)(?!&)\S/.test(text.replace(/"[^"]*"|'[^']*'/g, ''));

const pathTokens = (segment) => (segment.match(/"[^"]*"|'[^']*'|[\w@./~*?[\]${}+-]+/g) || [])
  .map((t) => t.replace(/^(["'])([\s\S]*)\1$/, '$2'));

const home = (p) => p.replace(/^~(?=\/|$)/, os.homedir());

function wholeRead(command) {
  if (/^(?:sudo\s+)?sed\b/.test(command)) {
    return [...command.matchAll(/(\d+),(\d+|\$)p/g)].some(([, from, to]) => to === '$' || to - from + 1 > big.MAX_LINES);
  }
  if (/^(?:sudo\s+)?(?:head|tail)\b/.test(command)) {
    const n = /\b(?:head|tail)\s+(?:-n\s*)?(\+)?-?(\d+)\b/.exec(command);
    return Boolean(n) && (n[1] === '+' || Number(n[2]) > big.MAX_LINES);
  }
  return true;
}

function bigReads(cmd, cwd, scope) {
  let dir = cwd;
  const hits = [];
  for (const { text, piped } of segments(stripHeredocs(cmd))) {
    const cd = /^cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))$/.exec(text);
    if (cd) { dir = path.resolve(dir, home(cd[1] || cd[2] || cd[3])); continue; }
    if (piped || writesOutput(text) || !WHOLE_READER.test(text) || !wholeRead(text)) continue;
    for (const token of pathTokens(text).slice(1)) {
      if (/^[-+]/.test(token) || /[$*?]/.test(token)) continue;
      const file = path.resolve(dir, home(token));
      if (big.isToolOutput(file)) continue;
      const count = big.lineCount(file);
      if (count.lines > big.MAX_LINES) hits.push({ file, count });
    }
  }
  // Every big file of the command is refused together, so the identical repeat passes whole.
  return hits.filter((h) => big.firstAsk('bash', scope, h.file));
}

function main(data) {
  if (data.tool_name !== 'Bash') return;
  const cmd = String(data.tool_input?.command ?? '');
  if (!cmd) return;
  const hits = bigReads(cmd, data.cwd || process.cwd(), sessionScope(data));
  if (!hits.length) return;
  const what = hits.map((h) => `${path.basename(h.file)} is ${big.describe(h.count)}`).join('; ');
  fs.writeSync(1, JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `BIG READ: ${what}, read whole through the shell. ` +
        hits.map((h) => big.howToFind(h.file)).join('') +
        'Then read a range: Read with offset/limit (30-80 lines), sed -n \'A,Bp\', or pipe into grep. ' +
        'Truly need the whole file → repeat the same command once; it passes.',
    },
  }));
}

try { main(JSON.parse(fs.readFileSync(0, 'utf8')) || {}); } catch { /* fail-open */ }
process.exit(0);
