#!/usr/bin/env python3
"""Control the phone through adb only (no scrcpy window, nothing installed on the phone).

Usage:
  phone.py wake
  phone.py open com.termux/.app.TermuxActivity
  phone.py tap-text "Termux"          # taps the center of the first element whose text/desc contains it
  phone.py tap 540 960
  phone.py swipe 540 1500 540 500 [ms]
  phone.py type "hello world"
  phone.py key 66                     # Android keycode (66=Enter, 4=Back, 3=Home)
  phone.py texts                      # list visible texts
  phone.py shot [out.png]
Set ANDROID_SERIAL to pick a device when more than one is connected.
"""
import re
import subprocess
import sys
import xml.etree.ElementTree as ET


def adb(*args, binary=False):
    r = subprocess.run(["adb", *args], capture_output=True, check=True)
    return r.stdout if binary else r.stdout.decode()


def wake():
    adb("shell", "input", "keyevent", "224")


def open_activity(component):
    adb("shell", "am", "start", "-n", component)


def tap(x, y):
    adb("shell", "input", "tap", str(x), str(y))


def swipe(x1, y1, x2, y2, ms=300):
    adb("shell", "input", "swipe", *map(str, (x1, y1, x2, y2, ms)))


def key(code):
    adb("shell", "input", "keyevent", str(code))


def type_text(text):
    # `input text` needs %s for spaces; quote the rest for the device shell.
    safe = text.replace(" ", "%s").replace("'", "'\\''")
    adb("shell", f"input text '{safe}'")


def screenshot(path="/tmp/phone.png"):
    with open(path, "wb") as f:
        f.write(adb("exec-out", "screencap", "-p", binary=True))
    return path


def elements():
    """Yield (text, desc, (cx, cy)) for every node in the current UI tree."""
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    xml = adb("exec-out", "cat", "/sdcard/ui.xml")
    for n in ET.fromstring(xml).iter("node"):
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", n.get("bounds", ""))
        if not m:
            continue
        x1, y1, x2, y2 = map(int, m.groups())
        yield n.get("text", ""), n.get("content-desc", ""), ((x1 + x2) // 2, (y1 + y2) // 2)


def tap_text(needle):
    needle = needle.lower()
    for text, desc, (cx, cy) in elements():
        if needle in text.lower() or needle in desc.lower():
            tap(cx, cy)
            return True
    return False


def main(argv):
    if not argv:
        print(__doc__)
        return 1
    cmd, a = argv[0], argv[1:]
    if cmd == "wake":
        wake()
    elif cmd == "open":
        open_activity(a[0])
    elif cmd == "tap":
        tap(a[0], a[1])
    elif cmd == "tap-text":
        if not tap_text(a[0]):
            print(f"no element matching {a[0]!r}", file=sys.stderr)
            return 2
    elif cmd == "swipe":
        swipe(*a)
    elif cmd == "type":
        type_text(a[0])
    elif cmd == "key":
        key(a[0])
    elif cmd == "texts":
        for text, desc, _ in elements():
            if text or desc:
                print(text or desc)
    elif cmd == "shot":
        print(screenshot(*a))
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
