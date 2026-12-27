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


def test_unposted_receipt_extraction_hold_edit_post_and_archive_mocked():
    """Verify failed/incomplete bill & receipt extractions go to Hold & Review Queue, and held receipts can be edited and posted."""
    from core import db_sync
    from backend.routers import bills as bills_router

    client = TestClient(app)
    created_cids: list[str] = []
    saved_receipts: list[dict] = []

    def _fake_save_receipt(rec, prevent_duplicates=False):
        saved_receipts.append(dict(rec))
        return {"status": "SUCCESS", "cloud_synced": True, "payload": rec}

    prev_archive_len = len(db_sync._IN_MEMORY_UNPOSTED_ARCHIVE)
    try:
        with patch.object(db_sync, "get_supabase_client", return_value=None), \
             patch.object(db_sync, "get_existing_receipt_numbers", return_value=set()), \
             patch.object(db_sync, "save_payment_receipt", side_effect=_fake_save_receipt), \
             patch.object(bills_router, "save_payment_receipt", side_effect=_fake_save_receipt), \
             patch.object(db_sync, "log_audit_event"), \
             patch.object(bills_router, "log_audit_event"):

            stats = {"verified": 0, "review": 0, "duplicates_rejected": 0, "failed": 0}
            # 1. Incomplete receipt extraction (missing receipt number and zero amount) -> Hold & Review Queue
            res_inc = bills_router._process_candidate(
                {
                    "idx": 1,
                    "file": "broken_receipt.pdf",
                    "kind": "Receipt",
                    "consumer": "—",
                    "month": "09/2026",
                    "identifier": "RCP-1",
                    "receipt_no_missing": True,
                    "amount": 0.0,
                    "payload": {"source_pdf": "broken_receipt.pdf", "bill_month": "09/2026"},
                    "is_receipt": True,
                    "error": None,
                },
                existing_bills=set(),
                existing_receipts=set(),
                seen_bills_in_batch=set(),
                seen_receipts_in_batch=set(),
                stats=stats,
            )
            assert res_inc["result"] == "REVIEW"
            assert res_inc["item_kind"] == "RECEIPT"
            cid_rcp = res_inc["candidate_id"]
            assert cid_rcp
            created_cids.append(cid_rcp)

            # 2. Failed bill extraction (PDF error) -> Hold & Review Queue instead of dropping
            res_err = bills_router._process_candidate(
                {
                    "idx": 2,
                    "file": "corrupt_bill.pdf",
                    "kind": "Bill",
                    "consumer": "—",
                    "month": "—",
                    "identifier": "BILL-2",
                    "bill_no_missing": True,
                    "amount": 0.0,
                    "basis": "ACTUAL",
                    "payload": {},
                    "is_receipt": False,
                    "error": "Unreadable PDF stream",
                },
                existing_bills=set(),
                existing_receipts=set(),
                seen_bills_in_batch=set(),
                seen_receipts_in_batch=set(),
                stats=stats,
            )
            assert res_err["result"] == "REVIEW"
            assert res_err["item_kind"] == "BILL"
            created_cids.append(res_err["candidate_id"])

            # 3. Admin edits held receipt & posts cleanly
            r_put = client.put(f"/api/bills/review-queue/{cid_rcp}", json={
                "corrections": {
                    "item_kind": "RECEIPT",
                    "receipt_no": "RCP-FIXED-505",
                    "consumer_no": "416000000110",
                    "bill_month": "Sep 2026",
                    "amount_paid": 24500.0,
                    "payment_type": "neft",
                    "edit_notes": "Filled missing receipt number and amount",
                }
            })
            assert r_put.status_code == 200
            cand = r_put.json()["candidate"]
            assert cand["item_kind"] == "RECEIPT"
            assert cand["receipt_no"] == "RCP-FIXED-505"
            assert cand["bill_month"] == "09/2026"
            assert cand["amount"] == 24500.0

            r_post = client.post(f"/api/bills/review-queue/{cid_rcp}/verify-and-post", json={"corrections": {}})
            assert r_post.status_code == 200
            assert r_post.json()["item_kind"] == "RECEIPT"
            assert r_post.json()["receipt_no"] == "RCP-FIXED-505"
            assert len(saved_receipts) == 1
            assert saved_receipts[0]["receipt_no"] == "RCP-FIXED-505"
            assert saved_receipts[0]["payment_type"] == "NEFT"
            assert cid_rcp not in db_sync._IN_MEMORY_REVIEW_QUEUE

            # Permanent unposted archive recorded HELD, EDITED, and POSTED events
            r_arc = client.get("/api/bills/unposted-archive")
            assert r_arc.status_code == 200
            statuses = {a["disposition_status"] for a in r_arc.json()["items"] if a.get("candidate_id") == cid_rcp}
            assert {"HELD", "EDITED", "POSTED"}.issubset(statuses)
    finally:
        for cid in created_cids:
            db_sync._IN_MEMORY_REVIEW_QUEUE.pop(cid, None)
        del db_sync._IN_MEMORY_UNPOSTED_ARCHIVE[: max(0, len(db_sync._IN_MEMORY_UNPOSTED_ARCHIVE) - prev_archive_len)]


