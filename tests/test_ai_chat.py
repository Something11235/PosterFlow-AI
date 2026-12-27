import base64
import io
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask
from PIL import Image
from backend import chat_routes as chat, tavern_routes as transport
from backend.context_tokens import count_tokens


class ChatTests(unittest.TestCase):
    def setUp(self):
        self.server = SimpleNamespace(ALLOWED_ORIGINS=[], ProviderError=type("ProviderError",(Exception,),{}),
            require_authenticated_user=Mock(return_value=SimpleNamespace(id="owner")), enforce_rate_limit=Mock())
        app = Flask(__name__)
        app.register_blueprint(chat.create_chat_blueprint(self.server))
        self.client = app.test_client()
        self.payload = {"request_id":"a125d1f0-7c10-4031-a25a-a0a52dd453f7",
                        "messages":[{"role":"user","content":"hello"}]}
        self.addCleanup(patch.stopall)
        patch.object(chat.models, "model_settings", return_value=("endpoint","key")).start()
        self.rpc = patch.object(chat,"rpc").start()
        self.provider = patch.object(chat.models,"provider_reply").start()

    def test_output_parameter_and_ledger_use_the_same_model_limit(self):
        config = self.client.get("/api/chat/config").get_json()
        limits = {row["id"]: row["output_limit"] for row in config["models"]}
        for model, field, maximum in (("gpt-6.3-astra", "max_completion_tokens", 128000),
                                      ("gpt-6.2-sol", "max_completion_tokens", 128000),
                                      ("claude-opus-5-6", "max_completion_tokens", 128000),
                                      ("deepseek-v4.1-flash", "max_tokens", 393216)):
            self.assertEqual(limits[model], maximum)
            data = {**self.payload, "model": model}
            body, _ = chat.prepare(data)
            self.assertEqual(body[field], maximum)
            self.rpc.return_value = {"leader": False, "request": {"status": "processing"}}
            self.assertEqual(self.client.post("/api/chat/messages", json=data).status_code, 200)
            self.assertEqual(self.rpc.call_args.args[1]["p_output_bound"], maximum)
            if model in chat.VISION_MODELS:
                body, _ = chat.prepare({**data, "web_search": "auto"})
                self.assertEqual(chat.chat_search.options(body, None)["max_output_tokens"], maximum)
        self.provider.assert_not_called()
        for key in ("html", "three", "3d", "game"):
            self.assertEqual(config["studio"][key]["output_bound"], 128000)
        for key in ("html", "three"):
            caps = config["studio"][key]
            self.assertTrue(caps["scoped_reads"])
            self.assertGreater(caps["read_overhead"], 0)
            self.assertGreater(caps["tail_overhead"], 0)
            self.assertEqual((caps["source_limit"], caps["max_files"], caps["checkpoint_limit"]),
                             (1048576, 100, 1073152))

    def test_claude_context_is_selected_per_model_and_includes_overhead(self):
        model = "claude-opus-5-6"
        config = self.client.get("/api/chat/config").json
        for row in config["models"]:
            self.assertEqual(row["input_token_limit"], 1_000_000 if row["id"] == model else 250_000)
        for key in ("html", "three", "3d", "game"):
            self.assertEqual(config["studio"][key]["input_limits"][model], 1_000_000)
        payload = {**self.payload, "model": model}
        for options in ({}, {"studio": {"kind": "3d"}}, {"studio": {"kind": "game"}}):
            with patch.object(chat, "count_tokens", side_effect=[34, 999_822]):
                body, bound = chat.prepare({**payload, **options})
            self.assertEqual((bound, body["max_completion_tokens"]), (1_000_000, 128000))
            with patch.object(chat, "count_tokens", side_effect=[34, 999_823]), self.assertRaises(chat.ChatError):
                chat.prepare({**payload, **options})
        with patch.object(chat, "count_tokens", side_effect=[34, 999_822]), self.assertRaises(chat.ChatError):
            chat.prepare({**payload, "web_search": "auto"})
        with patch.object(chat, "count_tokens", side_effect=[34, 250_001]), self.assertRaises(chat.ChatError):
            chat.prepare({**payload, "billing_mode": "own_key"}, custom=True)
        # Long single turn within both transport and token budgets.
        payload["messages"][0]["content"] = " tree" * 605_000
        self.rpc.return_value = {"leader": False, "request": {"status": "processing"}}
        self.assertEqual(self.client.post("/api/chat/messages", json=payload).status_code, 200)
        self.assertGreater(self.rpc.call_args.args[1]["p_input_bound"], 600_000)
        self.provider.assert_not_called()

    def test_scoped_retry_identifies_unread_files_without_forwarding_them(self):
        from copy import deepcopy
        from tests.test_game_files import TARGET
        studio = deepcopy(TARGET)
        studio["reads"] = [{"file": "levels.js", "start": 0, "end": 20}]
        data = {**self.payload, "studio": studio}
        self.rpc.return_value = {"leader": False, "request": {"status": "processing"}}
        def fingerprint():
            self.assertEqual(self.client.post("/api/chat/messages", json=data).status_code, 200)
            return self.rpc.call_args.args[1]["p_fingerprint"]
        original = fingerprint()
        body = chat.prepare(data)
        studio["base"]["files"][2]["content"] += "// NOT_IN_PROMPT"
        self.assertEqual(chat.prepare(data), body)
        self.assertNotEqual(original, fingerprint())
        self.provider.assert_not_called()

    def test_recovery_delivers_large_utf8_project_without_ascii_expansion(self):
        data = {"reply": "潮汐" * 170000}
        self.rpc.return_value = {"request": data}
        res = self.client.get("/api/chat/requests/" + self.payload["request_id"])
        self.assertEqual(res.get_json(), data)
        self.assertLess(len(res.data), 1048576)

    def picture(self):
        raw = io.BytesIO()
        Image.new("RGB", (64, 36), "blue").save(raw, "JPEG", comment=b"private screenshot metadata")
        return "data:image/jpeg;base64," + base64.b64encode(raw.getvalue()).decode("ascii")

    def test_images_go_only_to_latest_turn_and_reserve_vision_once(self):
        data = {**self.payload, "messages": self.payload["messages"] + [
            {"role":"assistant","content":"Hi"}, {"role":"user","content":"解释这张截图"}]}
        for model in chat.VISION_MODELS:
            _, text_bound = chat.prepare({**data, "model":model})
            body, bound = chat.prepare({**data, "model":model, "images":[self.picture()] * 4})
            self.assertEqual(bound, text_bound + 4 * chat.VISION_BOUND)
            self.assertIsInstance(body["messages"][1]["content"], str)
            parts = body["messages"][-1]["content"]
            self.assertEqual(parts[0], {"type":"text","text":"解释这张截图"})
            self.assertEqual([p["type"] for p in parts[1:]], ["image_url"] * 4)
            self.assertNotIn(b"private screenshot metadata", base64.b64decode(parts[1]["image_url"]["url"].split(",")[1]))

    def test_image_errors_do_not_reserve_or_contact_provider(self):
        jpeg = self.picture()
        for extra in ({"images":jpeg}, {"images":[jpeg]*5}, {"images":[42]},
                      {"images":["https://example.com/image"]}, {"images":["data:image/jpeg;base64,bm8="]},
                      {"images":[jpeg], "model":"deepseek-v4.1-flash"},
                      {"images":[jpeg], "assistant":"blender"},
                      {"images":[jpeg], "messages":[{"role":"user","content":"cat" + " cat" * (chat.MAX_INPUT_BOUND - chat.VISION_BOUND)}]}):
            response = self.client.post("/api/chat/messages",json={**self.payload,**extra})
            self.assertEqual(response.status_code, 400)
        self.rpc.assert_not_called()
        self.provider.assert_not_called()

    def test_image_request_larger_than_text_limit_reaches_provider_without_extra_charges(self):
        raw = io.BytesIO()
        Image.effect_noise((810, 810), 60).save(raw, "JPEG", quality=94)
        picture = "data:image/jpeg;base64," + base64.b64encode(raw.getvalue()).decode("ascii")
        self.assertGreater(4 * len(picture), chat.MAX_TEXT_BODY)
        self.assertLess(len(picture), chat.MAX_CHAT_IMAGE_LENGTH)
        def invoke(*args, **kwargs):
            yield from ()
            return {"content":"OK", "usage":{"status":"confirmed"}}
        self.provider.side_effect = invoke
        self.rpc.side_effect = [{"leader":True}, {"request":{"status":"succeeded","reply":"OK"}}]
        payload = {**self.payload, "images":[picture] * 4}
        result = self.client.post("/api/chat/messages",json=payload)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.rpc.call_count, 2)
        self.assertEqual(self.rpc.call_args_list[0].args[1]["p_input_bound"],chat.prepare(self.payload)[1]+4*chat.VISION_BOUND)
        self.assertNotIn("data:image", str(self.rpc.call_args_list))
        custom = {**payload,"endpoint":"https://example.com/v1/chat/completions","model":"custom-model","billing_mode":"own_key"}
        result = self.client.post("/api/chat/custom",json=custom,headers={"X-Chat-Api-Key":"test-only"})
        self.assertEqual(result.json["reply"], "OK")
        self.assertEqual(self.rpc.call_count, 2)
        self.assertEqual(self.provider.call_count, 2)
        for call in self.provider.call_args_list:
            self.assertEqual(call.args[2]["messages"][-1]["content"][1]["type"], "image_url")

    def test_prompt_edit_discards_drawing_stream_before_delivery_and_settlement(self):
        drawing = "path('M44 124 Q57 116 65 145 L73 213Z',gold);" * 8
        def invoke(*args, **kwargs):
            if args[2]["stream"]:
                yield drawing[:42]
                yield drawing[42:]
                self.fail("the drawing stream should have been closed early")
            return {"content":drawing, "usage":{"status":"confirmed"}}
        self.provider.side_effect = invoke
        code = "AI_CHAT_PROMPT_MISMATCH"
        self.rpc.side_effect = [{"leader":True},{"request":{"status":"failed","error_code":code}}]
        payload = {**self.payload,"prompt_edit":True,"messages":[{"role":"user","content":"帮我优化提示词"}]}
        result = self.client.post("/api/chat/messages",json=payload,headers={"Accept":"application/x-ndjson"})
        self.assertNotIn(b"path(",result.data)
        self.assertEqual(json.loads(result.data.strip().splitlines()[-1])["error_code"],code)
        self.assertIn("改写提示词",self.provider.call_args.args[2]["messages"][0]["content"])
        self.assertIsNone(self.rpc.call_args.args[1]["p_result"])
        self.assertEqual(self.rpc.call_args.args[1]["p_error_code"],code)
        self.provider.assert_called_once()
        custom = {**payload,"endpoint":"https://example.com/v1/chat/completions","model":"demo","billing_mode":"own_key"}
        reply = self.client.post("/api/chat/custom",json=custom,headers={"X-Chat-Api-Key":"test-only"})
        self.assertEqual(reply.json["error_code"],code)
        self.assertEqual(self.rpc.call_count,2)

    def test_prompt_guard_keeps_prose_and_normal_code(self):
        for flag, text in [(True,"绘制金色天使，SVG 风格，纯白背景。"), (False,"ctx.lineTo(30, 40);"*20)]:
            def invoke(*args, **kwargs):
                yield text
                return {"content":text,"usage":{}}
            self.provider.side_effect = invoke
            self.rpc.side_effect = [{"leader":True},{"request":{"status":"succeeded","reply":text}}]
            self.client.post("/api/chat/messages",json={**self.payload,"prompt_edit":flag},
                             headers={"Accept":"application/x-ndjson"}).get_data()
            self.assertEqual(self.rpc.call_args.args[1]["p_result"],{"reply":text})

    def test_provider_timeout_has_a_distinct_reason(self):
        self.provider.side_effect = chat.models.TavernError("TAVERN_MODEL_TIMEOUT","timeout",504)
        self.rpc.side_effect = [{"leader":True},{"request":{"status":"failed"}}]
        self.client.post("/api/chat/messages",json=self.payload)
        self.assertIsNone(self.rpc.call_args.args[1]["p_result"])
        self.assertEqual(self.rpc.call_args.args[1]["p_error_code"],"AI_CHAT_TIMEOUT")

    def test_long_stream_and_context_failure_are_distinct(self):
        def slow(*args, **kwargs):
            yield "前半段"
            clock.return_value += 240
            self.assertGreater(args[3], clock.return_value)
            yield "后半段"
            return {"content":"完整","usage":{}}
        self.provider.side_effect = slow
        self.rpc.side_effect = [{"leader":True},{"request":{"status":"succeeded","reply":"完整"}}]
        with patch.object(chat.time,"monotonic",return_value=100) as clock:
            result = self.client.post("/api/chat/messages",json=self.payload,headers={"Accept":"application/x-ndjson"})
            self.assertEqual(json.loads(result.data.splitlines()[-1])["reply"],"完整")
        self.provider.assert_called_once()
        self.provider.side_effect = chat.models.TavernError("TAVERN_MODEL_CONTEXT_EXCEEDED","context",400)
        self.rpc.side_effect = [{"leader":True},{"request":{"status":"failed"}}]
        self.client.post("/api/chat/messages",json=self.payload)
        self.assertEqual(self.rpc.call_args.args[1]["p_error_code"],"AI_CHAT_CONTEXT_EXCEEDED")

    def test_partial_prompt_survives_timeout_without_second_submission(self):
        def fail(*args, **kwargs):
            yield "半段正常的文字"
            raise chat.models.TavernError("TAVERN_MODEL_TIMEOUT","timeout",504)
        self.provider.side_effect = fail
        self.rpc.side_effect = [{"leader":True},{"request":{"status":"failed","error_code":"AI_CHAT_TIMEOUT"}}]
        response = self.client.post("/api/chat/messages",json={**self.payload,"prompt_edit":True},
                                    headers={"Accept":"application/x-ndjson"})
        packets = [json.loads(line) for line in response.data.splitlines() if line]
        self.assertEqual(packets[0]["text"],"半段正常的文字")
        self.assertEqual(packets[-1]["error_code"],"AI_CHAT_TIMEOUT")
        self.provider.assert_called_once()

    def test_reasoning_effort(self):
        models = self.client.get("/api/chat/config").json["models"]
        self.assertEqual([m["label"] for m in models[:2]], ["GPT-6.3 Astra", "GPT-6.2 Sol"])
        for row in models:
            data = {**self.payload, "model":row["id"]}
            request, _ = chat.prepare(data)
            self.assertEqual(request["reasoning_effort"],"high")
            if row["id"].startswith("deepseek"):
                self.assertEqual(request["thinking"],{"type":"enabled"})
            request, _ = chat.prepare({**data,"reasoning_effort":"auto"})
            self.assertNotIn("thinking",request)
            self.assertNotIn("reasoning_effort",request)
            for level in row["efforts"]:
                body, _ = chat.prepare({**data,"reasoning_effort":level})
                if level == "none":
                    self.assertEqual(body["thinking"],{"type":"disabled"})
                    self.assertNotIn("reasoning_effort",body)
                else:
                    self.assertEqual(body["reasoning_effort"],level)
            bad = "medium" if row["id"].startswith("deepseek") else "none"
            with self.assertRaises(chat.ChatError):
                chat.prepare({**data,"reasoning_effort":bad})

    def test_custom_is_independent_of_platform_and_credentials_are_not_forwarded_in_messages(self):
        endpoint = "https://example.com/v1/chat/completions"
        payload = {**self.payload, "billing_mode":"own_key", "model":"vendor/chat-test", "endpoint":endpoint}
        headers = {"X-Chat-Api-Key":"private-test-key", "Accept":"application/x-ndjson"}
        def invoke(*args, **kwargs):
            yield "回答"
            return {"content":"回答"}
        self.provider.side_effect = invoke
        response = self.client.post("/api/chat/custom", json=payload, headers=headers)
        packets = [json.loads(line) for line in response.data.splitlines()]
        self.assertEqual(packets[-1], {"type":"done","status":"succeeded","reply":"回答","billing_mode":"own_key"})
        url,key,body,_ = self.provider.call_args.args
        self.assertEqual((url,key), (endpoint,headers["X-Chat-Api-Key"]))
        self.assertEqual(set(body), {"model","messages","stream"})
        self.assertEqual(body["model"], payload["model"])
        self.assertNotIn(key, str(body))
        self.assertNotIn(key, response.get_data(as_text=True))
        self.server.require_authenticated_user.assert_called_once()
        self.rpc.assert_not_called()
        chat.models.model_settings.assert_not_called()

    def test_custom_invalid_config_and_rejections_cannot_use_platform(self):
        payload = {**self.payload,"billing_mode":"own_key","endpoint":"https://example.com/v1/chat/completions",
                   "model":"gpt-6.3-astra"}
        headers = {"X-Chat-Api-Key":"example-only"}
        for updates in ({"endpoint":"http://example.com/chat/completions"},{"endpoint":"https://localhost/chat/completions"},
                        {"endpoint":""},{"model":""},{"billing_mode":"platform"}):
            self.assertEqual(self.client.post("/api/chat/custom",json={**payload,**updates},headers=headers).status_code,400)
        self.assertEqual(self.client.post("/api/chat/custom",json=payload).status_code,400)
        self.assertEqual(self.client.post("/api/chat/messages",json=payload,headers=headers).status_code,400)
        self.assertEqual(self.client.post("/api/chat/messages",json=self.payload,headers=headers).status_code,400)
        self.provider.assert_not_called()
        self.provider.side_effect=chat.models.TavernError("TAVERN_REQUEST_REJECTED","服务拒绝",502)
        self.assertEqual(self.client.post("/api/chat/custom",json=payload,headers=headers).status_code,502)
        self.provider.assert_called_once()
        self.rpc.assert_not_called()
        chat.models.model_settings.assert_not_called()

    def test_text_count_uses_selected_model_and_visible_content(self):
        text = "热气腾腾的牛肉面，配上一把香菜。"
        for model, expected in (("gpt-6.3-astra", 15), ("deepseek-v4.1-flash", 11)):
            body, bound = chat.prepare({"model":model, "messages":[{"role":"user","content":"  " + text + "\n"}]})
            self.assertEqual(body["messages"][1]["content"], text)
            self.assertEqual(bound, 144 + count_tokens(model, body["messages"][0]["content"]) + expected)

    def test_transport_limits_are_independent_of_token_count(self):
        images = ["a" * chat.MAX_CHAT_IMAGE_LENGTH] * chat.MAX_CHAT_IMAGES
        for extra in ({"padding":"x" * chat.MAX_TEXT_BODY},
                      {"images":images, "padding":"x" * (chat.MAX_REQUEST_BYTES - sum(map(len, images)))}):
            response = self.client.post("/api/chat/messages", json={**self.payload, **extra})
            self.assertEqual(response.status_code, 413)
        self.rpc.assert_not_called()
        self.provider.assert_not_called()

    def test_validation_before_billing(self):
        for params in ({"model":"other"}, {"messages":[{"role":"system","content":"x"}]},
                       {"messages":[{"role":"user","content":"cat" + " cat" * chat.MAX_INPUT_BOUND}]}, {"messages":[]}):
            self.assertEqual(self.client.post("/api/chat/messages",json={**self.payload, **params}).status_code,400)
        self.assertEqual(self.client.post("/api/chat/messages",json=self.payload,
                                         headers={"Origin":"https://other.invalid"}).status_code,403)
        self.rpc.assert_not_called()
        self.provider.assert_not_called()

    def test_stream_recover_and_replay(self):
        def invoke(*args, **kwargs):
            yield "一"
            yield "二"
            return {"content":"一二","usage":{"status":"confirmed"}}
        self.provider.side_effect=invoke
        record={"request":{"reply":"一二","status":"succeeded"}}
        self.rpc.side_effect=[{"leader":True}, record, record, record]
        result=self.client.post("/api/chat/messages",json=self.payload,headers={"Accept":"application/x-ndjson"})
        packets=[json.loads(line) for line in result.data.splitlines()]
        self.assertEqual([p["type"] for p in packets],["delta","delta","done"])
        self.assertEqual(packets[-1]["reply"],"一二")
        self.assertEqual(self.provider.call_args.args[2]["model"],"gpt-6.3-astra")
        self.assertEqual(self.provider.call_args.args[2]["reasoning_effort"],"high")
        self.assertEqual(self.rpc.call_args.args[1]["p_result"],{"reply":"一二"})
        self.assertEqual(self.client.get("/api/chat/requests/"+self.payload["request_id"]).json,record["request"])
        self.assertEqual(self.client.post("/api/chat/messages",json=self.payload).json,record["request"])
        self.provider.assert_called_once()

    def test_unusable_reply_releases_reservation(self):
        self.provider.side_effect=ValueError()
        self.rpc.side_effect=[{"leader":True},{"request":{"status":"failed"}}]
        self.assertEqual(self.client.post("/api/chat/messages",json=self.payload).json["status"],"failed")
        self.assertIsNone(self.rpc.call_args.args[1]["p_result"])
        self.assertEqual(self.rpc.call_args.args[1]["p_error_code"],"AI_CHAT_RESULT_INVALID")


