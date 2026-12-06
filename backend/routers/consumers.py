import logging
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
import sys
import os
from typing import Any

logger = logging.getLogger("srtpl.consumers")

APP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "active_app"))
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

from core.db_sync import (
    delete_consumer_account,
    get_all_consumer_accounts,
    log_audit_event,
    save_consumer_account,
)

router = APIRouter(prefix="/api/consumers", tags=["Consumers"])


class ConsumerCrudPayload(BaseModel):
    consumer_account_no: str | None = None
    toll_plaza_id: str = "TP01"
    bill_type: str = "LT"
    asset_code: str = ""
    consumer_scope: str = "HIGHWAY"
    division_name: str = "SED"
    usage_type: str = "Street Light"
    sanctioned_load_kw: float = 10.0
    location: str = ""
    is_active: bool = True
    remarks: str = ""


@router.get("/")
def get_consumers(plaza: str = "ALL", bill_type: str = "ALL") -> dict[str, Any]:
    c_df = get_all_consumer_accounts()
    if c_df.empty:
        return {"total": 0, "ht_count": 0, "lt_count": 0, "consumers": []}

    filtered = c_df.copy()
    if plaza != "ALL" and "toll_plaza_id" in filtered.columns:
        filtered = filtered[filtered["toll_plaza_id"] == plaza]
    if bill_type != "ALL" and "bill_type" in filtered.columns:
        filtered = filtered[filtered["bill_type"] == bill_type]

    ht_count = len(c_df[c_df["bill_type"] == "HT"]) if "bill_type" in c_df.columns else 3
    lt_count = len(c_df[c_df["bill_type"] == "LT"]) if "bill_type" in c_df.columns else 57

    return {
        "total": len(c_df),
        "ht_count": ht_count,
        "lt_count": lt_count,
        "filtered_count": len(filtered),
        "consumers": filtered.to_dict(orient="records"),
    }


@router.post("/")
def create_consumer(payload: ConsumerCrudPayload) -> dict[str, Any]:
    """Create a new Consumer Account in `energy_master.consumer_account`."""
    ac_no = (payload.consumer_account_no or "").strip()
    if not ac_no:
        raise HTTPException(status_code=400, detail="consumer_account_no is required.")

    existing = get_all_consumer_accounts()
    if not existing.empty and "consumer_account_no" in existing.columns:
        if ac_no in existing["consumer_account_no"].astype(str).str.strip().tolist():
            raise HTTPException(status_code=409, detail=f"Consumer account {ac_no} already exists.")

    res = save_consumer_account({**payload.model_dump(), "consumer_account_no": ac_no})
    if res.get("status") != "SUCCESS":
        logger.warning("Failed to create consumer %s: %s", ac_no, res.get("cloud_error") or res.get("error"))
        raise HTTPException(status_code=500, detail=res.get("error") or "Failed to create consumer.")
    log_audit_event("CONSUMER_CREATED", f"Created consumer account {ac_no} ({payload.toll_plaza_id}/{payload.bill_type})", "CONSUMER", ac_no, "CREATED")
    return {"status": "CREATED", "consumer": res.get("payload"), "cloud_synced": res.get("cloud_synced", False)}


@router.put("/{consumer_account_no}")
def update_consumer(consumer_account_no: str, payload: ConsumerCrudPayload) -> dict[str, Any]:
    """Modify an existing Consumer Account in `energy_master.consumer_account`."""
    target = consumer_account_no.strip()
    res = save_consumer_account({**payload.model_dump(), "consumer_account_no": target})
    if res.get("status") != "SUCCESS":
        logger.warning("Failed to update consumer %s: %s", target, res.get("cloud_error") or res.get("error"))
        raise HTTPException(status_code=500, detail=res.get("error") or "Failed to update consumer.")
    log_audit_event("CONSUMER_UPDATED", f"Updated consumer account {target}", "CONSUMER", target, "UPDATED")
    return {"status": "UPDATED", "consumer": res.get("payload"), "cloud_synced": res.get("cloud_synced", False)}


@router.delete("/{consumer_account_no}")
def remove_consumer(consumer_account_no: str) -> dict[str, Any]:
    """Delete a Consumer Account from `energy_master.consumer_account`."""
    target = consumer_account_no.strip()
    res = delete_consumer_account(target)
    log_audit_event("CONSUMER_DELETED", f"Deleted consumer account {target}", "CONSUMER", target, "DELETED")
    return res
