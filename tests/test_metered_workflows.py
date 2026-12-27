"""Metered platform requests with a synthetic ledger and no external traffic."""
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask

from backend import canvas_ai as canvas, ppt_routes as ppt, tavern_platform as platform, tavern_routes as transport
from backend import token_meter
from backend.tavern_stream import map_deltas
from backend.token_meter import BudgetExhausted


RID = "17d6b51f-2243-4624-9177-68086fb47ef0"
USAGE = transport.normalize_usage({"prompt_tokens": 80, "completion_tokens": 9})
METER = {"balance": "0.0100"}
STREAM = {"Accept": "application/x-ndjson"}


class MeteredWorkflows(unittest.TestCase):
    def setUp(self):
        server = SimpleNamespace(ALLOWED_ORIGINS=[], ProviderError=RuntimeError,
                                 require_authenticated_user=lambda: SimpleNamespace(id="owner"),
                                 enforce_rate_limit=Mock())
        app = Flask(__name__)
        app.register_blueprint(transport.create_tavern_blueprint(server))
        app.register_blueprint(canvas.create_canvas_ai_blueprint(server))
        app.register_blueprint(ppt.create_ppt_blueprint(server))
        self.client = app.test_client()
        self.enterContext(patch.dict("os.environ", {
            "PLATFORM_PPT_API_KEY": "test", "PLATFORM_TAVERN_ENABLED": "true", "PLATFORM_TAVERN_API_KEY": "test",
        }, clear=True))
        self.enterContext(patch.object(canvas, "is_supabase_configured", return_value=False))
        self.deltas = []

        def limit(_model, body, *, input_tokens=None):
            key = next(k for k in ("max_tokens", "max_completion_tokens", "max_output_tokens") if k in body)
            return {**body, key: 73}

        def record(fragment):
            self.deltas.append(fragment)
            yield fragment

        self.meter = Mock(limited=True)
        self.meter.start.side_effect = limit
        self.meter.watch.side_effect = lambda work: map_deltas(work, record)
        self.meters = {module: self.enterContext(patch.object(module, "TokenMeter", return_value=self.meter))
                       for module in (canvas, ppt, platform)}

    def ledger(self, module):
        def write(name, params):
            if name.startswith("begin_"):
                return {"leader": True, "request": {"request_id": RID}, "meter": METER}
            return {"request": {"status": "failed" if params["p_error_code"] else "succeeded",
                                "error_code": params["p_error_code"], **(params["p_result"] or {})}}

        return self.enterContext(patch.object(module, "rpc", side_effect=write))

    def tavern_ledger(self):
        self.enterContext(patch.object(platform, "is_supabase_configured", return_value=True))
        store = self.enterContext(patch.object(platform, "TavernStore")).return_value
        store.ready.return_value = True
        row = {"request_id": RID, "status": "reserved", "billing_status": "held", "reserved_credits": 0}
        store.begin.return_value = {"leader": True, "request": row, "meter": METER}
        store.apply.return_value = {"request": {**row, "billing_status": "settled", "charged_credits": "0.0007"}}
        return store

    def tavern_post(self, kind="chat"):
        return self.client.post("/api/tavern/chat", headers=STREAM, json={
            "request_id": RID, "kind": kind, "messages": [{"role": "user", "content": "你好"}],
        })

    def real_tavern_meter(self, store, held, available):
        self.meters[platform].side_effect = token_meter.TokenMeter
        store.begin.return_value["meter"] = {
            "rates": {transport.DEFAULT_MODEL: {"input": 6, "output": 24}}, "held": held, "available": available,
        }
        return self.enterContext(patch.object(token_meter, "SupabaseGateway")).return_value.rpc

    def wire(self, reason="stop", reasoning="private", events=None):
        connection = Mock()
        response = connection.getresponse.return_value
        response.status = 200
        response.getheader.return_value = "text/event-stream"
        response.isclosed.return_value = False
        events = events or [
            {"choices": [{"delta": {"content": "开头"}}]},
            {"choices": [{"delta": {"reasoning_content": reasoning}}]},
            {"choices": [{"delta": {"content": "结尾"}, "finish_reason": reason}]},
            {"choices": [], "usage": {"prompt_tokens": 80, "completion_tokens": 9}},
        ]
        response.read1.side_effect = [("data: " + json.dumps(e) + "\n\n").encode() for e in events]
        self.enterContext(patch.object(transport, "resolve_public_host", return_value=["8.8.8.8"]))
        self.enterContext(patch.object(transport, "PinnedConnection", return_value=connection))
        return connection

    def test_tavern_selected_claude_is_used_for_chat_summary_and_field_assist(self):
        model = "claude-opus-5-6"
        raw = {"input_tokens": 20, "cache_read_input_tokens": 10, "cache_creation_input_tokens": 8,
               "cache_creation": {"ephemeral_5m_input_tokens": 5, "ephemeral_1h_input_tokens": 3}}
        events = [{"type": "message_start", "message": {"usage": raw}},
                  {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": "晚安"}},
                  {"type": "content_block_stop", "index": 0},
                  {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 2}}]
        store = self.tavern_ledger()
        for kind in ("chat", "summary", "assist"):
            with self.subTest(kind=kind):
                connection = self.wire(events=events)
                store.reset_mock()
                r = self.client.post("/api/tavern/chat", json={"request_id": RID, "model": model,
                    "kind": kind, "messages": [{"role": "system", "content": "写作助手"},
                                               {"role": "user", "content": "向读者道晚安"}]})
                self.assertEqual((r.status_code, r.json.get("content")), (200, "晚安"))
                self.assertEqual(connection.request.call_args.args, ("POST", "/v1/messages"))
                self.assertEqual(json.loads(connection.request.call_args.kwargs["body"])["model"], model)
                self.assertEqual(store.begin.call_args.args[3]["model"], model)
                self.assertEqual(store.begin.call_args.kwargs["input_tokens"],
                                 self.meter.start.call_args.kwargs["input_tokens"])
                store.apply.assert_called_once()
                bill = store.apply.call_args.args[3]
                self.assertEqual((bill["input_tokens"], bill["cache_write_1h_tokens"], bill["total_tokens"]),
                                 (38, 3, 40))

    def test_tavern_summary_streams_privately_and_meters_hidden_reasoning(self):
        store, connection = self.tavern_ledger(), self.wire()
        response = self.tavern_post("summary")
        self.assertEqual(response.json["content"], "开头结尾")
        self.assertFalse(response.json["streaming"])
        self.assertNotIn(b"private", response.data)
        self.assertEqual(self.deltas, ["开头", "结尾"])
        self.meter.observe_reasoning.assert_called_once_with("private")
        self.meters[platform].assert_called_once_with("tavern", "owner", RID, METER)
        body = json.loads(connection.request.call_args.kwargs["body"])
        self.assertEqual((body["stream"], body["max_tokens"]), (True, 73))
        self.assertEqual(store.begin.call_args.args[3]["max_tokens"], 1024)
        store.apply.assert_called_once_with("owner", RID, "completed", USAGE, "开头结尾")

    def test_tavern_interruption_closes_upstream_and_releases_unconfirmed_bill(self):
        store, connection = self.tavern_ledger(), self.wire(reasoning="private" * 20)
        store.apply.return_value = {"request": {"request_id": RID, "billing_status": "refunded", "charged_credits": 0}}
        extend = self.real_tavern_meter(store, "0.0002", "10")
        extend.return_value = {"held": "0.0002", "available": "0.0002"}
        response = self.tavern_post()
        first, last = map(json.loads, response.data.splitlines())
        response.close()
        self.assertEqual((first["text"], last["code"]), ("开头", "TAVERN_BALANCE_EXHAUSTED"))
        self.assertNotIn(b"private", response.data)
        extend.assert_called_once()
        self.assertEqual(extend.call_args.args[0], "extend_text_budget")
        self.assertEqual(extend.call_args.args[1]["p_request_id"], RID)
        self.assertEqual(connection.getresponse.return_value.read1.call_count, 2)
        connection.request.assert_called_once()
        connection.close.assert_called_once()
        store.apply.assert_called_once_with("owner", RID, "rejected", usage=None, error_code=last["code"])

    def test_tavern_capped_reply_settles_visible_text_using_only_confirmed_usage(self):
        store, connection = self.tavern_ledger(), self.wire(reason="length")
        extend = self.real_tavern_meter(store, "0.0018", "0.0018")
        first, second, last = map(json.loads, self.tavern_post().data.splitlines())
        self.assertEqual(first["text"] + second["text"], "开头结尾")
        self.assertEqual(last["code"], "TAVERN_BALANCE_EXHAUSTED")
        self.assertLess(json.loads(connection.request.call_args.kwargs["body"])["max_tokens"], 1024)
        store.apply.assert_called_once_with("owner", RID, "completed", USAGE, "开头结尾", error_code=last["code"])
        extend.assert_not_called()

    def test_tavern_replay_preserves_interruption_without_another_charge(self):
        store = self.tavern_ledger()
        store.begin.return_value.update(leader=False, request={
            "request_id": RID, "status": "completed", "billing_status": "settled", "usage": USAGE,
            "charged_credits": "0.0007", "error_code": "TAVERN_BALANCE_EXHAUSTED", "response_text": "片段",
        })
        result = self.tavern_post()
        self.assertEqual(result.json["code"], "TAVERN_BALANCE_EXHAUSTED")
        self.assertEqual(result.json["charged_credits"], "0.0007")
        self.meters[platform].assert_not_called()
        store.apply.assert_not_called()

    def test_tavern_private_json_truncation_releases_and_does_not_expose_the_fragment(self):
        store, connection = self.tavern_ledger(), self.wire()
        store.apply.return_value = {"request": {"request_id": RID, "billing_status": "refunded", "charged_credits": 0}}
        response = connection.getresponse.return_value
        response.getheader.return_value = "application/json"
        response.read1.side_effect = [json.dumps({
            "choices": [{"finish_reason": "length", "message": {"content": "private"}}],
            "usage": {"prompt_tokens": 80, "completion_tokens": 9},
        }).encode(), b""]
        result = self.tavern_post("assist")
        self.assertEqual(result.json["code"], "TAVERN_BALANCE_EXHAUSTED")
        self.assertNotIn(b"private", result.data)
        store.apply.assert_called_once_with("owner", RID, "rejected", usage=USAGE, error_code=result.json["code"])

    def test_ppt_search_stream_is_private_and_uses_capped_output(self):
        ledger = self.ledger(ppt)
        connection = self.wire(events=[
            {"type": "response.reasoning_text.delta", "delta": "private-reasoning"},
            {"type": "response.output_text.delta", "delta": "private"},
            {"type": "response.completed", "response": {
                "status": "completed", "usage": {"input_tokens": 80, "output_tokens": 9},
                "output": [
                    {"type": "web_search_call", "status": "completed",
                     "action": {"type": "search", "sources": [{"url": "https://example.org"}]}},
                    {"type": "message", "content": [{"type": "output_text", "text": "可用结果"}]},
                ],
            }},
        ])
        result = self.client.post("/api/ppt/chat", json={"request_id": RID, "message": "帮我查最新文档"})
        self.meters[ppt].assert_called_once_with("ppt", "owner", RID, METER)
        self.meter.observe_reasoning.assert_called_once_with("private-reasoning")
        self.assertEqual(self.deltas, [None, "private"])
        self.assertEqual(result.json["reply"], "可用结果\n\n联网来源\nhttps://example.org")
        options = json.loads(connection.request.call_args.kwargs["body"])
        self.assertNotIn("stream_options", options)
        self.assertEqual((options["stream"], options["max_output_tokens"]), (True, 73))
        self.assertEqual(ledger.call_args.args[1]["p_usage"], USAGE)
        self.assertEqual(ledger.call_count, 2)

    def test_search_cap_rejects_unverified_outline_and_keeps_usage(self):
        ledger = self.ledger(ppt)
        self.wire(events=[
            {"type": "response.output_text.delta", "delta": '{"title":"private"}'},
            {"type": "response.incomplete", "response": {
                "status": "incomplete", "usage": {"input_tokens": 80, "output_tokens": 9},
                "incomplete_details": {"reason": "max_output_tokens"},
            }},
        ])
        result = self.client.post("/api/ppt/outline", headers=STREAM,
                                  json={"request_id": RID, "topic": "帮我查旅游路线", "page_count": 1})
        self.assertNotIn(b"private", result.data)
        self.assertEqual(ledger.call_args.args[1]["p_error_code"], "PPT_BALANCE_EXHAUSTED")
        self.assertEqual(ledger.call_args.args[1]["p_usage"], USAGE)
        self.assertIsNone(ledger.call_args.args[1]["p_result"])

    def test_ppt_interruption_after_preview_does_not_save_document_or_retry(self):
        ledger = self.ledger(ppt)

        def answer(*args, **kwargs):
            yield '{"title":"预览","private":"private"'
            return {"finish_reason": "length", "usage": USAGE, "content": "private"}

        with patch.object(ppt, "provider_reply", side_effect=answer) as send:
            result = self.client.post("/api/ppt/outline", headers=STREAM,
                                      json={"request_id": RID, "topic": "旅行", "page_count": 1})
            frames = list(map(json.loads, result.data.splitlines()))
        self.assertEqual(frames[-1]["data"]["error"]["code"], "PPT_BALANCE_EXHAUSTED")
        self.assertNotIn(b"private", result.data)
        self.assertIsNone(ledger.call_args.args[1]["p_result"])
        self.assertEqual(ledger.call_args.args[1]["p_usage"], USAGE)
        send.assert_called_once()

    def test_canvas_never_switches_models_after_budget_stop(self):
        ledger = self.ledger(canvas)
        self.meter.start.side_effect = BudgetExhausted()
        with patch.object(canvas, "provider_reply") as send:
            result = self.client.post("/api/canvas-ai/storyboard", json={"request_id": RID, "script": "开门"})
        self.assertEqual(result.json["error"]["code"], "CANVAS_AI_BALANCE_EXHAUSTED")
        send.assert_not_called()
        self.meter.start.assert_called_once()
        finish = ledger.call_args.args[1]
        self.assertEqual(finish["p_attempts"], [{"model": canvas.MODEL_ORDER[0], "outcome": "failed"}])
        self.assertIsNone(finish["p_result"])
        self.assertIsNone(finish["p_usage"])

    def test_canvas_malformed_grant_releases_without_model_request(self):
        ledger = self.ledger(canvas)
        self.meters[canvas].side_effect = token_meter.TokenMeter
        with patch.object(canvas, "provider_reply") as send:
            result = self.client.post("/api/canvas-ai/storyboard", json={"request_id": RID, "script": "开门"})
        self.assertEqual(result.json["error"]["code"], "CANVAS_AI_BUDGET_UNAVAILABLE")
        self.assertEqual(ledger.call_args.args[1]["p_attempts"], [])
        send.assert_not_called()

    def test_canvas_ledger_outage_stops_without_fallback_or_billing_partial_content(self):
        ledger = self.ledger(canvas)

        def interrupted(*args, **kwargs):
            yield "private"
            raise token_meter.BudgetUnavailable()

        with patch.object(canvas, "provider_reply", side_effect=interrupted) as send:
            result = self.client.post("/api/canvas-ai/storyboard", json={"request_id": RID, "script": "开门"})
        self.assertEqual(result.json["error"]["code"], "CANVAS_AI_BUDGET_UNAVAILABLE")
        self.assertNotIn(b"private", result.data)
        send.assert_called_once()
        self.assertIsNone(ledger.call_args.args[1]["p_result"])

    def test_canvas_restarts_meter_on_model_change_and_bills_only_final_model(self):
        ledger = self.ledger(canvas)

        def answer(endpoint, key, body, deadline, **kwargs):
            if body["model"] == canvas.MODEL_ORDER[0]:
                yield "private"
                raise transport.TavernError("TAVERN_MODEL_TIMEOUT", "timeout", 504, True)
            if body["stream"]:
                raise transport.TavernError("TAVERN_STREAM_UNSUPPORTED", "", 400)
            return {"content": '{"prompt":"清晨的公园。"}', "usage": USAGE}

        with patch.object(canvas, "provider_reply", side_effect=answer) as send:
            result = self.client.post("/api/canvas-ai/prompt", json={
                "request_id": RID, "target": "image", "mode": "polish", "text": "公园",
            })
        self.assertEqual(result.json["prompt"], "清晨的公园。")
        self.assertNotIn(b"private", result.data)
        self.meters[canvas].assert_called_once_with("canvas", "owner", RID, METER)
        self.assertEqual([c.args[0] for c in self.meter.start.call_args_list], list(canvas.MODEL_ORDER[:2]))
        self.assertEqual([c.args[2]["max_completion_tokens"] for c in send.call_args_list], [73] * 3)
        self.assertEqual(self.meter.watch.call_count, 2)
        self.assertEqual(self.deltas, ["private"])
        self.assertEqual(ledger.call_count, 2)
        finish = ledger.call_args.args[1]
        self.assertEqual((finish["p_model"], finish["p_usage"]), (canvas.MODEL_ORDER[1], USAGE))
