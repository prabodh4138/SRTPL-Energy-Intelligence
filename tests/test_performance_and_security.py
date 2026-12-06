"""
Security and performance regression tests for SRTPL FastAPI backend and Supabase data layer.
All tests run safely against FastAPI TestClient using in-memory / mocked dependencies without mutating live DB.
"""
from __future__ import annotations

import os
import sys
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

os.environ.setdefault("DISABLE_STARTUP_WARMUP", "true")

from backend.main import app


def test_security_headers_and_strict_cors():
    client = TestClient(app)

    # Disallowed origin must NOT receive Access-Control-Allow-Origin: * with credentials
    res_bad = client.get("/api/health", headers={"Origin": "https://untrusted-site.example"})
    assert res_bad.status_code == 200
    assert res_bad.headers.get("access-control-allow-origin") != "*"
    assert res_bad.headers.get("x-content-type-options") == "nosniff"
    assert res_bad.headers.get("x-frame-options") == "DENY"
    assert res_bad.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
    assert res_bad.headers.get("cache-control") == "no-store"

    # Trusted frontend origin IS echoed cleanly
    res_ok = client.get("/api/health", headers={"Origin": "https://srtpl-energy-frontend.onrender.com"})
    assert res_ok.status_code == 200
    assert res_ok.headers.get("access-control-allow-origin") == "https://srtpl-energy-frontend.onrender.com"


def test_csv_formula_injection_and_filename_sanitization():
    client = TestClient(app)
    res = client.post(
        "/api/reports/custom-export",
        json={
            "format": "csv",
            "title": "../../etc/passwd\r\nX-Injected: yes",
            "columns": ["bill_number", "notes", "amount"],
            "labels": {"bill_number": "Bill", "notes": "Notes", "amount": "Amount"},
            "rows": [
                {"bill_number": "=CMD|'/C calc'!A0", "notes": "+SUM(1,2)", "amount": "-125.50"},
                {"bill_number": "B-101", "notes": "@evil()", "amount": "-CMD|x"},
            ],
        },
    )
    assert res.status_code == 200
    disp = res.headers.get("content-disposition", "")
    assert ".." not in disp and "\r" not in disp and "\n" not in disp
    assert "SRTPL_" in disp

    body = res.content.decode("utf-8-sig")
    # Dangerous leading formula prefixes neutralized with leading quote; numeric negative stays unescaped
    assert "'=CMD|'/C calc'!A0" in body
    assert "'+SUM(1,2)" in body
    assert "'@evil()" in body
    assert "'-CMD|x" in body
    assert ",-125.50" in body


def test_juno_reset_requires_admin_token_when_configured(monkeypatch):
    client = TestClient(app)
    monkeypatch.setenv("ADMIN_TOKEN", "super-secret-admin-token")

    r_unauth = client.post("/api/juno/reset")
    assert r_unauth.status_code == 401

    r_wrong = client.delete("/api/juno/batches", headers={"x-admin-token": "wrong-token"})
    assert r_wrong.status_code == 401

    with patch("core.supabase_manager.get_supabase_client", return_value=None):
        r_ok = client.post("/api/juno/reset", headers={"x-admin-token": "super-secret-admin-token"})
        assert r_ok.status_code == 200
        assert r_ok.json()["status"] == "SUCCESS"


def test_supabase_client_pooling_reuses_instance(monkeypatch, tmp_path):
    from core import supabase_manager

    fake_client = object()
    create_calls = 0

    def _fake_create_client(url, key, options=None):
        nonlocal create_calls
        create_calls += 1
        return fake_client

    supabase_manager.invalidate_supabase_client_pool()
    monkeypatch.setattr(
        supabase_manager,
        "resolve_supabase_credentials",
        lambda *_args, **_kwargs: ("https://pooled-test.supabase.co", "pooled-test-key"),
    )

    mock_supa_mod = MagicMock()
    mock_supa_mod.create_client = _fake_create_client
    mock_supa_mod.ClientOptions = lambda **kw: kw

    with patch.dict("sys.modules", {"supabase": mock_supa_mod}):
        c1 = supabase_manager.get_supabase_client()
        c2 = supabase_manager.get_supabase_client()
        assert c1 is fake_client
        assert c2 is fake_client
        assert create_calls == 1

    supabase_manager.invalidate_supabase_client_pool()
