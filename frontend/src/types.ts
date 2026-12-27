export interface DashboardKPIs {
  total_bills_found: number;
  held_for_review: number;
  verified_posted: number;
  duplicates_rejected: number;
  total_bill_amount: number;
  total_paid_amount: number;
  total_outstanding: number;
}

export interface PlazaSummary {
  plaza_id: string;
  bill_count: number;
  total_amount: number;
  total_kwh: number;
}

export interface TrendData {
  month: string;
  eb_units: number;
  dg_units: number;
  solar_units: number;
  billed_amount: number;
}

export interface CandidateResult {
  file: string;
  kind: string;
  consumer: string;
  month: string;
  detail: string;
  amount: number;
  result: 'VERIFIED' | 'REVIEW' | 'FAILED' | 'EXTRACTED' | 'DUPLICATE_REJECTED' | 'BLOCKED_NON_MASTER';
  payload: Record<string, any>;
  identifier?: string;
  candidate_id?: string;
  item_kind?: 'BILL' | 'RECEIPT';
  is_receipt?: boolean;
}

export interface OfficialBill {
  bill_number: string;
  consumer_account_no: string;
  bill_month: string;
  toll_plaza_id?: string;
  bill_type?: string;
  due_date?: string;
  bill_issue_date?: string;
  bill_basis?: string;
  rebate_date?: string;
  prompt_rebate?: number;
  rebate_status?: string;
  rebate_availed?: number;
  rebate_loss?: number;
  rebate_remarks?: string;
  company_profit_rs?: number;
  company_loss_rs?: number;
  financial_impact?: string;
  total_amount_payable: number;
  amount_paid?: number;
  outstanding_balance?: number;
  verification_status?: string;
  created_at?: string;
  source_filename?: string;
}

export interface ReviewQueueItem {
  candidate_id: string;
  item_kind?: 'BILL' | 'RECEIPT';
  bill_number: string;
  receipt_no?: string;
  consumer_account_no: string;
  bill_month: string;
  bill_basis: string;
  amount: number;
  exception_reason: string;
  hold_reason_code: string;
  status: string;
  toll_plaza_id?: string;
  bill_type?: string;
  consumer_scope?: string;
  units?: number;
  source_filename?: string;
  raw_payload?: Record<string, any>;
  [key: string]: any;
}

export interface ReceiptItem {
  receipt_no: string;
  consumer_no?: string;
  account_no: string;
  consumer_name?: string;
  payment_type?: string;
  payment_mode?: string;
  amount_paid: number;
  collections_date?: string;
  bill_month: string;
  category?: string;
  office_name?: string;
  transaction_id?: string;
  transaction_ref?: string;
  source_pdf?: string;
}

export interface MergedReconciliationItem {
  consumer_account_no: string;
  bill_month: string;
  bill_number?: string;
  toll_plaza_id?: string;
  bill_type?: string;
  consumer_scope?: string;
  meter_sl_no?: string;
  bill_issue_date?: string;
  due_date?: string;
  rebate_date?: string;
  prompt_rebate?: number;
  rebate_status?: string;
  rebate_availed?: number;
  rebate_loss?: number;
  rebate_remarks?: string;
  company_profit_rs?: number;
  company_loss_rs?: number;
  financial_impact?: string;
  total_amount_payable: number;
  net_payable_amount_before_rbt_dt_rs?: number;
  net_payable_amount_after_rbt_dt_rs?: number;
  meter_rent?: number;
  customer_service_charge?: number;
  receipt_no?: string;
  payment_type?: string;
  collections_date?: string;
  amount_paid: number;
  office_name?: string;
  category?: string;
  outstanding_balance: number;
  payment_status: 'PAID' | 'PARTIAL' | 'UNPAID';
}

export interface EquipmentReading {
  id: string;
  meter_code: string;
  plaza: string;
  date: string;
  prev_kwh?: number;
  curr_kwh?: number;
  diff_kwh?: number;
  pf?: number;
  status: string;
  [key: string]: any;
}


