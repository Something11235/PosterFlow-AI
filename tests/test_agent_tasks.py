import copy
import hashlib
import unittest
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

from flask import Flask, jsonify

from backend import agent_routes as routes, agent_tasks as tasks, generation_queue


def key():
    return str(uuid4())


def attachment(kind="image"):
    return {"id": key(), "kind": kind, "size": 28, "hash": "5" * 64}


def step(tool="write", maximum=10000, **patch):
    return dict({"id": key(), "rid": key(), "tool": tool, "version": 1, "deps": [], "refs": [],
                 "locked": False, "allowUpload": False, "limit": maximum, "source": "platform",
                 "model": "fixture", "binding": "a"*64, "status": "ready", "outputs": []}, **patch)


def plan(*steps, budget=10000, **policy):
    defaults = dict.fromkeys(tasks.POLICIES, False)
    return {"id": key(), "version": 1, "policy": dict(defaults, budget=budget, **policy),
            "assets": [], "status": "ready", "steps": list(steps)}


def event(action, item, **patch):
    return dict({"action": action, "id": item["id"], "rid": item["rid"], "version": 1}, **patch)


def grant(p):
    return {"action": "authorize", "plan": p, "version": p["version"]}


class Store:
    def __init__(self):
        self.data = {}
        self.snapshots = {}
        self.orders = []
        self.receipts = {}
        self.code = None

    def read(self, user, tid):
        return copy.deepcopy(self.data.get((user, tid)))

    def recent(self, user):
        return [task for (u, _), task in self.data.items() if u == user]

    def versions(self, user, tid):
        return [{"version": n, "status": s["status"], "spent": s["spent"]}
                for (u, i, n), s in self.snapshots.items() if u == user and i == tid]

    def version(self, user, tid, number):
        return copy.deepcopy(self.snapshots.get((user, tid, number)))

    def write(self, user, tid, old, state, ticket):
        if ticket and self.code:
            raise tasks.TaskError("Refused", self.code, 409)
        if (self.read(user, tid) or {}) != old:
            raise tasks.TaskError("Concurrent", "AGENT_CONFLICT", 409)
        if ticket and ticket.get("action") == "approve":
            self.receipts[user, ticket["rid"]]["status"] = "completed"
        elif ticket:
            if ticket["rid"] in self.orders:
                raise tasks.TaskError("Duplicate", "AGENT_DUPLICATE", 409)
            self.orders.append(ticket["rid"])
        state = dict(state, revision=old.get("revision", 0) + 1)
        if old and old["version"] < state["version"]:
            self.snapshots[user, tid, old["version"]] = copy.deepcopy(old)
        self.data[user, tid] = copy.deepcopy(state)
        return state

    def receipt(self, user, tid, s):
        return self.receipts.get((user, s["rid"]))

    def external(self, user, tid, rid, status):
        self.receipts[user, rid] = {"rid": rid, "units": 0, "status": status}


