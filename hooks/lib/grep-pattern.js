'use strict';

// Unquoted grep patterns, read word by word: `grep -rn activateBoard src` searches for
// activateBoard, src is the place. The flag tables of listing-grep.js say which flags take a value.

const { TOOLS, splitSegments, toolOf } = require('./listing-grep');

const VALUE_LONG = new Set([
  'include', 'exclude', 'exclude-dir', 'glob', 'iglob', 'type', 'type-not', 'max-count', 'max-depth',
  'context', 'after-context', 'before-context', 'ignore', 'ignore-dir', 'threads', 'sort',
]);
const NON_CODE_FILE = /\.(sql|md|json|yaml|yml|txt|env|sh|css|scss|log|toml|xml|csproj|slnx?|props|targets)["']?$/i;

// `-rne foo` → e takes the next word, `-A3` holds its own value, `-v` before any value letter inverts.
function readCluster(spec, letters) {
  const at = [...letters].findIndex((ch) => spec.value.includes(ch));
  const flags = at === -1 ? letters : letters.slice(0, at);
  return { inverted: flags.includes('v'), valueOf: at === -1 ? null : letters[at], value: at === -1 ? '' : letters.slice(at + 1) };
}

function parseGrep(tool, words) {
  const spec = TOOLS[tool];
  const result = { pattern: null, files: [], inverted: false };
  let flagsOver = false;
  let patternInFile = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^\d*[<>]/.test(w)) { if (/[<>]$/.test(w)) i++; continue; }
    if (w === '--' && !flagsOver) { flagsOver = true; continue; }
    if (!flagsOver && w.startsWith('--')) {
      const [name, inline] = w.slice(2).split('=');
      if (name === 'invert-match') result.inverted = true;
      if (name === 'regexp') result.pattern = inline ?? words[++i];
      else if (name === 'file') { patternInFile = true; if (inline === undefined) i++; }
      else if (VALUE_LONG.has(name) && inline === undefined) i++;
      continue;
    }
    if (!flagsOver && /^-[A-Za-z0-9]/.test(w)) {
      const cluster = readCluster(spec, w.slice(1));
      if (cluster.inverted) result.inverted = true;
      const value = cluster.valueOf && !cluster.value ? words[++i] : cluster.value;
      if (cluster.valueOf === 'e') result.pattern = value;
      if (cluster.valueOf === 'f') patternInFile = true;
      continue;
    }
    if (result.pattern === null && !patternInFile) result.pattern = w;
    else result.files.push(w);
  }
  return result;
}

// `found` is false when no grep stands in a place this can read (inside quotes, an unusual path).
function unquotedPatterns(cmd) {
  const patterns = [];
  let found = false;
  for (const segment of splitSegments(cmd)) {
    const words = segment.match(/"[^"]*"|'[^']*'|\S+/g) || [];
    const at = words.findIndex((w) => toolOf(w));
    if (at === -1) continue;
    found = true;
    const { pattern, files, inverted } = parseGrep(toolOf(words[at]), words.slice(at + 1));
    if (!pattern || inverted || /^["'$]/.test(pattern)) continue;
    if (files.length > 0 && files.every((f) => NON_CODE_FILE.test(f))) continue;
    patterns.push(pattern);
  }
  return { found, patterns };
}

module.exports = { unquotedPatterns };