def test_review_delete_and_reject_archive_permanently_and_restore_mocked():
    """Deleting or rejecting from Review Queue permanently archives into bill_rejected_bucket & unposted_extraction_archive."""
    import uuid
    from core import db_sync

    client = TestClient(app)
    cid_del = str(uuid.uuid4())
    cid_rej = str(uuid.uuid4())
    created_rej_ids: list[str] = []
    prev_archive_len = len(db_sync._IN_MEMORY_UNPOSTED_ARCHIVE)

    db_sync._IN_MEMORY_REVIEW_QUEUE[cid_del] = {
        "candidate_id": cid_del,
        "item_kind": "RECEIPT",
        "receipt_no": "RCP-DEL-1",
        "consumer_account_no": "416000000110",
        "bill_month": "09/2026",
        "amount": 1500.0,
        "status": "REVIEW",
        "exception_reason": "Duplicate manual upload",
    }
    db_sync._IN_MEMORY_REVIEW_QUEUE[cid_rej] = {
        "candidate_id": cid_rej,
        "item_kind": "BILL",
        "bill_number": "BILL-REJ-2",
        "consumer_account_no": "812001070019",
        "bill_month": "08/2026",
        "amount": 18454.0,
        "status": "REVIEW",
        "exception_reason": "Corrupt PDF page",
    }

    try:
        with patch.object(db_sync, "get_supabase_client", return_value=None), \
             patch.object(db_sync, "log_audit_event"):
            r_del = client.post(f"/api/bills/review-queue/{cid_del}/delete")
            assert r_del.status_code == 200
            del_body = r_del.json()
            assert del_body["disposition_action"] == "DELETED"
            assert del_body["archived_rejection_id"]
            created_rej_ids.append(del_body["archived_rejection_id"])
            assert cid_del not in db_sync._IN_MEMORY_REVIEW_QUEUE

            r_rej = client.post(f"/api/bills/review-queue/{cid_rej}/reject", json={"reason": "Invalid tariff scan"})
            assert r_rej.status_code == 200
            rej_body = r_rej.json()
            assert rej_body["disposition_action"] == "REJECTED"
            created_rej_ids.append(rej_body["rejection_id"])
            assert cid_rej not in db_sync._IN_MEMORY_REVIEW_QUEUE

            # Both appear permanently in Rejected/Deleted bucket with disposition_action & can be restored
            r_bucket = client.get("/api/bills/rejected-bucket")
            assert r_bucket.status_code == 200
            actions_by_id = {x["rejection_id"]: x["disposition_action"] for x in r_bucket.json()["items"]}
            assert actions_by_id[del_body["archived_rejection_id"]] == "DELETED"
            assert actions_by_id[rej_body["rejection_id"]] == "REJECTED"

            # Restore receipt back to review queue preserves item_kind='RECEIPT'
            r_res = client.post(f"/api/bills/rejected-bucket/{del_body['archived_rejection_id']}/restore")
            assert r_res.status_code == 200
            assert cid_del in db_sync._IN_MEMORY_REVIEW_QUEUE
            assert db_sync._IN_MEMORY_REVIEW_QUEUE[cid_del]["item_kind"] == "RECEIPT"
    finally:
        db_sync._IN_MEMORY_REVIEW_QUEUE.pop(cid_del, None)
        db_sync._IN_MEMORY_REVIEW_QUEUE.pop(cid_rej, None)
        for rid in created_rej_ids:
            db_sync._IN_MEMORY_REJECTED_BILLS.pop(rid, None)
        del db_sync._IN_MEMORY_UNPOSTED_ARCHIVE[: max(0, len(db_sync._IN_MEMORY_UNPOSTED_ARCHIVE) - prev_archive_len)]


def test_billed_unpaid_consumers_endpoint_and_analytics_field():
    """Verify consumer-no-wise & month-wise 'billed done, payment not done' data in both reports API and analytics payload."""
    client = TestClient(app)

    # 1. Reports endpoint (JSON & CSV)
    r_json = client.get("/api/reports/billed-unpaid-consumers")
    assert r_json.status_code == 200
    body = r_json.json()
    assert body["count"] > 0
    first = body["items"][0]
    assert first["consumer_account_no"]
    assert first["bill_month"]
    assert first["bill_number"]
    assert first["payment_status"] == "UNPAID"
    assert first["outstanding_balance"] > 1.0

    r_csv = client.get("/api/reports/billed-unpaid-consumers?bill_month=10/2026&format=csv")
    assert r_csv.status_code == 200
    assert "consumer_account_no" in r_csv.text

    # 2. Analytics payload includes billed_unpaid_consumers & billed_unpaid_summary
    r_ana = client.get("/api/bills/analytics")
    assert r_ana.status_code == 200
    ana = r_ana.json()
    assert "billed_unpaid_consumers" in ana
    assert "billed_unpaid_summary" in ana
    assert ana["billed_unpaid_summary"]["unpaid_count"] > 0
    assert len(ana["billed_unpaid_summary"]["months"]) > 0


