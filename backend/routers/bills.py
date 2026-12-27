import io
import logging
import os
import sys
import time
import json
import asyncio
from typing import Any
from concurrent.futures import ThreadPoolExecutor

logger = logging.getLogger("srtpl.bills")
MAX_UPLOAD_TOTAL_BYTES = 50 * 1024 * 1024  # 50 MB memory safety cap per request
import pdfplumber
import pandas as pd
from fastapi import APIRouter, File, UploadFile, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

APP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "active_app"))
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

from bill_extractor.extractor_main_full import extract_energy_bill_full
from bill_extractor.extractor_md_full import extract_md_bill_data
from bill_extractor.extractor_receipt_full import extract_energy_receipt_data, normalize_bill_month
from bill_extractor.merge_clean_core import merge_and_clean_dataframes
from bill_extractor.verifier import verify_bill_calculations
from bill_extractor.zip_handler import extract_pdfs_from_inputs

from core.supabase_manager import get_supabase_client
from backend.services.bill_analytics_service import _clean_records, _filter_df
from core.db_sync import (
    _IN_MEMORY_PAYMENT_RECEIPTS,
    _IN_MEMORY_UPLOADED_BILLS,
    _fetch_all_rows,
    get_all_energy_bills,
    get_all_payment_receipts,
    get_authorized_60_consumer_accounts,
    get_official_bill_register,
    get_bill_review_queue,
    save_to_review_queue,
    update_review_candidate,
    verify_and_post_bill,
    void_posted_bill,
    delete_held_draft,
    get_unposted_extraction_archive,
    compute_consumer_60_audit_report,
    _CORRECTION_TO_RAW_ALIASES,
    _merge_review_candidate_with_corrections,
    _pick_defined,
    _safe_norm_month,
    save_energy_bill,
    update_energy_bill,
    delete_energy_bill,
    save_payment_receipt,
    get_existing_bill_numbers,
    get_existing_receipt_numbers,
    get_consumer_mapping_dict,
    get_receipt_reconciliation,
    allocate_receipt_to_bill,
    move_to_rejected_bucket,
    get_rejected_bills_bucket,
    restore_rejected_bill,
    delete_rejected_bill,
    save_rejected_bill,
    record_unposted_extraction_archive,
    is_authorized_60_consumer,
    invalidate_db_caches,
    log_audit_event,
    _clean_kpi_num,
)

router = APIRouter(prefix="/api/bills", tags=["Bills"])


class AllocateReceiptPayload(BaseModel):
    receipt_no: str
    bill_number: str
    allocation_amount: float
    notes: str = ""


class ReviewResolutionPayload(BaseModel):
    corrections: dict[str, Any] | None = None
    model_config = {"extra": "allow"}


class RejectCandidatePayload(BaseModel):
    reason: str = "Operator rejected"
    rejected_by: str = "OPERATOR"
    notes: str = ""


def _extract_single_item(item_tuple: tuple[int, Any]) -> dict[str, Any]:
    """Helper to extract bill/receipt text and metadata in a worker thread."""
    idx, item = item_tuple
    if isinstance(item, tuple) and len(item) == 2:
        fname, raw_bytes = item
    elif isinstance(item, dict):
        fname = item.get("name") or f"file_{idx}.pdf"
        raw_bytes = item.get("content") or item.get("raw_bytes") or b""
    else:
        fname = getattr(item, "name", None) or f"file_{idx}.pdf"
        if hasattr(item, "getvalue"):
            raw_bytes = item.getvalue()
        elif hasattr(item, "read"):
            if hasattr(item, "seek"):
                item.seek(0)
            raw_bytes = item.read()
        else:
            raw_bytes = bytes(item) if item else b""

    # Pre-read text from PDF using single-pass to accurately detect Bills vs Payment Receipts
    extracted_text = ""
    try:
        with pdfplumber.open(io.BytesIO(raw_bytes)) as pdf:
            if pdf.pages:
                extracted_text = pdf.pages[0].extract_text() or ""
    except Exception:
        extracted_text = ""

    fname_lower = fname.lower()
    text_lower = extracted_text.lower()

    # Authoritative receipt recognition from filename keywords OR content inspection
    is_receipt = (
        any(k in fname_lower for k in ["receipt", "payment", "utr", "challan", "hdfc", "rcp"])
        or "(money receipt)" in text_lower
        or "money receipt" in text_lower
        or ("receipt no" in text_lower and "collections date" in text_lower)
        or ("amount paid" in text_lower and "order id" in text_lower)
    )

    if is_receipt:
        try:
            stream_receipt = io.BytesIO(raw_bytes)
            stream_receipt.name = fname
            rec = extract_energy_receipt_data(stream_receipt, fname, extracted_text=extracted_text)
            raw_rec_no = str(rec.get("receipt_no") or rec.get("Receipt No") or "").strip()
            rec_no = raw_rec_no or f"RCP-{idx}"
            amt = _clean_kpi_num(rec.get("amount_paid") or rec.get("Amount Paid") or rec.get("amount"))
            raw_consumer = str(rec.get("consumer_no") or rec.get("Consumer No") or rec.get("account_no") or rec.get("Account NO") or "").strip()
            consumer = raw_consumer or "—"
            raw_month = str(rec.get("bill_month") or rec.get("Bill Month") or "").strip()
            month = normalize_bill_month(raw_month) if raw_month else "—"

            # Ensure all required snake_case database columns exist in payload
            rec["receipt_no"] = raw_rec_no or rec_no
            rec["consumer_no"] = str(rec.get("consumer_no") or rec.get("Consumer No") or "")
            rec["account_no"] = str(rec.get("account_no") or rec.get("Account NO") or "")
            rec["consumer_name"] = str(rec.get("consumer_name") or rec.get("Consumer Name") or "")
            rec["collections_date"] = str(rec.get("collections_date") or rec.get("Collections Date") or "")
            rec["amount_paid"] = amt
            rec["payment_type"] = str(rec.get("payment_type") or rec.get("Payment Type") or "")
            rec["transaction_id"] = str(rec.get("transaction_id") or rec.get("Transaction ID") or "")
            rec["bill_month"] = month if month != "—" else ""
            rec["category"] = str(rec.get("category") or rec.get("Category") or "")
            rec["office_name"] = str(rec.get("office_name") or rec.get("Office Name") or "")
            rec["source_pdf"] = fname

            return {
                "idx": idx,
                "file": fname,
                "kind": "Receipt",
                "consumer": consumer,
                "month": month,
                "identifier": rec_no,
                "receipt_no_missing": not bool(raw_rec_no),
                "amount": amt,
                "payload": rec,
                "is_receipt": True,
                "error": None,
            }
        except Exception as e:
            return {
                "idx": idx,
                "file": fname,
                "kind": "Receipt",
                "consumer": "—",
                "month": "—",
                "identifier": f"RCP-{idx}",
                "receipt_no_missing": True,
                "amount": 0.0,
                "payload": {},
                "is_receipt": True,
                "error": str(e),
            }

    # Bill Extraction (Reuse pre-extracted text for maximum single-pass throughput)
    try:
        stream_main = io.BytesIO(raw_bytes)
        stream_main.name = fname
        stream_md = io.BytesIO(raw_bytes)
        stream_md.name = fname

        bill_main = extract_energy_bill_full(stream_main, fname, extracted_text=extracted_text)
        bill_md = extract_md_bill_data(stream_md, fname, extracted_text=extracted_text)
        cleaned_df = merge_and_clean_dataframes(bill_main, bill_md, raw_bytes=raw_bytes, filename=fname)
        bill_dict = cleaned_df.iloc[0].to_dict() if not cleaned_df.empty else {**bill_main, **bill_md}
        if "raw_text" not in bill_dict and "raw_text" in bill_main:
            bill_dict["raw_text"] = bill_main["raw_text"]
        elif "raw_text" not in bill_dict and extracted_text:
            bill_dict["raw_text"] = extracted_text

        v_res = verify_bill_calculations(bill_dict, raw_text=bill_dict.get("raw_text", ""))

        # Enrich with calculation checks
        bill_dict["Cal Energy Charges"] = v_res.get("cal_energy_charges", 0.0)
        bill_dict["Energy Charges Check"] = "MATCH ✓" if v_res.get("match_energy_charges") else "MISMATCH ⚠️"
        bill_dict["Cal Electricity Charges"] = v_res.get("cal_electricity_charges", 0.0)
        bill_dict["Electricity Charges Check"] = "MATCH ✓" if v_res.get("match_electricity_charges") else "MISMATCH ⚠️"
        bill_dict["Cal Current Total"] = v_res.get("cal_current_total", 0.0)
        bill_dict["Current Total Check"] = "MATCH ✓" if v_res.get("match_current_total") else "MISMATCH ⚠️"
        bill_dict["Audit Verdict"] = v_res.get("audit_status", "AUDIT REQUIRED ⚠️")

        raw_bill_no = str(bill_dict.get("Bill Number") or bill_dict.get("bill_number") or "").strip()
        b_no = raw_bill_no or f"BILL-{idx}"
        ac_no = str(bill_dict.get("Consumer A/c No.") or bill_dict.get("consumer_account_no") or "—").strip()
        b_mo = str(bill_dict.get("Bill Month") or bill_dict.get("bill_month") or "—").strip()
        amt = _clean_kpi_num(
            bill_dict.get("Net Payable Amount Before Rbt. Dt.(Rs.)")
            or bill_dict.get("total_amount_payable")
            or bill_dict.get("Current Total (o)")
            or bill_dict.get("current_total")
        )
        b_basis = str(bill_dict.get("Bill Basis") or bill_dict.get("bill_basis") or "ACTUAL").strip().upper()

        return {
            "idx": idx,
            "file": fname,
            "kind": "Bill",
            "consumer": ac_no,
            "month": b_mo,
            "identifier": b_no,
            "bill_no_missing": not bool(raw_bill_no),
            "amount": amt,
            "basis": b_basis,
            "verifier_result": v_res,
            "payload": bill_dict,
            "is_receipt": False,
            "error": None,
        }
    except Exception as e:
        return {
            "idx": idx,
            "file": fname,
            "kind": "Bill",
            "consumer": "—",
            "month": "—",
            "identifier": f"BILL-{idx}",
            "bill_no_missing": True,
            "amount": 0.0,
            "basis": "UNKNOWN",
            "verifier_result": {},
            "payload": {},
            "is_receipt": False,
            "error": str(e),
        }


