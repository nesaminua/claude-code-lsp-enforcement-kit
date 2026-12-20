<h1 align="center">LSP Enforcement Kit</h1>

<p align="center">
  <strong>Physical enforcement of LSP-first navigation in Claude Code.</strong>
  <br>
  Stop burning tokens on Grep and whole-file Reads. Make Claude navigate code like an IDE.
</p>

<p align="center">
  <a href="https://github.com/nesaminua/claude-code-lsp-enforcement-kit/releases"><img src="https://img.shields.io/github/v/release/nesaminua/claude-code-lsp-enforcement-kit?style=for-the-badge&color=6366f1" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/nesaminua/claude-code-lsp-enforcement-kit?style=for-the-badge&color=10b981" alt="License"></a>
  <a href="https://github.com/nesaminua/claude-code-lsp-enforcement-kit/stargazers"><img src="https://img.shields.io/github/stars/nesaminua/claude-code-lsp-enforcement-kit?style=for-the-badge&color=f59e0b" alt="Stars"></a>
  <img src="https://img.shields.io/badge/Claude%20Code-compatible-8b5cf6?style=for-the-badge" alt="Claude Code compatible">
</p>

<p align="center">
  <a href="#-quick-start">Quick Start</a> &bull;
  <a href="#-the-problem">Why</a> &bull;
  <a href="#-token-savings-grep-vs-lsp-per-operation">Savings</a> &bull;
  <a href="#-architecture-9-hooks--1-tracker">Architecture</a> &bull;
  <a href="#-how-each-hook-works">Hooks</a> &bull;
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img src="assets/token-savings.png" alt="LSP vs Grep token savings — 73% per week" width="720">
</p>

---

## In Action

When Claude greps for a code symbol, the call runs and Claude gets the exact LSP call once per session:

```
LSP-FIRST: Grep pattern contains code symbol(s) [handleSubmit]. This Grep runs;
for symbols LSP is exact and cheaper (find_references / find_definition / find_workspace_symbols):
  handleSubmit:
    mcp__cclsp__find_references("handleSubmit")  (cclsp)
```

When Claude reads a 400-line file whole, the first try is refused with the way to find the part:

```
BIG READ: orders-service.ts is 412 lines (~5k tokens), read whole.
Find the part first: grep -n '<symbol or text>' src/orders-service.ts,
or LSP find_workspace_symbols / find_definition for a symbol.
Then Read with offset/limit (30-80 lines around the match).
Truly need the whole file → repeat the same Read once; it passes.
```

No generic advice. Every message is parametrized by the actual file or symbol Claude touched.

## What changed in v2.4: refuse once, then trust

v1-v2.3 blocked hard. After months of daily use the blocks turned out to cost more than they saved: a blocked call burns a whole turn at full context, about 10x the Read it was protecting. So v2.4 keeps one hard block on the grep path (plus the agent-delegation block for forced explorers and worktree agents) and turns everything else into one nudge per session or a refuse-once:

| Hook | v2.3 | v2.4 |
|------|------|------|
| Grep / Glob on a code symbol | block | runs, LSP hint once per session |
| Read of code before LSP warmup, Gates 4-5 | block | runs, nudge once per session per gate |
| `grep` for a code symbol in Bash | block | **block until the first LSP call (or the ToolSearch that loads the LSP tools)**, then a hint once per session |
| Read of a file over 300 lines, whole | — | refused once, the same Read again passes |
| Read of the same unchanged file + range | — | refused once, the same Read again passes |
| `cat` / `head -500` / `sed -n 1,$p` of a file over 300 lines | — | refused once; ranges (`sed -n 10,80p`, `head -40`) and pipes always pass |
| Agent spawned without `## LSP CONTEXT` (non-forced) | `decision: "warn"`, silently dropped by Claude Code | delivered as `additionalContext` |

The grep block stayed because its fix costs exactly one call. It never applies where that call is impossible: subagents (no ToolSearch), and projects where no LSP provider is detected. It refuses at most twice per session, so an LSP server that keeps erroring costs two turns, not one per grep.

**Deferred MCP tools.** When Claude Code defers MCP tools (tool search), `mcp__cclsp__*` is listed but not callable until ToolSearch loads its schema. A hint that names an uncallable tool is ignored and the model quietly greps. The Grep, Glob and Bash hints, the Gate 1 warmup nudge and the grep block now carry the one-line preload, for example `ToolSearch("select:mcp__cclsp__find_workspace_symbols,mcp__cclsp__find_references,...")`.

**State is private.** Hint markers, the re-read ledger and refuse-once markers live under `~/.claude/state/` with 0600 files (never the shared `/tmp`), and `lsp-session-reset.js` deletes anything older than a day.

---

## ⚡ Quick Start

```bash
git clone https://github.com/nesaminua/claude-code-lsp-enforcement-kit.git
cd claude-code-lsp-enforcement-kit
bash install.sh
# Windows: pwsh ./install.ps1
```

