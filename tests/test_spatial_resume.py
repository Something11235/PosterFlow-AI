"""Studio continuations are drafts until validation against the original project."""
import copy
import json
import unittest

from backend import spatial_projects as spatial
from tests.spatial_samples import GAME, HTML, SCENE, THREE
from tests.test_game_files import NEW, PART, REST, TARGET


class SpatialResumeTests(unittest.TestCase):
    def test_scene_recovers_isolated_glued_and_split_end_marker(self):
        scene = {"kind": "3d", "format": "three"}
        code = THREE["code"]
        marker = "// END_SCENE"
        expected = spatial.result(code + "\n" + marker, scene)
        for separator in ("", " ", "\n", "\r\n  "):
            for i in range(len(marker)):
                prefix = code + separator + marker[:i]
                resume = dict(scene, continuation=prefix)
                for suffix in (marker[i:], marker):
                    with self.subTest(separator=separator, i=i, suffix=suffix):
                        self.assertEqual(spatial.result(suffix, resume), expected)
                        self.assertIsNone(spatial.checkpoint_source(suffix, resume))
        self.assertEqual(spatial.result(")); //END_SCENE\n", dict(scene, continuation=code[:-3])), expected)
        with self.assertRaises(ValueError):
            spatial.result(code + marker, scene)  # Initial creation still requires its own final line.
        with self.assertRaises(ValueError):
            spatial.result("));", dict(scene, continuation=code[:-3]))

    def test_repeated_marker_can_complete_an_old_71281_character_checkpoint(self):
        marker = "// END_SCENE"
        padding = "//" + "x" * (71281 - len(THREE["code"]) - len(marker) - 3) + "\n"
        code = THREE["code"].replace("\n", "\n" + padding, 1)
        prefix = code + marker
        self.assertEqual(len(prefix), 71281)
        doc = {"kind": "3d", "format": "three", "continuation": prefix,
               "tail_start": len(prefix.encode()) - 48 * 1024}
        prompt = spatial.brief(doc)
        self.assertNotIn("第一行写", prompt)
        self.assertNotIn("返回完整脚本", prompt)
        self.assertNotIn('"edits"', prompt)
        self.assertIn("scene.add(", prompt)
        self.assertIn("THREE.", prompt)
        for reply in [marker, "\n" + marker, "```js\n" + marker + "\n```"]:
            self.assertEqual(json.loads(spatial.result(reply, doc))["project"]["code"], code)
        for bad in ("// 标题：重写\n" + marker, marker + "\nscene.add(other);", "// END_SCEN"):
            with self.assertRaises(ValueError):
                spatial.result(bad, doc)

    def test_scene_patch_is_atomic_and_bound_to_the_entire_visible_checkpoint(self):
        prefix = "// 标题：海面\nconst root = new THREE.Group();\nroot.x = broken;\nscene.add(root"
        doc = {"kind": "3d", "format": "three", "continuation": prefix, "base": THREE}
        fix = {"before": "root.x = broken;", "after": "root.position.x = 1;"}
        end = {"before": "scene.add(root", "after": "scene.add(root);\n// END_SCENE"}
        patch = spatial.dumps({"edits": [fix, end]})
        self.assertIn('"edits"', spatial.brief(doc))
        expected = prefix.replace(fix["before"], fix["after"]) + ");"
        for source in (patch, "```json\n" + patch + "\n```"):
            result = json.loads(spatial.result(source, doc))
            self.assertEqual(result["project"]["code"], expected)
            self.assertEqual(result["title"], "海面")
            self.assertIsNone(spatial.checkpoint_source(source, doc))
        for i in range(1, len(patch)):
            self.assertIsNone(spatial.checkpoint_source(patch[:i], doc))
            with self.assertRaises(ValueError):
                spatial.result(patch[:i], doc)
        for extra in ({"tail_start": 1}, {"reads": []}, {"repair": True}):
            with self.assertRaises(ValueError):
                spatial.result(patch, dict(doc, **extra))
        for changes in (
            [fix], [fix, {**end, "after": "scene.add(root);"}],
            [fix, {**end, "after": end["after"] + "\nother();"}],
            [{"before": prefix, "after": THREE["code"] + "\n// END_SCENE"}],
            [{"before": prefix.split("\n", 1)[1], "after": end["after"]}],
            [{"before": "海面", "after": "改名"}, end],
            [{"before": "root", "after": "ambiguous"}, end],
            [{"before": "不存在", "after": "missing"}, end],
            [fix, fix, end], [end, fix], [fix] * 12 + [end],
            [fix, {**end, "after": "scene.attach(root);\n// END_SCENE"}],
            [{**fix, "after": "import x from 'y';"}, end],
        ):
            source = spatial.dumps({"edits": changes})
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                spatial.result(source, doc)
            self.assertIsNone(spatial.checkpoint_source(source, doc))
        self.assertEqual(doc["continuation"], prefix)

    def test_resume_edits_and_repairs_at_every_character(self):
        for options, edit in [
            ({"kind": "game", "format": "html", "base": HTML},
             {"before": "score=0", "after": 'score=1;\nconst name="星海"'}),
            ({"kind": "game", "format": "html", "base": HTML},
             {"before": '<html lang="zh">', "after": '<html lang="zh-CN">'}),
            ({"kind": "3d", "format": "three", "base": THREE},
             {"before": "BoxGeometry", "after": "SphereGeometry"}),
            (TARGET, {"file": "levels.js", "before": "[3,7]", "after": "[3,7,8]"}),
        ]:
            raw = json.dumps({"edits": [edit]})
            original = copy.deepcopy(options["base"])
            expected = spatial.result(raw, {**options, "repair": True})
            for studio in (options, {**options, "repair": True}):
                self.assertIsNone(spatial.checkpoint_source(raw, studio))
                self.assertEqual(spatial.result(raw, studio), expected)
                for pos in range(raw.index("[") + 1, len(raw)):
                    prefix = raw[:pos]
                    resume = dict(studio, continuation=prefix)
                    self.assertEqual(spatial.checkpoint_source(prefix, studio), prefix)
                    instructions = spatial.brief(resume)
                    self.assertIn(spatial.PATCH_RESUME, instructions)
                    self.assertNotIn("<<<END>>>", instructions)
                    self.assertTrue(instructions.endswith(prefix))
                    if "target_file" in resume:
                        self.assertIn("只允许修改文件 levels.js", instructions)
                    self.assertEqual(spatial.result(raw[pos:], resume), expected)
                    self.assertEqual(spatial.result(raw, resume), expected)
                self.assertEqual(studio["base"], original)

    def test_patch_does_not_escape_its_scope_or_modify_a_different_version(self):
        target = dict(TARGET, repair=True)
        bad = '{"edits":[{"file":"main.js","before":"start","after":"play"}'
        for raw in (bad, '{"edits":[{"file":"main.js",', '{"edits":[{"file":"other.js",',
                    '{"edits":[!bad', '{"edits":[]}', '{"edits":[],"edits":[', '{"edits":[{"bad":"\\x'):
            self.assertIsNone(spatial.checkpoint_source(raw, target))
            with self.assertRaises(ValueError):
                spatial.brief(dict(target, continuation=raw))
        prefix = '{"edits":[{"file":"levels.js","before":"[3,7]","after":"[0'
        self.assertIsNone(spatial.checkpoint_source(prefix, NEW))
        self.assertIsNone(spatial.checkpoint_source(prefix, {**target, "target_file": "main.js"}))
        resume = dict(target, continuation=prefix)
        for tail in ('', ']"},{"file":"main.js","before":"start","after":"play"}]}',
                     ']","file":"levels.js"}]}', ']"}],"edits":[]}'):
            with self.assertRaises(ValueError):
                spatial.result(tail, resume)
        changed = copy.deepcopy(resume)
        changed["base"]["files"][1]["content"] = "const levels = [4];"
        with self.assertRaises(ValueError):
            spatial.result(']"}]}', changed)
        self.assertEqual(TARGET["base"]["files"][1]["content"], "const levels = [3,7];")

    def test_multi_stage_resume_and_overlap(self):
        for options, raw, marker in [
            (NEW, PART + REST, "const levels = "),
            ({"kind": "game", "format": "html"}, HTML["html"], '<script type="module">'),
            ({"kind": "3d", "format": "three"}, THREE["code"] + "\n// END_SCENE", "scene.add(new THREE."),
            (TARGET, '{"edits":[{"file":"levels.js","before":"[3,7]","after":"[1,2]"}]}',
             '"before":"[3,7]",'),
        ]:
            offset = raw.index(marker) + len(marker)
            prefix = raw[:offset]
            resume = dict(options, continuation=prefix)
            self.assertIsNone(spatial.checkpoint_source(prefix[:-1], resume))
            self.assertIsNone(spatial.checkpoint_source(prefix, resume))
            self.assertIsNone(spatial.checkpoint_source(marker, resume))
            self.assertIsNone(spatial.checkpoint_source(" \n", resume))
            second = spatial.checkpoint_source(marker + raw[offset:offset+4], resume)
            self.assertEqual(second, raw[:offset+4])
            self.assertEqual(spatial.result(raw[offset+4:], dict(options, continuation=second)),
                             spatial.result(raw, options))
            for reply in (raw, marker + raw[offset:], "```\n" + raw[offset:] + "\n```"):
                self.assertEqual(spatial.result(reply, resume), spatial.result(raw, options))

    def test_conflicting_restarts_are_not_spliced_into_source(self):
        for options, prefix, response in [
            (NEW, PART, PART.replace("teal", "blue") + REST),
            (TARGET, "<<<FILE levels.js>>>\nconst levels = ", "<<<FILE main.js>>>\nplay();\n<<<END>>>"),
            ({"kind": "game", "format": "html"}, HTML["html"][:-20], HTML["html"].replace("星", "云")),
            ({"kind": "3d", "format": "three"}, THREE["code"][:-5],
             THREE["code"].replace("航标", "云") + "\n// END_SCENE"),
        ]:
            resume = dict(options, continuation=prefix)
            self.assertIsNone(spatial.checkpoint_source(response, resume))
            with self.assertRaises(ValueError):
                spatial.result(response, resume)

    def test_repeated_map_rows_and_parts_are_preserved(self):
        for name in ("speed", "seconds", "lives"):
            prefix = '{"' + name + '":'
            self.assertEqual(spatial.checkpoint_source(prefix, {"kind": "game"}), prefix)
        row = '["box","台面","#56789a",[0,1,0],[3,1,2]],'
        for options, raw, marker in [
            ({"kind": "3d", "base": SCENE}, '{"title":"平台","world":"mist","light":1,"objects":[' +
             row + row + "0]}", row),
            ({"kind": "game", "base": GAME}, spatial.dumps({"title": "游戏", **GAME}), '"' + "."*20 + '",'),
        ]:
            offset = raw.index(marker) + len(marker)
            resume = dict(options, continuation=raw[:offset])
            self.assertEqual(spatial.result(raw[offset:], resume), spatial.result(raw, options))
            self.assertEqual(spatial.checkpoint_source(raw[offset:-2], resume), raw[:-2])
            self.assertIsNone(spatial.checkpoint_source('{"title":"作品",}', options))
            self.assertIsNone(spatial.checkpoint_source('{"title":"作品",!', options))

    def test_streaming_a_long_replayed_tail_does_not_corrupt_a_checkpoint(self):
        start = "// 标题：海上\nconst tide = ["
        repeated = ",".join(map(str, range(2500)))
        prefix = start + repeated
        options = {"kind": "3d", "format": "three", "continuation": prefix}
        self.assertIsNone(spatial.checkpoint_source(repeated[:4096], options))
        self.assertEqual(spatial.checkpoint_source(repeated + "];", options), prefix + "];")
        nested = "<html><body><div><div><div><div></div></div>"
        self.assertEqual(spatial.joined_source("</div></div>", {"format": "html", "continuation": nested}),
                         nested + "</div></div>")
