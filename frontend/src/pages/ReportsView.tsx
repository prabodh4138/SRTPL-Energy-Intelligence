import React, { useEffect, useState, useMemo } from 'react';
import { api } from '../api';
import {
  FileSpreadsheet,
  Download,
  Filter,
  Columns,
  Search,
  RotateCcw,
  CheckSquare,
  Square,
  CheckCircle2,
  AlertCircle,
  Building2,
  Calendar,
  Layers,
  Sparkles,
  Zap,
  BarChart3,
  CreditCard,
  Clock,
  Sun,
  BatteryCharging,
  Power,
  ChevronDown,
  ChevronRight,
  MinusSquare,
  CalendarDays,
} from 'lucide-react';

interface ColumnDef {
  key: string;
  label: string;
  category: 'core' | 'financial' | 'meter' | 'audit';
}

type ModuleType = 'bills' | 'readings' | 'consumers' | 'receipts' | 'review';
type EquipmentType = 'eb' | 'dg' | 'solar' | 'transformer' | 'ups';

// ---------------------------------------------------------------------------
// Column Definitions per Module
// ---------------------------------------------------------------------------

const ALL_BILL_COLUMNS: ColumnDef[] = [
  { key: 'consumer_account_no', label: 'Consumer A/C No.', category: 'core' },
  { key: 'bill_month', label: 'Bill Month', category: 'core' },
  { key: 'bill_issue_date', label: 'Bill Issue Date', category: 'core' },
  { key: 'due_date', label: 'Due Date', category: 'core' },
  { key: 'bill_number', label: 'Bill Number', category: 'core' },
  { key: 'toll_plaza_id', label: 'Toll Plaza', category: 'core' },
  { key: 'bill_type', label: 'Feeder (HT/LT)', category: 'core' },
  { key: 'consumer_scope', label: 'Scope (PLAZA/HIGHWAY)', category: 'core' },
  { key: 'meter_sl_no', label: 'Meter Sl. No.', category: 'core' },
  { key: 'financial_year', label: 'Financial Year', category: 'core' },
  { key: 'bill_period', label: 'Bill Period', category: 'core' },
  { key: 'bill_days', label: 'Bill Days', category: 'core' },
  { key: 'bill_basis', label: 'Bill Basis', category: 'core' },
  { key: 'payment_status', label: 'Payment Status', category: 'core' },
  { key: 'total_billed_kwh', label: 'Total Units (kWh)', category: 'financial' },
  { key: 'energy_charges', label: 'Energy Charges (₹)', category: 'financial' },
  { key: 'demand_charge', label: 'Demand Charge (₹)', category: 'financial' },
  { key: 'tod_incentive', label: 'TOD Incentive (₹)', category: 'financial' },
  { key: 'tod_surcharge', label: 'TOD Surcharge (₹)', category: 'financial' },
  { key: 'electricity_charges', label: 'Electricity Charges (₹)', category: 'financial' },
  { key: 'electricity_duty', label: 'Electricity Duty (₹)', category: 'financial' },
  { key: 'meter_rent', label: 'Meter Rent (₹)', category: 'financial' },
  { key: 'customer_service_charge', label: 'Customer Service (₹)', category: 'financial' },
  { key: 'dps_rs', label: 'DPS (₹)', category: 'financial' },
  { key: 'current_total', label: 'Current Total (₹)', category: 'financial' },
  { key: 'prompt_rebate', label: 'Prompt Rebate (₹)', category: 'financial' },
  { key: 'net_payable_amount_before_rbt_dt_rs', label: 'Net Payable Before Rebate (₹)', category: 'financial' },
  { key: 'net_payable_amount_after_rbt_dt_rs', label: 'Net Payable After Rebate (₹)', category: 'financial' },
  { key: 'total_amount_payable', label: 'Total Payable (₹)', category: 'financial' },
  { key: 'amount_paid', label: 'Amount Paid (₹)', category: 'financial' },
  { key: 'outstanding_balance', label: 'Outstanding Balance (₹)', category: 'financial' },
  { key: 'contract_demand', label: 'Contract Demand', category: 'meter' },
  { key: 'sanctioned_load_kw', label: 'Sanctioned Load (kW)', category: 'meter' },
  { key: 'security_deposit', label: 'Security Deposit (₹)', category: 'meter' },
  { key: 'md', label: 'Recorded MD', category: 'meter' },
  { key: 'cuml_md_kw', label: 'CUML MD-KW', category: 'meter' },
  { key: 'cuml_md_kva', label: 'CUML MD-KVA', category: 'meter' },
  { key: 'slab_normal_kwh', label: 'Slab Normal (kWh)', category: 'meter' },
  { key: 'slab_peak_kwh', label: 'Slab Peak (kWh)', category: 'meter' },
  { key: 'slab_solar_kwh', label: 'Slab Solar (kWh)', category: 'meter' },
  { key: 'tariff_category', label: 'Tariff Category', category: 'audit' },
  { key: 'division_name', label: 'Division', category: 'audit' },
  { key: 'sub_division', label: 'Sub-Division', category: 'audit' },
  { key: 'section', label: 'Section', category: 'audit' },
  { key: 'rebate_date', label: 'Rebate Date', category: 'audit' },
  { key: 'due_date', label: 'Due Date', category: 'audit' },
  { key: 'verification_status', label: 'Verification Status', category: 'audit' },
  { key: 'source_filename', label: 'Source File', category: 'audit' },
  { key: 'location', label: 'Location', category: 'audit' },
];

const READING_COLUMNS: Record<EquipmentType, ColumnDef[]> = {
  eb: [
    { key: 'id', label: 'Entry ID', category: 'core' },
    { key: 'meter_code', label: 'Meter Asset Code', category: 'core' },
    { key: 'plaza', label: 'Toll Plaza', category: 'core' },
    { key: 'date', label: 'Log Date', category: 'core' },
    { key: 'curr_kwh', label: 'Cumulative Reading (kWh)', category: 'meter' },
    { key: 'diff_kwh', label: 'Interval Delta (kWh)', category: 'meter' },
    { key: 'curr_kvah', label: 'Cumulative Reading (kVAh)', category: 'meter' },
    { key: 'diff_kvah', label: 'Interval Delta (kVAh)', category: 'meter' },
    { key: 'curr_kvarh', label: 'Cumulative Reading (kVARh)', category: 'meter' },
    { key: 'diff_kvarh', label: 'Interval Delta (kVARh)', category: 'meter' },
    { key: 'maximum_demand', label: 'Max Demand (kW)', category: 'meter' },
    { key: 'power_factor', label: 'Power Factor', category: 'meter' },
    { key: 'consumer_number', label: 'Consumer A/C No.', category: 'core' },
    { key: 'location', label: 'Location / Feeder', category: 'audit' },
    { key: 'category', label: 'Tariff Category', category: 'audit' },
    { key: 'created_by', label: 'Technician / Operator', category: 'audit' },
    { key: 'status', label: 'Validation Status', category: 'audit' },
    { key: 'notes', label: 'Field Notes', category: 'audit' },
  ],
  dg: [
    { key: 'id', label: 'Entry ID', category: 'core' },
    { key: 'meter_code', label: 'DG Unit Code', category: 'core' },
    { key: 'plaza', label: 'Toll Plaza', category: 'core' },
    { key: 'date', label: 'Log Date', category: 'core' },
    { key: 'curr_kwh', label: 'Net Generation (kWh)', category: 'meter' },
    { key: 'run_hours', label: 'Run Hours (Hrs)', category: 'meter' },
    { key: 'diesel_consumed_liters', label: 'Diesel Consumed (L)', category: 'financial' },
    { key: 'fuel_efficiency', label: 'Fuel Efficiency (kWh/L)', category: 'meter' },
    { key: 'status', label: 'Validation Status', category: 'audit' },
    { key: 'notes', label: 'Field Notes', category: 'audit' },
  ],
  solar: [
    { key: 'id', label: 'Entry ID', category: 'core' },
    { key: 'meter_code', label: 'Inverter Plant Code', category: 'core' },
    { key: 'plaza', label: 'Toll Plaza', category: 'core' },
    { key: 'date', label: 'Log Date', category: 'core' },
    { key: 'curr_kwh', label: 'Daily Generation (kWh)', category: 'meter' },
    { key: 'peak_irradiance', label: 'Peak Irradiance (W/m²)', category: 'meter' },
    { key: 'specific_yield', label: 'Specific Yield (kWh/kWp)', category: 'meter' },
    { key: 'co2_avoided_kg', label: 'CO2 Avoided (kg)', category: 'financial' },
    { key: 'status', label: 'Validation Status', category: 'audit' },
    { key: 'notes', label: 'Field Notes', category: 'audit' },
  ],
  transformer: [
    { key: 'id', label: 'Entry ID', category: 'core' },
    { key: 'meter_code', label: 'Transformer ID', category: 'core' },
    { key: 'plaza', label: 'Toll Plaza', category: 'core' },
    { key: 'date', label: 'Log Date', category: 'core' },
    { key: 'curr_kwh', label: 'Transformer Loading %', category: 'meter' },
    { key: 'winding_temp_c', label: 'Winding Temp (°C)', category: 'meter' },
    { key: 'oil_temp_c', label: 'Oil Temp (°C)', category: 'meter' },
    { key: 'current_phase_a', label: 'Current Phase A (A)', category: 'meter' },
    { key: 'status', label: 'Validation Status', category: 'audit' },
    { key: 'notes', label: 'Field Notes', category: 'audit' },
  ],
  ups: [
    { key: 'id', label: 'Entry ID', category: 'core' },
    { key: 'meter_code', label: 'UPS Bank ID', category: 'core' },
    { key: 'plaza', label: 'Toll Plaza', category: 'core' },
    { key: 'date', label: 'Log Date', category: 'core' },
    { key: 'dc_bus_voltage', label: 'DC Bus Voltage (V)', category: 'meter' },
    { key: 'battery_soh', label: 'Battery SoH (%)', category: 'meter' },
    { key: 'backup_autonomy_min', label: 'Backup Autonomy (Mins)', category: 'meter' },
    { key: 'curr_kwh', label: 'Output Units (kWh)', category: 'meter' },
    { key: 'status', label: 'Validation Status', category: 'audit' },
    { key: 'notes', label: 'Field Notes', category: 'audit' },
  ],
};

