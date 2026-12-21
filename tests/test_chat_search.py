import json
import unittest
from unittest.mock import patch

from backend import chat_routes as chat, chat_search as search
from backend.tavern_stream import run_without_deltas


def sample():
    return dict(status="completed", usage={"input_tokens": 18837, "output_tokens": 205, "total_tokens": 19042,
                "input_tokens_details": {"cached_tokens": 3968, "cache_write_tokens": 32}}, output=[
        {"type": "message", "content": [{"type": "output_text", "text": "checking"}]},
        {"type": "web_search_call", "status": "completed", "action": {"type": "search",
            "sources": [{"url": "javascript:alert(1)"}, {"url": "https://example.org/a"}, {"url": "https://test.org/"}]}},
        {"type": "message", "content": [{"type": "output_text", "text": "result", "annotations": [
            {"type": "url_citation", "url": "https://example.org/a", "title": "A"}]}]},
    ])


class SearchTest(unittest.TestCase):
    question = {"messages": [{"role": "user", "content": "搜索新闻"}]}

    def test_search_preflight(self):
        normal, bound = chat.prepare(self.question)
        self.assertNotIn("web_search", normal)
        body, with_search = chat.prepare(dict(self.question, web_search="reference"))
        self.assertEqual(with_search - bound, chat.SEARCH_TOKENS)
        options = search.options(body, None)
        self.assertEqual(options["tools"], [{"type": "web_search"}])
        self.assertEqual(options["tool_choice"], "required")
        self.assertEqual(options["input"], self.question["messages"])
        self.assertFalse(options["store"])
        self.assertNotIn("max_tool_calls", options)
        sol, _ = chat.prepare(dict(self.question, model="gpt-6.2-sol", web_search="answer"))
        self.assertEqual(search.options(sol, None)["model"], "gpt-6.2-sol")
        for model in ("deepseek-v4.1-flash",):
            with self.assertRaises(chat.ChatError):
                chat.prepare(dict(self.question, model=model, web_search="answer"))
        with self.assertRaises(chat.ChatError):
            chat.prepare(dict(self.question, model="gpt-6.3-astra", web_search="answer",billing_mode="own_key"), custom=True)

    def test_source_verification(self):
        result = search.read_response(sample(),chat.models.ppt_usage)
        self.assertEqual(result["content"],"result")
        self.assertEqual([s["title"] for s in result["sources"]],["A","test.org"])
        self.assertEqual(result["usage"]["cache_read_tokens"],3968)
        self.assertEqual(result["usage"]["cache_write_tokens"],32)
        for bad in ("usage", "incomplete", "missing", "failed"):
            payload = sample()
            if bad == "usage":
                del payload["usage"]
            elif bad == "incomplete":
                payload["status"] = bad
            elif bad == "missing":
                del payload["output"][1]
            else:
                payload["output"][1]["status"] = bad
            self.assertFalse(search.read_response(payload,chat.models.ppt_usage)["content"])

    def test_auto_without_search_and_stream_framing(self):
        body, _ = chat.prepare(dict(self.question, web_search="auto"))
        self.assertEqual(search.options(body, None)["tool_choice"], "auto")
        payload = sample()
        del payload["output"][1]
        answer = search.read_response(payload, chat.models.ppt_usage, False)
        self.assertEqual(answer["content"], "result")
        self.assertEqual(answer["sources"], [])
        events = [None, json.dumps({"type":"response.reasoning.delta","delta":"private"}),
                  json.dumps({"type":"response.output_text.delta","delta":"result"}),
                  json.dumps({"type":"response.completed","response":sample()})]
        stream = search.stream_result(events, lambda p:search.read_response(p, chat.models.ppt_usage))
        self.assertIsNone(next(stream))
        self.assertIsNone(next(stream))
        self.assertEqual(next(stream),"result")
        with self.assertRaises(StopIteration) as result:
            next(stream)
        self.assertEqual(result.exception.value["content"], "result")
        with self.assertRaises(ValueError):
            list(search.stream_result(["[DONE]"], lambda p:p))

    def test_writing_requests_preserve_schema_and_skip_negative_instructions(self):
        from backend import canvas_ai, ppt_routes
        for text in ["不用联网查资料", "【网页参考】请搜索", "写首短诗"]:
            self.assertFalse(search.requested(text))
        self.assertTrue(canvas_ai.wants_search("prompt", {"context": "帮我查最新文档"}))
        self.assertFalse(canvas_ai.wants_search("image-analysis", {"text":"帮我查资料"}))
        messages = [{"role":"system","content":"output JSON"}, *self.question["messages"]]
        body = dict(model="gpt-6.3-astra", messages=messages, stream=False, max_completion_tokens=4096,
                    web_search="answer", response_format={"type":"json_object"})
        def answer(*args, **kwargs):
            yield from ()
            return {"content":"ok"}
        with patch.object(ppt_routes,"provider_reply",side_effect=answer) as send:
            run_without_deltas(ppt_routes.provider_events("url","key",body,30,False,"outline"))
            self.assertEqual(send.call_args.args[2]["tool_choice"],"required")
            self.assertIn("JSON",send.call_args.args[2]["instructions"])

    def test_single_settlement_and_studio(self):
        def provider(endpoint, key, options, deadline, **kw):
            if False:
                yield
            payload = sample()
            if studio:
                payload["output"][-1]["content"][0]["text"] = "<!doctype html><html><title>test</title><body><script>let ready=true</script>game</body></html>"
            return kw["responses_reader"](payload, kw["usage_reader"])

        for studio in (None, {"kind":"game", "format":"html"}):
            data = dict(self.question, web_search="answer")
            if studio:
                data["studio"] = studio
            body, _ = chat.prepare(data)
            with patch.object(chat.models, "provider_reply",side_effect=provider) as send, \
                    patch.object(chat,"rpc",return_value={"request":{}}) as finish:
                run_without_deltas(chat.complete({}, "endpoint", "key", body, True, studio=studio))
                send.assert_called_once()
                finish.assert_called_once()
                row = finish.call_args.args[1]
                self.assertEqual(row["p_usage"]["input_tokens"],18837)
                self.assertIsNone(row["p_error_code"])
                result = json.loads(row["p_result"]["reply"])
                self.assertIn("sources", result)
                if studio:
                    self.assertNotIn("sources", result["project"])
                else:
                    self.assertEqual(result["text"],"result")