export interface MonthWiseClearanceSummary {
  bill_month: string;
  total_master_accounts: number;
  bills_generated: number;
  bills_unbilled: number;
  generation_pct: number;
  payment_done: number;
  bills_pending: number;
  total_billed_amount: number;
  total_paid_amount: number;
  total_outstanding_balance: number;
  company_profit_rs: number;
  company_loss_rs: number;
  clearance_rate_pct: number;
  collection_rate_pct: number;
  standalone_receipts_count: number;
}

export interface UnbilledConsumerAccount {
  consumer_account_no: string;
  toll_plaza_id: string;
  bill_type: string;
  asset_code?: string;
  sanctioned_load_kw?: number;
  location?: string;
  consumer_scope?: string;
  bill_month: string;
  billing_status: string;
}

export interface Consumer60MonthlySummary {
  bill_month: string;
  target_consumers: number;
  billed_total_consumers: number;
  billed_and_paid_count: number;
  billed_payment_pending_count: number;
  billed_partial_count: number;
  bill_generation_pending_count: number;
  extra_non_master_bills_count: number;
  total_billed_amount: number;
  total_paid_amount: number;
  total_outstanding_amount: number;
  generation_pct: number;
  clearance_pct: number;
}

export interface Consumer60BilledItem {
  consumer_account_no: string;
  bill_month: string;
  bill_number: string;
  receipt_no: string;
  toll_plaza_id: string;
  bill_type: string;
  consumer_scope: string;
  asset_code: string;
  location: string;
  division_name: string;
  bill_issue_date?: string;
  due_date?: string;
  rebate_date?: string;
  collections_date?: string;
  payment_type?: string;
  total_amount_payable: number;
  amount_paid: number;
  outstanding_balance: number;
  payment_status: 'PAID' | 'PARTIAL' | 'UNPAID' | string;
}

export interface Consumer60MatrixItem {
  consumer_account_no: string;
  bill_month: string;
  toll_plaza_id: string;
  bill_type: string;
  consumer_scope: string;
  asset_code: string;
  location: string;
  division_name: string;
  sanctioned_load_kw: number;
  bill_number: string;
  receipt_no: string;
  total_amount_payable: number;
  amount_paid: number;
  outstanding_balance: number;
  pending_months_count?: number;
  total_active_months?: number;
  months_billed_count?: number;
  months_paid_count?: number;
  months_unpaid_count?: number;
  months_partial_count?: number;
  months_gen_pending_count?: number;
  audit_status: string;
}

export interface NonMasterDeleteItem {
  source_table: string;
  record_key: string;
  key_column?: string | null;
}

export interface NonMasterRecordItem {
  source_table: string;
  key_column: string;
  record_key: string;
  document_no: string;
  consumer_account_no: string;
  bill_month: string;
  amount: number;
  source_filename: string;
  created_at: string;
  reason: string;
}

export interface Consumer60AuditResponse {
  status: string;
  master_total: number;
  filtered_master_total: number;
  selected_month: string;
  matrix_month: string;
  latest_month?: string;
  available_months: string[];
  monthly_summary: Consumer60MonthlySummary[];
  billed_payment_not_done: Consumer60BilledItem[];
  bill_generation_pending: Consumer60MatrixItem[];
  billed_and_paid: Consumer60BilledItem[];
  billed_partial: Consumer60BilledItem[];
  consumer_60_matrix: Consumer60MatrixItem[];
  non_master_records: NonMasterRecordItem[];
  kpis: {
    master_total: number;
    filtered_master_total: number;
    active_months_count?: number;
    billed_and_paid_count: number;
    billed_payment_not_done_count: number;
    bill_generation_pending_count: number;
    billed_partial_count: number;
    non_master_count: number;
    active_month_paid_count: number;
    active_month_unpaid_count: number;
    active_month_gen_pending_count: number;
    total_billed_amount: number;
    total_paid_amount: number;
    total_pending_amount: number;
  };
}

