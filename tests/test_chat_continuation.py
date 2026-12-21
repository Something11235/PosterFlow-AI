"""Segmented chats keep the real user turn and settle only the provider's own usage."""
import json
import unittest
from unittest.mock import patch

from backend import chat_routes as chat, chat_search, tavern_stream
from backend.context_tokens import count_tokens


class ChatContinuationTests(unittest.TestCase):
    def setUp(self):
        self.data = {"messages": [{"role": "user", "content": "续写一个很长的故事"}], "auto_continue": True}
        self.body, self.bound = chat.prepare(self.data)
        self.vendor = self.enterContext(patch.object(chat.models, "provider_reply"))
        self.ledger = self.enterContext(patch.object(chat, "rpc", return_value={"request": {"status": "succeeded"}}))
        self.grant = {"available": "20", "held": "1", "rates": {self.body["model"]: {"input": 24, "output": 120}}}

    def settle(self, output, **options):
        def provider(*args, **kwargs):
            yield "  上一段\n"
            if isinstance(output, Exception):
                raise output
            return output
        self.vendor.side_effect = provider
        ids = dict(p_user_id="owner", p_request_id="request")
        body, _ = chat.prepare({**self.data, **options})
        list(chat.complete(ids, "endpoint", "key", body, True, grant=self.grant, auto=options.get("auto_continue", True)))
        self.assertEqual(self.ledger.call_args.args[0], "finish")
        return self.ledger.call_args.args[1]

    def test_short_turns_use_actual_token_budget(self):
        turns = [{"role": "assistant" if i % 2 else "user", "content": "短消息"} for i in range(121)]
        messages, bound = chat.prepare({**self.data, "messages": turns})
        self.assertEqual(len(messages["messages"]), 122)
        self.assertEqual(bound, 128 + sum(8 + count_tokens(messages["model"], m["content"])
                                         for m in messages["messages"]))
        many = turns[:-1] * 31 + turns[-1:]
        self.assertLess(chat.prepare({**self.data, "messages": many})[1], chat.MAX_INPUT_BOUND)
        with self.assertRaises(chat.ChatError):
            chat.prepare({**self.data, "messages": [*turns[:-1], {"role":"user", "content":"cat" + " cat" * chat.MAX_INPUT_BOUND}]})
        with self.assertRaises(chat.ChatError):
            chat.prepare({**self.data, "messages": turns[:-1]})

    def test_tail_is_an_assistant_message_only_and_images_stay_with_the_question(self):
        tail = "  for x in values:\n    "
        with patch.object(chat, "prepare_jpeg", return_value="image"):
            body, size = chat.prepare({**self.data, "images": ["private"], "continuation": tail})
        self.assertEqual(size, self.bound + chat.VISION_BOUND + 16 +
                         count_tokens(body["model"], chat.CONTINUE) + count_tokens(body["model"], tail))
        self.assertNotIn("continuation", body)
        self.assertEqual(body["messages"][-3]["content"][1]["image_url"]["url"], "image")
        self.assertEqual(body["messages"][-2:], [{"role": "assistant", "content": tail},
                                                {"role": "user", "content": chat.CONTINUE}])
        max_tail = " cat" * chat.CONTINUATION_TOKENS
        resumed, _ = chat.prepare({**self.data, "continuation": max_tail})
        self.assertEqual(resumed["messages"][-2]["content"], max_tail)
        for extra in [{"continuation": v} for v in ("", None, 1, "a\x00", max_tail + " cat")] + [
                {"auto_continue": False}, {"web_search": "auto"}, {"studio": {"kind": "game"}}]:
            with self.assertRaises(chat.ChatError):
                chat.prepare({**self.data, "continuation": tail, **extra})

    def test_timeout_after_text_settles_exactly_once(self):
        error = chat.models.TavernError("TAVERN_MODEL_TIMEOUT", "timeout", 504)
        out = self.settle(error, web_search="auto")
        self.assertEqual(out["p_result"]["continuation_reason"], "timeout")
        self.assertEqual(json.loads(out["p_result"]["reply"]), {"text": "  上一段\n", "sources": []})
        self.assertIsNone(out["p_usage"])
        self.assertIsNone(out["p_error_code"])
        self.assertEqual(self.vendor.call_count, 1)
        self.assertEqual(self.ledger.call_count, 1)
        self.assertIsNone(self.settle(error, web_search="answer")["p_result"])
        self.assertIsNone(self.settle(error, auto_continue=False)["p_result"])

    def test_terminal_errors_and_low_balance_do_not_continue(self):
        output = {"content": "段落", "usage": {"status": "confirmed"}, "finish_reason": "length"}
        self.assertEqual(self.settle(output)["p_result"], {"reply": "段落", "continuation_reason": "length"})
        protected = self.settle({**output, "finish_reason": "content_filter"})
        self.assertIsNone(protected["p_result"])
        self.assertIsNone(self.settle(chat.models.TavernError("TAVERN_REQUEST_REJECTED", "no", 400))["p_result"])
        self.grant.update(held=".02", available=".02")
        self.assertEqual(self.settle(output)["p_result"], {"reply": "段落", "balance_exhausted": True})

    def test_search_length_preserves_whitespace_and_checks_sources(self):
        raw = {"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"},
               "output": [{"type": "message", "content": [{"type": "output_text", "text": "abc\n  "}]}],
               "usage": {"input_tokens": 5, "output_tokens": 12, "total_tokens": 17}}
        self.assertEqual(chat_search.read_segment(raw, chat.models.ppt_usage, False)["content"], "abc\n  ")
        self.assertFalse(chat_search.read_segment(raw, chat.models.ppt_usage, True)["content"])
        self.assertFalse(chat_search.read_response(raw, chat.models.ppt_usage, False)["content"])
        raw["incomplete_details"]["reason"] = "content_filter"
        self.assertEqual(chat_search.read_segment(raw, chat.models.ppt_usage, False)["finish_reason"], "content_filter")

    def test_own_key_length_does_not_touch_ledger(self):
        def provider(*args, **kwargs):
            self.assertTrue(kwargs["structured"])
            yield "abc"
            return {"content": "abc", "finish_reason": "length"}
        self.vendor.side_effect = provider
        work = chat.custom_reply("endpoint", "key", self.body, True, auto=True)
        self.assertEqual(next(work), "abc")
        with self.assertRaises(StopIteration) as stop:
            next(work)
        self.assertEqual(stop.exception.value["continuation_reason"], "length")
        self.ledger.assert_not_called()

    def test_no_output_on_disconnect_cannot_launch_another_call(self):
        def provider(*args, **kwargs):
            yield None
            raise chat.models.TavernError("TAVERN_RESULT_UNKNOWN", "interrupted", 502)
        self.vendor.side_effect = provider
        work = chat.complete({}, "endpoint", "key", self.body, False, auto=True)
        tavern_stream.run_without_deltas(work)
        self.assertIsNone(self.ledger.call_args.args[1]["p_result"])
        self.assertEqual(self.ledger.call_args.args[1]["p_error_code"], "AI_CHAT_RESPONSE_INTERRUPTED")
