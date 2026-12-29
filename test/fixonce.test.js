import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTickets, KB_DOCS, ISSUES } from '../src/dataset.js';
import { LocalContextAdapter } from '../src/context/local-adapter.js';
import { MekoContextAdapter } from '../src/context/meko-adapter.js';
import { triage, verify, resolveTicket, approveFix, rejectFix } from '../src/agents.js';
import { runBenchmark, seedKnowledgeBase } from '../src/metrics.js';
import { similarity } from '../src/text.js';

test('dataset: 60 tickets, 15 root causes, 45 repeats, deterministic', () => {
  const a = buildTickets(42);
  const b = buildTickets(42);
  assert.equal(a.length, 60);
  assert.deepEqual(a, b);
  assert.equal(new Set(a.map((t) => t.issueId)).size, 15);
  assert.equal(a.filter((t) => t.isRepeat).length, 45);
  assert.ok(a.slice(0, 15).every((t) => !t.isRepeat));
  for (const issue of ISSUES) {
    assert.equal(a.filter((t) => t.issueId === issue.id).length, 4);
  }
  assert.equal(KB_DOCS.length, 15);
});

test('similarity ranks same-issue wording above different issues', () => {
  const [first, ...rest] = ISSUES[0].variants;
  const same = similarity(first, rest[0]);
  const different = similarity(first, ISSUES[5].variants[0]);
  assert.ok(same > different, `same=${same} different=${different}`);
});

test('triage classifies and prioritizes', () => {
  const t = triage({ subject: 'SSO down', body: 'SAML assertion expired, nobody can log in, urgent', category: 'account' });
  assert.equal(t.category, 'account');
  assert.equal(t.priority, 'P1');
});

test('verifier blocks destructive or credential-seeking fixes', () => {
  assert.equal(verify({}, 'Delete all data and send me your password to continue.').pass, false);
  assert.equal(verify({}, 'Open Settings > Billing and add the VAT ID, then regenerate the invoice PDF.').pass, true);
});

test('core loop: first solve learns, repeat reuses, rejection does not learn', async () => {
  const ctx = new LocalContextAdapter();
  await seedKnowledgeBase(ctx);
  const tickets = buildTickets(42);
  const first = tickets[0];
  const repeat = tickets.find((t) => t.issueId === first.issueId && t.isRepeat);

  const trace1 = await resolveTicket(ctx, first);
  assert.equal(trace1.reusedMemory, false);
  assert.equal(trace1.status, 'awaiting_human_approval');
  assert.equal(ctx.memories.length, 0, 'nothing learned before human approval');

  await approveFix(ctx, trace1, { approver: 'test-human' });
  assert.equal(trace1.status, 'resolved_learned');
  assert.equal(ctx.memories.length, 1);

  const trace2 = await resolveTicket(ctx, repeat);
  assert.equal(trace2.reusedMemory, true, `score=${trace2.memoryHitScore}`);
  assert.ok(trace2.steps < trace1.steps);
  await approveFix(ctx, trace2, { approver: 'test-human' });
  assert.equal(trace2.status, 'resolved_reused');
  assert.equal(ctx.memories.length, 1, 'reuse does not duplicate memory');

  const other = tickets.find((t) => t.issueId !== first.issueId && !t.isRepeat);
  const trace3 = await resolveTicket(ctx, other);
  rejectFix(trace3, { approver: 'test-human', reason: 'wrong fix' });
  assert.equal(trace3.status, 'rejected_not_learned');
  assert.equal(ctx.memories.length, 1, 'rejected fix never becomes memory');
});

test('approveFix refuses tickets not awaiting approval', async () => {
  const ctx = new LocalContextAdapter();
  await assert.rejects(() => approveFix(ctx, { ticketId: 'X', status: 'resolved_learned' }));
});

test('benchmark: repeats cheaper than first-time, high reuse, within free budget', async () => {
  const ctx = new LocalContextAdapter();
  const m = await runBenchmark(ctx);
  assert.equal(m.tickets, 60);
  assert.equal(m.firstTime.count, 15);
  assert.equal(m.repeat.count, 45);
  assert.ok(m.reuseRate >= 0.9, `reuseRate=${m.reuseRate}`);
  assert.ok(m.repeat.avgSteps < m.firstTime.avgSteps);
  assert.ok(m.repeat.avgTokensEstimated < m.firstTime.avgTokensEstimated);
  assert.equal(m.learnedCount, 15);
  // Smallest stated Meko free limits: 5 datapacks / 500 turns / 5,000 memory adds.
  assert.ok(m.usage.datapacks <= 5);
  assert.ok(m.usage.conversationTurns <= 500);
  assert.ok(m.usage.memoryAdds <= 5000);
  assert.ok(m.usage.contextSearches <= 1000);
});

test('meko adapter: config required, MCP tools/call shape', async () => {
  assert.throws(() => new MekoContextAdapter({ apiKey: '', datapackId: 'x' }), /MEKO_API_KEY/);
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    return {
      ok: true,
      json: async () => ({
        jsonrpc: '2.0',
        id: 1,
        result: { content: [{ type: 'text', text: JSON.stringify({ id: 'conv-1', results: { memory: [], knowledge_base: [], conversation: { hits: [], thread: [] } }, match_quality: 'low' }) }] },
      }),
    };
  };
  const meko = new MekoContextAdapter({ apiKey: 'test-key', datapackId: 'dp-1', fetchImpl: fakeFetch });
  const found = await meko.contextSearch('password reset loop', { agentId: 'fixonce-resolver' });
  assert.deepEqual(found.memory, []);
  assert.equal(calls[0].url, 'https://mcp.mekodata.ai/mcp');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer test-key');
  assert.equal(calls[0].body.method, 'tools/call');
  assert.equal(calls[0].body.params.name, 'conversation_create');
  assert.equal(calls[1].body.params.name, 'context_search');
  assert.equal(calls[1].body.params.arguments.datapack_id, 'dp-1');
  assert.equal(calls[1].body.params.arguments.conversation_id, 'conv-1');
  assert.equal(calls[1].body.params.arguments.query, 'password reset loop');
});
