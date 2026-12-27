"""
Comprehensive Energy Bill & Receipts Analytics Service.
Computes live financial, consumption, rebate profit/loss, clearance, feeder-mix,
payment-mode, consumer-ranking, and risk-watchlist metrics directly from Supabase data.
"""
from __future__ import annotations

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import os
import re
import sys
from typing import Any

import pandas as pd

APP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "active_app"))
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

from core.db_sync import (
    _clean_kpi_num,
    get_all_consumer_accounts,
    get_all_payment_receipts,
    get_audit_events,
    get_bill_review_queue,
    get_budget_vs_actual,
    get_merged_bill_receipt_reconciliation,
    get_month_wise_bill_clearance_summary,
    get_official_bill_register,
    get_rebate_performance,
    get_receipt_reconciliation,
    get_rejected_bills_bucket,
    invalidate_db_caches,
)

MONTH_MAP = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}


def month_sort_key(raw_month: Any) -> tuple[int, int, str]:
    """Return a chronological `(year, month, raw)` key for MM/YYYY, YYYY-MM, or 'Mon YYYY'."""
    s = str(raw_month or "").strip()
    if not s or s in ("—", "-", "nan", "None"):
        return (9999, 99, s)

    m_slash = re.match(r"^(\d{1,2})[-/](\d{4})$", s)
    if m_slash:
        mo, yr = int(m_slash.group(1)), int(m_slash.group(2))
        if 1 <= mo <= 12:
            return (yr, mo, s)

    m_iso = re.match(r"^(\d{4})[-/](\d{1,2})$", s)
    if m_iso:
        yr, mo = int(m_iso.group(1)), int(m_iso.group(2))
        if 1 <= mo <= 12:
            return (yr, mo, s)

    m_txt = re.match(r"^([A-Za-z]+)[-\s,]+(\d{2,4})$", s)
    if m_txt:
        mo = MONTH_MAP.get(m_txt.group(1).lower(), 99)
        yr = int(m_txt.group(2))
        if yr < 100:
            yr += 2000
        return (yr, mo, s)

    return (9998, 99, s)


def _canonical_month_label(raw_month: Any) -> str:
    """Normalize supported month formats to 'MM/YYYY' so bills and receipts merge cleanly."""
    key = _month_filter_key(raw_month)
    if key:
        yr, mo = key
        return f"{mo:02d}/{yr}"
    return str(raw_month or "").strip()


def _num_series(df: pd.DataFrame, col: str) -> pd.Series:
    if df.empty or col not in df.columns:
        return pd.Series([0.0] * len(df), index=df.index, dtype=float)
    return df[col].apply(lambda v: _clean_kpi_num(v, 0.0))


def _clean_records(df: pd.DataFrame | list[dict[str, Any]], limit: int | None = None) -> list[dict[str, Any]]:
    """Convert DataFrame/list records to JSON-safe Python dicts (replacing NaN/NaT/Inf with None)."""
    import math
    if isinstance(df, list):
        records = df[:limit] if limit else df
    elif df is None or df.empty:
        return []
    else:
        sub = df.head(limit) if limit else df
        records = sub.to_dict(orient="records")

    cleaned: list[dict[str, Any]] = []
    for row in records:
        item: dict[str, Any] = {}
        for k, v in row.items():
            if pd.isna(v) if not isinstance(v, (list, dict)) else False:
                item[k] = None
            elif isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
                item[k] = None
            elif hasattr(v, "isoformat"):
                item[k] = v.isoformat()
            else:
                item[k] = v
        cleaned.append(item)
    return cleaned


def _norm_filter(value: Any) -> str:
    """Normalize a slicer value so blank / 'all' / extra spaces behave as ALL."""
    s = str(value or "").strip()
    return "ALL" if not s or s.upper() == "ALL" else s


def _month_filter_key(raw: Any) -> tuple[int, int] | None:
    """Return a comparable (year, month) pair for any supported month format."""
    y, m, _ = month_sort_key(raw)
    if y < 9000 and 1 <= m <= 12:
        return (y, m)
    s = str(raw or "").strip()
    m_iso = re.match(r"^(\d{4})[-/](\d{1,2})[-/]\d{1,2}", s)
    if m_iso:
        yy, mm = int(m_iso.group(1)), int(m_iso.group(2))
        if 1 <= mm <= 12:
            return (yy, mm)
    m_dmy = re.match(r"^\d{1,2}[-/](\d{1,2})[-/](\d{4})", s)
    if m_dmy:
        mm, yy = int(m_dmy.group(1)), int(m_dmy.group(2))
        if 1 <= mm <= 12:
            return (yy, mm)
    return None


def _matches_bill_month(value: Any, target: str) -> bool:
    a = str(value or "").strip()
    b = str(target or "").strip()
    if not b or b.upper() == "ALL":
        return True
    if a.upper() == b.upper():
        return True
    ka = _month_filter_key(a)
    kb = _month_filter_key(b)
    return ka is not None and ka == kb