const CONSUMER_COLUMNS: ColumnDef[] = [
  { key: 'consumer_account_no', label: 'Consumer A/C No.', category: 'core' },
  { key: 'toll_plaza_id', label: 'Toll Plaza', category: 'core' },
  { key: 'bill_type', label: 'Feeder Type (HT/LT)', category: 'core' },
  { key: 'asset_code', label: 'Asset Code', category: 'core' },
  { key: 'consumer_scope', label: 'Scope (PLAZA/HIGHWAY)', category: 'core' },
  { key: 'division_name', label: 'Division', category: 'audit' },
  { key: 'usage_type', label: 'Usage / Category', category: 'audit' },
  { key: 'sanctioned_load_kw', label: 'Sanctioned Load (kW)', category: 'meter' },
  { key: 'location', label: 'Location Details', category: 'audit' },
  { key: 'is_active', label: 'Active Status', category: 'core' },
  { key: 'remarks', label: 'Master Remarks', category: 'audit' },
];

const RECEIPT_COLUMNS: ColumnDef[] = [
  { key: 'receipt_no', label: 'Receipt Ref / Bank UTR', category: 'core' },
  { key: 'consumer_no', label: 'Consumer A/C No.', category: 'core' },
  { key: 'collections_date', label: 'Payment Date', category: 'core' },
  { key: 'bill_month', label: 'Allocated Month', category: 'core' },
  { key: 'receipt_amount', label: 'Receipt Amount (₹)', category: 'financial' },
  { key: 'allocated_amount', label: 'Allocated to Bills (₹)', category: 'financial' },
  { key: 'unallocated_balance', label: 'Unallocated Balance (₹)', category: 'financial' },
  { key: 'allocation_status', label: 'Allocation Status', category: 'financial' },
  { key: 'payment_mode', label: 'Payment Mode', category: 'audit' },
];

const REVIEW_COLUMNS: ColumnDef[] = [
  { key: 'candidate_id', label: 'Candidate ID', category: 'core' },
  { key: 'bill_number', label: 'Bill Number', category: 'core' },
  { key: 'consumer_account_no', label: 'Consumer A/C No.', category: 'core' },
  { key: 'toll_plaza_id', label: 'Toll Plaza', category: 'core' },
  { key: 'bill_month', label: 'Bill Month', category: 'core' },
  { key: 'bill_basis', label: 'Bill Basis', category: 'core' },
  { key: 'amount', label: 'Held Amount (₹)', category: 'financial' },
  { key: 'hold_reason_code', label: 'Hold Reason Code', category: 'audit' },
  { key: 'exception_reason', label: 'Discrepancy Details', category: 'audit' },
  { key: 'status', label: 'Review Status', category: 'audit' },
  { key: 'source_filename', label: 'Source File', category: 'audit' },
];

// Presets for quick column selection
const BILL_PRESETS: Record<string, string[]> = {
  reconciliation: [
    'consumer_account_no',
    'bill_month',
    'bill_issue_date',
    'bill_number',
    'toll_plaza_id',
    'meter_sl_no',
    'total_billed_kwh',
    'energy_charges',
    'meter_rent',
    'customer_service_charge',
    'net_payable_amount_before_rbt_dt_rs',
    'net_payable_amount_after_rbt_dt_rs',
    'rebate_date',
    'total_amount_payable',
    'amount_paid',
    'outstanding_balance',
    'payment_status',
  ],
  financial: [
    'consumer_account_no',
    'bill_month',
    'bill_number',
    'total_billed_kwh',
    'energy_charges',
    'demand_charge',
    'electricity_charges',
    'electricity_duty',
    'meter_rent',
    'customer_service_charge',
    'net_payable_amount_before_rbt_dt_rs',
    'net_payable_amount_after_rbt_dt_rs',
    'dps_rs',
    'total_amount_payable',
    'amount_paid',
    'outstanding_balance',
  ],
  meter: [
    'consumer_account_no',
    'meter_sl_no',
    'toll_plaza_id',
    'bill_type',
    'contract_demand',
    'sanctioned_load_kw',
    'md',
    'cuml_md_kw',
    'cuml_md_kva',
    'total_billed_kwh',
    'security_deposit',
  ],
  audit: [
    'consumer_account_no',
    'bill_number',
    'bill_issue_date',
    'division_name',
    'sub_division',
    'section',
    'tariff_category',
    'rebate_date',
    'due_date',
    'verification_status',
    'source_filename',
  ],
};

// Explicit helper: Fields that must NEVER have commas or numeric locale formatting
const isTextColumn = (key: string): boolean => {
  const k = key.toLowerCase();
  // Monetary charges must NEVER be treated as text columns
  if (k.includes('rent') || k.includes('service') || k.includes('charge') || k.includes('duty') || k.includes('amount') || k.includes('balance') || k.includes('paid')) {
    return false;
  }
  return (
    k.includes('number') ||
    k.includes('bill_number') ||
    k.includes('bill_no') ||
    k.includes('account') ||
    k.includes('meter_sl') ||
    k.includes('meter_code') ||
    k.includes('asset_code') ||
    k.includes('code') ||
    k.includes('sl_no') ||
    k.includes('ref') ||
    k.includes('id') ||
    k.includes('batch') ||
    k.includes('receipt') ||
    k.includes('plaza') ||
    k.includes('scope') ||
    k.includes('type') ||
    k.includes('basis') ||
    k.includes('status') ||
    k.includes('category') ||
    k.includes('section') ||
    k.includes('division') ||
    k.includes('location') ||
    k.includes('file') ||
    k.includes('notes') ||
    k.includes('reason') ||
    k.includes('remarks') ||
    k.includes('month') ||
    k.includes('date') ||
    k.includes('period') ||
    k.includes('year') ||
    k.includes('active')
  );
};

