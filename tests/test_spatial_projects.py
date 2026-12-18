"""Local-only format and billing checks for the interactive workspaces."""
import json
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask

from backend import chat_routes as chat, community_routes as community, spatial_projects as studio
from backend.community_store import CommunityError
from tests.spatial_samples import GAME, HTML, PART, SCENE, THREE, jpeg


class FreeFormDocuments(unittest.TestCase):
    def test_html_raw_document_and_model_wrappers(self):
        options = {"kind": "game", "format": "html"}
        for prefix, suffix in (("", ""), ("成品如下：\n~~~html\n", "\n~~~\n完成。"),
                               ("```html\n", "\n```")):
            text = prefix + HTML["html"] + suffix
            self.assertEqual(json.loads(studio.result(text, options)), {"title": "星 & 海", "project": HTML})
        bare = "<HTML><BODY><SCRIPT>const x = 1 < 2;</SCRIPT></BODY></HTML>"
        self.assertEqual(json.loads(studio.result(bare, options))["title"], "未命名游戏")
        self.assertTrue(studio.check_project("game", {**HTML, "html": " \ufeff" + bare + "\n"}))
        head = "<html><head><script>let ready=true</script></head></html>"
        self.assertTrue(studio.check_project("game", {**HTML, "html": head}))

    def test_html_needs_closed_document_sections_and_actual_inline_script(self):
        for html in ("", "<html><script>run()</script></html>", "<html><body><script>run()",
                     "<html><body><script>run()</script></html>", "<html><body>text</body></html>",
                     "<html><body><script src='game.js'>run()</script></body></html>",
                     "<html><body><script type='application/json'>{}</script></body></html>",
                     "<html><body><!--<script>run()</script>--></body></html>",
                     "<html><body><script>  \n  </script></body></html>",
                     "<html><body><script>run()</body></html>", HTML["html"] * 2):
            with self.subTest(html=html), self.assertRaises(ValueError):
                studio.result(html, {"kind": "game", "format": "html"})
        with self.assertRaises(ValueError):
            studio.check_project("game", {**HTML, "html": "前言" + HTML["html"]})
        with self.assertRaises(ValueError):
            studio.result(studio.dumps({"title": "test", **HTML}), {"kind": "game"})

    def test_three_ai_requires_completion_line_but_source_import_does_not(self):
        options = {"kind": "3d", "format": "three"}
        source = THREE["code"]
        self.assertEqual(studio.check_project("3d", THREE), THREE)
        for lead, trail in (("", ""), ("给你一个新场景\n", ""), ("说明\n```javascript\n", "\r\n```")):
            text = lead + source + "\n// END_SCENE" + trail
            self.assertEqual(json.loads(studio.result(text, options)), {"title": "航标", "project": THREE})
        with self.assertRaises(ValueError):
            studio.result(source, options)
        for bad in ("scene.add(x)", "const a = new THREE.Group()", "<script>" + source + "</script>",
                    "import xyz from 'test';\n" + source, source + "\nexport default scene;"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                studio.check_project("3d", {**THREE, "code": bad})

    def test_free_form_source_byte_limit_independent_of_json_escaping(self):
        for kind, sample, field in (("3d", THREE, "code"), ("game", HTML, "html")):
            text = sample[field]
            padding = 98304 - len(text.encode())
            if kind == "3d":
                text += "\n//" + '"' * (padding-3)
            else:
                text = text.replace("<body>", "<body>" + '"' * padding)
            self.assertEqual(len(text.encode()), 98304)
            project = {**sample, field: text}
            self.assertGreater(len(studio.dumps(project).encode()), 128 * 1024)
            self.assertEqual(studio.check_project(kind, project), project)
            for changes in ({field: text + " "}, {field: sample[field] + "\x00"},
                            {field: sample[field] + "\x1f"}, {"secret": "private"}, {"version": True}):
                with self.subTest(kind=kind, keys=changes.keys()), self.assertRaises(ValueError):
                    studio.check_project(kind, {**sample, **changes}, editing=True)


class SpatialDocuments(unittest.TestCase):
    def test_generated_geometry_and_preserving_existing_parts(self):
        obj = dict(title="海岛", world="harbor", light=1,
                   objects=[0, {"copy": 0, "name": "浮台", "motion": "bob"},
                            ["tube", "栏杆", "#ee5599", [0, 2, 0], 1, 30, "metal", "spin",
                             [[0, 0, 0], [1, 2, 3]]]])
        result = json.loads(studio.result(json.dumps(obj), {"kind": "3d", "base": SCENE}))
        parts = result["project"]["objects"]
        self.assertEqual(parts[0], PART)
        self.assertEqual(parts[1], {**PART, "name": "浮台", "motion": "bob"})
        self.assertEqual(parts[2]["rotation"], [0, 30, 0])
        self.assertEqual(parts[2]["scale"], [1]*3)

    def test_only_bounded_data_and_visible_scenes(self):
        for extra in ({"kind": "script"}, {"name": "<div>"}, {"hidden": True}, {"points":[]},
                      {"color": "red"}, {"scale": [0, 1, 1]}, {"position":[0, float('inf'), 0]},
                      {"kind": "extrude", "points":[[0, 0], [1, 1], [2, 2]]}, {"motion": "unknown"}):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                studio.check_project("3d", {**SCENE, "objects":[{**PART, **extra}]})
        with self.assertRaises(ValueError):
            studio.check_project("3d", {**SCENE, "objects":[{**PART, "kind":"cliff"}]*23})
        self.assertTrue(studio.check_project("3d", {**SCENE, "objects":[]}, editing=True))

    def test_game_rules_and_map_validation(self):
        self.assertEqual(studio.check_project("game", GAME), GAME)
        level = {**GAME, "mode":"maze"}
        self.assertEqual(studio.check_project("game", level), level)
        self.assertEqual(json.loads(studio.result(json.dumps({**level,"title":"迷宫"}), {"kind":"game"}))["project"],level)
        for values in ({"map":["."*20]*12}, {"mode":"maze", "map":["#"*20]*11+["P#*E"+"#"*16]},
                       {"mode":"breaker","map":["."*20]*11+["1"*20]}, {"lives":True}, {"seconds":0},
                       {"map":["P*E"]*12}, {"code":"unused"}, {"map":["P.E"+"."*17]+["."*20]*11}):
            with self.subTest(values=values), self.assertRaises(ValueError):
                studio.check_project("game", {**GAME, **values})

    def test_game_soundtrack_survives_generation_edit_and_publication(self):
        for style in ("arcade", "dream", "adventure", "pulse", "off"):
            for bpm, effects in ((60, "soft"), (180, "retro"), (100, "off")):
                with self.subTest(style=style, bpm=bpm):
                    audio = dict(style=style, bpm=bpm, effects=effects)
                    if style != "off":
                        audio["melody"] = [48, 0, 60, 84] * (4 if bpm == 60 else 8)
                    level = {**GAME, "audio": audio}
                    text = studio.dumps({"title": "海湾", **level})
                    self.assertEqual(json.loads(studio.result(text, {"kind": "game"}))["project"], level)
                    edit = {"kind": "game", "base": level}
                    self.assertIn(studio.dumps(audio), studio.brief(edit))
                    changed = studio.dumps({"title": "修改速度", **GAME, "speed": 1.2})
                    self.assertEqual(json.loads(studio.result(changed, edit))["project"], {**level, "speed": 1.2})
                    data = dict(kind="game", title="海湾", request_id=str(uuid.uuid4()), cover=jpeg(), content=level)
                    self.assertEqual(community.publication(data)["content"], level)

    def test_game_audio_rejects_invalid_and_unbounded_data(self):
        audio = dict(style="arcade", bpm=120, effects="retro")
        invalid = [None, {}, [], {"style": "off"}, {**audio, "url": "unused"}, {**audio, "style": "mp3"},
                   {**audio, "effects": False}, {**audio, "bpm": 59}, {**audio, "bpm": 181}, {**audio, "bpm": 100.5}]
        invalid.extend({**audio, "melody": notes} for notes in (
            None, "track", [61] * 15, [64] * 17, [72] * 33, [False] * 16, [60.5] * 16, [47] * 16, [85] * 32))
        for value in invalid:
            level = {**GAME, "audio": value}
            with self.subTest(value=value), self.assertRaises(ValueError):
                studio.brief({"kind": "game", "base": level})
            with self.subTest(value=value), self.assertRaises(CommunityError):
                community.publication(dict(kind="game", title="测试", request_id=str(uuid.uuid4()), cover=jpeg(), content=level))

    def test_only_model_audio_can_fall_back_and_game_must_still_be_valid(self):
        audio = dict(style="pulse", bpm=138, effects="off")
        obj = {"title": "测试", **GAME, "audio": {**audio, "melody": [64, 0]}}
        generated = json.loads(studio.result(studio.dumps(obj), {"kind": "game"}))
        self.assertEqual(generated["project"], {**GAME, "audio": audio})
        obj["audio"] = {"style": "unknown"}
        self.assertEqual(json.loads(studio.result(studio.dumps(obj), {"kind": "game"}))["project"], GAME)
        with self.assertRaises(ValueError):
            studio.result(studio.dumps({**obj, "map": []}), {"kind": "game"})

    def test_community_requires_thumbnail_and_excludes_private_input(self):
        for kind, content in (("3d",SCENE), ("game",GAME)):
            data = dict(kind=kind, title="作品", request_id=str(uuid.uuid4()), cover=jpeg(), content=content)
            published = community.publication(data)
            self.assertEqual(published["content"],content)
            self.assertIsNone(published["remix_of"])
            for extra in ({"cover":"broken"}, {"prompt":"private"}, {"reference":jpeg()},
                          {"content":{**content,"extra":"unsupported"}}, {"remix_of":"unknown"}):
                with self.assertRaises(CommunityError):
                    community.publication({**data, **extra})


class StudioChat(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        server = SimpleNamespace(ALLOWED_ORIGINS=[], ProviderError=type("ProviderError",(Exception,),{}),
                                 require_authenticated_user=lambda:SimpleNamespace(id="owner"), enforce_rate_limit=Mock())
        app.register_blueprint(chat.create_chat_blueprint(server))
        self.client = app.test_client()
        self.body = dict(request_id=str(uuid.uuid4()), model=studio.MODEL, studio={"kind":"3d"},
                         messages=[{"role":"user","content":"海边的风车"}])
        self.enterContext(patch.object(chat.models,"model_settings",return_value=("example","test")))
        self.rpc = self.enterContext(patch.object(chat,"rpc"))
        self.provider = self.enterContext(patch.object(chat.models,"provider_reply"))

    def test_request_category_is_derived_from_verified_mode_before_reservation(self):
        body = {k:v for k,v in self.body.items() if k != "studio"}
        self.rpc.return_value = {"leader":False, "request":{"status":"processing"}}
        for fields,expected in [
            ({}, "chat"), ({"assistant":"blender"}, "blender"),
            ({"studio":{"kind":"3d"}}, "3d_demo"), ({"studio":{"kind":"game"}}, "game_demo"),
            ({"studio":{"kind":"3d","format":"three","base":THREE}}, "3d_free"),
            ({"studio":{"kind":"game","format":"html"}}, "game_free"),
            ({"studio":{"kind":"3d","format":"three","demo":True}}, "3d_demo"),
            ({"studio":{"kind":"game","format":"html","demo":True}}, "game_demo"),
        ]:
            with self.subTest(kind=expected):
                result = self.client.post("/api/chat/messages", json={**body,**fields})
                self.assertEqual(result.status_code, 200)
                self.assertEqual(self.rpc.call_args.args[1]["p_kind"], expected)
        self.rpc.reset_mock()
        for bad in ({**self.body,"assistant":"blender"}, {**body,"assistant":"game_free"}):
            self.assertEqual(self.client.post("/api/chat/messages", json=bad).status_code, 400)
        self.rpc.assert_not_called()
        self.provider.assert_not_called()

    def test_estimate_matches_server_bounds_and_vision(self):
        config = self.client.get("/api/chat/config").json["studio"]
        self.assertEqual(set(config), {"html", "three", "game", "3d"})
        for kind,base in (("3d",SCENE),("game",GAME),("3d",THREE),("game",HTML)):
            doc = dict(kind=kind, base=base, reference=jpeg())
            if base.get("mode") in {"html", "three"}:
                doc["format"] = base["mode"]
            key = doc.get("format", kind)
            model_body,bound = chat.prepare({**self.body, "studio":doc})
            self.assertEqual(model_body["max_completion_tokens"],config[key]["output_bound"])
            self.assertEqual(model_body["messages"][1]["content"][1]["type"],"image_url")
            self.assertEqual(bound, config[key]["input_overhead"] + config[key]["image_bound"] +
                             len(("海边的风车\n当前作品数据：\n"+studio.dumps(base)).encode()))
        self.assertEqual(chat.prepare({k:v for k,v in self.body.items() if k!="studio"})[0]["max_completion_tokens"],chat.OUTPUT_LIMIT)

    def test_bad_input_rejected_before_reservation(self):
        for studio_doc in ({}, {"kind":"other"}, {"kind":"game","base":SCENE},
                           {"kind":"game","format":"three"}, {"kind":"3d","format":"html"},
                           {"kind":"game","demo":True}, {"kind":"game","format":"html","demo":"true"},
                           {"kind":"game","format":"raw"}, {"kind":"game","format":None},
                           {"kind":"game","base":HTML}, {"kind":"3d","base":THREE},
                           {"kind":"3d","format":"three","base":SCENE}, {"kind":"game","format":"html","base":GAME},
                           {"kind":"3d","format":"three","base":HTML}, {"kind":"game","format":"html","base":THREE},
                           {"kind":"game", "base":{**GAME, "audio":{"style":"unknown"}}},
                           {"kind":"3d","reference":"bad"}, {"kind":"3d","script":"x"}):
            response = self.client.post("/api/chat/messages",json={**self.body,"studio":studio_doc})
            self.assertEqual(response.status_code,400)
        self.rpc.assert_not_called()
        self.provider.assert_not_called()

    def test_source_results_are_validated_before_settlement_and_only_final_data_is_returned(self):
        for kind, sample, content in (("3d", THREE, THREE["code"] + "\n// END_SCENE"),
                                      ("game", HTML, HTML["html"])):
            options = {"kind": kind, "format": sample["mode"]}
            for valid in (True, False):
                def generated(*args, **kwargs):
                    yield "private fragment"
                    return {"content": content if valid else content[:-5], "usage": {"status": "confirmed"}}
                self.provider.side_effect = generated
                self.rpc.side_effect = [{"leader": True}, {"request": {"status": "succeeded" if valid else "failed"}}]
                response = self.client.post("/api/chat/messages", json={**self.body, "studio": options},
                                            headers={"Accept": "application/x-ndjson"})
                self.assertNotIn(b"private fragment", response.data)
                self.assertEqual(self.rpc.call_args_list[-2].args[1]["p_output_bound"], 16000)
                finish = self.rpc.call_args.args[1]
                if valid:
                    self.assertEqual(json.loads(finish["p_result"]["reply"])["project"], sample)
                    self.assertIsNone(finish["p_error_code"])
                else:
                    self.assertIsNone(finish["p_result"])
                    self.assertEqual(finish["p_error_code"], "AI_CHAT_RESULT_INVALID")
        self.assertEqual(self.provider.call_count, 4)

    def test_deduplicated_stream_and_private_fragments(self):
        def answer(*args, **kwargs):
            yield "unvalidated fragment"
            return {"content":json.dumps({"title":"finished",**SCENE}), "usage":{"status":"confirmed"}}
        self.provider.side_effect=answer
        finished={"request":{"status":"succeeded","reply":studio.dumps({"title":"finished","project":SCENE})}}
        self.rpc.side_effect=[{"leader":True},finished,finished,finished]
        result=self.client.post("/api/chat/messages",json=self.body,headers={"Accept":"application/x-ndjson"})
        self.assertNotIn(b"unvalidated",result.data)
        self.assertEqual(json.loads(result.data.strip().splitlines()[-1])["status"],"succeeded")
        self.assertEqual(self.rpc.call_args_list[0].args[1]["p_output_bound"],studio.OUTPUT["3d"])
        self.assertEqual(self.rpc.call_args_list[1].args[1]["p_result"]["reply"],finished["request"]["reply"])
        self.assertEqual(self.client.post("/api/chat/messages",json=self.body).json,finished["request"])
        self.assertEqual(self.client.get("/api/chat/requests/"+self.body["request_id"]).json,finished["request"])
        self.provider.assert_called_once()
        self.assertEqual([c.args[0] for c in self.rpc.call_args_list],["begin","finish","begin","read"])

    def test_invalid_model_reply_is_not_a_billable_result(self):
        def answer(*args,**kwargs):
            if args[2]["stream"]:
                yield "invalid"
            return {"content":'{"title":"未完成","world":"mist","objects":[]}',"usage":{"status":"confirmed"}}
        self.provider.side_effect=answer
        self.rpc.side_effect=[{"leader":True},{"request":{"status":"failed"}}]
        result=self.client.post("/api/chat/messages",json=self.body)
        self.assertEqual(result.json["status"],"failed")
        self.assertIsNone(self.rpc.call_args.args[1]["p_result"])
        self.assertEqual(self.rpc.call_args.args[1]["p_error_code"],"AI_CHAT_RESULT_INVALID")
        self.provider.assert_called_once()
