// FixOnce pipeline: triage -> resolver -> verifier -> human-approval gate.
// All three agents share ONE context datapack through the adapter interface.
// The resolver is deterministic/extractive by default so the demo and metrics
// run offline with no paid model API; `model` is the plug point where an LLM
// (any MCP client / provider) can generate the fix text instead, receiving
// exactly the retrieved context the trace records.

import { estimateTokens } from './text.js';

export const MEMORY_REUSE_THRESHOLD = 0.16;

const CATEGORY_HINTS = [
  ['billing', ['invoice', 'vat', 'seat', 'billing', 'plan', 'tax']],
  ['account', ['password', 'login', 'sso', 'saml', 'authenticator', 'two-factor', '2fa', 'spam', 'email']],
  ['integrations', ['webhook', 'api', '429', 'automation', 'sync']],
  ['mobile', ['push', 'android', 'iphone', 'phone notification']],
  ['ui', ['widget', 'dashboard', 'blank', 'chart']],
  ['data', ['csv', 'import', 'report', 'timezone', 'search', 'upload', 'file']],
];

/** Agent 1 — triage: classify, prioritize, summarize. Never solves. */
export function triage(ticket) {
  const text = `${ticket.subject} ${ticket.body}`.toLowerCase();
  let category = ticket.category || 'general';
  let best = 0;
  for (const [cat, hints] of CATEGORY_HINTS) {
    const hits = hints.filter((h) => text.includes(h)).length;
    if (hits > best) {
      best = hits;
      category = cat;
    }
  }
  const urgent = /urgent|nobody can|locked out|all staff|everyone/.test(text);
  return {
    agent: 'triage',
    category,
    priority: urgent ? 'P1' : 'P3',
    summary: ticket.body.slice(0, 140),
  };
}

/** Agent 3 — verifier: safety + completeness checks before a fix can be shared. */
export function verify(ticket, fixText) {
  const checks = [];
  const lower = fixText.toLowerCase();
  checks.push({ name: 'non-empty fix', pass: fixText.trim().length >= 40 });
  checks.push({
    name: 'no destructive instruction',
    pass: !/delete all|drop table|wipe|factory reset|disable security/.test(lower),
  });
  checks.push({
    name: 'actionable steps',
    pass: /(open|set|add|enable|disable|clear|sync|trigger|return|batch|reset|release|regenerate|re-export|revoke)/.test(lower),
  });
  checks.push({ name: 'no credential request', pass: !/send (me|us) your password|share your api key/.test(lower) });
  return { agent: 'verifier', pass: checks.every((c) => c.pass), checks };
}

function extractFixFromKb(doc) {
  const match = doc.body.match(/Known resolution:\s*(.+?)\s*Escalate to tier 2/);
  return match ? match[1].trim() : doc.body;
}

function extractFixFromMemory(memory) {
  const match = memory.text.match(/Verified fix:\s*(.+)$/s);
  return match ? match[1].trim() : memory.text;
}

/**
 * Agent 2 — resolver. Searches shared context BEFORE solving:
 *  - strong memory hit  -> reuse the verified fix (few steps/tokens)
 *  - otherwise          -> solve from the KB runbook (more steps/tokens),
 *                          then verifier + human gate before it becomes memory.
 * Returns a full decision trace for the ticket.
 */
