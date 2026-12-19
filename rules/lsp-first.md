# LSP-First Navigation (CRITICAL)

When an LSP provider is connected (the built-in `LSP` tool, cclsp or Serena), ALL agents MUST use LSP over Grep for semantic navigation.

| Task | built-in `LSP` operation | cclsp tool |
|------|----------|----------|
| Definition | `goToDefinition` | `find_definition` |
| References | `findReferences` | `find_references` |
| Symbol search | `workspaceSymbol` | `find_workspace_symbols` |
| Implementations | `goToImplementation` | `find_implementation` |
| Call hierarchy | `incomingCalls` / `outgoingCalls` | `get_incoming_calls` / `get_outgoing_calls` |
| Type info | `hover` | `get_hover` |
| File outline / diagnostics | `documentSymbol` | `get_diagnostics` |

Grep/Glob = fallback ONLY when LSP returns empty or searching non-symbol text.

If the LSP tools are deferred (listed but not callable), load them with one ToolSearch call before the first code search.

The first references call of a session can return a partial list while the language server loads the project. Before acting on it (a rename, a delete, "unused"), repeat the call after about 20 seconds.

Read big files by part: find the line with grep -n or LSP, then Read with offset/limit (30-80 lines). Don't re-Read a file that is already in context and unchanged.
