"""Decode the downloaded MP4s independently from the browser encoder."""
import json
import subprocess
from fractions import Fraction


def _stdout(*args):
    return subprocess.check_output(args, text=True, encoding="utf-8", timeout=180).strip()


def decode(work, suite):
    results = {}
    specs = []
    if suite in ("all", "workspace"):
        specs.extend([("17-v1", 30, 5), ("17-wide", 60, 30), ("17-tall", 60, 30)])
    if suite in ("all", "tools"):
        specs.extend((prefix + layout, 30, 30)
                     for prefix in ("18-spot-", "18-spot-v2-") for layout in ("wide", "tall"))
    for name, fps, seconds in specs:
        path = work / (name + ".mp4")
        entries = json.loads(_stdout("ffprobe", "-v", "error", "-show_entries",
            "stream=codec_type,codec_name,width,height,r_frame_rate,duration,nb_frames",
            "-of", "json", str(path)))["streams"]
        video, = [r for r in entries if r["codec_type"] == "video"]
        size = (1080, 1920) if name.endswith("tall") else (1920, 1080)
        if (video["codec_name"] != "h264" or (video["width"], video["height"]) != size
                or Fraction(video["r_frame_rate"]) != fps or int(video["nb_frames"]) != fps * seconds
                or abs(float(video["duration"]) - seconds) > 0.001):
            raise RuntimeError(f"{name} does not match the requested format. {video}")
        _stdout("ffmpeg", "-nostdin", "-loglevel", "error", "-xerror", "-i", str(path),
                "-map", "0:v:0", "-f", "null", "-")
        row = {"streams": entries}
        if name != "17-v1":
            audio, = [r for r in entries if r["codec_type"] == "audio"]
            if audio["codec_name"] != "aac" or abs(float(audio["duration"]) - seconds) > 0.05:
                raise RuntimeError(f"Unexpected audio timing in {name}. {audio}")
            row["pcm"] = _stdout("ffmpeg", "-nostdin", "-loglevel", "error", "-xerror",
                                 "-i", str(path), "-map", "0:a:0", "-f", "hash", "-hash", "SHA256", "-")
            if not row["pcm"].startswith("SHA256="):
                raise RuntimeError(f"Missing PCM checksum for {name}")
        results[name] = row
        print(f"OK decoded {name} {fps * seconds} frames", flush=True)
    (work / "decoded.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    hashes = {r["pcm"] for name, r in results.items() if name.startswith("18-")}
    if len(hashes) > 1:
        raise RuntimeError("The third-shot edit or layout change also changed the protected audio track.")
