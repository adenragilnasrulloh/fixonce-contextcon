# FixOnce architecture

ContextCon Challenge 2 — "Never Solve It Twice" (agentic support).
One agent fixes an issue; every agent knows it from then on, because all
three agents share **one Meko datapack** as their context layer.

## Agents

| Agent | Job | Context operations |
|---|---|---|
| **Triage** | Classify category/priority, summarize. Never solves. | — |
| **Resolver** | Search shared context *before* solving. Strong memory hit → reuse the verified fix. Miss → solve from the KB runbook. | `context_search`, `conversation_create`, `conversation_add_message`, `track_token_usage` |
| **Verifier** | Safety/completeness checks; after human approval, writes the fix to shared memory and promotes it to shared knowledge. | `memory_add`, `memory_promote` |
| **Human gate** | Approves/rejects each new fix before it becomes shared memory. Rejected fixes are never learned. | — |

Every ticket produces a **decision trace**: triage result, what
`context_search` returned (bucket sizes, top memory score), whether memory
was reused, verifier checks, human decision, steps, estimated tokens, and
elapsed time. The trace is also stored as a conversation in the datapack
(`conversation_add_message` with `reasoning` + `plan`), and token spend is
recorded with `track_token_usage`. The metrics report is stored with
`artifact_put`.

A key design choice: memories are written as
`Issue: <subject>. Symptoms: <how it was reported> Verified fix: <steps>`.
Future tickets match on symptom vocabulary, not solution vocabulary — this
took local reuse from 69% to 100% on the synthetic set.

## Context adapter (config-only Meko swap)

Agent code talks to one interface (`src/context/`):

- `local-adapter.js` — in-memory implementation for offline demo/tests.
  Mirrors Meko's bucket shapes; ranking is TF-cosine instead of Meko's
  hybrid semantic+keyword search.
- `meko-adapter.js` — real Meko Cloud over MCP JSON-RPC `tools/call` with a
  Bearer API key, scoped by `datapack_id` on every call.

Swap is environment-only:

```bash
FIXONCE_CONTEXT=meko MEKO_API_KEY=... MEKO_DATAPACK_ID=... npm start
```

## Meko tool mapping (from public docs, read 2026-12-29)

Source: Meko MCP Server reference, https://docs.mekodata.ai/reference/mcp-server/

- Endpoint `https://mcp.mekodata.ai/mcp`, user API key from Settings > API Keys.
- `context_search` — searches memory, knowledge base, and past conversations
  in parallel; results in separate `memory` / `knowledge_base` /
  `conversation` buckets, plus `match_quality` and `agent_hint`.
  Inputs: `query, conversation_id, agent_id, datapack_id, limit, force_source`.
- `memory_add` — stores text as written, no duplicate check (so FixOnce
  never re-saves a reused fix). Inputs: `text, conversation_id, agent_id, run_id, metadata, messages, datapack_id`.
- `memory_promote` — moves memories into the datapack's shared knowledge
  layer (one-way; owner/maintainer only). This is the "learnings" step.
- `knowledgebase_search` — hybrid search over uploaded/shared documents.
- `knowledgebase_upload_document` — returns a presigned URL; the agent POSTs
  exactly `size` bytes with matching SHA-256 `content_hash` and a
  `content_head_base64` sample; poll `knowledgebase_document_status`.
- `conversation_create` (`session_id` is the dedup key) +
  `conversation_add_message` (`input, output, reasoning, plan, metadata, seed`).
  Saved turns also get server-side memory extraction.
- `track_token_usage` — `conversation_id, name, input_tokens, output_tokens, total_tokens, model`.
- `artifact_put` — `filename, content_base64, content_type`; content-addressed
  by SHA-256, idempotent. Free tier: artifacts soft-expire 30 days after
  last access; 5 MB max each.
- Retired: tool-level `scope` arguments — do not send them.

**Assumptions to verify on first live run** (adapter written from docs, not
yet run against an account): exact `context_search` bucket field names and
score fields, `memory_add` response id field, presigned upload response
field names. The adapter normalizes defensively and keeps the raw payload.

## Free-tier budget design

Meko pages state differing free limits; FixOnce is designed inside the
smallest set (5 datapacks / 500 conversation turns / 5,000 memory adds /
1,000 context searches; docs also note free allowances are one-time and do
not renew). One full 60-ticket benchmark run consumes:

| Meter | Per benchmark | Smallest free limit |
|---|---|---|
| Datapacks | 1 | 5 |
| Context searches | 60 | 1,000 |
| Conversation turns | 60 | 500 |
| Memory adds | 15 | 5,000 |
| KB documents | 15 (seeded once) | 50 MB storage |

That leaves room for ~8 full benchmark runs on turns alone; in practice we
will run the live benchmark once or twice and use the local adapter for
iteration. Extra ContextCon credits are requestable via the event Discord
if needed.

## Model plug point

The default resolver is deterministic/extractive (KB runbook → fix) so the
demo, tests, and metrics run offline with no paid API and reproducible
numbers. `resolveTicket(context, ticket, { model })` accepts an async model
function that receives the ticket plus exactly the retrieved context the
trace records — any LLM/MCP client can generate the fix text there without
changing the memory loop.
