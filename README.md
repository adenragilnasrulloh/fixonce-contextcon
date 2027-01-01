# FixOnce — never solve it twice

Multi-agent customer support that shares one memory. The first time an issue
arrives, agents solve it from the knowledge base; a verifier checks the fix
and a human approves it into shared memory. Every later report of the same
issue — however it's worded — is resolved by reusing that verified fix.

Built for **ContextCon: Remember Everything** (Yugabyte/Meko × HackerEarth),
Challenge 2 "Never Solve It Twice". The shared context layer is a
[Meko](https://mekodata.ai) datapack; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## How it works

```
ticket ─▶ triage ─▶ resolver ──context_search──▶ shared datapack
                       │                            (memory + KB + conversations)
                       ├─ memory hit ─▶ reuse verified fix
                       └─ miss ─▶ solve from KB runbook
                                      │
                              verifier checks ─▶ HUMAN GATE ─▶ memory_add + memory_promote
```

- **Search before solving** — one `context_search` across memory, knowledge
  base, and past conversations for every ticket.
- **Learn only what's verified** — fixes enter shared memory only after
  verifier checks *and* human approval. Rejections are never learned;
  reused fixes are never re-saved.
- **Decision trace per ticket** — what was retrieved, reused or not, steps,
  estimated tokens, time. Stored back into the datapack as a conversation
  with `track_token_usage` accounting.

## Quick start (offline, no account needed)

Requires Node.js ≥ 20. No dependencies, no build step.

```bash
npm test            # 8 tests: dataset, core loop, human gate, benchmark, Meko adapter shape
npm run metrics     # 60-ticket benchmark, prints first-time vs repeat table
npm start           # demo UI at http://localhost:4173
```

In the demo: process tickets one by one, approve/reject each new fix at the
human gate, watch repeats get resolved from memory, or run the full
60-ticket benchmark. The first 15 tickets are first-time issues; the next 45
are differently-worded repeats of the same 15 root causes.

## Measured results — LIVE on Meko Cloud (1 Jan 2027)

60 synthetic tickets · 15 root causes × 4 wordings · real Meko datapack
(`fixonce`): 15 KB runbooks uploaded, 15 verified fixes learned and promoted
to shared memory, every repeat resolved after one `context_search`. Batch
human gate is a simulated approval policy; tokens are chars/4 estimates; the
resolver is deterministic/extractive. Full output: `results/metrics-live.md`
(local-adapter run: `results/metrics.md`, same headline numbers).

| Metric | First-time (15) | Repeat (45) | Change |
|---|---|---|---|
| Avg agent steps | 7 | 5 | −28.6% |
| Avg tokens (est.) | 290 | 164 | −43.5% |
| Shared-context reuse rate | — | 100% (45/45) | 0 wrong-issue reuses |

**What "shared-context reuse" means:** a repeat counts as reused when one
`context_search` over the shared datapack surfaced the verified fix for that
root cause from **either** promoted memory **or** the KB runbook — that is the
design (one search across memory + KB + conversations, verifier confirms the
match). Honest finding: **memory-only top-hit reuse was poor** (5/43 in an
earlier live run; memory search often ranked an unrelated promoted fix
first), while **KB hybrid search ranked the correct runbook first** in every
probe and drove the reuse above. We do not claim memory-only 100%; improving
memory ranking is the top roadmap item.

## Wiring real Meko (config-only)

```bash
FIXONCE_CONTEXT=meko \
MEKO_API_KEY=<key from Meko Settings > API Keys> \
MEKO_DATAPACK_ID=<datapack id or name> \
npm start
```

Same agent code; the adapter speaks MCP `tools/call` to
`https://mcp.mekodata.ai/mcp`. Free-tier budget: one benchmark run uses
1 datapack, 60 context searches, 60 conversation turns, 15 memory adds —
well inside the free-tier caps on the account used (10 datapacks, 1,000
conversation turns, 1,000 memory searches, 10,000 memory adds, renewing
monthly). Iterate locally anyway; spend live runs deliberately.

## Status (honest)

- ✅ Working end-to-end offline: agents, human gate, traces, metrics, UI, 8/8 tests.
- ✅ Run live on Meko Cloud (free tier): datapack `fixonce`, 15 runbooks
  uploaded via the S3 presigned multipart flow, 15 fixes learned + promoted,
  60-ticket benchmark completed 1 Jan 2027 (see results above). Live-verified
  quirks are baked into the adapter: most tools require `conversation_id`,
  `memory_add` returns the id at `results[0].id`, KB upload is a presigned
  multipart POST (fields first, file last; raw-body POST returns HTTP 412).
- ✅ Public repo: https://github.com/adenragilnasrulloh/fixonce-contextcon
- ⏳ Not yet: hosted demo link, demo video, presentation upload.
- The resolver's model plug point (`{ model }` in `resolveTicket`) is where
  an LLM generates fix text; the default extractive resolver keeps the demo
  free and reproducible.

## Layout

```
src/dataset.js            60 synthetic tickets (15 root causes × 4 wordings) + KB runbooks
src/agents.js             triage / resolver / verifier / human gate / traces
src/context/              local adapter + Meko MCP adapter (same interface)
src/metrics.js            first-time vs repeat benchmark harness
src/server.js             zero-dependency demo server + JSON API
public/                   demo UI (no build step)
test/fixonce.test.js      node:test suite
docs/ARCHITECTURE.md      design, Meko tool mapping, budget
results/                  benchmark output (JSON + markdown)
```