def _reject_non_master_candidate(
    item_kind: str,
    kind_label: str,
    doc_no: Any,
    consumer: str,
    month: str,
    amt: float,
    fname: str,
    raw_payload: dict[str, Any],
    stats: dict[str, int],
) -> dict[str, Any]:
    """Block any bill or receipt whose consumer A/C is outside the authoritative 60-consumer roster."""
    clean_payload = {k: v for k, v in raw_payload.items() if not isinstance(v, (bytes, bytearray))}
    ident = str(doc_no or "").strip()
    ident_clean = "" if ident in ("—", "-", "UNKNOWN") else ident
    mo_clean = "" if str(month or "").strip() in ("—", "-", "UNKNOWN") else str(month or "").strip()
    reason = f"Blocked: Consumer A/C '{consumer}' is NOT in the authorized 60 Consumer Master list."

    save_rejected_bill({
        "item_kind": item_kind,
        "bill_number": ident_clean or fname,
        "receipt_no": ident_clean or None if item_kind == "RECEIPT" else None,
        "consumer_account_no": consumer,
        "bill_month": mo_clean,
        "amount": float(amt or 0.0),
        "source_filename": fname,
        "rejection_reason": reason,
        "disposition_action": "BLOCKED_NON_MASTER",
        "raw_payload": clean_payload,
    })
    record_unposted_extraction_archive(
        {
            "item_kind": item_kind,
            "bill_number": ident_clean if item_kind == "BILL" else "",
            "receipt_no": ident_clean if item_kind == "RECEIPT" else "",
            "consumer_account_no": consumer,
            "bill_month": mo_clean,
            "amount": float(amt or 0.0),
            "source_filename": fname,
            "raw_payload": clean_payload,
        },
        "BLOCKED_NON_MASTER",
        reason=reason,
        actor="System",
    )
    invalidate_db_caches("rejected_bucket", "review_queue")
    stats["duplicates_rejected"] = stats.get("duplicates_rejected", 0) + 1
    stats["blocked_non_master"] = stats.get("blocked_non_master", 0) + 1
    log_audit_event(
        "BLOCKED_NON_MASTER",
        f"{kind_label} {ident_clean or fname} (A/C {consumer}) blocked: not in 60 Consumer Master",
        item_kind,
        ident_clean or fname,
        "BLOCKED_NON_MASTER",
    )
    return {
        "file": fname,
        "kind": kind_label,
        "item_kind": item_kind,
        "consumer": consumer,
        "month": month,
        "identifier": doc_no,
        "detail": f"BLOCKED · {reason}",
        "amount": amt,
        "result": "BLOCKED_NON_MASTER",
        "payload": raw_payload,
    }


def _process_candidate(
    item: dict[str, Any],
    existing_bills: set[str],
    existing_receipts: set[str],
    seen_bills_in_batch: set[str],
    seen_receipts_in_batch: set[str],
    stats: dict[str, int],
) -> dict[str, Any]:
    """Applies duplicate checks, validates formulas, and saves unposted items permanently into Hold & Review Bucket (NO PDF bytes in DB)."""
    fname = item["file"]
    is_receipt = item["is_receipt"]
    err = item["error"]

    if err:
        item_kind = "RECEIPT" if is_receipt else "BILL"
        hold_payload: dict[str, Any] = {
            "item_kind": item_kind,
            "consumer_account_no": "" if item["consumer"] in ("—", "-") else item["consumer"],
            "bill_month": "" if item["month"] in ("—", "-") else item["month"],
            "bill_basis": item.get("basis", "ACTUAL"),
            "amount": 0.0,
            "exception_reason": f"{item['kind']} extraction failed: {err}",
            "hold_reason_code": "EXTRACTION_FAILED",
            "source_filename": fname,
            "raw_payload": {"error": str(err), "source_filename": fname, "item_kind": item_kind},
        }
        if is_receipt:
            hold_payload["receipt_no"] = item.get("identifier") if not item.get("receipt_no_missing") else ""
        else:
            hold_payload["bill_number"] = item.get("identifier") if not item.get("bill_no_missing") else ""
        rev_res = save_to_review_queue(hold_payload, prevent_duplicates=False)
        stats["review"] += 1
        return {
            "file": fname,
            "kind": item["kind"],
            "item_kind": item_kind,
            "consumer": item["consumer"],
            "month": item["month"],
            "identifier": item.get("identifier"),
            "candidate_id": rev_res.get("candidate_id"),
            "detail": f"Extraction Failed ({err}) · Held in Review Queue",
            "amount": 0.0,
            "result": "REVIEW",
            "payload": {},
        }

    if is_receipt:
        rec_no = item["identifier"]
        rec = item["payload"]
        amt = item["amount"]
        consumer = item["consumer"]
        month = item["month"]

        # Ensure NO raw file bytes in database
        rec.pop("raw_bytes", None)
        rec.pop("content", None)

        if consumer and consumer not in ("—", "-", "UNKNOWN") and not is_authorized_60_consumer(consumer):
            return _reject_non_master_candidate("RECEIPT", "Receipt", rec_no, consumer, month, amt, fname, rec, stats)

        if not item.get("receipt_no_missing") and (rec_no in existing_receipts or rec_no in seen_receipts_in_batch):
            stats["duplicates_rejected"] += 1
            log_audit_event("DUPLICATE_REJECTED", f"Receipt {rec_no} rejected as duplicate", "RECEIPT", rec_no, "REJECTED")
            return {
                "file": fname,
                "kind": "Receipt",
                "item_kind": "RECEIPT",
                "consumer": consumer,
                "month": month,
                "detail": f"DUPLICATE REJECTED · Receipt #{rec_no} already exists in database",
                "amount": amt,
                "result": "DUPLICATE_REJECTED",
                "payload": rec,
            }

        # Validate receipt completeness before auto-posting; hold any incomplete receipt in Review Bucket
        missing_reasons = []
        if item.get("receipt_no_missing") or not rec_no or rec_no in ("—", "-"):
            missing_reasons.append("Receipt No. missing")
        if not consumer or consumer in ("—", "-", "UNKNOWN"):
            missing_reasons.append("Consumer A/C No. missing")
        if amt <= 0:
            missing_reasons.append("Amount Paid <= 0")
        if not month or month in ("—", "-", "UNKNOWN"):
            missing_reasons.append("Bill Month missing")

        clean_rec = {k: v for k, v in rec.items() if not isinstance(v, (bytes, bytearray))}
        if missing_reasons:
            reason_str = f"Incomplete receipt extraction: {', '.join(missing_reasons)}"
            rev_res = save_to_review_queue({
                "item_kind": "RECEIPT",
                "receipt_no": "" if item.get("receipt_no_missing") else rec_no,
                "consumer_account_no": "" if consumer in ("—", "-") else consumer,
                "consumer_no": "" if consumer in ("—", "-") else consumer,
                "account_no": rec.get("account_no") or ("" if consumer in ("—", "-") else consumer),
                "consumer_name": rec.get("consumer_name") or "",
                "payment_type": rec.get("payment_type") or "",
                "collections_date": rec.get("collections_date") or "",
                "transaction_id": rec.get("transaction_id") or "",
                "category": rec.get("category") or "",
                "bill_month": "" if month in ("—", "-") else month,
                "amount": amt,
                "amount_paid": amt,
                "exception_reason": reason_str,
                "hold_reason_code": "RECEIPT_INCOMPLETE_HOLD",
                "source_filename": fname,
                "raw_payload": clean_rec,
            }, prevent_duplicates=False)
            stats["review"] += 1
            return {
                "file": fname,
                "kind": "Receipt",
                "item_kind": "RECEIPT",
                "consumer": consumer,
                "month": month,
                "identifier": rec_no,
                "candidate_id": rev_res.get("candidate_id"),
                "detail": f"HOLD · {reason_str}",
                "amount": amt,
                "result": "REVIEW",
                "payload": rec,
            }

        seen_receipts_in_batch.add(rec_no)
        save_res = save_payment_receipt(rec, prevent_duplicates=False)
        if save_res.get("status") != "SUCCESS":
            err_detail = save_res.get("cloud_error") or save_res.get("error") or "Failed to post receipt to Supabase"
            rev_res = save_to_review_queue({
                "item_kind": "RECEIPT",
                "receipt_no": rec_no,
                "consumer_account_no": consumer,
                "consumer_no": consumer,
                "account_no": rec.get("account_no") or consumer,
                "consumer_name": rec.get("consumer_name") or "",
                "payment_type": rec.get("payment_type") or "",
                "collections_date": rec.get("collections_date") or "",
                "transaction_id": rec.get("transaction_id") or "",
                "category": rec.get("category") or "",
                "bill_month": month,
                "amount": amt,
                "amount_paid": amt,
                "exception_reason": f"DB post hold: {err_detail}",
                "hold_reason_code": "DB_POST_FAILED",
                "source_filename": fname,
                "raw_payload": clean_rec,
            }, prevent_duplicates=False)
            stats["review"] += 1
            return {
                "file": fname,
                "kind": "Receipt",
                "item_kind": "RECEIPT",
                "consumer": consumer,
                "month": month,
                "identifier": rec_no,
                "candidate_id": rev_res.get("candidate_id"),
                "detail": f"HOLD · Receipt not posted ({err_detail})",
                "amount": amt,
                "result": "REVIEW",
                "payload": rec,
            }

        stats["verified"] += 1
        return {
            "file": fname,
            "kind": "Receipt",
            "item_kind": "RECEIPT",
            "consumer": consumer,
            "month": month,
            "detail": f"Receipt {rec_no} Registered",
            "amount": amt,
            "result": "EXTRACTED",
            "payload": rec,
        }
    else:
        b_no = item["identifier"]
        ac_no = item["consumer"]
        b_mo = item["month"]
        amt = item["amount"]
        b_basis = item["basis"]
        bill_dict = item["payload"]
        v_res = item["verifier_result"]

        # Ensure NO raw file bytes in database
        bill_dict.pop("raw_bytes", None)
        bill_dict.pop("content", None)
        bill_dict.pop("raw_content", None)

        if ac_no and ac_no not in ("—", "-", "UNKNOWN") and not is_authorized_60_consumer(ac_no):
            return _reject_non_master_candidate("BILL", "Bill", b_no, ac_no, b_mo, amt, fname, bill_dict, stats)

        if not item.get("bill_no_missing") and (b_no in existing_bills or b_no in seen_bills_in_batch):
            stats["duplicates_rejected"] += 1
            log_audit_event("DUPLICATE_REJECTED", f"Bill {b_no} ({b_mo}, A/C {ac_no}) rejected as duplicate", "BILL", b_no, "REJECTED")
            return {
                "file": fname,
                "kind": "Bill",
                "item_kind": "BILL",
                "consumer": ac_no,
                "month": b_mo,
                "detail": f"DUPLICATE REJECTED · Bill #{b_no} ({b_mo}, A/C {ac_no}) already registered in database",
                "amount": amt,
                "result": "DUPLICATE_REJECTED",
                "payload": bill_dict,
            }
        else:
            if not item.get("bill_no_missing"):
                seen_bills_in_batch.add(b_no)

            clean_payload = {k: v for k, v in bill_dict.items() if not isinstance(v, (bytes, bytearray))}
            missing_bill_fields = []
            if item.get("bill_no_missing") or not b_no or b_no in ("—", "-"):
                missing_bill_fields.append("Bill Number missing")
            if not ac_no or ac_no in ("—", "-", "UNKNOWN"):
                missing_bill_fields.append("Consumer A/C No. missing")
            if not b_mo or b_mo in ("—", "-", "UNKNOWN"):
                missing_bill_fields.append("Bill Month missing")
            if amt <= 0:
                missing_bill_fields.append("Payable Amount <= 0")

            if missing_bill_fields:
                reason_str = f"Incomplete bill extraction: {', '.join(missing_bill_fields)}"
                rev_res = save_to_review_queue({
                    "item_kind": "BILL",
                    "bill_number": "" if item.get("bill_no_missing") else b_no,
                    "consumer_account_no": "" if ac_no in ("—", "-") else ac_no,
                    "bill_month": "" if b_mo in ("—", "-") else b_mo,
                    "bill_basis": b_basis,
                    "amount": amt,
                    "exception_reason": reason_str,
                    "hold_reason_code": "BILL_INCOMPLETE_HOLD",
                    "source_filename": fname,
                    "raw_payload": clean_payload,
                }, prevent_duplicates=False)
                stats["review"] += 1
                return {
                    "file": fname,
                    "kind": "Bill",
                    "item_kind": "BILL",
                    "consumer": ac_no,
                    "month": b_mo,
                    "identifier": b_no,
                    "candidate_id": rev_res.get("candidate_id"),
                    "detail": f"HOLD · {reason_str}",
                    "amount": amt,
                    "result": "REVIEW",
                    "payload": bill_dict,
                }
            elif b_basis in ["AVERAGE", "PROVISIONAL"]:
                rev_res = save_to_review_queue({
                    "item_kind": "BILL",
                    "bill_number": b_no,
                    "consumer_account_no": ac_no,
                    "bill_month": b_mo,
                    "bill_basis": b_basis,
                    "amount": amt,
                    "exception_reason": f"{b_basis.capitalize()} bill basis held for review",
                    "hold_reason_code": "PROVISIONAL_AVERAGE_AUDIT",
                    "source_filename": fname,
                    "raw_payload": clean_payload,
                }, prevent_duplicates=False)
                stats["review"] += 1
                return {
                    "file": fname,
                    "kind": "Bill",
                    "item_kind": "BILL",
                    "consumer": ac_no,
                    "month": b_mo,
                    "identifier": b_no,
                    "candidate_id": rev_res.get("candidate_id"),
                    "detail": f"{b_basis} · {b_no} Held in Review Queue",
                    "amount": amt,
                    "result": "REVIEW",
                    "payload": bill_dict,
                }
            elif not v_res.get("is_valid", False) and v_res.get("audit_status") != "VERIFIED ✓":
                mismatch_reason = v_res.get("mismatch_reason") or "Formula calculation mismatch"
                rev_res = save_to_review_queue({
                    "item_kind": "BILL",
                    "bill_number": b_no,
                    "consumer_account_no": ac_no,
                    "bill_month": b_mo,
                    "bill_basis": b_basis,
                    "amount": amt,
                    "exception_reason": f"Calculation mismatch: {mismatch_reason}",
                    "hold_reason_code": "ARITHMETIC_MISMATCH",
                    "source_filename": fname,
                    "raw_payload": clean_payload,
                }, prevent_duplicates=False)
                stats["review"] += 1
                return {
                    "file": fname,
                    "kind": "Bill",
                    "item_kind": "BILL",
                    "consumer": ac_no,
                    "month": b_mo,
                    "identifier": b_no,
                    "candidate_id": rev_res.get("candidate_id"),
                    "detail": f"MISMATCH · {b_no} Held in Review Queue",
                    "amount": amt,
                    "result": "REVIEW",
                    "payload": bill_dict,
                }
            else:
                save_res = save_energy_bill(bill_dict, v_res, prevent_duplicates=False)
                if save_res.get("status") != "SUCCESS":
                    err_detail = save_res.get("cloud_error") or save_res.get("error") or "Failed to post bill to Supabase"
                    rev_res = save_to_review_queue({
                        "item_kind": "BILL",
                        "bill_number": b_no,
                        "consumer_account_no": ac_no,
                        "bill_month": b_mo,
                        "bill_basis": b_basis,
                        "amount": amt,
                        "exception_reason": f"DB post hold: {err_detail}",
                        "hold_reason_code": "DB_POST_FAILED",
                        "source_filename": fname,
                        "raw_payload": clean_payload,
                    }, prevent_duplicates=False)
                    stats["review"] += 1
                    return {
                        "file": fname,
                        "kind": "Bill",
                        "item_kind": "BILL",
                        "consumer": ac_no,
                        "month": b_mo,
                        "identifier": b_no,
                        "candidate_id": rev_res.get("candidate_id"),
                        "detail": f"HOLD · Bill not posted ({err_detail})",
                        "amount": amt,
                        "result": "REVIEW",
                        "payload": bill_dict,
                    }

                log_audit_event("AUTO_POSTED", f"Bill {b_no} verified and posted", "BILL", b_no, "POSTED")
                stats["verified"] += 1
                return {
                    "file": fname,
                    "kind": "Bill",
                    "item_kind": "BILL",
                    "consumer": ac_no,
                    "month": b_mo,
                    "detail": f"ACTUAL · {b_no} Verified & Posted",
                    "amount": amt,
                    "result": "VERIFIED",
                    "payload": bill_dict,
                }


