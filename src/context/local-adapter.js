// Local in-memory implementation of the FixOnce context interface.
// Mirrors the shape of Meko's MCP tools (context_search buckets, memory_add,
// knowledgebase_search, conversations, artifacts, track_token_usage) so the
// agent code is identical offline and against real Meko. Ranking here is
// TF-cosine; Meko does hybrid semantic+keyword ranking server-side.

import { similarity } from '../text.js';

export class LocalContextAdapter {
  constructor({ datapackName = 'fixonce-support' } = {}) {
    this.kind = 'local';
    this.datapack = { id: 'local-datapack-1', name: datapackName };
    this.memories = []; // {id, text, metadata, promoted}
    this.kbDocs = []; // {id, title, body}
    this.conversations = new Map(); // id -> {id, title, turns: []}
    this.artifacts = new Map(); // hash -> {filename, content}
    this.usage = {
      datapacks: 1,
      contextSearches: 0,
      memoryAdds: 0,
      memorySearches: 0,
      knowledgeSearches: 0,
      conversationTurns: 0,
      tokenObservations: 0,
      artifacts: 0,
    };
    this._seq = 0;
  }

  async datapackInfo() {
    return { ...this.datapack, kind: this.kind };
  }

  _rank(query, items, textOf, limit) {
    return items
      .map((item) => ({ item, score: similarity(query, textOf(item)) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ item, score }) => ({ ...item, score: Number(score.toFixed(4)) }));
  }

  /** context_search: one call, separate buckets like Meko. */
  async contextSearch(query, { limit = 5, agentId = 'fixonce' } = {}) {
    this.usage.contextSearches++;
    const memory = this._rank(query, this.memories, (m) => m.text, limit);
    const knowledgeBase = this._rank(
      query,
      this.kbDocs,
      (d) => `${d.title} ${d.body}`,
      limit,
    );
    const turns = [...this.conversations.values()].flatMap((c) =>
      c.turns.map((t) => ({ conversationId: c.id, text: `${t.input} ${t.output}` })),
    );
    const conversation = this._rank(query, turns, (t) => t.text, limit);
    return {
      memory,
      knowledge_base: knowledgeBase,
      conversation,
      match_quality: memory[0]?.score >= 0.25 ? 'strong' : memory.length ? 'weak' : 'none',
      agent_id: agentId,
    };
  }

  async memorySearch(query, { limit = 5 } = {}) {
    this.usage.memorySearches++;
    return this._rank(query, this.memories, (m) => m.text, limit);
  }

  async memoryAdd(text, { metadata = {}, agentId = 'fixonce' } = {}) {
    this.usage.memoryAdds++;
    const memory = { id: `mem-${++this._seq}`, text, metadata, agentId, promoted: false };
    this.memories.push(memory);
    return { id: memory.id };
  }

  /** memory_promote: move a verified fix into shared knowledge (one-way in Meko). */
  async memoryPromote(memoryIds) {
    const promoted = [];
    for (const id of memoryIds) {
      const m = this.memories.find((x) => x.id === id);
      if (m && !m.promoted) {
        m.promoted = true;
        this.kbDocs.push({
          id: `learning-${m.id}`,
          title: `Verified fix: ${m.metadata.issueId || m.id}`,
          body: m.text,
        });
        promoted.push(id);
      }
    }
    return { promoted };
  }

  async knowledgeSearch(query, { limit = 5 } = {}) {
    this.usage.knowledgeSearches++;
    return this._rank(query, this.kbDocs, (d) => `${d.title} ${d.body}`, limit);
  }

  async knowledgeUpload({ title, body }) {
    const doc = { id: `kb-${++this._seq}`, title, body };
    this.kbDocs.push(doc);
    return { id: doc.id, state: 'completed' };
  }

  async conversationCreate({ sessionId, title, agentId = 'fixonce' } = {}) {
    const id = sessionId || `conv-${++this._seq}`;
    if (!this.conversations.has(id)) {
      this.conversations.set(id, { id, title: title || id, agentId, turns: [] });
    }
    return { conversation_id: id };
  }

  async conversationAddMessage(conversationId, { input, output, reasoning, plan } = {}) {
    this.usage.conversationTurns++;
    const conv =
      this.conversations.get(conversationId) ||
      (await this.conversationCreate({ sessionId: conversationId }),
      this.conversations.get(conversationId));
    conv.turns.push({ input, output, reasoning, plan });
    return { conversation_id: conversationId, turn: conv.turns.length };
  }

  async trackTokenUsage(conversationId, { name, inputTokens, outputTokens, model } = {}) {
    this.usage.tokenObservations++;
    return {
      recorded: true,
      conversation_id: conversationId,
      name,
      total_tokens: (inputTokens || 0) + (outputTokens || 0),
      model,
    };
  }

  async artifactPut({ filename, content }) {
    this.usage.artifacts++;
    const hash = `local-${filename}-${content.length}`;
    this.artifacts.set(hash, { filename, content });
    return { content_hash: hash };
  }

  usageReport() {
    return { ...this.usage };
  }
}