class Transitions(unittest.TestCase):
    def setUp(self):
        self.db = Store()
        self.owner = key()
        self.a, self.b = step(), step()
        self.p = plan(self.a, self.b)
        self.tid = self.p["id"]

    def submit(self, action, s=None, **patch):
        data = event(action, s or self.a, **patch) if action != "authorize" else grant(self.p)
        return routes.transition(self.db, self.owner, self.tid, data)

    def test_concurrent_budget_late_result_bound_receipt_and_retry(self):
        self.submit("authorize")
        self.submit("begin")
        with self.assertRaisesRegex(tasks.TaskError, "在途"):
            self.submit("begin", self.b)
        self.submit("dispatch")
        self.assertRaises(tasks.TaskError, self.submit, "dispatch")
        self.assertRaises(tasks.TaskError, self.submit, "begin")
        self.submit("interrupt", status="paused")
        value = self.submit("finish", status="stopped")
        self.assertEqual(value["steps"][0]["state"], "unknown")
        self.assertEqual(tasks.available(value), 0)
        self.assertRaises(tasks.TaskError, self.submit, "receipt", units=0)
        rid = self.a["rid"]
        self.db.receipts[self.owner, rid] = {"rid": rid, "units": 237, "status": "completed"}
        paid = self.submit("receipt", units=0)
        self.assertEqual(self.submit("receipt", units=10000), paid)
        self.assertEqual(paid["spent"], 237)
        self.assertEqual(tasks.available(paid), 9763)
        self.assertEqual(len(paid["ledger"]), 1)
        self.assertEqual(self.db.orders, [rid])
        self.assertRaises(tasks.TaskError, self.submit, "complete", outputs=[attachment()])
        refs = [attachment("text")]
        done = self.submit("complete", outputs=refs)
        self.assertEqual(self.submit("complete", outputs=refs), done)
        self.assertRaises(tasks.TaskError, self.submit, "complete", outputs=[attachment("text")])
        self.p["version"] += 1
        self.a.update(status="done", outputs=refs, locked=True)
        self.b.update(limit=9500)
        newer = self.submit("authorize")
        self.assertEqual(newer["spent"], 237)
        self.assertRaises(tasks.TaskError, self.submit, "query")
        self.assertEqual(self.submit("begin", self.b, version=2)["steps"][1]["reserved"], 9500)

    def test_graph_scope_untrusted_data_and_other_user(self):
        for patch in ({"tool": "send"}, {"version": 99}, {"deps": [self.b["id"]]},
                      {"source": "own_key"}, {"rid": self.b["rid"]}, {"refs": [key()]},
                      {"model": "https://invalid.test"}, {"model": "sk-fake"}, {"locked": "yes"},
                      {"api_key": "not-valid"}, {"limit": True}, {"status": "done"}, {"limit": -1}):
            invalid = copy.deepcopy(self.p)
            invalid["steps"][0].update(patch)
            with self.subTest(patch=patch), self.assertRaises(tasks.TaskError):
                tasks.advance({}, self.tid, grant(invalid))
        media = attachment()
        self.p["assets"].append(media)
        self.a.update(refs=[media["id"]])
        self.assertRaises(tasks.TaskError, self.submit, "authorize")
        self.a["allowUpload"] = True
        task = self.submit("authorize")
        self.assertIsNone(self.db.read(key(), self.tid))
        self.assertRaises(tasks.TaskError, routes.transition, self.db, key(), self.tid, event("begin", self.a))
        self.assertNotIn("api_key", str(task))
        self.p["assets"][0]["hash"] = "1" * 64
        self.assertRaises(tasks.TaskError, self.submit, "authorize")

    def test_only_plan_and_dependent_work(self):
        for name in ("poster", "movie", "voice", "generate", "render", "song", "publish"):
            s = step(name)
            if tasks.CATALOG[name]["runner"] in tasks.LOCAL:
                s.update(limit=0, source="local", model="", binding="")
            p = plan(s, onlyPlan=True)
            self.assertRaises(tasks.TaskError, tasks.advance, {}, p["id"], grant(p))
        self.a.update(tool="brief", source="local", limit=0, model="", binding="")
        self.b.update(deps=[self.a["id"]], allowUpload=True)
        self.submit("authorize")
        self.assertRaises(tasks.TaskError, self.submit, "begin", self.b)
        self.submit("begin")
        self.submit("complete", outputs=[attachment("brief")])
        self.submit("begin", self.b)
        self.submit("finish", status="paused")
        self.assertRaises(tasks.TaskError, self.submit, "dispatch", self.b)

    def test_personal_voice_consent_is_narrow_and_cannot_be_swapped(self):
        self.a.update(tool="personalVoice", model="seed-audio-1.5", allowUpload=True)
        with self.assertRaisesRegex(tasks.TaskError, "音色授权"):
            self.submit("authorize")
        ref = "file://voice-active0001"
        self.a["voiceGrant"] = hashlib.sha256(ref.encode()).hexdigest()
        self.p["policy"]["noVoice"] = True
        with self.assertRaises(tasks.TaskError):
            self.submit("authorize")
        self.p["policy"]["noVoice"] = False
        saved = self.submit("authorize")
        self.assertNotIn(ref, str(saved))
        path = "/api/seed-audio/generations"
        payload = {"parameters": {"model": self.a["model"], "audio_urls": [ref]}}
        routes.matches(self.a, payload, path, {})
        for invalid in (["file://voice-b"], ["speaker://first"], [ref, ref], [], [7]):
            with self.subTest(invalid=invalid), self.assertRaises(tasks.TaskError):
                routes.matches(self.a, {"parameters": dict(payload["parameters"], audio_urls=invalid)}, path, {})
        self.a["voiceGrant"] = "b" * 64
        with self.assertRaisesRegex(tasks.TaskError, "授权内容"):
            self.submit("authorize")

    def test_only_known_variable_invoices_can_be_approved(self):
        self.a.update(tool="voice", model="seed-audio-1.5")
        self.submit("authorize")
        self.submit("begin")
        self.submit("dispatch")
        rid = self.a["rid"]
        self.db.receipts[self.owner, rid] = {"rid": rid, "units": 12345, "status": "approval"}
        required = self.submit("receipt")
        self.assertEqual(required["spent"], 0)
        self.assertEqual(required["steps"][0]["approval"], 12345)
        self.assertRaises(tasks.TaskError, self.submit, "approve", units=12345, budget=12345)
        self.submit("finish", status="unknown")
        self.assertRaises(tasks.TaskError, self.submit, "approve", units=50000, budget=50000)
        self.assertRaises(tasks.TaskError, self.submit, "approve", units=12345, budget=99999)
        self.submit("approve", units=12345, budget=12345)
        self.assertRaises(tasks.TaskError, self.submit, "approve", units=12345, budget=12345)
        paid = self.submit("receipt")
        self.assertEqual(paid["spent"], 12345)
        self.assertEqual(tasks.available(paid), 0)
        self.submit("interrupt", status="paused")
        self.submit("query")
        self.submit("complete", outputs=[attachment("audio")])
        self.assertEqual(self.db.orders, [rid])

    def test_reopen_cannot_rebind_an_authorized_prompt_or_input(self):
        self.submit("authorize")
        self.a.update(binding="b"*64)
        self.assertRaises(tasks.TaskError, self.submit, "authorize")
        self.p["version"] = 2
        self.submit("authorize")
        self.a.update(binding="invalid")
        self.p["version"] = 3
        self.assertRaises(tasks.TaskError, self.submit, "authorize")

    def test_followup_media_requires_exact_prior_job_tool_user_and_source(self):
        for original, tool, model, payload in (
                ("draft", "finalVideo", "seedance-2.5", {"draft_request_id": True}),
                ("movie", "continueVideo", "gemini-omni-1.1-flash", {"continue_request_id": True, "task": "extend"}),
                ("generate", "mjVariation", "midjourney-v9", {"mj_parent_request_id": True, "mj_action": "variation", "count": 4, "mj_index": 1}),
                ("generate", "mjVariation", "midjourney-v8.2", {"mj_parent_request_id": True, "mj_action": "variation", "count": 4, "mj_index": 2})):
            parent = step(original, model=model, state="done")
            child = step(tool, model=model, allowUpload=True, deps=[parent["id"]])
            path = "/api/apimart-images/generations" if tool == "mjVariation" else "/api/video/generations"
            fields = {k: parent["rid"] if v is True else v for k, v in payload.items()}
            body = dict(fields, platform_model=model) if tool == "mjVariation" else {"parameters": dict(fields, model=model)}
            routes.matches(child, body, path, {}, plan(parent, child))
            for patch in ({"rid": key()}, {"id": key()}, {"model": "another"}, {"source": "own_key"}, {"state": "ready"}, {"tool": "write"}):
                with self.subTest(tool=tool, patch=patch), self.assertRaises(tasks.TaskError):
                    routes.matches(child, body, path, {}, plan(dict(parent, **patch), child))
            with self.assertRaises(tasks.TaskError):
                routes.matches(dict(child, allowUpload=False), body, path, {}, plan(parent, child))

    def test_video_extension_edit_and_region_cannot_reuse_other_grants(self):
        path = "/api/video/generations"
        edit = step("videoEdit", allowUpload=True)
        request = {"parameters": {"model": "fixture", "omni_reference_task_type": "edit"}, "references": [{"receipt": "example"}]}
        routes.matches(edit, request, path, {})
        for patch in ({"task": "extend", "omni_reference_task_type": "extend"}, {"tools": [{"type": "web_search"}]},
                      {"draft": True}, {"draft_request_id": key()}, {"continue_request_id": key()}, {"link_url": "extra"}):
            with self.subTest(patch=patch), self.assertRaises(tasks.TaskError):
                routes.matches(edit, dict(request, parameters=dict(request["parameters"], **patch)), path, {})
        region = step("inpaint", model="grok-imagine-2.0-ext", allowUpload=True)
        path = "/api/apimart-images/generations"
        body = dict(platform_model=region["model"], operation="region_edit", segment_receipt="example", selection_regions=[{}])
        routes.matches(region, body, path, {})
        for patch in ({"segment_receipt": ""}, {"operation": ""}, {"mask_storage_path": "mask"}, {"reference_storage_paths": ["new"]}):
            with self.assertRaises(tasks.TaskError):
                routes.matches(region, dict(body, **patch), path, {})
        with self.assertRaises(tasks.TaskError):
            routes.matches(dict(region, tool="reference"), body, path, {})

    def test_writing_tools_cannot_broaden_upload_search_or_edit_scope(self):
        allowed = step("pptOutline", allowUpload=True)
        ppt = "/api/ppt/"
        routes.matches(allowed, {"model": "fixture", "topic": "整理提纲"}, ppt + "outline", {})
        for route, cfg in (("chat", {}), ("generate", {}), ("outline", {"topic": "先联网搜索"}),
                           ("outline", {"history": [{"message": "unrelated"}]}),
                           ("outline", {"original_edit": {"page_id": "s1"}}),
                           ("outline", {"template_source": {"name": "other"}})):
            with self.subTest(route=route, cfg=cfg), self.assertRaises(tasks.TaskError):
                routes.matches(allowed, {"model": "fixture", **cfg}, ppt + route, {})
        canvas = step("canvasPrompt", model="gpt-6.3-astra", allowUpload=True)
        routes.matches(canvas, {"text": "柔光"}, "/api/canvas-ai/prompt", {})
        for cfg in ({"text": "请搜索无关内容"}, {"image": "not granted"}, {"model": "wrong"}):
            with self.assertRaises(tasks.TaskError):
                routes.matches(canvas, cfg, "/api/canvas-ai/prompt", {})
        for tool in ("canvasStory", "pptEdit", "pptRevise", "pptMotion"):
            p = plan(step(tool, maximum=0, source="own_key"), allowCustom=True)
            with self.assertRaises(tasks.TaskError):
                tasks.advance({}, p["id"], grant(p))

    def test_service_cannot_upgrade_permissions(self):
        def refused(tool, path, extra, allow=True):
            item = step(tool, allowUpload=allow)
            data = {"model": "fixture", "request_id": item["rid"], "allow_stop": True,
                    "persistent_budget": "1", "parameters": {"model": "fixture"}, **extra}
            self.assertRaises(tasks.TaskError, routes.matches, item, data, "/api/"+path, {})
        refused("write", "chat/messages", {"web_search": "reference"})
        refused("write", "chat/messages", {"images": ["not approved"]})
        refused("search", "chat/messages", {"web_search": "answer"})
        refused("write", "chat/messages", {"platform_model": "fixture", "model": "unexpected"})
        refused("ends", "video/generations", {"references": [{"role": "last_frame"}]})
        refused("song", "music/operations/inspo", {})
        refused("generate", "generate", {"platform_model": "fixture", "reference_storage_paths": ["other"]})
        refused("voice", "seed-audio/generations", {"parameters": {"model":"fixture", "audio_urls":["file://unselected"]}})
        refused("song", "music/generations", {"parameters": {"model":"different"}})
        refused("generate", "generate", {"platform_model": "fixture", "mask_storage_path": "private"}, False)

    def test_optimistic_retry_never_repeats_dispatch(self):
        self.submit("authorize")
        self.submit("begin")
        old = self.db.read(self.owner, self.tid)
        self.submit("dispatch")
        original = self.db.read
        old_read = Mock(side_effect=[old, original(self.owner, self.tid), original(self.owner, self.tid)])
        self.db.read = old_read
        self.assertRaises(tasks.TaskError, self.submit, "dispatch")
        self.assertEqual(len(self.db.orders), 1)

    def test_failed_receipt_cannot_be_overwritten(self):
        self.submit("authorize")
        self.submit("begin")
        self.submit("dispatch")
        rid = self.a["rid"]
        self.db.receipts[self.owner, rid] = {"rid": rid, "units": 0, "status": "failed"}
        self.submit("receipt")
        self.db.receipts[self.owner, rid]["status"] = "completed"
        self.assertEqual(self.submit("receipt")["steps"][0]["state"], "failed")
        self.assertRaises(tasks.TaskError, self.submit, "complete", outputs=[attachment("text")])
        self.assertRaises(tasks.TaskError, self.submit, "begin")


