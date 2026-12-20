# Changelog

All notable changes to the LSP Enforcement Kit. Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), adhering to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- **LSP state is kept per session.** Sessions running side by side in one project shared one state file: a new session starting wiped it for all of them, so a session that had loaded LSP got its greps refused again, and LSP loaded in one session lifted the block for every other. The file is now keyed by project and session id (`~/.claude/state/lsp-ready/`), pruned after a day like the other state. `lsp-status.sh` shows the newest session of the project.
- **Saved tool outputs are not big reads.** Claude Code saves an output too large for the context under `projects/<project>/<session>/tool-results/` in its config folder and tells the model to read it; `big-read-guard.js` and `bash-big-read-guard.js` refused that read once. They now let it pass, also with `CLAUDE_CONFIG_DIR`.

## [2.8.1] — 2026-12-19

### Fixed
- **C# projects in subfolders count.** `*.sln`, `*.slnx` and `*.csproj` are looked for up to two folders below the project root (`src/App/App.csproj`), skipping `bin`, `obj`, `node_modules` and dot folders. Other languages are unchanged.

## [2.8.0] — 2026-12-19

### Added
- **C#:** the official `csharp-lsp` plugin counts, in a project with a top-level `*.sln`, `*.slnx` or `*.csproj` and `csharp-ls` on PATH. Symbol greps over `.cs` files are judged like the TypeScript ones and whole Reads of `.cs` files get the warmup hint. Greps over `.csproj`, `.sln`, `.props` and `.targets` run.

## [2.7.1] — 2026-12-19

### Fixed
- **A doc grep after a code command runs.** In a command list (`;`, `&&`, `||`) each grep is judged on its own, so `cat src/view.ts; grep -n "Threads" docs/report.md` is no longer refused. A pipeline stays one unit, and lists with a heredoc or command substitution keep the whole-command check.

