"""Unit tests for Supabase & Database Management and Network URL detection."""
import pytest
from core.supabase_manager import (
    get_network_info,
    test_database_connection as check_db_conn,
    inject_master_and_sample_data,
    remove_all_database_data,
)
from core.demo_store import is_demo_mode, set_demo_mode, get_demo_bills, get_demo_monthly_eb_consumption


def test_get_network_info():
    net = get_network_info(port=8501)
    assert "local_url" in net
    assert "network_url" in net
    assert "ip" in net
    assert net["port"] == "8501"
    assert "http://localhost:8501" == net["local_url"]
    assert net["network_url"].startswith("http://")


def test_database_connection_status():
    conn = check_db_conn()
    assert "connected" in conn
    assert "status" in conn
    assert "message" in conn


def test_supabase_error_classification_and_jwt_ref_matching(monkeypatch, tmp_path):
    """Verify connection probes distinguish DNS/paused vs Auth errors and ignore mismatched JWT refs."""
    import base64
    import json
    from unittest.mock import MagicMock, patch
    from core.config import resolve_supabase_credentials, extract_jwt_ref

    def _make_jwt(ref: str, role: str) -> str:
        header = base64.urlsafe_b64encode(b'{"alg":"HS256","typ":"JWT"}').decode().rstrip("=")
        payload = base64.urlsafe_b64encode(json.dumps({"iss": "supabase", "ref": ref, "role": role}).encode()).decode().rstrip("=")
        return f"{header}.{payload}.sig"

    wrong_anon = _make_jwt("otherprojectref", "anon")
    right_srv = _make_jwt("jorbbbimkjbpatgkayda", "service_role")

    env_file = tmp_path / ".env"
    env_file.write_text(
        f"SUPABASE_URL=https://jorbbbimkjbpatgkayda.supabase.co\nSUPABASE_SERVICE_ROLE_KEY={right_srv}\n",
        encoding="utf-8",
    )

    monkeypatch.setenv("SUPABASE_URL", "https://jorbbbimkjbpatgkayda.supabase.co")
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_KEY", raising=False)
    monkeypatch.setenv("SUPABASE_ANON_KEY", wrong_anon)

    resolved_url, resolved_key = resolve_supabase_credentials(tmp_path)
    assert resolved_url == "https://jorbbbimkjbpatgkayda.supabase.co"
    assert resolved_key == right_srv
    assert extract_jwt_ref(resolved_key) == "jorbbbimkjbpatgkayda"

    # DNS / paused failure must NOT be mislabeled AUTH_ERROR
    dns_client = MagicMock()
    dns_client.schema.return_value.table.return_value.select.return_value.limit.return_value.execute.side_effect = Exception(
        "[Errno 11001] getaddrinfo failed"
    )
    with patch("core.supabase_manager.get_supabase_client", return_value=dns_client):
        res = check_db_conn()
        assert res["connected"] is False
        assert res["status"] == "UNREACHABLE"

    # Actual HTTP 401 / Invalid API key maps to AUTH_ERROR
    auth_client = MagicMock()
    auth_client.schema.return_value.table.return_value.select.return_value.limit.return_value.execute.side_effect = Exception(
        "{'message': 'Invalid API key', 'code': '401'}"
    )
    with patch("core.supabase_manager.get_supabase_client", return_value=auth_client):
        res = check_db_conn()
        assert res["connected"] is False
        assert res["status"] == "AUTH_ERROR"

    # Non-exposed energy_master schema falls back cleanly to public probe
    fallback_client = MagicMock()
    fallback_client.schema.return_value.table.return_value.select.return_value.limit.return_value.execute.side_effect = Exception(
        "{'message': 'The schema must be one of the following: public', 'code': 'PGRST106'}"
    )
    fallback_client.table.return_value.select.return_value.limit.return_value.execute.return_value = MagicMock(data=[{"plaza_id": "TP01"}])
    with patch("core.supabase_manager.get_supabase_client", return_value=fallback_client):
        res = check_db_conn()
        assert res["connected"] is True
        assert res["status"] == "CONNECTED"


def test_data_injection():
    progress_calls = []
    def _cb(msg, frac):
        progress_calls.append((msg, frac))

    result = inject_master_and_sample_data(_cb)
    assert result["plazas"] == 3
    assert result["assets"] >= 18
    assert result["bills"] == 13
    assert result["receipts"] in (4, 5)
    assert len(progress_calls) >= 3


def test_database_wipe():
    res = remove_all_database_data()
    assert res["status"] == "SUCCESS"
    assert len(res["cleared_tables"]) >= 5


def test_clean_production_mode_empty_slate():
    # When demo mode is disabled (production clean state), store returns empty frames
    set_demo_mode(False)
    assert not is_demo_mode()
    bills_df = get_demo_bills()
    assert bills_df.empty, "In clean production mode, bills dataframe must be empty"
    monthly_df = get_demo_monthly_eb_consumption()
    assert monthly_df.empty, "In clean production mode, monthly consumption must be empty"

    # Reset back to demo mode for tests
    set_demo_mode(True)
    assert is_demo_mode()
    bills_demo = get_demo_bills()
    assert not bills_demo.empty, "In demo mode, bills dataframe must contain sample bills"
