#!/usr/bin/env python3
"""CrewAI agent that browses the web on the phone (default browser) through adb.

Run from the repo root:
  .venv/bin/python tools/phone_agent.py "Open example.com and tell me the page heading"

Model: Claude Haiku 5.5 on Bedrock, same as the Drive AI section (bedrock.py). Uses the AWS profile
`roberto-security-agent` (override with PHONE_AGENT_PROFILE); that key can only invoke this model.
PHONE_AGENT_MODEL overrides the model id. The phone must be connected to adb.
The agent sees the screen as text (uiautomator tree), not as an image.
"""
import functools
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
import phone  # noqa: E402
from crewai import LLM, Agent, Crew, Task  # noqa: E402
from crewai.tools import tool  # noqa: E402

os.environ.setdefault("AWS_PROFILE", os.environ.get("PHONE_AGENT_PROFILE", "roberto-security-agent"))
os.environ.setdefault("AWS_DEFAULT_REGION", "us-east-1")
os.environ.setdefault("CREWAI_TRACING_ENABLED", "false")
MAX_SCREEN_ITEMS = 80


def _screen_size():
    out = phone.adb("shell", "wm", "size")
    w, h = out.strip().split(":")[-1].strip().split("x")
    return int(w), int(h)


def safe(fn):
    """Wake the screen before the action and return adb errors to the agent as text."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            if "mWakefulness=Awake" not in phone.adb("shell", "dumpsys", "power"):
                phone.wake()
                time.sleep(1)
            return fn(*args, **kwargs)
        except subprocess.CalledProcessError as e:
            return f"adb error: {(e.stderr or e.stdout or b'').decode()[:200].strip() or e}"
    return wrapper


@tool("open_url")
@safe
def open_url(url: str) -> str:
    """Open a URL (http/https only) in the phone's default browser (Firefox/Fennec)."""
    if not url.startswith(("http://", "https://")):
        return "Error: only http:// and https:// URLs are allowed."
    out = phone.adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", url)
    if "Error" in out:
        return f"Error opening the URL: {out.strip()[:300]}"
    time.sleep(4)
    return f"Opened {url}. Call read_screen to see it."


@tool("read_screen")
@safe
def read_screen() -> str:
    """List the visible text and labels on the phone screen, top to bottom, with tap coordinates."""
    rows = []
    for text, desc, (x, y) in phone.elements():
        label = text or desc
        if label.strip():
            rows.append((y, x, label.strip()))
    rows.sort()
    lines = [f"({x},{y}) {label[:200]}" for y, x, label in rows[:MAX_SCREEN_ITEMS]]
    return "\n".join(lines) or "(no text visible)"


@tool("tap_text")
@safe
def tap_text(text: str) -> str:
    """Tap the first on-screen element whose text or description contains `text`."""
    ok = phone.tap_text(text)
    time.sleep(2)
    return "Tapped." if ok else f"No element contains {text!r}."


@tool("tap_xy")
@safe
def tap_xy(x: int, y: int) -> str:
    """Tap at screen coordinates (x, y), as listed by read_screen."""
    phone.tap(x, y)
    time.sleep(2)
    return "Tapped."


@tool("type_text")
@safe
def type_text(text: str, submit: bool = False) -> str:
    """Type text into the focused field. Set submit=true to press Enter afterwards."""
    phone.type_text(text)
    if submit:
        phone.key(66)
    time.sleep(2)
    return "Typed."


@tool("scroll")
@safe
def scroll(direction: str) -> str:
    """Scroll the page: 'down' shows content further down, 'up' goes back up."""
    w, h = _screen_size()
    a, b = (int(h * 0.75), int(h * 0.25)) if direction == "down" else (int(h * 0.25), int(h * 0.75))
    phone.swipe(w // 2, a, w // 2, b, 250)
    time.sleep(1)
    return f"Scrolled {direction}."


@tool("go_back")
@safe
def go_back() -> str:
    """Press the Android Back button."""
    phone.key(4)
    time.sleep(1)
    return "Back."


def build_crew(goal: str) -> Crew:
    llm = LLM(model=os.environ.get("PHONE_AGENT_MODEL", "bedrock/us.anthropic.claude-haiku-5-5"))
    agent = Agent(
        role="Phone web browser operator",
        goal="Complete browsing tasks on an Android phone using the default browser.",
        backstory=(
            "You control a real phone through tools. You cannot see images: call read_screen to "
            "see the text on screen. Open pages with open_url, then read, tap, type and scroll. "
            "Check the screen after each action. Never enter passwords or payment details."
        ),
        tools=[open_url, read_screen, tap_text, tap_xy, type_text, scroll, go_back],
        llm=llm,
        max_iter=15,
        verbose=True,
    )
    task = Task(
        description=goal,
        expected_output="A short answer to the task, based on what was read on the phone screen.",
        agent=agent,
    )
    return Crew(agents=[agent], tasks=[task], verbose=True)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    print(build_crew(" ".join(sys.argv[1:])).kickoff())
