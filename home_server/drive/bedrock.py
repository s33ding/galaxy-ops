"""Minimal Bedrock Runtime client (InvokeModel, SigV4), no boto3: boto3 is not installed on the phone and would
pull a heavy dependency chain just for one HTTPS call. Used by the AI chat page (server.py, /api/ai).

Credentials: SSM SecureStrings on the home AWS account (termux-bedrock-access-key / -secret-key), the
"roberto-security-agent" IAM user on a different AWS account (248189947068), scoped to:
  - bedrock:InvokeModel / InvokeModelWithResponseStream on the us.anthropic.claude-haiku-5-5 inference profile only
  - bedrock:InvokeModel on amazon.titan-embed-text-v2:0 (unused here; reserved for the HexStrike memory)
No other model, no ListFoundationModels, nothing else. See the AI chat key.
"""
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

MODEL_ID = "us.anthropic.claude-haiku-5-5"
# Models the chat may use: id -> label. The key can only invoke what its IAM policy allows (today: Haiku only), so a
# model added here (or via "ai_models" in config.json) also has to be allowed in the agent's AWS account.
MODELS = {
    MODEL_ID: "Claude Haiku 5.5 (rápido)",
    "us.meta.llama3-3-70b-instruct-v1:0": "Llama 3.3 70B",
    "us.meta.llama3-1-8b-instruct-v1:0": "Llama 3.1 8B (rápido)",
    "us.meta.llama3-2-3b-instruct-v1:0": "Llama 3.2 3B (mais leve)",
    "us.meta.llama4-scout-17b-instruct-v1:0": "Llama 4 Scout 17B",
    "ollama:llama3.1:8b": "Llama 3.1 8B (no PC, grátis)",
    "kb:livros": "📚 Livros (bibliotecário no PC)",
}
# Librarian agent on the PC (CrewAI + Ollama + pgvector over the books in Download/Books, kb_api.py in
# ~/levav-it/crewai/knowledge_base). Same trick as Ollama: kb-tunnel.service on the PC runs
# ssh -R 127.0.0.1:8765:127.0.0.1:8765 termux, so the phone sees it on its own loopback. "kb_url" in config.json overrides.
KB_URL = "http://127.0.0.1:8765"
KB_TIMEOUT = 600   # llama 8B on the PC CPU: 1-3 min per answer
# Ollama on the PC. It listens on the PC's 127.0.0.1 only, so the PC opens a reverse tunnel to the phone
# (ssh -R 11434:127.0.0.1:11434 termux) and the phone sees it as 127.0.0.1:11434. Override with "ollama_url" in config.json.
OLLAMA_URL = "http://127.0.0.1:11434"
OLLAMA_TIMEOUT = 120   # a 7-8B model on the PC CPU/GPU may take a while on the first token


def set_ollama_url(url: str):
    global OLLAMA_URL
    if isinstance(url, str) and url.startswith("http://"):
        OLLAMA_URL = url.rstrip("/")


def _ollama_chat(messages: list, system: str, max_tokens: int, model: str) -> str:
    msgs = ([{"role": "system", "content": system}] if system else []) + messages
    body = json.dumps({"model": model, "messages": msgs, "stream": False,
                       "options": {"num_predict": min(int(max_tokens), 2048)}}).encode()
    req = urllib.request.Request(f"{OLLAMA_URL}/api/chat", data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=OLLAMA_TIMEOUT) as r:
            out = json.loads(r.read())
    except (urllib.error.URLError, OSError) as e:
        raise RuntimeError(f"Ollama (PC) fora do ar: {e}")
    return out.get("message", {}).get("content", "").strip() or "(sem resposta)"


def set_kb_url(url: str):
    global KB_URL
    if isinstance(url, str) and url.startswith("http://"):
        KB_URL = url.rstrip("/")


def _kb_chat(messages: list) -> str:
    """Ask the librarian. The reply ends with the books and pages it used."""
    body = json.dumps({"messages": messages}).encode()
    req = urllib.request.Request(f"{KB_URL}/ask", data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=KB_TIMEOUT) as r:
            out = json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Livros (PC): {json.loads(e.read() or b'{}').get('error', e)}")
    except (urllib.error.URLError, OSError) as e:
        raise RuntimeError(f"Livros (PC) fora do ar: {e}")
    reply = str(out.get("reply") or "(sem resposta)").strip()
    sources = [s for s in out.get("sources") or [] if isinstance(s, dict)][:6]
    if sources:
        reply += "\n\nFontes: " + "; ".join(f"{s.get('title')} (p. {s.get('page')})" for s in sources)
    return reply