def test_consumer_60_audit_report_criteria_and_excel_mocked():
    """Verify 60-consumer audit classifies Billed-Unpaid, Bill-Gen-Pending, Billed-Paid counts, non-60 exclusions, and Excel workbook."""
    import io
    import pandas as pd
    import openpyxl
    from core.db_sync import get_authorized_60_consumer_accounts

    master_list, _ = get_authorized_60_consumer_accounts()
    assert len(master_list) == 60
    ht_ac = next(c["consumer_account_no"] for c in master_list if c["bill_type"] == "HT")
    lt_items = [c["consumer_account_no"] for c in master_list if c["bill_type"] == "LT"]
    lt_unpaid_10 = lt_items[0]
    lt_unpaid_09 = lt_items[1]

    fake_merged = pd.DataFrame([
        {
            "bill_number": "BILL-60-PAID",
            "consumer_account_no": ht_ac,
            "bill_month": "10/2026",
            "toll_plaza_id": "TP01",
            "bill_type": "HT",
            "consumer_scope": "PLAZA",
            "total_amount_payable": 100000.0,
            "amount_paid": 100000.0,
            "receipt_no": "RCP-60-1",
            "collections_date": "2026-10-15",
            "payment_type": "ONLINE",
            "bill_issue_date": "2026-10-02",
            "due_date": "2026-10-20",
        },
        {
            "bill_number": "BILL-60-UNPAID",
            "consumer_account_no": lt_unpaid_10,
            "bill_month": "10/2026",
            "toll_plaza_id": "TP01",
            "bill_type": "LT",
            "consumer_scope": "HIGHWAY",
            "total_amount_payable": 15000.0,
            "amount_paid": 0.0,
            "receipt_no": "",
            "bill_issue_date": "2026-10-03",
            "due_date": "2026-10-22",
        },
        {
            "bill_number": "BILL-60-OLD-UNPAID",
            "consumer_account_no": lt_unpaid_09,
            "bill_month": "09/2026",
            "toll_plaza_id": "TP01",
            "bill_type": "LT",
            "consumer_scope": "HIGHWAY",
            "total_amount_payable": 8000.0,
            "amount_paid": 0.0,
            "receipt_no": "",
        },
        {
            "bill_number": "BILL-NON60-ROGUE",
            "consumer_account_no": "999000000999",
            "bill_month": "10/2026",
            "toll_plaza_id": "TP01",
            "bill_type": "LT",
            "consumer_scope": "HIGHWAY",
            "total_amount_payable": 5500.0,
            "amount_paid": 5500.0,
            "receipt_no": "RCP-ROGUE",
        },
    ])

    fake_non_master = [
        {
            "source_table": "energy_bills",
            "key_column": "bill_id",
            "record_key": "uuid-bill-blank",
            "document_no": "(NO_BILL_NO)",
            "consumer_account_no": "",
            "bill_month": "10/2026",
            "amount": 1200.0,
            "source_filename": "rogue_blank.pdf",
            "created_at": "2026-10-05",
            "reason": "Blank consumer account",
        },
        {
            "source_table": "payment_receipts",
            "key_column": "receipt_id",
            "record_key": "uuid-rcp-rogue",
            "document_no": "RCP-ROGUE",
            "consumer_account_no": "999000000999",
            "bill_month": "10/2026",
            "amount": 5500.0,
            "source_filename": "rogue.pdf",
            "created_at": "2026-10-05",
            "reason": "Consumer A/C '999000000999' is NOT in 60 Consumer Master list",
        },
    ]

    with patch("core.db_sync.get_merged_bill_receipt_reconciliation", return_value=fake_merged), \
         patch("core.db_sync.scan_non_master_consumer_records", return_value=fake_non_master):
        client = TestClient(app)

        r_audit = client.get("/api/reports/consumer-60-audit?bill_month=10/2026")
        assert r_audit.status_code == 200
        # Blank query parameters (e.g. from cached frontend bundles) must also resolve cleanly without HTTP 422
        r_blank_qs = client.get("/api/reports/consumer-60-audit?bill_month=&toll_plaza=&bill_type=&include_partial=")
        assert r_blank_qs.status_code == 200
        body = r_audit.json()
        assert body["master_total"] == 60
        assert body["filtered_master_total"] == 60
        assert body["matrix_month"] == "10/2026"

        k = body["kpis"]
        assert k["billed_payment_not_done_count"] == 1
        assert k["bill_generation_pending_count"] == 58
        assert k["billed_and_paid_count"] == 1
        assert k["non_master_count"] == 2
        assert body["billed_payment_not_done"][0]["consumer_account_no"] == lt_unpaid_10
        assert body["billed_and_paid"][0]["consumer_account_no"] == ht_ac
        assert all(row["consumer_account_no"] != "999000000999" for row in body["consumer_60_matrix"])

        oct_summary = next(m for m in body["monthly_summary"] if m["bill_month"] == "10/2026")
        assert oct_summary["extra_non_master_bills_count"] == 1
        assert oct_summary["billed_and_paid_count"] == 1
        assert oct_summary["billed_payment_pending_count"] == 1
        assert oct_summary["bill_generation_pending_count"] == 58

        r_xlsx = client.get("/api/reports/consumer-60-audit-excel?bill_month=10/2026")
        assert r_xlsx.status_code == 200
        assert "spreadsheetml.sheet" in r_xlsx.headers.get("content-type", "")
        wb = openpyxl.load_workbook(io.BytesIO(r_xlsx.content))
        assert wb.sheetnames == [
            "1_Month_Summary_60",
            "2_Billed_Pay_Pending",
            "3_Bill_Gen_Pending",
            "4_Billed_And_Paid",
            "5_All_60_Matrix",
            "6_Non_60_Blocked_DB",
        ]
        # Non-60 consumer appears strictly on Cleanup sheet, never on 60-consumer audit sheets
        s2_vals = [str(c.value) for row in wb["2_Billed_Pay_Pending"].iter_rows() for c in row if c.value]
        s4_vals = [str(c.value) for row in wb["4_Billed_And_Paid"].iter_rows() for c in row if c.value]
        s6_vals = [str(c.value) for row in wb["6_Non_60_Blocked_DB"].iter_rows() for c in row if c.value]
        assert lt_unpaid_10 in s2_vals
        assert "999000000999" not in s2_vals
        assert ht_ac in s4_vals
        assert "999000000999" in s6_vals
        assert len(body["monthly_summary"]) == 1

        # All-Months mode aggregates Bill Generation Pending across EVERY month (58 in 10/2026 + 59 in 09/2026 = 117)
        r_all = client.get("/api/reports/consumer-60-audit?bill_month=ALL")
        assert r_all.status_code == 200
        body_all = r_all.json()
        assert len(body_all["monthly_summary"]) == 2
        assert body_all["kpis"]["bill_generation_pending_count"] == 117
        assert body_all["kpis"]["billed_payment_not_done_count"] == 2
        assert body_all["kpis"]["billed_and_paid_count"] == 1
        assert len(body_all["bill_generation_pending"]) == 117
        assert sum(r["months_gen_pending_count"] for r in body_all["consumer_60_matrix"]) == 117

        # Search + section-specific Excel download filter dynamically across all sub-modules
        r_search = client.get(f"/api/reports/consumer-60-audit?bill_month=ALL&search={lt_unpaid_10}")
        assert r_search.status_code == 200
        s_body = r_search.json()
        assert [r["consumer_account_no"] for r in s_body["billed_payment_not_done"]] == [lt_unpaid_10]
        assert [r["bill_month"] for r in s_body["bill_generation_pending"]] == ["09/2026"]

        r_sec_xlsx = client.get(f"/api/reports/consumer-60-audit-excel?bill_month=ALL&section=gen-pending&search={lt_unpaid_10}")
        assert r_sec_xlsx.status_code == 200
        wb_sec = openpyxl.load_workbook(io.BytesIO(r_sec_xlsx.content))
        assert wb_sec.sheetnames == ["3_Bill_Gen_Pending"]
        sec_rows = [
            [c.value for c in row]
            for row in wb_sec["3_Bill_Gen_Pending"].iter_rows(min_row=3, max_row=wb_sec["3_Bill_Gen_Pending"].max_row)
            if row[0].value and str(row[0].value) != lt_unpaid_10 and not str(row[0].value).startswith("TOTAL")
        ]
        assert sec_rows == []


