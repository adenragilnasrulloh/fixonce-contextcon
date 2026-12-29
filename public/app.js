const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function api(path, method = 'GET') {
  const res = await fetch(path, { method });
  const data = await res.json();
  if (!res.ok) { alert(data.error || res.status); throw new Error(data.error); }
  return data;
}

function traceHtml(t) {
  const kind = t.reusedMemory
    ? '<span class="tag reused">memory reused</span>'
    : '<span class="tag learned">solved fresh</span>';
  return `<div class="trace">
    <strong>${esc(t.ticketId)}</strong> ${esc(t.issueId)} ${kind}
    <span class="tag">${esc(t.status)}</span>
    <div class="muted">steps ${t.steps} · tokens ~${t.tokensEstimated} · ${t.elapsedMs} ms · memory score ${t.memoryHitScore ?? 'none'}</div>
    <p>${esc(t.fixText)}</p>
    <ol class="events">${t.events.map((e) => `<li><b>${esc(e.agent)}</b> ${esc(e.action)} — ${esc(e.detail)}</li>`).join('')}</ol>
  </div>`;
}

function render(s) {
  $('context-kind').textContent = `context layer: ${s.contextKind}${s.contextKind === 'local' ? ' (offline demo adapter)' : ' (Meko datapack)'}`;
  $('queue').textContent = `${s.queueRemaining} tickets in queue · ${s.memories ?? '?'} memories learned`;
  $('approve').disabled = !s.pending;
  $('reject').disabled = !s.pending;
  $('next').disabled = !!s.pending || s.queueRemaining === 0;
  $('pending').innerHTML = s.pending
    ? traceHtml(s.pending) + '<p><b>Human gate:</b> approve to save this verified fix into shared memory, or reject to keep it out.</p>'
    : '<p class="muted">Nothing pending. Process the next ticket.</p>';
  $('traces').innerHTML = s.traces.length ? s.traces.map(traceHtml).join('') : '<p class="muted">No traces yet.</p>';
  $('usage').textContent = JSON.stringify(s.usage, null, 2);
}

$('next').onclick = async () => render(await api('/api/next', 'POST'));
$('approve').onclick = async () => render(await api('/api/approve', 'POST'));
$('reject').onclick = async () => render(await api('/api/reject', 'POST'));
$('reset').onclick = async () => { $('metrics').hidden = true; render(await api('/api/reset', 'POST')); };
$('run-all').onclick = async () => {
  const m = await api('/api/run-all', 'POST');
  $('metrics').hidden = false;
  $('metrics-body').innerHTML = `
    <table>
      <tr><th>Metric</th><th>First-time (${m.firstTime.count})</th><th>Repeat (${m.repeat.count})</th><th>Change</th></tr>
      <tr><td>Avg agent steps</td><td>${m.firstTime.avgSteps}</td><td>${m.repeat.avgSteps}</td><td>-${m.improvement.stepsReductionPct}%</td></tr>
      <tr><td>Avg tokens (est.)</td><td>${m.firstTime.avgTokensEstimated}</td><td>${m.repeat.avgTokensEstimated}</td><td>-${m.improvement.tokensReductionPct}%</td></tr>
    </table>
    <p>Memory reuse on repeats: <b>${(m.reuseRate * 100).toFixed(1)}%</b> (${m.reusedCount}/${m.repeat.count}) ·
    fixes learned: <b>${m.learnedCount}</b>. Batch human gate = simulated approval policy.</p>`;
};

api('/api/state').then(render);