class ChatStreamTransportTests(unittest.TestCase):
    """Exercise the real parser and payment boundary with an in-memory upstream."""

    def run_stream(self, wire, *, custom=False, content_type="text/event-stream", studio=None):
        connection = Mock()
        response = connection.getresponse.return_value
        response.status = 200
        response.isclosed.return_value = False
        response.getheader.return_value = content_type
        response.read1.side_effect = io.BytesIO(wire).read1
        args = ("https://example.com/v1/chat/completions", "fixture", {"stream": True}, True)
        with patch.object(transport, "resolve_public_host", return_value=["8.8.8.8"]), \
             patch.object(transport, "PinnedConnection", return_value=connection), patch.object(chat, "rpc") as rpc:
            rpc.side_effect = lambda op, params: {"request": params}
            work = chat.custom_reply(*args) if custom else chat.complete({}, *args, studio=studio)
            parts = []
            try:
                while True:
                    parts.append(next(work) or "")
            except StopIteration as done:
                result = done.value
            connection.request.assert_called_once()
            connection.close.assert_called_once()
            if custom:
                rpc.assert_not_called()
            else:
                rpc.assert_called_once()
                self.assertEqual(rpc.call_args.args[0], "finish")
            if studio:
                parts = [packet["text"] for packet in parts if isinstance(packet, dict) and packet["type"] == "studio_delta"]
            return "".join(parts), result

    def test_studio_preview_only_contains_public_first_choice_output(self):
        source = "// 标题：灯塔\nscene.add(new THREE.Group());\n// END_SCENE"
        choices = [
            [{"delta": {"reasoning_content": "hidden", "tool_calls": [{"name": "tool"}]}}],
            [{"index": 1, "delta": {"content": "another answer"}}, {"index": 0, "delta": {"content": source[:1]}}],
            [{"delta": {"content": source[1:]}, "finish_reason": "stop"}],
        ]
        wire = "".join("data: " + json.dumps({"choices": part}) + "\n\n" for part in choices)
        preview, result = self.run_stream((wire + "data: [DONE]\n\n").encode(), studio={"kind": "3d", "format": "three"})
        self.assertEqual(preview, source)
        self.assertEqual(json.loads(result["p_result"]["reply"])["title"], "灯塔")
        blocked = {"choices": [{"delta": {"content": source, "refusal": "blocked"}, "finish_reason": "content_filter"}]}
        preview, result = self.run_stream(("data: " + json.dumps(blocked) + "\n\ndata: [DONE]\n\n").encode(),
                                          studio={"kind": "3d", "format": "three"})
        self.assertEqual(preview, "")
        self.assertIsNone(result["p_result"])

    def test_html_source_larger_than_old_chat_limit_still_requires_closed_document(self):
        studio = {"kind": "game", "format": "html"}
        start = "<html><body><script>let score=0;/*" + "x" * 70000 + "*/</script></body>"
        for suffix in ("</html>", ""):
            html = start + suffix
            for stream in (False, True):
                choice = {"delta" if stream else "message": {"content": html}, "finish_reason": "stop"}
                payload = json.dumps({"choices": [choice]})
                wire = ("data: " + payload + "\n\ndata: [DONE]\n\n" if stream else payload).encode()
                mime = "text/event-stream" if stream else "application/json"
                preview, result = self.run_stream(wire, studio=studio, content_type=mime)
                self.assertEqual(preview, html if stream else "")
                if suffix:
                    self.assertEqual(json.loads(result["p_result"]["reply"])["project"]["html"], html)
                else:
                    self.assertIsNone(result["p_result"])
                _, chat_result = self.run_stream(wire, content_type=mime)
                self.assertEqual(chat_result["p_result"]["reply"], html)

    def test_multi_megabyte_final_event_and_large_search_pack(self):
        content = "中文" * 195000
        payload = {"choices":[{"delta":{"content":content},"finish_reason":"stop"}]}
        wire = ("data: " + json.dumps(payload) + "\n\ndata: [DONE]\n\n").encode()
        self.assertGreater(len(wire), transport.MAX_RESPONSE_BYTES)
        _, result = self.run_stream(wire)
        self.assertEqual(result["p_result"]["reply"], content)
        self.assertEqual(json.loads(chat.chat_search.pack(content, [], None))["text"], content)

    def test_many_small_events_can_exceed_the_old_wire_limit(self):
        def event(data):
            return ("data: " + json.dumps(data, ensure_ascii=False) + "\r\n\r\n").encode()
        fragment = event({"id": "x" * 200, "choices": [{"delta": {"content": "文"}}]})
        wire = (fragment * 8084 + event({"choices":[{"delta":{}, "finish_reason":"stop"}]})
                + event({"choices":[], "usage":{"prompt_tokens":10, "completion_tokens":3150,
                                                "total_tokens":3160}}) + b"data: [DONE]\n\n")
        self.assertGreater(len(wire), transport.MAX_RESPONSE_BYTES)
        for custom in (True, False):
            text, result = self.run_stream(wire, custom=custom)
            self.assertEqual(text, "文" * 8084)
            if custom:
                self.assertEqual(result["reply"], text)
            else:
                self.assertEqual(result["p_result"]["reply"], text)
                self.assertIsNone(result["p_error_code"])
                self.assertEqual(result["p_usage"]["output_tokens"], 3150)

    def test_single_event_and_buffered_json_are_still_bounded(self):
        huge = b"x" * (chat.MAX_PROVIDER_BYTES + 1)
        for wire in [b"data: " + huge, (b"data: " + huge[:4096] + b"\n") * (len(huge) // 4096 + 1)]:
            _, result = self.run_stream(wire)
            self.assertIsNone(result["p_result"])
            self.assertEqual(result["p_error_code"], "AI_CHAT_EVENT_TOO_LARGE")
        raw = json.dumps({"choices":[{"message":{"content":"ok"}}], "padding":huge.decode()}).encode()
        _, result = self.run_stream(raw, content_type="application/json")
        self.assertIsNone(result["p_result"])

    def test_premature_eof_is_not_a_success_or_a_timeout(self):
        text, result = self.run_stream(b'data: {"choices":[{"delta":{"content":"start"}}]}\n\n')
        self.assertEqual(text, "start")
        self.assertIsNone(result["p_result"])
        self.assertEqual(result["p_error_code"], "AI_CHAT_RESPONSE_INTERRUPTED")