@router.post("/upload")
async def upload_and_process_bills(files: list[UploadFile] = File(...)):
    """Accepts multiple PDF bills/receipts or ZIP archives, extracts in-memory, audits, and rejects duplicates.
    PDF files are never written to disk or stored in the database.
    """
    if not files:
        raise HTTPException(status_code=400, detail="No files provided.")

    wrapped_files = []
    total_upload_bytes = 0
    for f in files:
        if hasattr(f.file, "seek"):
            f.file.seek(0)
        content = f.file.read() if hasattr(f.file, "read") else await f.read()
        total_upload_bytes += len(content or b"")
        if total_upload_bytes > MAX_UPLOAD_TOTAL_BYTES:
            raise HTTPException(status_code=413, detail="Upload exceeds 50 MB per-batch limit.")
        b_io = io.BytesIO(content)
        b_io.name = f.filename
        wrapped_files.append(b_io)

    try:
        unpacked_items = extract_pdfs_from_inputs(wrapped_files)
        if not unpacked_items:
            return {"processed": 0, "candidates": []}

        # Pre-fetch existing database identifiers in parallel for instant O(1) duplicate rejection
        with ThreadPoolExecutor(max_workers=2) as pre_exec:
            f_eb = pre_exec.submit(get_existing_bill_numbers)
            f_er = pre_exec.submit(get_existing_receipt_numbers)
            existing_bills = f_eb.result()
            existing_receipts = f_er.result()

        seen_bills_in_batch: set[str] = set()
        seen_receipts_in_batch: set[str] = set()

        results = []
        stats = {"verified": 0, "review": 0, "duplicates_rejected": 0, "blocked_non_master": 0, "failed": 0}

        max_workers = min(8, max(1, len(unpacked_items)))
        with ThreadPoolExecutor(max_workers=max_workers) as executor:
            extracted_items = list(executor.map(_extract_single_item, enumerate(unpacked_items)))

        for extracted_item in extracted_items:
            cand = _process_candidate(
                extracted_item, existing_bills, existing_receipts, seen_bills_in_batch, seen_receipts_in_batch, stats
            )
            results.append(cand)

        return {
            "processed": len(results),
            "verified": stats["verified"],
            "review": stats["review"],
            "duplicates_rejected": stats["duplicates_rejected"],
            "blocked_non_master": stats["blocked_non_master"],
            "failed": stats["failed"],
            "candidates": results,
        }
    finally:
        # STRICT CLEANUP: Close all in-memory streams
        for b in wrapped_files:
            try:
                b.close()
            except Exception:
                pass


@router.post("/upload-stream")
async def upload_and_process_bills_stream(files: list[UploadFile] = File(...)):
    """Accepts PDF bills/receipts or ZIP archives in memory, extracts with sub-second latency,
    and streams real-time extraction progress per bill as NDJSON:
      {"type": "item_progress", "current": 1, "total": 10, "file": "bill1.pdf", "candidate": {...}}
      ...
      {"type": "complete", "total": 10, "verified": 8, "review": 1, "duplicates_rejected": 1, "failed": 0, "candidates": [...]}
    Zero disk storage, zero raw PDF bytes in database.
    """
    if not files:
        raise HTTPException(status_code=400, detail="No files provided.")

    wrapped_files = []
    total_upload_bytes = 0
    for f in files:
        if hasattr(f.file, "seek"):
            f.file.seek(0)
        content = f.file.read() if hasattr(f.file, "read") else await f.read()
        total_upload_bytes += len(content or b"")
        if total_upload_bytes > MAX_UPLOAD_TOTAL_BYTES:
            raise HTTPException(status_code=413, detail="Upload exceeds 50 MB per-batch limit.")
        b_io = io.BytesIO(content)
        b_io.name = f.filename
        wrapped_files.append(b_io)

    async def stream_generator():
        try:
            unpacked_items = extract_pdfs_from_inputs(wrapped_files)
            total_count = len(unpacked_items)

            if total_upload_bytes == 0 or total_count == 0:
                yield json.dumps({
                    "type": "complete",
                    "total": 0,
                    "verified": 0,
                    "review": 0,
                    "duplicates_rejected": 0,
                    "blocked_non_master": 0,
                    "failed": 0,
                    "candidates": [],
                }) + "\n"
                return

            yield json.dumps({
                "type": "start",
                "total": total_count,
                "message": f"Found {total_count} documents to extract.",
            }) + "\n"

            with ThreadPoolExecutor(max_workers=2) as pre_exec:
                f_eb = pre_exec.submit(get_existing_bill_numbers)
                f_er = pre_exec.submit(get_existing_receipt_numbers)
                existing_bills = f_eb.result()
                existing_receipts = f_er.result()

            seen_bills_in_batch: set[str] = set()
            seen_receipts_in_batch: set[str] = set()

            results = []
            stats = {"verified": 0, "review": 0, "duplicates_rejected": 0, "blocked_non_master": 0, "failed": 0}

            for idx, item in enumerate(unpacked_items):
                extracted_item = _extract_single_item((idx, item))
                cand = _process_candidate(
                    extracted_item, existing_bills, existing_receipts, seen_bills_in_batch, seen_receipts_in_batch, stats
                )
                results.append(cand)

                # Stream progress for each individual bill extracted immediately
                yield json.dumps({
                    "type": "item_progress",
                    "current": idx + 1,
                    "total": total_count,
                    "file": cand["file"],
                    "result": cand["result"],
                    "detail": cand["detail"],
                    "candidate": cand,
                }) + "\n"

            # Stream completion summary
            yield json.dumps({
                "type": "complete",
                "total": total_count,
                "verified": stats["verified"],
                "review": stats["review"],
                "duplicates_rejected": stats["duplicates_rejected"],
                "blocked_non_master": stats["blocked_non_master"],
                "failed": stats["failed"],
                "candidates": results,
            }) + "\n"

        finally:
            # STRICT CLEANUP: Close in-memory buffers
            for b in wrapped_files:
                try:
                    b.close()
                except Exception:
                    pass

    return StreamingResponse(stream_generator(), media_type="application/x-ndjson")


