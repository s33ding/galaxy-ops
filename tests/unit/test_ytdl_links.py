"""ytdl.check_url and the saved_links table (no network: DNS is faked)."""
import socket

import pytest
import ytdl


@pytest.fixture
def dns(monkeypatch):
    table = {"www.pornhub.com": "66.254.114.41", "evil.example": "192.168.15.1", "loop.example": "127.0.0.1"}

    def fake(host, port, *a, **k):
        if host not in table:
            raise socket.gaierror("unknown host")
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (table[host], port))]

    monkeypatch.setattr(ytdl.socket, "getaddrinfo", fake)


def test_public_link_accepted(dns):
    url = "https://www.pornhub.com/view_video.php?viewkey=abc"
    assert ytdl.check_url(url) == url


@pytest.mark.parametrize("url", [
    "", "ftp://www.pornhub.com/x", "https://u:p@www.pornhub.com/x", "https://www.pornhub.com:8080/x",
    "http://evil.example/x", "http://loop.example/x", "http://127.0.0.1/x", "https://nowhere.invalid/x",
    "https://www.pornhub.com/a b",
])
def test_bad_links_refused(dns, url):
    with pytest.raises(ValueError):
        ytdl.check_url(url)


def test_saved_links_roundtrip(dns, drive_db):
    url = "https://www.pornhub.com/view_video.php?viewkey=abc"
    first = ytdl.save_link(url)
    assert ytdl.save_link(url)["id"] == first["id"]   # saving twice keeps one row
    assert [link["host"] for link in ytdl.saved_links()] == ["pornhub.com"]
    assert ytdl.delete_link(first["id"]) and ytdl.saved_links() == []


def test_text_refused_for_other_sites(tmp_path):
    with pytest.raises(ValueError):
        ytdl.start("text", "", tmp_path, url="https://www.pornhub.com/x")


@pytest.mark.parametrize("url, folder", [
    ("https://www.pornhub.com/x", "pornhub.com"), ("https://pt.pornhub.com/x", "pornhub.com"),
    ("https://de.xhamster.com/x", "xhamster.com"), ("https://www.globo.com.br/x", "globo.com.br"), ("https://vimeo.com/1", "vimeo.com"),
])
def test_domain_folder(url, folder):
    assert ytdl.domain(url) == folder


def test_pornhub_interstitial_becomes_video_page():
    assert ytdl.canonical("https://www.pornhub.com/interstitial?viewkey=69f768a7684bc") == \
        "https://www.pornhub.com/view_video.php?viewkey=69f768a7684bc"
    assert ytdl.canonical("https://www.pornhub.com/interstitial?viewkey=a%22b") == "https://www.pornhub.com/interstitial?viewkey=a%22b"
    assert ytdl.canonical("https://vimeo.com/1?viewkey=x") == "https://vimeo.com/1?viewkey=x"
