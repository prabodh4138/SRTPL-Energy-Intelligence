from concurrent.futures import ThreadPoolExecutor
import io
import re
from fastapi import APIRouter, Response, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
import pandas as pd
import openpyxl
from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
from openpyxl.utils import get_column_letter
import sys
import os
from typing import Any

APP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "active_app"))
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

from core.db_sync import (
    get_official_bill_register,
    get_all_consumer_accounts,
    get_all_payment_receipts,
    get_receipt_reconciliation,
    get_budget_vs_actual,
    get_unified_billing_kpi_dataset,
    get_merged_bill_receipt_reconciliation,
    _ensure_official_register_columns,
    get_month_wise_bill_clearance_summary,
    get_unbilled_consumers_for_month,
    get_billed_unpaid_consumers,
    compute_consumer_60_audit_report,
    compute_regular_irregular_audit_report,
    update_consumer_billing_regularity,
    delete_non_master_consumer_record,
    invalidate_db_caches,
)
from backend.services.bill_analytics_service import _clean_records

router = APIRouter(prefix="/api/reports", tags=["Reports"])


def _safe_filename(raw: str, fallback: str = "Custom_Report") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", (raw or "").strip()).strip("_")
    return (cleaned or fallback)[:40]


def _neutralize_spreadsheet_cell(val: Any) -> Any:
    """Prevent CSV/Excel formula injection (CWE-1236) on untrusted string cells."""
    if not isinstance(val, str) or not val:
        return val
    stripped = val.lstrip(" \t\r\n")
    if not stripped:
        return val
    first = stripped[0]
    if first in ("=", "+", "@", "\t", "\r"):
        return f"'{val}"
    if first == "-":
        try:
            float(stripped.replace(",", ""))
            return val
        except ValueError:
            return f"'{val}"
    return val


def _sanitize_df_for_export(df: pd.DataFrame) -> pd.DataFrame:
    if df.empty:
        return df
    out = df.copy()
    for col in out.columns:
        if out[col].dtype == object:
            out[col] = out[col].map(_neutralize_spreadsheet_cell)
    return out


@router.get("/summary")
def get_reports_summary():
    with ThreadPoolExecutor(max_workers=5) as executor:
        f_bills = executor.submit(get_official_bill_register)
        f_cons = executor.submit(get_all_consumer_accounts)
        f_rcps = executor.submit(get_all_payment_receipts)
        f_bud = executor.submit(get_budget_vs_actual)
        bills_df = f_bills.result()
        consumers_df = f_cons.result()
        raw_receipts_df = f_rcps.result()
        budget_df = f_bud.result()

    receipts_df = get_receipt_reconciliation(receipts_df=raw_receipts_df)
    merged_df = get_merged_bill_receipt_reconciliation(bills_df=bills_df, receipts_df=raw_receipts_df)
    clearance_df = get_month_wise_bill_clearance_summary(merged_df=merged_df, consumers_df=consumers_df)
    reports = [
        {"id": "REP-01", "name": "Authoritative Official Bill Register", "format": "Excel / CSV", "rows": len(bills_df), "category": "Financial Controls"},
        {"id": "REP-02", "name": "60 Consumer Master Roster (3 HT / 57 LT)", "format": "Excel / CSV", "rows": len(consumers_df), "category": "Master Data"},
        {"id": "REP-03", "name": "Payment Receipts Reconciliation & Allocations", "format": "Excel / CSV", "rows": len(receipts_df), "category": "Audit & Clearance"},
        {"id": "REP-04", "name": "Corridor Monthly Budget vs Actual Expenditure", "format": "Excel / CSV", "rows": len(budget_df), "category": "Executive"},
        {"id": "REP-05", "name": "Unified Bill & Receipts Reconciliation Register", "format": "Excel / CSV", "rows": len(merged_df), "category": "Financial Controls"},
        {"id": "REP-06", "name": "Month-Wise Bill Clearance & Reconciliation Tracker", "format": "Excel / CSV", "rows": len(clearance_df), "category": "Financial Controls"},
    ]
    return {"reports": reports}


