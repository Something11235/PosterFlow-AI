"""Local-only format and billing checks for the interactive workspaces."""
import json
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask

from backend import chat_routes as chat, community_routes as community, spatial_projects as studio
from backend.community_store import CommunityError
from backend.context_tokens import count_tokens
from tests.spatial_samples import GAME, HTML, PART, SCENE, SCENE_PAGE, THREE, jpeg


class FreeFormDocuments(unittest.TestCase):
    def test_approval_only_keeps_a_valid_reviewed_base_and_does_not_copy_source_into_the_receipt(self):
        from tests.test_game_files import GAME as multi
        for kind, sample in (("game", GAME), ("3d", SCENE), ("game", HTML), ("3d", THREE),
                             ("3d", SCENE_PAGE), ("game", multi)):
            doc = {"kind": kind, "base": sample}
            if sample.get("mode") in ("html", "three"):
                doc["format"] = sample["mode"]
            if "files" in sample:
                doc["multifile"] = True
            reviewed = {**doc, "review": True}
            with self.subTest(kind=kind, fmt=sample.get("mode")):
                self.assertIn("PF_STUDIO_PASS", studio.brief(reviewed))
                self.assertNotIn("PF_STUDIO_PASS", studio.brief(doc))
                self.assertEqual(json.loads(studio.result(" PF_STUDIO_PASS\n", reviewed)), {"approved": True})
                with self.assertRaises(ValueError):
                    studio.result("PF_STUDIO_PASS", doc)
                with self.assertRaises(ValueError):
                    studio.result("PF_STUDIO_PASS please", reviewed)
                for bad in ({**reviewed, "review": 1}, {**reviewed, "continuation": "<html>"},
                            {k: v for k, v in reviewed.items() if k != "base"}):
                    with self.assertRaises(ValueError):
                        studio.brief(bad)
        broken = {"kind": "game", "format": "html", "base": {**HTML, "html": "<html>"}, "review": True}
        with self.assertRaises(ValueError):
            studio.result("PF_STUDIO_PASS", broken)
        revised = studio.result(studio.dumps({"edits": [{"before": "score=0", "after": "score=1"}]}),
                                 {"kind": "game", "format": "html", "base": HTML, "review": True})
        self.assertIn("score=1", json.loads(revised)["project"]["html"])

    def test_3d_html_document_uses_its_own_runtime_and_requires_complete_inline_scripts(self):
        doc = {"kind": "3d", "format": "html"}
        prompt = studio.brief(doc)
        self.assertIn("window.THREE", prompt)
        self.assertIn("window.OrbitControls", prompt)
        self.assertIn("@preview box", prompt)
        self.assertNotIn("END_SCENE", prompt)
        self.assertNotIn("游戏", prompt)
        html = SCENE_PAGE["html"]
        expected = {"title": "星球", "project": SCENE_PAGE}
        self.assertEqual(studio.check_project("3d", SCENE_PAGE), SCENE_PAGE)
        self.assertEqual(json.loads(studio.result(html, doc)), expected)
        no_title = html.replace("<title>星球</title>", "")
        self.assertEqual(json.loads(studio.result(no_title, doc))["title"], "未命名场景")
        self.assertEqual(json.loads(studio.result(no_title, {**doc, "kind": "game"}))["title"], "未命名游戏")
        prefix = studio.checkpoint_source(html[:-16], doc)
        self.assertTrue(prefix)
        resume = dict(doc, continuation=prefix)
        self.assertIn("window.THREE", studio.brief(resume))
        self.assertEqual(json.loads(studio.result(html[len(prefix):], resume)), expected)
        for bad in (html[:-7], html.replace("<script>", '<script src="https://example.invalid/x.js"></script><script>'),
                    html.replace("<script>", '<script src="scene.js"></script><script>'),
                    html.replace("<script>", '<script type="application/json">')):
            with self.assertRaises(ValueError):
                studio.result(bad, doc)
        from tests.test_game_files import GAME as multi
        with self.assertRaises(ValueError):
            studio.check_project("3d", multi)
        with self.assertRaises(ValueError):
            studio.brief(dict(doc, base=multi))

    def test_3d_html_scoped_edit_repair_and_patch_continuation(self):
        html = SCENE_PAGE["html"]
        doc = {"kind": "3d", "format": "html", "base": SCENE_PAGE}
        before, after = "0x112233", "0xff3311"
        change = studio.dumps({"edits": [{"before": before, "after": after}]})
        left = html.encode().index(before.encode())
        read = {"file": "index.html", "start": left, "end": left + len(before)}
        for options in (doc, dict(doc, repair=True), dict(doc, reads=[read])):
            prefix = studio.checkpoint_source(change[:-6], options)
            self.assertTrue(prefix)
            resume = dict(options, continuation=prefix)
            self.assertIn("window.OrbitControls", studio.brief(resume))
            expected = html.replace(before, after)
            for settings, reply in ((options, change), (resume, change[len(prefix):])):
                project = json.loads(studio.result(reply, settings))["project"]
                self.assertEqual(project, {**SCENE_PAGE, "html": expected})
        excerpt = dict(doc, reads=[read])
        self.assertNotIn("new THREE.Scene()", studio.brief(excerpt))
        with self.assertRaises(ValueError):
            studio.result(change.replace(before, "new THREE.Scene()"), excerpt)
        with self.assertRaises(ValueError):
            studio.brief(dict(doc, reads=[dict(read, file="scene.js")]))
        injected = {"before": "<script>", "after": '<script src="https://example.invalid/a.js"></script><script>'}
        with self.assertRaises(ValueError):
            studio.result(studio.dumps({"edits": [injected]}), doc)

    def test_preview_annotations_belong_only_in_full_source_instructions(self):
        for kind, sample, prefix, marker in [
            ("game", HTML, "<html>", "// @preview rect x y 宽 高 #RRGGBB 名称"),
            ("3d", THREE, "// 标题：海边", "// @preview box x y z 宽 高 深 #RRGGBB 名称"),
        ]:
            doc = {"kind": kind, "format": sample["mode"]}
            self.assertIn(marker, studio.brief(doc))
            self.assertIn(marker, studio.brief({**doc, "continuation": prefix}))
            self.assertNotIn("@preview", studio.brief({"kind": kind}))
            self.assertNotIn("@preview", studio.brief({**doc, "base": sample, "repair": True}))
            self.assertNotIn("@preview", studio.brief({**doc, "base": sample, "continuation": '{"edits":['}))
        game = studio.brief({"kind": "game", "format": "html", "multifile": True})
        self.assertIn("<!-- @preview rect x y 宽 高 #RRGGBB 名称 -->", game)
        self.assertIn("<<<FILE index.html>>>", game)
        self.assertIn("960×540", game)

    def test_existing_game_accepts_targeted_edits_without_replacing_unchanged_code(self):
        options = {"kind": "game", "format": "html", "base": HTML}
        patch_text = json.dumps({"edits":[{"before":"score=0","after":"score=10"}]})
        edited = json.loads(studio.result(patch_text, options))["project"]
        self.assertEqual(edited["html"], HTML["html"].replace("score=0", "score=10"))
        self.assertEqual(json.loads(studio.result(HTML["html"], options))["project"], HTML)
        with self.assertRaises(ValueError):
            studio.result(patch_text.replace("score=0", "score=9999"), options)
        with self.assertRaises(ValueError):
            studio.result(patch_text, {"kind": "game", "format": "html"})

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

    def test_three_namespace_alias_needs_a_declaration_and_matching_member(self):
        for declaration, alias in [
            ("const T=THREE, scale=2;", "T"),
            ("  let _view9 = THREE ;", "_view9"),
            ("var $kit$ = THREE\r\n", "$kit$"),
            ("const n=1;const SceneLib=THREE", "SceneLib"),
        ]:
            code = "// 标题：湖畔\n" + declaration + "\nconst root = new " + alias + " . Group();\nscene.add(root);"
            project = {**THREE, "code": code}
            self.assertEqual(studio.check_project("3d", project), project)
            raw = code + "\n// END_SCENE"
            result = studio.result(raw, {"kind": "3d", "format": "three"})
            self.assertEqual(json.loads(result)["project"], project)
        for bad in [
            "scene.add(new T.Group());", "const T=THREE; scene.add(root);",
            "const T=THREE; scene.add(new TT.Group());", "const T=THREE; scene.add(new obj.T.Group());",
            "const T=THREE2; scene.add(new T.Group());", "const T=THREE || {}; scene.add(new T.Group());",
            "// const T=THREE;\nscene.add(new T.Group());", "let T=THREE; new T.Group();",
            "const T=THREE; scene.add(new T.Group());\nexport default T;",
            "const T=THREE; scene.add(new T.Group());\n<script>bad()</script>",
        ]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                studio.check_three_scene({**THREE, "code": bad})

    def test_long_resumed_scene_accepts_alias_declared_before_visible_tail(self):
        code = "// 标题：湖畔\nconst T=THREE, size=2;\nconst root=new T.Group();\nscene.add(root);\n"
        code += "//" + "x" * (71281 - len(code) - 3) + "\n"
        for extra in ({}, {"tail_start": len(code.encode()) - 48 * 1024}):
            options = {"kind": "3d", "format": "three", "continuation": code, **extra}
            if extra:
                self.assertNotIn("const T=", studio.brief(options))
            reply = studio.result("root.add(new T.Group());\n// END_SCENE", options)
            self.assertEqual(json.loads(reply)["project"]["code"], code + "root.add(new T.Group());")

    def test_free_form_source_byte_limit_independent_of_json_escaping(self):
        for kind, sample, field in (("3d", THREE, "code"), ("game", HTML, "html")):
            text = sample[field]
            padding = 1024 * 1024 - len(text.encode())
            if kind == "3d":
                text += "\n//" + '"' * (padding-3)
            else:
                text = text.replace("<body>", "<body>" + '"' * padding)
            self.assertEqual(len(text.encode()), 1024 * 1024)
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

    def test_studio_reasoning_levels_match_chat_including_search_and_continuations(self):
        config = self.client.get("/api/chat/config").json
        model = next(row for row in config["models"] if row["id"] == studio.MODEL)
        self.assertEqual(config["default_effort"], "high")
        self.assertEqual(model["efforts"], ["low", "medium", "high", "xhigh", "max"])
        for kind, fmt, prefix in (("3d", "three", "// 标题：海岛"), ("game", "html", "<html>")):
            for doc in ({"kind": kind}, {"kind": kind, "format": fmt},
                        {"kind": kind, "format": fmt, "continuation": prefix}):
                data = {**self.body, "studio": doc}
                self.assertEqual(chat.prepare(data)[0]["reasoning_effort"], "high")
                for effort in ["auto", *model["efforts"]]:
                    with self.subTest(doc=doc, effort=effort):
                        body, _ = chat.prepare({**data, "reasoning_effort": effort, "web_search": "auto"})
                        search = chat.chat_search.options(body, doc)
                        if effort == "auto":
                            self.assertNotIn("reasoning_effort", body)
                            self.assertNotIn("reasoning", search)
                        else:
                            self.assertEqual(body["reasoning_effort"], effort)
                            self.assertEqual(search["reasoning"], {"effort": effort})
                rejected = self.client.post("/api/chat/messages", json={**data, "reasoning_effort": "none"})
                self.assertEqual(rejected.status_code, 400)
                self.assertEqual(rejected.json["code"], "AI_CHAT_INPUT_INVALID")
        self.rpc.assert_not_called()
        self.provider.assert_not_called()

    def test_request_category_is_derived_from_verified_mode_before_reservation(self):
        body = {k:v for k,v in self.body.items() if k != "studio"}
        self.rpc.return_value = {"leader":False, "request":{"status":"processing"}}
        for fields,expected in [
            ({}, "chat"), ({"assistant":"blender"}, "blender"),
            ({"studio":{"kind":"3d"}}, "3d_demo"), ({"studio":{"kind":"game"}}, "game_demo"),
            ({"studio":{"kind":"3d","format":"three","base":THREE}}, "3d_free"),
            ({"studio":{"kind":"3d","format":"html"}}, "3d_free"),
            ({"studio":{"kind":"3d","format":"html","base":SCENE_PAGE,"repair":True}}, "3d_free"),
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

    def assert_project_tokens(self, body, bound, base, rates, overhead):
        user_tokens = count_tokens(studio.MODEL, self.body["messages"][0]["content"])
        system_tokens = count_tokens(studio.MODEL, body["messages"][0]["content"])
        self.assertEqual(bound, 144 + system_tokens + user_tokens + chat.VISION_BOUND)
        project_tokens = count_tokens(studio.MODEL, "\n当前作品数据：\n" + studio.dumps(base))
        # The estimate tokenizes the project separately, so the join may split a token.
        estimate = rates[overhead] + rates["image_bound"] + user_tokens + project_tokens
        self.assertAlmostEqual(bound, estimate, delta=2)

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
            self.assert_project_tokens(model_body, bound, base, config[key], "input_overhead")
            _, reviewed_bound = chat.prepare({**self.body, "studio": {**doc, "review": True}})
            self.assertAlmostEqual(reviewed_bound - bound, config[key]["review_overhead"], delta=2)
        self.assertEqual(chat.prepare({k:v for k,v in self.body.items() if k!="studio"})[0]["max_completion_tokens"],chat.OUTPUT_LIMIT)

    def test_3d_html_context_costs_match_distinct_prompts(self):
        rates = self.client.get("/api/chat/config").json["studio"]["html"]
        page = {"kind": "3d", "format": "html"}
        for mode, extra in [
            ("input", {}), ("continuation", {"continuation": "<html><body>"}),
            ("repair", {"base": SCENE_PAGE, "repair": True}),
            ("patch_continuation", {"base": SCENE_PAGE, "continuation": '{"edits":['}),
        ]:
            body, bound = chat.prepare({**self.body, "studio": {**page, **extra}})
            expected = rates["scene"][mode + "_overhead"] + count_tokens(studio.MODEL, self.body["messages"][0]["content"])
            if "base" in extra:
                expected += count_tokens(studio.MODEL, "\n当前作品数据：\n" + studio.dumps(SCENE_PAGE))
            if "continuation" in extra:
                expected += count_tokens(studio.MODEL, "\n续写前缀：\n" + extra["continuation"])
            self.assertAlmostEqual(bound, expected, delta=3)
            self.assertEqual(body["max_completion_tokens"], rates["output_bound"])

    def test_multiple_references_and_notes(self):
        image = jpeg()
        for kind, fmt in (("3d", "three"), ("game", "html")):
            doc = dict(kind=kind, format=fmt)
            data = {**self.body, "studio":doc, "messages":[{"role":"user","content":"参考图2\n附件 log.txt\n故障"}]}
            _, bound = chat.prepare(data)
            doc["references"] = [image] * 10
            body, total = chat.prepare(data)
            parts = body["messages"][1]["content"]
            self.assertEqual(total, bound + 10 * chat.VISION_BOUND)
            self.assertEqual(parts[0]["text"], data["messages"][0]["content"])
            self.assertEqual([p["type"] for p in parts[1:]], ["image_url"] * 10)
            for extra in ({"reference":image}, {"references":[image]*11}, {"references":image},
                          {"references":[]}, {"references":[image, "bad"]}, {"references":[None]}):
                response = self.client.post("/api/chat/messages", json={**data,"studio":{**doc,**extra}})
                self.assertEqual(response.status_code, 400)
        self.rpc.assert_not_called()
        self.provider.assert_not_called()

    def test_repair_with_screenshot_edits_only_matching_source(self):
        config = self.client.get("/api/chat/config").json["studio"]
        for kind, base, key, old, new in (
            ("3d", {**THREE,"code":THREE["code"]+"\nbox(entry,0,.202,.738,. fifty||.5,.083,.25,0xc8b89a);"}, "code", ". fifty||.5", "0.5"),
            ("game", HTML, "html", "score=0", "score=1"),
        ):
            doc = dict(kind=kind, format=base["mode"], base=base, reference=jpeg(), repair=True)
            body, bound = chat.prepare({**self.body, "studio":doc})
            rates = config[base["mode"]]
            self.assert_project_tokens(body, bound, base, rates, "repair_overhead")
            self.assertEqual(body["messages"][1]["content"][1]["type"], "image_url")
            reply = studio.result(json.dumps({"edits":[{"before":old,"after":new}]}), doc)
            self.assertEqual(json.loads(reply)["project"][key], base[key].replace(old,new))
            self.assertIn(old, base[key])

    def test_repair_stream_only_settles_complete_merged_project(self):
        for kind, base, key, source in (("3d",THREE,"code","BoxGeometry"),("game",HTML,"html","score=0")):
            doc = dict(kind=kind, format=base["mode"], base=base, reference=jpeg(), repair=True)
            for valid in (True, False):
                replacement = "SphereGeometry" if kind == "3d" else "score=1"
                def generated(*args, **kwargs):
                    yield "private edit"
                    edit = dict(before=source if valid else "no match",after=replacement)
                    return {"content":json.dumps({"edits":[edit]}),"usage":{"status":"confirmed"}}
                self.provider.side_effect = generated
                self.rpc.side_effect = [{"leader":True},{"request":{"status":"succeeded" if valid else "failed"}}]
                response = self.client.post("/api/chat/messages", json={**self.body, "studio":doc},
                                            headers={"Accept":"application/x-ndjson"})
                self.assertNotIn(b"private edit",response.data)
                finish = self.rpc.call_args.args[1]
                if valid:
                    result = json.loads(finish["p_result"]["reply"])
                    self.assertEqual(result["project"][key],base[key].replace(source,replacement))
                else:
                    self.assertIsNone(finish["p_result"])
                    self.assertEqual(finish["p_error_code"],"AI_CHAT_RESULT_INVALID")

    def test_repair_rejects_ambiguous_missing_or_overlapping_edits(self):
        doc = dict(kind="3d", format="three", base=THREE, repair=True)
        for matches in ([], ["THREE"], ["missing"], ["scene.add","scene"], ["scene.add"]):
            with self.assertRaises(ValueError):
                studio.result(json.dumps({"edits":[dict(before=s,after="X") for s in matches]}), doc)
        for bad in (dict(kind="game",repair=True),dict(kind="3d",format="three",repair=True),
                    {**doc,"repair":"true"},dict(kind="3d",base=SCENE,repair=True)):
            with self.assertRaises(ValueError):
                studio.brief(bad)

    def test_long_descriptions_preserve_the_tail_for_all_studio_modes(self):
        text = "风吹过海面。" * 3600 + "结尾的指令也要保留"
        for doc in ({"kind":"3d"}, {"kind":"game"}, {"kind":"3d","format":"three"},
                    {"kind":"game","format":"html"}, {"kind":"game","format":"html","demo":True}):
            body, bound = chat.prepare({**self.body, "studio":doc, "messages":[{"role":"user","content":text}]})
            self.assertEqual(body["messages"][1]["content"], text)
            self.assertEqual(bound, 144 + count_tokens(studio.MODEL, body["messages"][0]["content"])
                             + count_tokens(studio.MODEL, text))
            self.assertLess(bound, len(text.encode()))

    def test_capacity_accounts_for_project_before_reservation(self):
        doc = {"kind":"game", "format":"html", "base":HTML}
        config = self.client.get("/api/chat/config").json["studio"]["html"]
        self.assertEqual(config["input_limit"], 250000)
        self.assertTrue(config["token_budget"])
        self.assertEqual((config["body_limit"], config["request_limit"]), (4300000, 4300000))
        room = config["input_limit"] - 144 - count_tokens(studio.MODEL, studio.brief(doc))
        at_limit = "cat" + " cat" * (room - 1)
        data = {**self.body, "studio":doc, "messages":[{"role":"user","content":at_limit}]}
        self.assertEqual(chat.prepare(data)[1], config["input_limit"])
        data["messages"][0]["content"] = at_limit + " cat"
        response = self.client.post("/api/chat/messages",json=data)
        self.assertEqual(response.status_code,413)
        self.assertEqual(response.json["code"],"STUDIO_INPUT_TOO_LARGE")
        data["messages"][0]["content"] = "x" * config["body_limit"]
        response = self.client.post("/api/chat/messages",json=data)
        self.assertEqual(response.status_code,413)
        self.assertTrue(response.json["message"])
        self.rpc.assert_not_called()
        self.provider.assert_not_called()

    def test_bad_input_rejected_before_reservation(self):
        for studio_doc in ({}, {"kind":"other"}, {"kind":"game","base":SCENE},
                           {"kind":"game","format":"three"}, {"kind":"3d","format":"html","demo":True},
                           {"kind":"3d","format":"html","multifile":True}, {"kind":"3d","base":SCENE_PAGE},
                           {"kind":"3d","format":"html","base":SCENE_PAGE,"target_file":"index.html"},
                           {"kind":"3d","format":"html","base":THREE}, {"kind":"3d","format":"html","base":SCENE},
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
                self.assertEqual(self.rpc.call_args_list[-2].args[1]["p_output_bound"], 128000)
                finish = self.rpc.call_args.args[1]
                if valid:
                    self.assertEqual(json.loads(finish["p_result"]["reply"])["project"], sample)
                    self.assertIsNone(finish["p_error_code"])
                else:
                    self.assertIsNone(finish["p_result"])
                    self.assertEqual(finish["p_error_code"], "AI_CHAT_RESULT_INVALID")
        self.assertEqual(self.provider.call_count, 4)

    def test_game_timeout_exposes_only_progress_and_never_settles_a_partial_version(self):
        def interrupted(endpoint, key, options, deadline, **kwargs):
            self.assertEqual(deadline, 100 + chat.SOURCE_TIMEOUT)
            yield "partial unpublished code"
            clock.return_value += 610
            self.assertGreater(deadline, clock.return_value)
            yield "still not a complete game"
            clock.return_value = deadline
            raise chat.models.TavernError("TAVERN_RESULT_UNKNOWN", "timeout", 502)
        self.provider.side_effect = interrupted
        self.rpc.side_effect = [{"leader":True},{"request":{"status":"failed","error_code":"AI_CHAT_TIMEOUT"}}]
        data = {**self.body, "web_search":"auto", "studio":{"kind":"game","format":"html","base":HTML}}
        with patch.object(chat.time, "monotonic", return_value=100) as clock:
            response = self.client.post("/api/chat/messages", json=data, headers={"Accept":"application/x-ndjson"})
            packets = [json.loads(line) for line in response.data.splitlines() if line]
        self.assertEqual([p["text"] for p in packets[:-1]], [".", "."])
        self.assertEqual(packets[-1]["error_code"], "AI_CHAT_TIMEOUT")
        self.assertIsNone(self.rpc.call_args.args[1]["p_result"])
        self.assertEqual(self.rpc.call_args.args[1]["p_error_code"], "AI_CHAT_TIMEOUT")
        self.provider.assert_called_once()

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