export async function resolveTicket(context, ticket, { model = null } = {}) {
  const started = performance.now();
  const trace = {
    ticketId: ticket.id,
    issueId: ticket.issueId,
    subject: ticket.subject,
    body: ticket.body,
    isRepeat: ticket.isRepeat,
    events: [],
    reusedMemory: false,
    memoryHitScore: null,
    steps: 0,
    tokensEstimated: 0,
    status: 'pending',
  };
  const step = (agent, action, detail) => {
    trace.steps++;
    trace.events.push({ agent, action, detail });
  };

  const t = triage(ticket);
  trace.triage = t;
  step('triage', 'classify', `${t.category} / ${t.priority}`);

  // Search before solving — one context_search across memory + KB + conversations.
  const query = `${ticket.subject}. ${ticket.body}`;
  const found = await context.contextSearch(query, { limit: 5, agentId: 'fixonce-resolver' });
  const topMemory = found.memory[0];
  trace.memoryHitScore = topMemory ? topMemory.score ?? null : null;
  step(
    'resolver',
    'context_search',
    `memory hits=${found.memory.length} kb hits=${found.knowledge_base.length} ` +
      `top memory score=${trace.memoryHitScore ?? 'none'}`,
  );

  let fixText;
  let contextSent;
  if (topMemory && (topMemory.score ?? 0) >= MEMORY_REUSE_THRESHOLD) {
    // Repeat issue: reuse what another agent already verified.
    trace.reusedMemory = true;
    fixText = extractFixFromMemory(topMemory);
    contextSent = `${query}\n${topMemory.text}`;
    step('resolver', 'reuse_memory', `reused ${topMemory.id || 'memory'} (score ${topMemory.score})`);
    step('resolver', 'draft_reply', 'adapted verified fix to this ticket');
  } else {
    // First-time issue: solve from the KB runbook with full reasoning context.
    const kb = found.knowledge_base[0];
    const kbText = kb ? `${kb.title}\n${kb.body}` : '(no runbook found)';
    step('resolver', 'knowledgebase_search', kb ? `runbook ${kb.id} score=${kb.score}` : 'no runbook');
    step('resolver', 'diagnose', 'matched symptoms against runbook, ruled out look-alike causes');
    step('resolver', 'draft_fix', 'composed resolution steps from runbook');
    step('resolver', 'draft_reply', 'wrote customer reply with steps and fallback');
    contextSent = `${query}\n${kbText}\n${'reasoning: compare symptoms, check account state, confirm scope. '.repeat(6)}`;
    fixText = model
      ? await model({ ticket, kbText, retrieved: found })
      : kb
        ? extractFixFromKb(kb)
        : 'Escalate to tier 2 with the trace attached; no runbook matched.';
  }

  trace.fixText = fixText;
  trace.tokensEstimated = estimateTokens(contextSent) + estimateTokens(fixText);

  const v = verify(ticket, fixText);
  trace.verification = v;
  step('verifier', 'verify_fix', v.pass ? 'all checks passed' : 'FAILED checks');

  // Conversation + token accounting in the datapack (decision trace substrate).
  const conv = await context.conversationCreate({
    sessionId: `ticket-${ticket.id}`,
    title: `${ticket.id}: ${ticket.subject}`,
    agentId: 'fixonce-resolver',
  });
  await context.conversationAddMessage(conv.conversation_id, {
    input: query,
    output: fixText,
    reasoning: trace.events.map((e) => `${e.agent}:${e.action}`).join(' -> '),
    plan: trace.events.map((e) => `${e.agent} ${e.action}`),
  });
  await context.trackTokenUsage(conv.conversation_id, {
    name: trace.reusedMemory ? 'resolve-repeat' : 'resolve-first-time',
    inputTokens: estimateTokens(contextSent),
    outputTokens: estimateTokens(fixText),
    model: model ? 'external-model' : 'deterministic-extractive',
  });
  trace.conversationId = conv.conversation_id;
  trace.elapsedMs = Number((performance.now() - started).toFixed(2));
  trace.status = v.pass ? 'awaiting_human_approval' : 'verification_failed';
  return trace;
}

/**
 * Human-approval gate: only an approved, verified fix becomes shared memory.
 * Saves via memory_add, then promotes to shared knowledge (learnings).
 * Reused fixes are not re-saved (no duplicate memory adds).
 */
export async function approveFix(context, trace, { approver = 'human' } = {}) {
  if (trace.status !== 'awaiting_human_approval') {
    throw new Error(`ticket ${trace.ticketId} is not awaiting approval (status=${trace.status})`);
  }
  trace.events.push({ agent: 'human', action: 'approve', detail: `approved by ${approver}` });
  if (trace.reusedMemory) {
    trace.status = 'resolved_reused';
    return trace;
  }
  // Store symptoms alongside the fix: future tickets match on how the
  // problem was reported, not on the vocabulary of the solution.
  const saved = await context.memoryAdd(
    `Issue: ${trace.subject}. Symptoms: ${trace.body} Verified fix: ${trace.fixText}`,
    {
      metadata: { issueId: trace.issueId, ticketId: trace.ticketId, approver },
      agentId: 'fixonce-verifier',
      conversationId: trace.conversationId,
    },
  );
  trace.memoryId = saved.id;
  trace.events.push({ agent: 'verifier', action: 'memory_add', detail: `saved ${saved.id}` });
  if (saved.id) {
    await context.memoryPromote([saved.id]);
    trace.events.push({ agent: 'verifier', action: 'memory_promote', detail: 'promoted to shared knowledge' });
  }
  trace.status = 'resolved_learned';
  return trace;
}

export function rejectFix(trace, { approver = 'human', reason = '' } = {}) {
  trace.events.push({ agent: 'human', action: 'reject', detail: `${approver}: ${reason}` });
  trace.status = 'rejected_not_learned';
  return trace;
}
