# Pi-Grow Lite (experimental)

A thin Pi extension: local Markdown memory, bounded keyword recall, a learning policy and one guarded write tool. No background model, embeddings, database, or automatic skill generator.

## Install

With Pi installed:

```sh
git clone --single-branch --branch refactor/minimal-grow https://github.com/May5921/pi-mem.git pi-grow-lite
pi install "$PWD/pi-grow-lite"
```

Restart Pi. Do not install alongside earlier Grow/Mem extensions. Use /grow to locate files, /grow pause or /grow resume to control the extension.

## How it works

- One plain MEMORY.md per project and one global MEMORY.md. Each has a 64 Ki JavaScript character safety limit, independent of the 2400-character per-scope recall budget. Existing files and paths are unchanged.
- Small files are injected in full. Large files expose keyword-matched lines (English words and Chinese character pairs), marked partial. The model can use native read for full details or paraphrases that keyword matching missed. Keep each durable fact or lesson on a concise Markdown bullet with descriptive words.
- The context hook drops older Grow snapshots before model calls. Other conversation messages and tool results are preserved. This bounds snapshot injection, but does not erase old transcripts or guarantee prompt-cache savings.
- The current model decides whether to learn. Save durable facts and verified reusable methods; ask the user about uncertain lessons rather than persist candidates. This is model-directed, not independently verified by software.
- One custom grow_save tool retains compare-and-swap revisions, exclusive locking, atomic replacement, and size/credential checks. Omit oldText to replace a small complete file; use an empty oldText to append; supply a unique exact oldText to replace or delete a snippet. Large files require snippet edits to avoid accidental replacement from a partial excerpt. Successful writes return only the new revision. Native edit/write must not be used during concurrent use; manual editing is possible when no agent is writing.
- Project writes are the default. Global model writes require an explicit request beginning with "remember globally:", "forget globally:", "全局记住：" or "全局忘记：".
- Explicit forgetting removes the selected content without a recovery copy. This does not erase past chat context, filesystem backups or external copies.
- The existing AGENTS.md and native Skill mechanisms remain untouched; skills can be authored through Pi with user authorization.

## Data and limitations

Experimental data lives under ~/.pi/agent/grow-lite (or PI_CODING_AGENT_DIR/grow-lite). Project identity uses the nearest Git root's canonical path hash. Moving the repository may change the scope. Older Grow and Pi-Mem files remain untouched; import only reviewed active facts and validated lessons into the new Markdown. No automatic migration or silent promotion of old candidates.

Invalid or oversized memory is skipped rather than truncated. To repair it, pause agents and manually fix the file. Credential detection is best effort; never store secrets. Local plaintext memory is sent to the current model. The lock protects cooperating grow_save writers, not external editors. A crashed writer may leave a lock; remove it manually only after confirming no active writer. No version history or undo: use backups if needed, and remember that backups may retain forgotten content.

## Tests

Node 24: npm ci --ignore-scripts, npm run check, npm test, node test/bench.mjs. The CLI test uses a local model stub. The tests validate bounded recall, persistence, updates and context delivery. Real-model learning quality and end-to-end token savings still require benchmark runs. Compare against plain AGENTS.md and the older Grow branch using real tasks before adopting permanently.
