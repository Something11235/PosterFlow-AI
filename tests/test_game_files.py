"""Game file protocol, isolated edits, continuation and public project checks."""
import copy
import json
import unittest
import uuid
from types import SimpleNamespace

from flask import Flask

from backend import chat_routes, community_routes, spatial_projects as spatial
from backend.community_store import CommunityError
from backend.context_tokens import count_tokens
from tests.spatial_samples import HTML, THREE, jpeg

INDEX = ('<!doctype html><html><head><title>星 &amp; 海</title><link href="./style.css" rel="stylesheet">'
         '</head><body><script src="levels.js"></script><script src="./main.js"></script></body></html>')
GAME = {"version": 1, "mode": "html", "html": INDEX, "files": [
    {"name": "style.css", "content": "body{color:teal}"},
    {"name": "levels.js", "content": "const levels = [3,7];"},
    {"name": "main.js", "content": "start(levels);"},
]}
NEW = {"kind": "game", "format": "html", "multifile": True}
EDIT = {**NEW, "base": GAME}
TARGET = {**EDIT, "target_file": "levels.js"}
PART = f"<<<FILE index.html>>>\n{INDEX}\n<<<FILE style.css>>>\nbody{{color:teal}}\n<<<FILE levels.js>>>\nconst levels = "
REST = "[3,7];\n<<<FILE main.js>>>\nstart(levels);\n<<<END>>>"