Thanks to @mygrexit (#17).

## [2.7.0] — 2026-12-19

### Added
- **`scripts/reread-count.js`** counts re-reads in your own transcripts, with `--since` and `--until` for before and after.
- **context-mode:** the grep guard also judges shell greps sent through `ctx_execute`, `ctx_batch` and `ctx_batch_execute`. The installers widen the old `Bash` matcher in place; a matcher you changed stays.
- **Partial references note:** a references call within two minutes of the first LSP call says once per session that the server may still be loading the project and the list may be partial.

### Fixed
- **Unquoted symbols are caught.** `grep -rn activateBoard src` took `src` for the pattern and ran. Flags with a value (`-A 3`, `-t js`, `--include "*.js"`), `-e`, pipes and `xargs` are read too; `grep -v` and greps over non-code files still run.
- A grep over `node_modules/...` given as a relative path runs, as one with a path before it already did.
- **The "246 of 710 Reads" number is gone** from the README. A recount did not confirm it.

## [2.6.4] — 2026-12-17

### Fixed
- **`CLAUDE_CONFIG_DIR` is honored** (#8). `install.sh` and `install.ps1` install the hooks, rule and settings into it, and the hook commands name that path. The hooks read `.claude.json` and `settings.json` from it and keep their state there, so a moved config is no longer taken for "no LSP". Without the variable nothing changes, and the commands stay `~/.claude/hooks/...`, so a re-install adds no duplicates.

## [2.6.3] — 2026-12-17

### Fixed
- **Listing greps are no longer blocked.** `grep -l`, `-L`, `-c`, `-q` and their long forms, `rg -l/-c/-q/--files`, `ag -l/-L/-c/-g` and `ack -l/-L/-c/-f/-g` print file names, counts or nothing, so no LSP call replaces them. A command passes only when every grep in it lists; a content grep anywhere in it, or a grep the hook cannot place, keeps the old check. `rg -L` is `--follow` and still counts as a content grep.

Thanks to @KoscheiiB, the flag tables come from #11.

## [2.6.2] — 2026-12-17

### Fixed
- **Grep hints that could not run.** For cclsp and Serena the hint offered a references call with only the name, e.g. `find_references("getUserById")`, and both tools need the file too. A grep finds definitions and uses alike, so each provider now gets two calls with its real parameter names: `find` the symbol by name or substring, then `uses` with the file, name or position from that result. The symbol's casing no longer picks one call. Dotted names are searched by their last segment, file names such as `utils.ts` get no symbol search. Structured output gains `step` and `fromFind`, `intent` is `find_and_references`.

Thanks to @KoscheiiB (#12).

## [2.6.1] — 2026-12-17

### Changed
- **Built-in LSP detection** counts a `*-lsp` plugin only with its language server on PATH (`typescript-language-server`, `pyright-langserver`, `gopls`, `rust-analyzer`), so a plugin enabled without its server no longer gets grep refused.

### Fixed
- The Read-3 warning no longer names cclsp with the built-in LSP.
- The no-server test sets its own PATH, so a server installed on the test machine cannot make it pass by accident.

Thanks to @mygrexit (#15).

## [2.6.0] — 2026-12-17

### Added
- **Plugin install:** `.claude-plugin/` and `hooks/hooks.json`, so the kit installs with `/plugin install`. A test checks that hooks.json registers the same hooks as install.sh.

### Changed
- **Built-in LSP detection** merges `enabledPlugins` from user, project, local and managed settings (plus `managed-settings.d`), and counts a plugin only in a project it can serve, by its project files. Unknown `*-lsp` plugins count nowhere.
- **No LSP, no hints:** where no provider is found, the grep, Glob, Read and pre-delegation hooks stay silent instead of suggesting an install.

### Fixed
- **`lsp-pre-delegation.js`** named fixed cclsp calls with the built-in LSP tool, and refused worktree agents on machines with no LSP at all. It now names the active provider's calls and stays silent without one.
- Read hints no longer name cclsp tools.

Thanks to @mygrexit (#14).

## [2.5.0] — 2026-12-17

### Added
- **Claude Code's built-in `LSP` tool** as a provider. Any enabled official `*-lsp` plugin (`typescript-lsp`, `pyright-lsp`, `gopls-lsp`, ...) turns it on. Hints name `LSP(operation: "workspaceSymbol", query: ...)` and `documentSymbol` on the file being read, the preload is `ToolSearch("select:LSP")`, and a successful `LSP` call or a ToolSearch that loaded it unlocks the gates like a cclsp call.
- **`lsp-session-reset.js`** returns the ToolSearch preload line as SessionStart `additionalContext` on every start but `resume`, so deferred LSP tools get loaded before the first search.

### Fixed
- The `typescript-lsp` plugin was taken for cclsp, so a machine with only that plugin got hints naming `mcp__cclsp__*` tools that did not exist. The plugin serves the built-in tool; cclsp is detected only as an MCP server.

### Changed
- Tracker matcher is now `LSP|mcp__(plugin_[^_]+_)?(cclsp|serena)__.*`. Both installers widen the v2.4 and pre-v2.4 matchers in place.

## [2.4.0] — 2026-12-16

Months of daily use showed the hard blocks cost more than they saved: a blocked call burns a whole turn at full context, about 10x the Read it protected. v2.4 keeps one block on the grep path (and the delegation block for forced explorers and worktree agents) and makes everything else a one-time hint or a refuse-once.

### Changed
- **`lsp-first-guard.js`, `lsp-first-glob-guard.js`** no longer block. The Grep or Glob runs; the LSP suggestion and the ToolSearch preload reach Claude once per session as `additionalContext` (new `hooks/lib/warn-once.js`). A mixed alternation (`theme-init|themeInitScript`) passes without a hint.
- **`lsp-first-read-guard.js`** Gates 1, 4 and 5 nudge once per session instead of exiting 2. Its size warning is gone, and a whole Read of a file over 300 lines is left to `big-read-guard.js`, which refuses it (a hint on a refused call could spend its once-per-session key unseen).
- **`bash-grep-block.js`** blocks a code-symbol grep only until the session's first successful LSP call or a ToolSearch that loaded the LSP tools, and at most twice per session; after that it hints once per session. Never blocks subagents (no ToolSearch) or machines with no LSP provider detected.
- **`lsp-usage-tracker.js`** also runs on `ToolSearch` and records `tools_loaded` when the response holds LSP schemas. Its matcher now covers Serena and plugin-wrapped cclsp (`mcp__(plugin_[^_]+_)?(cclsp|serena)__.*`); before, only standalone cclsp calls unlocked the gates. Upgrades widen the old matcher in place.
- **`lsp-session-reset.js`** clears the LSP state on `startup` and `clear` only. On `compact` it keeps it and drops the session's re-read ledger and hints; `resume` keeps everything. Every start prunes hook state older than a day.
- **One LSP state helper** (`hooks/lib/lsp-flag.js`) keyed by `CLAUDE_PROJECT_DIR`, which stays at the project root for the whole session. Four hooks used to hash the process cwd or the input cwd (which follows every `cd`) each their own way, so a `cd src` lost the state or unlocked the wrong project.
- **Refusals use `permissionDecision: "deny"`.** The top-level `decision: "block"` is deprecated for PreToolUse; `buildStructuredBlockResponse` now returns the deny form plus its metadata.
- **Installers** dedupe by command (a hook you moved to another matcher is not added twice); the tracker, the one command with two entries, dedupes by matcher + command. `scripts/lsp-status.sh` checks all 10 hooks.

### Added
- **`big-read-guard.js`** (PreToolUse `Read`): the first whole Read of a text file over 300 lines is refused with how to find the part; the same Read repeated passes. Per session and per subagent.
- **`reread-guard.js`** (PreToolUse + PostToolUse `Read`): a Read of the same file and range while the file is unchanged is refused once.
- **`bash-big-read-guard.js`** (PreToolUse `Bash`): the shell twin of `big-read-guard.js` for `cat`, `head`/`tail` past 300 lines, `sed -n` to `$`. Ranges, pipes, copies, quoted text and heredoc writes pass; several big files are refused in one go.
- **Deferred MCP tools:** hints and the grep block carry a `ToolSearch("select:mcp__cclsp__...")` preload line (`buildPreloadLine` in `detect-lsp-provider.js`), because a suggestion naming a deferred tool is uncallable.
- **Tests:** `node --test`, 55 tests, no dependencies.

### Security
- **Installers never wipe `settings.json`.** Both used to merge into `{}` when the file did not parse (BOM, comment, trailing comma), and `install.ps1` did so on every run under Windows PowerShell 5.1, which has no `-AsHashtable`: permissions, env and other hooks were lost. Now a file that does not parse is left untouched and the installer exits 1; before a change the file is copied to `settings.json.lsp-kit-bak-<timestamp>` (0600 on macOS/Linux; on Windows it inherits the folder's ACL), only the kit's last 3 are kept (your own `.bak` files are never touched), and a re-run that changes nothing writes nothing; `install.ps1` requires PowerShell 7.
- **Hook state is private:** under `~/.claude/state/` with 0600 files, not in the shared tmp dir (on Linux `/tmp` exposed the paths of every file a session read).
- **Bounded reads:** line counting stops at 4 MB and never opens FIFOs or devices (a FIFO used to hang the hook, `/dev/zero` grew it past 1 GB).
- **Suggested commands single-quote the file path**, so a file named `$(...)` stays a name if the model copies the command.

### Fixed
- **`lsp-pre-delegation.js`** non-blocking branch emitted `decision: "warn"`, a value Claude Code does not know, so the message was dropped. It now uses `additionalContext`, once per session.
- **README manual setup** did not copy `hooks/lib/`, so every hook failed on `require('./lib/...')`. The verify step named `~/.claude/scripts/lsp-status.sh`, which the installer never creates.

## [2.3.3] — 2026-11-25

### Fixed
- **`SessionStart` hook never ran.** `install.sh`, `install.ps1` and the manual-setup snippet in the README registered `lsp-session-reset.js` with `"matcher": "true"`. For `SessionStart` the matcher is compared with how the session started (`startup`, `resume`, `clear`, `compact`, `fork`), so `"true"` matched nothing and the warmup gate was never reset between sessions. The entry is now registered without a matcher, and re-running the installer removes `"matcher": "true"` from an existing install.

## [2.3.2] — 2026-04-14

### Added
- **Hero image** `assets/token-savings.png` (1000×988, ~50 KB, 64-color palette) showing the 5-operation savings table and weekly totals at a glance. Placed in the README under the badge row, above the "In Action" code examples. Docs-only release — no code changes.

## [2.3.1] — 2026-04-14

### Changed
- **README redesign** with centered hero section, shields.io badges (`for-the-badge` style), quick-navigation links, and emoji section markers. Docs-only release — no code changes.
- New "In Action" section at the top showing real block-message examples for Grep and Read gates so visitors immediately see what the kit does.
- "Quick Start" promoted to a top-level section right under the hero for 5-second onboarding.

## [2.3.0] — 2026-04-14

### Added
- **File-parametrized warmup calls** in `hooks/lib/detect-lsp-provider.js`. New exported helper `buildFileWarmupCall(filePath)` generates a copy-pasteable, multi-provider warmup call parametrized by the **actual file the agent is about to Read** — not a guessed symbol name from the filename. Works in any project regardless of export conventions. cclsp → `get_diagnostics("<path>")`, Serena → `get_symbols_overview("<path>")`. Both calls double as nav calls for gate counters, simultaneously unblocking Gate 1 and contributing to Gates 4/5.
- **Concrete LSP commands in block messages** (`hooks/lsp-first-read-guard.js`). When a Read is blocked, the error message now includes the exact command to unblock it — parametrized by the blocked file path, not generic advice. Reduces friction from "which symbol should I search for?" to "run this exact command".
- **Actionable 3-step remediation** in `hooks/lsp-pre-delegation.js`. Block reason is now a numbered, copy-pasteable guide: (1) prime LSP, (2) find symbols, (3) add `## LSP CONTEXT` block to agent prompt. Replaces the prior short message + stderr preview.

### Changed
- `lsp-first-read-guard.js` Gate 3 threshold constant `REQUIRE_NAV_1_AT` removed — inlined into gate logic for clarity.
- Block-message formatting tightened to reduce line noise while preserving structured JSON output from v2.2.

## [2.2.0] — 2026-04-11

### Added
- **Windows support** via `install.ps1` — PowerShell port of `install.sh`. Same idempotent merge into `settings.json`, same 7 hooks + lib deployment, works with `pwsh` (cross-platform) or `powershell.exe` on Windows.
- **Health-check script** `scripts/lsp-status.sh` — prints hook installation status, settings registration counts, detected LSP providers, current cwd state (warmup, nav_count, read_count, last tool, flag path), and a verdict on which gate the next Read will hit. First-line diagnostic for "why isn't my Grep blocked?".
- **`CHANGELOG.md`** — structured history in the repo, grep-searchable, browseable without clicking through Releases.
- **`SECURITY.md`** — responsible disclosure policy for security issues in hooks or helpers.
- **Structured JSON output** in block-hook responses. Existing `{decision, reason}` now accompanied by `{hook, symbols, intent, providers, suggestions[]}` for programmatic consumers (monitoring, IDE plugins, dashboards). Backward compatible — human-readable `reason` field unchanged.

### Fixed
- False-positive in `bash-grep-block.js` where regex metacharacter stripping merged dotted symbols like `mcp.Tool` into `mcpTool`, which then looked like camelCase and was incorrectly blocked. Dots are now preserved during symbol extraction.

## [2.1.0] — 2026-04-10

### Added
- **Provider detection** via new shared helper `hooks/lib/detect-lsp-provider.js`. Block-message suggestions now adapt to whichever LSP MCP server(s) the user has installed (cclsp, Serena, both, or neither). Detection reads `~/.claude.json`, `~/.claude/settings.json`, and project-level `.mcp.json` and matches known server names case-insensitively.
- **Serena support out of the box**. Users running [Serena](https://github.com/oraios/serena) (multi-language symbol MCP by Oraios AI, MIT) see correct `mcp__serena__find_symbol`, `find_referencing_symbols`, `get_symbols_overview` suggestions. Tracker counts Serena calls toward `nav_count`.
- **Plugin-wrapped MCP tool names** are now detected. Both `mcp__cclsp__*` (standalone) and `mcp__plugin_<plugin>_<server>__*` (plugin-bundled) forms are matched per the Claude Code MCP naming spec.
- README section "Works with any LSP MCP server" + FAQ entries on Serena and multi-language support.

### Security
From a mandatory `deep-security-reviewer` audit. All findings fixed before release.
- **[MEDIUM]** Type-confusion fail-open: non-string `tool_input.pattern` (number, array) threw `TypeError` in `.trim()`, hook exited code 1, Claude Code treated the crash as **passthrough** — the call was allowed. Fixed with `String(x ?? '').trim()` coercion across all 5 blocking hooks.
- **[LOW]** `knowledge-vault` substring bypass in `lsp-first-glob-guard.js`. Bare substring match let `myknowledge-vaultxxx` bypass symbol checking. Fixed with anchored regex `(?:^|[\/\\])knowledge-vault(?:[\/\\]|$)`.
- **[LOW]** Unicode zero-width character bypass. `*Func\u200BName*` was tokenized as a single non-ASCII token, passed all ASCII symbol regexes, and evaded detection in `lsp-first-glob-guard.js` and `bash-grep-block.js`. Fixed by stripping `[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF]` before symbol detection.
- **[LOW]** Pipe-ordering bypass in `bash-grep-block.js`: `echo x | grep SomeCamelFunc` was allowed because the safe-prefix pipe exemption ran before symbol detection. Moved the bypass to fire only when `symbols.length === 0`.
- **[LOW]** Case-sensitive grep detection missed `GREP` / `RG`. Added `/i` flag.

### Confirmed safe (no change needed)
Supply chain, prototype pollution, path traversal, ReDoS, command injection, information disclosure, JSON injection, block-response integrity — all audited, all clean.

## [2.0.0] — 2026-04-10

### Added
- **`hooks/lsp-first-glob-guard.js`** (new) — `PreToolUse:Glob` matcher. Closes the bypass where `Glob("*UserService*")` silently returned files matching code-symbol patterns, letting Claude Read them without ever calling LSP. Parses glob patterns, extracts alphabetic tokens, blocks if any token looks like PascalCase / camelCase / 3+-part snake_case. Allows extension patterns (`*.ts`, `src/**`), lowercase concept patterns (`*subdomain*`, `*auth*`), and framework config filenames.
- **`hooks/lsp-session-reset.js`** (new) — `SessionStart` hook. Deletes `~/.claude/state/lsp-ready-<cwd-hash>` at session start so Gate 1 (warmup) re-fires and `nav_count` resets to zero. Without this, a new session inherited yesterday's `nav_count >= 2` from the 24h-expiring flag and jumped straight into "surgical mode" (unlimited Reads) with zero LSP calls in the new session.
- `install.sh` now registers the new `Glob` PreToolUse matcher and `SessionStart` hook. Counter bumped to 7/7. Still idempotent — safe to re-run on v1 installs to upgrade.
- README: new architecture diagram, sections for the two new hooks, v2 upgrade note, updated manual-setup snippets.

### Why
v1 advertised "100% enforcement" but two silent bypass routes let Claude navigate code without calling LSP at all:
1. Glob had no guard — symbol-by-filename search was unmonitored.
2. Read-guard state persisted for 24h — a new session inherited surgical mode.

Both routes closed.

## [1.0.0] — Earlier

Initial release.
- `hooks/lsp-first-guard.js` — `PreToolUse:Grep` blocker for code symbols.
- `hooks/bash-grep-block.js` — `PreToolUse:Bash` blocker for `grep|rg|ag|ack` with code symbols.
- `hooks/lsp-first-read-guard.js` — `PreToolUse:Read` progressive gate (warmup → orient → nav → surgical).
- `hooks/lsp-pre-delegation.js` — `PreToolUse:Agent` blocker for subagent delegation without pre-resolved `## LSP CONTEXT`.
- `hooks/lsp-usage-tracker.js` — `PostToolUse` tracker for LSP MCP calls.
- `rules/lsp-first.md` — CLAUDE.md rule for LSP-first navigation.
- `install.sh` — idempotent installer with `settings.json` merge.

[Unreleased]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.6.4...HEAD
[2.8.1]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.8.0...v2.8.1
[2.8.0]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.7.1...v2.8.0
[2.7.1]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.7.0...v2.7.1
[2.7.0]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.6.4...v2.7.0
[2.6.4]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.6.3...v2.6.4
[2.6.3]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.6.2...v2.6.3
[2.6.2]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.6.1...v2.6.2
[2.6.1]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.6.0...v2.6.1
[2.6.0]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.5.0...v2.6.0
[2.2.0]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/nesaminua/claude-code-lsp-enforcement-kit/releases/tag/v2.0.0
