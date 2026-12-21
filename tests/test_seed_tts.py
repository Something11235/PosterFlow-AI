"""Offline checks for the Volcengine JSONL speech protocol and CNY tariffs."""
import base64
import json
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch

import requests

from backend import seed_tts as tts
from backend.seed_audio import MusicError


RID = "00000000-0000-4000-a000-000000000001"
MP3 = (Path(__file__).parent / "fixtures/reference-tone.mp3").read_bytes()
READY = {"event": "ready", "session_id": "synthetic"}
FINAL = {"event": "final", "is_final": True, "reason": "TTS_STREAM_FINAL_REASON_CLOSED"}


def audio(chunk):
    return {"event": "audio", "audio": base64.b64encode(chunk).decode("ascii")}


def lines(*records):
    return b"\r\n".join(json.dumps(row, ensure_ascii=False).encode() for row in records)


def response(chunks, status=200):
    result = MagicMock(status_code=status)
    result.__enter__.return_value = result
    result.iter_content.return_value = chunks
    return result


class SeedTtsTests(unittest.TestCase):
    def test_voice_language_and_control_defaults(self):
        default_voice = "multi_female_tuanzi_v3_uranus_bigtts"
        self.assertEqual(tts.VOICES[default_voice], "团子")
        self.assertEqual(tts.VOICES["multi_male_taocheng_v3_uranus_bigtts"], "小天")
        self.assertEqual(tts.body({"prompt": "  你好！  "}), {
            "model": "doubao-seed-tts-3.0", "prompt": "你好！", "voice_id": default_voice,
            "language_code": "auto", "speed": 1, "volume": 1,
        })
        for voice in tts.VOICES:
            self.assertRegex(voice, r"^multi_(female|male)_[a-z0-9_-]+_v3_uranus_bigtts$")

    def test_all_synthesis_codes_preserve_locale_and_dialect(self):
        self.assertEqual(len(tts.LANGUAGES), 120)  # 119 provider codes plus auto
        self.assertTrue({"auto", "en", "en-GB", "pt-BR", "es-MX", "zh", "yue",
                         "zh-CN-x-sichuan", "zh-CN-x-kejia", "zu", "ja"} <= tts.LANGUAGES)
        for lang in tts.LANGUAGES:
            self.assertEqual(tts.body({"prompt": "Hi", "language_code": lang})["language_code"], lang)

    def test_invalid_inputs_never_reach_the_provider(self):
        for fields in (
            {"prompt": None}, {"prompt": "\u0000"}, {"prompt": "  "}, {"prompt": "a" * 10001},
            {"model": "seed-audio-1.5"}, {"voice_id": "../another"}, {"voice_id": []},
            {"language_code": "unknown"}, {"speed": 0.49}, {"volume": 2.01}, {"speed": True},
            {"language_code": []}, {"language_code": {}}, {"language_code": 0},
            {"language_code": "pt-PT"}, {"language_code": "en-US"}, {"language_code": "0"},
            {"speed": float("nan")}, {"volume": float("inf")}, {"speed": "1.5"},
            {"ssml": "unsupported"}, {"callback": "private"}, {"output_format": "wav"},
        ):
            with self.subTest(fields=list(fields)), patch.object(tts.requests, "post") as post:
                with self.assertRaises(MusicError):
                    tts.synthesize("test", {"prompt": "hello", **fields}, RID)
                post.assert_not_called()
        for key, rid in (("", RID), ("test\nprivate", RID), ("test", "invalid")):
            with patch.object(tts.requests, "post") as post:
                with self.assertRaises(MusicError):
                    tts.synthesize(key, {"prompt": "hello"}, rid)
                post.assert_not_called()

    def test_chinese_japanese_mixed_punctuation_and_exact_audio_credit_steps(self):
        for text, characters, credits in (
            ("你好，world!", 11, .05), ("日本のアニメ", 8, .05), ("A 😀\n𠮷", 6, .05),
            ("A" * 24, 24, .05), ("A" * 105, 105, .05), ("A" * 106, 106, .1),
            ("A" * 1055, 1055, .5), ("A" * 1056, 1056, .55),
            ("汉" * 4750, 9500, 4.5), ("汉" * 4750 + "!", 9501, 4.55),
            ("汉" * 10000, 20000, 9.5),
        ):
            self.assertEqual(tts.estimate(tts.body({"prompt": text})),
                             {"characters": characters, "reserved_credits": credits})

    def test_post_preserves_script_and_decodes_split_or_coalesced_records(self):
        voice = "multi_female_sichuandialectfemalevoicedb_3_v3_uranus_bigtts"
        params = tts.body({"prompt": "[happy]你好", "voice_id": voice, "language_code": "zh-CN-x-sichuan",
                           "volume": .5, "speed": 2})
        raw = lines(READY, audio(MP3[:211]), {"event": "alignment", "text": "你好"}, audio(MP3[211:]), FINAL)
        split = raw.index("你".encode()) + 1
        stream = response([b"\n", raw[:10], raw[10:split], raw[split:-5], raw[-5:]])
        with patch.object(tts.requests, "post", return_value=stream) as post:
            self.assertEqual(tts.synthesize("fixture", params, RID), MP3)
            post.assert_called_once_with(
                f"https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice}/streaming",
                headers={"X-Api-Key": "fixture", "X-Request-Id": RID, "Content-Type": "application/json"},
                json={"model_id": tts.MODEL, "text": "[happy]你好", "language_code": "zh-CN-x-sichuan",
                      "voice_settings": {"speed": 2, "volume": .5},
                      "output_format": {"format": "mp3", "sample_rate": 24000, "bit_rate": 64000},
                      "enable_subtitle": False},
                stream=True, timeout=(8, 45), allow_redirects=False,
            )
            stream.__exit__.assert_called_once()

    def assert_unusable(self, stream):
        with patch.object(tts.requests, "post", return_value=stream) as post:
            with self.assertRaises(MusicError) as caught:
                tts.synthesize("private", {"prompt": "private"}, RID)
            self.assertNotIn("private", str(caught.exception))
            post.assert_called_once()
            stream.__exit__.assert_called_once()
            return caught.exception

    def test_rejects_nonaudio_partial_or_unconfirmed_streams(self):
        for raw in (
            b"", b"not JSON", lines(READY, FINAL), lines(audio(MP3), FINAL),
            lines(READY, audio(MP3)), lines(READY, audio(b"ID3not-a-file"), FINAL),
            lines(READY, {"event": "audio", "audio": "%invalid"}, FINAL),
            lines(READY, audio(MP3), {**FINAL, "is_final": False}),
            lines(READY, audio(MP3), {**FINAL, "reason": "TTS_STREAM_FINAL_REASON_FLUSHED"}),
            lines(READY, audio(MP3), {"event": "error", "error": {"message": "private"}}, FINAL),
        ):
            with self.subTest(length=len(raw)):
                self.assert_unusable(response([raw]))

    def test_http_errors_and_timeouts_do_not_retry_or_echo_secrets(self):
        for status in (302, 400, 401, 403, 429, 500):
            stream = response([b"private"], status)
            err = self.assert_unusable(stream)
            self.assertEqual(err.provider_status, status)
            if 400 <= status < 500:
                stream.iter_content.assert_called_once()
            else:
                stream.iter_content.assert_not_called()
        for error in (requests.Timeout("private"), requests.ConnectionError("private")):
            stream = response([])
            stream.iter_content.side_effect = error
            self.assert_unusable(stream)

    def test_provider_error_classification_and_redaction(self):
        for status, code, expected in (
            (401, "invalid_api_key", "AUTH"), (402, "insufficient_credits", "BALANCE"),
            (403, "model_access_denied", "MODEL_ACCESS"), (403, "voice_access_denied", "VOICE_ACCESS"),
            (400, "invalid_output_format", "PARAMS"), (404, "voice_not_found", "VOICE"),
            (400, "unsupported_model", "MODEL"), (429, "private", "LIMIT"),
            (200, "invalid_text", "TEXT"), (200, "private", "PROVIDER_REJECTED"),
            (200, ["private"], "PROVIDER_REJECTED"), (503, None, "UNAVAILABLE"),
        ):
            with self.subTest(status=status, code=code), self.assertLogs(tts.__name__) as log:
                raw = lines({"event": "error", "error": {"code": code, "message": "private"}})
                err = self.assert_unusable(response([raw[:20], raw[20:]], status))
                self.assertEqual(err.code, "SEED_TTS_" + expected)
                self.assertNotIn("private", str(log.output))
                self.assertIn(RID, str(log.output))
        for raw in (b"not json", b" " * 16385, b"null"):
            self.assertEqual(self.assert_unusable(response([raw], 403)).code, "SEED_TTS_ACCESS")

    def test_byte_and_total_time_limits(self):
        raw = lines(READY, audio(MP3), FINAL)
        for field in ("MAX_EVENT_BYTES", "MAX_RESPONSE_BYTES", "MAX_AUDIO_BYTES"):
            with self.subTest(field=field), patch.object(tts, field, 500):
                self.assert_unusable(response([raw[:450], raw[450:]]))
        with patch.object(tts.time, "monotonic", side_effect=[0, 1, 500]):
            err = self.assert_unusable(response([raw[:11], raw[11:]]))
            self.assertEqual(err.code, "SEED_TTS_PROVIDER_TIMEOUT")
