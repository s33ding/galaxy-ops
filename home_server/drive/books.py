"""Book covers and metadata for the Library page (Biblioteca).

Covers are 300x450 JPEGs (2:3), cached next to the gallery thumbnails (~/.cache/drive-thumbs):
  - PDF:  first page rendered by pdftoppm (poppler)
  - EPUB: the cover image declared in the OPF (EPUB 3 "cover-image", EPUB 2 <meta name="cover">, or an image
          called "cover"), read straight from the zip
  - other formats (mobi, azw3, djvu...): no cover, the page draws a typographic one
A failed cover leaves a ".none" marker, so a bad file is not retried on every visit.

Title and author: EPUB metadata (dc:title, dc:creator) when present, otherwise guessed from the file name
("Author - Title-Publisher (2019).pdf", "Some_Book_Title.pdf").
"""
import hashlib
import io
import os
import posixpath
import re
import shutil
import subprocess
import threading
import urllib.parse
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

import thumbs  # same cache folder and the same 2-at-a-time limit

W, H = 300, 450
EXT = {".pdf", ".epub", ".mobi", ".azw3", ".djvu", ".cbz", ".fb2"}
PDFTOPPM = shutil.which("pdftoppm")
MAX_COVER_BYTES = 20 * 1024 * 1024
DC = "{http://purl.org/dc/elements/1.1/}"
_meta: dict = {}
_meta_lock = threading.Lock()


# ---------------------------------------------------------------- metadata
def _clean(s: str) -> str:
    s = re.sub(r"[_]+", " ", s)
    return re.sub(r"\s+", " ", s).strip(" -_.,")


def guess(name: str) -> dict:
    stem = re.sub(r"\.[^.]+$", "", name)
    stem = re.sub(r"\s*\(\d{1,2}\)$", "", stem)                       # "Book (2).pdf" = a copy
    stem = re.sub(r"^\(?[\d.\-]{3,}\)?\s*", "", stem)                 # "(978-1-492-03264-9) ..." ISBN prefix
    m = re.search(r"\((19|20)\d\d\)", stem)
    year = m.group(0)[1:-1] if m else ""
    author, title = "", stem
    if " - " in stem:
        author, title = stem.split(" - ", 1)
        title = re.sub(r"-[^-]*\((19|20)\d\d\).*$", "", title)        # "-Publisher (2019)"
    title = re.sub(r"\((19|20)\d\d\)", "", title)
    title = re.sub(r"[_ ]+(19|20)\d\d$", "", title)
    return {"title": _clean(title) or name, "author": _clean(author), "year": year}


def _opf(z: zipfile.ZipFile):
    container = ET.fromstring(z.read("META-INF/container.xml"))
    rootfile = container.find(".//{*}rootfile").get("full-path")
    return rootfile, ET.fromstring(z.read(rootfile))


def _epub(path: Path):
    """(title, author, cover path inside the zip or None)"""
    with zipfile.ZipFile(path) as z:
        rootfile, opf = _opf(z)
        title = (opf.findtext(f".//{DC}title") or "").strip()
        author = (opf.findtext(f".//{DC}creator") or "").strip()
        items = {i.get("id"): i for i in opf.findall(".//{*}manifest/{*}item")}   # iter() has no {*} wildcard
        cover = next((i for i in items.values() if "cover-image" in (i.get("properties") or "")), None)
        if cover is None:
            m = next((m for m in opf.findall(".//{*}metadata/{*}meta") if m.get("name") == "cover"), None)
            ref = m.get("content") if m is not None else None
            # usually a manifest id; some tools write the file path instead
            cover = items.get(ref) or next((i for i in items.values() if ref and i.get("href") == ref), None)
        if cover is None:
            cover = next((i for i in items.values() if (i.get("media-type") or "").startswith("image/")
                          and "cover" in ((i.get("href") or "") + (i.get("id") or "")).lower()), None)
        href = None
        if cover is not None and cover.get("href"):
            href = posixpath.normpath(posixpath.join(posixpath.dirname(rootfile), urllib.parse.unquote(cover.get("href"))))
        return title, author, href


def _label(node) -> str:
    return re.sub(r"\s+", " ", "".join(node.itertext())).strip()


def epub_toc(path: Path) -> dict:
    """Reading order for the online reader: {"title", "author", "spine": [{"href", "title"}]}.
    href is the entry name inside the zip. Chapter titles come from the EPUB 3 nav or the EPUB 2 NCX."""
    with zipfile.ZipFile(path) as z:
        rootfile, opf = _opf(z)
        base = posixpath.dirname(rootfile)

        def entry(href: str) -> str:
            return posixpath.normpath(posixpath.join(base, urllib.parse.unquote(href.split("#")[0])))

        items = {i.get("id"): i for i in opf.findall(".//{*}manifest/{*}item")}
        titles: dict[str, str] = {}
        try:
            nav = next((i for i in items.values() if "nav" in (i.get("properties") or "").split()), None)
            ncx = next((i for i in items.values() if i.get("media-type") == "application/x-dtbncx+xml"), None)
            if nav is not None:
                nav_path = entry(nav.get("href"))
                root = ET.fromstring(z.read(nav_path))
                for a in root.iterfind(".//{*}nav//{*}a"):
                    h = a.get("href")
                    if h:
                        titles.setdefault(posixpath.normpath(posixpath.join(posixpath.dirname(nav_path),
                                          urllib.parse.unquote(h.split("#")[0]))), _label(a))
            elif ncx is not None:
                ncx_path = entry(ncx.get("href"))
                root = ET.fromstring(z.read(ncx_path))
                for p in root.iterfind(".//{*}navPoint"):
                    src, text = p.find("{*}content"), p.find("{*}navLabel/{*}text")
                    if src is not None and text is not None and src.get("src"):
                        titles.setdefault(posixpath.normpath(posixpath.join(posixpath.dirname(ncx_path),
                                          urllib.parse.unquote(src.get("src").split("#")[0]))), _label(text))
        except Exception:
            titles = {}   # a broken TOC only costs the chapter names
        spine = []
        for ref in opf.findall(".//{*}spine/{*}itemref"):
            item = items.get(ref.get("idref"))
            if item is None or not item.get("href") or ref.get("linear") == "no":
                continue
            name = entry(item.get("href"))
            spine.append({"href": name, "title": titles.get(name, "")})
        return {"title": (opf.findtext(f".//{DC}title") or "").strip(),
                "author": (opf.findtext(f".//{DC}creator") or "").strip(), "spine": spine}