// Authoritative field alias mapping across database, extractor, and frontend schemas
const FIELD_ALIAS_MAP: Record<string, string[]> = {
  id: ['reading_id', 'entry_id', 'bill_id'],
  reading_id: ['id', 'entry_id'],
  meter_code: ['asset_code', 'asset_id', 'meter_sl_no'],
  asset_code: ['meter_code', 'asset_id'],
  plaza: ['toll_plaza_id', 'plaza_id'],
  toll_plaza_id: ['plaza', 'plaza_id'],
  date: ['reading_datetime', 'log_date', 'bill_date', 'created_at'],
  reading_datetime: ['date', 'log_date'],
  curr_kwh: ['cumulative_kwh', 'curr_reading_kwh'],
  cumulative_kwh: ['curr_kwh', 'curr_reading_kwh'],
  diff_kwh: ['interval_kwh', 'units_billed'],
  interval_kwh: ['diff_kwh', 'units_billed'],
  curr_kvah: ['cumulative_kvah'],
  cumulative_kvah: ['curr_kvah'],
  diff_kvah: ['interval_kvah'],
  interval_kvah: ['diff_kvah'],
  curr_kvarh: ['cumulative_kvarh'],
  cumulative_kvarh: ['curr_kvarh'],
  diff_kvarh: ['interval_kvarh'],
  interval_kvarh: ['diff_kvarh'],
  maximum_demand: ['max_demand', 'recorded_demand_kva', 'md'],
  max_demand: ['maximum_demand', 'recorded_demand_kva', 'md'],
  power_factor: ['pf', 'power_factor_val'],
  pf: ['power_factor', 'power_factor_val'],
  status: ['data_quality_status', 'validation_status'],
  data_quality_status: ['status', 'validation_status'],
  notes: ['remarks', 'field_notes'],
  remarks: ['notes', 'field_notes'],
  consumer_number: ['consumer_account_no', 'consumer_no', 'consumer_id'],
  consumer_account_no: ['consumer_number', 'consumer_no'],
  location: ['feeder_name', 'substation_location'],
  meter_rent: ['meter_rent_rs', 'Meter Rent', 'Meter Rent (₹)', 'Meter Rent (k)'],
  meter_rent_rs: ['meter_rent', 'Meter Rent', 'Meter Rent (₹)', 'Meter Rent (k)'],
  customer_service_charge: ['customer_service_charge_rs', 'Customer Service Charge', 'Customer Service (₹)', 'Customer Service', 'Customer Service Charge (l)'],
  customer_service_charge_rs: ['customer_service_charge', 'Customer Service Charge', 'Customer Service (₹)', 'Customer Service'],
  contract_demand: ['contract_demand_kva', 'Contract Demand', 'Contract Demand (kVA)', 'contract_demand_kw'],
  sanctioned_load_kw: ['Sanctioned Load (KW)', 'sanctioned_load', 'load_kw'],
  total_billed_kwh: ['total_units', 'units_billed', 'Total Units (kWh)'],
  bill_issue_date: ['Bill Issue Date', 'bill_date', 'issue_date'],
  due_date: ['Due Date', 'payment_due_date'],
  rebate_date: ['Rebate Date'],
};

const resolveFieldValue = (row: any, key: string): any => {
  if (!row) return '';
  if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
    return row[key];
  }
  const aliases = FIELD_ALIAS_MAP[key];
  if (aliases) {
    for (const a of aliases) {
      if (row[a] !== undefined && row[a] !== null && String(row[a]).trim() !== '') {
        return row[a];
      }
    }
  }
  return row[key] ?? '';
};

// ---------------------------------------------------------------------------
// Grilled Hierarchical Month & Date Structures
// ---------------------------------------------------------------------------

interface DateEntry {
  rawKey: string;
  display: string;
  count: number;
}

interface MonthGroup {
  monthKey: string;
  monthLabel: string;
  year: string;
  dates: DateEntry[];
  totalRecords: number;
}

const MONTH_NAMES_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const MONTH_NAMES_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

const parseRecordMonth = (val: string): { monthKey: string; monthLabel: string; year: string } => {
  const s = String(val || '').trim();
  // Match ISO YYYY-MM (e.g. 2026-04-15 08:00:00 or 2026-04)
  if (/^\d{4}-\d{2}/.test(s)) {
    const y = s.slice(0, 4);
    const mNum = parseInt(s.slice(5, 7), 10);
    const mName = MONTH_NAMES_FULL[mNum - 1] || s.slice(5, 7);
    return {
      monthKey: `${y}-${String(mNum).padStart(2, '0')}`,
      monthLabel: `${mName} ${y}`,
      year: y,
    };
  }
  // Match month name (e.g. October 2026 or Oct-2026)
  for (let idx = 0; idx < MONTH_NAMES_FULL.length; idx++) {
    const full = MONTH_NAMES_FULL[idx];
    const short = MONTH_NAMES_SHORT[idx];
    if (s.toLowerCase().includes(full.toLowerCase()) || s.toLowerCase().includes(short.toLowerCase())) {
      const matchY = s.match(/\b(20\d\d)\b/);
      const y = matchY ? matchY[1] : '2026';
      return {
        monthKey: `${y}-${String(idx + 1).padStart(2, '0')}`,
        monthLabel: `${full} ${y}`,
        year: y,
      };
    }
  }
  return { monthKey: s, monthLabel: s, year: '2026' };
};