@router.get("/register")
def get_register(toll_plaza: str = "ALL", bill_month: str = "ALL", bill_type: str = "ALL"):
    reg_df = get_official_bill_register()
    if reg_df.empty:
        return {"count": 0, "bills": []}

    # Case/whitespace tolerant filters with cross-format bill month matching
    reg_df = _filter_df(reg_df, toll_plaza=toll_plaza, bill_type=bill_type, bill_month=bill_month)

    return {"count": len(reg_df), "bills": _clean_records(reg_df)}


def _extract_review_corrections(payload: ReviewResolutionPayload | None) -> dict[str, Any] | None:
    if payload is None:
        return None
    if payload.corrections is not None:
        return dict(payload.corrections)
    extras = getattr(payload, "model_extra", None) or {}
    return dict(extras) if extras else None


def _enrich_review_item_for_api(row: dict[str, Any]) -> dict[str, Any]:
    """Flatten raw_payload fields onto each review item so the admin Edit modal prefills every charge, slab, and audit delta."""
    merged, v_res = _merge_review_candidate_with_corrections(row, corrections=None, recalculate=True)
    numeric_keys = {
        "sanctioned_load_kw", "security_deposit", "md", "md_kw", "md_kva",
        "cuml_md_kw", "cuml_md_kva", "slab_normal_kwh", "slab_peak_kwh", "slab_solar_kwh",
        "total_billed_kwh", "units", "energy_charges", "demand_charge", "tod_incentive",
        "tod_surcharge", "electricity_charges", "electricity_duty", "meter_rent",
        "customer_service_charge", "ebill_rebate", "dps_rs", "current_total", "prompt_rebate",
        "net_payable_amount_before_rbt_dt_rs", "net_payable_amount_after_rbt_dt_rs",
        "total_amount_payable", "amount",
        "cal_energy_charges", "diff_energy_charges",
        "cal_electricity_charges", "diff_electricity_charges",
        "cal_current_total", "diff_current_total",
    }
    text_keys = {
        "item_kind", "bill_number", "receipt_no", "consumer_account_no", "consumer_no",
        "account_no", "consumer_name", "toll_plaza_id", "bill_type", "consumer_scope",
        "bill_month", "bill_period", "bill_days", "bill_basis", "bill_issue_date", "due_date",
        "rebate_date", "tariff_category", "tariff_type", "division", "sub_division", "section",
        "meter_sl_no", "contract_demand", "payment_type", "collections_date", "transaction_id",
        "category", "source_filename", "verification_status", "edited_by", "edit_notes",
    }
    if "amount_paid" not in numeric_keys:
        numeric_keys = set(numeric_keys) | {"amount_paid"}

    enriched = dict(row)
    for k in text_keys:
        val = _pick_defined(merged, k, *_CORRECTION_TO_RAW_ALIASES.get(k, ()))
        if val is not None:
            enriched[k] = _safe_norm_month(val) if k == "bill_month" else str(val)
    for k in numeric_keys:
        val = _pick_defined(merged, k, *_CORRECTION_TO_RAW_ALIASES.get(k, ()))
        if val is not None:
            enriched[k] = round(_clean_kpi_num(val), 2)
        elif k in v_res:
            enriched[k] = round(_clean_kpi_num(v_res.get(k)), 2)
        else:
            enriched.setdefault(k, 0.0)

    if enriched.get("total_amount_payable", 0.0) == 0.0 and enriched.get("amount", 0.0) > 0.0:
        enriched["total_amount_payable"] = enriched["amount"]
    if enriched.get("net_payable_amount_before_rbt_dt_rs", 0.0) == 0.0:
        enriched["net_payable_amount_before_rbt_dt_rs"] = enriched.get("total_amount_payable", 0.0)
    if enriched.get("net_payable_amount_after_rbt_dt_rs", 0.0) == 0.0:
        reb = enriched.get("prompt_rebate", 0.0)
        bef = enriched.get("net_payable_amount_before_rbt_dt_rs", 0.0)
        enriched["net_payable_amount_after_rbt_dt_rs"] = round(max(0.0, bef - reb) if reb > 0 else bef, 2)

    enriched["audit_status"] = v_res.get("audit_status") or enriched.get("verification_status") or "AUDIT REQUIRED ⚠️"
    enriched["mismatch_reason"] = v_res.get("mismatch_reason") or enriched.get("exception_reason") or ""
    enriched["tariff_rules"] = v_res.get("tariff_rules") or ""
    enriched["slab_details"] = v_res.get("slab_details") or []
    enriched["formula_energy_charges"] = v_res.get("formula_energy_charges") or ""
    enriched["formula_electricity_charges"] = v_res.get("formula_electricity_charges") or ""
    enriched["formula_current_total"] = v_res.get("formula_current_total") or ""
    enriched["is_edited"] = bool(merged.get("is_edited", row.get("is_edited", False)))

    # Keep raw_payload clean without verbose raw OCR text in API list response
    raw_p = merged.get("raw_payload")
    if isinstance(raw_p, dict):
        enriched["raw_payload"] = {k: v for k, v in raw_p.items() if k != "raw_text"}

    return enriched


@router.get("/review-queue")
def get_review_queue():
    q_df = get_bill_review_queue()
    if q_df.empty:
        return {"count": 0, "items": []}
    raw_items = _clean_records(q_df)
    enriched_items = [_enrich_review_item_for_api(r) for r in raw_items]
    return {"count": len(enriched_items), "items": enriched_items}


@router.put("/review-queue/{candidate_id}")
def update_review_queue_candidate(candidate_id: str, payload: ReviewResolutionPayload):
    corrections = _extract_review_corrections(payload) or {}
    res = update_review_candidate(candidate_id, corrections)
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message") or "Failed to update held candidate.")
    if res.get("candidate"):
        res["candidate"] = _enrich_review_item_for_api(res["candidate"])
    return res


@router.post("/review-queue/{candidate_id}/verify-and-post")
def post_review_candidate(candidate_id: str, payload: ReviewResolutionPayload | None = None):
    corrections = _extract_review_corrections(payload)
    res = verify_and_post_bill(candidate_id, corrections)
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message") or "Failed to verify and post held candidate.")
    return res


@router.post("/review-queue/{candidate_id}/delete")
def delete_review_candidate(candidate_id: str):
    res = delete_held_draft(candidate_id)
    return res


@router.post("/review-queue/{candidate_id}/reject")
def reject_review_candidate(candidate_id: str, payload: RejectCandidatePayload | None = None):
    p = payload or RejectCandidatePayload()
    res = move_to_rejected_bucket(candidate_id, reason=p.reason, rejected_by=p.rejected_by, notes=p.notes)
    return res


@router.get("/unposted-archive")
def get_unposted_archive(limit: int = 200):
    items = get_unposted_extraction_archive(limit=limit)
    return {"count": len(items), "items": items}


@router.get("/rejected-bucket")
def get_rejected_bucket():
    df = get_rejected_bills_bucket()
    if df.empty:
        return {"count": 0, "items": []}
    return {"count": len(df), "items": _clean_records(df)}


@router.post("/rejected-bucket/{rejection_id}/restore")
def restore_rejected_candidate(rejection_id: str):
    res = restore_rejected_bill(rejection_id)
    return res


@router.delete("/rejected-bucket/{rejection_id}")
def purge_rejected_candidate(rejection_id: str):
    res = delete_rejected_bill(rejection_id)
    return res


@router.post("/register/{bill_number}/void")
def void_bill(bill_number: str, reason: str = "Voided by operator"):
    res = void_posted_bill(bill_number, reason)
    return res


@router.get("/receipts")
def get_receipts():
    r_df = get_receipt_reconciliation()
    if r_df.empty:
        return {"count": 0, "receipts": []}
    return {"count": len(r_df), "receipts": _clean_records(r_df)}


@router.post("/receipts/allocate")
def allocate_receipt(payload: AllocateReceiptPayload):
    client = get_supabase_client()
    if client:
        # Resolve required NOT NULL columns (consumer_account_no, bill_month) for public.receipt_allocations
        consumer_no = ""
        bill_month = ""
        try:
            b_res = client.table("energy_bills").select("consumer_account_no, bill_month").eq("bill_number", payload.bill_number).limit(1).execute()
            if b_res.data:
                consumer_no = str(b_res.data[0].get("consumer_account_no") or "").strip()
                bill_month = str(b_res.data[0].get("bill_month") or "").strip()
        except Exception:
            pass
        if not consumer_no or not bill_month:
            try:
                r_res = client.table("payment_receipts").select("consumer_no, account_no, bill_month").eq("receipt_no", payload.receipt_no).limit(1).execute()
                if r_res.data:
                    consumer_no = consumer_no or str(r_res.data[0].get("consumer_no") or r_res.data[0].get("account_no") or "").strip()
                    bill_month = bill_month or str(r_res.data[0].get("bill_month") or "").strip()
            except Exception:
                pass
        try:
            client.table("receipt_allocations").insert({
                "receipt_no": payload.receipt_no,
                "bill_number": payload.bill_number,
                "consumer_account_no": consumer_no or "UNKNOWN",
                "bill_month": bill_month or "UNKNOWN",
                "allocated_amount": float(payload.allocation_amount),
            }).execute()
            invalidate_db_caches("receipts")
            log_audit_event(
                "RECEIPT_ALLOCATED",
                f"Receipt {payload.receipt_no} allocated ₹{payload.allocation_amount:,.2f} to Bill {payload.bill_number}",
                "RECEIPT",
                payload.receipt_no,
                "ALLOCATED",
            )
            return {
                "status": "SUCCESS",
                "receipt_no": payload.receipt_no,
                "bill_number": payload.bill_number,
                "allocated_amount": payload.allocation_amount,
            }
        except Exception as exc:
            logger.exception("Failed to allocate receipt %s", payload.receipt_no)
            raise HTTPException(status_code=500, detail="Failed to allocate receipt in database.") from exc

    res = allocate_receipt_to_bill(
        payload.receipt_no,
        payload.bill_number,
        payload.allocation_amount,
        payload.notes,
    )
    return res