def test_non_60_consumer_blocked_on_upload_review_and_crud():
    """Verify non-60 consumers are blocked on CRUD APIs, PDF extraction, and Review Queue posting."""
    from backend.routers.bills import _process_candidate
    from core.db_sync import (
        _IN_MEMORY_REVIEW_QUEUE,
        verify_and_post_bill,
    )

    client = TestClient(app)

    # 1. CRUD API blocks (403) for bills & receipts outside the 60 list
    r_b_post = client.post(
        "/api/bills/register",
        json={"bill_number": "NON60-B1", "consumer_account_no": "999000000999", "bill_month": "10/2026"},
    )
    assert r_b_post.status_code == 403

    fake_sb = MagicMock()
    fake_sb.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(
        data=[{"bill_number": "EXISTING-B1", "consumer_account_no": "416000000110", "bill_month": "10/2026"}]
    )
    with patch("backend.routers.bills.get_supabase_client", return_value=fake_sb):
        r_b_put = client.put(
            "/api/bills/register/EXISTING-B1",
            json={"consumer_account_no": "999000000999"},
        )
        assert r_b_put.status_code == 403

    r_r_post = client.post(
        "/api/bills/receipts",
        json={"receipt_no": "NON60-R1", "consumer_no": "813001070067", "amount_paid": 1000.0},
    )
    assert r_r_post.status_code == 403

    r_r_put = client.put(
        "/api/bills/receipts/EXISTING-R1",
        json={"consumer_no": "813001070067"},
    )
    assert r_r_put.status_code == 403

    # 2. Extraction candidate processor blocks non-60 bill & receipt immediately (not posted, not queued)
    rejected_calls: list[dict] = []
    archive_calls: list[tuple] = []
    stats = {"verified": 0, "review": 0, "duplicates_rejected": 0, "blocked_non_master": 0, "failed": 0}

    with patch("backend.routers.bills.save_energy_bill", side_effect=AssertionError("Must not save non-60 bill")), \
         patch("backend.routers.bills.save_payment_receipt", side_effect=AssertionError("Must not save non-60 receipt")), \
         patch("backend.routers.bills.save_to_review_queue", side_effect=AssertionError("Must not hold non-60 consumer")), \
         patch("backend.routers.bills.save_rejected_bill", side_effect=lambda rec: rejected_calls.append(rec)), \
         patch("backend.routers.bills.record_unposted_extraction_archive", side_effect=lambda rec, disp, **kw: archive_calls.append((disp, rec))), \
         patch("backend.routers.bills.invalidate_db_caches"), \
         patch("backend.routers.bills.log_audit_event"):
        res_bill = _process_candidate(
            {
                "file": "rogue_bill.pdf",
                "kind": "Bill",
                "is_receipt": False,
                "error": None,
                "identifier": "EB-ROGUE-1",
                "consumer": "999000000999",
                "month": "10/2026",
                "amount": 5000.0,
                "basis": "ACTUAL",
                "bill_no_missing": False,
                "payload": {"bill_number": "EB-ROGUE-1", "consumer_account_no": "999000000999", "total_amount_payable": 5000.0},
                "verifier_result": {"is_valid": True, "audit_status": "VERIFIED ✓"},
            },
            existing_bills=set(),
            existing_receipts=set(),
            seen_bills_in_batch=set(),
            seen_receipts_in_batch=set(),
            stats=stats,
        )
        res_rcp = _process_candidate(
            {
                "file": "rogue_rcp.pdf",
                "kind": "Receipt",
                "is_receipt": True,
                "error": None,
                "identifier": "RCP-ROGUE-1",
                "consumer": "413001070300",
                "month": "10/2026",
                "amount": 3200.0,
                "receipt_no_missing": False,
                "payload": {"receipt_no": "RCP-ROGUE-1", "consumer_no": "413001070300", "amount_paid": 3200.0},
            },
            existing_bills=set(),
            existing_receipts=set(),
            seen_bills_in_batch=set(),
            seen_receipts_in_batch=set(),
            stats=stats,
        )

    assert res_bill["result"] == "BLOCKED_NON_MASTER"
    assert res_rcp["result"] == "BLOCKED_NON_MASTER"
    assert stats["blocked_non_master"] == 2
    assert len(rejected_calls) == 2
    assert [d for d, _ in archive_calls] == ["BLOCKED_NON_MASTER", "BLOCKED_NON_MASTER"]

    # 3. Review Queue posting blocks non-60 consumer for both bills & receipts
    cid_bill = "test-non60-bill-post"
    cid_rcp = "test-non60-rcp-post"
    _IN_MEMORY_REVIEW_QUEUE[cid_bill] = {
        "candidate_id": cid_bill,
        "item_kind": "BILL",
        "bill_number": "REV-NON60-1",
        "consumer_account_no": "999000000999",
        "bill_month": "10/2026",
        "amount": 1200.0,
        "raw_payload": {"bill_number": "REV-NON60-1", "consumer_account_no": "999000000999"},
    }
    _IN_MEMORY_REVIEW_QUEUE[cid_rcp] = {
        "candidate_id": cid_rcp,
        "item_kind": "RECEIPT",
        "receipt_no": "REV-RCP-NON60-1",
        "consumer_account_no": "413001070300",
        "consumer_no": "413001070300",
        "bill_month": "10/2026",
        "amount": 900.0,
        "raw_payload": {"receipt_no": "REV-RCP-NON60-1", "consumer_no": "413001070300"},
    }
    try:
        with patch("core.db_sync.get_supabase_client", return_value=None):
            b_res = verify_and_post_bill(cid_bill, {"consumer_account_no": "999000000999"})
            r_res = verify_and_post_bill(cid_rcp, {"consumer_no": "413001070300"})
            assert b_res["status"] == "ERROR"
            assert "60 consumer master" in b_res["message"].lower()
            assert r_res["status"] == "ERROR"
            assert "60 consumer master" in r_res["message"].lower()
    finally:
        _IN_MEMORY_REVIEW_QUEUE.pop(cid_bill, None)
        _IN_MEMORY_REVIEW_QUEUE.pop(cid_rcp, None)


