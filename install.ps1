<#
.SYNOPSIS
    LSP Enforcement Kit installer for Windows (PowerShell).

.DESCRIPTION
    Installs 10 hooks + shared lib to $env:USERPROFILE\.claude\hooks ($env:CLAUDE_CONFIG_DIR\hooks when set),
    merges hook registrations into settings.json in the same directory
    (without overwriting existing entries — idempotent), enables the
    typescript-lsp plugin, and creates the state directory.

    Mirrors the behaviour of install.sh on macOS/Linux. Safe to re-run:
    hook entries are deduplicated by matcher + command path, so upgrading from an
    older version just adds what's missing.

.EXAMPLE
    pwsh ./install.ps1
#>

# Windows PowerShell 5.1 has no ConvertFrom-Json -AsHashtable; it used to fall into the catch
# below and overwrite settings.json with the kit entries only.
#Requires -Version 7

[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$ScriptDir  = Split-Path -Parent $MyInvocation.MyCommand.Definition
$ClaudeDir  = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $env:USERPROFILE '.claude' }
$HooksDir   = Join-Path $ClaudeDir 'hooks'
$HooksLib   = Join-Path $HooksDir  'lib'
$RulesDir   = Join-Path $ClaudeDir 'rules'
$StateDir   = Join-Path $ClaudeDir 'state'
$Settings   = Join-Path $ClaudeDir 'settings.json'

Write-Host '=== LSP Enforcement Kit — Install ===' -ForegroundColor Cyan
Write-Host ''

# 1. Create directories
foreach ($dir in @($HooksDir, $HooksLib, $RulesDir, $StateDir)) {
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
}
Write-Host '[1/4] Directories ready'

# 2. Copy hooks + shared lib + rule
$SourceHooks = Join-Path $ScriptDir 'hooks'
$SourceLib   = Join-Path $SourceHooks 'lib'
$SourceRule  = Join-Path $ScriptDir 'rules\lsp-first.md'

Copy-Item -Path (Join-Path $SourceHooks '*.js') -Destination $HooksDir -Force
Copy-Item -Path (Join-Path $SourceLib   '*.js') -Destination $HooksLib -Force
if (Test-Path $SourceRule) {
    Copy-Item -Path $SourceRule -Destination $RulesDir -Force
}
Write-Host '[2/4] Copied 10 hooks + lib + 1 rule'

# 3. Merge into settings.json
# PowerShell's ConvertFrom-Json returns PSCustomObject; we use hashtables
# for idempotent mutation, then re-serialise.
# A settings.json that does not parse is never rewritten: merging into @{} would wipe the
# user's permissions, env and other hooks.
function Read-JsonFile {
    param([string]$Path)
    if (-not (Test-Path $Path)) { return @{} }
    $raw = Get-Content -Path $Path -Raw -ErrorAction Stop
    if ([string]::IsNullOrWhiteSpace($raw)) { return @{} }
    try {
        $obj = $raw | ConvertFrom-Json -AsHashtable -ErrorAction Stop
    } catch {
        Write-Error "settings.json is not valid JSON, not touching it: $($_.Exception.Message). Fix it (or move it away) and re-run the installer."
        exit 1
    }
    if ($null -eq $obj) { return @{} }
    return $obj
}

function Ensure-Key {
    param([hashtable]$Table, [string]$Key, $Default)
    if (-not $Table.ContainsKey($Key)) { $Table[$Key] = $Default }
}

# With CLAUDE_CONFIG_DIR the hooks live there, so the command names that path; without it the
# command stays the one earlier installs wrote, so a re-install adds no twin.
function Hook-Command {
    param([string]$File)
    if ($env:CLAUDE_CONFIG_DIR) { return 'node "' + (Join-Path $HooksDir $File) + '"' }
    return 'node ~/.claude/hooks/' + $File
}