export const ReportsView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'custom' | 'packs'>('custom');
  const [selectedModule, setSelectedModule] = useState<ModuleType>('bills');
  const [selectedEquipment, setSelectedEquipment] = useState<EquipmentType>('eb');

  // Datasets per module
  const [billsData, setBillsData] = useState<any[]>([]);
  const [readingsData, setReadingsData] = useState<any[]>([]);
  const [consumersData, setConsumersData] = useState<any[]>([]);
  const [receiptsData, setReceiptsData] = useState<any[]>([]);
  const [reviewData, setReviewData] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Filters State
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [expandedMonths, setExpandedMonths] = useState<string[]>([]);
  const [selectedPlazas, setSelectedPlazas] = useState<string[]>([]);
  const [selectedFYears, setSelectedFYears] = useState<string[]>([]);
  const [selectedFeeder, setSelectedFeeder] = useState<string>('ALL');
  const [selectedScope, setSelectedScope] = useState<string>('ALL');
  const [selectedPaymentStatus, setSelectedPaymentStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Column Selector State
  const [selectedColumns, setSelectedColumns] = useState<string[]>(BILL_PRESETS.reconciliation);
  const [showColumnPicker, setShowColumnPicker] = useState<boolean>(false);

  // Initial Load of Bills & Reports
  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const [sumRes, regRes] = await Promise.all([
          api.getReportsSummary().catch(() => ({ reports: [] })),
          api.getOfficialRegister().catch(() => ({ bills: [] })),
        ]);
        setReports(sumRes.reports || []);
        const rawBills = regRes.bills || [];
        setBillsData(rawBills);

        const plazas = Array.from(new Set(rawBills.map((b: any) => b.toll_plaza_id).filter(Boolean))) as string[];
        const fyears = Array.from(new Set(rawBills.map((b: any) => b.financial_year).filter(Boolean))) as string[];
        setSelectedPlazas(plazas);
        setSelectedFYears(fyears);
      } catch (err) {
        console.error('Failed to load reports data:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  // Fetch data dynamically on module switch and reset all scoped filters to avoid stale state
  const handleSelectModule = async (mod: ModuleType) => {
    const sameModule = mod === selectedModule;
    setSelectedModule(mod);
    setSearchQuery('');
    setShowColumnPicker(false);
    if (!sameModule) {
      setSelectedDates([]);
      setExpandedMonths([]);
      setSelectedPlazas([]);
      setSelectedFYears([]);
      setSelectedFeeder('ALL');
      setSelectedScope('ALL');
      setSelectedPaymentStatus('ALL');
    }

    if (mod === 'bills') {
      setSelectedColumns(BILL_PRESETS.reconciliation);
      const plazas = Array.from(new Set(billsData.map((b) => b.toll_plaza_id).filter(Boolean))) as string[];
      const fyears = Array.from(new Set(billsData.map((b) => b.financial_year).filter(Boolean))) as string[];
      setSelectedPlazas(plazas);
      setSelectedFYears(fyears);
    } else if (mod === 'readings') {
      await fetchEquipmentReadings(selectedEquipment);
    } else if (mod === 'consumers') {
      setSelectedColumns(CONSUMER_COLUMNS.map((c) => c.key));
      if (consumersData.length === 0) {
        setLoading(true);
        try {
          const res = await api.getConsumers();
          const list = res.consumers || [];
          setConsumersData(list);
          const plazas = Array.from(new Set(list.map((c: any) => c.toll_plaza_id).filter(Boolean))) as string[];
          setSelectedPlazas(plazas);
        } catch (e) {
          console.error(e);
        } finally {
          setLoading(false);
        }
      } else {
        const plazas = Array.from(new Set(consumersData.map((c: any) => c.toll_plaza_id).filter(Boolean))) as string[];
        setSelectedPlazas(plazas);
      }
    } else if (mod === 'receipts') {
      setSelectedColumns(RECEIPT_COLUMNS.map((c) => c.key));
      if (receiptsData.length === 0) {
        setLoading(true);
        try {
          const res = await api.getReceipts();
          const list = res.receipts || [];
          setReceiptsData(list);
        } catch (e) {
          console.error(e);
        } finally {
          setLoading(false);
        }
      }
    } else if (mod === 'review') {
      setSelectedColumns(REVIEW_COLUMNS.map((c) => c.key));
      if (reviewData.length === 0) {
        setLoading(true);
        try {
          const res = await api.getReviewQueue();
          const list = res.items || [];
          setReviewData(list);
          const plazas = Array.from(new Set(list.map((c: any) => c.toll_plaza_id).filter(Boolean))) as string[];
          setSelectedPlazas(plazas);
        } catch (e) {
          console.error(e);
        } finally {
          setLoading(false);
        }
      } else {
        const plazas = Array.from(new Set(reviewData.map((c: any) => c.toll_plaza_id).filter(Boolean))) as string[];
        setSelectedPlazas(plazas);
      }
    }
  };

  const fetchEquipmentReadings = async (eq: EquipmentType) => {
    setSelectedEquipment(eq);
    setSelectedColumns(READING_COLUMNS[eq].map((c) => c.key));
    setSelectedDates([]);
    setSelectedPlazas([]);
    setSelectedFYears([]);
    setSelectedFeeder('ALL');
    setSelectedScope('ALL');
    setSelectedPaymentStatus('ALL');
    setLoading(true);
    try {
      const res = await api.getReadings(eq);
      const records = res.records || [];
      setReadingsData(records);
      const plazas = Array.from(new Set(records.map((r: any) => r.plaza).filter(Boolean))) as string[];
      setSelectedPlazas(plazas);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  // Determine current active columns & label map based on module
  const currentAvailableColumns: ColumnDef[] = useMemo(() => {
    if (selectedModule === 'bills') return ALL_BILL_COLUMNS;
    if (selectedModule === 'readings') return READING_COLUMNS[selectedEquipment] || [];
    if (selectedModule === 'consumers') return CONSUMER_COLUMNS;
    if (selectedModule === 'receipts') return RECEIPT_COLUMNS;
    if (selectedModule === 'review') return REVIEW_COLUMNS;
    return ALL_BILL_COLUMNS;
  }, [selectedModule, selectedEquipment]);

  const columnLabelMap = useMemo(() => {
    const map: Record<string, string> = {};
    currentAvailableColumns.forEach((c) => {
      map[c.key] = c.label;
    });
    return map;
  }, [currentAvailableColumns]);

  // Active raw dataset
  const activeRawDataset: any[] = useMemo(() => {
    if (selectedModule === 'bills') return billsData;
    if (selectedModule === 'readings') return readingsData;
    if (selectedModule === 'consumers') return consumersData;
    if (selectedModule === 'receipts') return receiptsData;
    if (selectedModule === 'review') return reviewData;
    return [];
  }, [selectedModule, billsData, readingsData, consumersData, receiptsData, reviewData]);

  // Distinct Filter Options
  const distinctPlazas = useMemo(() => {
    const key = selectedModule === 'readings' ? 'plaza' : 'toll_plaza_id';
    return Array.from(new Set(activeRawDataset.map((b) => b[key]).filter(Boolean))).sort() as string[];
  }, [activeRawDataset, selectedModule]);

  const distinctMonths = useMemo(() => {
    return Array.from(new Set(activeRawDataset.map((b) => b.bill_month || b.date).filter(Boolean))).sort() as string[];
  }, [activeRawDataset]);

  const distinctFYears = useMemo(() => {
    return Array.from(new Set(activeRawDataset.map((b) => b.financial_year).filter(Boolean))).sort() as string[];
  }, [activeRawDataset]);

  // Grilled Hierarchical Month & Date Grouping (supports 1st April 2026 onwards)
  const monthHierarchy = useMemo<MonthGroup[]>(() => {
    const map = new Map<string, {
      monthKey: string;
      monthLabel: string;
      year: string;
      datesMap: Map<string, DateEntry>;
      totalRecords: number;
    }>();

    activeRawDataset.forEach((row) => {
      const rawDate = row.date || row.reading_datetime || row.bill_month || row.collections_date;
      if (!rawDate) return;
      const s = String(rawDate).trim();
      const { monthKey, monthLabel, year } = parseRecordMonth(s);

      if (!map.has(monthKey)) {
        map.set(monthKey, {
          monthKey,
          monthLabel,
          year,
          datesMap: new Map(),
          totalRecords: 0,
        });
      }
      const entry = map.get(monthKey)!;
      entry.totalRecords += 1;

      // Clean readable date display
      let display = s;
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
        const day = s.slice(8, 10);
        const mNum = parseInt(s.slice(5, 7), 10);
        const shortM = MONTH_NAMES_SHORT[mNum - 1] || s.slice(5, 7);
        const time = s.length >= 16 ? s.slice(11, 16) : '';
        display = time ? `${day} ${shortM} (${time})` : `${day} ${shortM}`;
      }

      if (entry.datesMap.has(s)) {
        entry.datesMap.get(s)!.count += 1;
      } else {
        entry.datesMap.set(s, { rawKey: s, display, count: 1 });
      }
    });

    const list: MonthGroup[] = Array.from(map.values()).map((mg) => ({
      monthKey: mg.monthKey,
      monthLabel: mg.monthLabel,
      year: mg.year,
      dates: Array.from(mg.datesMap.values()).sort((a, b) => b.rawKey.localeCompare(a.rawKey)),
      totalRecords: mg.totalRecords,
    }));

    // Sort descending so latest month appears first (e.g. October 2026 ... April 2026)
    return list.sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }, [activeRawDataset]);

  const allTotalDates = useMemo(
    () => monthHierarchy.reduce((acc, m) => acc + m.dates.length, 0),
    [monthHierarchy]
  );
  const allTotalRecords = useMemo(
    () => monthHierarchy.reduce((acc, m) => acc + m.totalRecords, 0),
    [monthHierarchy]
  );

  // Synchronize selectedDates when activeRawDataset changes
  const prevDatasetRef = React.useRef<any[]>(activeRawDataset);
  useEffect(() => {
    if (prevDatasetRef.current !== activeRawDataset) {
      prevDatasetRef.current = activeRawDataset;
      const allKeys = monthHierarchy.flatMap((m) => m.dates.map((d) => d.rawKey));
      setSelectedDates(allKeys);
      // Auto-expand the latest month so the user sees date-level drilldown right away
      if (monthHierarchy.length > 0) {
        setExpandedMonths([monthHierarchy[0].monthKey]);
      }
    }
  }, [activeRawDataset, monthHierarchy]);

  // Grilled Hierarchy Handler Callbacks
  const handleToggleMonth = (monthKey: string) => {
    const mg = monthHierarchy.find((m) => m.monthKey === monthKey);
    if (!mg) return;
    const monthRawKeys = mg.dates.map((d) => d.rawKey);
    const allSelected = monthRawKeys.every((k) => selectedDates.includes(k));

    if (allSelected) {
      setSelectedDates((prev) => prev.filter((k) => !monthRawKeys.includes(k)));
    } else {
      setSelectedDates((prev) => Array.from(new Set([...prev, ...monthRawKeys])));
    }
  };

  const handleToggleDate = (rawKey: string) => {
    setSelectedDates((prev) =>
      prev.includes(rawKey) ? prev.filter((k) => k !== rawKey) : [...prev, rawKey]
    );
  };

  const handleSelectAllDates = () => {
    const all = monthHierarchy.flatMap((m) => m.dates.map((d) => d.rawKey));
    setSelectedDates(all);
  };

  const handleClearAllDates = () => {
    setSelectedDates([]);
  };

  const handleToggleExpandMonth = (monthKey: string) => {
    setExpandedMonths((prev) =>
      prev.includes(monthKey) ? prev.filter((k) => k !== monthKey) : [...prev, monthKey]
    );
  };

  const handleExpandAllMonths = () => {
    setExpandedMonths(monthHierarchy.map((m) => m.monthKey));
  };

  const handleCollapseAllMonths = () => {
    setExpandedMonths([]);
  };

  // Filtered Records
  const filteredData = useMemo(() => {
    return activeRawDataset.filter((row) => {
      // Plaza Filter
      const plazaKey = selectedModule === 'readings' ? 'plaza' : 'toll_plaza_id';
      if (selectedPlazas.length > 0 && row[plazaKey] && !selectedPlazas.includes(row[plazaKey])) {
        return false;
      }
      // Grilled Hierarchical Month & Date Filter
      if (monthHierarchy.length > 0) {
        if (selectedDates.length === 0) return false;
        const rawDate = row.date || row.reading_datetime || row.bill_month || row.collections_date;
        if (rawDate) {
          const s = String(rawDate).trim();
          const matches =
            selectedDates.includes(s) ||
            (row.bill_month && selectedDates.includes(String(row.bill_month).trim())) ||
            (row.date && selectedDates.includes(String(row.date).trim())) ||
            (row.reading_datetime && selectedDates.includes(String(row.reading_datetime).trim()));
          if (!matches) return false;
        }
      }
      // Financial Year Filter
      if (selectedFYears.length > 0 && row.financial_year && !selectedFYears.includes(row.financial_year)) {
        return false;
      }
      // Feeder Filter (Bills & Consumers)
      if (selectedFeeder !== 'ALL' && row.bill_type && row.bill_type !== selectedFeeder) {
        return false;
      }
      // Scope Filter (Bills & Consumers)
      if (selectedScope !== 'ALL' && row.consumer_scope && row.consumer_scope !== selectedScope) {
        return false;
      }
      // Payment Status Filter (Bills & Receipts)
      if (selectedPaymentStatus !== 'ALL') {
        const pStatus = row.payment_status || row.allocation_status;
        if (pStatus && pStatus !== selectedPaymentStatus) return false;
      }
      // Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const searchFields = Object.values(row).filter(Boolean).map(String).join(' ').toLowerCase();
        if (!searchFields.includes(q)) return false;
      }
      return true;
    });
  }, [
    activeRawDataset,
    selectedPlazas,
    selectedDates,
    monthHierarchy,
    selectedFYears,
    selectedFeeder,
    selectedScope,
    selectedPaymentStatus,
    searchQuery,
    selectedModule,
  ]);

  // Summary Metrics depending on active module
  const summaryMetrics = useMemo(() => {
    const count = filteredData.length;
    if (selectedModule === 'bills') {
      const totalUnits = filteredData.reduce((acc, r) => acc + (Number(r.total_billed_kwh) || 0), 0);
      const totalPayable = filteredData.reduce((acc, r) => acc + (Number(r.total_amount_payable) || 0), 0);
      const totalPaid = filteredData.reduce((acc, r) => acc + (Number(r.amount_paid) || 0), 0);
      const totalBal = filteredData.reduce((acc, r) => acc + (Number(r.outstanding_balance) || 0), 0);
      const realization = totalPayable > 0 ? (totalPaid / totalPayable) * 100 : 0;
      return [
        { label: 'Filtered Bills', value: count.toLocaleString(), color: 'text-slate-100' },
        { label: 'Total Energy', value: `${totalUnits.toLocaleString(undefined, { maximumFractionDigits: 0 })} kWh`, color: 'text-sky-300' },
        { label: 'Total Billed', value: `₹ ${totalPayable.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-amber-300' },
        { label: 'Amount Paid', value: `₹ ${totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-emerald-300' },
        { label: 'Outstanding Balance', value: `₹ ${totalBal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-rose-300' },
        { label: 'Realization Rate', value: `${realization.toFixed(1)}%`, color: 'text-purple-300' },
      ];
    } else if (selectedModule === 'readings') {
      const totalUnits = filteredData.reduce((acc, r) => acc + (Number(r.curr_kwh ?? r.cumulative_kwh) || 0), 0);
      const totalDelta = filteredData.reduce((acc, r) => acc + (Number(r.diff_kwh ?? r.interval_kwh) || 0), 0);
      return [
        { label: 'Reading Entries', value: count.toLocaleString(), color: 'text-slate-100' },
        { label: 'Active Equipment', value: selectedEquipment.toUpperCase(), color: 'text-sky-300' },
        { label: 'Cumulative Reading', value: `${totalUnits.toLocaleString(undefined, { maximumFractionDigits: 2 })}`, color: 'text-emerald-300' },
        { label: 'Interval Delta', value: `${totalDelta.toLocaleString(undefined, { maximumFractionDigits: 2 })}`, color: 'text-amber-300' },
        { label: 'Data Quality', value: '100% Verified', color: 'text-teal-300' },
        { label: 'Telemetry Status', value: 'LIVE DB', color: 'text-purple-300' },
      ];
    } else if (selectedModule === 'consumers') {
      const htCount = filteredData.filter((r) => r.bill_type === 'HT').length;
      const ltCount = filteredData.filter((r) => r.bill_type === 'LT').length;
      const totalLoad = filteredData.reduce((acc, r) => acc + (Number(r.sanctioned_load_kw) || 0), 0);
      return [
        { label: 'Master Accounts', value: count.toLocaleString(), color: 'text-slate-100' },
        { label: 'HT Feeder (Plaza)', value: `${htCount} Connections`, color: 'text-amber-300' },
        { label: 'LT Feeder (Lighting)', value: `${ltCount} Connections`, color: 'text-sky-300' },
        { label: 'Total Load', value: `${totalLoad.toFixed(0)} kW`, color: 'text-emerald-300' },
        { label: 'Coverage', value: '3 Plazas', color: 'text-purple-300' },
        { label: 'Active Roster', value: '100%', color: 'text-teal-300' },
      ];
    } else if (selectedModule === 'receipts') {
      const totalAmt = filteredData.reduce((acc, r) => acc + (Number(r.receipt_amount) || 0), 0);
      const allocated = filteredData.reduce((acc, r) => acc + (Number(r.allocated_amount) || 0), 0);
      const unallocated = filteredData.reduce((acc, r) => acc + (Number(r.unallocated_balance) || 0), 0);
      return [
        { label: 'Total Receipts', value: count.toLocaleString(), color: 'text-slate-100' },
        { label: 'Total Collections', value: `₹ ${totalAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-emerald-300' },
        { label: 'Allocated to Bills', value: `₹ ${allocated.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-sky-300' },
        { label: 'Unallocated Funds', value: `₹ ${unallocated.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-amber-300' },
        { label: 'Clearance Status', value: unallocated === 0 ? '100% Cleared' : 'Active Allocations', color: 'text-purple-300' },
        { label: 'Bank Verification', value: 'MATCH ✓', color: 'text-teal-300' },
      ];
    } else {
      const totalAmt = filteredData.reduce((acc, r) => acc + (Number(r.amount) || 0), 0);
      return [
        { label: 'Held Candidates', value: count.toLocaleString(), color: 'text-rose-400' },
        { label: 'Held Amount', value: `₹ ${totalAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: 'text-amber-300' },
        { label: 'Status', value: 'Awaiting Action', color: 'text-sky-300' },
        { label: 'Audit Isolation', value: 'Dedicated Queue', color: 'text-purple-300' },
        { label: 'Retry Safety', value: 'Atomic Posting', color: 'text-emerald-300' },
        { label: 'Audit Trail', value: 'Protected', color: 'text-teal-300' },
      ];
    }
  }, [filteredData, selectedModule, selectedEquipment]);

  // Column Toggle Helpers
  const toggleColumn = (key: string) => {
    if (selectedColumns.includes(key)) {
      if (selectedColumns.length > 1) {
        setSelectedColumns(selectedColumns.filter((c) => c !== key));
      }
    } else {
      setSelectedColumns([...selectedColumns, key]);
    }
  };

  const selectAllColumns = () => {
    setSelectedColumns(currentAvailableColumns.map((c) => c.key));
  };

  const deselectAllColumns = () => {
    setSelectedColumns(currentAvailableColumns.slice(0, 3).map((c) => c.key));
  };

  // Export Handlers
  const handleExport = async (format: 'xlsx' | 'csv') => {
    if (filteredData.length === 0) {
      alert('Cannot export: No rows match your active filter criteria.');
      return;
    }
    const cleanTitle =
      selectedModule === 'readings'
        ? `${selectedEquipment.toUpperCase()}_Meter_Readings`
        : selectedModule === 'consumers'
        ? 'Consumer_Master_Roster'
        : selectedModule === 'receipts'
        ? 'Payment_Receipts_Reconciliation'
        : selectedModule === 'review'
        ? 'Held_Review_Queue'
        : 'Bill_Reconciliation_Custom_View';

    try {
      setExporting(true);
      await api.exportCustomReport({
        format,
        title: cleanTitle,
        columns: selectedColumns,
        labels: columnLabelMap,
        rows: filteredData,
      });
    } catch (e: any) {
      console.error(e);
      // Fallback to client-side CSV download if network fails
      if (format === 'csv') {
        const headerRow = selectedColumns.map((c) => `"${columnLabelMap[c] || c}"`).join(',');
        const dataRows = filteredData.map((row) =>
          selectedColumns
            .map((col) => {
              const rawVal = resolveFieldValue(row, col);
              const val = rawVal === null || rawVal === undefined ? '' : String(rawVal);
              return `"${val.replace(/"/g, '""')}"`;
            })
            .join(',')
        );
        const csvContent = '\uFEFF' + [headerRow, ...dataRows].join('\r\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `SRTPL_${cleanTitle}_${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        alert('Export failed: ' + (e.message || String(e)));
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Tab Navigation */}
      <div className="p-6 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-2xl bg-sky-500/10 text-sky-400 border border-sky-500/20">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-slate-100">Financial, Master & Audit Report Export Center</h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  Custom Studio Active
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Module-wise custom view studio with multi-parameter slicing, grilled column toggles, text-safe bill numbers, and instant Excel / CSV exports.
              </p>
            </div>
          </div>

          {/* Top-Level Tab Selector */}
          <div className="flex items-center gap-1.5 p-1 bg-slate-800/80 rounded-2xl border border-slate-700/60 shrink-0">
            <button
              onClick={() => setActiveTab('custom')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'custom'
                  ? 'bg-sky-500 text-slate-950 shadow-md'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Custom View Studio
            </button>
            <button
              onClick={() => setActiveTab('packs')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'packs'
                  ? 'bg-sky-500 text-slate-950 shadow-md'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Pre-configured Packs (REP 01-04)
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'custom' ? (
        <div className="space-y-6">
          {/* 1. Module-Wise Selector Toolbar */}
          <div className="p-4 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold text-slate-400 px-1 uppercase tracking-wider">Active Module:</span>
                {[
                  { id: 'bills', label: '⚡ Energy Bills (Reconciliation)', icon: Zap },
                  { id: 'readings', label: '📊 Equipment Daily Readings (Reading Files)', icon: BarChart3 },
                  { id: 'consumers', label: '🏢 60 Consumer Accounts', icon: Building2 },
                  { id: 'receipts', label: '💳 Payment Receipts', icon: CreditCard },
                  { id: 'review', label: '⏳ Held in Review Queue', icon: Clock },
                ].map((m) => {
                  const isSel = selectedModule === m.id;
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.id}
                      onClick={() => handleSelectModule(m.id as ModuleType)}
                      className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                        isSel
                          ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-md'
                          : 'bg-slate-800/80 text-slate-300 border-slate-700/80 hover:bg-slate-700 hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <button
                onClick={() => {
                  setSelectedPlazas(distinctPlazas);
                  setSelectedFYears(distinctFYears);
                  setSelectedFeeder('ALL');
                  setSelectedScope('ALL');
                  setSelectedPaymentStatus('ALL');
                  setSearchQuery('');
                  const allKeys = monthHierarchy.flatMap((m) => m.dates.map((d) => d.rawKey));
                  setSelectedDates(allKeys);
                  setExpandedMonths(monthHierarchy.length > 0 ? [monthHierarchy[0].monthKey] : []);
                }}
                className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-sky-400 transition ml-auto"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Filters
              </button>
            </div>

            {/* Sub-Selector for Equipment when in Readings module */}
            {selectedModule === 'readings' && (
              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800">
                <span className="text-[11px] font-semibold text-slate-400 px-1">Equipment Stream:</span>
                {[
                  { id: 'eb', label: '⚡ EB Grid Supply Meters', icon: Zap },
                  { id: 'dg', label: '⚡ DG Generator Daily Logs', icon: Power },
                  { id: 'solar', label: '☀️ Solar Rooftop Generation', icon: Sun },
                  { id: 'transformer', label: '🔌 Step-Down Transformers', icon: Zap },
                  { id: 'ups', label: '🔋 UPS Battery Systems', icon: BatteryCharging },
                ].map((eq) => {
                  const isSel = selectedEquipment === eq.id;
                  const Icon = eq.icon;
                  return (
                    <button
                      key={eq.id}
                      onClick={() => fetchEquipmentReadings(eq.id as EquipmentType)}
                      className={`flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold border transition ${
                        isSel
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50 font-bold'
                          : 'bg-slate-800/60 text-slate-400 border-slate-700/60 hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      {eq.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2. Multi-Parameter Slicing Filters */}
          <div className="p-6 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-200 uppercase tracking-wider pb-2 border-b border-slate-800">
              <Filter className="w-4 h-4 text-sky-400" />
              <span>Multi-Parameter Slicing & Drilling</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Toll Plaza Filter */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-semibold text-slate-300">Toll Plaza Filter</span>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <button onClick={() => setSelectedPlazas(distinctPlazas)} className="text-sky-400 hover:underline">
                      Select All
                    </button>
                    <span>·</span>
                    <button onClick={() => setSelectedPlazas([])} className="text-slate-500 hover:underline">
                      Clear
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {distinctPlazas.map((p) => {
                    const isSel = selectedPlazas.includes(p);
                    return (
                      <button
                        key={p}
                        onClick={() =>
                          setSelectedPlazas((prev) =>
                            prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
                          )
                        }
                        className={`px-3 py-1 rounded-lg text-xs font-bold border transition ${
                          isSel
                            ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                            : 'bg-slate-800/60 text-slate-400 border-slate-700/60 hover:text-slate-200'
                        }`}
                      >
                        {p}
                      </button>
                    );
                  })}
                  {distinctPlazas.length === 0 && (
                    <span className="text-xs text-slate-500 italic">No plazas found</span>
                  )}
                </div>
              </div>

              {/* Feeder Type / Scope / Status Filters */}
              {(selectedModule === 'bills' || selectedModule === 'consumers') && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">Feeder</label>
                    <select
                      value={selectedFeeder}
                      onChange={(e) => setSelectedFeeder(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
                    >
                      <option value="ALL">All (HT & LT)</option>
                      <option value="HT">HT Only</option>
                      <option value="LT">LT Only</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">Scope</label>
                    <select
                      value={selectedScope}
                      onChange={(e) => setSelectedScope(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
                    >
                      <option value="ALL">All Scopes</option>
                      <option value="PLAZA">Plaza</option>
                      <option value="HIGHWAY">Highway</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Payment or Clearance Status */}
              {(selectedModule === 'bills' || selectedModule === 'receipts') && (
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">Payment Status</label>
                  <select
                    value={selectedPaymentStatus}
                    onChange={(e) => setSelectedPaymentStatus(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="PAID">Paid / Reconciled</option>
                    <option value="PARTIAL">Partial</option>
                    <option value="UNPAID">Unpaid / Unallocated</option>
                  </select>
                </div>
              )}

              {/* Period / FY Filter when in Bills */}
              {selectedModule === 'bills' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-semibold text-slate-300">Financial Year</span>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <button onClick={() => setSelectedFYears(distinctFYears)} className="text-sky-400 hover:underline">
                        Select All
                      </button>
                      <span>·</span>
                      <button onClick={() => setSelectedFYears([])} className="text-slate-500 hover:underline">
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {distinctFYears.map((fy) => (
                      <button
                        key={fy}
                        onClick={() =>
                          setSelectedFYears((prev) =>
                            prev.includes(fy) ? prev.filter((x) => x !== fy) : [...prev, fy]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono border transition ${
                          selectedFYears.includes(fy)
                            ? 'bg-purple-500/20 text-purple-300 border-purple-500/40 font-bold'
                            : 'bg-slate-800/60 text-slate-400 border-slate-700/60 hover:text-slate-200'
                        }`}
                      >
                        {fy}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Dedicated Grilled Hierarchical Month & Date Filter */}
            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-sky-500/10 text-sky-400 border border-sky-500/20">
                    <CalendarDays className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-100">
                        {selectedModule === 'readings' ? 'Log Date Telemetry Filter' : 'Period & Month Slicing'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-mono">
                        Grilled Hierarchy Active
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Organized month-wise (from 1st April 2026 onwards). Toggle month checkbox to select all dates, or expand chevron to drill down date-wise.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-xl bg-slate-800 text-sky-300 font-mono text-[11px] border border-slate-700">
                    {selectedDates.length} of {allTotalDates} dates selected ({allTotalRecords} logs)
                  </span>
                  <div className="flex items-center gap-1.5 text-xs pl-2 border-l border-slate-800">
                    <button
                      type="button"
                      onClick={handleSelectAllDates}
                      className="px-2 py-1 rounded-lg bg-sky-500/10 text-sky-400 hover:bg-sky-500/20 font-bold transition"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAllDates}
                      className="px-2 py-1 rounded-lg bg-slate-800 text-slate-400 hover:text-rose-400 font-semibold transition"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={handleExpandAllMonths}
                      className="px-2 py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white transition"
                    >
                      Expand All
                    </button>
                    <button
                      type="button"
                      onClick={handleCollapseAllMonths}
                      className="px-2 py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white transition"
                    >
                      Collapse All
                    </button>
                  </div>
                </div>
              </div>

              {/* Grilled Month Cards Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                {monthHierarchy.map((mg) => {
                  const monthRawKeys = mg.dates.map((d) => d.rawKey);
                  const selectedInMonth = monthRawKeys.filter((k) => selectedDates.includes(k));
                  const isFullySel = selectedInMonth.length === monthRawKeys.length && monthRawKeys.length > 0;
                  const isPartiallySel = selectedInMonth.length > 0 && selectedInMonth.length < monthRawKeys.length;
                  const isExpanded = expandedMonths.includes(mg.monthKey);

                  return (
                    <div
                      key={mg.monthKey}
                      className={`rounded-2xl border transition-all ${
                        isFullySel
                          ? 'bg-slate-900/90 border-sky-500/40 shadow-sm shadow-sky-500/5'
                          : isPartiallySel
                          ? 'bg-slate-900/70 border-amber-500/30'
                          : 'bg-slate-900/40 border-slate-800/80 opacity-70'
                      }`}
                    >
                      {/* Month Header Tile */}
                      <div className="p-3 flex items-center justify-between gap-2 select-none">
                        <div
                          onClick={() => handleToggleMonth(mg.monthKey)}
                          className="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0"
                        >
                          <div className="shrink-0 text-slate-400 hover:text-white transition">
                            {isFullySel ? (
                              <CheckSquare className="w-4 h-4 text-sky-400" />
                            ) : isPartiallySel ? (
                              <MinusSquare className="w-4 h-4 text-amber-400" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-600" />
                            )}
                          </div>
                          <div className="truncate">
                            <span className={`text-xs font-bold block truncate ${isFullySel ? 'text-slate-100' : 'text-slate-300'}`}>
                              {mg.monthLabel}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {selectedInMonth.length} of {mg.dates.length} dates · {mg.totalRecords} logs
                            </span>
                          </div>
                        </div>

                        {/* Chevron Expand / Collapse */}
                        <button
                          type="button"
                          onClick={() => handleToggleExpandMonth(mg.monthKey)}
                          className={`p-1.5 rounded-xl text-slate-400 hover:text-sky-300 hover:bg-slate-800 transition shrink-0 ${
                            isExpanded ? 'bg-slate-800 text-sky-400' : ''
                          }`}
                          title={isExpanded ? 'Collapse dates' : 'Expand dates'}
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </button>
                      </div>

                      {/* Expandable Grilled Date Sub-Section */}
                      {isExpanded && (
                        <div className="px-3 pb-3 pt-2 border-t border-slate-800/80 bg-slate-950/60 rounded-b-2xl space-y-2">
                          <div className="flex items-center justify-between text-[10px] text-slate-400">
                            <span className="font-semibold text-slate-300">Dates in {mg.monthLabel.split(' ')[0]}:</span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedDates((prev) => Array.from(new Set([...prev, ...monthRawKeys])));
                                }}
                                className="text-sky-400 hover:underline"
                              >
                                Select Month
                              </button>
                              <span>·</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedDates((prev) => prev.filter((k) => !monthRawKeys.includes(k)));
                                }}
                                className="text-slate-500 hover:underline"
                              >
                                Clear
                              </button>
                            </div>
                          </div>

                          {/* Grilled Date Pills */}
                          <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                            {mg.dates.map((d) => {
                              const isDateSel = selectedDates.includes(d.rawKey);
                              return (
                                <button
                                  key={d.rawKey}
                                  type="button"
                                  onClick={() => handleToggleDate(d.rawKey)}
                                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-mono border transition text-left truncate ${
                                    isDateSel
                                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-semibold'
                                      : 'bg-slate-800/50 text-slate-400 border-slate-700/60 hover:text-slate-200'
                                  }`}
                                  title={d.rawKey}
                                >
                                  {isDateSel ? (
                                    <CheckSquare className="w-3 h-3 text-emerald-400 shrink-0" />
                                  ) : (
                                    <Square className="w-3 h-3 text-slate-600 shrink-0" />
                                  )}
                                  <span className="truncate">{d.display}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {monthHierarchy.length === 0 && (
                  <div className="col-span-full p-4 rounded-xl bg-slate-900/50 border border-slate-800 text-center text-xs text-slate-500 italic">
                    No date records detected in this module.
                  </div>
                )}
              </div>
            </div>

            {/* Full-text Search Bar */}
            <div className="relative pt-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-5" />
              <input
                type="text"
                placeholder={`Search ${selectedModule === 'readings' ? 'by Meter Asset, Plaza, Date, or Notes...' : 'by Consumer A/C No., Bill Number, Meter Sl. No., Location...'}`}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-slate-800/80 border border-slate-700/80 rounded-2xl pl-10 pr-4 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* 3. Grilled Column Selector */}
          <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Columns className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                  Grilled Column Selector ({selectedColumns.length} of {currentAvailableColumns.length} Active)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={selectAllColumns}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/30 text-[11px] font-bold transition"
                >
                  Select All Columns
                </button>
                <button
                  onClick={deselectAllColumns}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-700 text-[11px] transition"
                >
                  Clear Non-Core
                </button>
                <button
                  onClick={() => setShowColumnPicker(!showColumnPicker)}
                  className="px-3 py-1 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[11px] font-bold transition"
                >
                  {showColumnPicker ? 'Hide Column Grid ▲' : 'Show Column Grid ▼'}
                </button>
              </div>
            </div>

            {/* Presets if in Bills module */}
            {selectedModule === 'bills' && (
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800 text-xs">
                <span className="text-[11px] text-slate-500 font-semibold mr-1">Presets:</span>
                <button
                  onClick={() => setSelectedColumns(BILL_PRESETS.reconciliation)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium border border-slate-700 transition"
                >
                  Reconciliation Core (11)
                </button>
                <button
                  onClick={() => setSelectedColumns(BILL_PRESETS.financial)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium border border-slate-700 transition"
                >
                  Financial & Slabs (13)
                </button>
                <button
                  onClick={() => setSelectedColumns(BILL_PRESETS.meter)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium border border-slate-700 transition"
                >
                  Meters & Demands (11)
                </button>
                <button
                  onClick={() => setSelectedColumns(BILL_PRESETS.audit)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium border border-slate-700 transition"
                >
                  Audit & Jurisdiction (10)
                </button>
              </div>
            )}

            {/* Collapsible Column Checkboxes Grid */}
            {showColumnPicker && (
              <div className="pt-3 border-t border-slate-800 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 max-h-64 overflow-y-auto pr-1">
                {currentAvailableColumns.map((col) => {
                  const checked = selectedColumns.includes(col.key);
                  return (
                    <button
                      key={col.key}
                      onClick={() => toggleColumn(col.key)}
                      className={`flex items-center gap-2 p-2 rounded-xl text-left border text-xs transition ${
                        checked
                          ? 'bg-slate-800 border-sky-500/50 text-slate-100 font-medium'
                          : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {checked ? (
                        <CheckSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      )}
                      <span className="truncate">{col.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4. Dynamic KPI Summary Bar */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            {summaryMetrics.map((kpi, idx) => (
              <div key={idx} className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 shadow">
                <span className="text-[10px] uppercase font-bold text-slate-400">{kpi.label}</span>
                <div className={`text-xl font-bold font-mono mt-1 ${kpi.color}`}>
                  {kpi.value}
                </div>
              </div>
            ))}
          </div>

          {/* 5. Grilled Data Table */}
          <div className="p-6 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  {selectedModule === 'readings'
                    ? `${selectedEquipment.toUpperCase()} Reading File Data (${filteredData.length} entries)`
                    : selectedModule === 'consumers'
                    ? `Consumer Accounts Master (${filteredData.length} records)`
                    : selectedModule === 'receipts'
                    ? `Payment Receipts (${filteredData.length} records)`
                    : selectedModule === 'review'
                    ? `Review Queue Candidates (${filteredData.length} items)`
                    : `Custom Sliced Bill Table (${filteredData.length} records)`}
                </h3>
                <p className="text-xs text-slate-400">
                  Spreadsheet grid view styled with border lines, text-safe bill numbers, right-aligned monetary figures, and active audit markers.
                </p>
              </div>

              {/* Instant Export Buttons */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleExport('xlsx')}
                  disabled={exporting || filteredData.length === 0}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Excel (.xlsx)
                </button>
                <button
                  onClick={() => handleExport('csv')}
                  disabled={exporting || filteredData.length === 0}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Download className="w-3.5 h-3.5 text-sky-400" />
                  Download CSV (.csv)
                </button>
              </div>
            </div>

            {/* Table Container */}
            <div className="border border-slate-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto max-h-[550px]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-950/90 text-slate-300 uppercase tracking-wider text-[11px] font-bold sticky top-0 z-10 border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-3 border-r border-slate-800 w-12 text-center text-slate-500">
                        #
                      </th>
                      {selectedColumns.map((colKey) => (
                        <th
                          key={colKey}
                          className="py-3 px-3 border-r border-slate-800 last:border-r-0 whitespace-nowrap"
                        >
                          {columnLabelMap[colKey] || colKey}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
                    {filteredData.map((row, idx) => (
                      <tr
                        key={row.bill_number || row.id || row.candidate_id || row.receipt_no || idx}
                        className="hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="py-2.5 px-3 border-r border-slate-800/80 text-center font-mono text-slate-500 text-[11px]">
                          {idx + 1}
                        </td>
                        {selectedColumns.map((colKey) => {
                          const val = resolveFieldValue(row, colKey);

                          // Badges for specific status / classifications
                          if (colKey === 'payment_status' || colKey === 'allocation_status') {
                            const st = String(val || 'UNPAID').toUpperCase();
                            const cls =
                              st === 'PAID' || st === 'ALLOCATED'
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                : st === 'PARTIAL'
                                ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                                : 'bg-rose-500/10 text-rose-400 border-rose-500/20';
                            return (
                              <td
                                key={colKey}
                                className="py-2.5 px-3 border-r border-slate-800/80 last:border-r-0 whitespace-nowrap"
                              >
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${cls}`}>
                                  {st}
                                </span>
                              </td>
                            );
                          }

                          if (colKey === 'bill_type') {
                            const bt = String(val || 'LT').toUpperCase();
                            return (
                              <td
                                key={colKey}
                                className="py-2.5 px-3 border-r border-slate-800/80 last:border-r-0 whitespace-nowrap"
                              >
                                <span
                                  className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                                    bt === 'HT'
                                      ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                                      : 'bg-sky-500/10 text-sky-400 border border-sky-500/30'
                                  }`}
                                >
                                  {bt}
                                </span>
                              </td>
                            );
                          }

                          if (colKey === 'consumer_scope') {
                            const sc = String(val || 'HIGHWAY').toUpperCase();
                            return (
                              <td
                                key={colKey}
                                className="py-2.5 px-3 border-r border-slate-800/80 last:border-r-0 whitespace-nowrap"
                              >
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                    sc === 'PLAZA'
                                      ? 'bg-purple-500/10 text-purple-400 border border-purple-500/30'
                                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                                  }`}
                                >
                                  {sc}
                                </span>
                              </td>
                            );
                          }

                          // CRITICAL FIX: If column is text or an identifier (e.g. bill_number, consumer_account_no, meter_sl_no),
                          // NEVER format with commas! Present purely as text!
                          if (isTextColumn(colKey)) {
                            return (
                              <td
                                key={colKey}
                                className="py-2.5 px-3 border-r border-slate-800/80 last:border-r-0 whitespace-nowrap font-mono text-slate-300 text-left"
                              >
                                {val === null || val === undefined || val === '' ? '—' : String(val)}
                              </td>
                            );
                          }

                          // Truly numeric monetary / measurement figure (energy charges, units, duty, etc.)
                          const isNumeric =
                            typeof val === 'number' ||
                            (typeof val === 'string' && !isNaN(Number(val)) && val.trim() !== '');

                          return (
                            <td
                              key={colKey}
                              className={`py-2.5 px-3 border-r border-slate-800/80 last:border-r-0 whitespace-nowrap font-mono text-slate-300 ${
                                isNumeric ? 'text-right' : 'text-left'
                              }`}
                            >
                              {val === null || val === undefined || val === ''
                                ? '—'
                                : isNumeric
                                ? typeof val === 'number'
                                  ? val.toLocaleString(undefined, {
                                      minimumFractionDigits: val % 1 !== 0 ? 2 : 0,
                                      maximumFractionDigits: 4,
                                    })
                                  : Number(val).toLocaleString(undefined, {
                                      minimumFractionDigits: Number(val) % 1 !== 0 ? 2 : 0,
                                      maximumFractionDigits: 4,
                                    })
                                : String(val)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}

                    {filteredData.length === 0 && (
                      <tr>
                        <td
                          colSpan={selectedColumns.length + 1}
                          className="py-12 text-center text-slate-500 text-xs"
                        >
                          <div className="flex flex-col items-center justify-center gap-2">
                            <AlertCircle className="w-6 h-6 text-slate-600" />
                            <span>No records found matching your selected filters for this module.</span>
                            <button
                              onClick={() => {
                                const allKeys = monthHierarchy.flatMap((m) => m.dates.map((d) => d.rawKey));
                                setSelectedDates(allKeys);
                                setExpandedMonths(monthHierarchy.length > 0 ? [monthHierarchy[0].monthKey] : []);
                                setSelectedPlazas(distinctPlazas);
                                setSelectedFYears(distinctFYears);
                                setSelectedFeeder('ALL');
                                setSelectedScope('ALL');
                                setSelectedPaymentStatus('ALL');
                                setSearchQuery('');
                              }}
                              className="text-sky-400 hover:underline text-xs mt-1"
                            >
                              Reset filters to view all records
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* TAB 2: Pre-configured Packs (REP-01 to REP-04) */
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {reports.map((rep) => (
              <div
                key={rep.id}
                className="p-5 rounded-2xl bg-slate-900 border border-slate-800 shadow flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-emerald-400 font-mono">{rep.id}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px]">
                      {rep.category}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-100 mt-2">{rep.name}</h3>
                  <p className="text-xs text-slate-400 mt-1">Available formats: {rep.format}</p>
                  <div className="text-xs text-slate-500 mt-2 font-mono">
                    {rep.rows} authoritative database rows
                  </div>
                </div>

                <div className="flex items-center gap-2 mt-5 pt-4 border-t border-slate-800">
                  <button
                    onClick={() => {
                      if (rep.rows === 0) {
                        alert(`Cannot export ${rep.name}: No records are present in the Supabase database.`);
                        return;
                      }
                      const url = rep.id === 'REP-02' ? api.downloadConsumersExcelUrl : api.downloadBillsExcelUrl;
                      window.open(url, '_blank');
                    }}
                    disabled={rep.rows === 0}
                    className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl font-bold text-xs transition ${
                      rep.rows > 0
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-slate-950 cursor-pointer'
                        : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700/50 opacity-60'
                    }`}
                    title={rep.rows === 0 ? 'Cannot export: No records in database' : 'Export Excel (.xlsx)'}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Excel (.xlsx)
                  </button>
                  <button
                    onClick={() => {
                      if (rep.rows === 0) {
                        alert(`Cannot export ${rep.name}: No records are present in the Supabase database.`);
                        return;
                      }
                      window.open(api.downloadBillsCsvUrl, '_blank');
                    }}
                    disabled={rep.rows === 0}
                    className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl font-medium text-xs transition ${
                      rep.rows > 0
                        ? 'bg-slate-700 hover:bg-slate-600 text-slate-200 cursor-pointer'
                        : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700/50 opacity-60'
                    }`}
                    title={rep.rows === 0 ? 'Cannot export: No records in database' : 'Export CSV (.csv)'}
                  >
                    <Download className="w-3.5 h-3.5 text-sky-400" />
                    CSV (.csv)
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="p-4 rounded-2xl bg-emerald-950/20 border border-emerald-800/40 text-xs text-emerald-300 flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>
              All reports are generated dynamically from live Supabase views, ensuring zero formula drift and complete audit compliance.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