def _text_or_dash(value: Any) -> str:
    if value is None:
        return "—"
    try:
        if pd.isna(value):
            return "—"
    except (TypeError, ValueError):
        pass
    text = str(value).strip()
    return text if text and text.lower() not in ("nan", "none", "nat") else "—"


def _filter_df(
    df: pd.DataFrame,
    toll_plaza: str = "ALL",
    bill_type: str = "ALL",
    bill_month: str = "ALL",
    consumer_scope: str = "ALL",
    payment_status: str = "ALL",
) -> pd.DataFrame:
    if df is None or df.empty:
        return df if df is not None else pd.DataFrame()

    toll_plaza = _norm_filter(toll_plaza)
    bill_type = _norm_filter(bill_type)
    bill_month = _norm_filter(bill_month)
    consumer_scope = _norm_filter(consumer_scope)
    payment_status = _norm_filter(payment_status)

    out = df.copy()
    if toll_plaza != "ALL" and "toll_plaza_id" in out.columns:
        col = out["toll_plaza_id"].astype(str).str.strip().str.upper()
        out = out[col == toll_plaza.upper()]
    if bill_type != "ALL" and "bill_type" in out.columns:
        col = out["bill_type"].astype(str).str.strip().str.upper()
        out = out[col == bill_type.upper()]
    if bill_month != "ALL" and "bill_month" in out.columns:
        mask = out["bill_month"].apply(lambda v: _matches_bill_month(v, bill_month))
        out = out[mask]
    if consumer_scope != "ALL" and "consumer_scope" in out.columns:
        col = out["consumer_scope"].astype(str).str.strip().str.upper()
        out = out[col == consumer_scope.upper()]
    if payment_status != "ALL" and "payment_status" in out.columns:
        col = out["payment_status"].astype(str).str.strip().str.upper()
        out = out[col == payment_status.upper()]
    return out


def _attach_consumer_dims(df: pd.DataFrame, lookup: dict[str, dict[str, str]]) -> pd.DataFrame:
    """Attach toll_plaza_id / bill_type / consumer_scope from the consumer master for rows lacking them."""
    if df is None or df.empty or not lookup:
        return df
    out = df.copy()
    ac_col = next((c for c in ("consumer_account_no", "consumer_no", "account_no") if c in out.columns), None)
    if not ac_col:
        return out
    acs = out[ac_col].astype(str).str.strip()
    for dim in ("toll_plaza_id", "bill_type", "consumer_scope"):
        mapped = acs.map(lambda a: lookup.get(a, {}).get(dim, ""))
        if dim in out.columns:
            existing = out[dim].astype(str).str.strip()
            out[dim] = [
                e if e and e.lower() not in ("none", "nan", "—", "-") else mapped.iloc[i]
                for i, e in enumerate(existing)
            ]
        else:
            out[dim] = mapped
    return out


def _filter_audit_events(
    audit_df: pd.DataFrame,
    active_bills: pd.DataFrame,
    filtered_receipts: pd.DataFrame,
    toll_plaza: str,
    bill_type: str,
    bill_month: str,
    consumer_scope: str,
    payment_status: str,
) -> pd.DataFrame:
    """Keep audit events tied to the filtered bills/receipts (or mentioning the active slicers)."""
    if audit_df is None or audit_df.empty:
        return audit_df if audit_df is not None else pd.DataFrame()
    if not any(_norm_filter(v) != "ALL" for v in (toll_plaza, bill_type, bill_month, consumer_scope, payment_status)):
        return audit_df

    ids: set[str] = set()
    for frame, col in ((active_bills, "bill_number"), (filtered_receipts, "receipt_no")):
        if frame is not None and not frame.empty and col in frame.columns:
            ids.update(
                str(v).strip()
                for v in frame[col].dropna().tolist()
                if str(v).strip() and str(v).strip() not in ("—", "-", "nan", "None")
            )

    mask = pd.Series(False, index=audit_df.index)
    if ids and "entity_id" in audit_df.columns:
        mask = mask | audit_df["entity_id"].astype(str).str.strip().isin(ids)

    if "details" in audit_df.columns:
        details = audit_df["details"].astype(str)
        tokens: list[str] = []
        for value in (toll_plaza, bill_type, consumer_scope, payment_status):
            norm = _norm_filter(value)
            if norm != "ALL":
                tokens.append(norm)
        bm = _norm_filter(bill_month)
        if bm != "ALL":
            tokens.append(bm)
            key = _month_filter_key(bm)
            if key:
                y, m = key
                tokens.extend([f"{m:02d}/{y}", f"{y}/{m:02d}", f"{y}-{m:02d}"])
        for tok in tokens:
            if tok and tok != "ALL":
                mask = mask | details.str.contains(re.escape(tok), case=False, na=False)

    return audit_df[mask]


