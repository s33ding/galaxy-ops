"""Online EPUB reader (books.epub_toc / epub_entry) and the librarian chat client (bedrock._kb_chat)."""
import io
import json
import zipfile

import bedrock
import books
import pytest

CONTAINER = ('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
             '<rootfile full-path="OEBPS/c.opf"/></rootfiles></container>')
OPF = ('<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">'
       '<metadata><dc:title>Livro</dc:title><dc:creator>Autor</dc:creator></metadata><manifest>'
       '<item id="a" href="text/a.xhtml" media-type="application/xhtml+xml"/>'
       '<item id="b" href="text/b%20c.xhtml" media-type="application/xhtml+xml"/>'
       '<item id="n" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>'
       '<spine><itemref idref="a"/><itemref idref="b"/></spine></package>')
NCX = ('<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>'
       '<navPoint><navLabel><text>Capítulo 1</text></navLabel><content src="text/a.xhtml#top"/></navPoint>'
       '</navMap></ncx>')


@pytest.fixture
def epub(tmp_path):
    p = tmp_path / "book.epub"
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("META-INF/container.xml", CONTAINER)
        z.writestr("OEBPS/c.opf", OPF)
        z.writestr("OEBPS/toc.ncx", NCX)
        z.writestr("OEBPS/text/a.xhtml", "<html><body><p>um</p></body></html>")
        z.writestr("OEBPS/text/b c.xhtml", "<html><body><p>dois</p></body></html>")
        z.writestr("OEBPS/evil.js", "alert(1)")
    return p


def test_toc_follows_spine_with_ncx_titles(epub):
    toc = books.epub_toc(epub)
    assert toc["title"] == "Livro" and toc["author"] == "Autor"
    assert toc["spine"] == [{"href": "OEBPS/text/a.xhtml", "title": "Capítulo 1"},
                            {"href": "OEBPS/text/b c.xhtml", "title": ""}]


def test_entry_serves_chapters_with_html_type(epub):
    data, ctype = books.epub_entry(epub, "OEBPS/text/b c.xhtml")
    assert b"dois" in data and ctype.startswith("text/html")


@pytest.mark.parametrize("name", ["OEBPS/evil.js", "OEBPS/missing.xhtml", "../../etc/passwd", "META-INF/container.xml"])
def test_entry_refuses_scripts_missing_and_other_types(epub, name):
    with pytest.raises(FileNotFoundError):
        books.epub_entry(epub, name)


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_kb_chat_appends_sources(monkeypatch):
    sent = {}

    def fake_urlopen(req, timeout):
        sent["url"], sent["body"] = req.full_url, json.loads(req.data)
        return _Resp(json.dumps({"reply": "Resposta", "sources": [{"title": "Livro", "page": 3, "score": 0.6}]}).encode())

    monkeypatch.setattr(bedrock.urllib.request, "urlopen", fake_urlopen)
    msgs = [{"role": "user", "content": "pergunta"}]
    assert bedrock.chat(msgs, model="kb:livros") == "Resposta\n\nFontes: Livro (p. 3)"
    assert sent == {"url": "http://127.0.0.1:8765/ask", "body": {"messages": msgs}}


def test_kb_chat_down_raises_livros_error(monkeypatch):
    def down(req, timeout):
        raise bedrock.urllib.error.URLError("refused")

    monkeypatch.setattr(bedrock.urllib.request, "urlopen", down)
    with pytest.raises(RuntimeError, match="Livros"):
        bedrock.chat([{"role": "user", "content": "x"}], model="kb:livros")


def test_kb_url_only_accepts_http():
    old = bedrock.KB_URL
    bedrock.set_kb_url("file:///etc/passwd")
    assert bedrock.KB_URL == old


def test_kb_stream_relays_events(monkeypatch):
    lines = [b'data: {"t": "Ol"}\n', b"\n", b'data: {"t": "\xc3\xa1"}\n', b"\n", b'data: {"sources": []}\n']

    def fake_urlopen(req, timeout):
        assert req.full_url == "http://127.0.0.1:8765/ask/stream"
        return _Resp(b"".join(lines))

    monkeypatch.setattr(bedrock.urllib.request, "urlopen", fake_urlopen)
    out = list(bedrock.kb_stream([{"role": "user", "content": "x"}]))
    assert out == [b'data: {"t": "Ol"}\n\n', b'data: {"t": "\xc3\xa1"}\n\n', b'data: {"sources": []}\n\n']


def test_kb_stream_down_raises_livros_error(monkeypatch):
    def down(req, timeout):
        raise bedrock.urllib.error.URLError("refused")

    monkeypatch.setattr(bedrock.urllib.request, "urlopen", down)
    with pytest.raises(RuntimeError, match="Livros"):
        next(bedrock.kb_stream([{"role": "user", "content": "x"}]))
