"""
Tests for Energy Bills & Receipts Analytics Dashboard and Full CRUD APIs.
Uses mocked Supabase clients for write/CRUD tests so live production rows remain untouched,
plus read-only live integration checks against Cloud Supabase analytics.
"""
from __future__ import annotations

import os
import sys
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from backend.main import app


def test_bills_crud_lifecycle_mocked():
    """Verify Create -> Read/Modify -> Bulk Delete -> Delete on /api/bills/register without touching cloud DB."""
    client = TestClient(app)

    fake_db_row = {
        "bill_number": "TEST-BILL-9001",
        "consumer_account_no": "416000000110",
        "toll_plaza_id": "TP01",
        "bill_type": "HT",
        "consumer_scope": "PLAZA",
        "bill_month": "09/2026",
        "slab_normal_kwh": 12000.0,
        "energy_charges": 72000.0,
        "demand_charge": 5000.0,
        "electricity_duty": 3200.0,
        "meter_rent": 1000.0,
        "customer_service_charge": 250.0,
        "total_amount_payable": 81450.0,
        "net_payable_amount_before_rbt_dt_rs": 81450.0,
        "net_payable_amount_after_rbt_dt_rs": 80600.0,
        "prompt_rebate": 850.0,
        "verification_status": "MANUALLY_VERIFIED",
        "is_voided": False,
    }

    mock_supa = MagicMock()
    mock_supa.table.return_value.insert.return_value.execute.return_value = MagicMock(data=[fake_db_row])
    mock_supa.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(data=[fake_db_row])
    mock_supa.table.return_value.update.return_value.eq.return_value.execute.return_value = MagicMock(
        data=[{**fake_db_row, "total_amount_payable": 82000.0, "is_edited": True}]
    )
    mock_supa.table.return_value.delete.return_value.eq.return_value.execute.return_value = MagicMock(data=[fake_db_row])
    mock_supa.table.return_value.delete.return_value.in_.return_value.execute.return_value = MagicMock(data=[fake_db_row])

    with patch("backend.routers.bills.get_supabase_client", return_value=mock_supa), \
         patch("backend.routers.bills.get_existing_bill_numbers", return_value=set()), \
         patch("backend.routers.bills.get_consumer_mapping_dict", return_value={
             "416000000110": {"toll_plaza_id": "TP01", "bill_type": "HT", "consumer_scope": "PLAZA"}
         }), \
         patch("backend.routers.bills.log_audit_event"):

        # 1. Create
        r_create = client.post("/api/bills/register", json={
            "bill_number": "TEST-BILL-9001",
            "consumer_account_no": "416000000110",
            "bill_month": "09/2026",
            "total_billed_kwh": 12000,
            "energy_charges": 72000,
            "total_amount_payable": 81450,
            "prompt_rebate": 850,
        })
        assert r_create.status_code == 200
        assert r_create.json()["status"] == "CREATED"
        assert r_create.json()["bill_number"] == "TEST-BILL-9001"

        # 2. Update preserving untouched fields
        r_update = client.put("/api/bills/register/TEST-BILL-9001", json={
            "total_amount_payable": 82000,
            "edit_notes": "Tariff correction check",
        })
        assert r_update.status_code == 200
        assert r_update.json()["status"] == "UPDATED"
        assert r_update.json()["bill"]["total_amount_payable"] == 82000.0

        # 3. Bulk Delete
        r_bulk = client.post("/api/bills/register/bulk-delete", json={"bill_numbers": ["TEST-BILL-9001"]})
        assert r_bulk.status_code == 200
        assert r_bulk.json()["deleted_count"] == 1

        # 4. Single Delete
        r_del = client.delete("/api/bills/register/TEST-BILL-9001")
        assert r_del.status_code == 200
        assert r_del.json()["status"] == "DELETED"


