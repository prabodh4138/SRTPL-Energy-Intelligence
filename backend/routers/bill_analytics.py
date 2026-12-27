"""
Router for Energy Bill & Receipts Analytics Dashboard and Monthly Budgets CRUD.
"""
from __future__ import annotations

import logging
import os
import sys
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

logger = logging.getLogger("srtpl.bill_analytics")

APP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "active_app"))
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

from backend.services.bill_analytics_service import (
    _clean_records,
    compute_comprehensive_bill_analytics,
)
from core.db_sync import derive_financial_year, get_audit_events, invalidate_db_caches, log_audit_event
from core.supabase_manager import get_supabase_client

router = APIRouter(prefix="/api/bills", tags=["Bill Analytics & Budgets"])


class BudgetUpsertPayload(BaseModel):
    financial_year: str = ""
    bill_month: str
    toll_plaza_id: str = "TP01"
    bill_type: str = "ALL"
    budget_amount: float


@router.get("/analytics")
def get_bills_analytics(
    toll_plaza: str = "ALL",
    bill_type: str = "ALL",
    bill_month: str = "ALL",
    consumer_scope: str = "ALL",
    payment_status: str = "ALL",
    refresh: bool = False,
) -> dict[str, Any]:
    """Comprehensive live Energy Bill & Payment Receipt Analytics Dashboard payload."""
    return compute_comprehensive_bill_analytics(
        toll_plaza=toll_plaza,
        bill_type=bill_type,
        bill_month=bill_month,
        consumer_scope=consumer_scope,
        payment_status=payment_status,
        refresh=refresh,
    )


@router.get("/budgets")
def list_monthly_budgets() -> dict[str, Any]:
    """List stored monthly energy budgets from Supabase `public.monthly_budgets`."""
    client = get_supabase_client()
    if not client:
        return {"count": 0, "budgets": []}
    try:
        res = (
            client.table("monthly_budgets")
            .select("*")
            .order("financial_year", desc=True)
            .order("toll_plaza_id")
            .execute()
        )
        rows = res.data or []
        return {"count": len(rows), "budgets": rows}
    except Exception as exc:
        logger.exception("Failed to load monthly budgets")
        raise HTTPException(status_code=500, detail="Failed to load budgets from database.") from exc


@router.post("/budgets")
def upsert_monthly_budget(payload: BudgetUpsertPayload) -> dict[str, Any]:
    """Create or update a monthly plaza/feeder energy budget in Supabase `public.monthly_budgets`."""
    if payload.budget_amount < 0:
        raise HTTPException(status_code=400, detail="Budget amount cannot be negative.")
    bill_month = payload.bill_month.strip()
    if not bill_month:
        raise HTTPException(status_code=400, detail="Bill month is required.")

    client = get_supabase_client()
    if not client:
        raise HTTPException(status_code=503, detail="Supabase connection unavailable.")

    record = {
        "financial_year": payload.financial_year.strip() or derive_financial_year(bill_month),
        "bill_month": bill_month,
        "toll_plaza_id": payload.toll_plaza_id.strip().upper(),
        "bill_type": payload.bill_type.strip().upper(),
        "budget_amount": round(float(payload.budget_amount), 2),
    }
    try:
        res = (
            client.table("monthly_budgets")
            .upsert(record, on_conflict="financial_year,bill_month,toll_plaza_id,bill_type")
            .execute()
        )
        saved = res.data[0] if res.data else record
        invalidate_db_caches("budgets")
        log_audit_event(
            "BUDGET_SAVED",
            f"Saved budget ₹{record['budget_amount']:,.2f} for {record['toll_plaza_id']} ({record['bill_type']}) · {bill_month}",
            "BUDGET",
            f"{record['toll_plaza_id']}-{bill_month}",
            "SAVED",
        )
        return {"status": "SAVED", "budget": saved}
    except Exception as exc:
        logger.exception("Failed to save monthly budget")
        raise HTTPException(status_code=500, detail="Failed to save budget in database.") from exc


@router.delete("/budgets/{budget_id}")
def delete_monthly_budget(budget_id: str) -> dict[str, Any]:
    """Delete a budget entry from `public.monthly_budgets`."""
    client = get_supabase_client()
    if not client:
        raise HTTPException(status_code=503, detail="Supabase connection unavailable.")
    try:
        client.table("monthly_budgets").delete().eq("budget_id", budget_id).execute()
        invalidate_db_caches("budgets")
        log_audit_event("BUDGET_DELETED", f"Deleted budget {budget_id}", "BUDGET", budget_id, "DELETED")
        return {"status": "DELETED", "budget_id": budget_id}
    except Exception as exc:
        logger.exception("Failed to delete monthly budget %s", budget_id)
        raise HTTPException(status_code=500, detail="Failed to delete budget from database.") from exc


@router.get("/audit-log")
def get_billing_audit_log(limit: int = 100) -> dict[str, Any]:
    """Return recent billing & receipt audit events from `public.audit_events`."""
    df = get_audit_events()
    rows = _clean_records(df, limit=max(1, min(limit, 500)))
    return {"count": len(rows), "events": rows}