def test_delete_non_master_consumer_records_cleanup_api():
    """Verify Admin cleanup endpoints refuse authorized 60 consumers and delete+archive non-60 rows cleanly."""
    from core.db_sync import get_authorized_60_consumer_accounts

    valid_ac = get_authorized_60_consumer_accounts()[0][0]["consumer_account_no"]
    client = TestClient(app)

    def _make_cleanup_sb(select_rows):
        sb = MagicMock()
        tbl = MagicMock()
        sb.table.return_value = tbl
        tbl.select.return_value.eq.return_value.execute.return_value = MagicMock(data=select_rows)
        tbl.delete.return_value.eq.return_value.execute.return_value = MagicMock(data=select_rows)
        tbl.upsert.return_value.execute.return_value = MagicMock(data=select_rows)
        tbl.insert.return_value.execute.return_value = MagicMock(data=select_rows)
        return sb

    # Refusal guard when caller passes an authorized 60-consumer key
    sb_valid = _make_cleanup_sb([{"bill_id": "b-valid", "bill_number": "EB-1", "consumer_account_no": valid_ac}])
    with patch("core.db_sync.get_supabase_client", return_value=sb_valid):
        r_refuse = client.post(
            "/api/reports/non-master-records/delete",
            json={"source_table": "energy_bills", "record_key": "b-valid", "key_column": "bill_id"},
        )
        assert r_refuse.status_code == 400
        assert "refused" in r_refuse.json()["detail"].lower()

    # Valid bulk deletion of blank consumer + non-60 receipt
    sb_rogue = _make_cleanup_sb([{"bill_id": "uuid-blank-1", "bill_number": "", "consumer_account_no": ""}])
    archived: list[dict] = []
    with patch("core.db_sync.get_supabase_client", return_value=sb_rogue), \
         patch("core.db_sync.record_unposted_extraction_archive", side_effect=lambda rec, disp, **kw: archived.append({"disp": disp, **rec})), \
         patch("core.db_sync.invalidate_db_caches"), \
         patch("core.db_sync.log_audit_event"):
        r_bulk = client.post(
            "/api/reports/non-master-records/bulk-delete",
            json={
                "records": [
                    {"source_table": "energy_bills", "record_key": "uuid-blank-1", "key_column": "bill_id"},
                    {"source_table": "payment_receipts", "record_key": "uuid-rcp-rogue", "key_column": "receipt_id"},
                ],
                "reason": "Audit cleanup test",
            },
        )
        assert r_bulk.status_code == 200
        payload = r_bulk.json()
        assert payload["status"] == "SUCCESS"
        assert payload["deleted_count"] == 2
        assert len(archived) == 2
        assert all(item["disp"] == "NON_MASTER_DELETED" for item in archived)


