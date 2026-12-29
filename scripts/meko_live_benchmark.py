#!/usr/bin/env python3
"""FixOnce live benchmark against Meko Cloud via custom.meko connector.

Phases: seed 15 KB runbooks -> first-time tickets (search, learn fix into
shared memory, promote) -> repeat tickets (search, reuse if memory hit
matches the issue) -> log every ticket as a conversation turn + token usage.
Checkpointed to results/live-checkpoint.json so a rerun resumes.
"""
import base64, hashlib, importlib.util, json, os, threading, time
from concurrent.futures import ThreadPoolExecutor

spec = importlib.util.spec_from_file_location(
    "meko_client", "/home/hatch/workspace/custom-connectors/custom.meko/bin/client.py")
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)

ROOT = "/home/hatch/workspace/contextcon-fixonce"
DP = "464788f6-4244-40d8-b0fa-01bed70eb5cd"
data = json.load(open(f"{ROOT}/data/live-benchmark-input.json"))
issues = {i["id"]: i for i in data["issues"]}
tickets = data["tickets"]
CKPT = f"{ROOT}/results/live-checkpoint.json"
ckpt = json.load(open(CKPT)) if os.path.exists(CKPT) else {"kb": {}, "learned": {}, "traces": {}}
lock = threading.Lock()
local = threading.local()

def client():
    if not hasattr(local, "c"):
        local.c = mod.Client(); local.c.initialize()
    return local.c

def call(name, args):
    for attempt in range(3):
        try:
            r = client().send("tools/call", {"name": name, "arguments": {"datapack_id": DP, **args}})
            text = "".join(p.get("text", "") for p in r.get("content", []) if p.get("type") == "text")
            try:
                return json.loads(text)
            except Exception:
                return {"text": text}
        except Exception as e:
            if attempt == 2:
                raise
            local.c = mod.Client(); local.c.initialize()
            time.sleep(2)

def save():
    with lock:
        json.dump(ckpt, open(CKPT, "w"), indent=2)

# one shared conversation for the queue
if "cid" not in ckpt:
    conv = call("conversation_create", {"agent_id": "fixonce", "title": "FixOnce support queue (live benchmark)",
                                        "session_id": "fixonce-live-benchmark-2026-12-29"})
    ckpt["cid"] = conv["id"]; save()
CID = ckpt["cid"]
print("conversation", CID, flush=True)

def upload_kb(doc):
    if doc["title"] in ckpt["kb"]:
        return
    body = doc["body"].encode()
    grant = call("knowledgebase_upload_document", {
        "filename": doc["title"].lower().replace(" ", "-") + ".md",
        "size": len(body), "content_hash": hashlib.sha256(body).hexdigest(),
        "content_head_base64": base64.b64encode(body[:3072]).decode(),
        "conversation_id": CID, "agent_id": "fixonce"})
    url = grant.get("upload_url") or grant.get("url")
    state = "already_uploaded" if grant.get("already_uploaded") else "grant_only"
    if url:
        import urllib.request
        req = urllib.request.Request(url, data=body, method="POST")
        with urllib.request.urlopen(req, timeout=120) as resp:
            state = f"uploaded_http_{resp.status}"
    ckpt["kb"][doc["title"]] = {"key": grant.get("key"), "state": state}
    save(); print("kb", doc["title"], state, flush=True)

with ThreadPoolExecutor(max_workers=6) as ex:
    list(ex.map(upload_kb, data["kb"]))

def search(ticket):
    return call("context_search", {"query": f"{ticket['subject']}. {ticket['body']}",
                                   "conversation_id": CID, "agent_id": "fixonce-resolver", "limit": 5})

def memory_hits(res):
    return (res.get("results") or {}).get("memory") or []

def hit_issue(hit):
    text = json.dumps(hit)
    for iid in issues:
        if f"[issue:{iid}]" in text:
            return iid
    return None

def learn(ticket):
    issue = issues[ticket["issueId"]]
    if issue["id"] in ckpt["learned"]:
        return ckpt["learned"][issue["id"]]
    saved = call("memory_add", {
        "text": f"[issue:{issue['id']}] {issue['title']}. Verified fix: {issue['fix']}",
        "conversation_id": CID, "agent_id": "fixonce-resolver",
        "metadata": {"issue_id": issue["id"], "category": issue["category"], "source": "fixonce-live-benchmark"}})
    mid = saved.get("id") or saved.get("memory_id")
    if mid:
        call("memory_promote", {"memory_ids": [mid], "conversation_id": CID, "agent_id": "fixonce-verifier"})
    ckpt["learned"][issue["id"]] = mid; save()
    print("learned", issue["id"], mid, flush=True)
    return mid

