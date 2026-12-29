// Metrics harness: run the full 60-ticket queue and compare first-time
// vs repeat resolution. The "human" in batch mode is an explicit approval
// policy callback (approve every verifier-passed fix) — labeled as simulated
// in the output. In the demo UI the same gate is a real button click.

import { buildTickets, KB_DOCS } from './dataset.js';
import { resolveTicket, approveFix } from './agents.js';

function summarize(traces) {
  if (!traces.length) return { count: 0 };
  const avg = (f) => Number((traces.reduce((s, t) => s + f(t), 0) / traces.length).toFixed(2));
  return {
    count: traces.length,
    avgSteps: avg((t) => t.steps),
    avgTokensEstimated: avg((t) => t.tokensEstimated),
    avgElapsedMs: avg((t) => t.elapsedMs),
    totalTokensEstimated: traces.reduce((s, t) => s + t.tokensEstimated, 0),
  };
}

export async function seedKnowledgeBase(context) {
  for (const doc of KB_DOCS) {
    await context.knowledgeUpload({ title: doc.title, body: doc.body });
  }
}

export async function runBenchmark(context, { seed = 42, approvePolicy = () => true } = {}) {
  await seedKnowledgeBase(context);
  const tickets = buildTickets(seed);
  const traces = [];
  for (const ticket of tickets) {
    const trace = await resolveTicket(context, ticket);
    if (trace.status === 'awaiting_human_approval' && approvePolicy(trace)) {
      await approveFix(context, trace, { approver: 'simulated-human-policy' });
    }
    traces.push(trace);
  }

  const firstTime = traces.filter((t) => !t.isRepeat);
  const repeats = traces.filter((t) => t.isRepeat);
  const reused = repeats.filter((t) => t.reusedMemory);
  const first = summarize(firstTime);
  const repeat = summarize(repeats);
  const pct = (a, b) => (a ? Number((((a - b) / a) * 100).toFixed(1)) : 0);

  return {
    generatedAt: new Date().toISOString(),
    contextKind: context.kind,
    tickets: traces.length,
    firstTime: first,
    repeat,
    reuseRate: repeats.length ? Number((reused.length / repeats.length).toFixed(3)) : 0,
    reusedCount: reused.length,
    learnedCount: traces.filter((t) => t.status === 'resolved_learned').length,
    improvement: {
      stepsReductionPct: pct(first.avgSteps, repeat.avgSteps),
      tokensReductionPct: pct(first.avgTokensEstimated, repeat.avgTokensEstimated),
    },
    usage: context.usageReport(),
    traces: traces.map((t) => ({
      ticketId: t.ticketId,
      issueId: t.issueId,
      isRepeat: t.isRepeat,
      reusedMemory: t.reusedMemory,
      memoryHitScore: t.memoryHitScore,
      steps: t.steps,
      tokensEstimated: t.tokensEstimated,
      elapsedMs: t.elapsedMs,
      status: t.status,
    })),
  };
}

export function metricsMarkdown(m) {
  return [
    '# FixOnce metrics — first-time vs repeat resolution',
    '',
    `Context layer: **${m.contextKind}** · tickets: **${m.tickets}** · generated ${m.generatedAt}`,
    'Human gate in batch mode: simulated approval policy (approve verifier-passed fixes).',
    'Tokens are estimates (chars/4 of context sent + reply). Resolver is deterministic/extractive offline.',
    '',
    '| Metric | First-time | Repeat | Change |',
    '|---|---|---|---|',
    `| Tickets | ${m.firstTime.count} | ${m.repeat.count} | — |`,
    `| Avg agent steps | ${m.firstTime.avgSteps} | ${m.repeat.avgSteps} | -${m.improvement.stepsReductionPct}% |`,
    `| Avg tokens (est.) | ${m.firstTime.avgTokensEstimated} | ${m.repeat.avgTokensEstimated} | -${m.improvement.tokensReductionPct}% |`,
    `| Avg processing ms | ${m.firstTime.avgElapsedMs} | ${m.repeat.avgElapsedMs} | — |`,
    '',
    `- Memory reuse rate on repeats: **${(m.reuseRate * 100).toFixed(1)}%** (${m.reusedCount}/${m.repeat.count})`,
    `- Verified fixes learned into shared memory: **${m.learnedCount}**`,
    `- Context usage: ${JSON.stringify(m.usage)}`,
    '',
  ].join('\n');
}
