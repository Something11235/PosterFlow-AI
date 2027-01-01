"""Reproducible local web acceptance. Builds, data and evidence stay in artifacts/."""
import argparse
import base64
from contextlib import contextmanager, ExitStack
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import time

from catalog import CASES, CATALOG, invert
from decode import decode

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FRONT = ROOT / "frontend"


@contextmanager
def host(work, name, port_file, env):
    with (work / (name + ".log")).open("w", encoding="utf-8") as log:
        proc = subprocess.Popen([sys.executable, "-B", "-u", str(work / name), "0"],
                                cwd=ROOT, stdout=log, stderr=log, env=env)
        try:
            for _ in range(300):
                if proc.poll() is not None:
                    raise RuntimeError(f"Preview failed to start. See {log.name}")
                marker = work / port_file
                if marker.exists() and marker.stat().st_size:
                    yield f"http://127.0.0.1:{int(marker.read_text(encoding='ascii'))}"
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError(f"Preview timed out. See {log.name}")
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)


def run(work, env, name, command, cwd=ROOT, timeout=600):
    path = work / (name + ".log")
    with path.open("w", encoding="utf-8") as log:
        result = subprocess.run(command, env=env, cwd=cwd, timeout=timeout, stdout=log, stderr=log)
    if result.returncode:
        print(path.read_text(encoding="utf-8", errors="replace")[-1500:])
        raise RuntimeError(f"Failed {name}. See {path}")
    print(f"OK {name}", flush=True)