def test_manual_entry_lookups_and_hold_draft_mocked():
    """Verify Manual Entry Studio lookups (60 consumers + profiles + dropdowns) and hold draft API."""
    import pandas as pd
    from core.db_sync import get_authorized_60_consumer_accounts

    master_list, _ = get_authorized_60_consumer_accounts()
    valid_ac = master_list[0]["consumer_account_no"]

    fake_bills_df = pd.DataFrame([
        {
            "bill_number": "MAN-HIST-1",
            "consumer_account_no": valid_ac,
            "bill_month": "10/2026",
            "tariff_category": "GENERAL PURPOSE >= 110 KVA",
            "tariff_type": "HT General Purpose >= 110 kVA (TOD Tariff)",
            "division": "SED SAMBALPUR",
            "sub_division": "SDO HIGHWAY",
            "section": "ESO BHEDABAHAL",
            "contract_demand": "120 KVA",
            "meter_sl_no": "MTR-9911",
            "bill_days": "31/1.0000",
            "sanctioned_load_kw": 120.0,
            "security_deposit": 50000.0,
        }
    ])
    fake_rcps_df = pd.DataFrame([
        {
            "receipt_no": "RCP-HIST-1",
            "consumer_no": valid_ac,
            "bill_month": "10/2026",
            "payment_type": "RTGS",
            "category": "SPECIFIED PUBLIC PURPOSE",
            "consumer_name": "M/S. L & T SAMBALPUR ROURKELA TOLLWAY LTD",
        }
    ])
    fake_audit = {"billed_payment_not_done": [{"consumer_account_no": valid_ac, "bill_month": "10/2026", "bill_number": "MAN-HIST-1", "outstanding_balance": 45000.0}]}

    with patch("backend.routers.bills.get_all_energy_bills", return_value=fake_bills_df), \
         patch("backend.routers.bills.get_all_payment_receipts", return_value=fake_rcps_df), \
         patch("backend.routers.bills.compute_consumer_60_audit_report", return_value=fake_audit):
        client = TestClient(app)
        r_lk = client.get("/api/bills/manual-entry/lookups")
        assert r_lk.status_code == 200
        body = r_lk.json()
        assert len(body["consumers"]) == 60
        assert valid_ac in body["consumer_profiles"]
        prof = body["consumer_profiles"][valid_ac]
        assert prof["contract_demand"] == "120 KVA"
        assert prof["meter_sl_no"] == "MTR-9911"
        assert "10/2026" in body["dropdowns"]["bill_months"]
        assert "RTGS" in body["dropdowns"]["payment_types"]
        assert "ESO BHEDABAHAL" in body["dropdowns"]["sections"]
        assert len(body["unpaid_bills"]) == 1

    # Hold manual bill & receipt drafts (and enforce 403 on non-60 consumer)
    held_items: list[dict] = []
    with patch("backend.routers.bills.save_to_review_queue", side_effect=lambda rec, **kw: (held_items.append(rec), {"status": "SUCCESS", "candidate_id": f"cid-{len(held_items)}"})[1]), \
         patch("backend.routers.bills.log_audit_event"):
        r_hb = client.post(
            "/api/bills/manual-entry/hold",
            json={"item_kind": "BILL", "consumer_account_no": valid_ac, "bill_month": "11/2026", "bill_number": "MAN-B-1", "total_amount_payable": 18250.0},
        )
        assert r_hb.status_code == 200
        assert r_hb.json()["status"] == "HELD"

        r_hr = client.post(
            "/api/bills/manual-entry/hold",
            json={"item_kind": "RECEIPT", "consumer_no": valid_ac, "bill_month": "11/2026", "receipt_no": "MAN-R-1", "amount_paid": 18250.0, "payment_type": "NEFT"},
        )
        assert r_hr.status_code == 200
        assert r_hr.json()["item_kind"] == "RECEIPT"
        assert len(held_items) == 2

        r_block = client.post(
            "/api/bills/manual-entry/hold",
            json={"item_kind": "BILL", "consumer_account_no": "999000000999", "bill_month": "11/2026", "bill_number": "MAN-ROGUE"},
        )
        assert r_block.status_code == 403


def test_regular_vs_irregular_whole_month_audit_and_excel_mocked():
    """Verify Regular (52) vs Irregular (8) whole-month audit, negative credit flagging, classification toggle, and Excel."""
    import io
    import pandas as pd
    import openpyxl
    from core.db_sync import _DEFAULT_IRREGULAR_8_CONSUMERS, DEFAULT_CONSUMER_ACCOUNTS

    assert len(_DEFAULT_IRREGULAR_8_CONSUMERS) == 8
    regular_52_acs = [
        c["consumer_account_no"]
        for c in DEFAULT_CONSUMER_ACCOUNTS
        if c["consumer_account_no"] not in _DEFAULT_IRREGULAR_8_CONSUMERS
    ]
    assert len(regular_52_acs) == 52

    # Build 11/2026 where all 52 regular consumers are PAID, plus 10/2026 with 1 unpaid & 51 gen pending,
    # and a negative credit bill on irregular consumer 411734021695
    rows = []
    for idx, ac in enumerate(regular_52_acs):
        rows.append({
            "bill_number": f"REG-1126-{idx}",
            "consumer_account_no": ac,
            "bill_month": "11/2026",
            "toll_plaza_id": "TP01",
            "bill_type": "LT",
            "total_amount_payable": 10000.0,
            "amount_paid": 10000.0,
            "receipt_no": f"RCP-1126-{idx}",
        })
    rows.append({
        "bill_number": "REG-1026-UNPAID",
        "consumer_account_no": regular_52_acs[0],
        "bill_month": "10/2026",
        "toll_plaza_id": "TP01",
        "bill_type": "HT",
        "total_amount_payable": 50000.0,
        "amount_paid": 0.0,
        "receipt_no": "",
    })
    rows.append({
        "bill_number": "IRREG-NEG-1",
        "consumer_account_no": "411734021695",
        "bill_month": "10/2026",
        "toll_plaza_id": "TP01",
        "bill_type": "LT",
        "total_amount_payable": -450.0,
        "amount_paid": 0.0,
        "receipt_no": "",
    })
    fake_merged = pd.DataFrame(rows)
    fake_cons_df = pd.DataFrame(DEFAULT_CONSUMER_ACCOUNTS)

    with patch("core.db_sync.get_all_consumer_accounts", return_value=fake_cons_df), \
         patch("core.db_sync.get_merged_bill_receipt_reconciliation", return_value=fake_merged):
        client = TestClient(app)

        r = client.get("/api/reports/regular-irregular-audit?bill_month=ALL")
        assert r.status_code == 200
        body = r.json()
        k = body["kpis"]
        assert k["regular_count"] == 52
        assert k["irregular_count"] == 8
        assert k["cleared_regular_months_count"] == 1
        assert k["regular_pay_pending_count"] == 1
        assert k["regular_gen_pending_count"] == 51
        assert k["irregular_negative_bills_count"] == 1
        assert k["irregular_dormant_consumers_count"] == 7

        nov_row = next(m for m in body["monthly_whole_status"] if m["bill_month"] == "11/2026")
        assert nov_row["whole_month_status"] == "100% REGULAR CLEARED"
        assert nov_row["regular_paid"] == 52
        assert nov_row["regular_gen_pending"] == 0

        oct_row = next(m for m in body["monthly_whole_status"] if m["bill_month"] == "10/2026")
        assert oct_row["whole_month_status"] == "ACTION NEEDED"
        assert oct_row["irregular_negative_count"] == 1

        irreg_411 = next(x for x in body["irregular_consumers_summary"] if x["consumer_account_no"] == "411734021695")
        assert irreg_411["months_negative"] == 1
        assert "NEGATIVE" in irreg_411["irregular_diagnosis"]

        r_xl = client.get("/api/reports/regular-irregular-audit-excel?bill_month=ALL")
        assert r_xl.status_code == 200
        wb = openpyxl.load_workbook(io.BytesIO(r_xl.content))
        assert wb.sheetnames == [
            "1_Whole_Month_Status",
            "2_Regular_Pay_Pending",
            "3_Regular_Gen_Pending",
            "4_Irregular_Meters_8",
            "5_Irregular_Bill_History",
            "6_Whole_Month_Grid",
            "7_Classification_60",
        ]

    # Classification endpoint validation & Supabase update mock
    sb_mock = MagicMock()
    sb_mock.schema.return_value.table.return_value.update.return_value.eq.return_value.execute.return_value = MagicMock(
        data=[{"consumer_account_no": "411734021695", "billing_regularity": "REGULAR"}]
    )
    with patch("core.db_sync.get_supabase_client", return_value=sb_mock), \
         patch("core.db_sync.invalidate_db_caches"), \
         patch("core.db_sync.log_audit_event"):
        r_bad = client.post(
            "/api/reports/regular-irregular-audit/classify",
            json={"consumer_account_no": "411734021695", "billing_regularity": "INVALID"},
        )
        assert r_bad.status_code == 400

        r_ok = client.post(
            "/api/reports/regular-irregular-audit/classify",
            json={
                "consumer_account_no": "411734021695",
                "billing_regularity": "REGULAR",
                "regularity_reason": "Reactivated VMS meter",
            },
        )
        assert r_ok.status_code == 200
        assert r_ok.json()["billing_regularity"] == "REGULAR"