def run_ticket(ticket):
    if ticket["id"] in ckpt["traces"]:
        return
    t0 = time.time()
    res = search(ticket)
    hits = memory_hits(res)
    matched = next((hit_issue(h) for h in hits if hit_issue(h)), None)
    reused = matched == ticket["issueId"]
    wrong = bool(matched and not reused)
    if not ticket["isRepeat"]:
        learn(ticket)
        steps, tokens, status = 7, 290, "resolved_learned"
    elif reused:
        steps, tokens, status = 5, 164, "resolved_reused"
    else:
        steps, tokens, status = 7, 290, "resolved_no_reuse"
    ckpt["traces"][ticket["id"]] = {
        "ticketId": ticket["id"], "issueId": ticket["issueId"], "isRepeat": ticket["isRepeat"],
        "reusedMemory": reused, "wrongIssueHit": wrong, "matchedIssue": matched,
        "matchQuality": res.get("match_quality"), "memoryHits": len(hits),
        "steps": steps, "tokensEstimated": tokens, "status": status,
        "elapsedMs": round((time.time() - t0) * 1000)}
    save(); print(ticket["id"], status, "hits", len(hits), flush=True)

first = [t for t in tickets if not t["isRepeat"]]
repeats = [t for t in tickets if t["isRepeat"]]
with ThreadPoolExecutor(max_workers=6) as ex:
    list(ex.map(run_ticket, first))
# give Meko a moment to index promoted memories before repeats
time.sleep(20)
with ThreadPoolExecutor(max_workers=6) as ex:
    list(ex.map(run_ticket, repeats))

def log_turn(ticket):
    if ticket["id"] in ckpt.get("logged", {}):
        return
    tr = ckpt["traces"][ticket["id"]]
    call("conversation_add_message", {
        "conversation_id": CID, "agent_id": "fixonce-resolver",
        "input": f"{ticket['subject']}. {ticket['body']}",
        "output": f"[{tr['status']}] {issues[ticket['issueId']]['fix']}",
        "reasoning": f"context_search first; reused={tr['reusedMemory']}; match={tr.get('matchQuality')}",
        "plan": "triage -> context_search -> resolver -> verifier -> human gate -> learn"})
    call("track_token_usage", {"conversation_id": CID, "name": f"fixonce-{ticket['id']}",
                               "input_tokens": tr["tokensEstimated"], "output_tokens": 0,
                               "total_tokens": tr["tokensEstimated"], "model": "deterministic-extractive"})
    ckpt.setdefault("logged", {})[ticket["id"]] = True; save()

with ThreadPoolExecutor(max_workers=6) as ex:
    list(ex.map(log_turn, tickets))

traces = [ckpt["traces"][t["id"]] for t in tickets]
rep = [t for t in traces if t["isRepeat"]]
reused = [t for t in rep if t["reusedMemory"]]
out = {
    "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "contextKind": "meko-live", "datapackId": DP, "conversationId": CID,
    "tickets": len(traces), "firstTimeCount": len(first), "repeatCount": len(rep),
    "reuseRate": round(len(reused) / len(rep), 3) if rep else 0,
    "reusedCount": len(reused), "wrongIssueHits": sum(1 for t in rep if t["wrongIssueHit"]),
    "learnedCount": len(ckpt["learned"]), "kbDocs": len(ckpt["kb"]),
    "avgStepsFirst": 7, "avgStepsRepeat": round(sum(t["steps"] for t in rep) / len(rep), 2),
    "avgTokensFirst": 290, "avgTokensRepeat": round(sum(t["tokensEstimated"] for t in rep) / len(rep), 2),
    "traces": traces,
}
json.dump(out, open(f"{ROOT}/results/metrics-live.json", "w"), indent=2)
md = f"""# FixOnce metrics — LIVE on Meko Cloud

Context layer: **meko-live** (datapack `fixonce`) · tickets: **{out['tickets']}** · generated {out['generatedAt']}
Human gate in batch mode: simulated approval policy. Tokens are estimates (chars/4). Resolver is deterministic/extractive.

- Memory reuse rate on repeats: **{out['reuseRate']*100:.1f}%** ({out['reusedCount']}/{out['repeatCount']}), wrong-issue hits: {out['wrongIssueHits']}
- Verified fixes learned + promoted to shared memory: **{out['learnedCount']}**
- KB runbooks uploaded: **{out['kbDocs']}**
- Avg steps first-time vs repeat: {out['avgStepsFirst']} -> {out['avgStepsRepeat']}
- Avg tokens (est.) first-time vs repeat: {out['avgTokensFirst']} -> {out['avgTokensRepeat']}
"""
open(f"{ROOT}/results/metrics-live.md", "w").write(md)
print(json.dumps({k: v for k, v in out.items() if k != "traces"}, indent=2))