class AgentAPI(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        app = Flask(__name__)
        app.testing = True
        app.config["AGENT_TEST_STORE"] = self.store
        self.user = SimpleNamespace(id=key())
        self.gateway = Mock()
        self.handler = Mock(return_value={"status": "ok"})
        self.server = SimpleNamespace(app=app, ALLOWED_ORIGINS=[], ProviderError=ValueError,
            require_authenticated_user=Mock(side_effect=lambda: self.user), enforce_rate_limit=Mock(),
            is_supabase_configured=lambda: True, SupabaseGateway=lambda: self.gateway,
            optional_authenticated_user=Mock(side_effect=lambda **kwargs: self.user), SupabaseError=RuntimeError)
        generation_queue.install(self.server)
        routes.install(self.server)
        self.api = "/api/chat/messages"
        app.add_url_rule(self.api, "chat", lambda: jsonify(self.handler()), methods=["POST"])
        app.add_url_rule("/api/chat/custom", "own", lambda: jsonify(self.handler()), methods=["POST"])
        self.client = app.test_client()
        self.s = step()
        self.p = plan(self.s)
        self.path = "/api/agent/tasks/" + self.p["id"]
        self.headers = {"X-PosterFlow-Agent": self.p["id"], "X-Agent-Step": self.s["id"], "X-Agent-Version": "1"}
        self.body = dict(request_id=self.s["rid"], model="fixture", persistent_budget="1", allow_stop=True)
        self.gateway.rpc.return_value = {"state": "running", "ticket": key()}

    def begin(self):
        response = self.client.post(self.path, json=grant(self.p))
        self.assertEqual(response.status_code, 200, response.json)
        self.assertIn("no-store", response.headers["Cache-Control"])
        self.assertEqual(self.client.post(self.path, json=event("begin", self.s)).status_code, 200)

    def send(self, **changes):
        return self.client.post(self.api, headers=self.headers, json=dict(self.body, **changes))

    def test_queue_before_ticket_scope_and_auth(self):
        self.begin()
        self.assertEqual(self.client.post(self.path, json=event("dispatch", self.s)).status_code, 400)
        self.assertEqual(self.client.get(self.path, headers={"Origin": "https://invalid.test"}).status_code, 403)
        self.gateway.rpc.return_value = {"state": "waiting", "ticket": key(), "ahead": 1}
        self.assertEqual(self.send().status_code, 429)
        self.assertEqual(self.store.orders, [])
        self.gateway.rpc.return_value = {"state": "running", "ticket": key()}
        for patch in ({"persistent_budget": "1.0001"}, {"persistent_budget": "NaN"}, {"allow_stop": False},
                      {"model": "other"}, {"auto_continue": True}, {"images": ["unselected"]}, {"request_id": key()}):
            with self.subTest(patch=patch):
                self.assertGreaterEqual(self.send(**patch).status_code, 400)
        self.handler.assert_not_called()
        self.assertEqual(self.send().status_code, 200)
        self.assertEqual(self.send().status_code, 409)
        self.handler.assert_called_once()
        self.assertEqual(self.store.orders, [self.s["rid"]])
        self.user = SimpleNamespace(id=key())
        self.assertEqual(self.client.get(self.path).status_code, 404)
        self.assertEqual(self.client.get("/api/agent/tasks").json["tasks"], [])
        self.assertEqual(self.send().status_code, 404)

    def test_versions_are_immutable_owner_only_and_have_no_dispatch(self):
        self.begin()
        self.client.post(self.path, json=event("interrupt", self.s, status="paused"))
        previous = self.client.get(self.path).json["task"]
        versions = self.path + "/versions"
        self.assertEqual(self.client.get(versions).json["versions"], [])
        self.assertEqual(self.client.post(self.path, json=grant(dict(self.p, version=2))).status_code, 200)
        self.assertEqual(self.client.get(versions).json["versions"][0]["version"], 1)
        self.assertEqual(self.client.get(versions + "/1").json["task"], previous)
        self.assertEqual(self.client.post(versions + "/1", json=event("dispatch", self.s)).status_code, 405)
        self.assertEqual(self.send().status_code, 409)
        self.handler.assert_not_called()
        self.user = SimpleNamespace(id=key())
        self.assertEqual(self.client.get(versions).json["versions"], [])
        self.assertEqual(self.client.get(versions + "/1").status_code, 404)

    def test_paused_insufficient_and_expired_before_host(self):
        self.begin()
        for code in ("AGENT_BALANCE", "AGENT_PAUSED"):
            self.store.code = code
            self.assertEqual(self.send().json["code"], code)
        self.server.require_authenticated_user.side_effect = tasks.TaskError("expired", "AUTH_REQUIRED", 401)
        self.assertEqual(self.send().status_code, 401)
        self.handler.assert_not_called()
        self.assertEqual(self.store.orders, [])

    def test_external_uses_no_platform_credit(self):
        self.p["policy"]["allowCustom"] = True
        self.s.update(source="own_key", limit=0)
        self.begin()
        response = self.client.post("/api/chat/custom", headers=self.headers,
            json={"request_id": self.s["rid"], "model": "fixture", "billing_mode": "own_key"})
        self.assertEqual(response.status_code, 200)
        receipt = self.client.post(self.path, json=event("receipt", self.s)).json["task"]
        self.assertEqual(receipt["spent"], 0)
        self.assertEqual(receipt["ledger"][0]["status"], "completed")
        self.gateway.rpc.assert_not_called()


if __name__ == "__main__":
    unittest.main()
