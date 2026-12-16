# LSP-First Navigation (CRITICAL)

When cclsp MCP connected, ALL agents MUST use LSP over Grep for semantic navigation.

| Task | LSP Tool |
|------|----------|
| Definition | `find_definition` |
| References | `find_references` |
| Symbol search | `find_workspace_symbols` |
| Implementations | `find_implementation` |
| Call hierarchy | `get_incoming_calls` / `get_outgoing_calls` |
| Type info | `get_hover` |
| Diagnostics | `get_diagnostics` |

Grep/Glob = fallback ONLY when LSP returns empty or searching non-symbol text.

If the LSP tools are deferred (listed but not callable), load them with one ToolSearch call before the first code search.

Read big files by part: find the line with grep -n or LSP, then Read with offset/limit (30-80 lines). Don't re-Read a file that is already in context and unchanged.
