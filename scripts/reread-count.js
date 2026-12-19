#!/usr/bin/env node
'use strict';

// Counts re-reads in your session transcripts: a Read that returned the same range of the same
// file with the same content, while the first copy was still in that context.
//   node scripts/reread-count.js [--since 2026-12-01] [--until 2026-12-15] [--project name] [--json]
// Local and read-only: prints numbers, sends nothing.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
const RELEVANT = /"name":\s*"Read"|"tool_result"|"compact_boundary"/;
const USAGE = 'Usage: node scripts/reread-count.js [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--project name] [--json]';

function parseArgs(argv) {
  const opts = { since: -Infinity, until: Infinity, project: '', json: false };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, '');
    if (name === 'json') { opts.json = true; continue; }
    const value = argv[++i];
    const isDate = name === 'since' || name === 'until';
    if (name === 'project' && value) opts.project = value;
    else if (isDate && !Number.isNaN(Date.parse(value))) opts[name] = Date.parse(value);
    else { console.error(USAGE); process.exit(1); }
  }
  return opts;
}

function transcripts({ project, since }) {
  if (!fs.existsSync(ROOT)) return [];
  return fs.readdirSync(ROOT, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.jsonl') && f.split(path.sep)[0].includes(project))
    .map((f) => path.join(ROOT, f))
    .map((f) => ({ f, mtime: fs.statSync(f).mtimeMs }))
    .filter(({ mtime }) => mtime >= since)
    .sort((a, b) => a.mtime - b.mtime)
    .map(({ f }) => f);
}

function parseRows(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { console.error(`skipped ${file}: ${e.message}`); return []; }
  return text.split('\n').filter((l) => RELEVANT.test(l)).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
}

// The Read calls of one transcript with their results, in order, and the compactions between them.
function readEvents(rows) {
  const calls = new Map();
  return rows.flatMap((row) => {
    if (row.subtype === 'compact_boundary') return [{ compact: true }];
    const blocks = Array.isArray(row.message?.content) ? row.message.content : [];
    for (const b of blocks) if (b.type === 'tool_use' && b.name === 'Read') calls.set(b.id, b.input || {});
    return blocks
      .filter((b) => b.type === 'tool_result' && calls.has(b.tool_use_id))
      .map((b) => toEvent(row, b, calls.get(b.tool_use_id)));
  });
}

function toEvent(row, block, input) {
  const result = row.toolUseResult || {};
  return {
    id: block.tool_use_id,
    time: Date.parse(row.timestamp),
    key: JSON.stringify([input.file_path, input.offset ?? null, input.limit ?? null]),
    refused: Boolean(block.is_error) && /REREAD:/.test(JSON.stringify(block.content)),
    // the Read tool may answer a repeat itself with a short "unchanged" stub
    stub: result.type === 'file_unchanged',
    content: block.is_error ? null : result.file?.content,
  };
}

// One transcript is one context (a subagent has its own file). `seen` spans files: a resumed session
// copies the earlier rows, and the same tool call must not count twice.
function countTranscript(events, opts, seen) {
  const t = { reads: 0, rereads: 0, refused: 0, readChars: 0, rereadChars: 0 };
  let context = new Map();
  for (const e of events) {
    if (e.compact) { context = new Map(); continue; }
    // A transcript also holds bare copies of messages, with no time and no file content: skipped
    // before `seen`, so a copy neither counts nor hides the real row.
    if (!e.refused && !e.stub && typeof e.content !== 'string') continue;
    const counts = !seen.has(e.id) && !(e.time < opts.since) && !(e.time >= opts.until);
    seen.add(e.id);
    if (e.refused) { if (counts) t.refused++; continue; }
    const repeat = e.stub || context.get(e.key) === e.content;
    if (!e.stub) context.set(e.key, e.content);
    if (!counts) continue;
    const chars = e.stub ? 0 : e.content.length;
    t.reads++;
    t.readChars += chars;
    if (repeat) { t.rereads++; t.rereadChars += chars; }
  }
  return t;
}

function report(t) {
  const pct = t.reads ? Math.round((t.rereads / t.reads) * 100) : 0;
  const tokens = (chars) => `${Math.round(chars / 4000)}k`;
  console.log(`${t.rereads} of ${t.reads} Reads were re-reads (${pct}%), in ${t.transcripts} transcripts`);
  console.log(`re-read text: about ${tokens(t.rereadChars)} of ${tokens(t.readChars)} tokens (4 chars per token)`);
  console.log(`refused by reread-guard: ${t.refused}`);
}

const opts = parseArgs(process.argv.slice(2));
const seen = new Set();
const totals = { transcripts: 0, reads: 0, rereads: 0, refused: 0, readChars: 0, rereadChars: 0 };
for (const file of transcripts(opts)) {
  const t = countTranscript(readEvents(parseRows(file)), opts, seen);
  if (t.reads) totals.transcripts++;
  for (const key of Object.keys(t)) totals[key] += t[key];
}
if (opts.json) console.log(JSON.stringify(totals));
else report(totals);
