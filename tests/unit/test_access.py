"""Device allow list for nginx and sshd (access.py)."""
import access
import pytest


@pytest.mark.parametrize("value, expected", [("192.168.15.13", "192.168.15.13"), (" 10.0.0.2 ", "10.0.0.2"), ("", "")])
def test_ip_accepts_device_addresses(value, expected):
    assert access._ip(value) == expected


@pytest.mark.parametrize("value", ["0.0.0.0", "224.0.0.1", "::1", "192.168.15.0/24", "host.lan", "1.2.3.4; deny"])
def test_ip_refuses_anything_else(value):
    with pytest.raises(ValueError):
        access._ip(value)


def test_render_off_allows_everyone():
    nginx, sshd = access._render({"on": False, "devices": []})
    assert "allow all;" in nginx
    assert "AllowUsers" not in sshd


def test_render_on_lists_devices_and_always_keeps_localhost():
    state = {"on": True, "devices": [
        {"ip": "192.168.15.13", "browser": True, "ssh": True},
        {"ip": "192.168.15.40", "browser": True, "ssh": False},
    ]}
    nginx, sshd = access._render(state)
    assert nginx.splitlines()[1:] == ["allow 127.0.0.1;", "allow 192.168.15.13;", "allow 192.168.15.40;", "deny all;"]
    assert sshd.splitlines()[1] == "AllowUsers *@127.0.0.1 *@192.168.15.13"


def test_save_refuses_to_lock_out_the_saving_device(drive_db):
    devices = [{"ip": "192.168.15.13", "browser": True, "ssh": True}]
    with pytest.raises(access.SelfLockout):
        access.save(True, devices, client_ip="192.168.15.77")


def test_save_refuses_duplicate_ips(drive_db):
    devices = [{"ip": "192.168.15.13", "browser": True}, {"ip": "192.168.15.13", "ssh": True}]
    with pytest.raises(ValueError, match="repetido"):
        access.save(False, devices, client_ip="192.168.15.13")
