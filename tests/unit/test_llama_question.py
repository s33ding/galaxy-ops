"""tools/notebook/llama_question.py: argument checks, request body and answer parsing (no SSH, no network)."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools/notebook"))
import llama_question as lq  # noqa: E402


def test_build_ssh_quotes_and_validates():
    cmd = lq.build_ssh("192.168.15.16", "my-server", 11434, "llama3.2:1b")
    assert cmd[:5] == ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10"]
    assert cmd[5] == "my-server@192.168.15.16"
    assert cmd[6].endswith(" llama 11434 llama3.2:1b")


@pytest.mark.parametrize("host,user,port,model", [
    ("192.168.15.16;rm", "my-server", 11434, "llama3.2:1b"),
    ("192.168.15.16", "my server", 11434, "llama3.2:1b"),
    ("192.168.15.16", "my-server", 80, "llama3.2:1b"),
    ("192.168.15.16", "my-server", 11434, "llama3.2:1b; reboot"),
    ("192.168.15.16", "my-server", 11434, "$(id)"),
])
def test_build_ssh_rejects_bad_input(host, user, port, model):
    with pytest.raises(ValueError):
        lq.build_ssh(host, user, port, model)


def test_question_goes_in_body_not_command():
    q = "o que é `rm -rf /` e $(id)?"
    body = json.loads(lq.build_body(q, "llama3.2:1b", "seja breve"))
    assert body == {"model": "llama3.2:1b", "stream": False, "messages": [
        {"role": "system", "content": "seja breve"}, {"role": "user", "content": q}]}
    assert q not in " ".join(lq.build_ssh("h", "my-server", 11434, "llama3.2:1b"))


def test_parse_answer_and_error():
    raw = json.dumps({"message": {"content": " Brasília. "}, "eval_count": 20, "eval_duration": 2_000_000_000})
    assert lq.parse_answer(raw.encode()) == ("Brasília.", {"tokens": 20, "tok_s": 10.0})
    with pytest.raises(RuntimeError, match="not found"):
        lq.parse_answer(b'{"error": "model not found"}')


def test_main_reports_ssh_failure(monkeypatch, capsys):
    def fake_run(cmd, **kw):
        return subprocess.CompletedProcess(cmd, 255, b"", b"ssh: connect to host x port 22: No route to host\n")
    monkeypatch.setattr(lq.subprocess, "run", fake_run)
    assert lq.main(["oi"]) == 1
    assert "No route to host" in capsys.readouterr().err


def test_main_prints_answer(monkeypatch, capsys):
    seen = {}

    def fake_run(cmd, input, **kw):
        seen["body"] = json.loads(input)
        return subprocess.CompletedProcess(cmd, 0, b'{"message": {"content": "Bras\\u00edlia"}}', b"")
    monkeypatch.setattr(lq.subprocess, "run", fake_run)
    assert lq.main(["Capital do Brasil?"]) == 0
    assert capsys.readouterr().out.strip() == "Brasília"
    assert seen["body"]["messages"][-1]["content"] == "Capital do Brasil?"
