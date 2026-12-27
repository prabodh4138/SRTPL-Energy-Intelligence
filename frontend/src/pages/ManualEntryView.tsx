import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ClipboardPlus,
  CreditCard,
  Edit3,
  FileText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  Consumer60BilledItem,
  ManualEntryLookupsResponse,
  ReviewQueueItem,
} from '../types';

interface ManualEntryViewProps {
  onNavigateToCrud?: (tab: 'bills' | 'receipts' | 'consumers' | 'budgets') => void;
}

type EntryMode = 'BILL' | 'RECEIPT';

interface EditingTarget {
  kind: EntryMode;
  status: 'POSTED' | 'HELD';
  originalKey: string;
  docLabel: string;
}

interface SessionSubmission {
  id: string;
  kind: EntryMode;
  status: 'POSTED' | 'HELD';
  docNo: string;
  consumerNo: string;
  billMonth: string;
  amount: number;
  timestamp: string;
  note: string;
  payloadSnapshot?: Record<string, any>;
}

const SESSION_STORAGE_KEY = 'SRTPL_MANUAL_SESSION_ENTRIES';

const loadSavedSessionEntries = (): SessionSubmission[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const toNum = (v: any): number => {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const cleaned = String(v).replace(/,/g, '').trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
};

const fmtRs = (n: number): string =>
  `₹${(Number.isFinite(n) ? n : 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const todayFormatted = (sep: '/' | '-' = '/'): string => {
  const now = new Date();
  const d = String(now.getDate()).padStart(2, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const y = String(now.getFullYear());
  return `${d}${sep}${m}${sep}${y}`;
};

const defaultBillMonth = (): string => {
  const now = new Date();
  return `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
};

const buildBillPeriodPreset = (billMonth: string): string => {
  const parts = String(billMonth || '').split('/');
  if (parts.length !== 2) return '';
  const mm = Number(parts[0]);
  const yyyy = Number(parts[1]);
  if (!Number.isInteger(mm) || !Number.isInteger(yyyy) || mm < 1 || mm > 12) return '';
  const lastDay = new Date(yyyy, mm, 0).getDate();
  const mPad = String(mm).padStart(2, '0');
  return `01/${mPad}/${yyyy} - ${String(lastDay).padStart(2, '0')}/${mPad}/${yyyy}`;
};

const computeEstimatedEnergyCharge = (form: Record<string, any>): { amount: number; ruleLabel: string } => {
  const normU = toNum(form.slab_normal_kwh);
  const peakU = toNum(form.slab_peak_kwh);
  const solU = toNum(form.slab_solar_kwh);
  const totU = toNum(form.total_billed_kwh) || Number((normU + peakU + solU).toFixed(2));
  const cat = `${String(form.tariff_category || '').toUpperCase()} ${String(form.tariff_type || '').toUpperCase()}`;
  const isHt = String(form.bill_type || '').toUpperCase() === 'HT';

  if (totU <= 0 && normU <= 0 && peakU <= 0 && solU <= 0) {
    return { amount: 0, ruleLabel: 'No units entered' };
  }

  if (peakU > 0 || solU > 0 || isHt || cat.includes('110')) {
    const nU = normU > 0 || peakU > 0 || solU > 0 ? normU : totU;
    if (cat.includes('>= 110') || (isHt && !cat.includes('<110'))) {
      const ec = nU * 5.85 + peakU * 6.44 + solU * 5.27;
      return { amount: Number(ec.toFixed(2)), ruleLabel: 'HT >=110 kVA TOD (5.85 / 6.44 / 5.27)' };
    }
    if (cat.includes('>70') || cat.includes('<110') || isHt) {
      const ec = nU * 5.95 + peakU * 6.55 + solU * 5.36;
      return { amount: Number(ec.toFixed(2)), ruleLabel: 'HT >70<110 kVA TOD (5.95 / 6.55 / 5.36)' };
    }
    const ec = nU * 6.2 + peakU * 6.82 + solU * 5.58;
    return { amount: Number(ec.toFixed(2)), ruleLabel: 'TOD Public Light (6.20 / 6.82 / 5.58)' };
  }

  if (cat.includes('< 110') || cat.includes('GPS')) {
    const u1 = Math.min(totU, 100);
    const u2 = Math.min(Math.max(0, totU - 100), 200);
    const u3 = Math.max(0, totU - 300);
    const ec = u1 * 5.9 + u2 * 7.0 + u3 * 7.6;
    return { amount: Number(ec.toFixed(2)), ruleLabel: 'GPS Tiered (5.90 / 7.00 / 7.60)' };
  }

  const ec = totU * 6.2;
  return { amount: Number(ec.toFixed(2)), ruleLabel: 'Public Light Flat (6.20/unit)' };
};

interface DropdownFieldProps {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
  placeholder?: string;
  allowCustom?: boolean;
  emptyLabel?: string;
  className?: string;
}

