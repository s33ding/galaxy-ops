#!/usr/bin/env python3
"""Ask the Llama model on the notebook a question, as user my-server, over SSH.

Ollama runs on the notebook as my-server and listens on 127.0.0.1 only, so it is never reachable from the network.
This script opens an SSH session, starts that Ollama if it is not running, pulls the model if it is missing, and
sends the question to the local API. The question travels in the SSH stdin as JSON, never in a command line.

    python tools/notebook/llama_question.py "Qual a capital do Brasil?"
    echo "Resuma: ..." | python tools/notebook/llama_question.py -
    python tools/notebook/llama_question.py -m llama3.2:3b --host 192.168.15.20 "..."

Env: LLAMA_HOST (default 192.168.15.16), LLAMA_USER (my-server), LLAMA_MODEL (llama3.1:8b), LLAMA_PORT (11434).
"""
import argparse
import json
import os
import re
import shlex
import subprocess
import sys
import time

DEFAULT_HOST = os.environ.get("LLAMA_HOST", "192.168.15.16")
DEFAULT_USER = os.environ.get("LLAMA_USER", "my-server")
DEFAULT_MODEL = os.environ.get("LLAMA_MODEL", "llama3.1:8b")
DEFAULT_PORT = int(os.environ.get("LLAMA_PORT", "11434"))

MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}(:[A-Za-z0-9._-]{1,40})?$")
HOST_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$")

# Runs on the notebook. $1 = port, $2 = model. The request body arrives on stdin.
REMOTE = r"""
set -eu
port=$1; model=$2; url=http://127.0.0.1:$port
if ! curl -fs -m 3 "$url/api/version" >/dev/null; then
  mkdir -p ~/.ollama
  OLLAMA_HOST=127.0.0.1:$port nohup ollama serve >~/.ollama/serve.log 2>&1 </dev/null &
  for _ in $(seq 30); do curl -fs -m 2 "$url/api/version" >/dev/null && break; sleep 1; done
fi
if ! OLLAMA_HOST=127.0.0.1:$port ollama show "$model" >/dev/null 2>&1; then
  echo "baixando $model (primeira vez)..." >&2
  OLLAMA_HOST=127.0.0.1:$port ollama pull "$model" >&2
fi
curl -fsS -m 600 -H 'Content-Type: application/json' --data-binary @- "$url/api/chat"
"""


def build_ssh(host: str, user: str, port: int, model: str) -> list:
    if not HOST_RE.match(host):
        raise ValueError(f"host inválido: {host[:60]}")
    if not re.match(r"^[a-z_][a-z0-9_-]{0,31}$", user):
        raise ValueError(f"usuário inválido: {user[:40]}")
    if not MODEL_RE.match(model):
        raise ValueError(f"modelo inválido: {model[:60]}")
    if not 1024 <= port <= 65535:
        raise ValueError(f"porta inválida: {port}")
    remote = "bash -c " + shlex.quote(REMOTE) + " llama " + shlex.quote(str(port)) + " " + shlex.quote(model)
    return ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", f"{user}@{host}", remote]


def build_body(question: str, model: str, system: str | None = None) -> bytes:
    messages = [{"role": "system", "content": system}] if system else []
    messages.append({"role": "user", "content": question})
    return json.dumps({"model": model, "messages": messages, "stream": False}).encode()


def parse_answer(raw: bytes) -> tuple[str, dict]:
    data = json.loads(raw)
    if "error" in data:
        raise RuntimeError(data["error"])
    stats = {}
    if data.get("eval_count") and data.get("eval_duration"):
        stats["tokens"] = data["eval_count"]
        stats["tok_s"] = round(data["eval_count"] / (data["eval_duration"] / 1e9), 1)
    return data["message"]["content"].strip(), stats


def ask(question: str, host=DEFAULT_HOST, user=DEFAULT_USER, model=DEFAULT_MODEL, port=DEFAULT_PORT,
        system=None, timeout=900) -> tuple[str, dict]:
    cmd = build_ssh(host, user, port, model)
    r = subprocess.run(cmd, input=build_body(question, model, system), capture_output=True, timeout=timeout)
    if r.returncode != 0:
        err = r.stderr.decode(errors="replace").strip().splitlines()
        raise RuntimeError(err[-1] if err else f"ssh saiu com código {r.returncode}")
    return parse_answer(r.stdout)


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="Pergunta ao Llama do notebook (usuário my-server, via SSH).")
    p.add_argument("question", help='a pergunta, ou "-" para ler do stdin')
    p.add_argument("-m", "--model", default=DEFAULT_MODEL)
    p.add_argument("--host", default=DEFAULT_HOST)
    p.add_argument("--user", default=DEFAULT_USER)
    p.add_argument("--port", type=int, default=DEFAULT_PORT)
    p.add_argument("-s", "--system", help="instrução de sistema (opcional)")
    p.add_argument("-v", "--verbose", action="store_true", help="mostra tempo e tokens/s")
    a = p.parse_args(argv)
    question = sys.stdin.read() if a.question == "-" else a.question
    if not question.strip():
        p.error("pergunta vazia")
    t0 = time.monotonic()
    try:
        answer, stats = ask(question, a.host, a.user, a.model, a.port, a.system)
    except (ValueError, RuntimeError, subprocess.TimeoutExpired, json.JSONDecodeError) as e:
        print(f"erro: {e}", file=sys.stderr)
        return 1
    print(answer)
    if a.verbose:
        extra = f", {stats['tokens']} tokens, {stats['tok_s']} tok/s" if stats else ""
        print(f"[{a.model} em {a.user}@{a.host}: {time.monotonic() - t0:.1f}s{extra}]", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