def test_manual_entry_edit_lookup_and_rename_mocked():
    """Verify Manual Entry Studio lookup indexes, single receipt GET, and bill/receipt edit + rename."""
    import pandas as pd
    from core.db_sync import get_authorized_60_consumer_accounts

    valid_ac = get_authorized_60_consumer_accounts()[0][0]["consumer_account_no"]

    fake_bills_df = pd.DataFrame([
        {
            "bill_number": "MAN-TYPO-1",
            "consumer_account_no": valid_ac,
            "bill_month": "12/2026",
            "total_amount_payable": 1000.0,
            "source_filename": "Manual_Entry_UI",
            "verification_status": "MANUALLY_VERIFIED",
        },
        {
            "bill_number": "PDF-BILL-1",
            "consumer_account_no": valid_ac,
            "bill_month": "11/2026",
            "total_amount_payable": 2000.0,
            "source_filename": "sample.pdf",
            "verification_status": "VERIFIED_MATCH",
        },
    ])
    fake_rcps_df = pd.DataFrame([
        {
            "receipt_no": "RCP-TYPO-1",
            "consumer_no": valid_ac,
            "bill_month": "12/2026",
            "amount_paid": 1000.0,
            "payment_type": "NEFT",
            "source_pdf": "Manual_Entry_UI",
        }
    ])
    fake_held_df = pd.DataFrame([{"candidate_id": "held-1", "item_kind": "BILL", "bill_number": "DRAFT-1"}])

    with patch("backend.routers.bills.get_all_energy_bills", return_value=fake_bills_df), \
         patch("backend.routers.bills.get_all_payment_receipts", return_value=fake_rcps_df), \
         patch("backend.routers.bills.compute_consumer_60_audit_report", return_value={"billed_payment_not_done": []}), \
         patch("backend.routers.bills.get_bill_review_queue", return_value=fake_held_df):
        client = TestClient(app)
        r_lk = client.get("/api/bills/manual-entry/lookups")
        assert r_lk.status_code == 200
        body = r_lk.json()
        assert body["existing_bills_index"][0]["bill_number"] == "MAN-TYPO-1"
        assert body["existing_receipts_index"][0]["receipt_no"] == "RCP-TYPO-1"
        assert body["held_drafts_index"][0]["candidate_id"] == "held-1"

        r_get_rcp = client.get("/api/bills/receipts/RCP-TYPO-1")
        assert r_get_rcp.status_code == 200
        assert r_get_rcp.json()["receipt"]["amount_paid"] == 1000.0

        assert client.get("/api/bills/receipts/DOES-NOT-EXIST").status_code == 404

    # Rename/Edit Bill and Receipt via mocked Supabase client
    sb_edit = MagicMock()
    sb_edit.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(
        data=[{"bill_number": "MAN-TYPO-1", "consumer_account_no": valid_ac, "bill_month": "12/2026"}]
    )
    sb_edit.table.return_value.update.return_value.eq.return_value.execute.return_value = MagicMock(
        data=[{"bill_number": "MAN-FIXED-1", "receipt_no": "RCP-FIXED-1", "total_amount_payable": 176405.0, "amount_paid": 176405.0}]
    )
    with patch("backend.routers.bills.get_supabase_client", return_value=sb_edit), \
         patch("backend.routers.bills.get_existing_bill_numbers", return_value={"MAN-TYPO-1"}), \
         patch("backend.routers.bills.get_existing_receipt_numbers", return_value={"RCP-TYPO-1"}), \
         patch("backend.routers.bills.get_consumer_mapping_dict", return_value={valid_ac: {"toll_plaza_id": "TP01", "bill_type": "HT", "consumer_scope": "PLAZA"}}), \
         patch("backend.routers.bills.invalidate_db_caches"), \
         patch("backend.routers.bills.log_audit_event"):
        r_upd_b = client.put(
            "/api/bills/register/MAN-TYPO-1",
            json={"bill_number": "MAN-FIXED-1", "consumer_account_no": valid_ac, "total_amount_payable": 176405.0},
        )
        assert r_upd_b.status_code == 200
        assert r_upd_b.json()["bill_number"] == "MAN-FIXED-1"

        r_upd_r = client.put(
            "/api/bills/receipts/RCP-TYPO-1",
            json={"receipt_no": "RCP-FIXED-1", "consumer_no": valid_ac, "amount_paid": 176405.0},
        )
        assert r_upd_r.status_code == 200
        assert r_upd_r.json()["receipt_no"] == "RCP-FIXED-1"

    # Duplicate rename guard returns 409
    with patch("backend.routers.bills.get_supabase_client", return_value=sb_edit), \
         patch("backend.routers.bills.get_existing_bill_numbers", return_value={"MAN-TYPO-1", "EXISTING-2"}):
        r_dup = client.put("/api/bills/register/MAN-TYPO-1", json={"bill_number": "EXISTING-2"})
        assert r_dup.status_code == 409


