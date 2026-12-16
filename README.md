# Pi-Grow Lite (experimental)

A thin Pi extension: bounded Markdown memory, a learning policy and one guarded write tool. No background model, retrieval engine, database, scores, or automatic skill generator.

## Install

With Pi installed:

```sh
git clone --single-branch --branch refactor/minimal-grow https://github.com/May5921/pi-mem.git pi-grow-lite
pi install "$PWD/pi-grow-lite"
```

Restart Pi. Do not install alongside earlier Grow/Mem extensions. Use /grow to locate files, /grow pause or /grow resume to control the extension.

## How it works

- One plain MEMORY.md per project and one global MEMORY.md. Each is limited to 2400 JavaScript characters (not tokens).
- A hook injects both small documents as reference data and gives the current model a concise learning policy. No lexical or vector retrieval.
- The current model decides whether to learn. Save durable facts and verified reusable methods; ask the user about uncertain lessons rather than persist candidates. This is model-directed, not independently verified by software.
- Native read is sufficient. One custom grow_save tool retains compare-and-swap revisions, exclusive locking, atomic replacement, and size/credential checks. Native edit/write must not be used on Grow files during concurrent use; manual editing is possible when no agent is writing.
- Project writes are the default. Global model writes require an explicit request beginning with "remember globally:", "forget globally:", "全局记住：" or "全局忘记：".
- Explicit forgetting replaces the document without a recovery copy. This does not erase past chat context, filesystem backups or external copies.
- The existing AGENTS.md and native Skill mechanisms remain untouched; skills can be authored through Pi with user authorization.

## Data and limitations

Experimental data lives under ~/.pi/agent/grow-lite (or PI_CODING_AGENT_DIR/grow-lite). Project identity uses the nearest Git root's canonical path hash. Moving the repository may change the scope. Older Grow and Pi-Mem files remain untouched; import only reviewed active facts and validated lessons into the new Markdown. No automatic migration or silent promotion of old candidates.

Invalid or oversized memory is skipped rather than truncated. To repair it, pause agents and manually fix the file. Credential detection is best effort; never store secrets. Local plaintext memory is sent to the current model. The lock protects cooperating grow_save writers, not external editors. A crashed writer may leave a lock; remove it manually only after confirming no active writer. No version history or undo: use backups if needed, and remember that backups may retain forgotten content.

## Tests

Node 24: npm ci --ignore-scripts, npm run check, npm test, node test/bench.mjs. The CLI test uses a local model stub. This validates context delivery, not real-model learning quality. Compare against plain AGENTS.md and the older Grow branch using real tasks before adopting permanently.
