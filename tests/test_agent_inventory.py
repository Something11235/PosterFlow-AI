"""Keep the user-facing tool inventory in step with both executors and evidence."""
from pathlib import Path
import re
import runpy
import unittest

ROOT = Path(__file__).resolve().parents[1]
ACCEPTANCE = ROOT / "scripts/web-acceptance"


class AgentInventory(unittest.TestCase):
    def test_inventory_matches_the_shared_catalog(self):
        code = runpy.run_path(str(ACCEPTANCE / "catalog.py"))
        self.assertEqual(code["DOCUMENT"].read_text(encoding="utf-8"), code["inventory"](),
                         "Run python -B scripts/web-acceptance/catalog.py")
        for adapter in code["ADAPTERS"]:
            self.assertTrue((ROOT / f"frontend/src/lib/agent/{adapter}.js").is_file(), adapter)
        for case in code["CASES"]:
            self.assertTrue((ACCEPTANCE / f"cases/{case}.cjs").is_file(), case)

    def test_shared_browser_inputs_are_in_both_builds(self):
        # A production Vite build at the repo root can see files omitted from
        # the first Docker stage or from the dev server's explicit allowlist.
        frontend = ROOT / "frontend"
        shared = set()
        for path in (frontend / "src").rglob("*"):
            if path.suffix not in {".js", ".jsx", ".ts", ".tsx"}:
                continue
            for item in re.findall(r"""['"]((?:\.\./)+backend/[^'"\s?#]+)""", path.read_text(encoding="utf-8-sig")):
                name = (path.parent / item).resolve().relative_to(ROOT).as_posix()
                shared.add(name)
        self.assertIn("backend/agent_catalog.json", shared)
        first_stage = (ROOT / "Dockerfile").read_text().split("RUN npm run build", 1)[0]
        copies = set(re.findall(r"(?m)^COPY\s+(backend/\S+)\s+/build/\1\s*$", first_stage))
        allow = (frontend / "vite.config.js").read_text(encoding="utf-8").split("allow:", 1)[-1].split("]", 1)[0]
        accessible = re.findall(r"""['"]\.\./(backend/[^'"]+)['"]""", allow)
        self.assertFalse(shared - copies, f"Not copied in frontend-build: {shared - copies}")
        for name in shared:
            with self.subTest(name=name):
                self.assertTrue((ROOT / name).is_file())
                self.assertTrue(any(name == path or name.startswith(path + "/") for path in accessible))

    def test_catalog_entries_are_typed_and_versioned(self):
        catalog = runpy.run_path(str(ACCEPTANCE / "catalog.py"))["CATALOG"]
        for key, tool in catalog.items():
            with self.subTest(tool=key):
                self.assertRegex(key, r"^[a-z][a-zA-Z0-9]*$")
                self.assertGreater(tool["version"], 0)
                for direction in ("inputs", "outputs"):
                    kinds = tool[direction]
                    self.assertTrue(kinds)
                    self.assertEqual(len(kinds), len(set(kinds)))
                    self.assertTrue(all(isinstance(kind, str) and kind for kind in kinds))