def test_receipts_and_budgets_crud_mocked():
    """Verify Create/Update/Delete/Allocate on Receipts and Budgets without mutating live DB."""
    client = TestClient(app)

    mock_supa = MagicMock()
    mock_supa.table.return_value.insert.return_value.execute.return_value = MagicMock(
        data=[{"receipt_no": "RCP-TEST-99", "consumer_no": "416000000110", "amount_paid": 81450.0}]
    )
    mock_supa.table.return_value.update.return_value.eq.return_value.execute.return_value = MagicMock(
        data=[{"receipt_no": "RCP-TEST-99", "amount_paid": 82000.0}]
    )
    mock_supa.table.return_value.delete.return_value.eq.return_value.execute.return_value = MagicMock(
        data=[{"receipt_no": "RCP-TEST-99"}]
    )
    mock_supa.table.return_value.upsert.return_value.execute.return_value = MagicMock(
        data=[{"budget_id": "b-1", "toll_plaza_id": "TP01", "bill_month": "09/2026", "budget_amount": 300000.0}]
    )
    mock_supa.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(
        data=[{"consumer_account_no": "416000000110", "bill_month": "09/2026"}]
    )

    with patch("backend.routers.bills.get_supabase_client", return_value=mock_supa), \
         patch("backend.routers.bills.get_existing_receipt_numbers", return_value=set()), \
         patch("backend.routers.bills.log_audit_event"), \
         patch("backend.routers.bill_analytics.get_supabase_client", return_value=mock_supa), \
         patch("backend.routers.bill_analytics.log_audit_event"):

        r_c = client.post("/api/bills/receipts", json={
            "receipt_no": "RCP-TEST-99",
            "consumer_no": "416000000110",
            "bill_month": "Sep 2026",
            "amount_paid": 81450.0,
            "payment_type": "neft",
        })
        assert r_c.status_code == 200
        assert r_c.json()["status"] == "CREATED"
        inserted_payload = mock_supa.table.return_value.insert.call_args[0][0]
        assert inserted_payload["bill_month"] == "09/2026"
        assert inserted_payload["payment_type"] == "NEFT"

        r_u = client.put("/api/bills/receipts/RCP-TEST-99", json={"amount_paid": 82000.0})
        assert r_u.status_code == 200
        assert r_u.json()["status"] == "UPDATED"

        r_alloc = client.post("/api/bills/receipts/allocate", json={
            "receipt_no": "RCP-TEST-99",
            "bill_number": "TEST-BILL-9001",
            "allocation_amount": 82000.0,
        })
        assert r_alloc.status_code == 200
        assert r_alloc.json()["status"] == "SUCCESS"

        r_d = client.delete("/api/bills/receipts/RCP-TEST-99")
        assert r_d.status_code == 200
        assert r_d.json()["status"] == "DELETED"

        r_b = client.post("/api/bills/budgets", json={
            "financial_year": "2026-27",
            "bill_month": "09/2026",
            "toll_plaza_id": "TP01",
            "bill_type": "ALL",
            "budget_amount": 300000.0,
        })
        assert r_b.status_code == 200
        assert r_b.json()["status"] == "SAVED"


def test_consumers_crud_mocked():
    """Verify Create/Update/Delete on /api/consumers/ without touching live DB."""
    client = TestClient(app)
    import pandas as pd

    with patch("backend.routers.consumers.get_all_consumer_accounts", return_value=pd.DataFrame()), \
         patch("backend.routers.consumers.save_consumer_account", return_value={"status": "SUCCESS", "payload": {"consumer_account_no": "999000111"}, "cloud_synced": True}), \
         patch("backend.routers.consumers.delete_consumer_account", return_value={"status": "DELETED", "cloud_synced": True}), \
         patch("backend.routers.consumers.log_audit_event"):

        r_c = client.post("/api/consumers/", json={
            "consumer_account_no": "999000111",
            "toll_plaza_id": "TP02",
            "bill_type": "LT",
            "sanctioned_load_kw": 12.5,
        })
        assert r_c.status_code == 200
        assert r_c.json()["status"] == "CREATED"

        r_u = client.put("/api/consumers/999000111", json={"toll_plaza_id": "TP02", "sanctioned_load_kw": 15.0})
        assert r_u.status_code == 200
        assert r_u.json()["status"] == "UPDATED"

        r_d = client.delete("/api/consumers/999000111")
        assert r_d.status_code == 200
        assert r_d.json()["status"] == "DELETED"


