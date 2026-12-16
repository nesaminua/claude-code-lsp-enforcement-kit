#!/usr/bin/env node
'use strict';

// bash-big-read-guard.js — PreToolUse hook (matcher: Bash)
// The shell twin of big-read-guard.js: a text file over 300 lines read whole through the shell
// (cat/bat/nl/less/more, head/tail past 300 lines or `-n +K`, sed -n to $ or wider than 300
// lines) is refused once per file and session. A range (`sed -n 10,80p`, `head -40`), a pipe
// (`cat f | grep x`) and a small file pass, and so does the same command repeated. Fail-open.

const fs = require('fs');
const os = require('os');
const path = require('path');
const big = require('./lib/big-file');

const WHOLE_READER = /^(?:sudo\s+)?(?:cat|bat|nl|less|more|head|tail|sed\s+-n)\b/;

// Heredoc bodies are data, not commands: drop every line after `<<WORD` up to WORD.
function stripHeredocs(cmd) {
  const out = [];
  let end = null;
  for (const line of cmd.split('\n')) {
    if (end) { if (line.trim() === end) end = null; continue; }
    out.push(line);
    const m = /<<-?\s*['"]?(\w+)['"]?/.exec(line);
    if (m) end = m[1];
  }
  return out.join('\n');
}

const splitCommands = (shell) => shell.split(/\n|&&|\|\||;/).map((s) => s.trim()).filter(Boolean);

// `cat > f.ts <<EOF` writes f.ts; a redirect destination is never the thing being read.
function redirectTargets(segment) {
  return (segment.match(/(?:^|[^&\d>=])>{1,2}\s*([^\s;|&<>()]+)/g) || [])
    .map((m) => m.replace(/^[^>]*>{1,2}\s*/, '').replace(/^['"]|['"]$/g, ''));
}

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

function findBigRead(cmd, cwd, sessionId) {
  let dir = cwd;
  for (const command of splitCommands(stripHeredocs(cmd))) {
    const cd = /^cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))$/.exec(command);
    if (cd) { dir = path.resolve(dir, home(cd[1] || cd[2] || cd[3])); continue; }
    if (command.includes('|') || !WHOLE_READER.test(command) || !wholeRead(command)) continue;
    const written = redirectTargets(command);
    const args = pathTokens(command).slice(1).filter((t) => !t.startsWith('-') && !t.startsWith('+') && !written.includes(t));
    for (const token of args) {
      if (/[$*?]/.test(token)) continue;
      const file = path.resolve(dir, home(token));
      let lines = 0;
      try { if (fs.statSync(file).isFile()) lines = big.lineCount(file); } catch { continue; }
      if (lines > big.MAX_LINES && big.firstAsk('bash', sessionId, file)) return { file, lines };
    }
  }
  return null;
}

function main(data) {
  if (data.tool_name !== 'Bash') return;
  const cmd = String(data.tool_input?.command ?? '');
  if (!cmd) return;
  const hit = findBigRead(cmd, data.cwd || process.cwd(), data.session_id || '');
  if (!hit) return;
  fs.writeSync(1, JSON.stringify({
    decision: 'block',
    reason: `BIG READ: ${path.basename(hit.file)} is ${hit.lines} lines (${big.tokensOf(hit.lines)}), read whole through the shell. ` +
      big.howToFind(hit.file) +
      `Then read a range: Read(file_path: "${hit.file}", offset: …, limit: 30-80), sed -n 'A,Bp', or pipe into grep. ` +
      'Truly need the whole file → repeat the same command once; it passes.',
  }));
}

try { main(JSON.parse(fs.readFileSync(0, 'utf8')) || {}); } catch { /* fail-open */ }
process.exit(0);
