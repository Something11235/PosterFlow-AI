"""Local transport and ledger doubles. No billed API calls."""
import json
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask

from backend import chat_routes as chat, token_meter as guard, chat_search, spatial_projects as spatial
from tests.spatial_samples import GAME, HTML, SCENE, SCENE_PAGE, THREE


def grant(available="10", held="0.05"):
    return {"rates": {spatial.MODEL: {"input": 24, "output": 120}}, "held": held, "available": available}


class BudgetTests(unittest.TestCase):
    def setUp(self):
        self.rpc = self.enterContext(patch.object(guard, "SupabaseGateway")).return_value.rpc
        self.meter = guard.TokenMeter("ai_chat", "user", "request", grant())
        self.body = {"messages": [{"role": "user", "content": "hi"}], "max_completion_tokens": 16000}

    def test_legacy_and_low_balance(self):
        original = guard.TokenMeter("ai_chat", "user", "request", None)
        self.assertIs(original.start(spatial.MODEL, self.body), self.body)
        for field in ("max_completion_tokens", "max_tokens", "max_output_tokens"):
            meter = guard.TokenMeter("ppt", "user", "request", grant("0.02", "0.02"))
            limited = meter.start(spatial.MODEL, {field: 16000, "messages": self.body["messages"]})
            self.assertTrue(meter.limited)
            self.assertTrue(0 < limited[field] < 200)
            self.assertEqual(self.body["max_completion_tokens"], 16000)
        self.rpc.assert_not_called()

    def test_ppt_and_tavern_stop_at_affordable_output_even_if_relay_keeps_sending(self):
        for scope, model, field, maximum in (
            ("ppt", spatial.MODEL, "max_completion_tokens", 128000),
            ("ppt", "deepseek-v4.1-flash", "max_tokens", 393216),
            ("tavern", "deepseek-v4.1-flash", "max_tokens", 393216),
        ):
            with self.subTest(scope=scope, model=model):
                budget = grant("0.0012", "0.0012")
                budget["rates"][model] = budget["rates"][spatial.MODEL]
                meter = guard.TokenMeter(scope, "user", "request", budget)
                limited = meter.start(model, {field: maximum}, input_tokens=0)
                self.assertEqual(limited[field], 10)
                with self.assertRaises(guard.BudgetExhausted) as stopped:
                    list(meter.watch(piece for piece in ("hi", " one" * 100)))
                self.assertIsNone(stopped.exception.usage)
        self.rpc.assert_not_called()

    def test_low_balance_closes_relay_that_ignores_cap_but_does_not_bill_estimates(self):
        meter = guard.TokenMeter("ai_chat", "user", "request", grant("0.0012", "0.0012"))
        limit = meter.start(spatial.MODEL, self.body, input_tokens=0)["max_completion_tokens"]
        self.assertEqual(limit, 10)
        closed = []
        def relay():
            try:
                yield " cat" * limit
                yield " cat"
                self.fail("the relay kept running")
            finally:
                closed.append(True)
        stream = meter.watch(relay())
        self.assertEqual(next(stream), " cat" * limit)
        with self.assertRaises(guard.BudgetExhausted) as stop:
            next(stream)
        self.assertIsNone(stop.exception.usage)
        self.assertEqual(closed, [True])
        self.rpc.assert_not_called()

    def test_concurrent_spend_stops_transport_and_does_not_invent_usage(self):
        self.rpc.return_value = {"held": ".051", "available": ".051"}
        self.meter.start(spatial.MODEL, self.body)
        closed = []

        def stream():
            try:
                yield "text"
                yield "字" * 1000
                self.fail("An unaffordable stream was allowed to continue")
            finally:
                closed.append(True)

        work = self.meter.watch(stream())
        self.assertEqual(next(work), "text")
        with self.assertRaises(guard.BudgetExhausted) as exc:
            next(work)
        self.assertIsNone(exc.exception.usage)
        self.assertTrue(closed)
        self.assertEqual(self.rpc.call_args.args[0], "extend_text_budget")
        args = self.rpc.call_args.args[1]
        self.assertEqual((args["p_user_id"], args["p_request_id"]), ("user", "request"))
        self.assertGreater(float(args["p_target"]), .1)

    def test_fragmented_hidden_reasoning_and_no_per_token_rpc(self):
        self.meter.start(spatial.MODEL, self.body)
        self.rpc.return_value = {"held": "0.3", "available": "10"}
        for _ in range(1500):
            self.meter.observe_reasoning("x")
        self.rpc.assert_called_once()
        self.assertIsNone(self.rpc.call_args.args[1]["p_source"])
        self.assertNotIn("xxx", str(self.rpc.call_args))

    def test_corrupt_result_and_no_remaining_input_funds(self):
        self.rpc.return_value = {}
        body = {"max_tokens": 200, "messages": [{"content": "茶" * 6000}]}
        with self.assertRaises(guard.BudgetUnavailable):
            self.meter.start(spatial.MODEL, body)
        self.rpc.return_value = {"held": "0.06", "available": "0.06"}
        with self.assertRaises(guard.BudgetExhausted):
            self.meter.start(spatial.MODEL, body)

    def test_responses_usage_and_reasoning(self):
        def reader(value):
            return chat_search.read_response(value, chat.models.ppt_usage)

        response = {"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"},
                    "usage": {"input_tokens": 110, "output_tokens": 10, "total_tokens": 120}}
        events = [json.dumps({"type": "response.reasoning_text.delta", "delta": "private"}),
                  json.dumps({"type": "response.incomplete", "response": response})]
        meter = Mock()
        stream = chat_search.stream_result(events, reader, meter)
        self.assertIsNone(next(stream))
        with self.assertRaises(StopIteration) as done:
            next(stream)
        self.assertEqual(done.exception.value["usage"]["total_tokens"], 120)
        self.assertEqual(done.exception.value["finish_reason"], "length")
        meter.observe_reasoning.assert_called_once_with("private")


class SourceCheckpointTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        server = SimpleNamespace(ALLOWED_ORIGINS=[], ProviderError=type("ProviderError", (Exception,), {}),
                                 require_authenticated_user=lambda: SimpleNamespace(id="owner"), enforce_rate_limit=Mock())
        app.register_blueprint(chat.create_chat_blueprint(server))
        self.client = app.test_client()
        self.enterContext(patch.object(chat.models, "model_settings", return_value=("example", "test")))
        self.rpc = self.enterContext(patch.object(chat, "rpc"))
        self.ledger = self.enterContext(patch.object(guard, "SupabaseGateway")).return_value.rpc
        self.ledger.return_value = {"held": "1", "available": "10"}
        self.provider = self.enterContext(patch.object(chat.models, "provider_reply"))

    def send(self, studio, generate, budget=None, streaming=True):
        self.provider.side_effect = generate
        self.rpc.side_effect = [{"leader": True, "meter": budget or grant()}, {"request": {"status": "failed"}}]
        payload = {"request_id": str(uuid.uuid4()), "model": spatial.MODEL,
                   "messages": [{"role": "user", "content": "制作小岛"}]}
        if studio:
            payload["studio"] = studio
        response = self.client.post("/api/chat/messages", json=payload,
                                    headers={"Accept": "application/x-ndjson"} if streaming else {})
        self.assertEqual(response.status_code, 200)
        records = [json.loads(line) for line in response.data.splitlines() if line]
        self.assertEqual(self.rpc.call_args.args[0], "finish")
        return records, self.rpc.call_args.args[1]

    def test_full_chat_budget_does_not_charge_for_unused_search_or_framing_reserve(self):
        usage = {"status": "confirmed", "input_tokens": 241691, "output_tokens": 1, "total_tokens": 241692}

        def answer(*args, **kwargs):
            yield "OK"
            return {"content": "OK", "usage": usage, "sources": []}

        self.provider.side_effect = answer
        self.rpc.side_effect = [{"leader": True, "meter": grant("6", "6")},
                                {"request": {"status": "succeeded"}}]
        payload = {"request_id": str(uuid.uuid4()), "model": spatial.MODEL, "web_search": "auto",
                   "messages": [{"role": "user", "content": "cat"}]}
        _, initial = chat.prepare(payload)
        payload["messages"][0]["content"] += " cat" * (250000 - initial)
        response = self.client.post("/api/chat/messages", json=payload)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.rpc.call_args_list[0].args[1]["p_input_bound"], 250000)
        # 6 credits cover 250k input tokens; output costs 5x input.
        self.assertEqual(self.provider.call_args.args[2]["max_output_tokens"], (128 + 8192) // 5)
        self.assertEqual(self.rpc.call_args.args[1]["p_usage"], usage)
        self.assertIsNone(self.rpc.call_args.args[1]["p_error_code"])

        payload["messages"][0]["content"] += " cat"
        self.assertEqual(self.client.post("/api/chat/messages", json=payload).status_code, 400)
        self.provider.assert_called_once()
        self.assertEqual(self.rpc.call_count, 2)

    def test_image_context_headroom_does_not_block_a_low_balance(self):
        usage = {"status": "confirmed", "input_tokens": 900, "output_tokens": 1, "total_tokens": 901}

        def answer(*args, **kwargs):
            yield "OK"
            return {"content": "OK", "usage": usage, "sources": []}

        self.provider.side_effect = answer
        self.rpc.side_effect = [{"leader": True, "meter": grant("0.05", "0.05")},
                                {"request": {"status": "succeeded"}}]
        payload = {"request_id": str(uuid.uuid4()), "model": spatial.MODEL, "images": ["jpeg"],
                   "messages": [{"role": "user", "content": "看图"}]}
        with patch.object(chat, "prepare_jpeg", return_value="data:image/jpeg;base64,AA=="):
            response = self.client.post("/api/chat/messages", json=payload)
        self.assertEqual(response.status_code, 200)
        bound = self.rpc.call_args_list[0].args[1]["p_input_bound"]
        self.assertGreater(bound, chat.VISION_BOUND)
        expected = bound - chat.SYSTEM_RESERVE - chat.VISION_BOUND + guard.IMAGE_TOKEN_ESTIMATE
        self.assertEqual(self.provider.call_args.args[2]["max_completion_tokens"], (50000 - expected * 24) // 120)
        self.assertEqual(self.rpc.call_args.args[1]["p_usage"], usage)

    def test_preview_batches_public_code_and_flushes_once_without_ledger_writes(self):
        parts = ["<html>", "<body>", "<script>", "start();", "</script></body></html>"]

        def generate(*args, **kwargs):
            for index, part in enumerate(parts):
                now.return_value = 100 + index * 0.15
                yield part
            return {"content": "".join(parts), "usage": {"status": "confirmed"}}

        with patch.object(chat.time, "monotonic", return_value=100) as now:
            records, finish = self.send({"kind": "game", "format": "html"}, generate, grant("20", "20"))
        self.assertEqual([r["text"] for r in records if r["type"] == "studio_delta"],
                         [parts[0], "".join(parts[1:4]), parts[4]])
        self.assertTrue(all(r["text"] == "." for r in records if r["type"] == "delta"))
        self.assertFalse(any(r["type"] == "checkpoint" for r in records))
        self.ledger.assert_not_called()
        self.assertEqual(json.loads(finish["p_result"]["reply"])["project"]["html"], "".join(parts))
        self.assertEqual([c.args[0] for c in self.rpc.call_args_list], ["begin", "finish"])

    def test_preview_skips_non_source_and_unrelated_workflows(self):
        def generate(*args, **kwargs):
            yield "internal status"
            return {"content": HTML["html"], "usage": {"status": "confirmed"}}

        for options, streaming in [({"kind": "game", "format": "html"}, True),
                                   ({"kind": "game", "format": "html"}, False), (None, True)]:
            rows, _ = self.send(options, generate, streaming=streaming)
            self.assertFalse(any(row.get("type") == "studio_delta" for row in rows))
            if options:
                self.assertNotIn("internal status", json.dumps(rows))

    def test_preview_preserves_structured_demos_and_patch_encoding(self):
        for doc, source in [
            ({"kind": "game"}, spatial.dumps({"title": "游戏", **GAME})),
            ({"kind": "3d"}, spatial.dumps({"title": "造型", **SCENE})),
            ({"kind": "game", "format": "html", "repair": True, "base": HTML},
             spatial.dumps({"edits": [{"before": "score=0", "after": "score=1;\nplay()"}]})),
        ]:
            def generate(*args, **kwargs):
                yield from source
                return {"content": source, "usage": {"status": "confirmed"}}

            rows, _ = self.send(doc, generate)
            self.assertEqual("".join(r["text"] for r in rows if r["type"] == "studio_delta"), source)

    def test_preview_resumes_only_after_the_checkpoint_and_suppresses_replayed_bytes(self):
        from tests.test_game_files import NEW, PART, REST

        for replay in ("", PART[-30:], PART):
            def generate(*args, **kwargs):
                yield replay[:6]
                yield replay[6:]
                yield REST[:1]
                yield REST[1:]
                return {"content": replay + REST, "usage": {"status": "confirmed"}}

            rows, finish = self.send(dict(NEW, continuation=PART), generate)
            self.assertEqual("".join(r["text"] for r in rows if r["type"] == "studio_delta"), REST)
            self.assertIsNone(finish["p_error_code"])

    def test_scene_checkpoint_edits_are_never_saved_as_appended_source(self):
        prefix = "// 标题：小岛\nconst island = new THREE.Group();\nscene.add(island"
        options = {"kind": "3d", "format": "three", "continuation": prefix}
        source = spatial.dumps({"edits": [{"before": "scene.add(island",
            "after": "scene.add(island);\n//" + "x" * 18000 + "\n// END_SCENE"}]})
        for complete in (True, False):
            def generate(*args, **kwargs):
                yield source[:-5]
                if not complete:
                    raise chat.models.TavernError("TAVERN_MODEL_TIMEOUT", "timeout", 504)
                yield source[-5:]
                return {"content": source, "usage": {"status": "confirmed"}}

            records, finish = self.send(options, generate, grant("20", "20"))
            self.assertFalse(any(r.get("type") in ("checkpoint", "studio_delta") for r in records))
            self.assertNotIn("checkpoint_source", finish["p_usage"] or {})
            if complete:
                code = json.loads(finish["p_result"]["reply"])["project"]["code"]
                self.assertTrue(code.startswith(prefix + ");"))
            else:
                self.assertIsNone(finish["p_result"])
                self.assertEqual(finish["p_error_code"], "AI_CHAT_TIMEOUT")
        self.ledger.assert_not_called()

    def test_timeout_saves_stream_and_continuation_finishes_both_formats(self):
        for kind, base, field, suffix in [("game", HTML, "html", ""), ("3d", SCENE_PAGE, "html", ""),
                                          ("3d", THREE, "code", "\n// END_SCENE")]:
            options = {"kind": kind, "format": base["mode"]}
            head = base[field][:-15] + " " * 17000
            tail = base[field][-15:] + suffix

            def timeout(*args, **kwargs):
                yield head
                yield " "
                raise chat.models.TavernError("TAVERN_MODEL_TIMEOUT", "timeout", 504)

            records, finish = self.send(options, timeout)
            self.assertTrue(any(r.get("source") == head for r in records))
            fragments = [r["text"] for r in records if r["type"] == "studio_delta"]
            self.assertEqual("".join(fragments), head + " ")
            self.assertLessEqual(max(map(len, fragments)), 4096)
            self.assertTrue(any(call.args[1]["p_source"] == head for call in self.ledger.call_args_list))
            self.assertEqual(finish["p_error_code"], "AI_CHAT_TIMEOUT")
            self.assertEqual(finish["p_usage"], {"checkpoint_source": head + " "})
            self.assertIsNone(finish["p_result"])

            def resume(_endpoint, _key, body, *_args, **kwargs):
                self.assertTrue(body["messages"][0]["content"].endswith(head + " "))
                yield tail
                return {"content": tail, "usage": {"status": "confirmed"}}

            records, finish = self.send({**options, "continuation": head + " "}, resume)
            self.assertIsNone(finish["p_error_code"])
            project = json.loads(finish["p_result"]["reply"])["project"]
            self.assertEqual(project[field], head + " " + base[field][-15:])

    def test_multifile_stream_recovers_after_entry_and_freezes_the_other_files(self):
        from tests.test_game_files import GAME, NEW, PART, REST, TARGET

        def interrupted(*args, **kwargs):
            yield PART
            raise chat.models.TavernError("TAVERN_MODEL_TIMEOUT", "timeout", 504)

        records, finish = self.send(NEW, interrupted)
        self.assertIn(PART, [record.get("source") for record in records])
        self.assertEqual(finish["p_usage"], {"checkpoint_source": PART})
        self.assertIsNone(finish["p_result"])

        def resume(_endpoint, _key, body, *_args, **kwargs):
            self.assertTrue(body["messages"][0]["content"].endswith(PART))
            yield REST
            return {"content": REST, "usage": {"status": "confirmed"}}

        _, finish = self.send(dict(NEW, continuation=PART), resume)
        self.assertEqual(json.loads(finish["p_result"]["reply"])["project"], GAME)

        def bad_scope(*args, **kwargs):
            text = "<<<FILE main.js>>>\nstart(9);\n<<<END>>>"
            yield text
            return {"content": text, "usage": {"status": "confirmed"}}

        _, finish = self.send(TARGET, bad_scope)
        self.assertEqual(finish["p_error_code"], "AI_CHAT_RESULT_INVALID")
        self.assertIsNone(finish["p_result"])
        self.assertNotIn("checkpoint_source", finish["p_usage"] or {})

    def test_cutoff_returns_exact_counters_only_alongside_draft(self):
        usage = {"status": "confirmed", "input_tokens": 800, "output_tokens": 100, "total_tokens": 900}

        def cutoff(*args, **kwargs):
            yield "<html><body>"
            return {"content": "<html><body>", "usage": usage, "finish_reason": "length"}

        for budget, code in [(grant("0.05"), "AI_CHAT_BALANCE_EXHAUSTED"), (grant("25"), "AI_CHAT_OUTPUT_LIMIT")]:
            _, finish = self.send({"kind": "game", "format": "html"}, cutoff, budget)
            self.assertEqual(finish["p_error_code"], code)
            self.assertEqual(finish["p_usage"], {**usage, "checkpoint_source": "<html><body>"})
            self.assertIsNone(finish["p_result"])
        _, finish = self.send(None, cutoff, grant("0.05"), streaming=False)
        self.assertEqual(finish["p_result"], {"reply": "<html><body>", "balance_exhausted": True})
        self.assertEqual(finish["p_usage"], usage)

    def test_structured_demo_resumes_only_incomplete_json(self):
        for kind, project, data in [("game", GAME, GAME),
                                    ("3d", SCENE, {"world": "harbor", "light": 1, "objects": [0]})]:
            doc = json.dumps({"title": "灯塔", **data}, ensure_ascii=False)
            options = {"kind": kind, "base": project}
            prefix = doc[:-3]
            self.assertIsNone(spatial.checkpoint_source(doc, options))
            self.assertEqual(spatial.checkpoint_source(prefix, options), prefix)
            continuation = {**options, "continuation": prefix}
            self.assertTrue(spatial.brief(continuation).endswith(prefix))
            self.assertEqual(spatial.result(doc[-3:], continuation), spatial.result(doc, options))

    def test_invalid_continuation_and_repair_cannot_publish_fragments(self):
        for opts in [{"kind": "game"}, {"kind": "3d", "format": "three"},
                     {"kind": "game", "format": "html", "base": HTML, "repair": True}]:
            with self.assertRaises(ValueError):
                spatial.brief({**opts, "continuation": "<html>"})
        for invalid in ["", "{}", HTML["html"], "<html>" + "a" * spatial.CHECKPOINT_BYTES]:
            with self.assertRaises(ValueError):
                spatial.brief({"kind": "game", "format": "html", "continuation": invalid})

        def interrupted(*args, **kwargs):
            yield "<html>" + "a" * 6400
            raise chat.models.TavernError("TAVERN_RESULT_UNKNOWN", "interrupted", 502)

        records, finish = self.send({"kind": "game", "format": "html", "base": HTML, "repair": True}, interrupted)
        self.assertNotIn("<html>", str(records))
        self.assertIsNone(finish["p_usage"])
