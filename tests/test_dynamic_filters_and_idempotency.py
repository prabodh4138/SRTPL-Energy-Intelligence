"""
Regression tests for dynamic filter normalization, register date enrichment, and
Idempotency-Key mutation replay. No live database mutations are performed.
"""
from __future__ import annotations

import os
import sys
import uuid

import pandas as pd
from fastapi.testclient import TestClient

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

os.environ.setdefault("DISABLE_STARTUP_WARMUP", "true")

from backend.main import app, _is_cacheable_get
from backend.services.bill_analytics_service import (
    _filter_df,
    _matches_bill_month,
    _month_filter_key,
    _norm_filter,
)


def test_norm_filter_blank_and_whitespace_values():
    assert _norm_filter(None) == "ALL"
    assert _norm_filter("") == "ALL"
    assert _norm_filter("   ") == "ALL"
    assert _norm_filter(" all ") == "ALL"
    assert _norm_filter(" tp01 ") == "tp01"


def test_filter_df_is_case_whitespace_and_month_format_tolerant():
    df = pd.DataFrame(
        [
            {"bill_number": "B1", "toll_plaza_id": " TP01 ", "bill_type": "ht", "bill_month": "2026-10-01"},
            {"bill_number": "B2", "toll_plaza_id": "TP01", "bill_type": "LT", "bill_month": "10/2026"},
            {"bill_number": "B3", "toll_plaza_id": "TP02", "bill_type": "HT", "bill_month": "Nov-2026"},
        ]
    )

    assert _filter_df(df, toll_plaza=" tp01 ", bill_type="HT")["bill_number"].tolist() == ["B1"]
    assert sorted(_filter_df(df, toll_plaza="tp01", bill_month="2026/10")["bill_number"].tolist()) == ["B1", "B2"]
    assert sorted(_filter_df(df, bill_month="10/2026")["bill_number"].tolist()) == ["B1", "B2"]
    assert _filter_df(df, bill_type=" ALL ", toll_plaza=" ALL ")["bill_number"].tolist() == ["B1", "B2", "B3"]


def test_matches_bill_month_supports_iso_slash_and_month_names():
    assert _month_filter_key("10/2026") == (2026, 10)
    assert _month_filter_key("2026-10-01") == (2026, 10)
    assert _month_filter_key("01/10/2026") == (2026, 10)
    assert _month_filter_key("Oct-2026") == (2026, 10)
    assert _matches_bill_month("2026-10-01", "10/2026")
    assert _matches_bill_month("Oct-2026", "2026-10")
    assert not _matches_bill_month("Nov-2026", "2026-10")
    assert _matches_bill_month("anything", "ALL")


def test_idempotency_key_replays_large_gzipped_mutation_once():
    calls = {"count": 0}

    def _endpoint(payload: dict):
        calls["count"] += 1
        return {
            "call": calls["count"],
            "echo": payload,
            "items": [{"index": i, "text": "x" * 40} for i in range(60)],
        }

    path = f"/api/_test_idempotency_{uuid.uuid4().hex[:8]}"
    app.add_api_route(path, _endpoint, methods=["POST"])

    client = TestClient(app)
    headers = {"Idempotency-Key": f"test-key-{uuid.uuid4().hex}", "Accept-Encoding": "gzip"}

    first = client.post(path, json={"a": 1}, headers=headers)
    second = client.post(path, json={"a": 1}, headers=headers)

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json() == second.json()
    assert calls["count"] == 1
    assert second.headers.get("idempotency-replayed") == "true"
    assert first.headers.get("cache-control") == "no-store"
    assert second.headers.get("cache-control") == "no-store"
    assert first.headers.get("x-content-type-options") == "nosniff"
    assert second.headers.get("x-content-type-options") == "nosniff"


def test_selective_get_cache_headers_classification():
    assert _is_cacheable_get("/api/bills/analytics")
    assert _is_cacheable_get("/api/bills/register")
    assert _is_cacheable_get("/api/reports/summary")
    assert not _is_cacheable_get("/api/health")
    assert not _is_cacheable_get("/api/juno/batches")
    assert not _is_cacheable_get("/api/reports/download-bills-excel")