def compute_comprehensive_bill_analytics(
    toll_plaza: str = "ALL",
    bill_type: str = "ALL",
    bill_month: str = "ALL",
    consumer_scope: str = "ALL",
    payment_status: str = "ALL",
    refresh: bool = False,
) -> dict[str, Any]:
    """Build complete analytics payload across all Energy Bill and Payment Receipt datasets."""
    if refresh:
        invalidate_db_caches()

    # Normalize slicer inputs once (case/whitespace tolerant, blank => ALL)
    toll_plaza = _norm_filter(toll_plaza)
    bill_type = _norm_filter(bill_type)
    bill_month = _norm_filter(bill_month)
    consumer_scope = _norm_filter(consumer_scope)
    payment_status = _norm_filter(payment_status)

    # Fetch the 8 independent base datasets in parallel once (eliminating duplicate DB calls)
    with ThreadPoolExecutor(max_workers=8) as executor:
        f_bills = executor.submit(get_official_bill_register)
        f_receipts = executor.submit(get_all_payment_receipts)
        f_consumers = executor.submit(get_all_consumer_accounts)
        f_review = executor.submit(get_bill_review_queue)
        f_rejected = executor.submit(get_rejected_bills_bucket)
        f_budget = executor.submit(get_budget_vs_actual)
        f_rebate = executor.submit(get_rebate_performance)
        f_audit = executor.submit(get_audit_events)

        bills_all = f_bills.result()
        receipts_raw = f_receipts.result()
        consumers_df = f_consumers.result()
        review_df = f_review.result()
        rejected_df = f_rejected.result()
        budget_df = f_budget.result()
        rebate_df = f_rebate.result()
        audit_df = f_audit.result()

    # Derive merged reconciliation and receipt reconciliation, reusing cached base datasets
    merged_df = get_merged_bill_receipt_reconciliation()
    receipts_df = get_receipt_reconciliation(receipts_df=receipts_raw)

    # Enrich official bill rows with receipt-matched payment & rebate evaluations (single-pass lookup)
    if not bills_all.empty and not merged_df.empty and "bill_number" in merged_df.columns:
        recon_by_bill: dict[str, dict[str, Any]] = {}
        for mrow in merged_df.to_dict(orient="records"):
            bno = str(mrow.get("bill_number") or "").strip()
            if bno and bno not in ("—", "-", "?"):
                recon_by_bill[bno] = mrow
        if recon_by_bill and "bill_number" in bills_all.columns:
            bills_all = bills_all.copy()
            bnos = bills_all["bill_number"].astype(str).str.strip().tolist()
            matched_rows = [recon_by_bill.get(bno) for bno in bnos]
            for col in (
                "amount_paid",
                "outstanding_balance",
                "payment_status",
                "receipt_no",
                "collections_date",
                "payment_type",
                "rebate_availed",
                "rebate_loss",
                "company_profit_rs",
                "company_loss_rs",
                "rebate_status",
            ):
                existing_vals = bills_all[col].tolist() if col in bills_all.columns else [None] * len(bnos)
                bills_all[col] = [
                    m.get(col, existing_vals[i]) if m is not None else existing_vals[i]
                    for i, m in enumerate(matched_rows)
                ]

    # Available filter options before filtering (canonicalized MM/YYYY across bills & receipts)
    raw_month_vals: list[Any] = []
    if not bills_all.empty and "bill_month" in bills_all.columns:
        raw_month_vals.extend(bills_all["bill_month"].dropna().tolist())
    if not receipts_df.empty and "bill_month" in receipts_df.columns:
        raw_month_vals.extend(receipts_df["bill_month"].dropna().tolist())
    available_months = sorted(
        {
            _canonical_month_label(m)
            for m in raw_month_vals
            if str(m).strip() and str(m).strip() not in ("—", "-", "None", "nan")
        },
        key=month_sort_key,
    )

    # Filter bills according to active slicers (exclude voided from active expenditure totals)
    filtered_all = _filter_df(bills_all, toll_plaza, bill_type, bill_month, consumer_scope, payment_status)
    if not filtered_all.empty and "is_voided" in filtered_all.columns:
        active_bills = filtered_all[~filtered_all["is_voided"].fillna(False).astype(bool)].copy()
        voided_count = int(filtered_all["is_voided"].fillna(False).astype(bool).sum())
    else:
        active_bills = filtered_all.copy()
        voided_count = 0

    # Filter consumers cleanly
    filtered_consumers = _filter_df(consumers_df, toll_plaza, bill_type, "ALL", consumer_scope, "ALL")

    # Map consumer -> plaza/type/scope so receipts can also follow plaza & feeder filters
    c_lookup: dict[str, dict[str, str]] = {}
    if not consumers_df.empty and "consumer_account_no" in consumers_df.columns:
        for _, row in consumers_df.iterrows():
            ac = str(row.get("consumer_account_no") or "").strip()
            if ac:
                c_lookup[ac] = {
                    "toll_plaza_id": str(row.get("toll_plaza_id") or "").upper(),
                    "bill_type": str(row.get("bill_type") or "").upper(),
                    "consumer_scope": str(row.get("consumer_scope") or "").upper(),
                    "asset_code": str(row.get("asset_code") or "—"),
                    "location": str(row.get("location") or "—"),
                    "division_name": str(row.get("division_name") or "SED"),
                }

    filtered_receipts = receipts_df.copy() if not receipts_df.empty else pd.DataFrame()
    if not filtered_receipts.empty:
        filtered_receipts["_cno"] = filtered_receipts.get("consumer_no", filtered_receipts.get("account_no", "")).astype(str).str.strip()
        filtered_receipts["toll_plaza_id"] = filtered_receipts["_cno"].map(lambda c: c_lookup.get(c, {}).get("toll_plaza_id", ""))
        filtered_receipts["bill_type"] = filtered_receipts["_cno"].map(lambda c: c_lookup.get(c, {}).get("bill_type", ""))
        filtered_receipts["consumer_scope"] = filtered_receipts["_cno"].map(lambda c: c_lookup.get(c, {}).get("consumer_scope", ""))
        if toll_plaza != "ALL":
            filtered_receipts = filtered_receipts[filtered_receipts["toll_plaza_id"] == toll_plaza.upper()]
        if bill_type != "ALL":
            filtered_receipts = filtered_receipts[filtered_receipts["bill_type"] == bill_type.upper()]
        if consumer_scope != "ALL":
            filtered_receipts = filtered_receipts[filtered_receipts["consumer_scope"] == consumer_scope.upper()]
        if bill_month != "ALL" and "bill_month" in filtered_receipts.columns:
            rmask = filtered_receipts["bill_month"].apply(lambda v: _matches_bill_month(v, bill_month))
            filtered_receipts = filtered_receipts[rmask]

    filters_active = any(v != "ALL" for v in (toll_plaza, bill_type, bill_month, consumer_scope, payment_status))

    # Dependent slices follow the active filters (held/rejected, budgets, rebates, clearance, audit)
    filtered_review = _filter_df(
        _attach_consumer_dims(review_df, c_lookup),
        toll_plaza, bill_type, bill_month, consumer_scope, payment_status,
    )
    filtered_rejected = _filter_df(
        _attach_consumer_dims(rejected_df, c_lookup),
        toll_plaza, bill_type, bill_month, consumer_scope, payment_status,
    )
    filtered_budget_df = _filter_df(budget_df, toll_plaza, bill_type, bill_month, consumer_scope, payment_status)
    filtered_rebate_df = _filter_df(rebate_df, toll_plaza, bill_type, bill_month, consumer_scope, payment_status)

    if filters_active:
        filtered_merged_for_clearance = _filter_df(
            merged_df, toll_plaza, bill_type, bill_month, consumer_scope, payment_status
        )
        monthwise_list = get_month_wise_bill_clearance_summary(
            merged_df=filtered_merged_for_clearance,
            consumers_df=filtered_consumers,
        )
    else:
        monthwise_list = get_month_wise_bill_clearance_summary()
    monthwise_df = pd.DataFrame(monthwise_list) if isinstance(monthwise_list, list) else monthwise_list

    # 1. Core Financial & Energy KPIs
    total_bills = len(active_bills)
    total_payable = float(_num_series(active_bills, "total_amount_payable").sum())
    total_paid = float(_num_series(active_bills, "amount_paid").sum())
    total_outstanding = float(_num_series(active_bills, "outstanding_balance").sum())
    total_kwh = float(_num_series(active_bills, "total_billed_kwh").sum())

    energy_charges = float(_num_series(active_bills, "energy_charges").sum())
    demand_charge = float(_num_series(active_bills, "demand_charge").sum())
    electricity_duty = float(_num_series(active_bills, "electricity_duty").sum())
    meter_rent = float(_num_series(active_bills, "meter_rent").sum())
    customer_service = float(_num_series(active_bills, "customer_service_charge").sum())
    dps_rs = float(_num_series(active_bills, "dps_rs").sum())

    prompt_rebate_elig = float(_num_series(active_bills, "prompt_rebate").sum())
    rebate_availed = float(_num_series(active_bills, "rebate_availed").sum())
    rebate_loss = float(_num_series(active_bills, "rebate_loss").sum())
    rebate_realization_pct = round((rebate_availed / prompt_rebate_elig) * 100.0, 1) if prompt_rebate_elig > 0 else 0.0
    collection_rate_pct = round((total_paid / total_payable) * 100.0, 1) if total_payable > 0 else 0.0
    avg_cost_per_kwh = round(total_payable / total_kwh, 2) if total_kwh > 0 else 0.0

    # Payment status breakdown counts
    status_counts = {"PAID": 0, "PARTIAL": 0, "UNPAID": 0}
    if not active_bills.empty and "payment_status" in active_bills.columns:
        vc = active_bills["payment_status"].astype(str).str.upper().value_counts().to_dict()
        for k in status_counts:
            status_counts[k] = int(vc.get(k, 0))

    # Audits & Verification breakdown
    mismatch_bills = 0
    provisional_bills = 0
    if not active_bills.empty:
        if "verification_status" in active_bills.columns:
            mismatch_bills = int(active_bills["verification_status"].astype(str).str.upper().str.contains("MISMATCH").sum())
        if "bill_basis" in active_bills.columns:
            provisional_bills = int(active_bills["bill_basis"].astype(str).str.upper().isin(["AVERAGE", "PROVISIONAL"]).sum())

    # Receipts KPIs
    receipts_count = len(filtered_receipts)
    total_receipt_amount = float(_num_series(filtered_receipts, "amount_paid").sum()) if not filtered_receipts.empty else 0.0
    allocated_receipt_amt = float(_num_series(filtered_receipts, "allocated_amount").sum()) if not filtered_receipts.empty else 0.0
    unallocated_receipt_amt = float(_num_series(filtered_receipts, "unallocated_balance").sum()) if not filtered_receipts.empty else 0.0

    billed_accounts_count = (
        int(active_bills["consumer_account_no"].astype(str).str.strip().nunique())
        if not active_bills.empty and "consumer_account_no" in active_bills.columns
        else 0
    )
    master_accounts_count = len(filtered_consumers)

    # 2. Chronological Monthly Trend (normalized to MM/YYYY so 2026/08, Sep 2026 & receipts merge into one bar)
    monthly_map: dict[str, dict[str, Any]] = {}
    if not active_bills.empty and "bill_month" in active_bills.columns:
        bills_with_canon = active_bills.copy()
        bills_with_canon["_canon_month"] = bills_with_canon["bill_month"].apply(_canonical_month_label)
        for m_str, grp in bills_with_canon.groupby("_canon_month", sort=False):
            if not m_str or m_str in ("—", "-", "None", "nan"):
                continue
            m_pay = float(_num_series(grp, "total_amount_payable").sum())
            m_paid = float(_num_series(grp, "amount_paid").sum())
            m_out = float(_num_series(grp, "outstanding_balance").sum())
            m_kwh = float(_num_series(grp, "total_billed_kwh").sum())
            monthly_map[m_str] = {
                "month": m_str,
                "bill_count": int(len(grp)),
                "billed_kwh": round(m_kwh, 2),
                "total_payable": round(m_pay, 2),
                "energy_charges": round(float(_num_series(grp, "energy_charges").sum()), 2),
                "demand_charge": round(float(_num_series(grp, "demand_charge").sum()), 2),
                "electricity_duty": round(float(_num_series(grp, "electricity_duty").sum()), 2),
                "paid_amount": round(m_paid, 2),
                "outstanding": round(m_out, 2),
                "rebate_availed": round(float(_num_series(grp, "rebate_availed").sum()), 2),
                "rebate_loss": round(float(_num_series(grp, "rebate_loss").sum()), 2),
                "dps_rs": round(float(_num_series(grp, "dps_rs").sum()), 2),
                "receipts_collected": 0.0,
                "receipt_count": 0,
                "collection_pct": round((m_paid / m_pay) * 100.0, 1) if m_pay > 0 else 0.0,
            }

    if not filtered_receipts.empty and "bill_month" in filtered_receipts.columns:
        rcp_with_canon = filtered_receipts.copy()
        rcp_with_canon["_canon_month"] = rcp_with_canon["bill_month"].apply(_canonical_month_label)
        for rm_str, rgrp in rcp_with_canon.groupby("_canon_month", sort=False):
            if not rm_str or rm_str in ("—", "-", "None", "nan"):
                continue
            r_amt = float(_num_series(rgrp, "amount_paid").sum())
            if rm_str not in monthly_map:
                monthly_map[rm_str] = {
                    "month": rm_str,
                    "bill_count": 0,
                    "billed_kwh": 0.0,
                    "total_payable": 0.0,
                    "energy_charges": 0.0,
                    "demand_charge": 0.0,
                    "electricity_duty": 0.0,
                    "paid_amount": 0.0,
                    "outstanding": 0.0,
                    "rebate_availed": 0.0,
                    "rebate_loss": 0.0,
                    "dps_rs": 0.0,
                    "receipts_collected": 0.0,
                    "receipt_count": 0,
                    "collection_pct": 0.0,
                }
            monthly_map[rm_str]["receipts_collected"] = round(r_amt, 2)
            monthly_map[rm_str]["receipt_count"] = int(len(rgrp))

    monthly_trend = sorted(monthly_map.values(), key=lambda x: month_sort_key(x["month"]))

    # 3. Charge Component Breakdown
    other_fixed = round(meter_rent + customer_service, 2)
    charge_breakdown = [
        {"name": "Energy Charges", "value": round(energy_charges, 2), "color": "#10b981"},
        {"name": "Demand Charges", "value": round(demand_charge, 2), "color": "#38bdf8"},
        {"name": "Electricity Duty", "value": round(electricity_duty, 2), "color": "#8b5cf6"},
        {"name": "Meter Rent & Service", "value": other_fixed, "color": "#f59e0b"},
        {"name": "DPS Late Penalty", "value": round(dps_rs, 2), "color": "#f43f5e"},
    ]
    charge_breakdown = [c for c in charge_breakdown if c["value"] > 0]

    # 4. Plaza Financial Matrix
    plaza_matrix = []
    for p in ["TP01", "TP02", "TP03"]:
        p_df = active_bills[active_bills["toll_plaza_id"].astype(str).str.upper() == p] if (not active_bills.empty and "toll_plaza_id" in active_bills.columns) else pd.DataFrame()
        p_c_df = filtered_consumers[filtered_consumers["toll_plaza_id"].astype(str).str.upper() == p] if (not filtered_consumers.empty and "toll_plaza_id" in filtered_consumers.columns) else pd.DataFrame()
        p_pay = float(_num_series(p_df, "total_amount_payable").sum())
        p_paid = float(_num_series(p_df, "amount_paid").sum())
        p_out = float(_num_series(p_df, "outstanding_balance").sum())
        p_kwh = float(_num_series(p_df, "total_billed_kwh").sum())
        p_reb_av = float(_num_series(p_df, "rebate_availed").sum())
        p_reb_lo = float(_num_series(p_df, "rebate_loss").sum())
        p_dps = float(_num_series(p_df, "dps_rs").sum())
        plaza_matrix.append({
            "plaza_id": p,
            "consumer_accounts": int(len(p_c_df)),
            "bill_count": int(len(p_df)),
            "billed_kwh": round(p_kwh, 2),
            "total_payable": round(p_pay, 2),
            "paid_amount": round(p_paid, 2),
            "outstanding": round(p_out, 2),
            "rebate_availed": round(p_reb_av, 2),
            "rebate_loss": round(p_reb_lo, 2),
            "dps_rs": round(p_dps, 2),
            "unit_cost": round(p_pay / p_kwh, 2) if p_kwh > 0 else 0.0,
            "collection_pct": round((p_paid / p_pay) * 100.0, 1) if p_pay > 0 else 0.0,
        })

    # 5. Feeder & Scope Split
    feeder_split = []
    if not active_bills.empty and "bill_type" in active_bills.columns:
        for ft, grp in active_bills.groupby(active_bills["bill_type"].astype(str).str.upper()):
            amt = float(_num_series(grp, "total_amount_payable").sum())
            kwh = float(_num_series(grp, "total_billed_kwh").sum())
            feeder_split.append({
                "feeder_type": ft,
                "bill_count": int(len(grp)),
                "total_payable": round(amt, 2),
                "paid_amount": round(float(_num_series(grp, "amount_paid").sum()), 2),
                "outstanding": round(float(_num_series(grp, "outstanding_balance").sum()), 2),
                "billed_kwh": round(kwh, 2),
                "unit_cost": round(amt / kwh, 2) if kwh > 0 else 0.0,
            })

    scope_split = []
    if not active_bills.empty and "consumer_scope" in active_bills.columns:
        for sc, grp in active_bills.groupby(active_bills["consumer_scope"].astype(str).str.upper()):
            scope_split.append({
                "scope": sc,
                "bill_count": int(len(grp)),
                "total_payable": round(float(_num_series(grp, "total_amount_payable").sum()), 2),
                "billed_kwh": round(float(_num_series(grp, "total_billed_kwh").sum()), 2),
            })

    # 6. Payment Mode & Allocation Breakdown
    payment_modes = []
    if not filtered_receipts.empty:
        mode_col = "payment_type" if "payment_type" in filtered_receipts.columns else "payment_mode"
        if mode_col in filtered_receipts.columns:
            for mode, grp in filtered_receipts.groupby(filtered_receipts[mode_col].fillna("UNKNOWN").astype(str).str.upper()):
                payment_modes.append({
                    "mode": mode or "UNKNOWN",
                    "count": int(len(grp)),
                    "amount": round(float(_num_series(grp, "amount_paid").sum()), 2),
                })
            payment_modes.sort(key=lambda x: x["amount"], reverse=True)

    # 7. Top Consumers & Risk Watchlist
    top_consumers = []
    if not active_bills.empty and "consumer_account_no" in active_bills.columns:
        for ac, grp in active_bills.groupby("consumer_account_no"):
            ac_str = str(ac).strip()
            pay = float(_num_series(grp, "total_amount_payable").sum())
            paid = float(_num_series(grp, "amount_paid").sum())
            out = float(_num_series(grp, "outstanding_balance").sum())
            kwh = float(_num_series(grp, "total_billed_kwh").sum())
            reb_lo = float(_num_series(grp, "rebate_loss").sum())
            dps = float(_num_series(grp, "dps_rs").sum())
            meta = c_lookup.get(ac_str, {})
            top_consumers.append({
                "consumer_account_no": ac_str,
                "toll_plaza_id": str(grp["toll_plaza_id"].iloc[0]) if "toll_plaza_id" in grp.columns else meta.get("toll_plaza_id", "—"),
                "bill_type": str(grp["bill_type"].iloc[0]) if "bill_type" in grp.columns else meta.get("bill_type", "LT"),
                "consumer_scope": str(grp["consumer_scope"].iloc[0]) if "consumer_scope" in grp.columns else meta.get("consumer_scope", "HIGHWAY"),
                "bill_count": int(len(grp)),
                "billed_kwh": round(kwh, 2),
                "total_payable": round(pay, 2),
                "paid_amount": round(paid, 2),
                "outstanding": round(out, 2),
                "rebate_loss": round(reb_lo, 2),
                "dps_rs": round(dps, 2),
                "unit_cost": round(pay / kwh, 2) if kwh > 0 else 0.0,
            })
        top_consumers.sort(key=lambda x: x["total_payable"], reverse=True)

    # Risk watchlist (high outstanding, forfeited rebate, DPS penalties, arithmetic mismatch, provisional)
    risk_bills = []
    if not active_bills.empty:
        for _, r in active_bills.iterrows():
            r_dict = r.to_dict()
            reasons = []
            loss = _clean_kpi_num(r_dict.get("rebate_loss"), 0.0)
            dps = _clean_kpi_num(r_dict.get("dps_rs"), 0.0)
            out = _clean_kpi_num(r_dict.get("outstanding_balance"), 0.0)
            ver = str(r_dict.get("verification_status") or "").upper()
            basis = str(r_dict.get("bill_basis") or "ACTUAL").upper()
            if "MISMATCH" in ver:
                reasons.append("Formula Mismatch")
            if basis in ("AVERAGE", "PROVISIONAL"):
                reasons.append(f"{basis} Basis")
            if loss > 0:
                reasons.append(f"Rebate Lost ₹{loss:,.0f}")
            if dps > 0:
                reasons.append(f"DPS ₹{dps:,.0f}")
            if out > 0:
                reasons.append(f"Unpaid ₹{out:,.0f}")

            if reasons:
                risk_bills.append({
                    "bill_number": str(r_dict.get("bill_number") or ""),
                    "consumer_account_no": str(r_dict.get("consumer_account_no") or ""),
                    "toll_plaza_id": str(r_dict.get("toll_plaza_id") or "—"),
                    "bill_month": str(r_dict.get("bill_month") or "—"),
                    "bill_issue_date": _text_or_dash(r_dict.get("bill_issue_date") or r_dict.get("Bill Issue Date")),
                    "due_date": _text_or_dash(r_dict.get("due_date") or r_dict.get("Due Date")),
                    "bill_type": str(r_dict.get("bill_type") or "LT"),
                    "total_amount_payable": round(_clean_kpi_num(r_dict.get("total_amount_payable"), 0.0), 2),
                    "outstanding_balance": round(out, 2),
                    "rebate_loss": round(loss, 2),
                    "dps_rs": round(dps, 2),
                    "reasons": reasons,
                    "severity": "HIGH" if ("MISMATCH" in ver or loss > 500 or dps > 100 or out > 50000) else "MEDIUM",
                })
        risk_bills.sort(key=lambda x: (x["rebate_loss"] + x["dps_rs"] + x["outstanding_balance"]), reverse=True)

    # 8. Billed Done -> Payment Not Done (Consumer-No-Wise & Month-Wise)
    billed_unpaid_consumers: list[dict[str, Any]] = []
    unpaid_by_month: dict[str, dict[str, Any]] = {}
    if not active_bills.empty:
        for _, r in active_bills.iterrows():
            r_dict = r.to_dict()
            b_no = str(r_dict.get("bill_number") or "").strip()
            if not b_no or b_no in ("—", "-", "?"):
                continue
            p_stat = str(r_dict.get("payment_status") or "UNPAID").strip().upper()
            out_bal = round(_clean_kpi_num(r_dict.get("outstanding_balance"), 0.0), 2)
            if p_stat not in ("UNPAID", "PARTIAL") and out_bal <= 1.0:
                continue
            if out_bal <= 1.0:
                continue

            ac_str = str(r_dict.get("consumer_account_no") or "").strip()
            canon_mo = _canonical_month_label(r_dict.get("bill_month"))
            meta = c_lookup.get(ac_str, {})
            tot_pay = round(_clean_kpi_num(r_dict.get("total_amount_payable"), 0.0), 2)
            paid_amt = round(_clean_kpi_num(r_dict.get("amount_paid"), 0.0), 2)
            plz = str(r_dict.get("toll_plaza_id") or meta.get("toll_plaza_id") or "TP01").upper()
            ft = str(r_dict.get("bill_type") or meta.get("bill_type") or "LT").upper()
            item_row = {
                "consumer_account_no": ac_str,
                "bill_month": canon_mo or str(r_dict.get("bill_month") or "—"),
                "bill_number": b_no,
                "toll_plaza_id": plz,
                "bill_type": ft,
                "consumer_scope": str(r_dict.get("consumer_scope") or meta.get("consumer_scope") or "HIGHWAY"),
                "asset_code": str(r_dict.get("asset_code") or meta.get("asset_code") or "—"),
                "location": str(r_dict.get("location") or meta.get("location") or "—"),
                "bill_issue_date": _text_or_dash(r_dict.get("bill_issue_date") or r_dict.get("Bill Issue Date")),
                "due_date": _text_or_dash(r_dict.get("due_date") or r_dict.get("Due Date")),
                "rebate_date": _text_or_dash(r_dict.get("rebate_date") or r_dict.get("Rebate Date")),
                "total_amount_payable": tot_pay,
                "amount_paid": paid_amt,
                "outstanding_balance": out_bal,
                "payment_status": "UNPAID" if paid_amt <= 0.0 else "PARTIAL",
                "receipt_no": _text_or_dash(r_dict.get("receipt_no")),
            }
            billed_unpaid_consumers.append(item_row)

            m_key = item_row["bill_month"]
            bucket = unpaid_by_month.setdefault(m_key, {
                "bill_month": m_key,
                "unpaid_count": 0,
                "partial_count": 0,
                "unpaid_amount": 0.0,
                "partial_amount": 0.0,
                "total_outstanding": 0.0,
            })
            if item_row["payment_status"] == "UNPAID":
                bucket["unpaid_count"] += 1
                bucket["unpaid_amount"] = round(bucket["unpaid_amount"] + out_bal, 2)
            else:
                bucket["partial_count"] += 1
                bucket["partial_amount"] = round(bucket["partial_amount"] + out_bal, 2)
            bucket["total_outstanding"] = round(bucket["total_outstanding"] + out_bal, 2)

        billed_unpaid_consumers.sort(
            key=lambda x: (
                -month_sort_key(x["bill_month"])[0],
                -month_sort_key(x["bill_month"])[1],
                x["payment_status"] != "UNPAID",
                x["toll_plaza_id"],
                x["consumer_account_no"],
            )
        )

    billed_unpaid_months = sorted(
        unpaid_by_month.values(),
        key=lambda m: month_sort_key(m["bill_month"]),
        reverse=True,
    )
    billed_unpaid_summary = {
        "unpaid_count": sum(m["unpaid_count"] for m in billed_unpaid_months),
        "partial_count": sum(m["partial_count"] for m in billed_unpaid_months),
        "unpaid_amount": round(sum(m["unpaid_amount"] for m in billed_unpaid_months), 2),
        "partial_amount": round(sum(m["partial_amount"] for m in billed_unpaid_months), 2),
        "months": billed_unpaid_months,
    }

    filtered_audit_df = _filter_audit_events(
        audit_df, active_bills, filtered_receipts,
        toll_plaza, bill_type, bill_month, consumer_scope, payment_status,
    )

    return {
        "status": "SUCCESS",
        "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "filters": {
            "toll_plaza": toll_plaza,
            "bill_type": bill_type,
            "bill_month": bill_month,
            "consumer_scope": consumer_scope,
            "payment_status": payment_status,
            "available_months": available_months,
        },
        "kpis": {
            "total_bills": total_bills,
            "voided_bills": voided_count,
            "held_for_review": len(filtered_review) if not filtered_review.empty else 0,
            "rejected_count": len(filtered_rejected) if not filtered_rejected.empty else 0,
            "mismatch_bills": mismatch_bills,
            "provisional_bills": provisional_bills,
            "master_accounts": master_accounts_count,
            "billed_accounts": billed_accounts_count,
            "total_kwh": round(total_kwh, 2),
            "avg_cost_per_kwh": avg_cost_per_kwh,
            "energy_charges": round(energy_charges, 2),
            "demand_charge": round(demand_charge, 2),
            "electricity_duty": round(electricity_duty, 2),
            "meter_rent": round(meter_rent, 2),
            "customer_service_charge": round(customer_service, 2),
            "dps_rs": round(dps_rs, 2),
            "total_payable": round(total_payable, 2),
            "total_paid": round(total_paid, 2),
            "total_outstanding": round(total_outstanding, 2),
            "collection_rate_pct": collection_rate_pct,
            "prompt_rebate_eligible": round(prompt_rebate_elig, 2),
            "rebate_availed": round(rebate_availed, 2),
            "rebate_loss": round(rebate_loss, 2),
            "rebate_realization_pct": rebate_realization_pct,
            "receipts_count": receipts_count,
            "total_receipt_amount": round(total_receipt_amount, 2),
            "allocated_receipt_amount": round(allocated_receipt_amt, 2),
            "unallocated_receipt_amount": round(unallocated_receipt_amt, 2),
            "payment_status_counts": status_counts,
        },
        "monthly_trend": monthly_trend,
        "charge_breakdown": charge_breakdown,
        "plaza_matrix": plaza_matrix,
        "feeder_split": feeder_split,
        "scope_split": scope_split,
        "payment_modes": payment_modes,
        "top_consumers": top_consumers[:20],
        "risk_watchlist": risk_bills[:30],
        "budget_vs_actual": _clean_records(filtered_budget_df),
        "rebate_performance": _clean_records(filtered_rebate_df),
        "month_wise_clearance": _clean_records(monthwise_df),
        "billed_unpaid_consumers": billed_unpaid_consumers,
        "billed_unpaid_summary": billed_unpaid_summary,
        "recent_audit_events": _clean_records(filtered_audit_df, limit=20),
    }
