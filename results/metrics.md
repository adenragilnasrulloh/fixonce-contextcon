# FixOnce metrics — first-time vs repeat resolution

Context layer: **local** · tickets: **60** · generated 2026-12-29T09:43:18.690Z
Human gate in batch mode: simulated approval policy (approve verifier-passed fixes).
Tokens are estimates (chars/4 of context sent + reply). Resolver is deterministic/extractive offline.

| Metric | First-time | Repeat | Change |
|---|---|---|---|
| Tickets | 15 | 45 | — |
| Avg agent steps | 7 | 5 | -28.6% |
| Avg tokens (est.) | 290.07 | 164 | -43.5% |
| Avg processing ms | 1.29 | 1.59 | — |

- Memory reuse rate on repeats: **100.0%** (45/45)
- Verified fixes learned into shared memory: **15**
- Context usage: {"datapacks":1,"contextSearches":60,"memoryAdds":15,"memorySearches":0,"knowledgeSearches":0,"conversationTurns":60,"tokenObservations":60,"artifacts":0}
