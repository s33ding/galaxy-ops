"""Shared test setup.

The code under test runs on the phone (Termux) and in AWS Lambda. Tests run on any Linux with Python 3.12+:
every SQLite database goes to a temporary folder and nothing touches the network, the phone or AWS.
"""
import importlib
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
for sub in ("home_server/drive", "tools/aws/galaxy_ops_login"):
    sys.path.insert(0, str(ROOT / sub))


@pytest.fixture
def drive_db(tmp_path, monkeypatch):
    """Point the Drive's SQLite store (drive.db) at a fresh file for one test."""
    import sqlite_auth

    monkeypatch.setattr(sqlite_auth, "DB", tmp_path / "drive.db")
    return tmp_path / "drive.db"


@pytest.fixture
def lambda_module(monkeypatch):
    """Import the galaxy-ops-login Lambda with dummy AWS settings (no call reaches AWS)."""
    monkeypatch.setenv("VERIFIER_ROLE", "arn:aws:iam::000000000000:role/test")
    monkeypatch.setenv("AWS_DEFAULT_REGION", "us-east-1")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test")
    import lambda_function

    return importlib.reload(lambda_function)