class GameFiles(unittest.TestCase):
    def test_create_and_continue_without_treating_entry_as_completed_game(self):
        self.assertIn("<<<FILE", spatial.brief(NEW))
        self.assertEqual(spatial.checkpoint_source(PART, NEW), PART)
        self.assertIsNone(spatial.checkpoint_source(PART + REST, NEW))
        for offset in [30, len(INDEX)+25, len(PART), len(PART)+14]:
            value = PART + REST
            options = {**NEW, "continuation": value[:offset]}
            self.assertTrue(spatial.brief(options).endswith(value[:offset]))
            for response in (value[offset:], value):
                reply = json.loads(spatial.result(response, options))
                self.assertEqual(reply, {"title": "星 & 海", "project": GAME})
        for bad in [PART, PART+REST+"\nextra", PART+REST.replace("main.js", "levels.js"),
                    PART+REST.replace("main.js", "lib/main.js"), PART+REST.replace("start(levels);", ""),
                    PART+REST.replace("<<<END>>>", "<<<FILE index.html>>>\nnew\n<<<END>>>")]:
            with self.assertRaises(ValueError):
                spatial.result(bad, NEW)

    def test_only_returned_files_replace_the_base_and_target_is_enforced(self):
        base = copy.deepcopy(GAME)
        single = "<<<FILE levels.js>>>\nconst levels = [1,2];\n<<<END>>>"
        for request in (TARGET, EDIT, {**TARGET, "continuation": single[:30]}):
            answer = json.loads(spatial.result(single, request))["project"]
            self.assertEqual(answer["files"][1]["content"], "const levels = [1,2];")
            answer["files"][1] = base["files"][1]
            self.assertEqual(answer, base)
        for bad in [single.replace("levels.js", "main.js"), PART+REST, HTML["html"],
                    single.replace("<<<END>>>", "<<<FILE extra.js>>>\nstart();\n<<<END>>>")]:
            with self.assertRaises(ValueError):
                spatial.result(bad, TARGET)
        self.assertEqual(GAME, base)
        self.assertIsNone(spatial.checkpoint_source("<<<FILE main.js>>>\nlet x", TARGET))
        self.assertIsNone(spatial.checkpoint_source("<html>", EDIT))
        for bad in [dict(NEW, target_file="index.html"),dict(NEW, base=HTML),
                    dict(TARGET, target_file="missing.js"),dict(TARGET, target_file=["main.js"]),
                    dict(TARGET, continuation=PART),dict(TARGET, continuation=single),
                    dict(NEW, multifile=False),dict(NEW, kind="3d", format="three")]:
            with self.assertRaises(ValueError):
                spatial.brief(bad)

    def test_exact_file_and_source_limits_and_target_must_already_exist(self):
        extra = [{"name": f"extra{i}.js", "content": ""} for i in range(96)]
        index = INDEX.replace("</body>", "".join(f'<script src="{item["name"]}"></script>' for item in extra) + "</body>")
        project = dict(GAME, html=index, files=[*GAME["files"], *extra])
        available = spatial.SOURCE_BYTES - len(index.encode()) - sum(len(f["content"].encode()) for f in project["files"])
        extra[0]["content"] = "//" + "风" * ((available-2)//3) + " " * ((available-2)%3)
        self.assertEqual(spatial.check_project("game", project), project)
        self.assertEqual(len(spatial.game_files.documents(project)), 100)
        with self.assertRaises(ValueError):
            spatial.game_files.documents(dict(project, files=[*project["files"], {"name":"extra.js","content":""}]))
        extra[0]["content"] += "x"
        with self.assertRaises(ValueError):
            spatial.check_project("game", project)
        bogus = dict(EDIT, target_file="missing.js")
        self.assertIsNone(spatial.checkpoint_source("<<<FILE missing.js>>>\nplay()", bogus))

    def test_repairs_are_atomic_and_confined_to_valid_files(self):
        edit = {"file":"levels.js","before":"[3,7]","after":"[4,5]"}
        main = {"file":"main.js","before":"start","after":"play"}
        for options in (dict(TARGET,repair=True),TARGET):
            reply = json.loads(spatial.result(json.dumps({"edits":[edit]}),options))
            self.assertEqual(reply["project"]["files"][1]["content"],"const levels = [4,5];")
            for edits in [[edit,main],[dict(edit,file="none.js")],[edit,edit],[dict(edit,before="missing")]]:
                with self.assertRaises(ValueError):
                    spatial.result(json.dumps({"edits":edits}),options)
        both = json.loads(spatial.result(json.dumps({"edits":[edit,main]}),dict(EDIT,repair=True)))
        self.assertEqual(both["project"]["files"][2]["content"],"play(levels);")
        self.assertEqual(GAME["files"][2]["content"],"start(levels);")

    def test_validate_public_source_and_reject_hidden_content(self):
        post = dict(kind="game", title="测试", request_id=str(uuid.uuid4()), cover=jpeg(), content=GAME)
        self.assertEqual(community_routes.publication(post)["content"],GAME)
        for value in [dict(GAME,files=None),dict(GAME,files=[]),dict(GAME,secret="x"),
                      *[dict(GAME,html=INDEX.replace('src="levels.js"', replacement)) for replacement in (
                          'src="https://example.org/levels.js"', 'src="extra.js"', 'src="style.css"',
                          'src="levels.js" defer', 'src="levels.js" type="module"', 'src="main.js"')],
                      *[dict(GAME,files=[*GAME["files"],file]) for file in (
                          {"name":"MAIN.js","content":"x"},{"name":"extra.js","content":"unused"},
                          {"name":"../demo.js","content":"x"},{"name":"con.js","content":"x"})],
                      *[dict(GAME, files=[*GAME["files"][:2],dict(GAME["files"][2],**extra)]) for extra in (
                          {"secret":"x"},{"content":"hello\0"},{"content":"</SCRIPT>"},{"content":"字"*349526})]]:
            with self.assertRaises(ValueError):
                spatial.check_project("game",value)
            with self.assertRaises(CommunityError):
                community_routes.publication(dict(post,content=value))

    def test_input_capacity_matches_prompt_with_target_and_resume(self):
        app = Flask(__name__)
        server = SimpleNamespace(ProviderError=type("ProviderError", (Exception,), {}))
        app.register_blueprint(chat_routes.create_chat_blueprint(server))
        rates = app.test_client().get("/api/chat/config").json["studio"]["html"]["multifile"]
        patch = '{"edits":[{"file":"levels.js","before":"[3,7]","after":"[1'
        for doc,key in [(NEW,"input"),(TARGET,"input"),(dict(TARGET,repair=True),"repair"),
                        (dict(TARGET,continuation=patch),"patch_continuation"),
                        (dict(TARGET,repair=True,continuation=patch),"patch_continuation"),
                        (dict(NEW,continuation=PART),"continuation"),
                        (dict(TARGET,continuation="<<<FILE levels.js>>>\nconst levels"),"continuation")]:
            body,bound = chat_routes.prepare({"model":spatial.MODEL,"studio":doc,"messages":[{"role":"user","content":"开始"}]})
            user_tokens = count_tokens(spatial.MODEL, "开始")
            self.assertEqual(bound, 144 + count_tokens(spatial.MODEL, body["messages"][0]["content"]) + user_tokens)
            expected = rates[key+"_overhead"] + user_tokens
            if "base" in doc:
                expected += count_tokens(spatial.MODEL, "\n当前作品数据：\n" + spatial.dumps(doc["base"]))
            if "target_file" in doc:
                expected += rates["target_overhead"] + count_tokens(spatial.MODEL, doc["target_file"])
                self.assertIn("只允许修改文件 levels.js",body["messages"][0]["content"])
            if "continuation" in doc:
                expected += count_tokens(spatial.MODEL, "\n续写前缀：\n" + doc["continuation"])
            # Per-section estimates may merge differently at each BPE boundary.
            self.assertAlmostEqual(bound, expected, delta=6)


class SourceReads(unittest.TestCase):
    @staticmethod
    def part(name, source, excerpt):
        text = excerpt.encode()
        start = source.encode().index(text)
        return dict(file=name, start=start, end=start + len(text))

    def test_only_selected_utf8_bytes_reach_model_and_only_target_is_modified(self):
        project = copy.deepcopy(GAME)
        data = '//中文🎵\nconst privateValue="hidden";\nconst levels=[3,7];'
        project["files"][1]["content"] = data
        reads = [self.part("levels.js", data, "levels=[3,7]"),
                 self.part("main.js", "start(levels);", "start(levels);")]
        studio = dict(TARGET, base=project, reads=reads)
        body, _ = chat_routes.prepare(dict(model=spatial.MODEL, studio=studio,
                                           messages=[{"role": "user", "content": "换关卡"}]))
        prompt = body["messages"][0]["content"]
        self.assertNotIn("hidden", prompt)
        self.assertNotIn("color:teal", prompt)
        self.assertNotIn("<title>星", prompt)
        view = json.loads(prompt.split("\n当前作品数据：\n")[1])
        self.assertEqual(view["files"], ["index.html", "style.css", "levels.js", "main.js"])
        self.assertEqual(view["reads"], [dict(reads[0], text="levels=[3,7]"), dict(reads[1], text="start(levels);")])
        edit = dict(file="levels.js", before="[3,7]", after="[1,2,3]")
        result = json.loads(spatial.result(spatial.dumps({"edits": [edit]}), studio))["project"]
        expected = copy.deepcopy(project)
        expected["files"][1]["content"] = data.replace("[3,7]", "[1,2,3]")
        self.assertEqual(result, expected)
        self.assertEqual(project["files"][1]["content"], data)
        for invalid in (dict(edit, before="privateValue"), dict(edit, before="const levels="),
                        dict(edit, file="style.css", before="color:teal"), dict(edit, file="main.js", before="start")):
            with self.assertRaises(ValueError):
                spatial.result(spatial.dumps({"edits": [edit, invalid]}), studio)
        self.assertIsNone(spatial.checkpoint_source('{"edits":[{"file":"style.css",', dict(EDIT,reads=reads)))
        self.assertIsNone(spatial.checkpoint_source("<<<FILE levels.js>>>\nconst levels=", studio))
        with self.assertRaises(ValueError):
            spatial.result("<<<FILE levels.js>>>\nconst levels=[];\n<<<END>>>", studio)

    def test_unrestricted_target_still_cannot_write_an_unseen_file_or_cross_an_excerpt(self):
        text = GAME["files"][1]["content"]
        reads = [self.part("levels.js", text, "levels"), self.part("levels.js", text, "[3,7]")]
        doc = dict(EDIT, reads=reads, repair=True)
        self.assertIn("levels.js", spatial.brief(doc))
        change = dict(file="levels.js", before="[3,7]", after="[8,9]")
        for bad in (dict(change, file="main.js", before="start"), dict(change, before="levels = [3,7]")):
            patch = spatial.dumps({"edits": [change, bad]})
            with self.assertRaises(ValueError):
                spatial.result(patch, doc)
            # Including an attempted edit in a saved draft must not bypass validation.
            with self.assertRaises(ValueError):
                spatial.result(patch[-3:], dict(doc, continuation=patch[:-3]))
        self.assertEqual(GAME["files"][1]["content"], text)

    def test_empty_file_edit_requires_explicit_target_and_exact_original(self):
        project = copy.deepcopy(GAME)
        project["files"][1]["content"] = ""
        scope = dict(file="levels.js", start=0, end=0)
        doc = dict(TARGET, base=project, reads=[scope])
        self.assertIn('"text":""', spatial.brief(doc))
        edit = dict(file="levels.js", before="", after="const levels = [6];")
        answer = json.loads(spatial.result(spatial.dumps({"edits":[edit]}), doc))
        self.assertEqual(answer["project"]["files"][1]["content"],edit["after"])
        with self.assertRaises(ValueError):
            spatial.brief(dict(EDIT,base=project,reads=[scope]))
        for edits in ([edit,edit], [dict(edit,before=" ")], [dict(edit,after=" ")]):
            with self.assertRaises(ValueError):
                spatial.result(spatial.dumps({"edits":edits}),doc)

    def test_untrusted_offsets_invalid_names_and_non_source_requests_are_rejected(self):
        entry = self.part("index.html", INDEX, "星")
        bad = [None, [], [entry,entry], [dict(entry,text="injected")], [dict(entry,start=True)],
               [dict(entry,end=entry["end"]-1)], [dict(entry,start=-1)], [dict(entry,start=entry["end"])],
               [dict(entry,end=len(INDEX.encode())+1)], [dict(entry,file="../main.js")], [entry]*201]
        for reads in bad:
            with self.assertRaises(ValueError):
                spatial.brief(dict(EDIT,reads=reads))
        for doc in (NEW, TARGET, {"kind":"game"}, {"kind":"3d"}):
            with self.assertRaises(ValueError):
                spatial.brief(dict(doc, reads=[entry]))
        with self.assertRaises(ValueError):
            spatial.brief(dict(EDIT, reads=[entry],continuation=PART))

    def test_large_single_source_can_be_patched_without_sending_the_rest(self):
        for kind, field, name, base, anchor in (("3d", "code", "scene.js", THREE, "new THREE.BoxGeometry()"),
                                               ("game", "html", "index.html", HTML, "let score=0;")):
            hidden = "/*not_in_context" + "字" * 300000 + "*/"
            source = base[field].replace(anchor, hidden + anchor)
            doc = dict(kind=kind, format=base["mode"], base=dict(base,**{field:source}),
                       reads=[self.part(name,source,anchor)])
            prompt = spatial.brief(doc)
            self.assertNotIn("not_in_context",prompt)
            self.assertLess(len(prompt), 2000)
            patch = spatial.dumps({"edits":[dict(before=anchor,after=anchor+" /*ok*/")]})
            options = dict(doc,continuation=patch[:-3])
            self.assertTrue(spatial.brief(options).endswith(patch[:-3]))
            result = json.loads(spatial.result(patch[-3:], options))["project"]
            self.assertEqual(result[field], source.replace(anchor,anchor+" /*ok*/"))
            with self.assertRaises(ValueError):
                spatial.result(spatial.dumps({"edits":[dict(before="not_in_context",after="oops")]}),doc)
            with self.assertRaises(ValueError):
                spatial.result(source + "\n// END_SCENE", doc)

    def test_tail_and_read_can_be_combined_and_rejoin_the_original_bytes(self):
        read = self.part("levels.js", GAME["files"][1]["content"], "[3,7]")
        old = "/*早期进度*/"
        patch = spatial.dumps({"edits":[dict(file="levels.js", before="[3,7]", after=old+" " * 5000+"[9]")]})
        prefix = patch[:patch.index("[9]")]
        start = prefix.encode().index(old.encode()) + len(old.encode())
        options = dict(TARGET, reads=[read], continuation=prefix, tail_start=start)
        prompt = spatial.brief(options)
        self.assertNotIn("早期进度", prompt)
        self.assertTrue(prompt.endswith("\n续写前缀：\n"+" "*5000))
        result = json.loads(spatial.result(patch[len(prefix):], options))["project"]
        self.assertIn(old+" "*5000+"[9]", result["files"][1]["content"])
        for value in (True, -1, 0, start-4, start+4800, len(prefix.encode()), "1"):
            with self.assertRaises(ValueError):
                spatial.brief(dict(options,tail_start=value))
        with self.assertRaises(ValueError):
            spatial.brief(dict(NEW,tail_start=1))

    def test_checkpoint_preserves_file_headers_in_addition_to_source(self):
        prefix = PART + " " * (spatial.CHECKPOINT_BYTES - len(PART.encode()))
        self.assertEqual(len(prefix.encode()), 1024*1024+24*1024)
        self.assertEqual(spatial.checkpoint_source(prefix, NEW),prefix)
        self.assertIsNone(spatial.checkpoint_source(prefix+"x", NEW))