$Tracker     = Hook-Command 'lsp-usage-tracker.js'
$GrepGuard   = Hook-Command 'bash-grep-block.js'
# Bash, and the MCP tools context-mode runs shell commands through.
$ShellTools  = 'Bash|mcp__.*__ctx_(execute|batch|batch_execute)'
$LspTools    = 'LSP|mcp__(plugin_[^_]+_)?(cclsp|serena)__.*'
$OldLspTools = @(
    'mcp__cclsp__find_definition|mcp__cclsp__find_references|mcp__cclsp__find_workspace_symbols|mcp__cclsp__find_implementation|mcp__cclsp__get_hover|mcp__cclsp__get_diagnostics|mcp__cclsp__get_incoming_calls|mcp__cclsp__get_outgoing_calls',
    'mcp__(plugin_[^_]+_)?(cclsp|serena)__.*'
)

# Dedupe by command: a kit hook the user moved to another matcher is not added again.
# The tracker is the one command with two entries (LSP tools, ToolSearch), so it keys on both.
function Has-HookCommand {
    param([array]$Array, [string]$Command, [string]$Matcher)
    foreach ($entry in $Array) {
        if ($Command -ceq $Tracker -and $entry -and $entry.matcher -cne $Matcher) { continue }
        if ($entry -and $entry.hooks) {
            foreach ($h in $entry.hooks) {
                if ($h.command -eq $Command) { return $true }
            }
        }
    }
    return $false
}

$settings = Read-JsonFile -Path $Settings

# Enable plugin
Ensure-Key -Table $settings -Key 'enabledPlugins' -Default @{}
$settings.enabledPlugins['typescript-lsp@claude-plugins-official'] = $true

Ensure-Key -Table $settings -Key 'hooks' -Default @{}
Ensure-Key -Table $settings.hooks -Key 'PreToolUse'   -Default @()
Ensure-Key -Table $settings.hooks -Key 'PostToolUse'  -Default @()
Ensure-Key -Table $settings.hooks -Key 'SessionStart' -Default @()

$preToolUse = @(
    @{ matcher = 'Grep';  hooks = @(@{ type = 'command'; command = (Hook-Command 'lsp-first-guard.js') }) },
    @{ matcher = 'Glob';  hooks = @(@{ type = 'command'; command = (Hook-Command 'lsp-first-glob-guard.js') }) },
    @{ matcher = $ShellTools; hooks = @(@{ type = 'command'; command = $GrepGuard }) },
    @{ matcher = 'Read';  hooks = @(@{ type = 'command'; command = (Hook-Command 'lsp-first-read-guard.js') }) },
    @{ matcher = 'Agent'; hooks = @(@{ type = 'command'; command = (Hook-Command 'lsp-pre-delegation.js') }) },
    @{ matcher = 'Read';  hooks = @(@{ type = 'command'; command = (Hook-Command 'big-read-guard.js') }) },
    @{ matcher = 'Read';  hooks = @(@{ type = 'command'; command = (Hook-Command 'reread-guard.js') }) },
    @{ matcher = 'Bash';  hooks = @(@{ type = 'command'; command = (Hook-Command 'bash-big-read-guard.js') }) }
)

$postToolUse = @(
    @{ matcher = $LspTools;    hooks = @(@{ type = 'command'; command = $Tracker }) },
    @{ matcher = 'ToolSearch'; hooks = @(@{ type = 'command'; command = $Tracker }) },
    @{ matcher = 'Read';       hooks = @(@{ type = 'command'; command = (Hook-Command 'reread-guard.js') }) }
)

$sessionStart = @(
    @{ hooks = @(@{ type = 'command'; command = (Hook-Command 'lsp-session-reset.js') }) }
)

# SessionStart matchers filter on the session source (startup, resume, clear, compact, fork),
# so the matcher 'true' written by installs before v2.3.3 never fired. Drop it on upgrade.
foreach ($entry in $settings.hooks.SessionStart) {
    if ($entry -and $entry.ContainsKey('matcher') -and $entry.matcher -eq 'true' -and $entry.hooks) {
        foreach ($h in $entry.hooks) {
            if ($h.command -eq $sessionStart[0].hooks[0].command) { $entry.Remove('matcher'); break }
        }
    }
}

# Before v2.7 the grep guard matched Bash only: widen that entry in place.
foreach ($entry in $settings.hooks.PreToolUse) {
    if ($entry -and $entry.matcher -ceq 'Bash' -and @($entry.hooks).Count -eq 1 -and @($entry.hooks)[0].command -ceq $GrepGuard) {
        $entry.matcher = $ShellTools
    }
}