export interface ManualEntryLookupsResponse {
  consumers: Array<{
    consumer_account_no: string;
    toll_plaza_id: string;
    bill_type: string;
    consumer_scope?: string;
    asset_code?: string;
    location?: string;
    division_name?: string;
    sanctioned_load_kw?: number;
  }>;
  consumer_profiles: Record<string, Record<string, any>>;
  unpaid_bills: Consumer60BilledItem[];
  existing_bills_index?: Array<{
    bill_number: string;
    consumer_account_no: string;
    bill_month: string;
    total_amount_payable: number;
    verification_status: string;
    source_filename: string;
  }>;
  existing_receipts_index?: Array<{
    receipt_no: string;
    consumer_no: string;
    bill_month: string;
    amount_paid: number;
    payment_type: string;
    source_pdf: string;
  }>;
  held_drafts_index?: ReviewQueueItem[];
  dropdowns: {
    bill_months: string[];
    bill_basis: string[];
    toll_plazas: string[];
    bill_types: string[];
    consumer_scopes: string[];
    tariff_categories: string[];
    tariff_types: string[];
    divisions: string[];
    sub_divisions: string[];
    sections: string[];
    contract_demands: string[];
    bill_days_options: string[];
    meter_numbers: string[];
    verification_statuses: string[];
    payment_types: string[];
    receipt_categories: string[];
    consumer_names: string[];
    receipt_sources: string[];
  };
}

export interface MonthlyWholeStatusItem {
  bill_month: string;
  regular_target: number;
  regular_billed: number;
  regular_paid: number;
  regular_unpaid: number;
  regular_partial: number;
  regular_gen_pending: number;
  regular_billed_amount: number;
  regular_paid_amount: number;
  regular_outstanding_amount: number;
  regular_clearance_pct: number;
  irregular_target: number;
  irregular_billed: number;
  irregular_paid: number;
  irregular_unpaid: number;
  irregular_negative_count: number;
  irregular_gen_pending: number;
  irregular_billed_amount: number;
  irregular_paid_amount: number;
  irregular_outstanding_amount: number;
  whole_month_status: string;
  whole_month_note: string;
}

export interface ConsumerGridMonthCell {
  status: 'PAID' | 'UNPAID' | 'PARTIAL' | 'NEGATIVE' | 'GEN_PENDING' | string;
  bill_number: string;
  billed: number;
  paid: number;
  pending: number;
}

export interface RegularIrregularConsumerSummary {
  consumer_account_no: string;
  toll_plaza_id: string;
  bill_type: string;
  consumer_scope: string;
  asset_code: string;
  location: string;
  division_name: string;
  sanctioned_load_kw: number;
  billing_regularity: 'REGULAR' | 'IRREGULAR' | string;
  regularity_reason: string;
  months_billed: number;
  months_paid: number;
  months_unpaid: number;
  months_partial: number;
  months_negative: number;
  months_gen_pending: number;
  total_active_months: number;
  last_billed_month: string;
  total_billed_amount: number;
  total_paid_amount: number;
  total_outstanding_amount: number;
  irregular_diagnosis?: string;
  month_statuses?: Record<string, ConsumerGridMonthCell>;
}

export interface RegularIrregularAuditResponse {
  status: string;
  selected_month: string;
  latest_month: string;
  regularity_filter: string;
  available_months: string[];
  active_months: string[];
  monthly_whole_status: MonthlyWholeStatusItem[];
  regular_pay_pending: any[];
  regular_gen_pending: any[];
  regular_paid: any[];
  irregular_consumers_summary: RegularIrregularConsumerSummary[];
  irregular_bill_records: any[];
  consumer_grid: RegularIrregularConsumerSummary[];
  classification_list: RegularIrregularConsumerSummary[];
  kpis: {
    total_master: number;
    regular_count: number;
    irregular_count: number;
    active_months_count: number;
    cleared_regular_months_count: number;
    regular_paid_count: number;
    regular_pay_pending_count: number;
    regular_gen_pending_count: number;
    regular_pending_amount: number;
    regular_billed_amount: number;
    regular_paid_amount: number;
    irregular_billed_rows_count: number;
    irregular_negative_bills_count: number;
    irregular_unpaid_count: number;
    irregular_dormant_consumers_count: number;
    irregular_billed_amount: number;
  };
}
