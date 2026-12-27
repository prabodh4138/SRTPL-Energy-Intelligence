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
    bill_month: str = "ALL",
    toll_plaza: str = "ALL",
    bill_type: str = "ALL",
    include_partial: bool = False,
    format: str = "json",
):
    """Returns consumer-number-wise & month-wise bills already generated where payment is pending (UNPAID or PARTIAL)."""
    rows = get_billed_unpaid_consumers(
        bill_month=bill_month,
        toll_plaza=toll_plaza,
        bill_type=bill_type,
        include_partial=include_partial,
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