# Older trackers matched standalone cclsp only (before v2.4), or MCP tools only (v2.4, no
# built-in LSP tool): widen that entry in place.
foreach ($entry in $settings.hooks.PostToolUse) {
    if ($entry -and $entry.matcher -and $OldLspTools -ccontains $entry.matcher -and($entry.hooks | Where-Object { $_.command -ceq $Tracker })) {
        $entry.matcher = $LspTools
    }
}

foreach ($entry in $preToolUse) {
    if (-not (Has-HookCommand -Array $settings.hooks.PreToolUse -Command $entry.hooks[0].command -Matcher $entry.matcher)) {
        $settings.hooks.PreToolUse += ,$entry
    }
}

foreach ($entry in $postToolUse) {
    if (-not (Has-HookCommand -Array $settings.hooks.PostToolUse -Command $entry.hooks[0].command -Matcher $entry.matcher)) {
        $settings.hooks.PostToolUse += ,$entry
    }
}

foreach ($entry in $sessionStart) {
    if (-not (Has-HookCommand -Array $settings.hooks.SessionStart -Command $entry.hooks[0].command)) {
        $settings.hooks.SessionStart += ,$entry
    }
}

$next = $settings | ConvertTo-Json -Depth 10
$original = if (Test-Path $Settings) { Get-Content -Path $Settings -Raw } else { '' }
if ($original -and $next.Trim() -ceq $original.Trim()) {
    Write-Host '[3/4] settings.json already up to date, not rewritten'
} else {
    # The backup holds whatever settings.json holds (env keys included); only the last 3 are kept.
    if ($original) {
        # Own prefix, so a backup the user made by hand is never pruned. Windows has no 0600: the
        # copy inherits the folder's ACL, which on a default profile is the user only.
        $backup = Join-Path $ClaudeDir "settings.json.lsp-kit-bak-$(Get-Date -Format 'yyyyMMddTHHmmssfff')"
        Copy-Item -Path $Settings -Destination $backup
        # An early v2.4 build wrote settings.json.bak-<yyyymmddThhmmss[mmm]>: those count as the kit's own too.
        Get-ChildItem -Path $ClaudeDir -Filter 'settings.json.*' |
            Where-Object { $_.Name -clike 'settings.json.lsp-kit-bak-*' -or $_.Name -cmatch '^settings\.json\.bak-\d{8}T\d{6}(\d{3})?$' } |
            Sort-Object Name | Select-Object -SkipLast 3 | Remove-Item -Force
        Write-Host "      backup: $backup"
    }
    $next | Set-Content -Path $Settings -Encoding UTF8
    Write-Host '[3/4] settings.json updated (merged, not overwritten)'
}

# 4. Verify
Write-Host '[4/4] Verifying...'
$hookFiles = Get-ChildItem -Path $HooksDir -Filter 'lsp-*.js' -ErrorAction SilentlyContinue
foreach ($name in @('bash-grep-block.js', 'bash-big-read-guard.js', 'big-read-guard.js', 'reread-guard.js')) {
    $hookFiles += Get-ChildItem -Path $HooksDir -Filter $name -ErrorAction SilentlyContinue
}
$hookCount = if ($hookFiles) { $hookFiles.Count } else { 0 }

$ruleOk = Test-Path (Join-Path $RulesDir 'lsp-first.md')
$verify = Read-JsonFile -Path $Settings
$pluginOk = $verify.enabledPlugins -and $verify.enabledPlugins['typescript-lsp@claude-plugins-official'] -eq $true
$stateOk = Test-Path $StateDir

Write-Host ''
Write-Host "  Hooks installed:  $hookCount/10"
Write-Host ('  Rule installed:   ' + $(if ($ruleOk) { 'yes' } else { 'no' }))
Write-Host ('  Plugin enabled:   ' + $(if ($pluginOk) { 'yes' } else { 'no' }))
Write-Host ('  State directory:  ' + $(if ($stateOk) { 'yes' } else { 'no' }))
Write-Host ''

if ($hookCount -eq 10 -and $ruleOk -and $pluginOk) {
    Write-Host 'Done. Restart Claude Code to activate.' -ForegroundColor Green
} else {
    Write-Host 'WARNING: Some components missing. Check output above.' -ForegroundColor Yellow
    exit 1
}
