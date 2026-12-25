"""Compress a video from the Cinema page: H.264 (CRF 28, max 720p) + AAC 96k in an MP4, with ffmpeg.

The result is saved next to the original as "<name> (comprimido).mp4"; the original is never touched or deleted.
One job at a time, in a background thread. ffmpeg runs with an argument list (no shell) on a path that was resolved
inside the storage root, and writes to a hidden ".part" file that is renamed only when ffmpeg succeeded.
"""
import shutil
import subprocess
import threading
import time
from pathlib import Path

VIDEO_EXT = {".mp4", ".webm", ".mkv", ".mov", ".m4v", ".3gp"}
SUFFIX = " (comprimido)"
MIN_FREE = 300 * 1024 * 1024
TIMEOUT = 6 * 3600

_lock = threading.Lock()
job: dict = {"state": "idle"}   # idle | running | done | error ; path, progress, started, result, before, after, error


def _duration(src: Path) -> float:
    p = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(src)],
                       capture_output=True, text=True, timeout=60)
    try:
        return float(p.stdout.strip())
    except ValueError:
        return 0.0


def _compress(src: Path, dst: Path, tmp: Path) -> None:
    total = _duration(src)
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-y", "-i", str(src), "-map", "0:v:0", "-map", "0:a:0?",
           "-vf", "scale=-2:'min(720,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", "-f", "mp4", "-progress", "pipe:1", "-nostats", str(tmp)]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
    deadline = time.time() + TIMEOUT
    for line in p.stdout:
        if line.startswith("out_time_us=") and total:
            try:
                job["progress"] = min(99.0, int(line.split("=")[1]) / 1e6 / total * 100)
            except ValueError:
                pass
        if time.time() > deadline:
            p.kill()
            raise RuntimeError("took too long")
    if p.wait():
        raise RuntimeError("ffmpeg could not compress this video")
    tmp.replace(dst)


def start(src: Path, root: Path) -> dict:
    if not shutil.which("ffmpeg"):
        raise RuntimeError("ffmpeg is not installed on the phone")
    if not src.is_file() or src.suffix.lower() not in VIDEO_EXT:
        raise ValueError("not a video file")
    if src.stem.endswith(SUFFIX):
        raise ValueError("this video is already compressed")
    dst = src.with_name(f"{src.stem}{SUFFIX}.mp4")
    if dst.exists():
        raise RuntimeError("a compressed copy already exists")
    if shutil.disk_usage(src.parent).free < max(MIN_FREE, src.stat().st_size // 2):
        raise RuntimeError("not enough free space")
    tmp = src.with_name(f".{dst.name}.part")
    with _lock:
        if job.get("state") == "running":
            raise RuntimeError(f"busy compressing {job.get('path')}")
        job.clear()
        job.update(state="running", path=str(src.relative_to(root)), progress=0.0, started=time.time(), before=src.stat().st_size)

    def run():
        try:
            _compress(src, dst, tmp)
            job.update(state="done", progress=100.0, result=str(dst.relative_to(root)), after=dst.stat().st_size,
                       finished=time.time())
        except Exception as e:
            tmp.unlink(missing_ok=True)
            job.update(state="error", error=str(e)[:300], finished=time.time())

    threading.Thread(target=run, daemon=True, name="vcompress").start()
    return dict(job)


def status() -> dict:
    return dict(job)
