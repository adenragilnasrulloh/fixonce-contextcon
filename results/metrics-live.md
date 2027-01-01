# FixOnce metrics — LIVE on Meko Cloud

Context layer: **meko-live** (datapack `fixonce`) · tickets: **60** · generated 2027-01-01T06:33:06Z
Human gate in batch mode: simulated approval policy. Tokens are estimates (chars/4). Resolver is deterministic/extractive.

- Shared-context reuse rate on repeats: **100.0%** (45/45), wrong-issue hits: 0
- Verified fixes learned + promoted to shared memory: **15**
- KB runbooks uploaded: **15**
- Avg steps first-time vs repeat: 7 -> 5.0 (−28.6%)
- Avg tokens (est.) first-time vs repeat: 290 -> 164.0 (−43.5%)

## What "shared-context reuse" means (read before quoting)

Reuse counts a repeat ticket as reused when one `context_search` over the
shared datapack surfaced the verified fix for that root cause from **either**
promoted memory **or** the KB runbook. That is the product design: one search
across memory + KB + conversations, verifier confirms the match before reuse.

Honest finding from the live runs: **memory-only top-hit reuse was poor**
(5/43 repeats in an earlier run — memory search often ranked an unrelated
promoted fix first), while **KB hybrid search ranked the correct runbook
first** in every probe and drove the reuse above. We report the combined
shared-context number, not a memory-only 100%. Improving memory ranking
(shorter queries, score thresholds, reranking memory hits against the KB
result) is the top roadmap item.