def media(work, env):
    # The test harness creates disposable inputs. Website users never need a binary.
    exe = shutil.which("ffmpeg")
    if not exe:
        raise RuntimeError("The media fixture generator needs ffmpeg on PATH.")
    samples = work / "samples"
    for index, source, duration in [(1, "testsrc2", "2.5"), (2, "smptebars", "3"), (3, "testsrc2", "5")]:
        name = f"clip{index}" if index < 3 else "long"
        run(work, env, name, [exe, "-nostdin", "-v", "error", "-f", "lavfi", "-i",
            f"{source}=size=640x360:rate=30", "-f", "lavfi", "-i",
            f"anoisesrc=sample_rate=48000:amplitude=0.03:seed={index}", "-t", duration, "-c:v", "libx264",
            "-pix_fmt", "yuv420p", "-c:a", "aac", str(samples / (name + ".mp4"))])
    run(work, env, "sound", [exe, "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "anoisesrc=sample_rate=24000:duration=5:amplitude=0.02:seed=17", str(samples / "sound.wav")])
    run(work, env, "frame", [exe, "-nostdin", "-v", "error", "-i", str(samples / "clip1.mp4"),
        "-frames:v", "1", str(samples / "frame.png")])


def groups(name, count):
    for start in range(0, count, 3):
        yield [name, ",".join(str(i) for i in range(start, min(count, start + 3)))]


def check_vocabulary(dist):
    # The tokenizer is browser data, never an independent attachment.
    assets = dist / "assets"
    modules = list(assets.glob("*deepseek-vocabulary*.js"))
    source = (ROOT / "backend/token_data/deepseek-v4.1.bin").read_bytes()
    if len(modules) != 1 or any(assets.glob("deepseek-*.bin")) or base64.b64encode(source) not in modules[0].read_bytes():
        raise RuntimeError("Expected one lazy DeepSeek module matching the API vocabulary, with no binary download")
    print(f"OK {dist.name} DeepSeek vocabulary, {len(source)} bytes", flush=True)


def check_proof(work):
    catalog = CATALOG
    seen = {}
    for line in (work / "proof.jsonl").read_text(encoding="utf-8").splitlines():
        case = json.loads(line)
        for row in case["rows"]:
            name = row["tool"]
            if not row["outputs"] or not all(f["kind"] in catalog[name]["outputs"] and f["bytes"] > 0
                                               and len(f["hash"]) == 64 for f in row["outputs"]):
                raise RuntimeError(f"Unexpected or empty output for {name}")
            seen.setdefault(name, {})[case["file"]] = row
    missing = set(catalog) - seen.keys()
    if missing:
        raise RuntimeError("Missing browser evidence for " + ", ".join(sorted(missing)))
    wrong = [key for key, case in invert(CASES).items() if case + ".cjs" not in seen[key]]
    if wrong:
        raise RuntimeError(f"Missing results in documented browser cases {wrong}")
    (work / "coverage.json").write_text(json.dumps(seen, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Read back {len(seen)}/{len(catalog)} tools. Paid services used local fixtures only.")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suite", choices=("all", "guides", "workspace", "tools", "agent-canvas", "webkit"), default="all")
    parser.add_argument("--desktop-draft", type=Path, help="Exercise a .pfcanvas test draft exported by the Windows agent-canvas case")
    parser.add_argument("--playwright", help="Optional absolute path to the Playwright Node package")
    parser.add_argument("--channel", default="msedge" if sys.platform == "win32" else "")
    parser.add_argument("--preview", action="store_true", help="Serve the isolated guest workspace and local community only")
    parser.add_argument("--port", type=int, default=4872, help="Loopback port for --preview")
    args = parser.parse_args()
    if args.desktop_draft is not None:
        if args.preview or args.suite not in ("all", "tools", "agent-canvas"):
            parser.error("--desktop-draft requires a suite that exercises agent-canvas")
        if not args.desktop_draft.is_file() or args.desktop_draft.suffix != ".pfcanvas":
            parser.error("Expected a Windows .pfcanvas fixture file")
    if args.preview and (os.getenv("VERCEL") or not 1024 <= args.port <= 65535):
        parser.error("This preview requires a local port from 1024 to 65535.")
    (ROOT / "artifacts").mkdir(exist_ok=True)
    if args.preview:
        work = ROOT / "artifacts" / "web-preview"
        work.mkdir(exist_ok=True)
        shutil.copyfile(HERE / "cases" / "preview.py", work / "preview.py")
    else:
        work = Path(tempfile.mkdtemp(prefix="acceptance-", dir=ROOT / "artifacts"))
        print(f"Evidence {work}", flush=True)
        shutil.copytree(HERE / "cases", work, dirs_exist_ok=True)
        shutil.copytree(HERE / "samples", work / "samples")
    # Exclude account credentials, provider settings and development proxy overrides.
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "PATH", "PATHEXT", "HOME", "SYSTEMROOT", "USERPROFILE", "TMP", "TEMP", "TMPDIR", "APPDATA",
        "COMSPEC", "WINDIR", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "NODE_PATH", "PLAYWRIGHT_BROWSERS_PATH", "LANG", "LC_ALL"}}
    env.update(PF_PROOF="1", PF_CHANNEL=args.channel, PYTHONUTF8="1",
               VITE_SUPABASE_URL="", VITE_SUPABASE_ANON_KEY="", VITE_SUPABASE_PUBLISHABLE_KEY="")
    if args.playwright:
        env["PF_PLAYWRIGHT"] = str(Path(args.playwright).resolve(strict=True))
    vite = FRONT / "node_modules/vite/bin/vite.js"
    modes = ("web",) if args.preview else ("web", "fixture")
    if not args.preview and args.suite == "webkit":
        modes = ("fixture",)
    for mode in modes:
        build = env.copy()
        if mode == "web":
            build["POSTERFLOW_LOCAL_OWN_KEY"] = "1"
        else:
            build.update(VITE_SUPABASE_URL="https://testagent.local.invalid", VITE_SUPABASE_ANON_KEY="fixture-browser-only")
        run(work, build, mode, ["node", str(vite), "build", "--outDir", str(work / (mode+"-dist"))], cwd=FRONT)
        check_vocabulary(work / (mode+"-dist"))
    if args.preview:
        # Do not start the mock billing service or run a browser in preview mode.
        sys.argv = [str(work / "preview.py"), str(args.port)]
        runpy.run_path(sys.argv[0], run_name="__main__")
        return
    if args.suite == "webkit":
        with host(work, "paid-host.py", "paid.port", env) as url:
            run(work, dict(env, PF_FIXTURE=url), "webkit", ["node", str(work / "webkit.cjs")], cwd=work)
        return
    failed = []

    def case(name, *options, **flags):
        try:
            run(work, dict(env, **flags), "-".join((name, *options)),
                ["node", str(work / (name+".cjs")), *options], cwd=work)
        except (RuntimeError, subprocess.TimeoutExpired) as exc:
            failed.append(str(exc))

    with ExitStack() as stack:
        env["PF_PREVIEW"] = stack.enter_context(host(work, "preview.py", "preview.port", env))
        env["PF_FIXTURE"] = stack.enter_context(host(work, "paid-host.py", "paid.port", env))
        case("sample")
        if failed:
            raise RuntimeError(failed[0])
        if args.suite in ("all", "guides"):
            case("agent-entry")
            case("agent-feature")
            case("canvas-card")
            case("tutorials")
            case("canvas-topbar")
            case("aurora-rim")
            case("image-studio")
            case("image-delivery")
            case("canvas-grid")
            case("agent-draft")
            case("guide-account")
            case("guide-notice")
            case("tours", MOCK_WORKER="1")
            case("workflow", TEST_REPLAY="1", MOCK_WORKER="1")
        if args.suite != "guides":
            media(work, env)
        if args.suite in ("all", "tools", "agent-canvas"):
            # Pass only this case the input path. Never serve the file over HTTP.
            case("agent-canvas", PF_TEST_CANVAS_DRAFT=str(args.desktop_draft.resolve()) if args.desktop_draft else "")
            case("agent-access")
        if args.suite in ("all", "workspace", "tools"):
            case("board")
            case("shot-aspect")
            case("community")
        if args.suite in ("all", "workspace"):
            (work / "samples" / "empty.txt").touch()
            for name in ("assets", "library-folders", "project-delete", "material-fold", "home-studio", "tool-picker",
                         "owner", "utilities", "recent", "film", "assistant", "timeout",
                         "preset", "motion-start", "motion-count", "motion-original", "legacy", "shot-test", "sync", "director-qa", "cross", "director-ui"):
                case(name)
            case("director-ui", "full")
        if args.suite in ("all", "tools"):
            case("agent-proposal", "all")
            case("agent-play")
            for file in ["18-game.html", "18-scene.json", "18-game.json", "18-interaction.json"]:
                if (work / file).exists():
                    shutil.copyfile(work / file, work / "samples" / file)
            ppt = work / "18-澄音 H1-提案.pptx"
            if ppt.exists():
                shutil.copyfile(ppt, work / "samples/base.pptx")
            for name in ("agent-local", "detail", "remaining", "reconnect-motion", "pending-edit", "agent-package",
                         "agent-edit", "scene-frame", "paid", "guest", "transfers", "authorization"):
                case(name)
            for name, count in [("exports", 5), ("publication", 4), ("paid-media", 21), ("video-modes", 9),
                                ("picture-modes", 7), ("studio", 9), ("writing", 8)]:
                for group in groups(name, count):
                    case(*group)
            for items in ["pauseModel,empty,expired", "over,budget,interrupted", "stop,web,phase", "stopBeforeSend,own"]:
                case("paid-fault", items)
            case("agent-chat")
            case("agent-chat-tools")
            case("agent-film")
            case("ppt-refine")
            case("paid-remote")
            case("agent-return", "ppt", "canvas")
            case("agent-return", "game", "motion", "scene")
            case("reconnect-canvas", "canvas")
            case("reconnect-canvas", "edit")
            case("agent-video", "full")
            case("agent-resume")
    if failed:
        raise RuntimeError("\n".join(failed))
    if args.suite in ("all", "tools"):
        check_proof(work)
    if args.suite not in ("guides", "agent-canvas"):
        decode(work, args.suite)


if __name__ == "__main__":
    main()