# ---------------------------------------------------------------------------
# FULL ENERGY BILLS & RECEIPTS CRUD ENDPOINTS (View / Add / Modify / Delete)
# ---------------------------------------------------------------------------

EXACT_ENERGY_BILL_COLUMNS = {
    "source_filename", "consumer_account_no", "consumer_id", "old_consumer_no",
    "bill_number", "bill_month", "bill_period", "bill_days", "meter_sl_no",
    "meter_rent_count", "security_deposit", "tariff_category", "division",
    "sub_division", "section", "slab_normal_kwh", "slab_peak_kwh", "slab_solar_kwh",
    "energy_charges", "dps_rs", "current_total", "total_amount_payable",
    "cal_energy_charges", "diff_energy_charges", "cal_electricity_charges",
    "diff_electricity_charges", "cal_current_total", "diff_current_total",
    "verification_status", "bill_issue_date", "due_date", "rebate_date",
    "tariff_type", "md_kw", "md_kva", "demand_charge", "tod_incentive",
    "tod_surcharge", "electricity_charges", "electricity_duty", "meter_rent",
    "customer_service_charge", "prompt_rebate", "net_after_rebate", "is_edited",
    "edited_by", "edited_at", "edit_notes", "superseded_by_bill_number",
    "is_voided", "void_reason", "toll_plaza_id", "bill_type", "consumer_scope",
    "sanctioned_load_kw", "contract_demand", "md", "cuml_md_kva", "cuml_md_kw",
    "bill_basis", "net_payable_amount_before_rbt_dt_rs", "net_payable_amount_after_rbt_dt_rs",
}

EXACT_RECEIPT_COLUMNS = {
    "receipt_no", "consumer_no", "account_no", "consumer_name",
    "collections_date", "amount_paid", "payment_type", "transaction_id",
    "bill_month", "category", "source_pdf",
}


class BillCrudPayload(BaseModel):
    bill_number: str | None = None
    consumer_account_no: str | None = None
    toll_plaza_id: str | None = None
    bill_type: str | None = None
    consumer_scope: str | None = None
    bill_month: str | None = None
    bill_period: str | None = None
    bill_days: str | None = None
    bill_basis: str | None = None
    bill_issue_date: str | None = None
    due_date: str | None = None
    rebate_date: str | None = None
    meter_sl_no: str | None = None
    contract_demand: str | None = None
    sanctioned_load_kw: float | None = None
    security_deposit: float | None = None
    md: float | None = None
    md_kw: float | None = None
    md_kva: float | None = None
    cuml_md_kw: float | None = None
    cuml_md_kva: float | None = None
    tariff_category: str | None = None
    tariff_type: str | None = None
    consumer_id: str | None = None
    old_consumer_no: str | None = None
    meter_rent_count: str | None = None
    division: str | None = None
    sub_division: str | None = None
    section: str | None = None
    slab_normal_kwh: float | None = None
    slab_peak_kwh: float | None = None
    slab_solar_kwh: float | None = None
    total_billed_kwh: float | None = None
    energy_charges: float | None = None
    demand_charge: float | None = None
    tod_incentive: float | None = None
    tod_surcharge: float | None = None
    electricity_charges: float | None = None
    electricity_duty: float | None = None
    meter_rent: float | None = None
    customer_service_charge: float | None = None
    dps_rs: float | None = None
    current_total: float | None = None
    prompt_rebate: float | None = None
    net_payable_amount_before_rbt_dt_rs: float | None = None
    net_payable_amount_after_rbt_dt_rs: float | None = None
    total_amount_payable: float | None = None
    cal_energy_charges: float | None = None
    diff_energy_charges: float | None = None
    cal_electricity_charges: float | None = None
    diff_electricity_charges: float | None = None
    cal_current_total: float | None = None
    diff_current_total: float | None = None
    verification_status: str | None = None
    source_filename: str | None = None
    is_voided: bool | None = None
    void_reason: str | None = None
    edited_by: str = "admin@srtpl.com"
    edit_notes: str = ""


class BulkBillDeletePayload(BaseModel):
    bill_numbers: list[str]
    reason: str = "Deleted from CRUD Manager"


class ReceiptCrudPayload(BaseModel):
    receipt_no: str | None = None
    consumer_no: str | None = None
    account_no: str | None = None
    consumer_name: str | None = None
    collections_date: str | None = None
    amount_paid: float | None = None
    payment_type: str | None = None
    transaction_id: str | None = None
    bill_month: str | None = None
    category: str | None = None
    source_pdf: str | None = None