def test_live_bill_analytics_and_preserved_endpoints():
    """Verify /api/bills/analytics and Preserved Modules endpoints return live Supabase data."""
    client = TestClient(app)

    r_ana = client.get("/api/bills/analytics")
    assert r_ana.status_code == 200
    body = r_ana.json()
    assert body["status"] == "SUCCESS"
    assert body["kpis"]["total_bills"] > 0
    assert body["kpis"]["total_payable"] > 0
    assert body["kpis"]["total_receipt_amount"] > 0
    assert body["kpis"]["total_paid"] > 0
    assert len(body["monthly_trend"]) > 0
    assert len(body["plaza_matrix"]) == 3

    # Verify chronological filter on TP01 HT
    r_tp01 = client.get("/api/bills/analytics?toll_plaza=TP01&bill_type=HT")
    assert r_tp01.status_code == 200
    tp01_kpis = r_tp01.json()["kpis"]
    assert tp01_kpis["total_payable"] < body["kpis"]["total_payable"]

    # Preserved module routes remain fully intact
    for endpoint in ["/api/dashboard/summary", "/api/bills/register", "/api/bills/receipts", "/api/reports/summary", "/api/consumers/"]:
        resp = client.get(endpoint)
        assert resp.status_code == 200


def test_save_to_review_queue_generates_valid_uuid():
    """Review queue persistence must generate valid UUIDv4 keys for Postgres `uuid` primary key."""
    import uuid
    from core import db_sync

    mock_supa = MagicMock()
    mock_supa.table.return_value.upsert.return_value.execute.return_value = MagicMock(data=[])

    with patch.object(db_sync, "get_supabase_client", return_value=mock_supa), \
         patch.object(db_sync, "log_audit_event"):
        res = db_sync.save_to_review_queue({
            "bill_number": "REV-UUID-TEST-1",
            "consumer_account_no": "416000000110",
            "bill_month": "08/2026",
            "bill_basis": "ACTUAL",
            "amount": 5000.0,
            "exception_reason": "Formula mismatch",
        }, prevent_duplicates=False)

    cid = res["candidate_id"]
    try:
        assert res["status"] == "SUCCESS"
        assert str(uuid.UUID(cid)) == cid
    finally:
        db_sync._IN_MEMORY_REVIEW_QUEUE.pop(cid, None)