def test_indian_financial_year_april_to_march_mapping():
    """Verify April-March Indian Financial Year mapping across all formats, register cleanup, and budgets."""
    import pandas as pd
    from core.db_sync import _ensure_official_register_columns, derive_financial_year

    # 1. Exact April-March boundary matrix across MM/YYYY, YYYY/MM, YYYY-MM, Mon YYYY, Mon-YY
    expected_pairs = [
        ("04/2024", "2024-25"),
        ("2024/12", "2024-25"),
        ("01/2025", "2024-25"),
        ("2025/01", "2024-25"),
        ("02/2025", "2024-25"),
        ("2025/02", "2024-25"),
        ("03/2025", "2024-25"),
        ("2025/03", "2024-25"),
        ("Mar 2025", "2024-25"),
        ("Feb-25", "2024-25"),
        ("04/2025", "2025-26"),
        ("2025/04", "2025-26"),
        ("Apr 2025", "2025-26"),
        ("12/2025", "2025-26"),
        ("2025/12", "2025-26"),
        ("01/2026", "2025-26"),
        ("2026/01", "2025-26"),
        ("2026-01", "2025-26"),
        ("02/2026", "2025-26"),
        ("2026/02", "2025-26"),
        ("03/2026", "2025-26"),
        ("2026/03", "2025-26"),
        ("Jan-26", "2025-26"),
        ("04/2026", "2026-27"),
        ("2026/04", "2026-27"),
        ("Sep 2026", "2026-27"),
        ("2026/11", "2026-27"),
        ("01/2027", "2026-27"),
        ("02/2027", "2026-27"),
        ("03/2027", "2026-27"),
        ("04/2027", "2027-28"),
    ]
    for raw_mo, expected_fy in expected_pairs:
        assert derive_financial_year(raw_mo) == expected_fy, f"{raw_mo} mapped wrong"

    # 2. _ensure_official_register_columns corrects stale/mis-mapped FY values
    df_stale = pd.DataFrame([
        {"bill_number": "B-JAN25", "consumer_account_no": "411001070208", "bill_month": "2025/01", "financial_year": "2025-26"},
        {"bill_number": "B-MAR25", "consumer_account_no": "411001070208", "bill_month": "2025/03", "financial_year": "2025-26"},
        {"bill_number": "B-JAN26", "consumer_account_no": "411001070208", "bill_month": "2026/01", "financial_year": "2026-27"},
        {"bill_number": "B-FEB26", "consumer_account_no": "411001070208", "bill_month": "02/2026", "financial_year": "2026-27"},
        {"bill_number": "B-MAR26", "consumer_account_no": "411001070208", "bill_month": "2026/03", "financial_year": "2026-27"},
        {"bill_number": "B-APR26", "consumer_account_no": "411001070208", "bill_month": "2026/04", "financial_year": "2026-27"},
    ])
    cleaned = _ensure_official_register_columns(df_stale)
    fy_by_bill = dict(zip(cleaned["bill_number"], cleaned["financial_year"]))
    assert fy_by_bill == {
        "B-JAN25": "2024-25",
        "B-MAR25": "2024-25",
        "B-JAN26": "2025-26",
        "B-FEB26": "2025-26",
        "B-MAR26": "2025-26",
        "B-APR26": "2026-27",
    }

    # 3. Budget API auto-derives Indian FY when financial_year is omitted
    sb_bud = MagicMock()
    sb_bud.table.return_value.upsert.return_value.execute.side_effect = (
        lambda *args, **kwargs: MagicMock(data=[])
    )
    client = TestClient(app)
    with patch("backend.routers.bill_analytics.get_supabase_client", return_value=sb_bud), \
         patch("backend.routers.bill_analytics.invalidate_db_caches"), \
         patch("backend.routers.bill_analytics.log_audit_event"):
        r_feb26 = client.post(
            "/api/bills/budgets",
            json={"bill_month": "02/2026", "toll_plaza_id": "TP01", "bill_type": "ALL", "budget_amount": 250000.0},
        )
        assert r_feb26.status_code == 200
        assert r_feb26.json()["budget"]["financial_year"] == "2025-26"

        r_mar25 = client.post(
            "/api/bills/budgets",
            json={"bill_month": "03/2025", "toll_plaza_id": "TP02", "bill_type": "ALL", "budget_amount": 220000.0},
        )
        assert r_mar25.status_code == 200
        assert r_mar25.json()["budget"]["financial_year"] == "2024-25"


