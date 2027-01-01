// Real Meko adapter: speaks MCP (JSON-RPC tools/call) to Meko Cloud.
// Config-only swap from the local adapter — same interface, same agent code.
//
//   MEKO_API_KEY      user API key from Meko Settings > API Keys (required)
//   MEKO_DATAPACK_ID  datapack id or name to scope every call (required)
//   MEKO_MCP_URL      default https://mcp.mekodata.ai/mcp
//
// Tool names/inputs follow https://docs.mekodata.ai/reference/mcp-server/
// (read 2026-12-29). STATUS: verified live 2026-12-29 against Meko Cloud
// (datapack "fixonce"): most tools require conversation_id, so the adapter
// lazily creates one shared conversation; context_search returns
// results.{memory,knowledge_base,conversation{hits,thread}} + match_quality.

import { createHash } from 'node:crypto';

export class MekoContextAdapter {
  constructor({
    apiKey = process.env.MEKO_API_KEY,
    datapackId = process.env.MEKO_DATAPACK_ID,
    mcpUrl = process.env.MEKO_MCP_URL || 'https://mcp.mekodata.ai/mcp',
    fetchImpl = fetch,
  } = {}) {
    if (!apiKey) throw new Error('MEKO_API_KEY is required for the Meko adapter');
    if (!datapackId) throw new Error('MEKO_DATAPACK_ID is required for the Meko adapter');
    this.kind = 'meko';
    this.apiKey = apiKey;
    this.datapackId = datapackId;
    this.mcpUrl = mcpUrl;
    this.fetch = fetchImpl;
    this._rpcId = 0;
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
  }

  async _conversationId() {
    if (!this._cid) {
      const raw = await this._rawCall('conversation_create', {
        agent_id: 'fixonce', title: 'FixOnce support queue',
        session_id: `fixonce-${Date.now()}`,
      });
      this._cid = raw.id || raw.conversation_id;
    }
    return this._cid;
  }

  async _callTool(name, args = {}) {
    const needsConversation = !['conversation_create', 'datapack_describe'].includes(name);
    if (needsConversation && !args.conversation_id) {
      args = { ...args, conversation_id: await this._conversationId() };
    }
    return this._rawCall(name, args);
  }