const SelectOrCustomField: React.FC<DropdownFieldProps> = ({
  label,
  value,
  options,
  onChange,
  placeholder = 'Select option...',
  allowCustom = true,
  emptyLabel = '-- Select --',
  className = '',
}) => {
  const [customMode, setCustomMode] = useState<boolean>(false);

  const mergedOptions = useMemo(() => {
    const set = new Set<string>();
    options.forEach((o) => {
      const s = String(o || '').trim();
      if (s) set.add(s);
    });
    const cur = String(value || '').trim();
    if (cur && !set.has(cur)) set.add(cur);
    return Array.from(set);
  }, [options, value]);

  return (
    <div className={className}>
      <div className="flex items-center justify-between mb-1">
        <label className="block text-slate-400 font-semibold">{label}</label>
        {allowCustom && customMode && (
          <button
            type="button"
            onClick={() => setCustomMode(false)}
            className="text-[10px] font-semibold text-sky-400 hover:text-sky-300"
          >
            Use Dropdown
          </button>
        )}
      </div>
      {customMode ? (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-slate-800 border border-sky-500/40 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
        />
      ) : (
        <select
          value={value}
          onChange={(e) => {
            if (e.target.value === '__CUSTOM__') {
              setCustomMode(true);
            } else {
              onChange(e.target.value);
            }
          }}
          className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-emerald-500"
        >
          <option value="">{emptyLabel}</option>
          {mergedOptions.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
          {allowCustom && <option value="__CUSTOM__">+ Enter Custom Value...</option>}
        </select>
      )}
    </div>
  );
};

const createInitialBillForm = (monthFallback = defaultBillMonth()): Record<string, any> => ({
  bill_number: '',
  consumer_account_no: '',
  toll_plaza_id: 'TP01',
  bill_type: 'LT',
  consumer_scope: 'HIGHWAY',
  bill_month: monthFallback,
  bill_period: buildBillPeriodPreset(monthFallback),
  bill_days: '30/1.0000',
  bill_basis: 'ACTUAL',
  bill_issue_date: '',
  rebate_date: '',
  due_date: '',
  meter_sl_no: '',
  contract_demand: '',
  sanctioned_load_kw: 10,
  security_deposit: 0,
  tariff_category: 'PUBLIC LIGHT',
  tariff_type: 'PUBLIC LIGHT',
  division: 'SED SAMBALPUR',
  sub_division: 'SDO HIGHWAY',
  section: 'ESO HIGHWAY',
  md: 0,
  md_kw: 0,
  md_kva: 0,
  cuml_md_kw: 0,
  cuml_md_kva: 0,
  slab_normal_kwh: 0,
  slab_peak_kwh: 0,
  slab_solar_kwh: 0,
  total_billed_kwh: 0,
  energy_charges: 0,
  demand_charge: 0,
  tod_incentive: 0,
  tod_surcharge: 0,
  electricity_charges: 0,
  electricity_duty: 0,
  meter_rent: 0,
  customer_service_charge: 0,
  ebill_rebate: 0,
  dps_rs: 0,
  current_total: 0,
  prompt_rebate: 0,
  net_payable_amount_before_rbt_dt_rs: 0,
  net_payable_amount_after_rbt_dt_rs: 0,
  total_amount_payable: 0,
  verification_status: 'MANUALLY_VERIFIED',
  source_filename: 'Manual_Entry_UI',
  edited_by: 'admin@srtpl.com',
  edit_notes: '',
});

const createInitialReceiptForm = (monthFallback = defaultBillMonth()): Record<string, any> => ({
  receipt_no: '',
  consumer_no: '',
  account_no: '',
  consumer_name: 'M/S. L & T SAMBALPUR ROURKELA TOLLWAY LTD',
  bill_month: monthFallback,
  collections_date: todayFormatted('-'),
  amount_paid: 0,
  payment_type: 'NEFT',
  transaction_id: '',
  category: 'PUBLIC LIGHT',
  source_pdf: 'Manual_Entry_UI',
  edited_by: 'admin@srtpl.com',
  edit_notes: '',
});

const mapRecordToBillForm = (raw: Record<string, any>): Record<string, any> => {
  const base = createInitialBillForm(String(raw.bill_month || defaultBillMonth()));
  const sNorm = toNum(raw.slab_normal_kwh);
  const sPeak = toNum(raw.slab_peak_kwh);
  const sSol = toNum(raw.slab_solar_kwh);
  const totUnits = toNum(raw.total_billed_kwh || raw.units) || Number((sNorm + sPeak + sSol).toFixed(2));
  const payable = toNum(raw.total_amount_payable ?? raw.net_payable_amount_before_rbt_dt_rs ?? raw.amount);
  const netBefore = toNum(raw.net_payable_amount_before_rbt_dt_rs ?? payable);
  const netAfter = toNum(raw.net_payable_amount_after_rbt_dt_rs ?? raw.net_after_rebate ?? netBefore);
  return {
    ...base,
    bill_number: String(raw.bill_number || '').trim(),
    consumer_account_no: String(raw.consumer_account_no || '').trim(),
    toll_plaza_id: String(raw.toll_plaza_id || 'TP01').toUpperCase(),
    bill_type: String(raw.bill_type || 'LT').toUpperCase(),
    consumer_scope: String(raw.consumer_scope || 'HIGHWAY').toUpperCase(),
    bill_month: String(raw.bill_month || '').trim(),
    bill_period: String(raw.bill_period || '').trim(),
    bill_days: String(raw.bill_days || '30/1.0000').trim(),
    bill_basis: String(raw.bill_basis || 'ACTUAL').toUpperCase(),
    bill_issue_date: String(raw.bill_issue_date || '').trim(),
    rebate_date: String(raw.rebate_date || '').trim(),
    due_date: String(raw.due_date || '').trim(),
    meter_sl_no: String(raw.meter_sl_no || '').trim(),
    contract_demand: String(raw.contract_demand || '').trim(),
    sanctioned_load_kw: toNum(raw.sanctioned_load_kw),
    security_deposit: toNum(raw.security_deposit),
    tariff_category: String(raw.tariff_category || '').trim(),
    tariff_type: String(raw.tariff_type || '').trim(),
    division: String(raw.division || '').trim(),
    sub_division: String(raw.sub_division || '').trim(),
    section: String(raw.section || '').trim(),
    md: toNum(raw.md),
    md_kw: toNum(raw.md_kw),
    md_kva: toNum(raw.md_kva),
    cuml_md_kw: toNum(raw.cuml_md_kw),
    cuml_md_kva: toNum(raw.cuml_md_kva),
    slab_normal_kwh: sNorm,
    slab_peak_kwh: sPeak,
    slab_solar_kwh: sSol,
    total_billed_kwh: totUnits,
    energy_charges: toNum(raw.energy_charges),
    demand_charge: toNum(raw.demand_charge),
    tod_incentive: toNum(raw.tod_incentive),
    tod_surcharge: toNum(raw.tod_surcharge),
    electricity_charges: toNum(raw.electricity_charges),
    electricity_duty: toNum(raw.electricity_duty),
    meter_rent: toNum(raw.meter_rent),
    customer_service_charge: toNum(raw.customer_service_charge),
    ebill_rebate: toNum(raw.ebill_rebate),
    dps_rs: toNum(raw.dps_rs),
    current_total: toNum(raw.current_total ?? payable),
    prompt_rebate: toNum(raw.prompt_rebate),
    net_payable_amount_before_rbt_dt_rs: netBefore,
    net_payable_amount_after_rbt_dt_rs: netAfter,
    total_amount_payable: payable,
    verification_status: String(raw.verification_status || 'CORRECTED').toUpperCase(),
    source_filename: String(raw.source_filename || 'Manual_Entry_UI'),
    edited_by: String(raw.edited_by || 'admin@srtpl.com'),
    edit_notes: String(raw.edit_notes || ''),
  };
};

const mapRecordToReceiptForm = (raw: Record<string, any>): Record<string, any> => {
  const base = createInitialReceiptForm(String(raw.bill_month || defaultBillMonth()));
  const cno = String(raw.consumer_no || raw.consumer_account_no || raw.account_no || '').trim();
  return {
    ...base,
    receipt_no: String(raw.receipt_no || '').trim(),
    consumer_no: cno,
    account_no: String(raw.account_no || cno).trim() || cno,
    consumer_name: String(raw.consumer_name || base.consumer_name).trim(),
    bill_month: String(raw.bill_month || '').trim(),
    collections_date: String(raw.collections_date || '').trim(),
    amount_paid: toNum(raw.amount_paid ?? raw.amount),
    payment_type: String(raw.payment_type || 'NEFT').toUpperCase(),
    transaction_id: String(raw.transaction_id || '').trim(),
    category: String(raw.category || 'PUBLIC LIGHT').trim(),
    source_pdf: String(raw.source_pdf || raw.source_filename || 'Manual_Entry_UI').trim(),
    edited_by: String(raw.edited_by || 'admin@srtpl.com'),
    edit_notes: String(raw.edit_notes || ''),
  };
};

export const ManualEntryView: React.FC<ManualEntryViewProps> = ({ onNavigateToCrud }) => {
  const [mode, setMode] = useState<EntryMode>('BILL');
  const [lookups, setLookups] = useState<ManualEntryLookupsResponse | null>(null);
  const [loadingLookups, setLoadingLookups] = useState<boolean>(true);
  const [consumerSearch, setConsumerSearch] = useState<string>('');
  const [billForm, setBillForm] = useState<Record<string, any>>(() => createInitialBillForm());
  const [receiptForm, setReceiptForm] = useState<Record<string, any>>(() => createInitialReceiptForm());
  const [submitting, setSubmitting] = useState<'post' | 'hold' | 'update' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [sessionEntries, setSessionEntries] = useState<SessionSubmission[]>(loadSavedSessionEntries);

  // Edit mode & Existing Record Loader state
  const [editingTarget, setEditingTarget] = useState<EditingTarget | null>(null);
  const [loaderSource, setLoaderSource] = useState<'BILLS' | 'RECEIPTS' | 'HELD'>('BILLS');
  const [loaderSearch, setLoaderSearch] = useState<string>('');
  const [loaderSelectedKey, setLoaderSelectedKey] = useState<string>('');
  const [loadingRecord, setLoadingRecord] = useState<boolean>(false);

  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sessionEntries.slice(0, 50)));
    } catch {
      // Ignore storage quota issues
    }
  }, [sessionEntries]);

  const loadLookups = useCallback(async (force = false) => {
    setLoadingLookups(true);
    try {
      const res = await api.getManualEntryLookups(force);
      setLookups(res);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to load 60-consumer master & dropdown lookups.',
      });
    } finally {
      setLoadingLookups(false);
    }
  }, []);

  useEffect(() => {
    void loadLookups(false);
  }, [loadLookups]);

  const consumers = lookups?.consumers || [];
  const filteredConsumers = useMemo(() => {
    const q = consumerSearch.trim().toLowerCase();
    if (!q) return consumers;
    return consumers.filter((c) =>
      [c.consumer_account_no, c.toll_plaza_id, c.bill_type, c.location, c.asset_code]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [consumers, consumerSearch]);

  const groupedConsumers = useMemo(() => {
    const groups: Record<string, typeof consumers> = { TP01: [], TP02: [], TP03: [] };
    filteredConsumers.forEach((c) => {
      const p = String(c.toll_plaza_id || 'TP01').toUpperCase();
      if (!groups[p]) groups[p] = [];
      groups[p].push(c);
    });
    return groups;
  }, [filteredConsumers]);

  const existingBillsList = useMemo(() => {
    const q = loaderSearch.trim().toLowerCase();
    const list = lookups?.existing_bills_index || [];
    if (!q) return list.slice(0, 200);
    return list
      .filter((b) =>
        [b.bill_number, b.consumer_account_no, b.bill_month, b.source_filename]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      )
      .slice(0, 200);
  }, [lookups?.existing_bills_index, loaderSearch]);

  const existingReceiptsList = useMemo(() => {
    const q = loaderSearch.trim().toLowerCase();
    const list = lookups?.existing_receipts_index || [];
    if (!q) return list.slice(0, 200);
    return list
      .filter((r) =>
        [r.receipt_no, r.consumer_no, r.bill_month, r.source_pdf]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      )
      .slice(0, 200);
  }, [lookups?.existing_receipts_index, loaderSearch]);

  const heldDraftsList = useMemo<ReviewQueueItem[]>(() => {
    const q = loaderSearch.trim().toLowerCase();
    const list = lookups?.held_drafts_index || [];
    if (!q) return list;
    return list.filter((h) =>
      [h.bill_number, h.receipt_no, h.consumer_account_no, h.bill_month, h.exception_reason]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [lookups?.held_drafts_index, loaderSearch]);

  const selectedBillConsumer = useMemo(
    () =>
      consumers.find(
        (c) => String(c.consumer_account_no || '').trim() === String(billForm.consumer_account_no || '').trim()
      ),
    [consumers, billForm.consumer_account_no]
  );

  const selectedReceiptConsumer = useMemo(
    () =>
      consumers.find(
        (c) => String(c.consumer_account_no || '').trim() === String(receiptForm.consumer_no || '').trim()
      ),
    [consumers, receiptForm.consumer_no]
  );

  const matchingUnpaidBills = useMemo<Consumer60BilledItem[]>(() => {
    const ac = String(receiptForm.consumer_no || '').trim();
    if (!ac || !lookups?.unpaid_bills) return [];
    return lookups.unpaid_bills.filter((b) => String(b.consumer_account_no || '').trim() === ac);
  }, [lookups?.unpaid_bills, receiptForm.consumer_no]);

  const exitEditMode = (resetForm = true) => {
    setEditingTarget(null);
    if (resetForm) {
      setBillForm(createInitialBillForm());
      setReceiptForm(createInitialReceiptForm());
    }
  };

  const loadEntryForEdit = async (
    kind: EntryMode,
    status: 'POSTED' | 'HELD',
    key: string,
    snapshot?: Record<string, any>
  ) => {
    setFeedback(null);
    setLoadingRecord(true);
    try {
      let rawRecord: Record<string, any> | null = null;
      if (status === 'HELD') {
        const matchHeld = (lookups?.held_drafts_index || []).find(
          (h) => String(h.candidate_id) === String(key)
        );
        const merged = matchHeld
          ? {
              ...(matchHeld.raw_payload && typeof matchHeld.raw_payload === 'object'
                ? matchHeld.raw_payload
                : {}),
              ...matchHeld,
            }
          : snapshot || null;
        rawRecord = merged;
      } else if (kind === 'BILL') {
        try {
          const res = await api.getBillByNumber(key);
          rawRecord = res?.bill || null;
        } catch {
          rawRecord = snapshot || null;
        }
      } else {
        try {
          const res = await api.getReceiptByNumber(key);
          rawRecord = res?.receipt || null;
        } catch {
          rawRecord = snapshot || null;
        }
      }

      if (!rawRecord) {
        setFeedback({
          type: 'error',
          text: `Could not load ${kind} #${key} details for editing.`,
        });
        return;
      }

      if (kind === 'BILL') {
        const hydrated = mapRecordToBillForm(rawRecord);
        setBillForm(hydrated);
        setMode('BILL');
        setEditingTarget({
          kind: 'BILL',
          status,
          originalKey: key,
          docLabel: hydrated.bill_number || key,
        });
      } else {
        const hydrated = mapRecordToReceiptForm(rawRecord);
        setReceiptForm(hydrated);
        setMode('RECEIPT');
        setEditingTarget({
          kind: 'RECEIPT',
          status,
          originalKey: key,
          docLabel: hydrated.receipt_no || key,
        });
      }
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } finally {
      setLoadingRecord(false);
    }
  };

  const handleLoadFromSelector = () => {
    if (!loaderSelectedKey) return;
    if (loaderSource === 'BILLS') {
      void loadEntryForEdit('BILL', 'POSTED', loaderSelectedKey);
    } else if (loaderSource === 'RECEIPTS') {
      void loadEntryForEdit('RECEIPT', 'POSTED', loaderSelectedKey);
    } else {
      const held = heldDraftsList.find((h) => h.candidate_id === loaderSelectedKey);
      const isRcp = String(held?.item_kind || '').toUpperCase() === 'RECEIPT';
      void loadEntryForEdit(isRcp ? 'RECEIPT' : 'BILL', 'HELD', loaderSelectedKey);
    }
  };

  const handleSelectBillConsumer = (ac: string) => {
    const clean = ac.trim();
    const meta = consumers.find((c) => String(c.consumer_account_no || '').trim() === clean);
    const prof = lookups?.consumer_profiles?.[clean] || {};
    setBillForm((prev) => ({
      ...prev,
      consumer_account_no: clean,
      ...(meta || prof
        ? {
            toll_plaza_id: prof.toll_plaza_id || meta?.toll_plaza_id || prev.toll_plaza_id,
            bill_type: prof.bill_type || meta?.bill_type || prev.bill_type,
            consumer_scope: prof.consumer_scope || meta?.consumer_scope || prev.consumer_scope,
            sanctioned_load_kw: prof.sanctioned_load_kw ?? meta?.sanctioned_load_kw ?? prev.sanctioned_load_kw,
            security_deposit: prof.security_deposit ?? prev.security_deposit,
            tariff_category: prof.tariff_category || prev.tariff_category,
            tariff_type: prof.tariff_type || prev.tariff_type,
            division: prof.division || prev.division,
            sub_division: prof.sub_division || prev.sub_division,
            section: prof.section || prev.section,
            contract_demand: prof.contract_demand || prev.contract_demand,
            meter_sl_no: prof.meter_sl_no || prev.meter_sl_no,
            bill_days: prof.bill_days || prev.bill_days,
          }
        : {}),
    }));
  };

  const handleSelectReceiptConsumer = (ac: string) => {
    const clean = ac.trim();
    const prof = lookups?.consumer_profiles?.[clean] || {};
    setReceiptForm((prev) => ({
      ...prev,
      consumer_no: clean,
      account_no: clean,
      category:
        prof.tariff_category &&
        ['PUBLIC LIGHT', 'SPECIFIED PUBLIC PURPOSE'].includes(String(prof.tariff_category).toUpperCase())
          ? prof.tariff_category
          : prev.category,
    }));
  };

  const setBillField = (key: string, value: any) => {
    setBillForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'bill_month') {
        const suggestedPeriod = buildBillPeriodPreset(String(value || ''));
        if (suggestedPeriod) {
          next.bill_period = suggestedPeriod;
        }
      }
      return next;
    });
  };

  const handleSlabChange = (
    key: 'slab_normal_kwh' | 'slab_peak_kwh' | 'slab_solar_kwh',
    rawVal: string
  ) => {
    setBillForm((prev) => {
      const next = { ...prev, [key]: rawVal };
      const sum =
        toNum(next.slab_normal_kwh) + toNum(next.slab_peak_kwh) + toNum(next.slab_solar_kwh);
      next.total_billed_kwh = Number(sum.toFixed(2));
      return next;
    });
  };

  const handleTotalUnitsChange = (rawVal: string) => {
    setBillForm((prev) => {
      const next: Record<string, any> = { ...prev, total_billed_kwh: rawVal };
      if (toNum(prev.slab_peak_kwh) === 0 && toNum(prev.slab_solar_kwh) === 0) {
        next.slab_normal_kwh = rawVal;
      }
      return next;
    });
  };

  const liveAudit = useMemo(() => {
    const estEc = computeEstimatedEnergyCharge(billForm);
    const ec = toNum(billForm.energy_charges);
    const diffEc = Number((estEc.amount - ec).toFixed(2));

    const dem = toNum(billForm.demand_charge);
    const todInc = toNum(billForm.tod_incentive);
    const todSur = toNum(billForm.tod_surcharge);
    const extElec = toNum(billForm.electricity_charges);
    const calElec = Number((ec + dem + todInc + todSur).toFixed(2));
    const diffElec = Number((calElec - extElec).toFixed(2));

    const duty = toNum(billForm.electricity_duty);
    const rent = toNum(billForm.meter_rent);
    const cs = toNum(billForm.customer_service_charge);
    const ebReb = toNum(billForm.ebill_rebate);
    const extCurr = toNum(billForm.current_total);
    const calCurr = Number((calElec + duty + rent + cs - ebReb).toFixed(2));
    const diffCurr = Number((calCurr - extCurr).toFixed(2));

    return {
      estEc: estEc.amount,
      ruleLabel: estEc.ruleLabel,
      ec,
      diffEc,
      matchEc: estEc.amount === 0 ? ec === 0 : Math.abs(diffEc) <= 0.5,
      calElec,
      extElec,
      diffElec,
      matchElec: Math.abs(diffElec) <= 0.05,
      calCurr,
      extCurr,
      diffCurr,
      matchCurr: Math.abs(diffCurr) <= 0.05,
    };
  }, [billForm]);

  const handleComputeEcFromUnits = () => {
    const est = computeEstimatedEnergyCharge(billForm);
    setBillForm((prev) => ({
      ...prev,
      energy_charges: est.amount,
    }));
  };

  const handleRecalculateTotals = () => {
    setBillForm((prev) => {
      const ec = toNum(prev.energy_charges);
      const dem = toNum(prev.demand_charge);
      const todInc = toNum(prev.tod_incentive);
      const todSur = toNum(prev.tod_surcharge);
      const elecCharge = Number((ec + dem + todInc + todSur).toFixed(2));

      const duty = toNum(prev.electricity_duty);
      const rent = toNum(prev.meter_rent);
      const cs = toNum(prev.customer_service_charge);
      const ebReb = toNum(prev.ebill_rebate);
      const currTotal = Number((elecCharge + duty + rent + cs - ebReb).toFixed(2));

      const dps = toNum(prev.dps_rs);
      const netBefore = Number((currTotal + dps).toFixed(2));
      const promptReb = Math.abs(toNum(prev.prompt_rebate));
      const netAfter = Number(
        (promptReb > 0 ? Math.max(0, netBefore - promptReb) : netBefore).toFixed(2)
      );

      return {
        ...prev,
        electricity_charges: elecCharge,
        current_total: currTotal,
        net_payable_amount_before_rbt_dt_rs: netBefore,
        total_amount_payable: netBefore,
        net_payable_amount_after_rbt_dt_rs: netAfter,
      };
    });
  };

  const buildBillPayload = (): Record<string, any> => {
    const numericFields = [
      'sanctioned_load_kw', 'security_deposit', 'md', 'md_kw', 'md_kva',
      'cuml_md_kw', 'cuml_md_kva', 'slab_normal_kwh', 'slab_peak_kwh', 'slab_solar_kwh',
      'total_billed_kwh', 'energy_charges', 'demand_charge', 'tod_incentive', 'tod_surcharge',
      'electricity_charges', 'electricity_duty', 'meter_rent', 'customer_service_charge',
      'dps_rs', 'current_total', 'prompt_rebate',
      'net_payable_amount_before_rbt_dt_rs', 'net_payable_amount_after_rbt_dt_rs',
      'total_amount_payable',
    ];
    const out: Record<string, any> = {
      ...billForm,
      bill_number: String(billForm.bill_number || '').trim(),
      consumer_account_no: String(billForm.consumer_account_no || '').trim(),
      bill_month: String(billForm.bill_month || '').trim(),
      bill_basis: String(billForm.bill_basis || 'ACTUAL').trim().toUpperCase(),
      toll_plaza_id: String(billForm.toll_plaza_id || 'TP01').trim().toUpperCase(),
      bill_type: String(billForm.bill_type || 'LT').trim().toUpperCase(),
      consumer_scope: String(billForm.consumer_scope || 'HIGHWAY').trim().toUpperCase(),
      verification_status: String(billForm.verification_status || 'MANUALLY_VERIFIED').trim().toUpperCase(),
      source_filename: String(billForm.source_filename || 'Manual_Entry_UI').trim(),
      edited_by: String(billForm.edited_by || 'admin@srtpl.com').trim() || 'admin@srtpl.com',
      edit_notes: String(billForm.edit_notes || '').trim(),
      cal_energy_charges: liveAudit.estEc || liveAudit.ec,
      diff_energy_charges: liveAudit.estEc ? liveAudit.diffEc : 0,
      cal_electricity_charges: liveAudit.calElec,
      diff_electricity_charges: liveAudit.diffElec,
      cal_current_total: liveAudit.calCurr,
      diff_current_total: liveAudit.diffCurr,
    };
    for (const k of numericFields) {
      out[k] = Number(toNum(out[k]).toFixed(2));
    }
    delete out.ebill_rebate;
    return out;
  };

  const upsertSessionEntry = (entry: SessionSubmission, oldDocOrId?: string) => {
    setSessionEntries((prev) => {
      const filtered = prev.filter(
        (x) => x.id !== entry.id && (!oldDocOrId || (x.docNo !== oldDocOrId && x.id !== oldDocOrId))
      );
      return [entry, ...filtered];
    });
  };

  const handleSubmitBill = async (action: 'post' | 'hold' | 'update') => {
    setFeedback(null);
    const payload = buildBillPayload();
    if (!payload.bill_number && action !== 'hold') {
      setFeedback({ type: 'error', text: 'Bill Number is required.' });
      return;
    }
    if (!payload.consumer_account_no) {
      setFeedback({ type: 'error', text: 'Please select a Consumer A/C No. from the 60-Consumer dropdown.' });
      return;
    }
    if (!payload.bill_month) {
      setFeedback({ type: 'error', text: 'Please select a Bill Month (MM/YYYY).' });
      return;
    }
    if (action !== 'hold' && payload.total_amount_payable <= 0) {
      setFeedback({
        type: 'error',
        text: 'Total Amount Payable must be greater than ₹0.00 (use "Auto-Recalculate Totals" or enter amount).',
      });
      return;
    }

    setSubmitting(action);
    try {
      const isEditingBill = editingTarget && editingTarget.kind === 'BILL';
      if (isEditingBill && editingTarget.status === 'POSTED' && action === 'update') {
        const res = await api.updateBill(editingTarget.originalKey, {
          ...payload,
          edit_notes: payload.edit_notes || 'Updated from Manual Entry Studio',
        });
        const finalBillNo = String(res?.bill_number || payload.bill_number);
        upsertSessionEntry(
          {
            id: `${finalBillNo}-${Date.now()}`,
            kind: 'BILL',
            status: 'POSTED',
            docNo: finalBillNo,
            consumerNo: payload.consumer_account_no,
            billMonth: payload.bill_month,
            amount: payload.total_amount_payable,
            timestamp: new Date().toLocaleTimeString(),
            note: `${payload.verification_status} · EDITED`,
            payloadSnapshot: { ...billForm, ...payload, bill_number: finalBillNo },
          },
          editingTarget.originalKey
        );
        setEditingTarget(null);
        setBillForm(createInitialBillForm());
        setFeedback({
          type: 'success',
          text: `Updated Energy Bill #${finalBillNo} (A/C ${payload.consumer_account_no}, ${payload.bill_month}, ${fmtRs(payload.total_amount_payable)}) in Supabase.`,
        });
      } else if (isEditingBill && editingTarget.status === 'HELD' && action === 'hold') {
        await api.updateReviewCandidate(editingTarget.originalKey, { ...billForm, ...payload, item_kind: 'BILL' });
        upsertSessionEntry(
          {
            id: editingTarget.originalKey,
            kind: 'BILL',
            status: 'HELD',
            docNo: payload.bill_number || 'DRAFT',
            consumerNo: payload.consumer_account_no,
            billMonth: payload.bill_month,
            amount: payload.total_amount_payable,
            timestamp: new Date().toLocaleTimeString(),
            note: 'Held Draft Updated',
            payloadSnapshot: { ...billForm, ...payload },
          },
          editingTarget.originalKey
        );
        setEditingTarget(null);
        setBillForm(createInitialBillForm());
        setFeedback({
          type: 'success',
          text: `Updated Held Bill Draft ${payload.bill_number || editingTarget.originalKey} in Review Queue.`,
        });
      } else if (isEditingBill && editingTarget.status === 'HELD' && action === 'post') {
        await api.postReviewCandidate(editingTarget.originalKey, { ...billForm, ...payload, item_kind: 'BILL' });
        upsertSessionEntry(
          {
            id: `${payload.bill_number}-${Date.now()}`,
            kind: 'BILL',
            status: 'POSTED',
            docNo: payload.bill_number,
            consumerNo: payload.consumer_account_no,
            billMonth: payload.bill_month,
            amount: payload.total_amount_payable,
            timestamp: new Date().toLocaleTimeString(),
            note: 'POSTED FROM DRAFT',
            payloadSnapshot: { ...billForm, ...payload },
          },
          editingTarget.originalKey
        );
        setEditingTarget(null);
        setBillForm(createInitialBillForm());
        setFeedback({
          type: 'success',
          text: `Verified & Posted Held Draft #${payload.bill_number} to official Energy Bills register.`,
        });
      } else if (action === 'hold') {
        const res = await api.holdManualEntry({
          ...billForm,
          ...payload,
          item_kind: 'BILL',
          exception_reason: payload.edit_notes || 'Manually held Energy Bill draft from Manual Entry Studio',
        });
        const cid = String(res.candidate_id || Date.now());
        upsertSessionEntry({
          id: cid,
          kind: 'BILL',
          status: 'HELD',
          docNo: payload.bill_number || 'DRAFT',
          consumerNo: payload.consumer_account_no,
          billMonth: payload.bill_month,
          amount: payload.total_amount_payable,
          timestamp: new Date().toLocaleTimeString(),
          note: 'Held in Review Queue',
          payloadSnapshot: { ...billForm, ...payload },
        });
        setFeedback({
          type: 'success',
          text: `Saved Bill ${payload.bill_number || '(Draft)'} for A/C ${payload.consumer_account_no} into Hold & Review Bucket.`,
        });
      } else {
        await api.createBill(payload);
        upsertSessionEntry({
          id: `${payload.bill_number}-${Date.now()}`,
          kind: 'BILL',
          status: 'POSTED',
          docNo: payload.bill_number,
          consumerNo: payload.consumer_account_no,
          billMonth: payload.bill_month,
          amount: payload.total_amount_payable,
          timestamp: new Date().toLocaleTimeString(),
          note: payload.verification_status,
          payloadSnapshot: { ...billForm, ...payload },
        });
        setFeedback({
          type: 'success',
          text: `Posted Energy Bill #${payload.bill_number} (A/C ${payload.consumer_account_no}, ${payload.bill_month}, ${fmtRs(payload.total_amount_payable)}) to Supabase.`,
        });
        setBillForm((prev) => ({
          ...prev,
          bill_number: '',
          slab_normal_kwh: 0,
          slab_peak_kwh: 0,
          slab_solar_kwh: 0,
          total_billed_kwh: 0,
          energy_charges: 0,
          demand_charge: 0,
          tod_incentive: 0,
          tod_surcharge: 0,
          electricity_charges: 0,
          electricity_duty: 0,
          meter_rent: 0,
          customer_service_charge: 0,
          ebill_rebate: 0,
          dps_rs: 0,
          current_total: 0,
          prompt_rebate: 0,
          net_payable_amount_before_rbt_dt_rs: 0,
          net_payable_amount_after_rbt_dt_rs: 0,
          total_amount_payable: 0,
          edit_notes: '',
        }));
      }
      await loadLookups(true);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || `Failed to save Energy Bill.`,
      });
    } finally {
      setSubmitting(null);
    }
  };

  const handleSubmitReceipt = async (action: 'post' | 'hold' | 'update') => {
    setFeedback(null);
    const rNo = String(receiptForm.receipt_no || '').trim();
    const cNo = String(receiptForm.consumer_no || '').trim();
    const bm = String(receiptForm.bill_month || '').trim();
    const amt = Number(toNum(receiptForm.amount_paid).toFixed(2));

    if (!rNo && action !== 'hold') {
      setFeedback({ type: 'error', text: 'Receipt Number is required.' });
      return;
    }
    if (!cNo) {
      setFeedback({ type: 'error', text: 'Please select a Consumer A/C No. from the 60-Consumer dropdown.' });
      return;
    }
    if (!bm) {
      setFeedback({ type: 'error', text: 'Please select a Bill Month (MM/YYYY).' });
      return;
    }
    if (action !== 'hold' && amt <= 0) {
      setFeedback({ type: 'error', text: 'Amount Paid (₹) must be greater than zero.' });
      return;
    }

    const payload = {
      receipt_no: rNo,
      consumer_no: cNo,
      account_no: String(receiptForm.account_no || cNo).trim() || cNo,
      consumer_name: String(receiptForm.consumer_name || 'M/S. L & T SAMBALPUR ROURKELA TOLLWAY LTD').trim(),
      bill_month: bm,
      collections_date: String(receiptForm.collections_date || '').trim(),
      amount_paid: amt,
      payment_type: String(receiptForm.payment_type || 'NEFT').trim().toUpperCase(),
      transaction_id: String(receiptForm.transaction_id || '').trim(),
      category: String(receiptForm.category || 'PUBLIC LIGHT').trim(),
      source_pdf: String(receiptForm.source_pdf || 'Manual_Entry_UI').trim(),
    };

    setSubmitting(action);
    try {
      const isEditingRcp = editingTarget && editingTarget.kind === 'RECEIPT';
      if (isEditingRcp && editingTarget.status === 'POSTED' && action === 'update') {
        const res = await api.updateReceipt(editingTarget.originalKey, payload);
        const finalRNo = String(res?.receipt_no || payload.receipt_no);
        upsertSessionEntry(
          {
            id: `${finalRNo}-${Date.now()}`,
            kind: 'RECEIPT',
            status: 'POSTED',
            docNo: finalRNo,
            consumerNo: cNo,
            billMonth: bm,
            amount: amt,
            timestamp: new Date().toLocaleTimeString(),
            note: `${payload.payment_type} · EDITED`,
            payloadSnapshot: { ...receiptForm, ...payload, receipt_no: finalRNo },
          },
          editingTarget.originalKey
        );
        setEditingTarget(null);
        setReceiptForm(createInitialReceiptForm());
        setFeedback({
          type: 'success',
          text: `Updated Payment Receipt #${finalRNo} (A/C ${cNo}, ${bm}, ${fmtRs(amt)}) in Supabase.`,
        });
      } else if (isEditingRcp && editingTarget.status === 'HELD' && action === 'hold') {
        await api.updateReviewCandidate(editingTarget.originalKey, {
          ...receiptForm,
          ...payload,
          consumer_account_no: cNo,
          item_kind: 'RECEIPT',
        });
        upsertSessionEntry(
          {
            id: editingTarget.originalKey,
            kind: 'RECEIPT',
            status: 'HELD',
            docNo: rNo || 'DRAFT',
            consumerNo: cNo,
            billMonth: bm,
            amount: amt,
            timestamp: new Date().toLocaleTimeString(),
            note: 'Held Receipt Updated',
            payloadSnapshot: { ...receiptForm, ...payload },
          },
          editingTarget.originalKey
        );
        setEditingTarget(null);
        setReceiptForm(createInitialReceiptForm());
        setFeedback({
          type: 'success',
          text: `Updated Held Receipt Draft ${rNo || editingTarget.originalKey} in Review Queue.`,
        });
      } else if (isEditingRcp && editingTarget.status === 'HELD' && action === 'post') {
        await api.postReviewCandidate(editingTarget.originalKey, {
          ...receiptForm,
          ...payload,
          consumer_account_no: cNo,
          item_kind: 'RECEIPT',
        });
        upsertSessionEntry(
          {
            id: `${rNo}-${Date.now()}`,
            kind: 'RECEIPT',
            status: 'POSTED',
            docNo: rNo,
            consumerNo: cNo,
            billMonth: bm,
            amount: amt,
            timestamp: new Date().toLocaleTimeString(),
            note: `${payload.payment_type} · POSTED FROM DRAFT`,
            payloadSnapshot: { ...receiptForm, ...payload },
          },
          editingTarget.originalKey
        );
        setEditingTarget(null);
        setReceiptForm(createInitialReceiptForm());
        setFeedback({
          type: 'success',
          text: `Verified & Posted Held Receipt #${rNo} to Supabase.`,
        });
      } else if (action === 'hold') {
        const res = await api.holdManualEntry({
          ...receiptForm,
          ...payload,
          consumer_account_no: cNo,
          item_kind: 'RECEIPT',
          exception_reason:
            String(receiptForm.edit_notes || '').trim() ||
            'Manually held Payment Receipt draft from Manual Entry Studio',
        });
        const cid = String(res.candidate_id || Date.now());
        upsertSessionEntry({
          id: cid,
          kind: 'RECEIPT',
          status: 'HELD',
          docNo: rNo || 'DRAFT',
          consumerNo: cNo,
          billMonth: bm,
          amount: amt,
          timestamp: new Date().toLocaleTimeString(),
          note: 'Held in Review Queue',
          payloadSnapshot: { ...receiptForm, ...payload },
        });
        setFeedback({
          type: 'success',
          text: `Saved Receipt ${rNo || '(Draft)'} for A/C ${cNo} into Hold & Review Bucket.`,
        });
      } else {
        await api.createReceipt(payload);
        upsertSessionEntry({
          id: `${rNo}-${Date.now()}`,
          kind: 'RECEIPT',
          status: 'POSTED',
          docNo: rNo,
          consumerNo: cNo,
          billMonth: bm,
          amount: amt,
          timestamp: new Date().toLocaleTimeString(),
          note: payload.payment_type,
          payloadSnapshot: { ...receiptForm, ...payload },
        });
        setFeedback({
          type: 'success',
          text: `Posted Payment Receipt #${rNo} (A/C ${cNo}, ${bm}, ${fmtRs(amt)}) to Supabase.`,
        });
        setReceiptForm((prev) => ({
          ...prev,
          receipt_no: '',
          amount_paid: 0,
          transaction_id: '',
          edit_notes: '',
        }));
      }
      await loadLookups(true);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || `Failed to save Payment Receipt.`,
      });
    } finally {
      setSubmitting(null);
    }
  };

  const dd = lookups?.dropdowns;
  const activeConsumerMeta = mode === 'BILL' ? selectedBillConsumer : selectedReceiptConsumer;
  const isEditingActiveBill = editingTarget && editingTarget.kind === 'BILL';
  const isEditingActiveRcp = editingTarget && editingTarget.kind === 'RECEIPT';

  return (
    <div className="p-2 sm:p-4 space-y-5 max-w-7xl mx-auto text-xs">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <ClipboardPlus className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-slate-100">
                Manual Energy Bill &amp; Receipt Entry Studio
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" />
                {consumers.length || 60} Consumer Master Enforced
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Create or edit Energy Bills &amp; Payment Receipts using extraction-layout dropdowns, auto-filled consumer profiles, live formula checks, and amount fields.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadLookups(true)}
            disabled={loadingLookups}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingLookups ? 'animate-spin' : ''}`} />
            Refresh Lookups
          </button>
          {onNavigateToCrud && (
            <button
              type="button"
              onClick={() => onNavigateToCrud(mode === 'BILL' ? 'bills' : 'receipts')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 transition"
            >
              Open {mode === 'BILL' ? 'Bills' : 'Receipts'} Register
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher + Consumer Search Helper */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2 p-1 rounded-xl bg-slate-950 border border-slate-800 w-fit">
          <button
            type="button"
            onClick={() => {
              setMode('BILL');
              setLoaderSource('BILLS');
              setLoaderSelectedKey('');
              setFeedback(null);
            }}
            className={`px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition ${
              mode === 'BILL'
                ? 'bg-emerald-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileText className="w-4 h-4" />
            Energy Bill Manual Entry
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('RECEIPT');
              setLoaderSource('RECEIPTS');
              setLoaderSelectedKey('');
              setFeedback(null);
            }}
            className={`px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition ${
              mode === 'RECEIPT'
                ? 'bg-indigo-500 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            Payment Receipt Manual Entry
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={consumerSearch}
            onChange={(e) => setConsumerSearch(e.target.value)}
            placeholder="Filter 60 consumers by A/C, plaza, location..."
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 w-64 focus:outline-none focus:border-emerald-500"
          />
          {activeConsumerMeta && (
            <span className="px-3 py-1.5 rounded-xl bg-sky-950/50 border border-sky-500/30 text-sky-300 font-semibold">
              {activeConsumerMeta.toll_plaza_id} · {activeConsumerMeta.bill_type} · {activeConsumerMeta.location || activeConsumerMeta.asset_code}
            </span>
          )}
        </div>
      </div>

      {/* Find & Load Existing Entry to Edit Bar */}
      <div className="bg-slate-900/75 border border-sky-500/30 rounded-2xl p-3.5 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="flex items-center gap-2 shrink-0 text-sky-300 font-bold">
          <Edit3 className="w-4 h-4" />
          <span>Edit Existing / Submitted Entry:</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1">
          <select
            aria-label="Select record source to edit"
            value={loaderSource}
            onChange={(e) => {
              setLoaderSource(e.target.value as 'BILLS' | 'RECEIPTS' | 'HELD');
              setLoaderSelectedKey('');
            }}
            className="bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="BILLS">Posted Bills ({lookups?.existing_bills_index?.length ?? 0})</option>
            <option value="RECEIPTS">Posted Receipts ({lookups?.existing_receipts_index?.length ?? 0})</option>
            <option value="HELD">Held Drafts ({lookups?.held_drafts_index?.length ?? 0})</option>
          </select>

          <div className="relative min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={loaderSearch}
              onChange={(e) => setLoaderSearch(e.target.value)}
              placeholder="Search Bill #, Receipt #, A/C..."
              className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <select
            aria-label="Choose record to edit"
            value={loaderSelectedKey}
            onChange={(e) => setLoaderSelectedKey(e.target.value)}
            className="flex-1 min-w-[260px] bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-100 font-mono"
          >
            <option value="">-- Select record to load for correction --</option>
            {loaderSource === 'BILLS' &&
              existingBillsList.map((b) => (
                <option key={b.bill_number} value={b.bill_number}>
                  {b.bill_number} · A/C {b.consumer_account_no} · {b.bill_month} · {fmtRs(b.total_amount_payable)} ({b.source_filename})
                </option>
              ))}
            {loaderSource === 'RECEIPTS' &&
              existingReceiptsList.map((r) => (
                <option key={r.receipt_no} value={r.receipt_no}>
                  {r.receipt_no} · A/C {r.consumer_no} · {r.bill_month} · {fmtRs(r.amount_paid)} ({r.source_pdf})
                </option>
              ))}
            {loaderSource === 'HELD' &&
              heldDraftsList.map((h) => (
                <option key={h.candidate_id} value={h.candidate_id}>
                  [{h.item_kind || 'BILL'}] {h.receipt_no || h.bill_number || h.candidate_id} · A/C {h.consumer_account_no || '—'} · {h.bill_month || '—'} · {fmtRs(h.amount)}
                </option>
              ))}
          </select>

          <button
            type="button"
            disabled={!loaderSelectedKey || loadingRecord}
            onClick={handleLoadFromSelector}
            className="px-3.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer transition shrink-0"
          >
            <Edit3 className="w-3.5 h-3.5" />
            {loadingRecord ? 'Loading...' : 'Load for Edit'}
          </button>
        </div>
      </div>

      {/* Active Edit Mode Banner */}
      {editingTarget && (
        <div className="p-3.5 rounded-2xl bg-sky-950/50 border border-sky-400/50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-200 font-bold">
            <Edit3 className="w-4 h-4 text-sky-400 shrink-0" />
            <span>
              EDITING {editingTarget.status === 'HELD' ? 'HELD DRAFT' : 'POSTED RECORD'}:{' '}
              {editingTarget.kind} #{editingTarget.docLabel}
            </span>
            <span className="text-[11px] font-normal text-sky-300/80">
              (Corrections will update Supabase in place, including Bill/Receipt #, Consumer, Month, Dropdowns &amp; Amounts)
            </span>
          </div>
          <button
            type="button"
            onClick={() => exitEditMode(true)}
            className="px-3 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Cancel Edit (New Entry)
          </button>
        </div>
      )}

      {/* Feedback */}
      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span className="font-semibold">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-400 hover:text-slate-200 font-bold px-2"
          >
            ✕
          </button>
        </div>
      )}

      {mode === 'BILL' ? (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-5 shadow-xl">
          {/* Live Formula Verification Bar (matches extraction verifier) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-slate-400 font-semibold">
                  1. Energy Charges ({liveAudit.ruleLabel})
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    liveAudit.matchEc
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {liveAudit.matchEc ? 'MATCH ✓' : `Δ ${fmtRs(liveAudit.diffEc)}`}
                </span>
              </div>
              <div className="font-mono text-slate-200 mt-1">
                Entered: {fmtRs(liveAudit.ec)} · Tariff Cal: {fmtRs(liveAudit.estEc)}
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-slate-400 font-semibold">
                  2. Electricity Charge (i)
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    liveAudit.matchElec
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {liveAudit.matchElec ? 'MATCH ✓' : `Δ ${fmtRs(liveAudit.diffElec)}`}
                </span>
              </div>
              <div className="font-mono text-slate-200 mt-1">
                Entered: {fmtRs(liveAudit.extElec)} · Cal: {fmtRs(liveAudit.calElec)}
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-slate-400 font-semibold">
                  3. Current Total (o)
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    liveAudit.matchCurr
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {liveAudit.matchCurr ? 'MATCH ✓' : `Δ ${fmtRs(liveAudit.diffCurr)}`}
                </span>
              </div>
              <div className="font-mono text-slate-200 mt-1">
                Entered: {fmtRs(liveAudit.extCurr)} · Cal: {fmtRs(liveAudit.calCurr)}
              </div>
            </div>
          </div>

          {/* Section 1: Bill Identity, 60-Consumer Dropdown & Classification */}
          <div className="space-y-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
              1. Bill Identity, Consumer Master (60) &amp; Classification Dropdowns
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Bill Number *</label>
                <input
                  value={billForm.bill_number || ''}
                  onChange={(e) => setBillField('bill_number', e.target.value)}
                  placeholder="e.g. 416010710261396508"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="sm:col-span-2 md:col-span-2">
                <label className="block text-slate-400 mb-1 font-semibold">
                  Consumer A/C No. (Strict 60 Master Dropdown) *
                </label>
                <select
                  aria-label="Consumer Account Number"
                  value={billForm.consumer_account_no || ''}
                  onChange={(e) => handleSelectBillConsumer(e.target.value)}
                  className="w-full bg-slate-800 border border-sky-500/40 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                >
                  <option value="">-- Select Authorized Consumer ({filteredConsumers.length} shown) --</option>
                  {Object.entries(groupedConsumers).map(([plaza, list]) =>
                    list.length > 0 ? (
                      <optgroup key={plaza} label={`${plaza} (${list.length} Consumers)`}>
                        {list.map((c) => (
                          <option key={c.consumer_account_no} value={c.consumer_account_no}>
                            {c.consumer_account_no} — {c.bill_type} · {c.location || c.asset_code} ({c.asset_code})
                          </option>
                        ))}
                      </optgroup>
                    ) : null
                  )}
                </select>
              </div>

              <SelectOrCustomField
                label="Bill Month (MM/YYYY) *"
                value={billForm.bill_month || ''}
                options={dd?.bill_months || []}
                onChange={(v) => setBillField('bill_month', v)}
                placeholder="MM/YYYY"
                emptyLabel="-- Select Month --"
              />

              <SelectOrCustomField
                label="Bill Basis"
                value={billForm.bill_basis || 'ACTUAL'}
                options={dd?.bill_basis || ['ACTUAL', 'PROVISIONAL', 'AVERAGE']}
                onChange={(v) => setBillField('bill_basis', v)}
                allowCustom={false}
              />

              <SelectOrCustomField
                label="Toll Plaza"
                value={billForm.toll_plaza_id || 'TP01'}
                options={dd?.toll_plazas || ['TP01', 'TP02', 'TP03']}
                onChange={(v) => setBillField('toll_plaza_id', v)}
                allowCustom={false}
              />

              <SelectOrCustomField
                label="Feeder Type"
                value={billForm.bill_type || 'LT'}
                options={dd?.bill_types || ['HT', 'LT']}
                onChange={(v) => setBillField('bill_type', v)}
                allowCustom={false}
              />

              <SelectOrCustomField
                label="Consumer Scope"
                value={billForm.consumer_scope || 'HIGHWAY'}
                options={dd?.consumer_scopes || ['PLAZA', 'HIGHWAY']}
                onChange={(v) => setBillField('consumer_scope', v)}
                allowCustom={false}
              />

              <SelectOrCustomField
                label="Tariff Category"
                value={billForm.tariff_category || ''}
                options={dd?.tariff_categories || []}
                onChange={(v) => setBillField('tariff_category', v)}
              />

              <SelectOrCustomField
                label="Tariff Type"
                value={billForm.tariff_type || ''}
                options={dd?.tariff_types || []}
                onChange={(v) => setBillField('tariff_type', v)}
              />

              <SelectOrCustomField
                label="Contract Demand"
                value={billForm.contract_demand || ''}
                options={dd?.contract_demands || []}
                onChange={(v) => setBillField('contract_demand', v)}
              />

              <SelectOrCustomField
                label="Meter Sl. No."
                value={billForm.meter_sl_no || ''}
                options={dd?.meter_numbers || []}
                onChange={(v) => setBillField('meter_sl_no', v)}
                placeholder="Enter Meter Serial No."
              />

              <SelectOrCustomField
                label="Bill Days / Months"
                value={billForm.bill_days || '30/1.0000'}
                options={dd?.bill_days_options || ['28/1.0000', '29/1.0000', '30/1.0000', '31/1.0000']}
                onChange={(v) => setBillField('bill_days', v)}
              />

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Sanctioned Load (kW)</label>
                <input
                  type="number"
                  step="0.01"
                  value={billForm.sanctioned_load_kw ?? 0}
                  onChange={(e) => setBillField('sanctioned_load_kw', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Security Deposit (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  value={billForm.security_deposit ?? 0}
                  onChange={(e) => setBillField('security_deposit', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Units & Amount / Calculation Fields */}
          <div className="space-y-3 pt-2 border-t border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                2. Units, Charges &amp; Payable Amount Entry Fields
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleComputeEcFromUnits}
                  className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Fill Energy Charge from Units &amp; Tariff
                </button>
                <button
                  type="button"
                  onClick={handleRecalculateTotals}
                  className="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  Auto-Recalculate Totals from Breakdown
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Slab Normal (kWh/kVAh)</label>
                <input
                  type="number"
                  step="0.01"
                  value={billForm.slab_normal_kwh ?? 0}
                  onChange={(e) => handleSlabChange('slab_normal_kwh', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Slab Peak (kWh/kVAh)</label>
                <input
                  type="number"
                  step="0.01"
                  value={billForm.slab_peak_kwh ?? 0}
                  onChange={(e) => handleSlabChange('slab_peak_kwh', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Slab Solar (kWh/kVAh)</label>
                <input
                  type="number"
                  step="0.01"
                  value={billForm.slab_solar_kwh ?? 0}
                  onChange={(e) => handleSlabChange('slab_solar_kwh', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Total Billed Units</label>
                <input
                  type="number"
                  step="0.01"
                  value={billForm.total_billed_kwh ?? 0}
                  onChange={(e) => handleTotalUnitsChange(e.target.value)}
                  className="w-full bg-slate-800 border border-sky-500/40 rounded-xl px-3 py-2 text-sky-300 font-mono font-bold"
                />
              </div>

              {(
                [
                  ['energy_charges', 'Energy Charges (a) (₹)'],
                  ['demand_charge', 'Demand / MMFC (₹)'],
                  ['tod_incentive', 'TOD Incentive (₹)'],
                  ['tod_surcharge', 'TOD Surcharge (₹)'],
                  ['electricity_charges', 'Electricity Charge (i) (₹)'],
                  ['electricity_duty', 'Electricity Duty (j) (₹)'],
                  ['meter_rent', 'Meter Rent (k) (₹)'],
                  ['customer_service_charge', 'Customer Service (l) (₹)'],
                  ['ebill_rebate', 'E-Bill Rebate (₹)'],
                  ['dps_rs', 'DPS Penalty (₹)'],
                  ['current_total', 'Current Total (o) (₹)'],
                  ['prompt_rebate', 'Prompt Rebate (₹)'],
                  ['net_payable_amount_before_rbt_dt_rs', 'Net Before Rebate (₹)'],
                  ['net_payable_amount_after_rbt_dt_rs', 'Net After Rebate (₹)'],
                  ['total_amount_payable', 'Total Amount Payable (₹) *'],
                ] as [string, string][]
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-slate-400 mb-1 font-semibold">{label}</label>
                  <input
                    type="number"
                    step="0.01"
                    value={billForm[field] ?? 0}
                    onChange={(e) => setBillField(field, e.target.value)}
                    className={`w-full bg-slate-800 border rounded-xl px-3 py-2 font-mono focus:outline-none ${
                      field === 'total_amount_payable'
                        ? 'border-emerald-500/60 text-emerald-300 font-bold bg-emerald-950/20'
                        : 'border-slate-700 text-slate-100 focus:border-sky-500'
                    }`}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Section 3: Dates, Division Dropdowns & Demand Readings */}
          <div className="space-y-3 pt-2 border-t border-slate-800">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              3. Dates, Division Hierarchy &amp; Demand Readings
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Bill Issue Date</label>
                <input
                  value={billForm.bill_issue_date || ''}
                  onChange={(e) => setBillField('bill_issue_date', e.target.value)}
                  placeholder="DD/MM/YYYY"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Rebate Date</label>
                <input
                  value={billForm.rebate_date || ''}
                  onChange={(e) => setBillField('rebate_date', e.target.value)}
                  placeholder="DD/MM/YYYY"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Due Date</label>
                <input
                  value={billForm.due_date || ''}
                  onChange={(e) => setBillField('due_date', e.target.value)}
                  placeholder="DD/MM/YYYY"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>

              <SelectOrCustomField
                label="Bill Period"
                value={billForm.bill_period || ''}
                options={[
                  buildBillPeriodPreset(billForm.bill_month),
                  ...(dd?.bill_months || []).slice(0, 6).map(buildBillPeriodPreset),
                ]}
                onChange={(v) => setBillField('bill_period', v)}
                placeholder="DD/MM/YYYY - DD/MM/YYYY"
              />

              <SelectOrCustomField
                label="Division"
                value={billForm.division || ''}
                options={dd?.divisions || []}
                onChange={(v) => setBillField('division', v)}
              />

              <SelectOrCustomField
                label="Sub-Division"
                value={billForm.sub_division || ''}
                options={dd?.sub_divisions || []}
                onChange={(v) => setBillField('sub_division', v)}
              />

              <SelectOrCustomField
                label="Section"
                value={billForm.section || ''}
                options={dd?.sections || []}
                onChange={(v) => setBillField('section', v)}
              />

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">MD / MD-KW / MD-KVA</label>
                <div className="grid grid-cols-3 gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    value={billForm.md ?? 0}
                    onChange={(e) => setBillField('md', e.target.value)}
                    placeholder="MD"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2 py-2 text-slate-100 font-mono"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={billForm.md_kw ?? 0}
                    onChange={(e) => setBillField('md_kw', e.target.value)}
                    placeholder="KW"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2 py-2 text-slate-100 font-mono"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={billForm.md_kva ?? 0}
                    onChange={(e) => setBillField('md_kva', e.target.value)}
                    placeholder="KVA"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2 py-2 text-slate-100 font-mono"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section 4: Verification Status & Audit Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
            <SelectOrCustomField
              label="Verification Status"
              value={billForm.verification_status || 'MANUALLY_VERIFIED'}
              options={dd?.verification_statuses || ['MANUALLY_VERIFIED', 'VERIFIED_MATCH', 'CORRECTED']}
              onChange={(v) => setBillField('verification_status', v)}
              allowCustom={false}
            />
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Entered / Verified By</label>
              <input
                value={billForm.edited_by || 'admin@srtpl.com'}
                onChange={(e) => setBillField('edited_by', e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Audit / Entry Notes</label>
              <input
                value={billForm.edit_notes || ''}
                onChange={(e) => setBillField('edit_notes', e.target.value)}
                placeholder="Optional note or portal reference..."
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
              />
            </div>
          </div>

          {/* Actions Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={() => (isEditingActiveBill ? exitEditMode(true) : setBillForm(createInitialBillForm()))}
              disabled={submitting !== null}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {isEditingActiveBill ? 'Cancel Edit' : 'Reset Bill Form'}
            </button>
            <div className="flex flex-wrap items-center gap-2.5">
              {isEditingActiveBill && editingTarget.status === 'POSTED' ? (
                <button
                  type="button"
                  onClick={() => void handleSubmitBill('update')}
                  disabled={submitting !== null}
                  className="px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black inline-flex items-center gap-1.5 shadow-lg shadow-sky-500/20 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {submitting === 'update' ? 'Updating Bill...' : 'Update Energy Bill in Database'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleSubmitBill('hold')}
                    disabled={submitting !== null}
                    className="px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {submitting === 'hold'
                      ? 'Saving Draft...'
                      : isEditingActiveBill
                      ? 'Save Held Draft Edits'
                      : 'Save to Hold & Review Bucket'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSubmitBill('post')}
                    disabled={submitting !== null}
                    className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black inline-flex items-center gap-1.5 shadow-lg shadow-emerald-500/20 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {submitting === 'post' ? 'Posting Bill...' : 'Verify & Post Energy Bill'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Payment Receipt Manual Entry Form */
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-5 shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-indigo-300 flex items-center gap-2">
                <CreditCard className="w-4 h-4" />
                Payment Receipt Extraction Format Entry
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Select Consumer A/C No., Bill Month, Payment Mode, Consumer Name &amp; Category via dropdowns, then enter Amount Paid &amp; Receipt reference.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Receipt No. *</label>
              <input
                value={receiptForm.receipt_no || ''}
                onChange={(e) => setReceiptForm((prev) => ({ ...prev, receipt_no: e.target.value }))}
                placeholder="e.g. 657623130426HDFC0099"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-slate-400 mb-1 font-semibold">
                Consumer A/C No. (Strict 60 Master Dropdown) *
              </label>
              <select
                aria-label="Receipt Consumer Account Number"
                value={receiptForm.consumer_no || ''}
                onChange={(e) => handleSelectReceiptConsumer(e.target.value)}
                className="w-full bg-slate-800 border border-indigo-500/40 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
              >
                <option value="">-- Select Authorized Consumer ({filteredConsumers.length} shown) --</option>
                {Object.entries(groupedConsumers).map(([plaza, list]) =>
                  list.length > 0 ? (
                    <optgroup key={plaza} label={`${plaza} (${list.length} Consumers)`}>
                      {list.map((c) => (
                        <option key={c.consumer_account_no} value={c.consumer_account_no}>
                          {c.consumer_account_no} — {c.bill_type} · {c.location || c.asset_code} ({c.asset_code})
                        </option>
                      ))}
                    </optgroup>
                  ) : null
                )}
              </select>
            </div>

            <SelectOrCustomField
              label="Bill Month (MM/YYYY) *"
              value={receiptForm.bill_month || ''}
              options={dd?.bill_months || []}
              onChange={(v) => setReceiptForm((prev) => ({ ...prev, bill_month: v }))}
            />

            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Amount Paid (₹) *</label>
              <input
                type="number"
                step="0.01"
                value={receiptForm.amount_paid ?? 0}
                onChange={(e) => setReceiptForm((prev) => ({ ...prev, amount_paid: e.target.value }))}
                className="w-full bg-emerald-950/25 border border-emerald-500/60 rounded-xl px-3 py-2 text-emerald-300 font-mono font-bold focus:outline-none focus:border-emerald-400"
              />
            </div>

            <SelectOrCustomField
              label="Payment Mode *"
              value={receiptForm.payment_type || 'NEFT'}
              options={dd?.payment_types || ['NEFT', 'RTGS', 'ONLINE', 'UPI', 'IMPS', 'CHEQUE', 'DD', 'SD', 'CASH']}
              onChange={(v) => setReceiptForm((prev) => ({ ...prev, payment_type: v.toUpperCase() }))}
            />

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-slate-400 font-semibold">Collections Date</label>
                <button
                  type="button"
                  onClick={() =>
                    setReceiptForm((prev) => ({ ...prev, collections_date: todayFormatted('-') }))
                  }
                  className="text-[10px] font-semibold text-sky-400 hover:text-sky-300"
                >
                  Today
                </button>
              </div>
              <input
                value={receiptForm.collections_date || ''}
                onChange={(e) =>
                  setReceiptForm((prev) => ({ ...prev, collections_date: e.target.value }))
                }
                placeholder="DD-MM-YYYY"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Transaction / UTR ID</label>
              <input
                value={receiptForm.transaction_id || ''}
                onChange={(e) =>
                  setReceiptForm((prev) => ({ ...prev, transaction_id: e.target.value }))
                }
                placeholder="Bank UTR / Reference No."
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Account No. (Auto-Linked)</label>
              <input
                value={receiptForm.account_no || ''}
                onChange={(e) => setReceiptForm((prev) => ({ ...prev, account_no: e.target.value }))}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-300 font-mono"
              />
            </div>

            <SelectOrCustomField
              label="Consumer Name"
              value={receiptForm.consumer_name || ''}
              options={dd?.consumer_names || []}
              onChange={(v) => setReceiptForm((prev) => ({ ...prev, consumer_name: v }))}
              className="sm:col-span-2"
            />

            <SelectOrCustomField
              label="Category"
              value={receiptForm.category || 'PUBLIC LIGHT'}
              options={dd?.receipt_categories || ['PUBLIC LIGHT', 'SPECIFIED PUBLIC PURPOSE']}
              onChange={(v) => setReceiptForm((prev) => ({ ...prev, category: v }))}
            />

            <SelectOrCustomField
              label="Source Reference"
              value={receiptForm.source_pdf || 'Manual_Entry_UI'}
              options={dd?.receipt_sources || ['Manual_Entry_UI', 'Official_Receipt_Portal', 'NEFT_Bank_Statement']}
              onChange={(v) => setReceiptForm((prev) => ({ ...prev, source_pdf: v }))}
            />

            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Entered By</label>
              <input
                value={receiptForm.edited_by || 'admin@srtpl.com'}
                onChange={(e) => setReceiptForm((prev) => ({ ...prev, edited_by: e.target.value }))}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Audit / Entry Notes</label>
              <input
                value={receiptForm.edit_notes || ''}
                onChange={(e) => setReceiptForm((prev) => ({ ...prev, edit_notes: e.target.value }))}
                placeholder="Optional note or UTR comment..."
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
              />
            </div>
          </div>

          {/* Pending Unpaid Bills Helper */}
          {matchingUnpaidBills.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-amber-950/25 border border-amber-500/30 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                Unpaid / Pending Bills Found for A/C {receiptForm.consumer_no} (Click to Auto-Fill Month &amp; Amount)
              </div>
              <div className="flex flex-wrap gap-2">
                {matchingUnpaidBills.map((ub) => (
                  <button
                    key={`${ub.bill_month}-${ub.bill_number}`}
                    type="button"
                    onClick={() =>
                      setReceiptForm((prev) => ({
                        ...prev,
                        bill_month: ub.bill_month,
                        amount_paid: ub.outstanding_balance || ub.total_amount_payable,
                      }))
                    }
                    className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-amber-500/40 text-amber-200 font-mono text-[11px] transition cursor-pointer"
                  >
                    {ub.bill_month} · Bill #{ub.bill_number} · Pending {fmtRs(ub.outstanding_balance)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Actions Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={() => (isEditingActiveRcp ? exitEditMode(true) : setReceiptForm(createInitialReceiptForm()))}
              disabled={submitting !== null}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {isEditingActiveRcp ? 'Cancel Edit' : 'Reset Receipt Form'}
            </button>
            <div className="flex flex-wrap items-center gap-2.5">
              {isEditingActiveRcp && editingTarget.status === 'POSTED' ? (
                <button
                  type="button"
                  onClick={() => void handleSubmitReceipt('update')}
                  disabled={submitting !== null}
                  className="px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black inline-flex items-center gap-1.5 shadow-lg shadow-sky-500/20 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {submitting === 'update' ? 'Updating Receipt...' : 'Update Payment Receipt in Database'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleSubmitReceipt('hold')}
                    disabled={submitting !== null}
                    className="px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {submitting === 'hold'
                      ? 'Saving Draft...'
                      : isEditingActiveRcp
                      ? 'Save Held Draft Edits'
                      : 'Save to Hold & Review Bucket'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSubmitReceipt('post')}
                    disabled={submitting !== null}
                    className="px-5 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-black inline-flex items-center gap-1.5 shadow-lg shadow-indigo-500/20 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {submitting === 'post' ? 'Posting Receipt...' : 'Post Payment Receipt'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Session Submissions Log with 1-Click Edit Button */}
      {sessionEntries.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Recent Entries Submitted This Session ({sessionEntries.length})
            </h3>
            <span className="text-[11px] text-slate-500">Click Edit on any row to fix mistakes in place</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Document No.</th>
                  <th className="px-4 py-2.5">Consumer A/C No.</th>
                  <th className="px-4 py-2.5">Bill Month</th>
                  <th className="px-4 py-2.5 text-right">Amount (₹)</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {sessionEntries.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2 text-slate-400">{item.timestamp}</td>
                    <td className="px-4 py-2 font-bold text-slate-200">{item.kind}</td>
                    <td className="px-4 py-2 text-sky-300">{item.docNo}</td>
                    <td className="px-4 py-2 text-slate-200">{item.consumerNo}</td>
                    <td className="px-4 py-2 text-slate-300">{item.billMonth}</td>
                    <td className="px-4 py-2 text-right font-bold text-emerald-300">
                      {fmtRs(item.amount)}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          item.status === 'POSTED'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {item.status} · {item.note}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right font-sans">
                      <button
                        type="button"
                        disabled={loadingRecord}
                        onClick={() =>
                          void loadEntryForEdit(
                            item.kind,
                            item.status,
                            item.status === 'HELD' ? item.id : item.docNo,
                            item.payloadSnapshot
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-sky-500/15 hover:bg-sky-500/30 text-sky-300 border border-sky-500/30 cursor-pointer transition"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
