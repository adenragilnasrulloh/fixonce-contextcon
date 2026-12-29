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

## Measured results (local adapter, synthetic data)

60 tickets · 15 root causes · deterministic seed. Batch human gate is a
simulated approval policy; tokens are chars/4 estimates; the offline
resolver is deterministic/extractive. Full output: `results/metrics.md`.

| Metric | First-time (15) | Repeat (45) | Change |
|---|---|---|---|
| Avg agent steps | 7 | 5 | −28.6% |
| Avg tokens (est.) | 290 | 164 | −43.5% |
| Memory reuse rate | — | 100% (45/45) | 0 wrong-issue reuses |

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
inside the smallest stated free limits (5 / 1,000 / 500 / 5,000). Free
allowances are one-time and don't renew, so iterate locally and spend live
runs deliberately.

## Status (honest)

- ✅ Working offline end-to-end: agents, human gate, traces, metrics, UI, tests.
- ⏳ Meko account/datapack wiring pending — adapter is written against the
  public Meko docs and unit-tested for request shape, but not yet run live.
  First live run must verify response field shapes (see ARCHITECTURE.md).
- ⏳ Not yet: public GitHub repo, hosted demo link, demo video, presentation.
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