MAX_ENTRY_BYTES = 30 * 1024 * 1024
ENTRY_TYPES = {   # what a book page may load; scripts and anything else are refused
    ".xhtml": "text/html; charset=utf-8", ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
    ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff": "font/woff",
    ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
}


def epub_entry(path: Path, name: str) -> tuple[bytes, str]:
    """(bytes, content type) of one file inside the EPUB. FileNotFoundError when missing or not allowed."""
    ctype = ENTRY_TYPES.get(posixpath.splitext(name)[1].lower())
    if ctype is None:
        raise FileNotFoundError
    with zipfile.ZipFile(path) as z:
        try:
            info = z.getinfo(name)
        except KeyError:
            raise FileNotFoundError from None
        if info.file_size > MAX_ENTRY_BYTES:
            raise FileNotFoundError
        return z.read(info), ctype


def meta(path: Path, st: os.stat_result) -> dict:
    key = (str(path), st.st_mtime_ns)
    with _meta_lock:
        if key in _meta:
            return _meta[key]
    info = guess(path.name)
    if path.suffix.lower() == ".epub":
        try:
            title, author, _ = _epub(path)
            if title:
                info["title"] = title
            if author:
                info["author"] = author
        except Exception:
            pass
    with _meta_lock:
        _meta[key] = info
    return info


# ---------------------------------------------------------------- covers
def supported(path: Path) -> bool:
    ext = path.suffix.lower()
    return thumbs.Image is not None and ((ext == ".pdf" and PDFTOPPM is not None) or ext == ".epub")


def _frame(im):
    """Whole cover, never cropped: scaled to fit 300x450 over a blurred, darkened copy of itself."""
    from PIL import ImageEnhance, ImageFilter
    Img = thumbs.Image
    ratio = im.width / im.height
    if abs(ratio - W / H) < 0.04:   # already 2:3
        return thumbs.ImageOps.fit(im, (W, H), Img.Resampling.LANCZOS)
    bg = thumbs.ImageOps.fit(im, (W // 4, H // 4), Img.Resampling.BILINEAR).filter(ImageFilter.GaussianBlur(6))
    bg = ImageEnhance.Brightness(bg.resize((W, H), Img.Resampling.BILINEAR)).enhance(0.55)
    fg = thumbs.ImageOps.contain(im, (W, H), Img.Resampling.LANCZOS)
    bg.paste(fg, ((W - fg.width) // 2, (H - fg.height) // 2))
    return bg


def cover(path: Path):
    """Cached cover JPEG for `path`, or None when the file has no usable cover."""
    st = path.stat()
    key = hashlib.sha1(f"cover2|{path}|{st.st_mtime_ns}|{st.st_size}|{W}x{H}".encode()).hexdigest()
    out, miss = thumbs.CACHE / f"{key}.jpg", thumbs.CACHE / f"{key}.none"
    if out.exists():
        return out
    if miss.exists() or not supported(path):
        return None
    thumbs.CACHE.mkdir(parents=True, exist_ok=True)
    tmp = thumbs.CACHE / f"{key}.{os.getpid()}.{threading.get_ident()}"
    with thumbs._slots:
        if out.exists():
            return out
        try:
            if path.suffix.lower() == ".pdf":
                r = subprocess.run([PDFTOPPM, "-f", "1", "-l", "1", "-singlefile", "-jpeg", "-scale-to", str(H * 2),
                                    str(path), str(tmp)], capture_output=True, timeout=40)
                src = Path(f"{tmp}.jpg")
                if r.returncode != 0 or not src.exists():
                    raise ValueError("pdftoppm failed")
                im = thumbs.Image.open(src)
            else:
                _, _, href = _epub(path)
                if not href:
                    raise ValueError("no cover in epub")
                with zipfile.ZipFile(path) as z:
                    if z.getinfo(href).file_size > MAX_COVER_BYTES:
                        raise ValueError("cover too big")
                    im = thumbs.Image.open(io.BytesIO(z.read(href)))
            with im:
                im = _frame(im.convert("RGB"))
                im.save(f"{tmp}.out.jpg", "JPEG", quality=80, optimize=True, progressive=True)
            os.replace(f"{tmp}.out.jpg", out)
            return out
        except Exception:
            miss.touch()
            return None
        finally:
            for suffix in (".jpg", ".out.jpg"):
                Path(f"{tmp}{suffix}").unlink(missing_ok=True)