Restart Claude Code. Done. The installer is idempotent — safe to re-run on upgrades.

Or install it as a plugin (no changes to your `settings.json`):

```
/plugin marketplace add nesaminua/claude-code-lsp-enforcement-kit
/plugin install lsp-enforcement-kit@lsp-enforcement-kit
```

Use one or the other, not both: each registers the same hooks.

Verify:

```bash
bash scripts/lsp-status.sh
```

---

## 🎯 The Problem

Claude Code defaults to **Grep + Read** for code navigation. This works, but it's wasteful:

```
"Where is handleSubmit defined?"

Grep approach:
  Grep("handleSubmit") → 23 matches, ~1500 tokens of output
  Read file1.tsx (wrong) → 2500 tokens
  Read file2.tsx (still wrong) → 2500 tokens
  Read file3.tsx (found it) → 2500 tokens
  ─────────────────────────────────────
  Total: ~9,000 tokens, 4 tool calls

LSP approach:
  find_definition("handleSubmit") → form-actions.ts:42, ~80 tokens
  Read form-actions.ts:35-55 → ~150 tokens
  ─────────────────────────────────────
  Total: ~230 tokens, 2 tool calls
```

**~40x fewer tokens. Same answer.**

A rule in CLAUDE.md saying "use LSP" helps ~60% of the time. Hooks make it stick: a hint at the exact moment Claude reaches for grep, with the exact LSP call to make.

## 💰 Token Savings: Grep vs LSP Per Operation

| Task | Grep approach | LSP approach | Saved |
|------|--------------|--------------|-------|
| Find definition of `handleSubmit` | Grep → 23 matches (~1500 tok) + 2 wrong Reads (~5000 tok) = **~6500 tok** | `find_definition` → file:line (~80 tok) + 1 targeted Read (~500 tok) = **~580 tok** | **91%** |
| Find all usages of `UserService` | Grep → 15 matches (~1200 tok), scan results (~300 tok) = **~1500 tok** | `find_references` → 8 file:line pairs (~150 tok) = **~150 tok** | **90%** |
| Check type of `formData` | Read full file (~2500 tok), search visually = **~2500 tok** | `get_hover` → type signature (~60 tok) = **~60 tok** | **98%** |
| Find component `InviteForm` | Glob (~200 tok) + Grep (~800 tok) + Read wrong file (~2500 tok) = **~3500 tok** | `find_workspace_symbols` → exact location (~100 tok) = **~100 tok** | **97%** |
| Who calls `validateToken`? | Grep → noisy results (~1500 tok) + 3 Reads to verify (~6000 tok) = **~7500 tok** | `get_incoming_calls` → caller list (~200 tok) + 1 Read (~500 tok) = **~700 tok** | **91%** |

## 📊 Real-World Data: 1 Week, 2 Projects

Aggregate from a week of development across 2 TypeScript projects (April 2026, v2.x with hard blocks):

| Metric | With LSP | Without LSP (estimated) |
|--------|----------|------------------------|
| LSP navigation calls | 39 | — |
| Grep calls on code symbols | 0 (blocked) | ~120 |
| Unique code files Read | 53 | ~180 |
| Estimated navigation tokens | **~85k** | **~320k** |
| **Tokens saved** | | **~235k (~73%)** |

**How the estimate works:**
- Each blocked Grep saves ~1200 tokens of noisy output
- Each avoided Read saves ~1500 tokens of file content loaded into context
- 39 LSP calls cost ~4k tokens total (precise, compact results)
- Without LSP: ~120 Greps + ~180 Reads = ~315k tokens for the same navigation work
- With LSP: 39 nav calls + 53 targeted Reads = ~84k tokens

## 🔌 Works with any LSP MCP server

v2.1 introduces **provider-aware block messages**. The kit detects which LSP MCP server(s) you have installed and tailors its suggestions accordingly:

