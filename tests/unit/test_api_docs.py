"""docs/integrations/drive-api.md must list every route in server.py's dispatch table (keeps the API docs current)."""
import re

from conftest import ROOT


def test_every_route_is_documented():
    server = (ROOT / "home_server/drive/server.py").read_text()
    doc = (ROOT / "docs/integrations/drive-api.md").read_text()
    routes = set(re.findall(r'\("(GET|POST|PUT|DELETE)", "(/api/[^"]*)"\)', server))
    routes |= {("POST", "/api/login"), ("GET", "/api/login/mode"), ("GET", "/api/theme")}
    documented = set(re.findall(r"^\| (GET|POST|PUT|DELETE) \| (/api/[^ |]+) \|", doc, re.M))
    missing = sorted(routes - documented)
    assert not missing, f"add these routes to docs/integrations/drive-api.md: {missing}"
