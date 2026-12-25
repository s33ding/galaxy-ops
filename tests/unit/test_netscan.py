"""netscan.py may only scan the home network (AGENTS.md: do not widen the scope)."""
import ipaddress

import netscan
import pytest

HOME = ipaddress.ip_network("192.168.15.0/24")


@pytest.fixture(autouse=True)
def home_network(monkeypatch):
    monkeypatch.setattr(netscan, "local_network", lambda: HOME)


@pytest.mark.parametrize("target, expected", [
    ("192.168.15.51", "192.168.15.51"),
    (" 192.168.15.0/24 ", "192.168.15.0/24"),
    ("192.168.15.128/25", "192.168.15.128/25"),
    ("192.168.15.51/32", "192.168.15.51"),
])
def test_accepts_targets_inside_the_home_network(target, expected):
    assert netscan.check_target(target) == expected


@pytest.mark.parametrize("target", [
    "8.8.8.8",                 # internet
    "192.168.16.1",            # another private network
    "192.168.0.0/16",          # wider than the home network
    "10.0.0.0/8",
    "scanme.nmap.org",         # hostnames are refused
    "192.168.15.1 -sV",        # option injection
    "--script=vuln",
    "fe80::1",                 # IPv6
    "",
])
def test_refuses_targets_outside_the_home_network(target):
    with pytest.raises(ValueError):
        netscan.check_target(target)


def test_refuses_too_many_addresses():
    with pytest.raises(ValueError, match="too many"):
        netscan.check_target("192.168.15.0/24", max_addresses=16)


def test_extra_ranges_must_be_private():
    assert netscan.check_target("10.1.2.3", extra=["10.1.2.0/24"]) == "10.1.2.3"
    with pytest.raises(ValueError):
        netscan.check_target("8.8.8.8", extra=["8.8.8.0/24"])     # public range in config is ignored


@pytest.mark.parametrize("spec", ["22", "22,80,443", "8000-8100", " 22, 80 "])
def test_ports_accepted(spec):
    assert netscan.check_ports(spec) == spec.replace(" ", "")


@pytest.mark.parametrize("spec", ["", "0", "65536", "80-22", "1-5000", "22;rm -rf /", "22 --script x", "a,b"])
def test_ports_refused(spec):
    with pytest.raises(ValueError):
        netscan.check_ports(spec)


NMAP_XML = """<?xml version="1.0"?>
<nmaprun>
  <host><status state="up"/><address addr="192.168.15.13" addrtype="ipv4"/>
    <address addr="AA:BB:CC:00:11:22" addrtype="mac"/>
    <hostnames><hostname name="fedora.lan"/></hostnames>
    <ports>
      <port protocol="tcp" portid="22"><state state="open"/><service name="ssh" product="OpenSSH" version="9.9"/></port>
      <port protocol="tcp" portid="23"><state state="closed"/></port>
      <port protocol="tcp" portid="443"><state state="open"/></port>
    </ports>
  </host>
  <host><status state="down"/><address addr="192.168.15.14" addrtype="ipv4"/></host>
  <host><status state="up"/><address addr="fe80::1" addrtype="ipv6"/></host>
  <host><status state="up"/><address addr="192.168.15.51" addrtype="ipv4"/></host>
</nmaprun>"""


def test_parse_keeps_up_ipv4_hosts_and_open_ports_only():
    hosts = netscan._parse(NMAP_XML)
    assert [h["ip"] for h in hosts] == ["192.168.15.13", "192.168.15.51"]
    first = hosts[0]
    assert first["hostname"] == "fedora.lan" and first["has_ports"] is True
    assert first["ports"] == [
        {"port": 22, "proto": "tcp", "service": "ssh", "product": "OpenSSH 9.9"},
        {"port": 443, "proto": "tcp", "service": "", "product": ""},
    ]
    assert hosts[1]["has_ports"] is False       # ping scan: no port list


def test_parse_refuses_entity_expansion():
    bomb = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">' \
           '<!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY d "&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;">' \
           '<!ENTITY e "&d;&d;&d;&d;&d;&d;&d;&d;&d;&d;"><!ENTITY f "&e;&e;&e;&e;&e;&e;&e;&e;&e;&e;">' \
           '<!ENTITY g "&f;&f;&f;&f;&f;&f;&f;&f;&f;&f;"><!ENTITY h "&g;&g;&g;&g;&g;&g;&g;&g;&g;&g;">]>' \
           '<nmaprun><host><hostnames><hostname name="&h;"/></hostnames></host></nmaprun>'
    with pytest.raises(netscan.ET.ParseError):   # expat >= 2.4.1 stops the amplification
        netscan._parse(bomb)


@pytest.mark.parametrize("mac, expected", [("", ""), ("da:a1:19:00:00:01", "MAC privado (aleatório)")])
def test_vendor_private_macs(mac, expected):
    assert netscan.vendor(mac) == expected


def test_arp_table_reads_complete_entries_only(tmp_path, monkeypatch):
    arp = tmp_path / "arp"
    arp.write_text("IP address HW type Flags HW address Mask Device\n"
                   "192.168.15.13 0x1 0x2 AA:BB:CC:00:11:22 * wlan0\n"
                   "192.168.15.14 0x1 0x0 00:00:00:00:00:00 * wlan0\n")
    real = netscan.Path
    monkeypatch.setattr(netscan, "Path", lambda p: arp if p == "/proc/net/arp" else real(p))
    assert netscan.arp_table() == {"192.168.15.13": "aa:bb:cc:00:11:22"}
