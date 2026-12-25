"""Square JPEG thumbnails for the Drive gallery (images with Pillow, videos and album art of songs with ffmpeg).

Cached in ~/.cache/drive-thumbs/<sha1 of path + mtime + size>.jpg, so a changed file gets a new thumbnail.
At most 2 thumbnails are generated at the same time, to keep the phone responsive.
"""
import hashlib
import os
import shutil
import subprocess
import threading
from pathlib import Path

CACHE = Path(os.environ.get("DRIVE_THUMBS", Path.home() / ".cache/drive-thumbs"))
SIZE = 320
_slots = threading.Semaphore(2)
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".heic", ".avif"}
VIDEO_EXT = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".3gp"}
AUDIO_EXT = {".mp3", ".m4a", ".flac", ".ogg", ".opus"}   # album art embedded in the file (ffmpeg reads it as a video frame)

try:
    from PIL import Image, ImageOps
except ImportError:  # thumbnails are optional: the gallery then falls back to icons
    Image = None
FFMPEG = shutil.which("ffmpeg")


def supported(path: Path) -> bool:
    ext = path.suffix.lower()
    return (ext in IMAGE_EXT and Image is not None) or (ext in VIDEO_EXT | AUDIO_EXT and FFMPEG is not None and Image is not None)


def thumbnail(path: Path) -> Path:
    """Return the cached thumbnail file for `path`, creating it if needed."""
    st = path.stat()
    key = hashlib.sha1(f"{path}|{st.st_mtime_ns}|{st.st_size}|{SIZE}".encode()).hexdigest()
    out = CACHE / f"{key}.jpg"
    if out.exists():
        return out
    miss = CACHE / f"{key}.none"   # no picture (e.g. a song without album art): do not run ffmpeg again
    if miss.exists():
        raise ValueError("no picture (cached)")
    CACHE.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
    with _slots:
        if out.exists():
            return out
        try:
            if path.suffix.lower() in VIDEO_EXT | AUDIO_EXT:
                frame = tmp.with_suffix(".frame.jpg")
                for seek in ("1", "0"):   # 1 s in, or the first frame for very short clips
                    r = subprocess.run([FFMPEG, "-v", "error", "-y", "-ss", seek, "-i", str(path), "-frames:v", "1",
                                        "-vf", f"scale={SIZE * 2}:-2", str(frame)], capture_output=True, timeout=30)
                    if r.returncode == 0 and frame.exists() and frame.stat().st_size:
                        break
                else:
                    raise ValueError("no video frame")
                src = frame
            else:
                src = path
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im)
                im = ImageOps.fit(im.convert("RGB"), (SIZE, SIZE), Image.Resampling.LANCZOS)
                im.save(tmp, "JPEG", quality=78, optimize=True, progressive=True)
            tmp.replace(out)
        except Exception:
            if path.suffix.lower() in AUDIO_EXT:   # videos and photos may be half uploaded: retry those later
                miss.touch()
            raise
        finally:
            tmp.unlink(missing_ok=True)
            tmp.with_suffix(".frame.jpg").unlink(missing_ok=True)
    return out
