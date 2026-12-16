import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask
from backend import chat_routes as chat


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

    def test_validation_before_billing(self):
        for params in ({"model":"other"}, {"messages":[{"role":"system","content":"x"}]},
                       {"messages":[{"role":"user","content":"字"*85000}]}, {"messages":[]}):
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