def test_review_queue_edit_recalculate_and_post_mocked():
    """Verify Admin can edit held bill charges/units/metadata, recalculate, and post cleanly without stale raw_payload or zero overrides."""
    import uuid
    import pandas as pd
    from core import db_sync

    client = TestClient(app)
    cid = str(uuid.uuid4())
    captured_saved: list[dict] = []

    held_row = {
        "candidate_id": cid,
        "bill_number": "HOLD-ERR-901",
        "consumer_account_no": "416000000110",
        "toll_plaza_id": "TP01",
        "bill_type": "LT",
        "bill_month": "08/2026",
        "bill_basis": "ACTUAL",
        "amount": 9999.0,
        "units": 1000.0,
        "exception_reason": "Calculation mismatch: Energy charges wrong",
        "hold_reason_code": "ARITHMETIC_MISMATCH",
        "status": "REVIEW",
        "source_filename": "bad_ocr_bill.pdf",
        "raw_payload": {
            "Bill Number": "HOLD-ERR-901",
            "Consumer A/c No.": "416000000110",
            "Bill Month": "08/2026",
            "Bill Basis": "ACTUAL",
            "Tariff Category": "PUBLIC LIGHT",
            "Slab Normal - KWH": 1000.0,
            "a. Energy Charges": 9999.0,
            "Demand Charge / MMFC": 30.0,
            "Electricity Charge (i)": 9999.0,
            "Electricity Duty (j)": 249.2,
            "Current Total (o)": 9999.0,
            "Net Payable Amount Before Rbt. Dt.(Rs.)": 9999.0,
            "Audit Verdict": "AUDIT REQUIRED ⚠️",
            "raw_text": "Slab 1 - KWH 100@5.90 590.00",
        },
    }

    db_sync._IN_MEMORY_REVIEW_QUEUE[cid] = dict(held_row)

    def _fake_save_energy_bill(raw_bill, verifier_result=None, prevent_duplicates=True):
        formatted = db_sync.format_bill_for_db(raw_bill, verifier_result)
        captured_saved.append(formatted)
        return {"status": "SUCCESS", "cloud_saved": True, "bill_number": formatted["bill_number"], "payload": formatted}

    try:
        with patch.object(db_sync, "get_supabase_client", return_value=None), \
             patch.object(db_sync, "get_all_energy_bills", return_value=pd.DataFrame()), \
             patch.object(db_sync, "get_all_provisional_energy_bills", return_value=pd.DataFrame()), \
             patch.object(db_sync, "save_energy_bill", side_effect=_fake_save_energy_bill), \
             patch.object(db_sync, "log_audit_event"):

            # 1. GET /api/bills/review-queue flattens calculation fields for the edit UI
            r_list = client.get("/api/bills/review-queue")
            assert r_list.status_code == 200
            items = [x for x in r_list.json()["items"] if x["candidate_id"] == cid]
            assert len(items) == 1
            assert items[0]["energy_charges"] == 9999.0
            assert items[0]["demand_charge"] == 30.0

            # 2. PUT /api/bills/review-queue/{cid} saves edits while keeping candidate in Review Queue
            r_put = client.put(f"/api/bills/review-queue/{cid}", json={
                "corrections": {
                    "slab_normal_kwh": 1000.0,
                    "energy_charges": 6200.0,
                    "demand_charge": 30.0,
                    "electricity_charges": 6230.0,
                    "electricity_duty": 249.2,
                    "meter_rent": 0.0,
                    "customer_service_charge": 0.0,
                    "current_total": 6479.2,
                    "total_amount_payable": 6479.2,
                    "bill_month": "Aug 2026",
                    "edit_notes": "Corrected OCR energy charge",
                }
            })
            assert r_put.status_code == 200
            upd = r_put.json()["candidate"]
            assert upd["bill_month"] == "08/2026"
            assert upd["energy_charges"] == 6200.0
            assert upd["amount"] == 6479.2
            assert upd["diff_energy_charges"] == 0.0
            assert upd["diff_current_total"] == 0.0
            assert cid in db_sync._IN_MEMORY_REVIEW_QUEUE

            # 3. POST /api/bills/review-queue/{cid}/verify-and-post with explicit 0.0 demand_charge & updated payable
            r_post = client.post(f"/api/bills/review-queue/{cid}/verify-and-post", json={
                "corrections": {
                    "demand_charge": 0.0,
                    "electricity_charges": 6200.0,
                    "current_total": 6449.2,
                    "total_amount_payable": 6449.2,
                    "net_payable_amount_before_rbt_dt_rs": 6449.2,
                    "edit_notes": "Removed MMFC and verified against PDF",
                }
            })
            assert r_post.status_code == 200
            assert r_post.json()["status"] == "SUCCESS"
            assert r_post.json()["is_edited"] is True
            assert len(captured_saved) == 1

            saved_bill = captured_saved[0]
            assert saved_bill["bill_number"] == "HOLD-ERR-901"
            assert saved_bill["bill_month"] == "08/2026"
            assert saved_bill["energy_charges"] == 6200.0
            assert saved_bill["demand_charge"] == 0.0
            assert saved_bill["total_amount_payable"] == 6449.2
            assert saved_bill["verification_status"] == "CORRECTED"
            assert saved_bill["is_edited"] is True
            assert cid not in db_sync._IN_MEMORY_REVIEW_QUEUE
    finally:
        db_sync._IN_MEMORY_REVIEW_QUEUE.pop(cid, None)


def test_review_queue_post_failure_returns_400_and_keeps_held_draft():
    """If duplicate rejection or DB save fails during Verify & Post, return HTTP 400 and do not delete the held draft."""
    import uuid
    import pandas as pd
    from core import db_sync

    client = TestClient(app)
    cid = str(uuid.uuid4())
    db_sync._IN_MEMORY_REVIEW_QUEUE[cid] = {
        "candidate_id": cid,
        "bill_number": "HOLD-DUP-777",
        "consumer_account_no": "416000000110",
        "bill_month": "08/2026",
        "bill_basis": "ACTUAL",
        "amount": 5000.0,
        "status": "REVIEW",
    }

    try:
        existing_df = pd.DataFrame([{
            "bill_number": "HOLD-DUP-777",
            "consumer_account_no": "416000000110",
            "bill_month": "2026/08",
            "bill_basis": "ACTUAL",
            "is_voided": False,
        }])
        with patch.object(db_sync, "get_supabase_client", return_value=None), \
             patch.object(db_sync, "get_all_energy_bills", return_value=existing_df), \
             patch.object(db_sync, "log_audit_event"):
            r_err = client.post(f"/api/bills/review-queue/{cid}/verify-and-post", json={"corrections": {}})
            assert r_err.status_code == 400
            assert "already registered" in r_err.json()["detail"].lower()
            assert cid in db_sync._IN_MEMORY_REVIEW_QUEUE
    finally:
        db_sync._IN_MEMORY_REVIEW_QUEUE.pop(cid, None)