- **Claude Code's built-in `LSP` tool** (since v2.5) — fed by the official `*-lsp` plugins (`typescript-lsp`, `pyright-lsp`, `gopls-lsp`, `rust-analyzer-lsp`, `csharp-lsp`, ...). Detected from `enabledPlugins` in user, project and managed settings, and only in a project the plugin can serve (`tsconfig.json` or `package.json`, `pyproject.toml` and the like, `go.mod`, `Cargo.toml`, `*.sln` or `*.csproj`, up to two folders down) with its language server on PATH. In a docs repo the hooks stay out of the way. Suggestions use `LSP(operation: "workspaceSymbol", query: ...)`, `findReferences`, `documentSymbol`, and the preload is `ToolSearch("select:LSP")`.
- [**cclsp**](https://github.com/ktnyt/cclsp) — standalone MCP server. Suggestions use `mcp__cclsp__find_definition`, `find_references`, `find_workspace_symbols`, etc. Its last commit was in February 2026, so the built-in tool is the default now.
- [**Serena**](https://github.com/oraios/serena) — high-level symbol MCP server (MIT, by Oraios AI). Multi-language support (Python, Go, Rust, Java, TypeScript, Vue, and more via its bundled `solidlsp` wrapper). Suggestions use `mcp__serena__find_symbol`, `find_referencing_symbols`, `get_symbols_overview`.
- **Both installed** — suggestions show entries for both providers.
- **None detected** — the LSP hooks stay silent: no refusal, no install hints.

Only plugins from the official `claude-plugins-official` marketplace count; `*-lsp` plugins from other marketplaces are ignored.

Detection reads Claude Code config (`~/.claude.json`, settings files, managed settings) and matches known server names. Where no provider is found, the LSP hooks say nothing. The shared helper is in `hooks/lib/detect-lsp-provider.js` — adding a new provider means adding one entry to its `PROVIDERS` registry, with no changes to the individual hooks.

## 🏗️ Architecture: 9 Hooks + 1 Tracker

```
                    PreToolUse                          PostToolUse
                    ──────────                          ───────────

 Grep call ──→ [lsp-first-guard.js] ──→ NUDGE (once)
                  detects code symbols,
                  suggests LSP equivalent

 Glob call ──→ [lsp-first-glob-guard.js] ──→ NUDGE (once)
                  flags *UserService*, **/handleFoo*.ts;
                  ignores *.ts, *subdomain*, src/**

 Bash(grep) ──→ [bash-grep-block.js] ──→ BLOCK until LSP used, then NUDGE (once)
                  catches grep/rg/ag/ack
                  in shell commands

 Read(.tsx) ──→ [lsp-first-read-guard.js] ──→ NUDGE (once per gate)
                  5 progressive gates
                  (warmup → orient → nav → surgical)

 Read(any) ───→ [big-read-guard.js] ──→ REFUSE ONCE (> 300 lines, whole)
 Read(any) ───→ [reread-guard.js] ──→ REFUSE ONCE ←──── records each Read
                  same file + range, unchanged
 Bash(cat…) ──→ [bash-big-read-guard.js] ──→ REFUSE ONCE (> 300 lines, whole)

 Agent(impl) ─→ [lsp-pre-delegation.js] ──→ BLOCK (explorers, worktrees) / NUDGE
                  subagents can't access MCP,
                  orchestrator must pre-resolve

 LSP call ─────────────────────────────────────→ [lsp-usage-tracker.js]
 ToolSearch ───────────────────────────────────→   tracks warmup, nav_count,
                                                   tools_loaded, read_count

                    SessionStart
                    ────────────

 startup/clear ──→ [lsp-session-reset.js] ──→ WIPE LSP state of the project
 compact ───────→ keeps LSP state, drops re-read ledger + hints
 any start ─────→ prunes hook state older than a day
```

> **v2 note:** versions before v2 had two silent bypass routes that let
> Claude read code files without ever calling LSP:
> (1) `Glob("*SymbolName*")` had no guard, and (2) `nav_count` persisted
> for 24 h across sessions, so a new session inherited "surgical mode"
> (unlimited reads) from yesterday's LSP work. Both are closed in v2 by
> `lsp-first-glob-guard.js` and `lsp-session-reset.js`. If you installed
> v1, re-run `bash install.sh` — it merges the new hooks without touching
> your existing settings.

## 🔧 How Each Hook Works

### 1. `lsp-first-guard.js` — Grep Nudge

**Hook type:** PreToolUse | **Matcher:** `Grep`

Intercepts every Grep call and detects code symbols in the pattern. The Grep runs; the first time in a session Claude gets the matching LSP call as `additionalContext`. A mixed alternation (`theme-init|themeInitScript`) passes without a hint, since LSP can't search the literal half.

| Pattern | Detected as | Action |
|---------|------------|--------|
| `getUserById` | camelCase symbol | nudge |
| `UserService` | PascalCase symbol | nudge |
| `router.refresh` | dotted symbol | nudge |
| `write_audit_log` | snake_case function | nudge |
| `create-folder-modal` | component filename | nudge |
| `TODO` | keyword | allow |
| `NEXT_PUBLIC_URL` | env var (SCREAMING_SNAKE) | allow |
| `flex-col` | CSS class | allow |
| `*.md`, `*.json`, `*.sql` | non-code file glob | allow |
| `.task/`, `node_modules/` | non-code path | allow |

**Hint example** (with both cclsp and Serena detected):
```
LSP-FIRST: Grep pattern contains code symbol(s) [handleSubmit]. This Grep runs;
for symbols LSP is exact and cheaper (find_references / find_definition / find_workspace_symbols):
  handleSubmit:
    mcp__cclsp__find_references("handleSubmit")  (cclsp)
    mcp__serena__find_referencing_symbols("handleSubmit")  (Serena)
```
If only one provider is installed, only that suggestion appears.

### 2. `lsp-first-glob-guard.js` — Glob Symbol Nudge

**Hook type:** PreToolUse | **Matcher:** `Glob`

Closes the gap where Claude searches for a symbol by *filename pattern* instead of content. Without this hook, `Glob("*UserService*")` silently returns the file, Claude reads it, and LSP enforcement never fires.

The guard parses the glob pattern, extracts alphabetic tokens, and nudges once per session if any token looks like a code symbol (PascalCase, camelCase, or snake_case with 3+ parts). The Glob itself runs. Lowercase-only tokens and short generic words never trigger it.

| Pattern | Detected as | Action |
|---------|------------|--------|
| `*UserService*` | PascalCase symbol | nudge |
| `**/AuthProvider.tsx` | PascalCase in path | nudge |
| `*createOrder*` | camelCase symbol | nudge |
| `*handleSubmit*` | camelCase handler | nudge |
| `*get_user_sessions*` | snake_case function | nudge |
| `src/**/*.ts` | extension pattern | allow |
| `*.tsx`, `**/*.json` | extension pattern | allow |
| `*subdomain*`, `*auth*` | lowercase concept | allow |
| `**/middleware*` | file concept | allow |
| `tsconfig.json`, `next.config.ts` | framework config | allow |
| `README.md` | docs | allow |

**Allowed by design:** lowercase concept searches (`*auth*`, `*subdomain*`) are legitimate file discovery by topic. Only symbol-shaped tokens (casing patterns) get the hint, because those belong to `find_workspace_symbols`.

### 3. `bash-grep-block.js` — Shell Grep Guard

**Hook type:** PreToolUse | **Matcher:** `Bash|mcp__.*__ctx_(execute|batch|batch_execute)`

Same detection logic, but for `Bash(grep "UserService" src/)`, `Bash(rg handleSubmit)`, etc., quoted or not. The same greps sent through [context-mode](https://github.com/mksglu/context-mode) (`ctx_execute` with a shell language, `ctx_batch`) are judged too, so both can run side by side with no extra setup. This is the one hook that still blocks: a code-symbol grep over code paths is refused **until the session's first successful LSP call, or a ToolSearch that loaded the LSP tools**. The block names the exact LSP call and, for deferred tools, the ToolSearch preload. After that the grep runs with a hint once per session. Subagents, machines with no detected LSP provider, and a session that was already refused twice get only the hint.

Allows silently: `git grep` (history search), greps that only list files, count or test for a match (`-l`, `-L`, `-c`, `-q`, `rg --files`, `ag -g`, `ack -f`; every grep in the command must be one), non-code paths, non-code file type filters, patterns without code symbols, and command lists (`;`, `&&`, `||`) in which every grep, judged alone, searches only non-code files or no symbol (`cat src/a.ts; grep -n "Threads" notes.md`).

### 4. `lsp-first-read-guard.js` — Progressive Read Gate

**Hook type:** PreToolUse | **Matcher:** `Read`

Nudges a "navigate first, read targeted" workflow through 5 gates. Since v2.4 no gate blocks: the Read runs and each gate's hint reaches Claude once per session.

```
Gate 1 — Warmup
  No LSP state file → nudge: call get_diagnostics(<this file>) first

Gate 2 — Free Orientation (reads 1-2)
  no message

Gate 3 — Warning (read 3)
  user-visible warning if no LSP nav calls yet

Gate 4 — Navigate, don't scan (reads 4-5)
  nudge if nav_count < 1

Gate 5 — Surgical Mode (reads 6+)
  nudge if nav_count < 2
  After 2 nav calls → no more hints
```

**Session flow:**
```
Session starts
  │
  ├─ Read(page.tsx) → runs, Gate 1 nudge → "warmup first"
  │
  ├─ get_diagnostics(file.ts) → tracker writes warmup_done=true
  │
  ├─ Read(page.tsx) → Gate 2 (1 of 2 free)
  ├─ Read(actions.ts) → Gate 2 (2 of 2 free)
  ├─ Read(types.ts) → Gate 3 warning
  ├─ Read(helpers.ts) → runs, Gate 4 nudge
  │
  ├─ find_workspace_symbols("MyFunc") → tracker: nav_count=1
  │
  ├─ Read(utils.ts) → no message
  ├─ Read(service.ts) → runs, Gate 5 nudge
  │
  ├─ find_references("MyFunc") → tracker: nav_count=2
  │
  └─ SURGICAL MODE — no more hints
```

**Always allowed (no gate):**
- Non-code files: `.md`, `.json`, `.yaml`, `.env`, `.sql`, `.css`, `.html`
- Config files: `tsconfig.json`, `next.config.ts`, `package.json`
- Test files: `*.test.ts`, `*.spec.tsx`
- Non-code paths: `.task/`, `.claude/`, `node_modules/`, `__tests__/`

**Dedup:** Reading the same file at different line ranges counts as 1 Read.

### 5. `lsp-pre-delegation.js` — Agent Pre-Resolution

**Hook type:** PreToolUse | **Matcher:** `Agent`

Claude Code subagents **cannot access MCP tools** — this is an architectural limitation of the platform. Without this hook, every delegated agent falls back to Grep+Read, bypassing all LSP enforcement.

```
// BLOCKED — no LSP context
Agent({
  prompt: "Fix handleSubmit in the form component",
  isolation: "worktree"
})

// ALLOWED — pre-resolved LSP context
Agent({
  prompt: `Fix handleSubmit error handling.

    ## LSP CONTEXT (pre-resolved by orchestrator)
    - handleSubmit: defined at form-actions.ts:42, called from page.tsx:15
    - FormComponent: defined at form.tsx:8, used in page.tsx:120`,
  isolation: "worktree"
})
```

**Three enforcement tiers:**

| Tier | Agents | Enforcement |
|------|--------|-------------|
| Force | `frontend-explorer`, `backend-explorer`, `db-explorer` | Always BLOCK without LSP context |
| Worktree | Worktree-isolated agents | BLOCK without LSP context |
| Standard | Implementation agents during the implement phase | nudge via `additionalContext`, once per session (before v2.4 this was a `decision: "warn"` that Claude Code dropped) |
| Exempt | Reviewers, testers, planners, auditors | Never enforced (read-only) |

### 6. `lsp-session-reset.js` — Stale State Wiper

**Hook type:** SessionStart | **Matcher:** none (runs on every start; what it does depends on the `source`: startup, clear, compact, resume)

The Read guard's state file (`~/.claude/state/lsp-ready/lsp-ready-<hash>`, one per project and session) has a 24-hour expiry. Without this hook, a new session inherits yesterday's `nav_count` — and if that count was ≥ 2, the guard is permanently in **surgical mode** for today's session: unlimited Reads with zero LSP calls required. A full bypass of the enforcement chain.

On a fresh start (`startup`, `clear`) this hook deletes the session's state file. The next code Read gets the Gate 1 warmup nudge again, and a code-symbol grep in Bash is blocked again until the first LSP call. On `compact` the LSP state stays (LSP really was used), but the session's re-read ledger and one-time hints are dropped, since the context they assumed was summarized away. `resume` keeps everything. Every start also prunes hook state older than a day. After warmup, the standard progression kicks in (Gate 2 → 3 → 4 → 5) until real LSP navigation calls turn on surgical mode.

**Session lifecycle with reset:**
```
Session start
  │
  ├─ lsp-session-reset.js → unlinks this session's lsp-ready-<hash>
  │
  ├─ Read(page.tsx) → runs, Gate 1 nudge → "warmup first"
  │
  ├─ get_diagnostics(file.ts) → tracker writes warmup_done=true
  │
  ├─ Read × 2 (free) → Gate 3 warning → Gate 4 nudge → LSP nav → …
  │
  └─ (2 nav calls later) SURGICAL MODE unlocked
```

**Safety:** the hook only deletes the current session's flag. Other sessions in the same project (parallel terminals, worktree tools, agent UIs) keep theirs, and LSP loaded in one of them does not count for another. Failure is silent (never blocks session start).

**Preload at start (v2.5):** on every start but `resume` it also returns the ToolSearch preload line for the detected providers as `additionalContext`, so a session with deferred LSP tools loads them before its first search instead of being refused one grep. It is a few hundred tokens in the cached prefix.

### 7. `lsp-usage-tracker.js` — State Tracker

**Hook type:** PostToolUse | **Matcher:** the built-in `LSP` tool and every cclsp or Serena tool, standalone or plugin-wrapped (`LSP|mcp__(plugin_[^_]+_)?(cclsp|serena)__.*`), and `ToolSearch`

Tracks successful LSP calls in a state file per project and session. Other hooks read this state to make gate decisions. A `ToolSearch` whose response holds LSP tool schemas sets `tools_loaded: true`, which lifts the Bash grep block.

**Partial references (v2.7):** a language server that is still loading the project can answer a references call with part of the list and no sign of it. A references call within two minutes of the first LSP call gets one note per session: the list may be partial, the same call repeated in about 20 seconds returns all of it.

**State file:** `~/.claude/state/lsp-ready/lsp-ready-<md5 of project root + session id>`

```json
{
  "cwd": "/path/to/project",
  "warmup_done": true,
  "nav_count": 25,
  "read_count": 38,
  "read_files": ["src/page.tsx", "src/actions.ts"],
  "timestamp": 1775818285727,
  "last_tool": "mcp__cclsp__find_references"
}
```

**Cold start handling:** Detects the cclsp "No Project" error (upstream bug where `find_workspace_symbols` doesn't prime the TypeScript project). Emits a `systemMessage` with the correct fix — call a file-based tool first. It's an ordering bug, not a timing issue.

### 8. `big-read-guard.js` — Read the Part, Not the File

**Hook type:** PreToolUse | **Matcher:** `Read`

The first whole-file Read (no `offset`/`limit`) of a text file over **300 lines** in a session is refused with the way to find the part: `grep -n` for text, LSP for a symbol, `grep -n '^#'` for the headings of a `.md`. Then Claude reads 30-80 lines around the match. If the whole file is really needed, the identical Read right after the refusal passes, so the worst case is one extra call. Images, PDFs and notebooks are never touched, and neither are the tool outputs Claude Code saves when they are too large for the context (`~/.claude/projects/<project>/<session>/tool-results/`): Claude Code itself tells the model to read those.

An advisory version of this ("prefer offset/limit") was followed 3 times out of 82. Refuse-once is what changed the habit.

### 9. `reread-guard.js` — Don't Read What's Already in Context

**Hook type:** PreToolUse + PostToolUse | **Matcher:** `Read`

PostToolUse records every Read (file, offset, limit, mtime, size). PreToolUse refuses a Read of the same file and range while the file is unchanged, because its content is already in the context. A different range, an edited file, or the same Read repeated right after the refusal pass. After a `/compact` the ledger is dropped, because the content is no longer in context.

Count your own re-reads, before and after installing:

```bash
node scripts/reread-count.js --until 2026-12-01
node scripts/reread-count.js --since 2026-12-01
```

It reads the transcripts in `~/.claude/projects` locally and prints numbers only. A re-read is the same range of the same file with the same content, in one context, with no compaction in between. `--project name` and `--json` narrow and export it. Claude Code deletes transcripts after 30 days by default, so count the "before" first.

Up to v2.6.4 this README said 246 of 710 Reads were re-reads. That came from a one-off script, and a recount did not confirm it, so the number is gone. The likely cause: Claude Code can write a message into the transcript twice, and the copies were counted as reads.

### 10. `bash-big-read-guard.js` — The Shell Route

**Hook type:** PreToolUse | **Matcher:** `Bash`

The same 300-line rule for `cat`, `bat`, `nl`, `less`, `more`, `head`/`tail` past 300 lines or `-n +K`, and `sed -n` to `$` or wider than 300 lines. Refused once per file and session; the same command repeated passes. Ranges (`sed -n 10,80p`, `head -40`), pipes (`cat f | grep x`), copies (`cat f > g`), heredoc writes (`cat > f <<EOF`), text inside quotes (a commit message that mentions `cat big.ts`), saved tool outputs and small files always pass. Several big files in one command are refused together, so the repeat passes whole. Files are counted up to 4 MB, and FIFOs and devices are never opened.

## 📦 Installation

### Option 1: Give the repo to Claude Code (recommended)

```bash
git clone https://github.com/nesaminua/claude-code-lsp-enforcement-kit.git
cd claude-code-lsp-enforcement-kit
```

Then tell Claude Code:

```
Run bash install.sh in this repo to set up LSP enforcement hooks.
```

The install script:
- Copies 10 hooks + the shared `lib/` helpers to `~/.claude/hooks/`
- Copies the LSP-first rule to `~/.claude/rules/`
- **Merges** hook registrations into your existing `~/.claude/settings.json` (won't overwrite your other hooks)
- Enables the official `typescript-lsp` plugin, which serves Claude Code's built-in `LSP` tool
- Creates `~/.claude/state/` for tracking
- Verifies everything at the end
- Safe to re-run: entries are deduped by command path (a kit hook you moved to another matcher stays where you put it), so upgrading from any older version just adds what's missing without touching anything else
- Copies `settings.json` to a private `settings.json.lsp-kit-bak-<timestamp>` before changing it (the kit's last 3 are kept, your own backups are never touched; a re-run with nothing to change writes nothing), and refuses to touch a `settings.json` that is not valid JSON (comment, trailing comma, BOM) instead of replacing it

### Option 2: Run the script yourself

**macOS / Linux:**
```bash
git clone https://github.com/nesaminua/claude-code-lsp-enforcement-kit.git
cd claude-code-lsp-enforcement-kit
bash install.sh
```

**Windows (PowerShell):**
```powershell
git clone https://github.com/nesaminua/claude-code-lsp-enforcement-kit.git
cd claude-code-lsp-enforcement-kit
pwsh ./install.ps1
```

If you set `CLAUDE_CONFIG_DIR`, both installers put the hooks and settings there instead of `~/.claude`, and the hooks read `.claude.json` and keep their state there too.

Needs PowerShell 7+ (`pwsh`). Windows PowerShell 5.1 (`powershell.exe`) is refused: it cannot parse settings.json into a table and older versions of this script overwrote the file there.

Output:
```
=== LSP Enforcement Kit — Install ===

[1/4] Directories ready
[2/4] Copied 10 hooks + lib + 1 rule
[3/4] settings.json updated (merged, not overwritten)
[4/4] Verifying...

  Hooks installed:  10/10
  Rule installed:   yes
  Plugin enabled:   yes
  State directory:  yes

Done. Restart Claude Code to activate.
```

### Option 3: Manual setup

<details>
<summary>Click to expand manual steps</summary>

#### Prerequisites

- Claude Code (CLI, Desktop, or IDE extension)
- TypeScript/JavaScript project

#### Step 1: Copy files

```bash
mkdir -p ~/.claude/hooks/lib ~/.claude/state ~/.claude/rules
cp hooks/*.js ~/.claude/hooks/
cp hooks/lib/*.js ~/.claude/hooks/lib/
cp rules/lsp-first.md ~/.claude/rules/
```

#### Step 2: Enable the plugin

In `~/.claude/settings.json`, add to `enabledPlugins`:

```json
{
  "enabledPlugins": {
    "typescript-lsp@claude-plugins-official": true
  }
}
```

#### Step 3: Register hooks in settings.json

**IMPORTANT:** If you already have hooks, **add** these entries to your existing arrays — don't replace them.

Add to `PreToolUse` array:

```json
{
  "matcher": "Grep",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/lsp-first-guard.js" }]
},
{
  "matcher": "Glob",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/lsp-first-glob-guard.js" }]
},
{
  "matcher": "Bash",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/bash-grep-block.js" }]
},
{
  "matcher": "Read",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/lsp-first-read-guard.js" }]
},
{
  "matcher": "Agent",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/lsp-pre-delegation.js" }]
},
{
  "matcher": "Read",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/big-read-guard.js" }]
},
{
  "matcher": "Read",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/reread-guard.js" }]
},
{
  "matcher": "Bash",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/bash-big-read-guard.js" }]
}
```

Add to `PostToolUse` array:

```json
{
  "matcher": "LSP|mcp__(plugin_[^_]+_)?(cclsp|serena)__.*",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/lsp-usage-tracker.js" }]
},
{
  "matcher": "ToolSearch",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/lsp-usage-tracker.js" }]
},
{
  "matcher": "Read",
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/reread-guard.js" }]
}
```

Add to `SessionStart` array (create it if missing). Leave out `matcher`: for `SessionStart` it filters on how the session started (`startup`, `resume`, `clear`, `compact`), so any other value means the hook never runs.

```json
{
  "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/lsp-session-reset.js" }]
}
```

</details>

### Verify

Run the health-check script:

```bash
bash scripts/lsp-status.sh
```

Expected output:

```
LSP Enforcement Kit — Status
============================

  Hook files:          ✓ 10/10
  Shared lib/helper:   ✓ yes
  Settings registered: ✓ PreToolUse(8) PostToolUse(3) SessionStart(1)
  Detected providers:  ✓ cclsp

State for current cwd (/path/to/project)
------------------------
  Warmup done:         yes
  nav_count:           5 (LSP navigation calls)
  read_count:          7 (unique code files read)
  Last tool:           mcp__cclsp__find_references (2min ago)

  ✓ Surgical mode active — all Reads unlimited for this session.

Diagnostic summary
------------------
  All checks passed. Enforcement is active.
```

Or restart Claude Code and ask "Where is handleSubmit defined?" — Claude should use `find_definition`, not Grep.

### Tests

```bash
node --test
```

No dependencies (Node 18+). Each test runs a hook as a child process with a throwaway `HOME` (all hook state lives under it), so your real `~/.claude` is never touched. The upgrade test needs the `v2.3.3` tag and is skipped in a tarball or shallow clone.

## 📚 LSP Tool Reference

| Tool | Question It Answers | Output |
|------|-------------------|--------|
| `find_definition` | Where is X defined? | file:line of definition |
| `find_references` | Where is X used? | All file:line usages |
| `find_workspace_symbols` | Find anything named X | All matching symbols in project |
| `find_implementation` | What implements this interface? | Concrete implementations |
| `get_incoming_calls` | What calls X? | All callers with file:line |
| `get_outgoing_calls` | What does X call? | All callees with file:line |
| `get_hover` | What type is X? | Type signature + docs |
| `get_diagnostics` | Any errors in this file? | TypeScript errors/warnings |

## 🐍 Optional: Python, Go, Rust, C# Support

The `typescript-lsp` plugin only covers TypeScript/JavaScript. For other languages, enable the matching official plugin (`pyright-lsp`, `gopls-lsp`, `rust-analyzer-lsp`, `csharp-lsp`) and install its language server (for C#: `dotnet tool install --global csharp-ls`, .NET SDK needed). The kit knows these five plugins; others (`jdtls-lsp`, ...) work in Claude Code but the hooks stay silent for them until their project files and server are added to `hooks/lib/detect-lsp-provider.js`. Or install `cclsp`, a standalone MCP server that connects Claude Code to any Language Server:

```bash
npm install -g cclsp
```

Then install the language server for your language:

```bash
# Python
pip install python-lsp-server

# Go
go install golang.org/x/tools/gopls@latest

# Rust
rustup component add rust-analyzer
```

Create `~/.config/claude/cclsp.json`:

```json
{
  "servers": [
    {
      "extensions": ["py", "pyi"],
      "command": ["pylsp"]
    },
    {
      "extensions": ["go"],
      "command": ["gopls", "serve"]
    },
    {
      "extensions": ["rs"],
      "command": ["rust-analyzer"]
    }
  ]
}
```

Add to your Claude Code MCP config (`~/.claude.json`):

```json
{
  "mcpServers": {
    "cclsp": {
      "type": "stdio",
      "command": "cclsp",
      "args": []
    }
  }
}
```

The hooks work identically — they detect code symbols by naming convention, not by language. Once `cclsp` is connected, `find_definition`, `find_references`, etc. work across all configured languages.

## ❓ FAQ

**Q: Does this work with Python/Go/Rust?**
Out of the box — TypeScript/JavaScript (`typescript-lsp`). For Python, Go, Rust and C#, enable the official plugin and install its server, or install `cclsp` + the language server (see section above). The hooks themselves are language-agnostic.

**Q: What if LSP gives wrong results?**
The hooks don't eliminate Grep. Since v2.4 a Grep for a code symbol runs with a one-time hint; only a shell `grep` for a symbol is blocked, and only until the session's first LSP call. If LSP returns empty, Claude greps as before.

**Q: Won't the Read gate slow down simple tasks?**
Since v2.4 the Read gate never stops a Read, it only sends one hint per gate per session. After 2 LSP navigation calls the hints stop (surgical mode). Non-code files (config, tests, docs) are never gated. The size and re-read guards cost at most one extra call per file, because the repeated call passes.

**Q: Why block Agent delegation without LSP context?**
Claude Code subagents cannot access MCP tools (architectural limitation). Without pre-resolved context, every delegated agent falls back to exploratory Grep+Read, burning thousands of tokens and bypassing all enforcement.

**Q: Known issues?**
`find_workspace_symbols` fails with "No Project" if called before any file-based LSP tool (cclsp upstream bug). The tracker detects this and tells Claude to call `get_diagnostics` first. Not a timing issue — ordering issue.

**Q: I liked the hard blocks. Can I keep them?**
Pin v2.3.3 (`git checkout v2.3.3 && bash install.sh`). v2.4 is the version I run every day: the blocks cost more turns than they saved.

**Q: I installed v1 and shared it with my team — should I upgrade?**
Yes. v1 had two silent bypass routes (Glob symbol search and stale session state) that let Claude navigate code without ever calling LSP. Both are closed in v2. Just re-run `bash install.sh` — it's idempotent and only adds the missing hook entries to your `settings.json`. No existing configuration is touched.

**Q: Does this work with Serena?**
Yes. Since **v2.1**, the kit detects your LSP MCP provider and tailors its block-message suggestions. If you run [Serena](https://github.com/oraios/serena) (the multi-language MCP symbol toolkit by Oraios AI — MIT), the hooks will point you at `mcp__serena__find_symbol`, `find_referencing_symbols`, and `get_symbols_overview` instead of cclsp tools. The enforcement logic (Grep/Glob/Read/Agent gates, session reset) is provider-agnostic — it works the same for both. You can also run cclsp and Serena side-by-side; suggestions then show both.

This is pure interop — the kit ships no Serena code, uses only their public tool names in suggestion strings, and reads only your own config to detect which provider is active.

**Q: What about Python/Go/Rust? cclsp is TypeScript-only.**
Two options:
1. Install a standalone `cclsp` MCP server with multi-language config (see the "Optional" section above), OR
2. Install [Serena](https://github.com/oraios/serena) — it bundles `solidlsp`, a unified wrapper around language servers for Python, Go, Rust, Java, TypeScript, Vue, PHP, Ruby, Swift, Elixir, Clojure, Bash, PowerShell, and more. The kit will detect Serena automatically and adapt its suggestions.

The hook detection logic itself is language-agnostic — it works on naming conventions (PascalCase, camelCase, snake_case), not language-specific ASTs.

## 📄 License

MIT — see [LICENSE](LICENSE)

---

<p align="center">
  Made for Claude Code power users who care about token efficiency.
  <br>
  <a href="https://github.com/nesaminua/claude-code-lsp-enforcement-kit/issues">Report an issue</a> &bull;
  <a href="https://github.com/nesaminua/claude-code-lsp-enforcement-kit/releases">Releases</a> &bull;
  <a href="CHANGELOG.md">Changelog</a>
</p>