def _build_bill_db_record(data: dict[str, Any], consumer_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Normalize a manual/edited energy bill dict to exact Supabase `public.energy_bills` columns."""
    ac = str(data.get("consumer_account_no") or "").strip()
    meta = consumer_map.get(ac, {})

    b_type = str(data.get("bill_type") or meta.get("bill_type") or "LT").strip().upper()
    plaza = str(data.get("toll_plaza_id") or meta.get("toll_plaza_id") or "TP01").strip().upper()
    scope = str(data.get("consumer_scope") or meta.get("consumer_scope") or ("PLAZA" if b_type == "HT" else "HIGHWAY")).strip().upper()

    # If user supplied total_billed_kwh directly while leaving slab breakdowns empty, map to slab_normal_kwh
    s_norm = _clean_kpi_num(data.get("slab_normal_kwh"), 0.0)
    s_peak = _clean_kpi_num(data.get("slab_peak_kwh"), 0.0)
    s_sol = _clean_kpi_num(data.get("slab_solar_kwh"), 0.0)
    tot_kwh_req = data.get("total_billed_kwh")
    if tot_kwh_req is not None and s_peak == 0.0 and s_sol == 0.0:
        s_norm = _clean_kpi_num(tot_kwh_req, s_norm)

    payable = _clean_kpi_num(
        data.get("total_amount_payable")
        if data.get("total_amount_payable") is not None
        else data.get("net_payable_amount_before_rbt_dt_rs"),
        0.0,
    )
    before_rbt = _clean_kpi_num(data.get("net_payable_amount_before_rbt_dt_rs"), payable) or payable
    rebate = _clean_kpi_num(data.get("prompt_rebate"), 0.0)
    after_rbt = data.get("net_payable_amount_after_rbt_dt_rs")
    if after_rbt is None:
        after_rbt = max(0.0, before_rbt - rebate) if rebate > 0 else before_rbt
    else:
        after_rbt = _clean_kpi_num(after_rbt, 0.0)

    curr_tot = _clean_kpi_num(data.get("current_total"), payable) or payable
    bm_raw = str(data.get("bill_month") or "").strip()
    bm_norm = normalize_bill_month(bm_raw) if bm_raw else bm_raw

    rec = {
        **data,
        "consumer_account_no": ac,
        "toll_plaza_id": plaza,
        "bill_type": b_type,
        "consumer_scope": scope,
        "bill_month": bm_norm or bm_raw,
        "slab_normal_kwh": round(s_norm, 2),
        "slab_peak_kwh": round(s_peak, 2),
        "slab_solar_kwh": round(s_sol, 2),
        "total_amount_payable": round(payable, 2),
        "net_payable_amount_before_rbt_dt_rs": round(before_rbt, 2),
        "net_payable_amount_after_rbt_dt_rs": round(after_rbt, 2),
        "net_after_rebate": round(after_rbt, 2),
        "current_total": round(curr_tot, 2),
        "source_filename": str(data.get("source_filename") or "Manual_Entry_CRUD"),
        "bill_basis": str(data.get("bill_basis") or "ACTUAL").strip().upper(),
        "verification_status": str(data.get("verification_status") or "MANUALLY_VERIFIED").strip().upper(),
        "is_voided": bool(data.get("is_voided", False)),
    }
    return {k: v for k, v in rec.items() if k in EXACT_ENERGY_BILL_COLUMNS and v is not None}


@router.post("/register")
def create_bill_record(payload: BillCrudPayload):
    """Create a new Energy Bill record directly in Supabase `public.energy_bills`."""
    bill_no = (payload.bill_number or "").strip()
    if not bill_no:
        raise HTTPException(status_code=400, detail="Bill Number is required.")
    ac_no = (payload.consumer_account_no or "").strip()
    if not ac_no:
        raise HTTPException(status_code=400, detail="Consumer Account No. is required.")
    if not is_authorized_60_consumer(ac_no):
        raise HTTPException(
            status_code=403,
            detail=f"Blocked: Consumer A/C '{ac_no}' is not in the authorized 60 Consumer Master list.",
        )
    if not (payload.bill_month or "").strip():
        raise HTTPException(status_code=400, detail="Bill Month is required (e.g. 09/2026).")

    existing = get_existing_bill_numbers()
    if bill_no in existing:
        raise HTTPException(status_code=409, detail=f"Bill #{bill_no} already exists in the register.")

    raw = payload.model_dump(exclude_none=True)
    consumer_map = get_consumer_mapping_dict()
    record = _build_bill_db_record(raw, consumer_map)
    record["bill_number"] = bill_no
    record["is_edited"] = False

    client = get_supabase_client()
    if client:
        try:
            res = client.table("energy_bills").insert(record).execute()
            saved = res.data[0] if res.data else record
            _IN_MEMORY_UPLOADED_BILLS[bill_no] = saved
            invalidate_db_caches("bills")
            log_audit_event("BILL_CREATED", f"Added Bill #{bill_no} (A/C {record['consumer_account_no']}, ₹{record['total_amount_payable']:,.2f})", "BILL", bill_no, "CREATED")
            return {"status": "CREATED", "bill_number": bill_no, "cloud_synced": True, "bill": saved}
        except Exception as exc:
            logger.exception("Failed to insert bill %s", bill_no)
            raise HTTPException(status_code=500, detail="Failed to insert bill in Supabase.") from exc

    res = save_energy_bill(record, prevent_duplicates=True)
    return {"status": "CREATED", "bill_number": bill_no, "cloud_synced": False, "bill": res}


@router.post("/register/bulk-delete")
def bulk_delete_bills(payload: BulkBillDeletePayload):
    """Delete multiple bills from `public.energy_bills` and clean allocations."""
    targets = [str(b).strip() for b in payload.bill_numbers if str(b).strip()]
    if not targets:
        raise HTTPException(status_code=400, detail="No bill numbers specified.")

    client = get_supabase_client()
    deleted = 0
    if client:
        try:
            client.table("receipt_allocations").delete().in_("bill_number", targets).execute()
        except Exception:
            pass
        try:
            res = client.table("energy_bills").delete().in_("bill_number", targets).execute()
            deleted = len(res.data) if res.data else len(targets)
        except Exception as exc:
            logger.exception("Failed bulk delete of %d bills", len(targets))
            raise HTTPException(status_code=500, detail="Failed bulk delete in Supabase.") from exc

    for bno in targets:
        _IN_MEMORY_UPLOADED_BILLS.pop(bno, None)
    invalidate_db_caches("bills")
    log_audit_event("BILLS_BULK_DELETED", f"Deleted {len(targets)} bills: {', '.join(targets[:5])}", "BILL", "BULK", "DELETED")
    return {"status": "DELETED", "deleted_count": deleted, "bill_numbers": targets}


@router.get("/register/{bill_number}")
def get_single_bill(bill_number: str):
    """Fetch a single Energy Bill with reconciliation and payment fields."""
    reg_df = get_official_bill_register()
    if not reg_df.empty and "bill_number" in reg_df.columns:
        match = reg_df[reg_df["bill_number"].astype(str).str.strip() == bill_number.strip()]
        if not match.empty:
            row = match.iloc[0].to_dict()
            # Clean NaN for JSON
            clean_row = {k: (None if pd.isna(v) else v) for k, v in row.items()}
            return {"status": "SUCCESS", "bill": clean_row}
    raise HTTPException(status_code=404, detail=f"Bill #{bill_number} not found.")


@router.put("/register/{bill_number}")
def update_bill_record(bill_number: str, payload: BillCrudPayload):
    """Modify an existing Energy Bill in Supabase `public.energy_bills` preserving unedited fields."""
    from datetime import datetime, timezone

    client = get_supabase_client()
    existing_row: dict[str, Any] = {}
    if client:
        res = client.table("energy_bills").select("*").eq("bill_number", bill_number).limit(1).execute()
        if res.data:
            existing_row = dict(res.data[0])
    if not existing_row:
        all_df = get_all_energy_bills()
        if not all_df.empty and "bill_number" in all_df.columns:
            m = all_df[all_df["bill_number"].astype(str).str.strip() == bill_number]
            if not m.empty:
                existing_row = {k: (None if pd.isna(v) else v) for k, v in m.iloc[0].to_dict().items()}

    if not existing_row:
        raise HTTPException(status_code=404, detail=f"Bill #{bill_number} not found.")

    patch = payload.model_dump(exclude_none=True)
    patch.pop("edited_by", None)
    patch.pop("edit_notes", None)

    new_bill_no = str(patch.pop("bill_number", "") or "").strip()
    target_bill_no = bill_number
    if new_bill_no and new_bill_no != bill_number:
        if new_bill_no in get_existing_bill_numbers():
            raise HTTPException(status_code=409, detail=f"Bill #{new_bill_no} already exists in the register.")
        target_bill_no = new_bill_no

    merged = {**existing_row, **patch, "bill_number": target_bill_no}
    ac_no = str(merged.get("consumer_account_no") or "").strip()
    if not is_authorized_60_consumer(ac_no):
        raise HTTPException(
            status_code=403,
            detail=f"Blocked: Consumer A/C '{ac_no}' is not in the authorized 60 Consumer Master list.",
        )
    consumer_map = get_consumer_mapping_dict()
    record = _build_bill_db_record(merged, consumer_map)
    record["bill_number"] = target_bill_no
    record["is_edited"] = True
    record["edited_by"] = payload.edited_by or "admin@srtpl.com"
    record["edited_at"] = datetime.now(timezone.utc).isoformat()
    if payload.edit_notes:
        record["edit_notes"] = payload.edit_notes

    if client:
        try:
            upd = client.table("energy_bills").update(record).eq("bill_number", bill_number).execute()
            saved = upd.data[0] if upd.data else record
            if target_bill_no != bill_number:
                _IN_MEMORY_UPLOADED_BILLS.pop(bill_number, None)
                try:
                    client.table("receipt_allocations").update({"bill_number": target_bill_no}).eq("bill_number", bill_number).execute()
                except Exception:
                    pass
            _IN_MEMORY_UPLOADED_BILLS[target_bill_no] = saved
            invalidate_db_caches("bills")
            log_audit_event("BILL_UPDATED", f"Modified Bill #{bill_number} -> #{target_bill_no} ({payload.edit_notes or 'CRUD edit'})", "BILL", target_bill_no, "UPDATED")
            return {"status": "UPDATED", "bill_number": target_bill_no, "cloud_synced": True, "bill": saved}
        except Exception as exc:
            logger.exception("Failed to update bill %s", bill_number)
            raise HTTPException(status_code=500, detail="Failed to update bill in Supabase.") from exc

    return update_energy_bill(bill_number, merged, edited_by=payload.edited_by, edit_notes=payload.edit_notes)


@router.delete("/register/{bill_number}")
def delete_bill_record(bill_number: str):
    """Permanently delete a bill from Supabase `public.energy_bills` and cleanup allocations."""
    client = get_supabase_client()
    if client:
        try:
            client.table("receipt_allocations").delete().eq("bill_number", bill_number).execute()
        except Exception:
            pass
        try:
            res = client.table("energy_bills").delete().eq("bill_number", bill_number).execute()
            if not res.data:
                raise HTTPException(status_code=404, detail=f"Bill #{bill_number} not found in database.")
        except HTTPException:
            raise
        except Exception as exc:
            logger.exception("Failed to delete bill %s", bill_number)
            raise HTTPException(status_code=500, detail="Failed to delete bill from Supabase.") from exc

    delete_energy_bill(bill_number)
    invalidate_db_caches("bills")
    log_audit_event("BILL_DELETED", f"Deleted Bill #{bill_number} permanently", "BILL", bill_number, "DELETED")
    return {"status": "DELETED", "bill_number": bill_number, "cloud_synced": bool(client)}


@router.post("/receipts")
def create_receipt_record(payload: ReceiptCrudPayload):
    """Create/add a new Payment Receipt directly into Supabase `public.payment_receipts`."""
    r_no = (payload.receipt_no or "").strip()
    if not r_no:
        raise HTTPException(status_code=400, detail="Receipt Number is required.")
    rcp_consumer = (payload.consumer_no or payload.account_no or "").strip()
    if not is_authorized_60_consumer(rcp_consumer):
        raise HTTPException(
            status_code=403,
            detail=f"Blocked: Consumer A/C '{rcp_consumer}' is not in the authorized 60 Consumer Master list.",
        )
    if payload.amount_paid is None or payload.amount_paid < 0:
        raise HTTPException(status_code=400, detail="Valid non-negative amount_paid is required.")

    if r_no in get_existing_receipt_numbers():
        raise HTTPException(status_code=409, detail=f"Receipt #{r_no} already exists.")

    bm_raw = (payload.bill_month or "").strip()
    bm_norm = normalize_bill_month(bm_raw) if bm_raw else ""

    record = {
        "receipt_no": r_no,
        "consumer_no": (payload.consumer_no or payload.account_no or "").strip(),
        "account_no": (payload.account_no or payload.consumer_no or "").strip(),
        "consumer_name": (payload.consumer_name or "SRTPL").strip(),
        "collections_date": (payload.collections_date or "").strip(),
        "amount_paid": round(float(payload.amount_paid), 2),
        "payment_type": (payload.payment_type or "ONLINE").strip().upper(),
        "transaction_id": (payload.transaction_id or "").strip(),
        "bill_month": bm_norm or bm_raw,
        "category": (payload.category or "PUBLIC LIGHT").strip(),
        "source_pdf": (payload.source_pdf or "Manual_Entry_CRUD").strip(),
    }

    client = get_supabase_client()
    if client:
        try:
            ins = client.table("payment_receipts").insert(record).execute()
            saved = ins.data[0] if ins.data else record
            _IN_MEMORY_PAYMENT_RECEIPTS[r_no] = saved
            invalidate_db_caches("receipts", "bills")
            log_audit_event("RECEIPT_CREATED", f"Added Receipt #{r_no} (₹{record['amount_paid']:,.2f}, A/C {record['consumer_no']})", "RECEIPT", r_no, "CREATED")
            return {"status": "CREATED", "receipt_no": r_no, "cloud_synced": True, "receipt": saved}
        except Exception as exc:
            logger.exception("Failed to create receipt %s", r_no)
            raise HTTPException(status_code=500, detail="Failed to save receipt in Supabase.") from exc

    save_payment_receipt(record, prevent_duplicates=True)
    return {"status": "CREATED", "receipt_no": r_no, "cloud_synced": False, "receipt": record}


@router.get("/receipts/{receipt_no}")
def get_single_receipt(receipt_no: str):
    """Fetch a single Payment Receipt record from Supabase."""
    target = receipt_no.strip()
    df = get_all_payment_receipts()
    if df is not None and not df.empty and "receipt_no" in df.columns:
        match = df[df["receipt_no"].astype(str).str.strip() == target]
        if not match.empty:
            row = match.iloc[0].to_dict()
            clean_row = {k: (None if pd.isna(v) else v) for k, v in row.items()}
            return {"status": "SUCCESS", "receipt": clean_row}
    if target in _IN_MEMORY_PAYMENT_RECEIPTS:
        return {"status": "SUCCESS", "receipt": _IN_MEMORY_PAYMENT_RECEIPTS[target]}
    raise HTTPException(status_code=404, detail=f"Receipt #{receipt_no} not found.")


@router.put("/receipts/{receipt_no}")
def update_receipt_record(receipt_no: str, payload: ReceiptCrudPayload):
    """Modify an existing Payment Receipt in Supabase `public.payment_receipts`."""
    client = get_supabase_client()
    patch = {k: v for k, v in payload.model_dump(exclude_none=True).items() if k in EXACT_RECEIPT_COLUMNS}
    new_rcp_no = str(patch.pop("receipt_no", "") or "").strip()
    target_rcp_no = receipt_no
    if new_rcp_no and new_rcp_no != receipt_no:
        if new_rcp_no in get_existing_receipt_numbers():
            raise HTTPException(status_code=409, detail=f"Receipt #{new_rcp_no} already exists.")
        patch["receipt_no"] = new_rcp_no
        target_rcp_no = new_rcp_no

    if "bill_month" in patch and patch["bill_month"]:
        patch["bill_month"] = normalize_bill_month(str(patch["bill_month"]).strip()) or str(patch["bill_month"]).strip()
    if "amount_paid" in patch and patch["amount_paid"] is not None:
        patch["amount_paid"] = round(float(patch["amount_paid"]), 2)
    if "payment_type" in patch and patch["payment_type"]:
        patch["payment_type"] = str(patch["payment_type"]).strip().upper()

    if not patch:
        raise HTTPException(status_code=400, detail="No update fields supplied.")
    if "consumer_no" in patch or "account_no" in patch:
        rcp_consumer = str(patch.get("consumer_no") or patch.get("account_no") or "").strip()
        if not is_authorized_60_consumer(rcp_consumer):
            raise HTTPException(
                status_code=403,
                detail=f"Blocked: Consumer A/C '{rcp_consumer}' is not in the authorized 60 Consumer Master list.",
            )

    if client:
        try:
            upd = client.table("payment_receipts").update(patch).eq("receipt_no", receipt_no).execute()
            if not upd.data:
                raise HTTPException(status_code=404, detail=f"Receipt #{receipt_no} not found.")
            saved = upd.data[0]
            if target_rcp_no != receipt_no:
                _IN_MEMORY_PAYMENT_RECEIPTS.pop(receipt_no, None)
                try:
                    client.table("receipt_allocations").update({"receipt_no": target_rcp_no}).eq("receipt_no", receipt_no).execute()
                except Exception:
                    pass
            _IN_MEMORY_PAYMENT_RECEIPTS[target_rcp_no] = saved
            invalidate_db_caches("receipts", "bills")
            log_audit_event("RECEIPT_UPDATED", f"Updated Receipt #{receipt_no} -> #{target_rcp_no}", "RECEIPT", target_rcp_no, "UPDATED")
            return {"status": "UPDATED", "receipt_no": target_rcp_no, "cloud_synced": True, "receipt": saved}
        except HTTPException:
            raise
        except Exception as exc:
            logger.exception("Failed to update receipt %s", receipt_no)
            raise HTTPException(status_code=500, detail="Failed to update receipt in Supabase.") from exc

    raise HTTPException(status_code=503, detail="Supabase connection unavailable.")


@router.delete("/receipts/{receipt_no}")
def delete_receipt_record(receipt_no: str):
    """Delete a Payment Receipt from Supabase `public.payment_receipts` (allocations cascade cleanly)."""
    client = get_supabase_client()
    if client:
        try:
            res = client.table("payment_receipts").delete().eq("receipt_no", receipt_no).execute()
            if not res.data:
                raise HTTPException(status_code=404, detail=f"Receipt #{receipt_no} not found.")
        except HTTPException:
            raise
        except Exception as exc:
            logger.exception("Failed to delete receipt %s", receipt_no)
            raise HTTPException(status_code=500, detail="Failed to delete receipt in Supabase.") from exc

    _IN_MEMORY_PAYMENT_RECEIPTS.pop(receipt_no, None)
    invalidate_db_caches("receipts", "bills")
    log_audit_event("RECEIPT_DELETED", f"Deleted Receipt #{receipt_no}", "RECEIPT", receipt_no, "DELETED")
    return {"status": "DELETED", "receipt_no": receipt_no, "cloud_synced": bool(client)}


@router.get("/allocations")
def list_receipt_allocations():
    """List explicit receipt-to-bill allocations from Supabase `public.receipt_allocations`."""
    client = get_supabase_client()
    if not client:
        return {"count": 0, "allocations": []}
    try:
        rows = _fetch_all_rows(
            lambda: client.table("receipt_allocations").select("*").order("created_at", desc=True),
            client,
        ) or []
        return {"count": len(rows), "allocations": rows}
    except Exception as exc:
        logger.exception("Failed to list receipt allocations")
        raise HTTPException(status_code=500, detail="Failed to list allocations from Supabase.") from exc


@router.delete("/allocations/{allocation_id}")
def delete_receipt_allocation(allocation_id: str):
    """Remove an explicit receipt allocation entry from `public.receipt_allocations`."""
    client = get_supabase_client()
    if not client:
        raise HTTPException(status_code=503, detail="Supabase connection unavailable.")
    try:
        client.table("receipt_allocations").delete().eq("allocation_id", allocation_id).execute()
        invalidate_db_caches("receipts")
        log_audit_event("ALLOCATION_DELETED", f"Deleted receipt allocation {allocation_id}", "ALLOCATION", allocation_id, "DELETED")
        return {"status": "DELETED", "allocation_id": allocation_id}
    except Exception as exc:
        logger.exception("Failed to delete allocation %s", allocation_id)
        raise HTTPException(status_code=500, detail="Failed to delete allocation from Supabase.") from exc


# ---------------------------------------------------------------------------
# MANUAL ENTRY STUDIO LOOKUPS & HOLD DRAFT ENDPOINTS (BILLS & RECEIPTS)
# ---------------------------------------------------------------------------

class ManualEntryHoldPayload(BaseModel):
    item_kind: str = "BILL"
    consumer_account_no: str | None = None
    consumer_no: str | None = None
    bill_number: str | None = None
    receipt_no: str | None = None
    bill_month: str | None = None
    exception_reason: str = "Manually held draft from Manual Entry Studio"
    model_config = {"extra": "allow"}


def _month_sort_desc_key(m: str) -> tuple[int, int, str]:
    s = _safe_norm_month(m)
    parts = s.split("/")
    if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
        return (int(parts[1]), int(parts[0]), s)
    return (0, 0, s)


@router.get("/manual-entry/lookups")
def get_manual_entry_lookups():
    """Return 60-consumer roster, distinct historical dropdown options, consumer auto-fill profiles, and unpaid bills."""
    with ThreadPoolExecutor(max_workers=5) as executor:
        f_cons = executor.submit(get_authorized_60_consumer_accounts)
        f_bills = executor.submit(get_all_energy_bills)
        f_rcps = executor.submit(get_all_payment_receipts)
        f_audit = executor.submit(compute_consumer_60_audit_report, "ALL", "ALL", "ALL", True)
        f_held = executor.submit(get_bill_review_queue)
        master_list, _ = f_cons.result()
        bills_df = f_bills.result()
        rcps_df = f_rcps.result()
        audit_rep = f_audit.result()
        held_df = f_held.result()

    def _uniq_col(df: pd.DataFrame | None, col: str, defaults: list[str] | None = None) -> list[str]:
        vals: set[str] = set(defaults or [])
        if df is not None and not df.empty and col in df.columns:
            for x in df[col].dropna():
                s = str(x).strip()
                if s and s not in ("None", "nan", "NaN", "—", "-", "UNKNOWN"):
                    vals.add(s)
        return sorted(vals)

    # Month dropdown: union of DB months + 2024..2027 standard MM/YYYY list, sorted newest first
    month_set: set[str] = {
        f"{m:02d}/{y}" for y in (2024, 2025, 2026, 2027) for m in range(1, 13)
    }
    for df_m in (bills_df, rcps_df):
        if df_m is not None and not df_m.empty and "bill_month" in df_m.columns:
            for raw_m in df_m["bill_month"].dropna():
                nm = _safe_norm_month(raw_m)
                if nm and nm not in ("—", "-", "UNKNOWN"):
                    month_set.add(nm)
    bill_months = sorted(month_set, key=_month_sort_desc_key, reverse=True)

    # Build per-consumer latest verified profile for instant form auto-fill
    consumer_profiles: dict[str, dict[str, Any]] = {}
    for c in master_list:
        ac = str(c.get("consumer_account_no") or "").strip()
        div_short = str(c.get("division_name") or "SED").strip().upper()
        consumer_profiles[ac] = {
            "consumer_account_no": ac,
            "toll_plaza_id": str(c.get("toll_plaza_id") or "TP01").upper(),
            "bill_type": str(c.get("bill_type") or "LT").upper(),
            "consumer_scope": str(c.get("consumer_scope") or "HIGHWAY").upper(),
            "asset_code": str(c.get("asset_code") or ""),
            "location": str(c.get("location") or ""),
            "division": div_short,
            "sub_division": "SDO HIGHWAY",
            "section": "ESO HIGHWAY",
            "sanctioned_load_kw": float(_clean_kpi_num(c.get("sanctioned_load_kw"), 10.0)),
            "tariff_category": "GENERAL PURPOSE >= 110 KVA" if str(c.get("bill_type") or "").upper() == "HT" else "PUBLIC LIGHT",
            "tariff_type": "HT General Purpose >= 110 kVA (TOD Tariff)" if str(c.get("bill_type") or "").upper() == "HT" else "PUBLIC LIGHT",
            "contract_demand": "",
            "meter_sl_no": "",
            "bill_days": "30/1.0000",
            "security_deposit": 0.0,
        }

    if bills_df is not None and not bills_df.empty and "consumer_account_no" in bills_df.columns:
        work = bills_df.copy()
        work["_mo_key"] = work["bill_month"].map(_month_sort_desc_key) if "bill_month" in work.columns else ""
        work = work.sort_values("_mo_key", ascending=False)
        for row in work.to_dict(orient="records"):
            ac = str(row.get("consumer_account_no") or "").strip()
            if ac not in consumer_profiles:
                continue
            prof = consumer_profiles[ac]
            if prof.get("_hydrated"):
                continue
            for field in (
                "tariff_category", "tariff_type", "division", "sub_division", "section",
                "contract_demand", "meter_sl_no", "bill_days", "consumer_id", "old_consumer_no",
            ):
                val = row.get(field)
                if val is not None and str(val).strip() not in ("", "None", "nan", "—", "-"):
                    prof[field] = str(val).strip()
            for nfield in ("sanctioned_load_kw", "security_deposit"):
                nv = _clean_kpi_num(row.get(nfield), 0.0)
                if nv > 0:
                    prof[nfield] = round(nv, 2)
            prof["latest_bill_month"] = _safe_norm_month(row.get("bill_month") or "")
            prof["_hydrated"] = True

    for prof in consumer_profiles.values():
        prof.pop("_hydrated", None)

    sorted_consumers = sorted(
        master_list,
        key=lambda x: (
            str(x.get("toll_plaza_id") or ""),
            str(x.get("bill_type") or ""),
            str(x.get("consumer_account_no") or ""),
        ),
    )

    unpaid_bills = _clean_records(pd.DataFrame(audit_rep.get("billed_payment_not_done") or []))

    # Build lightweight searchable recent/editable indexes (Manual Entries first, then newest month)
    existing_bills_index: list[dict[str, Any]] = []
    if bills_df is not None and not bills_df.empty and "bill_number" in bills_df.columns:
        b_work = bills_df.copy()
        b_work["_is_manual"] = b_work.get("source_filename", pd.Series("", index=b_work.index)).astype(str).str.contains("Manual", case=False, na=False)
        b_work["_mo_key"] = b_work["bill_month"].map(_month_sort_desc_key) if "bill_month" in b_work.columns else ""
        b_work["_created_sort"] = b_work["created_at"].astype(str) if "created_at" in b_work.columns else ""
        b_work = b_work.sort_values(["_is_manual", "_created_sort", "_mo_key"], ascending=[False, False, False])
        for row in b_work.to_dict(orient="records"):
            bno = str(row.get("bill_number") or "").strip()
            if not bno:
                continue
            existing_bills_index.append({
                "bill_number": bno,
                "consumer_account_no": str(row.get("consumer_account_no") or "").strip(),
                "bill_month": _safe_norm_month(row.get("bill_month") or ""),
                "total_amount_payable": round(_clean_kpi_num(row.get("total_amount_payable"), 0.0), 2),
                "verification_status": str(row.get("verification_status") or "").strip(),
                "source_filename": str(row.get("source_filename") or "").strip(),
            })

    existing_receipts_index: list[dict[str, Any]] = []
    if rcps_df is not None and not rcps_df.empty and "receipt_no" in rcps_df.columns:
        r_work = rcps_df.copy()
        r_work["_is_manual"] = r_work.get("source_pdf", pd.Series("", index=r_work.index)).astype(str).str.contains("Manual", case=False, na=False)
        r_work["_mo_key"] = r_work["bill_month"].map(_month_sort_desc_key) if "bill_month" in r_work.columns else ""
        r_work["_created_sort"] = r_work["created_at"].astype(str) if "created_at" in r_work.columns else ""
        r_work = r_work.sort_values(["_is_manual", "_created_sort", "_mo_key"], ascending=[False, False, False])
        for row in r_work.to_dict(orient="records"):
            rno = str(row.get("receipt_no") or "").strip()
            if not rno:
                continue
            existing_receipts_index.append({
                "receipt_no": rno,
                "consumer_no": str(row.get("consumer_no") or row.get("account_no") or "").strip(),
                "bill_month": _safe_norm_month(row.get("bill_month") or ""),
                "amount_paid": round(_clean_kpi_num(row.get("amount_paid"), 0.0), 2),
                "payment_type": str(row.get("payment_type") or "").strip(),
                "source_pdf": str(row.get("source_pdf") or "").strip(),
            })

    held_drafts_index = _clean_records(held_df) if held_df is not None and not held_df.empty else []

    return {
        "consumers": sorted_consumers,
        "consumer_profiles": consumer_profiles,
        "unpaid_bills": unpaid_bills,
        "existing_bills_index": existing_bills_index,
        "existing_receipts_index": existing_receipts_index,
        "held_drafts_index": held_drafts_index,
        "dropdowns": {
            "bill_months": bill_months,
            "bill_basis": ["ACTUAL", "PROVISIONAL", "AVERAGE"],
            "toll_plazas": ["TP01", "TP02", "TP03"],
            "bill_types": ["HT", "LT"],
            "consumer_scopes": ["PLAZA", "HIGHWAY"],
            "tariff_categories": _uniq_col(
                bills_df,
                "tariff_category",
                [
                    "PUBLIC LIGHT",
                    "PUBLIC LIGHTING",
                    "GENERAL PURPOSE < 110 KVA",
                    "GENERAL PURPOSE >70 KVA <110 KVA",
                    "GENERAL PURPOSE >= 110 KVA",
                    "SPECIFIED PUBLIC",
                ],
            ),
            "tariff_types": _uniq_col(
                bills_df,
                "tariff_type",
                [
                    "PUBLIC LIGHT",
                    "GPS (General Purpose < 110 kVA Tiered Slabs)",
                    "HT General Purpose >70 to <110 kVA (TOD Tariff)",
                    "HT General Purpose >= 110 kVA (TOD Tariff)",
                    "GENERAL PURPOSE >= 110 KVA",
                ],
            ),
            "divisions": _uniq_col(
                bills_df,
                "division",
                ["SED SAMBALPUR", "SED SUNDARGARH", "JED JHARSUGUDA", "RED RAJGANGPUR", "SEED SAMBALPUR", "SED", "JED", "RED", "SEED"],
            ),
            "sub_divisions": _uniq_col(
                bills_df,
                "sub_division",
                ["SDO HIGHWAY", "SDO-I SAMBALPUR", "SDO JHARSUGUDA-I", "SDO JHARSUGUDA-II", "SDO KALUNGA", "SDO RENGALI", "SDO SUNDARGARH"],
            ),
            "sections": _uniq_col(
                bills_df,
                "section",
                ["ESO HIGHWAY", "ESO BHEDABAHAL", "ESO BARGAON", "ESO BADAGAN", "ESO RENGALI", "ESO SASON", "ESO SARBAHAL"],
            ),
            "contract_demands": _uniq_col(
                bills_df,
                "contract_demand",
                ["1 KW", "2 KW", "3 KW", "4 KW", "5 KW", "6 KW", "8 KW", "10 KW", "15 KW", "20 KW", "40 KW", "100 KVA", "120 KVA"],
            ),
            "bill_days_options": _uniq_col(
                bills_df,
                "bill_days",
                ["28/1.0000", "29/1.0000", "30/1.0000", "31/1.0000", "32/1.0000", "33/1.0000"],
            ),
            "meter_numbers": _uniq_col(bills_df, "meter_sl_no", []),
            "verification_statuses": ["MANUALLY_VERIFIED", "VERIFIED_MATCH", "CORRECTED"],
            "payment_types": _uniq_col(
                rcps_df,
                "payment_type",
                ["NEFT", "RTGS", "ONLINE", "UPI", "IMPS", "CHEQUE", "DD", "SD", "CASH"],
            ),
            "receipt_categories": _uniq_col(
                rcps_df,
                "category",
                ["PUBLIC LIGHT", "SPECIFIED PUBLIC PURPOSE", "GENERAL PURPOSE < 110 KVA", "GENERAL PURPOSE >= 110 KVA"],
            ),
            "consumer_names": _uniq_col(
                rcps_df,
                "consumer_name",
                [
                    "M/S. L & T SAMBALPUR ROURKELA TOLLWAY LTD",
                    "M/S. L & T SBP-RKL TOLLWAY LTD",
                    "L & T SAMBALPUR ROURKELA TOLLWAYS LTD",
                ],
            ),
            "receipt_sources": [
                "Manual_Entry_UI",
                "Official_Receipt_Portal",
                "NEFT_Bank_Statement",
                "RTGS_Bank_Statement",
            ],
        },
    }


@router.post("/manual-entry/hold")
def hold_manual_entry_draft(payload: ManualEntryHoldPayload):
    """Hold a manually entered Bill or Payment Receipt draft inside the permanent Review Queue."""
    raw = payload.model_dump(exclude_none=True)
    kind = str(payload.item_kind or "BILL").strip().upper()
    if kind not in ("BILL", "RECEIPT"):
        raise HTTPException(status_code=400, detail="item_kind must be 'BILL' or 'RECEIPT'.")

    ac_no = str(payload.consumer_account_no or payload.consumer_no or "").strip()
    if ac_no and not is_authorized_60_consumer(ac_no):
        raise HTTPException(
            status_code=403,
            detail=f"Blocked: Consumer A/C '{ac_no}' is not in the authorized 60 Consumer Master list.",
        )

    bm_raw = str(payload.bill_month or "").strip()
    bm_norm = _safe_norm_month(bm_raw) if bm_raw else ""
    amt = _clean_kpi_num(
        raw.get("total_amount_payable") if kind == "BILL" else raw.get("amount_paid"),
        _clean_kpi_num(raw.get("amount"), 0.0),
    )

    hold_record: dict[str, Any] = {
        "item_kind": kind,
        "consumer_account_no": ac_no,
        "consumer_no": ac_no,
        "bill_month": bm_norm or bm_raw,
        "bill_basis": str(raw.get("bill_basis") or "ACTUAL").strip().upper(),
        "toll_plaza_id": str(raw.get("toll_plaza_id") or "").strip().upper(),
        "bill_type": str(raw.get("bill_type") or "").strip().upper(),
        "amount": round(amt, 2),
        "exception_reason": str(payload.exception_reason or "Manually held draft from Manual Entry Studio"),
        "hold_reason_code": "MANUAL_ENTRY_HOLD",
        "source_filename": str(raw.get("source_filename") or raw.get("source_pdf") or "Manual_Entry_UI"),
        "raw_payload": {**raw, "item_kind": kind, "bill_month": bm_norm or bm_raw},
    }
    if kind == "RECEIPT":
        hold_record["receipt_no"] = str(payload.receipt_no or "").strip()
        hold_record["amount_paid"] = round(amt, 2)
        hold_record["payment_type"] = str(raw.get("payment_type") or "ONLINE").strip().upper()
        hold_record["collections_date"] = str(raw.get("collections_date") or "").strip()
        hold_record["transaction_id"] = str(raw.get("transaction_id") or "").strip()
        hold_record["consumer_name"] = str(raw.get("consumer_name") or "").strip()
        hold_record["category"] = str(raw.get("category") or "").strip()
    else:
        hold_record["bill_number"] = str(payload.bill_number or "").strip()

    res = save_to_review_queue(hold_record, prevent_duplicates=False)
    ident = hold_record.get("receipt_no") or hold_record.get("bill_number") or res.get("candidate_id") or "DRAFT"
    log_audit_event("MANUAL_ENTRY_HELD", f"Manual {kind} {ident} saved to Hold & Review Bucket", kind, str(ident), "HELD")
    return {"status": "HELD", "candidate_id": res.get("candidate_id"), "item_kind": kind, "cloud_synced": True}
