#!/usr/bin/env python3
"""Live Meko smoke test via the custom.meko connector client (surrogate auth)."""
import importlib.util, json, sys

spec = importlib.util.spec_from_file_location(
    "meko_client", "/home/hatch/workspace/custom-connectors/custom.meko/bin/client.py")
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)

DP = "464788f6-4244-40d8-b0fa-01bed70eb5cd"
c = mod.Client(); c.initialize()

def call(name, args):
    r = c.send("tools/call", {"name": name, "arguments": {"datapack_id": DP, **args}})
    text = "".join(p.get("text", "") for p in r.get("content", []) if p.get("type") == "text")
    try:
        return json.loads(text)
    except Exception:
        return {"text": text, "raw": r}

conv = call("conversation_create", {"agent_id": "fixonce-smoke", "title": "FixOnce smoke test",
                                    "session_id": "fixonce-smoke-2026-12-29"})
print("conversation_create:", json.dumps(conv)[:500])
cid = conv.get("conversation_id") or conv.get("id")
print("cid:", cid)
print("datapack_describe:", json.dumps(call("datapack_describe",
      {"include_status": True, "conversation_id": cid}))[:800])
print("context_search:", json.dumps(call("context_search",
      {"query": "password reset loop", "conversation_id": cid,
       "agent_id": "fixonce-resolver", "limit": 5}))[:1200])
