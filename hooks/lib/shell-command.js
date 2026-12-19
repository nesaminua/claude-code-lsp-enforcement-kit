'use strict';

// The shell text of a tool call. context-mode runs shell commands through its own MCP tools, so a
// hook on Bash alone never sees them: ctx_execute takes { language, code }, ctx_batch a list of
// commands, ctx_batch_execute (context-mode 1.x) a list of { label, command }.

const CTX_TOOL = /^mcp__.*__ctx_(execute|batch|batch_execute)$/;
const SHELLS = new Set(['shell', 'bash', 'sh', 'zsh']);

function shellCommandOf(data) {
  const tool = String(data.tool_name || '');
  const input = data.tool_input || {};
  if (tool === 'Bash') return String(input.command ?? '');
  const ctx = tool.match(CTX_TOOL);
  if (!ctx) return '';
  if (ctx[1] === 'execute') return SHELLS.has(String(input.language).toLowerCase()) ? String(input.code ?? '') : '';
  if (!Array.isArray(input.commands)) return '';
  return input.commands.map((c) => String((c && c.command) ?? c ?? '')).join('\n');
}

module.exports = { shellCommandOf };
