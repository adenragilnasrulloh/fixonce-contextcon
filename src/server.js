// Demo server: zero-dependency Node http. Serves the static UI and a small
// JSON API over the same pipeline the tests/metrics use.
//   npm start            -> http://localhost:4173 (local adapter, offline)
//   FIXONCE_CONTEXT=meko MEKO_API_KEY=... MEKO_DATAPACK_ID=... npm start

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTickets } from './dataset.js';
import { resolveTicket, approveFix, rejectFix } from './agents.js';
import { seedKnowledgeBase, runBenchmark } from './metrics.js';
import { createContextAdapter } from './context/meko-adapter.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

let context;
let queue;
let traces;
let pending;

async function reset() {
  context = await createContextAdapter();
  await seedKnowledgeBase(context);
  queue = buildTickets(42);
  traces = [];
  pending = null;
}
await reset();

function state() {
  return {
    contextKind: context.kind,
    queueRemaining: queue.length,
    nextTicket: queue[0] || null,
    pending,
    traces: traces.slice().reverse(),
    usage: context.usageReport(),
    memories: context.memories?.length ?? null,
  };
}

export const handler = async (req, res) => {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  try {
    if (req.url === '/api/state') return json(200, state());
    if (req.url === '/api/reset' && req.method === 'POST') {
      await reset();
      return json(200, state());
    }
    if (req.url === '/api/next' && req.method === 'POST') {
      if (pending) return json(409, { error: 'approve or reject the pending fix first' });
      const ticket = queue.shift();
      if (!ticket) return json(200, state());
      pending = await resolveTicket(context, ticket);
      traces.push(pending);
      return json(200, state());
    }
    if (req.url === '/api/approve' && req.method === 'POST') {
      if (!pending) return json(409, { error: 'nothing pending' });
      await approveFix(context, pending, { approver: 'demo-human' });
      pending = null;
      return json(200, state());
    }
    if (req.url === '/api/reject' && req.method === 'POST') {
      if (!pending) return json(409, { error: 'nothing pending' });
      rejectFix(pending, { approver: 'demo-human', reason: 'rejected in demo UI' });
      pending = null;
      return json(200, state());
    }
    if (req.url === '/api/run-all' && req.method === 'POST') {
      // Fresh benchmark on a fresh adapter so numbers match the CLI.
      const fresh = await createContextAdapter();
      const metrics = await runBenchmark(fresh);
      return json(200, metrics);
    }
    const path = req.url === '/' ? 'index.html' : req.url.slice(1);
    if (path.includes('..')) return json(400, { error: 'bad path' });
    const file = await readFile(join(PUBLIC, path));
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(file);
  } catch (err) {
    json(500, { error: String(err.message || err) });
  }
};

if (process.env.VERCEL !== '1') {
  const port = process.env.PORT || 4173;
  createServer(handler).listen(port, () => {
    console.log(`FixOnce demo (${context.kind} context) at http://localhost:${port}`);
  });
}
export default handler;
