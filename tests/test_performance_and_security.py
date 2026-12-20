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


def test_fetch_all_rows_paginates_over_1000_and_falls_back_on_mocks():
    from active_app.core.db_sync import _fetch_all_rows

    all_rows = [{"id": i} for i in range(1185)]
    range_calls: list[tuple[int, int]] = []

    class _Query:
        def __init__(self):
            self._start = 0
            self._end = 999

        def range(self, start: int, end: int):
            range_calls.append((start, end))
            self._start = start
            self._end = end
            return self

        def execute(self):
            return type("_Res", (), {"data": all_rows[self._start : self._end + 1]})()

    class _RealLikeClient:
        pass

    rows = _fetch_all_rows(lambda: _Query(), _RealLikeClient(), page_size=1000)
    assert rows is not None
    assert len(rows) == 1185
    assert rows[0]["id"] == 0
    assert rows[-1]["id"] == 1184
    assert range_calls == [(0, 999), (1000, 1999)]

    mock_client = MagicMock()
    mock_query = MagicMock()
    mock_query.execute.return_value = MagicMock(data=[{"id": 42}])
    mock_rows = _fetch_all_rows(lambda: mock_query, mock_client, page_size=1000)
    assert mock_rows == [{"id": 42}]
    mock_query.range.assert_not_called()


def test_clearance_summary_sorts_months_chronologically_desc_and_keeps_07_08_2026():
    import pandas as pd
    from active_app.core.db_sync import _compute_month_wise_bill_clearance_summary

    consumers_df = pd.DataFrame([
        {"consumer_account_no": "A1"},
        {"consumer_account_no": "A2"},
    ])
    merged_df = pd.DataFrame([
        {"bill_month": "12/2025", "bill_number": "B-1225", "payment_status": "PAID", "total_amount_payable": 100.0, "amount_paid": 100.0, "outstanding_balance": 0.0},
        {"bill_month": "07/2026", "bill_number": "B-0726-1", "payment_status": "PAID", "total_amount_payable": 200.0, "amount_paid": 200.0, "outstanding_balance": 0.0},
        {"bill_month": "07/2026", "bill_number": "B-0726-2", "payment_status": "UNPAID", "total_amount_payable": 300.0, "amount_paid": 0.0, "outstanding_balance": 300.0},
        {"bill_month": "08/2026", "bill_number": "B-0826-1", "payment_status": "PAID", "total_amount_payable": 400.0, "amount_paid": 400.0, "outstanding_balance": 0.0},
        {"bill_month": "11/2026", "bill_number": "B-1126-1", "payment_status": "UNPAID", "total_amount_payable": 500.0, "amount_paid": 0.0, "outstanding_balance": 500.0},
        {"bill_month": "09/2026", "bill_number": "B-0926-1", "payment_status": "PAID", "total_amount_payable": 600.0, "amount_paid": 600.0, "outstanding_balance": 0.0},
    ])

    summary_df = _compute_month_wise_bill_clearance_summary(merged_df=merged_df, consumers_df=consumers_df)
    assert list(summary_df["bill_month"]) == ["11/2026", "09/2026", "08/2026", "07/2026", "12/2025"]
    by_month = {row["bill_month"]: row for row in summary_df.to_dict(orient="records")}
    assert by_month["07/2026"]["bills_generated"] == 2
    assert by_month["07/2026"]["payment_done"] == 1
    assert by_month["08/2026"]["bills_generated"] == 1
    assert by_month["08/2026"]["bills_unbilled"] == 1


def test_bill_analytics_normalizes_iso_and_text_months_with_receipts():
    import pandas as pd
    from backend.services import bill_analytics_service

    assert bill_analytics_service._canonical_month_label("2026/08") == "08/2026"
    assert bill_analytics_service._canonical_month_label("Sep 2026") == "09/2026"

    bills_df = pd.DataFrame([
        {"bill_number": "B1", "consumer_account_no": "A1", "toll_plaza_id": "TP01", "bill_type": "HT", "consumer_scope": "PLAZA", "bill_month": "2026/07", "total_amount_payable": 1000.0, "total_billed_kwh": 100.0, "payment_status": "PAID"},
        {"bill_number": "B2", "consumer_account_no": "A1", "toll_plaza_id": "TP01", "bill_type": "HT", "consumer_scope": "PLAZA", "bill_month": "2026/08", "total_amount_payable": 2000.0, "total_billed_kwh": 200.0, "payment_status": "PAID"},
        {"bill_number": "B3", "consumer_account_no": "A1", "toll_plaza_id": "TP01", "bill_type": "HT", "consumer_scope": "PLAZA", "bill_month": "Sep 2026", "total_amount_payable": 3000.0, "total_billed_kwh": 300.0, "payment_status": "UNPAID"},
    ])
    receipts_df = pd.DataFrame([
        {"receipt_no": "R1", "consumer_no": "A1", "bill_month": "07/2026", "amount_paid": 1000.0, "allocated_amount": 1000.0, "unallocated_balance": 0.0, "payment_type": "NEFT"},
        {"receipt_no": "R2", "consumer_no": "A1", "bill_month": "08/2026", "amount_paid": 2000.0, "allocated_amount": 2000.0, "unallocated_balance": 0.0, "payment_type": "NEFT"},
        {"receipt_no": "R3", "consumer_no": "A1", "bill_month": "09/2026", "amount_paid": 500.0, "allocated_amount": 0.0, "unallocated_balance": 500.0, "payment_type": "RTGS"},
    ])
    consumers_df = pd.DataFrame([{"consumer_account_no": "A1", "toll_plaza_id": "TP01", "bill_type": "HT", "consumer_scope": "PLAZA"}])
    empty_df = pd.DataFrame()

    with patch("backend.services.bill_analytics_service.get_official_bill_register", return_value=bills_df), \
         patch("backend.services.bill_analytics_service.get_all_payment_receipts", return_value=receipts_df), \
         patch("backend.services.bill_analytics_service.get_all_consumer_accounts", return_value=consumers_df), \
         patch("backend.services.bill_analytics_service.get_bill_review_queue", return_value=empty_df), \
         patch("backend.services.bill_analytics_service.get_rejected_bills_bucket", return_value=empty_df), \
         patch("backend.services.bill_analytics_service.get_budget_vs_actual", return_value=empty_df), \
         patch("backend.services.bill_analytics_service.get_rebate_performance", return_value=empty_df), \
         patch("backend.services.bill_analytics_service.get_audit_events", return_value=empty_df), \
         patch("backend.services.bill_analytics_service.get_merged_bill_receipt_reconciliation", return_value=empty_df), \
         patch("backend.services.bill_analytics_service.get_receipt_reconciliation", return_value=receipts_df), \
         patch("backend.services.bill_analytics_service.get_month_wise_bill_clearance_summary", return_value=[]):
        out = bill_analytics_service.compute_comprehensive_bill_analytics()

    assert out["filters"]["available_months"] == ["07/2026", "08/2026", "09/2026"]
    trend = {row["month"]: row for row in out["monthly_trend"]}
    assert set(trend.keys()) == {"07/2026", "08/2026", "09/2026"}
    assert trend["07/2026"]["bill_count"] == 1
    assert trend["07/2026"]["receipt_count"] == 1
    assert trend["08/2026"]["bill_count"] == 1
    assert trend["08/2026"]["receipt_count"] == 1
    assert trend["09/2026"]["bill_count"] == 1
    assert trend["09/2026"]["receipt_count"] == 1
