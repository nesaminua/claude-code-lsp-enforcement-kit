'use strict';

// A grep that lists files, counts or only tests for a match (-l, -c, -q, rg --files, ...) prints
// paths, numbers or nothing: no LSP call replaces it. In the transcripts behind #11, 152 of 154
// such commands were blocked for nothing. Without a full shell parser this stays conservative:
// a command passes only when EVERY grep in it is found and each one lists. A grep it cannot place
// (inside quotes, "$(...)", an unusual path) keeps the old check. Flag tables from #11 by KoscheiiB.

const TOOLS = {
  grep: { value: 'ABCDdefm', list: 'lLcq', long: ['files-with-matches', 'files-without-match', 'count', 'quiet', 'silent'] },
  // rg -L is --follow, not a listing flag
  rg: { value: 'ABCEMTdefgjmrt', list: 'lcq', long: ['files-with-matches', 'files-without-match', 'count', 'count-matches', 'quiet', 'files', 'type-list'] },
  // ag -g PATTERN lists file names, nothing is searched
  ag: { value: 'GgmpW', list: 'lLcg', long: ['files-with-matches', 'files-without-matches', 'count', 'filename-pattern', 'list-file-types'] },
  // ack -f lists the files it would search, -g lists file names matching a pattern
  ack: { value: 'gmtT', list: 'lLcfg', long: ['files-with-matches', 'files-without-matches', 'count'] },
};
const ALIASES = { egrep: 'grep', fgrep: 'grep', ggrep: 'grep', 'ack-grep': 'ack' };
const PATTERN_LONG = new Set(['regexp', 'file']);
const TOOL_WORD = /(?:^|[^\w-])(?:e|f|g)?grep\b|\b(?:rg|ag|ack)\b/gi;

function splitSegments(cmd) {
  const segments = [];
  let cur = '';
  let quote = null;
  for (const ch of cmd) {
    if (quote) { if (ch === quote) quote = null; cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if ('|;&\n()`'.includes(ch)) { segments.push(cur); cur = ''; continue; }
    cur += ch;
  }
  return [...segments, cur];
}

function toolOf(word) {
  const base = word.split('/').pop();
  const name = ALIASES[base] || base;
  return TOOLS[name] ? name : null;
}

// One letter cluster: -rnl lists, -A3 stops at the number, -e takes the rest (or the next word).
function scanCluster(spec, letters) {
  for (let i = 0; i < letters.length; i++) {
    if (spec.list.includes(letters[i])) return { listing: true, skipNext: false };
    if (spec.value.includes(letters[i])) return { listing: false, skipNext: i === letters.length - 1 };
    if (!/[A-Za-z]/.test(letters[i])) break;
  }
  return { listing: false, skipNext: false };
}

function isListing(spec, words) {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === '--') return false;
    if (w.startsWith('--')) {
      const [name, value] = w.slice(2).split('=');
      if (spec.long.includes(name)) return true;
      if (PATTERN_LONG.has(name) && value === undefined) i++;
    } else if (/^-[A-Za-z]/.test(w)) {
      const r = scanCluster(spec, w.slice(1));
      if (r.listing) return true;
      if (r.skipNext) i++;
    }
  }
  return false;
}

function allListing(cmd) {
  const found = (cmd.match(TOOL_WORD) || []).length;
  let judged = 0;
  for (const segment of splitSegments(cmd)) {
    const words = segment.match(/"[^"]*"|'[^']*'|\S+/g) || [];
    const at = words.findIndex((w) => toolOf(w));
    if (at === -1) continue;
    judged++;
    if (!isListing(TOOLS[toolOf(words[at])], words.slice(at + 1))) return false;
  }
  return judged > 0 && judged === found;
}

module.exports = { allListing, TOOLS, splitSegments, toolOf };