def kb_stream(messages: list):
    """Librarian answer as server-sent event lines (bytes), straight from kb_api.py /ask/stream."""
    body = json.dumps({"messages": messages}).encode()
    req = urllib.request.Request(f"{KB_URL}/ask/stream", data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        r = urllib.request.urlopen(req, timeout=KB_TIMEOUT)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Livros (PC): {json.loads(e.read() or b'{}').get('error', e)}")
    except (urllib.error.URLError, OSError) as e:
        raise RuntimeError(f"Livros (PC) fora do ar: {e}")
    with r:
        for line in r:
            if line.strip():
                yield line.rstrip(b"\n") + b"\n\n"


def set_extra_models(extra: dict):
    """Models from config.json: {"ai_models": {"us.anthropic.claude-...": "Label"}}. Ids are checked, never trusted."""
    for mid, label in (extra or {}).items():
        if isinstance(mid, str) and 3 <= len(mid) <= 120 and all(c.isalnum() or c in ".-_:" for c in mid):
            MODELS[mid] = str(label)[:60]
REGION = "us-east-1"          # inference profile region (the Bedrock account, not the home account)
HOME_REGION = "us-east-1"     # region of the home account's SSM parameters holding this key
SERVICE = "bedrock"
MAX_TOKENS = 512
TIMEOUT = 30

_cred_cache = {"t": 0.0, "key": None, "secret": None}
CRED_TTL = 600   # SSM is only re-read every 10 minutes; the key does not rotate under the agent


def _ssm_get(name: str) -> str:
    """Decrypt one SecureString with the Termux IAM user's own SigV4 request (no boto3 here either)."""
    key = os.environ.get("AWS_ACCESS_KEY_ID")
    secret = os.environ.get("AWS_SECRET_ACCESS_KEY")
    if not key or not secret:
        import configparser
        parser = configparser.ConfigParser()
        parser.read(os.path.expanduser("~/.aws/credentials"))
        section = parser["default"] if parser.has_section("default") else None
        if section:
            key, secret = section.get("aws_access_key_id"), section.get("aws_secret_access_key")
    if not key or not secret:
        raise RuntimeError("no AWS credentials (env or ~/.aws/credentials) to read SSM")
    body = json.dumps({"Name": name, "WithDecryption": True}).encode()
    headers = _sign("ssm", HOME_REGION, key, secret, "POST", "/", body,
                     {"X-Amz-Target": "AmazonSSM.GetParameter", "Content-Type": "application/x-amz-json-1.1"})
    req = urllib.request.Request(f"https://ssm.{HOME_REGION}.amazonaws.com/", data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.loads(r.read())["Parameter"]["Value"]


def _credentials() -> tuple[str, str]:
    """Bedrock key (roberto-security-agent, other AWS account), cached: SSM on the home account."""
    now = time.monotonic()
    if _cred_cache["key"] and now - _cred_cache["t"] < CRED_TTL:
        return _cred_cache["key"], _cred_cache["secret"]
    access = _ssm_get("termux-bedrock-access-key")
    secret = _ssm_get("termux-bedrock-secret-key")
    _cred_cache.update(t=now, key=access, secret=secret)
    return access, secret


def _sign_key(secret: str, date: str, region: str, service: str) -> bytes:
    def h(key, msg):
        return hmac.new(key, msg.encode(), hashlib.sha256).digest()
    return h(h(h(h(("AWS4" + secret).encode(), date), region), service), "aws4_request")


def _sign(service: str, region: str, access_key: str, secret_key: str, method: str, path: str, body: bytes,
          extra_headers: dict) -> dict:
    now = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    date = now[:8]
    host = f"{service}-runtime.{region}.amazonaws.com" if service == "bedrock" else f"{service}.{region}.amazonaws.com"
    headers = {"host": host, "x-amz-date": now, **{k.lower(): v for k, v in extra_headers.items()}}
    signed_headers = ";".join(sorted(headers))
    canonical_headers = "".join(f"{k}:{headers[k]}\n" for k in sorted(headers))
    payload_hash = hashlib.sha256(body).hexdigest()
    canonical_request = f"{method}\n{path}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    scope = f"{date}/{region}/{service}/aws4_request"
    to_sign = f"AWS4-HMAC-SHA256\n{now}\n{scope}\n{hashlib.sha256(canonical_request.encode()).hexdigest()}"
    signature = hmac.new(_sign_key(secret_key, date, region, service), to_sign.encode(), hashlib.sha256).hexdigest()
    auth = (f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={signed_headers}, Signature={signature}")
    return {"Authorization": auth, "X-Amz-Date": now, "Host": host, **extra_headers}


def chat(messages: list, system: str = "", max_tokens: int = MAX_TOKENS, model: str = None) -> str:
    """messages: [{"role": "user"|"assistant", "content": "..."}, ...]. Returns the assistant's reply text."""
    model = model or MODEL_ID
    if model not in MODELS:
        raise ValueError("modelo desconhecido")
    if model == "kb:livros":
        return _kb_chat(messages)
    if model.startswith("ollama:"):
        return _ollama_chat(messages, system, max_tokens, model[len("ollama:"):])
    access, secret = _credentials()
    converse = "anthropic" not in model   # Llama and others: the uniform Converse API (the Anthropic body does not fit them)
    if converse:
        body = {"messages": [{"role": m["role"], "content": [{"text": m["content"]}]} for m in messages],
                "inferenceConfig": {"maxTokens": min(int(max_tokens), 2048)}}
        if system:
            body["system"] = [{"text": system}]
    else:
        body = {"anthropic_version": "bedrock-2023-05-31", "max_tokens": min(int(max_tokens), 2048), "messages": messages}
        if system:
            body["system"] = system
    data = json.dumps(body).encode()
    path = f"/model/{urllib.parse.quote(model, safe='')}/{'converse' if converse else 'invoke'}"   # ":" in ids must be sent as %3A
    headers = _sign(SERVICE, REGION, access, secret, "POST", urllib.parse.quote(path, safe="/"), data,
                   {"Content-Type": "application/json", "Accept": "application/json"})   # canonical path is URI-encoded twice
    req = urllib.request.Request(f"https://bedrock-runtime.{REGION}.amazonaws.com{path}", data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            out = json.loads(r.read())
    except urllib.error.HTTPError as e:
        detail = json.loads(e.read() or b"{}").get("message", str(e))
        raise RuntimeError(f"Bedrock: {detail}")
    if converse:
        out = out.get("output", {}).get("message", {})
    parts = [c["text"] for c in out.get("content", []) if c.get("type", "text") == "text" and "text" in c]
    return "\n".join(parts).strip() or "(sem resposta)"