  async _rawCall(name, args = {}) {
    const res = await this.fetch(this.mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${this.apiKey}`,
        'User-Agent': 'fixonce/0.1.0 (ContextCon)',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++this._rpcId,
        method: 'tools/call',
        params: { name, arguments: { datapack_id: this.datapackId, ...args } },
      }),
    });
    if (!res.ok) throw new Error(`Meko MCP ${name} failed: HTTP ${res.status}`);
    const payload = await res.json();
    if (payload.error) {
      throw new Error(`Meko MCP ${name} error: ${JSON.stringify(payload.error)}`);
    }
    // MCP tool results arrive as content parts; Meko returns JSON text.
    const parts = payload.result?.content || [];
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
    try {
      return text ? JSON.parse(text) : payload.result;
    } catch {
      return { text };
    }
  }

  async datapackInfo() {
    const info = await this._callTool('datapack_describe', { include_status: true });
    return { id: this.datapackId, kind: this.kind, raw: info };
  }

  async contextSearch(query, { limit = 5, agentId = 'fixonce' } = {}) {
    this.usage.contextSearches++;
    const raw = await this._callTool('context_search', {
      query,
      limit,
      agent_id: agentId,
    });
    // Normalize bucket shapes defensively; exact fields verified on first live run.
    const res = raw.results || raw;
    const bucket = (v) => (Array.isArray(v) ? v : v?.hits || v?.results || []);
    return {
      memory: bucket(res.memory),
      knowledge_base: bucket(res.knowledge_base ?? res.knowledgeBase),
      conversation: bucket(res.conversation),
      match_quality: raw.match_quality,
      agent_hint: raw.agent_hint,
      raw,
    };
  }

  async memorySearch(query, { limit = 5, agentId = 'fixonce' } = {}) {
    this.usage.memorySearches++;
    const raw = await this._callTool('memory_search', { query, limit, agent_id: agentId });
    return Array.isArray(raw) ? raw : raw.results || [];
  }

  async memoryAdd(text, { metadata = {}, agentId = 'fixonce', conversationId } = {}) {
    this.usage.memoryAdds++;
    const raw = await this._callTool('memory_add', {
      text,
      metadata,
      agent_id: agentId,
      ...(conversationId ? { conversation_id: conversationId } : {}),
    });
    // Verified live 2026-12-30: id arrives at results[0].id.
    return { id: raw.id || raw.memory_id || raw.results?.[0]?.id, raw };
  }

  async memoryPromote(memoryIds, { agentId = 'fixonce' } = {}) {
    const raw = await this._callTool('memory_promote', {
      memory_ids: memoryIds,
      agent_id: agentId,
    });
    return { promoted: memoryIds, raw };
  }

  async knowledgeSearch(query, { limit = 5, agentId = 'fixonce' } = {}) {
    this.usage.knowledgeSearches++;
    const raw = await this._callTool('knowledgebase_search', {
      query,
      limit,
      agent_id: agentId,
    });
    return Array.isArray(raw) ? raw : raw.results || [];
  }

  /**
   * Presigned-upload flow, verified live 2026-12-30: the grant is an S3
   * presigned POST — multipart/form-data with every grant field first and
   * the `file` part last. A raw-body POST fails with HTTP 412.
   */
  async knowledgeUpload({ title, body }) {
    const bytes = Buffer.from(body, 'utf8');
    const filename = `${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.md`;
    const grant = await this._callTool('knowledgebase_upload_document', {
      filename,
      size: bytes.length,
      content_hash: createHash('sha256').update(bytes).digest('hex'),
      content_head_base64: bytes.subarray(0, 3072).toString('base64'),
    });
    if (grant.already_uploaded) return { id: grant.key, state: 'completed' };
    const uploadUrl = grant.upload_url || grant.url;
    if (!uploadUrl) throw new Error('knowledgebase_upload_document returned no upload URL');
    const form = new FormData();
    for (const [name, value] of Object.entries(grant.fields || {})) {
      form.append(name, String(value));
    }
    form.append('file', new Blob([bytes], { type: 'text/markdown' }), filename);
    const put = await this.fetch(uploadUrl, { method: 'POST', body: form });
    if (!put.ok) throw new Error(`KB upload POST failed: HTTP ${put.status}`);
    return { id: grant.key, state: 'indexing' };
  }

  async conversationCreate({ sessionId, title, agentId = 'fixonce' } = {}) {
    const raw = await this._callTool('conversation_create', {
      session_id: sessionId,
      title,
      agent_id: agentId,
    });
    return { conversation_id: raw.conversation_id || raw.id || sessionId, raw };
  }

  async conversationAddMessage(conversationId, { input, output, reasoning, plan, agentId = 'fixonce' } = {}) {
    this.usage.conversationTurns++;
    const raw = await this._callTool('conversation_add_message', {
      conversation_id: conversationId,
      input,
      output,
      reasoning,
      plan,
      agent_id: agentId,
    });
    return { conversation_id: conversationId, raw };
  }

  async trackTokenUsage(conversationId, { name, inputTokens, outputTokens, model } = {}) {
    this.usage.tokenObservations++;
    const raw = await this._callTool('track_token_usage', {
      conversation_id: conversationId,
      name,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: (inputTokens || 0) + (outputTokens || 0),
      model,
    });
    return { recorded: true, raw };
  }

  async artifactPut({ filename, content, agentId = 'fixonce' }) {
    this.usage.artifacts++;
    const raw = await this._callTool('artifact_put', {
      filename,
      content_base64: Buffer.from(content, 'utf8').toString('base64'),
      content_type: 'text/markdown',
      agent_id: agentId,
    });
    return { content_hash: raw.content_hash || raw.hash, raw };
  }

  usageReport() {
    return { ...this.usage };
  }
}

/** Pick adapter from env: FIXONCE_CONTEXT=meko|local (default local). */
export async function createContextAdapter(env = process.env) {
  const { LocalContextAdapter } = await import('./local-adapter.js');
  if ((env.FIXONCE_CONTEXT || 'local').toLowerCase() === 'meko') {
    return new MekoContextAdapter({
      apiKey: env.MEKO_API_KEY,
      datapackId: env.MEKO_DATAPACK_ID,
      mcpUrl: env.MEKO_MCP_URL,
    });
  }
  return new LocalContextAdapter();
}