@router.get("/download-bills-excel")
def download_bills_excel():
    df = _ensure_official_register_columns(get_official_bill_register())
    if df.empty:
        raise HTTPException(
            status_code=400,
            detail="Cannot download or export: No bill records are present in the Supabase database. Please upload and verify bills first."
        )

    # Guarantee all 13 fields are available
    if "net_payable_amount_before_rbt_dt_rs" not in df.columns:
        df["net_payable_amount_before_rbt_dt_rs"] = df.get("total_amount_payable", 0.0)
    if "net_payable_amount_after_rbt_dt_rs" not in df.columns:
        df["net_payable_amount_after_rbt_dt_rs"] = df.get("net_after_rebate", 0.0)

    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        # Sheet 1: Comprehensive official data (includes bill_type, consumer_scope, sanctioned_load_kw & all 13 fields)
        _sanitize_df_for_export(df).to_excel(writer, index=False, sheet_name="Official_Energy_Bills")

        # Sheet 2: Executive Presentation with Formatted Column Titles
        if not df.empty and "bill_number" in df.columns:
            column_map = {
                "bill_number": "Bill Number",
                "consumer_account_no": "Consumer A/C No.",
                "toll_plaza_id": "Toll Plaza",
                "bill_type": "Feeder Type (HT/LT)",
                "consumer_scope": "Scope (PLAZA/HIGHWAY)",
                "sanctioned_load_kw": "Sanctioned Load (kW)",
                "contract_demand": "Contract Demand",
                "tariff_category": "Tariff Category",
                "security_deposit": "Security Deposit (Rs.)",
                "md": "MD",
                "cuml_md_kva": "CUML MD-KVA",
                "cuml_md_kw": "CUML MD-KW",
                "section": "Section",
                "sub_division": "Sub-Division",
                "bill_issue_date": "Bill Issue Date",
                "due_date": "Due Date",
                "rebate_date": "Rebate Date",
                "meter_sl_no": "Meter Sl. No.",
                "dps_rs": "DPS (Rs.)",
                "net_payable_amount_before_rbt_dt_rs": "Net Payable Before Rbt. Dt. (Rs.)",
                "net_payable_amount_after_rbt_dt_rs": "Net Payable After Rbt. Dt. (Rs.)",
                "bill_month": "Bill Month",
                "bill_basis": "Bill Basis",
                "total_billed_kwh": "Total Units (kWh)",
                "energy_charges": "Energy Charges (Rs.)",
                "demand_charge": "Demand Charge (Rs.)",
                "total_amount_payable": "Total Payable (Rs.)",
                "amount_paid": "Amount Paid (Rs.)",
                "outstanding_balance": "Outstanding (Rs.)",
                "payment_status": "Payment Status",
                "ai_model_applied": "AI Model Fit (100%)",
                "audit_verdict": "Arithmetic Verdict",
            }
            exec_cols = [c for c in column_map.keys() if c in df.columns]
            exec_df = df[exec_cols].rename(columns=column_map)
            _sanitize_df_for_export(exec_df).to_excel(writer, index=False, sheet_name="Executive_Summary")

    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Official_Energy_Bills.xlsx"'}
    return Response(content=output.getvalue(), headers=headers, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@router.get("/download-bills-csv")
def download_bills_csv():
    df = _ensure_official_register_columns(get_official_bill_register())
    if df.empty:
        raise HTTPException(
            status_code=400,
            detail="Cannot download or export: No bill records are present in the Supabase database. Please upload and verify bills first."
        )

    if "net_payable_amount_before_rbt_dt_rs" not in df.columns:
        df["net_payable_amount_before_rbt_dt_rs"] = df.get("total_amount_payable", 0.0)
    if "net_payable_amount_after_rbt_dt_rs" not in df.columns:
        df["net_payable_amount_after_rbt_dt_rs"] = df.get("net_after_rebate", 0.0)

    csv_data = _sanitize_df_for_export(df).to_csv(index=False).encode("utf-8")
    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Official_Energy_Bills.csv"'}
    return Response(content=csv_data, headers=headers, media_type="text/csv")


@router.get("/download-consumers-excel")
def download_consumers_excel():
    df = get_all_consumer_accounts()
    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name="Consumer_Master_60")
    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Consumer_Master_60.xlsx"'}
    return Response(content=output.getvalue(), headers=headers, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")



@router.get("/merged-reconciliation")
def get_merged_reconciliation_endpoint():
    df = get_merged_bill_receipt_reconciliation()
    return {"records": _clean_records(df)}


@router.get("/download-merged-reconciliation-excel")
def download_merged_reconciliation_excel():
    df = get_merged_bill_receipt_reconciliation()
    if df.empty:
        raise HTTPException(status_code=400, detail="Cannot export: No bill or receipt records are available.")

    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        _sanitize_df_for_export(df).to_excel(writer, index=False, sheet_name="Unified_Reconciliation")
        ws = writer.sheets["Unified_Reconciliation"]
        hdr_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
        hdr_font = Font(name="Arial", size=10, bold=True, color="F8FAFC")
        for col_idx in range(1, len(df.columns) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = hdr_fill
            cell.font = hdr_font
            col_letter = get_column_letter(col_idx)
            max_len = max(len(str(val or "")) for val in df.iloc[:, col_idx - 1])
            ws.column_dimensions[col_letter].width = max(max_len + 3, 14)

    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Unified_Bill_Receipts_Reconciliation.xlsx"'}
    return Response(content=output.getvalue(), headers=headers, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@router.get("/download-merged-reconciliation-csv")
def download_merged_reconciliation_csv():
    df = get_merged_bill_receipt_reconciliation()
    if df.empty:
        raise HTTPException(status_code=400, detail="Cannot export: No bill or receipt records are available.")
    csv_data = _sanitize_df_for_export(df).to_csv(index=False).encode("utf-8")
    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Unified_Bill_Receipts_Reconciliation.csv"'}
    return Response(content=csv_data, headers=headers, media_type="text/csv")


@router.get("/download-receipts-excel")
def download_receipts_excel():
    df = get_all_payment_receipts()
    if df.empty:
        raise HTTPException(status_code=400, detail="Cannot export: No payment receipts are recorded in database.")
    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        _sanitize_df_for_export(df).to_excel(writer, index=False, sheet_name="Payment_Receipts")
    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Payment_Receipts_Register.xlsx"'}
    return Response(content=output.getvalue(), headers=headers, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@router.get("/download-receipts-csv")
def download_receipts_csv():
    df = get_all_payment_receipts()
    if df.empty:
        raise HTTPException(status_code=400, detail="Cannot export: No payment receipts are recorded in database.")
    csv_data = _sanitize_df_for_export(df).to_csv(index=False).encode("utf-8")
    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Payment_Receipts_Register.csv"'}
    return Response(content=csv_data, headers=headers, media_type="text/csv")


class CustomExportPayload(BaseModel):
    format: str = "xlsx"
    title: str = "Custom_Report"
    columns: list[str]
    labels: dict[str, str] = {}
    rows: list[dict[str, Any]]


COLUMN_ALIASES: dict[str, list[str]] = {
    # EB / DG / Solar / Transformer readings aliases
    "id": ["reading_id", "entry_id", "bill_id"],
    "reading_id": ["id", "entry_id"],
    "meter_code": ["asset_code", "asset_id", "meter_sl_no"],
    "asset_code": ["meter_code", "asset_id"],
    "plaza": ["toll_plaza_id", "plaza_id"],
    "toll_plaza_id": ["plaza", "plaza_id"],
    "date": ["reading_datetime", "log_date", "bill_date", "created_at"],
    "reading_datetime": ["date", "log_date"],
    "curr_kwh": ["cumulative_kwh", "curr_reading_kwh"],
    "cumulative_kwh": ["curr_kwh", "curr_reading_kwh"],
    "diff_kwh": ["interval_kwh", "units_billed"],
    "interval_kwh": ["diff_kwh", "units_billed"],
    "curr_kvah": ["cumulative_kvah"],
    "cumulative_kvah": ["curr_kvah"],
    "diff_kvah": ["interval_kvah"],
    "interval_kvah": ["diff_kvah"],
    "curr_kvarh": ["cumulative_kvarh"],
    "cumulative_kvarh": ["curr_kvarh"],
    "diff_kvarh": ["interval_kvarh"],
    "interval_kvarh": ["diff_kvarh"],
    "maximum_demand": ["max_demand", "recorded_demand_kva", "md"],
    "max_demand": ["maximum_demand", "recorded_demand_kva", "md"],
    "power_factor": ["pf", "power_factor_val"],
    "pf": ["power_factor", "power_factor_val"],
    "status": ["data_quality_status", "validation_status"],
    "data_quality_status": ["status", "validation_status"],
    "notes": ["remarks", "field_notes"],
    "remarks": ["notes", "field_notes"],
    "consumer_number": ["consumer_account_no", "consumer_no", "consumer_id"],
    "consumer_account_no": ["consumer_number", "consumer_no"],
    "location": ["feeder_name", "substation_location", "Location / Feeder"],

    # Energy bills aliases
    "meter_rent": ["meter_rent_rs", "Meter Rent", "Meter Rent (₹)", "Meter Rent (k)"],
    "meter_rent_rs": ["meter_rent", "Meter Rent", "Meter Rent (₹)", "Meter Rent (k)"],
    "customer_service_charge": ["customer_service_charge_rs", "Customer Service Charge", "Customer Service (₹)", "Customer Service", "Customer Service Charge (l)"],
    "customer_service_charge_rs": ["customer_service_charge", "Customer Service Charge", "Customer Service (₹)", "Customer Service"],
    "contract_demand": ["contract_demand_kva", "Contract Demand", "Contract Demand (kVA)", "contract_demand_kw"],
    "contract_demand_kva": ["contract_demand", "Contract Demand", "Contract Demand (kVA)", "contract_demand_kw"],
    "sanctioned_load_kw": ["Sanctioned Load (KW)", "sanctioned_load", "load_kw"],
    "security_deposit": ["Security Deposit", "Security Deposit (₹)", "security_deposit_rs"],
    "total_billed_kwh": ["total_units", "units_billed", "Total Units (kWh)", "Units Billed"],
    "energy_charges": ["Energy Charges (₹)", "energy_charges_rs"],
    "demand_charge": ["Demand Charge (₹)", "demand_charge_rs"],
    "tod_incentive": ["TOD Incentive (₹)", "tod_incentive_rs"],
    "tod_surcharge": ["TOD Surcharge (₹)", "tod_surcharge_rs"],
    "electricity_charges": ["Electricity Charges (₹)", "electricity_charges_rs"],
    "electricity_duty": ["Electricity Duty (₹)", "electricity_duty_rs"],
    "dps_rs": ["DPS (₹)", "DPS(Rs.)", "dps"],
    "current_total": ["Current Total (₹)", "current_total_rs"],
    "prompt_rebate": ["Prompt Rebate (₹)", "prompt_rebate_rs"],
    "net_payable_amount_before_rbt_dt_rs": ["Net Payable Before Rebate (₹)", "net_before_rebate", "Net Payable Amount Before Rbt. Dt.(Rs.)"],
    "net_payable_amount_after_rbt_dt_rs": ["Net Payable After Rebate (₹)", "net_after_rebate", "Net Payable Amount After Rbt. Dt.(Rs.)"],
    "total_amount_payable": ["Total Payable (₹)", "total_payable"],
    "amount_paid": ["Amount Paid (₹)", "amount_paid_rs", "total_paid"],
    "outstanding_balance": ["Outstanding Balance (₹)", "balance_amount", "balance"],
    "bill_issue_date": ["Bill Issue Date", "bill_date", "issue_date"],
    "due_date": ["Due Date", "payment_due_date"],
    "rebate_date": ["Rebate Date"],
}


@router.post("/custom-export")
def export_custom_report(payload: CustomExportPayload):
    """Generates a professional styled Excel (.xlsx) or UTF-8 CSV matching the user's custom created view."""
    if not payload.rows:
        raise HTTPException(status_code=400, detail="Cannot export empty dataset.")

    chosen_cols = payload.columns if payload.columns else list(payload.rows[0].keys())
    labels = payload.labels or {}

    # Build clean DataFrame with requested columns in order and resolved alias fallbacks
    data_list = []
    for r in payload.rows:
        row_dict = {}
        for c in chosen_cols:
            display_name = labels.get(c, c)
            val = r.get(c)
            if val is None or str(val).strip() == "":
                for alias in COLUMN_ALIASES.get(c, []):
                    if r.get(alias) is not None and str(r.get(alias)).strip() != "":
                        val = r.get(alias)
                        break
            row_dict[display_name] = "" if val is None else _neutralize_spreadsheet_cell(val)
        data_list.append(row_dict)

    df = pd.DataFrame(data_list)
    clean_title = _safe_filename(payload.title, "Custom_Report")[:30]

    if payload.format.lower() == "csv":
        csv_bytes = _sanitize_df_for_export(df).to_csv(index=False).encode("utf-8-sig")
        headers = {"Content-Disposition": f'attachment; filename="SRTPL_{clean_title}.csv"'}
        return Response(content=csv_bytes, headers=headers, media_type="text/csv")

    # Build styled Excel with OpenPyXL
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = clean_title
    ws.views.sheetView[0].showGridLines = True

    header_fill = PatternFill(start_color="0A192F", end_color="0A192F", fill_type="solid")
    header_font = Font(name="Segoe UI", size=10, bold=True, color="FFFFFF")
    data_font = Font(name="Segoe UI", size=9)
    thin_border = Border(
        left=Side(style="thin", color="CBD5E1"),
        right=Side(style="thin", color="CBD5E1"),
        top=Side(style="thin", color="CBD5E1"),
        bottom=Side(style="thin", color="CBD5E1"),
    )

    ws.append(list(df.columns))
    for col_idx in range(1, len(df.columns) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    for r_idx, row_values in enumerate(df.itertuples(index=False), start=2):
        ws.append(list(row_values))
        for c_idx in range(1, len(df.columns) + 1):
            cell = ws.cell(row=r_idx, column=c_idx)
            cell.font = data_font
            cell.border = thin_border
            val = cell.value

            col_name = str(df.columns[c_idx - 1]).lower()
            # Explicit text formatting for bill numbers, meter serials, consumer accounts, and codes (NEVER comma separated)
            # Note: "rent" (Meter Rent) and "service" (Customer Service) are monetary charges and MUST NOT be treated as text
            if "rent" not in col_name and any(k in col_name for k in ["number", "bill_number", "account", "meter_sl", "meter sl", "meter_code", "sl_no", "code", "id", "batch", "ref", "receipt", "plaza", "scope", "type", "basis", "status", "category", "section", "division", "date", "month", "period", "file", "location"]):
                cell.number_format = "@"
                cell.value = str(val) if val is not None and val != "" else "—"
                cell.alignment = Alignment(horizontal="left")
            elif any(k in col_name for k in ["amount", "charges", "duty", "payable", "paid", "balance", "total", "deposit", "dps", "rent", "service", "₹", "rs."]):
                try:
                    if val is not None and str(val).strip() not in ["", "—", "None", "nan"]:
                        cell.value = float(str(val).replace(",", ""))
                        cell.number_format = "#,##0.00"
                        cell.alignment = Alignment(horizontal="right")
                    else:
                        cell.value = 0.0
                        cell.number_format = "#,##0.00"
                        cell.alignment = Alignment(horizontal="right")
                except (ValueError, TypeError):
                    cell.alignment = Alignment(horizontal="right")
            elif any(k in col_name for k in ["units", "kwh", "kvah", "load", "demand", "md"]):
                try:
                    if isinstance(val, (int, float)):
                        cell.number_format = "#,##0.00"
                        cell.alignment = Alignment(horizontal="right")
                    elif val is not None and str(val).strip() not in ["", "—", "None", "nan"]:
                        cleaned_str = str(val).strip()
                        if any(u in cleaned_str.upper() for u in ["KW", "KVA", "HP"]):
                            cell.number_format = "@"
                            cell.alignment = Alignment(horizontal="center")
                        else:
                            cell.value = float(cleaned_str.replace(",", ""))
                            cell.number_format = "#,##0.00"
                            cell.alignment = Alignment(horizontal="right")
                except (ValueError, TypeError):
                    cell.alignment = Alignment(horizontal="center")

    for col in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            val_str = str(cell.value or "")
            if len(val_str) > max_len:
                max_len = len(val_str)
        ws.column_dimensions[col_letter].width = max(12, min(max_len + 4, 45))

    out = io.BytesIO()
    wb.save(out)
    headers = {"Content-Disposition": f'attachment; filename="SRTPL_{clean_title}.xlsx"'}
    return Response(
        content=out.getvalue(),
        headers=headers,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@router.get("/month-wise-clearance")
def get_month_wise_clearance_api():
    """Authoritative dynamic month-wise bill clearance summary."""
    df = get_month_wise_bill_clearance_summary()
    return {"summary": _clean_records(df)}


@router.get("/unbilled-consumers/{bill_month:path}")
def get_unbilled_consumers_api(bill_month: str):
    """Returns unbilled consumer accounts from 60 master roster for specified month."""
    df = get_unbilled_consumers_for_month(bill_month)
    return {"unbilled": _clean_records(df)}


@router.get("/billed-unpaid-consumers")
def get_billed_unpaid_consumers_api(
    bill_month: str | None = "ALL",
    toll_plaza: str | None = "ALL",
    bill_type: str | None = "ALL",
    include_partial: str | bool | None = False,
    format: str = "json",
):
    """Returns consumer-number-wise & month-wise bills already generated where payment is pending (UNPAID or PARTIAL)."""
    mo, pl, bt, inc = _normalize_audit_query(bill_month, toll_plaza, bill_type, include_partial)
    rows = get_billed_unpaid_consumers(
        bill_month=mo,
        toll_plaza=pl,
        bill_type=bt,
        include_partial=inc,
    )
    fmt = (format or "json").strip().lower()
    if fmt == "json":
        return {"count": len(rows), "items": rows}

    df = pd.DataFrame(rows)
    if df.empty:
        df = pd.DataFrame(columns=[
            "bill_month", "consumer_account_no", "bill_number", "toll_plaza_id",
            "bill_type", "asset_code", "location", "total_amount_payable",
            "amount_paid", "outstanding_balance", "payment_status", "due_date",
        ])
    safe_df = _sanitize_df_for_export(df)
    if fmt == "csv":
        csv_bytes = safe_df.to_csv(index=False).encode("utf-8-sig")
        headers = {"Content-Disposition": 'attachment; filename="SRTPL_Billed_Payment_Pending_Consumer_Wise.csv"'}
        return Response(content=csv_bytes, media_type="text/csv", headers=headers)

    out = io.BytesIO()
    with pd.ExcelWriter(out, engine="openpyxl") as writer:
        safe_df.to_excel(writer, index=False, sheet_name="Billed_Unpaid_Consumers")
    out.seek(0)
    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Billed_Payment_Pending_Consumer_Wise.xlsx"'}
    return Response(
        content=out.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


@router.get("/download-month-wise-excel")
def download_month_wise_excel():
    with ThreadPoolExecutor(max_workers=2) as executor:
        f_m = executor.submit(get_merged_bill_receipt_reconciliation)
        f_c = executor.submit(get_all_consumer_accounts)
        merged_df = f_m.result()
        consumers_df = f_c.result()
    summary_df = get_month_wise_bill_clearance_summary(merged_df=merged_df, consumers_df=consumers_df)
    
    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        _sanitize_df_for_export(summary_df).to_excel(writer, index=False, sheet_name="Month_Clearance_Summary")
        _sanitize_df_for_export(merged_df).to_excel(writer, index=False, sheet_name="Merged_Reconciliation")
    output.seek(0)
    
    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Month_Wise_Clearance_Summary.xlsx"'}
    return Response(
        content=output.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


@router.get("/download-month-wise-csv")
def download_month_wise_csv():
    summary_df = get_month_wise_bill_clearance_summary()
    csv_bytes = _sanitize_df_for_export(summary_df).to_csv(index=False).encode("utf-8")
    headers = {"Content-Disposition": 'attachment; filename="SRTPL_Month_Wise_Clearance_Summary.csv"'}
    return Response(content=csv_bytes, media_type="text/csv", headers=headers)


# ---------------------------------------------------------------------------
# 60 AUTHORITATIVE CONSUMERS AUDIT + EXCEL EXPORT + OUT-OF-60 DB CLEANUP
# ---------------------------------------------------------------------------

class NonMasterDeleteItem(BaseModel):
    source_table: str
    record_key: str
    key_column: str | None = None


class NonMasterDeletePayload(NonMasterDeleteItem):
    reason: str = "Deleted non-60-master consumer record by Admin"
    actor: str = "Admin"


class NonMasterBulkDeletePayload(BaseModel):
    records: list[NonMasterDeleteItem]
    reason: str = "Bulk deleted non-60-master consumer records by Admin"
    actor: str = "Admin"


def _normalize_audit_query(
    bill_month: str | None,
    toll_plaza: str | None,
    bill_type: str | None,
    include_partial: str | bool | None,
) -> tuple[str, str, str, bool]:
    """Coerce empty query parameter values cleanly so blank params never trigger HTTP 422."""
    mo = (bill_month or "").strip() or "ALL"
    pl = (toll_plaza or "").strip() or "ALL"
    bt = (bill_type or "").strip() or "ALL"
    if isinstance(include_partial, bool):
        inc = include_partial
    else:
        inc = str(include_partial or "").strip().lower() in ("1", "true", "yes", "on")
    return mo, pl, bt, inc


@router.get("/consumer-60-audit")
def get_consumer_60_audit(
    bill_month: str | None = "ALL",
    toll_plaza: str | None = "ALL",
    bill_type: str | None = "ALL",
    include_partial: str | bool | None = False,
    search: str | None = "",
):
    """Return audit report strictly scoped to the 60 authorized consumers plus out-of-60 DB cleanup queue."""
    mo, pl, bt, inc = _normalize_audit_query(bill_month, toll_plaza, bill_type, include_partial)
    report = compute_consumer_60_audit_report(
        bill_month=mo,
        toll_plaza=pl,
        bill_type=bt,
        include_partial=inc,
        search=(search or "").strip(),
    )
    for key in (
        "monthly_summary",
        "billed_payment_not_done",
        "bill_generation_pending",
        "billed_and_paid",
        "billed_partial",
        "consumer_60_matrix",
        "non_master_records",
    ):
        report[key] = _clean_records(pd.DataFrame(report.get(key) or []))
    return report


@router.post("/non-master-records/delete")
def delete_single_non_master_record(payload: NonMasterDeletePayload):
    """Delete one out-of-60-consumer record from Supabase and store permanent audit snapshot."""
    res = delete_non_master_consumer_record(
        source_table=payload.source_table,
        record_key=payload.record_key,
        key_column=payload.key_column,
        reason=payload.reason,
        actor=payload.actor,
    )
    if res.get("status") != "SUCCESS":
        raise HTTPException(status_code=400, detail=res.get("message") or "Failed to delete non-master record.")
    return res


@router.post("/non-master-records/bulk-delete")
def bulk_delete_non_master_records(payload: NonMasterBulkDeletePayload):
    """Bulk-delete selected out-of-60-consumer records from Supabase cleanly."""
    if not payload.records:
        raise HTTPException(status_code=400, detail="No records specified for deletion.")
    results = []
    errors = []
    deleted_total = 0
    for item in payload.records:
        res = delete_non_master_consumer_record(
            source_table=item.source_table,
            record_key=item.record_key,
            key_column=item.key_column,
            reason=payload.reason,
            actor=payload.actor,
        )
        results.append(res)
        if res.get("status") == "SUCCESS":
            deleted_total += int(res.get("deleted_count") or 1)
        else:
            errors.append(res.get("message") or f"Failed {item.source_table}:{item.record_key}")
    invalidate_db_caches("bills", "receipts", "review_queue")
    return {
        "status": "PARTIAL" if errors and deleted_total > 0 else ("ERROR" if errors else "SUCCESS"),
        "deleted_count": deleted_total,
        "errors": errors,
        "results": results,
    }


def _write_audit_sheet(
    wb: openpyxl.Workbook,
    sheet_title: str,
    banner_title: str,
    columns: list[tuple[str, str]],
    rows: list[dict[str, Any]],
    money_keys: set[str] | None = None,
    count_keys: set[str] | None = None,
    banner_note: str = "",
) -> None:
    """Create a styled openpyxl audit worksheet with formula neutralization and totals."""
    ws = wb.create_sheet(title=sheet_title[:31])
    money_keys = money_keys or set()
    count_keys = count_keys or set()
    ncols = max(1, len(columns))

    banner_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    header_fill = PatternFill(start_color="1E3A5F", end_color="1E3A5F", fill_type="solid")
    zebra_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    total_fill = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")
    thin_border = Border(
        left=Side(style="thin", color="CBD5E1"),
        right=Side(style="thin", color="CBD5E1"),
        top=Side(style="thin", color="CBD5E1"),
        bottom=Side(style="thin", color="CBD5E1"),
    )

    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=ncols)
    b_cell = ws.cell(row=1, column=1, value=_neutralize_spreadsheet_cell(f"SRTPL Audit · {banner_title}  |  Records: {len(rows)}{f'  |  {banner_note}' if banner_note else ''}"))
    b_cell.fill = banner_fill
    b_cell.font = Font(name="Calibri", size=12, bold=True, color="FFFFFF")
    b_cell.alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[1].height = 28

    for c_idx, (_key, label) in enumerate(columns, start=1):
        h_cell = ws.cell(row=2, column=c_idx, value=label)
        h_cell.fill = header_fill
        h_cell.font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
        h_cell.alignment = Alignment(horizontal="center" if _key in money_keys or _key in count_keys else "left", vertical="center", wrap_text=True)
        h_cell.border = thin_border
    ws.row_dimensions[2].height = 24

    for r_offset, row in enumerate(rows):
        r_idx = 3 + r_offset
        for c_idx, (key, _label) in enumerate(columns, start=1):
            raw_val = row.get(key, "")
            val = _neutralize_spreadsheet_cell(raw_val) if isinstance(raw_val, str) else raw_val
            cell = ws.cell(row=r_idx, column=c_idx, value=val)
            cell.border = thin_border
            cell.font = Font(name="Calibri", size=10, color="0F172A")
            if r_offset % 2 == 1:
                cell.fill = zebra_fill
            if key in money_keys and isinstance(val, (int, float)):
                cell.number_format = "#,##0.00"
                cell.alignment = Alignment(horizontal="right", vertical="center")
            elif key in count_keys and isinstance(val, (int, float)):
                cell.number_format = "#,##0"
                cell.alignment = Alignment(horizontal="right", vertical="center")
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center")

    if rows and (money_keys or count_keys):
        tot_r = 3 + len(rows)
        for c_idx, (key, _label) in enumerate(columns, start=1):
            t_cell = ws.cell(row=tot_r, column=c_idx)
            t_cell.fill = total_fill
            t_cell.border = thin_border
            t_cell.font = Font(name="Calibri", size=10, bold=True, color="0F172A")
            if c_idx == 1:
                t_cell.value = f"TOTAL ({len(rows)} rows)"
            elif key in money_keys:
                t_cell.value = round(sum(float(r.get(key) or 0.0) for r in rows), 2)
                t_cell.number_format = "#,##0.00"
                t_cell.alignment = Alignment(horizontal="right", vertical="center")
            elif key in count_keys:
                t_cell.value = int(sum(int(r.get(key) or 0) for r in rows))
                t_cell.number_format = "#,##0"
                t_cell.alignment = Alignment(horizontal="right", vertical="center")

    ws.freeze_panes = "A3"
    ws.auto_filter.ref = f"A2:{get_column_letter(ncols)}{max(2, 2 + len(rows))}"
    for c_idx, (key, label) in enumerate(columns, start=1):
        max_len = len(label)
        for r in rows[:250]:
            max_len = max(max_len, len(str(r.get(key, "") or "")))
        ws.column_dimensions[get_column_letter(c_idx)].width = min(42, max(12, max_len + 4))


@router.get("/consumer-60-audit-excel")
def download_consumer_60_audit_excel(
    bill_month: str | None = "ALL",
    toll_plaza: str | None = "ALL",
    bill_type: str | None = "ALL",
    include_partial: str | bool | None = False,
    search: str | None = "",
    section: str | None = "all",
):
    """Download styled audit Excel (.xlsx) across all 60 authorized consumers or a specific sub-module."""
    mo, pl, bt, inc = _normalize_audit_query(bill_month, toll_plaza, bill_type, include_partial)
    q = (search or "").strip()
    sec = (section or "all").strip().lower()
    audit = compute_consumer_60_audit_report(
        bill_month=mo,
        toll_plaza=pl,
        bill_type=bt,
        include_partial=inc,
        search=q,
    )
    wb = openpyxl.Workbook()
    default_ws = wb.active

    month_label = f"ALL ({len(audit.get('available_months') or [])} months)" if mo == "ALL" else mo
    search_tag = f" | Search: '{q}'" if q else ""
    scope_note = f"Scope: {audit['filtered_master_total']}/{audit['master_total']} Consumers | Month: {month_label}{search_tag}"

    include_all = sec in ("", "all")

    if include_all or sec in ("month-summary", "summary"):
        _write_audit_sheet(
            wb,
            "1_Month_Summary_60",
            "Month-Wise 60 Consumer Summary (Billed, Paid, Unpaid & Pending)",
            [
                ("bill_month", "Bill Month"),
                ("target_consumers", "Target 60 Scope"),
                ("billed_total_consumers", "Billed Count"),
                ("billed_and_paid_count", "Billed & Paid Count"),
                ("billed_payment_pending_count", "Billed · Pay Pending Count"),
                ("billed_partial_count", "Partial Paid Count"),
                ("bill_generation_pending_count", "Bill Gen Pending Count"),
                ("extra_non_master_bills_count", "Non-60 Excluded Bills"),
                ("total_billed_amount", "Total Billed (₹)"),
                ("total_paid_amount", "Total Paid (₹)"),
                ("total_outstanding_amount", "Outstanding (₹)"),
                ("generation_pct", "Generation %"),
                ("clearance_pct", "Clearance %"),
            ],
            audit.get("monthly_summary") or [],
            money_keys={"total_billed_amount", "total_paid_amount", "total_outstanding_amount"},
            count_keys={"billed_total_consumers", "billed_and_paid_count", "billed_payment_pending_count", "billed_partial_count", "bill_generation_pending_count", "extra_non_master_bills_count"},
            banner_note=scope_note,
        )

    if include_all or sec in ("billed-unpaid", "pay-pending", "unpaid"):
        _write_audit_sheet(
            wb,
            "2_Billed_Pay_Pending",
            "1. Billed Done · Payment NOT Done (Consumer-Wise)",
            [
                ("consumer_account_no", "Consumer A/C No."),
                ("bill_month", "Bill Month"),
                ("bill_number", "Bill Number"),
                ("toll_plaza_id", "Toll Plaza"),
                ("bill_type", "Type (HT/LT)"),
                ("consumer_scope", "Scope"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("bill_issue_date", "Issue Date"),
                ("due_date", "Due Date"),
                ("total_amount_payable", "Billed Amount (₹)"),
                ("amount_paid", "Paid Amount (₹)"),
                ("outstanding_balance", "Outstanding Balance (₹)"),
                ("payment_status", "Status"),
            ],
            audit.get("billed_payment_not_done") or [],
            money_keys={"total_amount_payable", "amount_paid", "outstanding_balance"},
            banner_note=scope_note,
        )

    if include_all or sec in ("gen-pending", "bill-gen-pending", "pending-gen"):
        _write_audit_sheet(
            wb,
            "3_Bill_Gen_Pending",
            f"2. Bill Generation Pending ({month_label})",
            [
                ("consumer_account_no", "Consumer A/C No."),
                ("bill_month", "Pending Month"),
                ("toll_plaza_id", "Toll Plaza"),
                ("bill_type", "Type (HT/LT)"),
                ("consumer_scope", "Scope"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("division_name", "Division"),
                ("sanctioned_load_kw", "Sanctioned Load (kW)"),
                ("pending_months_count", "Consumer Pending Months"),
                ("audit_status", "Audit Status"),
            ],
            audit.get("bill_generation_pending") or [],
            banner_note=scope_note,
        )

    if include_all or sec in ("billed-paid", "paid"):
        _write_audit_sheet(
            wb,
            "4_Billed_And_Paid",
            f"3. Billed & Payment Done (Count: {len(audit.get('billed_and_paid') or [])})",
            [
                ("consumer_account_no", "Consumer A/C No."),
                ("bill_month", "Bill Month"),
                ("bill_number", "Bill Number"),
                ("receipt_no", "Receipt No."),
                ("toll_plaza_id", "Toll Plaza"),
                ("bill_type", "Type (HT/LT)"),
                ("consumer_scope", "Scope"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("collections_date", "Collection Date"),
                ("payment_type", "Payment Mode"),
                ("total_amount_payable", "Billed Amount (₹)"),
                ("amount_paid", "Paid Amount (₹)"),
                ("outstanding_balance", "Balance (₹)"),
                ("payment_status", "Status"),
            ],
            audit.get("billed_and_paid") or [],
            money_keys={"total_amount_payable", "amount_paid", "outstanding_balance"},
            banner_note=scope_note,
        )

    if include_all or sec in ("matrix-60", "matrix"):
        matrix_cols = (
            [
                ("consumer_account_no", "Consumer A/C No."),
                ("bill_month", "Scope Period"),
                ("toll_plaza_id", "Toll Plaza"),
                ("bill_type", "Type (HT/LT)"),
                ("consumer_scope", "Scope"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("months_billed_count", "Months Billed"),
                ("months_paid_count", "Paid Count"),
                ("months_unpaid_count", "Pay Pending Count"),
                ("months_partial_count", "Partial Count"),
                ("months_gen_pending_count", "Gen Pending Count"),
                ("total_amount_payable", "Total Billed (₹)"),
                ("amount_paid", "Total Paid (₹)"),
                ("outstanding_balance", "Outstanding (₹)"),
                ("audit_status", "Audit Status"),
            ]
            if mo == "ALL"
            else [
                ("consumer_account_no", "Consumer A/C No."),
                ("bill_month", "Audit Month"),
                ("toll_plaza_id", "Toll Plaza"),
                ("bill_type", "Type (HT/LT)"),
                ("consumer_scope", "Scope"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("bill_number", "Bill Number"),
                ("receipt_no", "Receipt No."),
                ("total_amount_payable", "Billed (₹)"),
                ("amount_paid", "Paid (₹)"),
                ("outstanding_balance", "Outstanding (₹)"),
                ("audit_status", "Audit Status"),
            ]
        )
        _write_audit_sheet(
            wb,
            "5_All_60_Matrix",
            f"Full {audit['filtered_master_total']}-Consumer Matrix ({month_label})",
            matrix_cols,
            audit.get("consumer_60_matrix") or [],
            money_keys={"total_amount_payable", "amount_paid", "outstanding_balance"},
            count_keys={"months_billed_count", "months_paid_count", "months_unpaid_count", "months_partial_count", "months_gen_pending_count"} if mo == "ALL" else set(),
            banner_note=scope_note,
        )

    if include_all or sec in ("non-master", "non-master-cleanup", "cleanup"):
        _write_audit_sheet(
            wb,
            "6_Non_60_Blocked_DB",
            "4. Out-of-60 Consumer Records Detected in Database (Admin Cleanup)",
            [
                ("source_table", "Database Table"),
                ("key_column", "Key Column"),
                ("record_key", "Record Key"),
                ("document_no", "Bill / Receipt No."),
                ("consumer_account_no", "Consumer A/C No."),
                ("bill_month", "Bill Month"),
                ("amount", "Amount (₹)"),
                ("source_filename", "Source File"),
                ("created_at", "Created At"),
                ("reason", "Block Reason"),
            ],
            audit.get("non_master_records") or [],
            money_keys={"amount"},
            banner_note="Non-60 rows are excluded from 60-consumer counts & blocked on new uploads/CRUD",
        )

    if default_ws is not None and len(wb.sheetnames) > 1:
        wb.remove(default_ws)

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    safe_mo = _safe_filename(mo, "ALL")
    safe_sec = _safe_filename(sec, "ALL")
    fname = f"SRTPL_60_Consumer_Audit_{safe_mo}.xlsx" if include_all else f"SRTPL_60_Audit_{safe_sec}_{safe_mo}.xlsx"
    headers = {"Content-Disposition": f'attachment; filename="{fname}"'}
    return Response(
        content=out.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


# ---------------------------------------------------------------------------
# REGULAR (52) VS IRREGULAR / LESS-IMPORTANT (8) WHOLE-MONTH AUDIT & EXCEL
# ---------------------------------------------------------------------------

class RegularityClassifyPayload(BaseModel):
    consumer_account_no: str
    billing_regularity: str  # REGULAR | IRREGULAR
    regularity_reason: str = ""
    actor: str = "Admin"


@router.get("/regular-irregular-audit")
def get_regular_irregular_audit(
    bill_month: str | None = "ALL",
    toll_plaza: str | None = "ALL",
    bill_type: str | None = "ALL",
    regularity: str | None = "ALL",
    include_partial: str | bool | None = False,
    search: str | None = "",
):
    """Return whole-month payment & generation status split by Regular vs Irregular consumers."""
    mo, pl, bt, inc = _normalize_audit_query(bill_month, toll_plaza, bill_type, include_partial)
    reg = (regularity or "").strip().upper() or "ALL"
    q = (search or "").strip()
    report = compute_regular_irregular_audit_report(
        bill_month=mo,
        toll_plaza=pl,
        bill_type=bt,
        regularity=reg,
        include_partial=inc,
        search=q,
    )
    for key in (
        "monthly_whole_status",
        "regular_pay_pending",
        "regular_gen_pending",
        "regular_paid",
        "irregular_consumers_summary",
        "irregular_bill_records",
        "consumer_grid",
        "classification_list",
    ):
        report[key] = _clean_records(report.get(key) or [])
    return report


@router.post("/regular-irregular-audit/classify")
def classify_consumer_regularity(payload: RegularityClassifyPayload):
    """Allow Admin to mark any of the 60 consumers as REGULAR or IRREGULAR in Supabase."""
    res = update_consumer_billing_regularity(
        consumer_account_no=payload.consumer_account_no,
        billing_regularity=payload.billing_regularity,
        regularity_reason=payload.regularity_reason,
        actor=payload.actor,
    )
    if res.get("status") != "SUCCESS":
        raise HTTPException(status_code=400, detail=res.get("message") or "Classification update failed.")
    return res


@router.get("/regular-irregular-audit-excel")
def download_regular_irregular_audit_excel(
    bill_month: str | None = "ALL",
    toll_plaza: str | None = "ALL",
    bill_type: str | None = "ALL",
    regularity: str | None = "ALL",
    include_partial: str | bool | None = False,
    search: str | None = "",
    section: str | None = "all",
):
    """Download styled multi-sheet Whole-Month Regular vs Irregular Audit Excel (.xlsx)."""
    mo, pl, bt, inc = _normalize_audit_query(bill_month, toll_plaza, bill_type, include_partial)
    reg = (regularity or "").strip().upper() or "ALL"
    q = (search or "").strip()
    sec = (section or "all").strip().lower()

    audit = compute_regular_irregular_audit_report(
        bill_month=mo,
        toll_plaza=pl,
        bill_type=bt,
        regularity=reg,
        include_partial=inc,
        search=q,
    )

    wb = openpyxl.Workbook()
    default_ws = wb.active

    active_months = audit.get("active_months") or []
    month_label = f"ALL ({len(active_months)} mo)" if mo == "ALL" else mo
    search_tag = f" | Search: '{q}'" if q else ""
    scope_note = (
        f"Regular: {audit['kpis']['regular_count']} | Irregular: {audit['kpis']['irregular_count']} "
        f"| Filter: {reg} | Month: {month_label}{search_tag}"
    )
    include_all = sec in ("", "all")

    if include_all or sec in ("month-status", "whole-month", "summary"):
        _write_audit_sheet(
            wb,
            "1_Whole_Month_Status",
            "Whole-Month Regular vs Irregular Audit Scorecard",
            [
                ("bill_month", "Bill Month"),
                ("regular_target", "Regular Scope"),
                ("regular_billed", "Reg Billed"),
                ("regular_paid", "Reg Paid"),
                ("regular_unpaid", "Reg Pay Pending"),
                ("regular_partial", "Reg Partial"),
                ("regular_gen_pending", "Reg Gen Pending"),
                ("regular_billed_amount", "Reg Billed (₹)"),
                ("regular_paid_amount", "Reg Paid (₹)"),
                ("regular_outstanding_amount", "Reg Outstanding (₹)"),
                ("regular_clearance_pct", "Reg Clear %"),
                ("irregular_target", "Irregular Scope"),
                ("irregular_billed", "Irreg Billed"),
                ("irregular_unpaid", "Irreg Unpaid"),
                ("irregular_negative_count", "Irreg Negative"),
                ("irregular_billed_amount", "Irreg Billed (₹)"),
                ("whole_month_status", "Whole Month Status"),
                ("whole_month_note", "Audit Remarks"),
            ],
            audit.get("monthly_whole_status") or [],
            money_keys={"regular_billed_amount", "regular_paid_amount", "regular_outstanding_amount", "irregular_billed_amount"},
            count_keys={"regular_billed", "regular_paid", "regular_unpaid", "regular_partial", "regular_gen_pending", "irregular_billed", "irregular_unpaid", "irregular_negative_count"},
            banner_note=scope_note,
        )

    if include_all or sec in ("regular-pay-pending", "regular-pending"):
        _write_audit_sheet(
            wb,
            "2_Regular_Pay_Pending",
            "Regular Consumers · Billed Done, Payment Pending",
            [
                ("bill_month", "Bill Month"),
                ("consumer_account_no", "Consumer A/C No."),
                ("toll_plaza_id", "Toll Plaza"),
                ("bill_type", "Type"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("bill_number", "Bill Number"),
                ("bill_issue_date", "Issue Date"),
                ("due_date", "Due Date"),
                ("total_amount_payable", "Billed (₹)"),
                ("amount_paid", "Paid (₹)"),
                ("outstanding_balance", "Pending Balance (₹)"),
                ("payment_status", "Payment Status"),
            ],
            audit.get("regular_pay_pending") or [],
            money_keys={"total_amount_payable", "amount_paid", "outstanding_balance"},
            banner_note=scope_note,
        )

    if include_all or sec in ("regular-gen-pending", "regular-pending"):
        _write_audit_sheet(
            wb,
            "3_Regular_Gen_Pending",
            "Regular Consumers · Bill Generation Pending",
            [
                ("bill_month", "Pending Month"),
                ("consumer_account_no", "Consumer A/C No."),
                ("toll_plaza_id", "Toll Plaza"),
                ("bill_type", "Type"),
                ("consumer_scope", "Scope"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("division_name", "Division"),
                ("sanctioned_load_kw", "Sanctioned Load (kW)"),
                ("pending_type", "Status"),
            ],
            audit.get("regular_gen_pending") or [],
            banner_note=scope_note,
        )

    if include_all or sec in ("irregular", "irregular-audit"):
        _write_audit_sheet(
            wb,
            "4_Irregular_Meters_8",
            "Irregular / Less-Important Meters Summary (Late / Negative / Not In Use)",
            [
                ("consumer_account_no", "Consumer A/C No."),
                ("toll_plaza_id", "Toll Plaza"),
                ("bill_type", "Type"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("months_billed", "Months Billed"),
                ("months_paid", "Months Paid"),
                ("months_unpaid", "Months Unpaid"),
                ("months_negative", "Negative Bills"),
                ("months_gen_pending", "Months No Bill"),
                ("last_billed_month", "Last Billed Month"),
                ("total_billed_amount", "Net Billed (₹)"),
                ("total_outstanding_amount", "Pending (₹)"),
                ("irregular_diagnosis", "Audit Diagnosis"),
                ("regularity_reason", "Category Reason"),
            ],
            audit.get("irregular_consumers_summary") or [],
            money_keys={"total_billed_amount", "total_outstanding_amount"},
            count_keys={"months_billed", "months_paid", "months_unpaid", "months_negative", "months_gen_pending"},
            banner_note=scope_note,
        )

        _write_audit_sheet(
            wb,
            "5_Irregular_Bill_History",
            "Irregular / Less-Important Individual Bill Records",
            [
                ("bill_month", "Bill Month"),
                ("consumer_account_no", "Consumer A/C No."),
                ("toll_plaza_id", "Toll Plaza"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("bill_number", "Bill Number"),
                ("total_amount_payable", "Billed Amount (₹)"),
                ("amount_paid", "Paid Amount (₹)"),
                ("outstanding_balance", "Outstanding (₹)"),
                ("payment_status", "Status / Flag"),
                ("regularity_reason", "Audit Note"),
            ],
            audit.get("irregular_bill_records") or [],
            money_keys={"total_amount_payable", "amount_paid", "outstanding_balance"},
            banner_note=scope_note,
        )

    if include_all or sec in ("month-grid", "grid"):
        grid_cols: list[tuple[str, str]] = [
            ("consumer_account_no", "Consumer A/C No."),
            ("billing_regularity", "Class (Reg/Irreg)"),
            ("toll_plaza_id", "Plaza"),
            ("bill_type", "Type"),
            ("location", "Location"),
            ("months_billed", "Billed Mo"),
            ("months_paid", "Paid Mo"),
            ("months_unpaid", "Unpaid Mo"),
            ("months_negative", "Neg Mo"),
            ("months_gen_pending", "Gen Pend Mo"),
            ("total_billed_amount", "Total Billed (₹)"),
            ("total_outstanding_amount", "Pending (₹)"),
        ] + [(f"mo_{m}", m) for m in active_months]

        flat_grid_rows: list[dict[str, Any]] = []
        for g in audit.get("consumer_grid") or []:
            row_dict = {k: v for k, v in g.items() if k != "month_statuses"}
            m_map = g.get("month_statuses") or {}
            for m in active_months:
                cell_info = m_map.get(m) or {}
                st_code = cell_info.get("status") or "GEN_PENDING"
                if st_code == "GEN_PENDING":
                    row_dict[f"mo_{m}"] = "NO BILL"
                elif st_code == "NEGATIVE":
                    row_dict[f"mo_{m}"] = f"NEG ({cell_info.get('billed', 0):,.0f})"
                elif st_code == "UNPAID":
                    row_dict[f"mo_{m}"] = f"UNPAID ({cell_info.get('pending', 0):,.0f})"
                elif st_code == "PARTIAL":
                    row_dict[f"mo_{m}"] = f"PARTIAL ({cell_info.get('pending', 0):,.0f})"
                else:
                    row_dict[f"mo_{m}"] = "PAID"
            flat_grid_rows.append(row_dict)

        _write_audit_sheet(
            wb,
            "6_Whole_Month_Grid",
            "Consumer × Month Whole-Month Billing & Payment Status Matrix",
            grid_cols,
            flat_grid_rows,
            money_keys={"total_billed_amount", "total_outstanding_amount"},
            count_keys={"months_billed", "months_paid", "months_unpaid", "months_negative", "months_gen_pending"},
            banner_note=scope_note,
        )

    if include_all or sec in ("classification", "roster"):
        _write_audit_sheet(
            wb,
            "7_Classification_60",
            "Consumer Regular vs Irregular Master Classification (60 Accounts)",
            [
                ("consumer_account_no", "Consumer A/C No."),
                ("billing_regularity", "Classification"),
                ("toll_plaza_id", "Plaza"),
                ("bill_type", "Type"),
                ("consumer_scope", "Scope"),
                ("asset_code", "Asset Code"),
                ("location", "Location"),
                ("months_billed", "Months Billed"),
                ("months_paid", "Paid Mo"),
                ("months_unpaid", "Unpaid Mo"),
                ("months_negative", "Neg Bills"),
                ("last_billed_month", "Last Billed"),
                ("regularity_reason", "Audit Reason"),
            ],
            audit.get("classification_list") or [],
            count_keys={"months_billed", "months_paid", "months_unpaid", "months_negative"},
            banner_note=scope_note,
        )

    if default_ws is not None and len(wb.sheetnames) > 1:
        wb.remove(default_ws)

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    safe_mo = _safe_filename(mo, "ALL")
    safe_sec = _safe_filename(sec, "ALL")
    xl_name = (
        f"SRTPL_Regular_Irregular_Audit_{safe_mo}.xlsx"
        if include_all
        else f"SRTPL_RegIrreg_{safe_sec}_{safe_mo}.xlsx"
    )
    return Response(
        content=out.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{xl_name}"'},
    )
