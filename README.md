# Pi-Mem v2 (alpha)

Local-first, Markdown memory for Pi and MCP clients. One record, one Markdown file. No database, embeddings, network service or extra runtime dependency in the engine.

## What changed

- Stable record IDs; explicit correction by replaceKey, no guessed conflict replacement.
- Model-directed memory writing, no automatic keyword capture or guessed adoption counts.
- Lightweight local lexical search with Chinese bigrams and English tokens. Automatic hints are conservative and capped at three summaries per turn.
- Deleting a v2 record removes both summary and detail from the active store. No hidden recovery copy is generated.
- Atomic per-file writes, exclusive fail-closed lock, restricted record paths.
- Six existing tool names retained for Pi and MCP clients. Pi-Grow remains independent.

## Install (alpha)

Requires Node.js 22.6+ and an existing Pi installation for the Pi adapter. For testing a separate checkout:

```sh
git clone --branch refactor/markdown-memory-v2 https://github.com/May5921/pi-mem.git
cd pi-mem
npm run test:v2
pi install .
```

Alternatively install or load the extension using your Pi version's local package mechanism. Restart Pi. Use a separate test memory folder via PI_MEM_DIR before switching your existing installation.

## Storage

Default: ~/.pi/agent/memory. Override with PI_MEM_DIR (both adapters). In records-v2/, each record is a Markdown file with a small metadata comment, a heading (summary), and optional details. Stable keys are returned by memory_write and memory_search. memory_read accepts the key or records-v2/<key>.md. A generated index is available through memory_read with path MEMORY.md.

## Tools

- memory_write: type, summary, optional content, via, replaceKey; search before correcting.
- memory_search: query, optional limit (1–10); returns keys and summaries.
- memory_read: key or permitted relative path; reads current records.
- memory_forget: delete exactly one key, no new recovery copy.
- memory_status: record count and keys.
- memory_prune: compatibility command; read-only status, no automatic aging.

MCP stdio example:

```json
{"mcpServers":{"pi-mem":{"command":"node","args":["--experimental-strip-types","/absolute/path/to/pi-mem/mcp/server.ts"],"env":{"PI_MEM_DIR":"/absolute/path/to/memory"}}}}
```

## Migration and limitations

On first use, v2 imports the existing v1 MEMORY.md index summaries into records-v2/ and retains original IDs where possible. The original MEMORY.md, .meta.json, Lore/, and recovery/ are left untouched. Shared Lore may mix current, corrected, and forgotten information, so its details are deliberately not imported or indexed automatically. Recover needed details manually after reviewing them. This migration runs once; a v2 deletion does not remove the original v1 files, previous transcripts, external copies, or backups. Do not remove the migration marker unless you intend to reimport legacy entries. To roll back, return to the v1 code; the v1 data is untouched, but v2-only changes will not appear in v1. Stop v1 before running v2 against a shared directory.

Credential matching is a best-effort guard, not a guarantee. Do not store secrets. Memory is untrusted data and can be wrong; current user input takes precedence. No automatic aging or adoption inference. Search is lexical, not semantic. The v2 write lock fails closed; after a crash, remove .v2-write.lock only after confirming no process is writing.

## Testing

npm run test:v2 covers storage, exact updates, deletion, lock contention, path validation, Chinese search, migration and MCP stdio. The actual Pi runtime and long-term memory quality still require separate integration and usage evaluation. Previous v1 design documentation is historical.

MIT
