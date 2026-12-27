import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { ReviewQueueItem } from '../types';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  CreditCard,
  Save,
  Send,
  X,
} from 'lucide-react';

interface ReviewEditPostModalProps {
  item: ReviewQueueItem | null;
  consumers?: any[];
  onClose: () => void;
  onCompleted: (action: 'saved' | 'posted', message: string) => void | Promise<void>;
}

const pickVal = (src: Record<string, any>, raw: Record<string, any>, keys: string[], fallback: any = '') => {
  for (const k of keys) {
    if (src[k] !== undefined && src[k] !== null && String(src[k]).trim() !== '') {
      return src[k];
    }
    if (raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== '') {
      return raw[k];
    }
  }
  return fallback;
};

const toNum = (v: any): number => {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const cleaned = String(v).replace(/,/g, '').trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
};

const fmtRs = (n: number) =>
  `₹${(Number.isFinite(n) ? n : 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const detectItemKind = (item: ReviewQueueItem): 'BILL' | 'RECEIPT' => {
  const raw = (item.raw_payload && typeof item.raw_payload === 'object' ? item.raw_payload : {}) as Record<string, any>;
  const k = String(item.item_kind || raw.item_kind || '').toUpperCase();
  if (k === 'RECEIPT') return 'RECEIPT';
  if (k === 'BILL') return 'BILL';
  if ((item.receipt_no || raw['Receipt No']) && !item.bill_number && !raw['Bill Number']) return 'RECEIPT';
  return 'BILL';
};

const buildInitialForm = (item: ReviewQueueItem): Record<string, any> => {
  const raw = (item.raw_payload && typeof item.raw_payload === 'object' ? item.raw_payload : {}) as Record<string, any>;
  const itemKind = detectItemKind(item);

  if (itemKind === 'RECEIPT') {
    const amtPaid = toNum(pickVal(item, raw, ['amount_paid', 'Amount Paid', 'amount'], 0));
    const cno = String(
      pickVal(item, raw, ['consumer_no', 'Consumer No', 'consumer_account_no', 'account_no', 'Account NO'], ''),
    );
    return {
      item_kind: 'RECEIPT',
      receipt_no: String(pickVal(item, raw, ['receipt_no', 'Receipt No'], '')),
      consumer_no: cno,
      consumer_account_no: cno,
      account_no: String(pickVal(item, raw, ['account_no', 'Account NO', 'consumer_no'], cno)),
      consumer_name: String(pickVal(item, raw, ['consumer_name', 'Consumer Name'], 'SRTPL')),
      bill_month: String(pickVal(item, raw, ['bill_month', 'Bill Month'], '')),
      collections_date: String(pickVal(item, raw, ['collections_date', 'Collections Date'], '')),
      amount_paid: amtPaid,
      payment_type: String(pickVal(item, raw, ['payment_type', 'Payment Type', 'payment_mode'], 'ONLINE')).toUpperCase(),
      transaction_id: String(pickVal(item, raw, ['transaction_id', 'Transaction ID'], '')),
      category: String(pickVal(item, raw, ['category', 'Category'], 'PUBLIC LIGHT')),
      edited_by: String(pickVal(item, raw, ['edited_by'], 'admin@srtpl.com')),
      edit_notes: String(pickVal(item, raw, ['edit_notes'], '')),
    };
  }

  const slabNormal = toNum(pickVal(item, raw, ['slab_normal_kwh', 'Slab Normal - KWH', 'Slab 1 - KWH'], 0));
  const slabPeak = toNum(pickVal(item, raw, ['slab_peak_kwh', 'Slab Peak - KWH'], 0));
  const slabSolar = toNum(pickVal(item, raw, ['slab_solar_kwh', 'Slab Solar - KWH'], 0));
  const totalUnitsRaw = toNum(pickVal(item, raw, ['total_billed_kwh', 'units', 'Total Billed Units'], 0));
  const totalUnits = totalUnitsRaw > 0 ? totalUnitsRaw : Number((slabNormal + slabPeak + slabSolar).toFixed(2));

  const energyCharges = toNum(pickVal(item, raw, ['energy_charges', 'a. Energy Charges', 'Energy Charges'], 0));
  const demandCharge = toNum(pickVal(item, raw, ['demand_charge', 'Demand Charge / MMFC'], 0));
  const todIncentive = toNum(pickVal(item, raw, ['tod_incentive'], 0));
  const todSurcharge = toNum(pickVal(item, raw, ['tod_surcharge'], 0));
  const electricityCharges = toNum(pickVal(item, raw, ['electricity_charges', 'Electricity Charge (i)'], 0));
  const electricityDuty = toNum(pickVal(item, raw, ['electricity_duty', 'Electricity Duty (j)'], 0));
  const meterRent = toNum(pickVal(item, raw, ['meter_rent', 'Meter Rent (k)', 'Meter Rent', 'meter_rent_rs', 'Meter Rent (₹)'], 0));
  const customerService = toNum(
    pickVal(
      item,
      raw,
      ['customer_service_charge', 'Customer Service Charge (l)', 'Customer Service Charge', 'Customer Service', 'customer_service_charge_rs', 'Customer Service (₹)'],
      0,
    ),
  );
  const ebillRebate = toNum(pickVal(item, raw, ['ebill_rebate', 'EBill Rebate'], 0));
  const dpsRs = toNum(pickVal(item, raw, ['dps_rs', 'DPS(Rs.)'], 0));
  const currentTotal = toNum(pickVal(item, raw, ['current_total', 'Current Total (o)'], 0));
  const promptRebate = Math.abs(toNum(pickVal(item, raw, ['prompt_rebate', 'Rebate Allowable'], 0)));
  const totalPayable = toNum(
    pickVal(item, raw, ['total_amount_payable', 'net_payable_amount_before_rbt_dt_rs', 'amount', 'Net Payable Amount Before Rbt. Dt.(Rs.)'], currentTotal),
  );
  const netBeforeRebate = toNum(
    pickVal(item, raw, ['net_payable_amount_before_rbt_dt_rs', 'total_amount_payable', 'Net Payable Amount Before Rbt. Dt.(Rs.)'], totalPayable),
  );
  const netAfterRebate = toNum(
    pickVal(
      item,
      raw,
      ['net_payable_amount_after_rbt_dt_rs', 'net_after_rebate', 'Net Payable Amount After Rbt. Dt.(Rs.)'],
      promptRebate > 0 ? Math.max(0, netBeforeRebate - promptRebate) : netBeforeRebate,
    ),
  );

  return {
    item_kind: 'BILL',
    bill_number: String(pickVal(item, raw, ['bill_number', 'Bill Number'], '')),
    consumer_account_no: String(pickVal(item, raw, ['consumer_account_no', 'Consumer A/c No.'], '')),
    toll_plaza_id: String(pickVal(item, raw, ['toll_plaza_id', 'Toll Plaza ID'], 'TP01')).toUpperCase(),
    bill_type: String(pickVal(item, raw, ['bill_type', 'Bill Type'], 'LT')).toUpperCase(),
    consumer_scope: String(pickVal(item, raw, ['consumer_scope', 'Consumer Scope'], 'HIGHWAY')).toUpperCase(),
    bill_month: String(pickVal(item, raw, ['bill_month', 'Bill Month'], '')),
    bill_period: String(pickVal(item, raw, ['bill_period', 'Bill Period'], '')),
    bill_days: String(pickVal(item, raw, ['bill_days', 'Bill Days/Months'], '')),
    bill_basis: String(pickVal(item, raw, ['bill_basis', 'Bill Basis'], 'ACTUAL')).toUpperCase(),
    bill_issue_date: String(pickVal(item, raw, ['bill_issue_date', 'Bill Issue Date'], '')),
    rebate_date: String(pickVal(item, raw, ['rebate_date', 'Rebate Date'], '')),
    due_date: String(pickVal(item, raw, ['due_date', 'Due Date'], '')),
    tariff_category: String(pickVal(item, raw, ['tariff_category', 'Tariff Category'], '')),
    division: String(pickVal(item, raw, ['division', 'Division'], '')),
    sub_division: String(pickVal(item, raw, ['sub_division', 'Sub-Division'], '')),
    section: String(pickVal(item, raw, ['section', 'Section'], '')),
    meter_sl_no: String(pickVal(item, raw, ['meter_sl_no', 'Meter Sl. No.'], '')),
    contract_demand: String(pickVal(item, raw, ['contract_demand', 'Contract Demand'], '')),
    sanctioned_load_kw: toNum(pickVal(item, raw, ['sanctioned_load_kw', 'Sanctioned Load (KW)'], 0)),
    security_deposit: toNum(pickVal(item, raw, ['security_deposit', 'Security Deposit'], 0)),
    md: toNum(pickVal(item, raw, ['md', 'MD'], 0)),
    md_kw: toNum(pickVal(item, raw, ['md_kw', 'MD-KW'], 0)),
    md_kva: toNum(pickVal(item, raw, ['md_kva', 'MD-KVA'], 0)),
    cuml_md_kw: toNum(pickVal(item, raw, ['cuml_md_kw', 'CUML MD-KW'], 0)),
    cuml_md_kva: toNum(pickVal(item, raw, ['cuml_md_kva', 'CUML MD-KVA'], 0)),
    slab_normal_kwh: slabNormal,
    slab_peak_kwh: slabPeak,
    slab_solar_kwh: slabSolar,
    total_billed_kwh: totalUnits,
    energy_charges: energyCharges,
    demand_charge: demandCharge,
    tod_incentive: todIncentive,
    tod_surcharge: todSurcharge,
    electricity_charges: electricityCharges,
    electricity_duty: electricityDuty,
    meter_rent: meterRent,
    customer_service_charge: customerService,
    ebill_rebate: ebillRebate,
    dps_rs: dpsRs,
    current_total: currentTotal,
    prompt_rebate: promptRebate,
    net_payable_amount_before_rbt_dt_rs: netBeforeRebate,
    net_payable_amount_after_rbt_dt_rs: netAfterRebate,
    total_amount_payable: totalPayable,
    verification_status: String(pickVal(item, raw, ['verification_status'], 'CORRECTED')) === 'MANUALLY_VERIFIED' ? 'MANUALLY_VERIFIED' : 'CORRECTED',
    edited_by: String(pickVal(item, raw, ['edited_by'], 'admin@srtpl.com')),
    edit_notes: String(pickVal(item, raw, ['edit_notes'], '')),
  };
};

export const ReviewEditPostModal: React.FC<ReviewEditPostModalProps> = ({
  item,
  consumers = [],
  onClose,
  onCompleted,
}) => {
  const [form, setForm] = useState<Record<string, any>>({});
  const [submitting, setSubmitting] = useState<'save' | 'post' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (item) {
      setForm(buildInitialForm(item));
      setErrorMsg(null);
      setSubmitting(null);
    }
  }, [item]);

  const itemKind = item ? detectItemKind(item) : 'BILL';

  const liveAudit = useMemo(() => {
    const ec = toNum(form.energy_charges);
    const dem = toNum(form.demand_charge);
    const todInc = toNum(form.tod_incentive);
    const todSur = toNum(form.tod_surcharge);
    const extElec = toNum(form.electricity_charges);
    const calElec = Number((ec + dem + todInc + todSur).toFixed(2));
    const diffElec = Number((calElec - extElec).toFixed(2));

    const duty = toNum(form.electricity_duty);
    const rent = toNum(form.meter_rent);
    const cs = toNum(form.customer_service_charge);
    const ebReb = toNum(form.ebill_rebate);
    const extCurr = toNum(form.current_total);
    const calCurr = Number((extElec + duty + rent + cs - ebReb).toFixed(2));
    const calCurrFromComponents = Number((calElec + duty + rent + cs - ebReb).toFixed(2));
    const diffCurr = Number((calCurrFromComponents - extCurr).toFixed(2));

    const raw = (item?.raw_payload && typeof item.raw_payload === 'object' ? item.raw_payload : {}) as Record<string, any>;
    const serverCalEc = toNum(pickVal(item || {}, raw, ['cal_energy_charges', 'Cal Energy Charges'], ec));
    const diffEc = Number((serverCalEc - ec).toFixed(2));

    return {
      calElec,
      extElec,
      diffElec,
      matchElec: Math.abs(diffElec) <= 0.05,
      calCurr,
      calCurrFromComponents,
      extCurr,
      diffCurr,
      matchCurr: Math.abs(diffCurr) <= 0.05,
      serverCalEc,
      ec,
      diffEc,
      matchEc: Math.abs(diffEc) <= 0.05,
    };
  }, [form, item]);

  if (!item) return null;

  const setField = (key: string, value: any) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSlabChange = (key: 'slab_normal_kwh' | 'slab_peak_kwh' | 'slab_solar_kwh', rawVal: string) => {
    setForm((prev) => {
      const next = { ...prev, [key]: rawVal };
      const sum =
        toNum(next.slab_normal_kwh) +
        toNum(next.slab_peak_kwh) +
        toNum(next.slab_solar_kwh);
      next.total_billed_kwh = Number(sum.toFixed(2));
      return next;
    });
  };

  const handleTotalUnitsChange = (rawVal: string) => {
    setForm((prev) => {
      const next: Record<string, any> = { ...prev, total_billed_kwh: rawVal };
      if (toNum(prev.slab_peak_kwh) === 0 && toNum(prev.slab_solar_kwh) === 0) {
        next.slab_normal_kwh = rawVal;
      }
      return next;
    });
  };

  const handleRecalculateTotals = () => {
    setForm((prev) => {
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
      const netAfter = Number((promptReb > 0 ? Math.max(0, netBefore - promptReb) : netBefore).toFixed(2));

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

  const buildPayload = (): Record<string, any> => {
    if (itemKind === 'RECEIPT') {
      const amt = Number(toNum(form.amount_paid).toFixed(2));
      const cno = String(form.consumer_no || form.consumer_account_no || '').trim();
      return {
        item_kind: 'RECEIPT',
        receipt_no: String(form.receipt_no || '').trim(),
        consumer_no: cno,
        consumer_account_no: cno,
        account_no: String(form.account_no || cno).trim() || cno,
        consumer_name: String(form.consumer_name || 'SRTPL').trim(),
        bill_month: String(form.bill_month || '').trim(),
        collections_date: String(form.collections_date || '').trim(),
        amount_paid: amt,
        amount: amt,
        payment_type: String(form.payment_type || 'ONLINE').trim().toUpperCase(),
        transaction_id: String(form.transaction_id || '').trim(),
        category: String(form.category || 'PUBLIC LIGHT').trim(),
        edited_by: String(form.edited_by || 'admin@srtpl.com').trim() || 'admin@srtpl.com',
        edit_notes: String(form.edit_notes || '').trim(),
      };
    }

    const numericFields = [
      'sanctioned_load_kw', 'security_deposit', 'md', 'md_kw', 'md_kva',
      'cuml_md_kw', 'cuml_md_kva', 'slab_normal_kwh', 'slab_peak_kwh', 'slab_solar_kwh',
      'total_billed_kwh', 'energy_charges', 'demand_charge', 'tod_incentive', 'tod_surcharge',
      'electricity_charges', 'electricity_duty', 'meter_rent', 'customer_service_charge',
      'ebill_rebate', 'dps_rs', 'current_total', 'prompt_rebate',
      'net_payable_amount_before_rbt_dt_rs', 'net_payable_amount_after_rbt_dt_rs',
      'total_amount_payable',
    ];
    const out: Record<string, any> = { ...form, item_kind: 'BILL' };
    for (const k of numericFields) {
      out[k] = Number(toNum(out[k]).toFixed(2));
    }
    out.units = out.total_billed_kwh;
    out.amount = out.total_amount_payable;
    out.bill_number = String(out.bill_number || '').trim();
    out.consumer_account_no = String(out.consumer_account_no || '').trim();
    out.bill_month = String(out.bill_month || '').trim();
    out.bill_basis = String(out.bill_basis || 'ACTUAL').trim().toUpperCase();
    out.toll_plaza_id = String(out.toll_plaza_id || 'TP01').trim().toUpperCase();
    out.bill_type = String(out.bill_type || 'LT').trim().toUpperCase();
    out.consumer_scope = String(out.consumer_scope || 'HIGHWAY').trim().toUpperCase();
    out.edited_by = String(out.edited_by || 'admin@srtpl.com').trim() || 'admin@srtpl.com';
    out.edit_notes = String(out.edit_notes || '').trim();
    return out;
  };

  const handleAction = async (mode: 'save' | 'post') => {
    setErrorMsg(null);
    const payload = buildPayload();
    if (itemKind === 'RECEIPT') {
      if (!payload.receipt_no) {
        setErrorMsg('Receipt Number is required.');
        return;
      }
      if (!payload.consumer_no) {
        setErrorMsg('Consumer Account No. is required.');
        return;
      }
      if ((payload.amount_paid || 0) <= 0) {
        setErrorMsg('Amount Paid must be greater than zero.');
        return;
      }
    } else {
      if (!payload.bill_number) {
        setErrorMsg('Bill Number is required.');
        return;
      }
      if (!payload.consumer_account_no) {
        setErrorMsg('Consumer Account No. is required.');
        return;
      }
      if (!payload.bill_month) {
        setErrorMsg('Bill Month is required (e.g. 08/2026).');
        return;
      }
    }

    const docLabel = itemKind === 'RECEIPT' ? `Receipt #${payload.receipt_no}` : `Bill #${payload.bill_number}`;
    setSubmitting(mode);
    try {
      if (mode === 'save') {
        await api.updateReviewCandidate(item.candidate_id, payload);
        await onCompleted('saved', `Saved changes for held ${docLabel} in Review Queue.`);
      } else {
        await api.postReviewCandidate(item.candidate_id, {
          ...payload,
          edit_notes: payload.edit_notes || 'Edited & verified by Admin via Review Queue',
        });
        await onCompleted('posted', `Verified and posted ${docLabel} to permanent register.`);
      }
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to ${mode === 'save' ? 'save changes' : 'verify and post'}.`);
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-5xl w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 shadow-2xl space-y-5 text-xs">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3.5">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                  itemKind === 'RECEIPT'
                    ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                {itemKind === 'RECEIPT' ? 'Hold & Review · Receipt' : 'Hold & Review · Energy Bill'}
              </span>
              {item.hold_reason_code && (
                <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">
                  {item.hold_reason_code}
                </span>
              )}
              {item.source_filename && (
                <span className="text-[11px] text-slate-400 font-mono truncate max-w-xs">
                  {item.source_filename}
                </span>
              )}
            </div>
            <h3 className="text-base sm:text-lg font-black text-slate-100 mt-1.5 flex items-center gap-2">
              {itemKind === 'RECEIPT' && <CreditCard className="w-4 h-4 text-indigo-400" />}
              {itemKind === 'RECEIPT'
                ? `Edit & Post Held Receipt #${form.receipt_no || item.receipt_no || item.bill_number || 'NEW'}`
                : `Edit & Post Held Bill #${form.bill_number || item.bill_number || 'NEW'}`}
            </h3>
            <p className="text-[11px] text-slate-400 font-mono">Candidate ID: {item.candidate_id}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Hold Banner */}
        <div className="p-3.5 rounded-2xl bg-amber-950/25 border border-amber-500/30 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="text-[11px] font-bold uppercase text-amber-300">Hold / Exception Details</div>
            <div className="text-xs text-slate-200 mt-0.5">
              {item.exception_reason || item.mismatch_reason || 'Held for admin verification and adjustment.'}
            </div>
            {itemKind === 'BILL' && item.tariff_rules && (
              <div className="text-[11px] text-slate-400 mt-1 font-mono">{item.tariff_rules}</div>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-300 font-semibold">
            {errorMsg}
          </div>
        )}

        {itemKind === 'RECEIPT' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Receipt No. *</label>
                <input
                  value={form.receipt_no || ''}
                  onChange={(e) => setField('receipt_no', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Consumer A/C No. *</label>
                <input
                  list="review-edit-consumer-list"
                  value={form.consumer_no || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setForm((prev) => ({ ...prev, consumer_no: val, consumer_account_no: val, account_no: val }));
                  }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
                <datalist id="review-edit-consumer-list">
                  {consumers.map((c) => (
                    <option key={c.consumer_account_no} value={c.consumer_account_no}>
                      {c.toll_plaza_id} · {c.bill_type} · {c.location}
                    </option>
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Bill Month (MM/YYYY) *</label>
                <input
                  value={form.bill_month || ''}
                  onChange={(e) => setField('bill_month', e.target.value)}
                  placeholder="09/2026"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Amount Paid (₹) *</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.amount_paid ?? 0}
                  onChange={(e) => setField('amount_paid', e.target.value)}
                  className="w-full bg-slate-800 border border-emerald-500/40 rounded-xl px-3 py-2 text-emerald-300 font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Payment Mode</label>
                <select
                  value={form.payment_type || 'ONLINE'}
                  onChange={(e) => setField('payment_type', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                >
                  {['NEFT', 'RTGS', 'ONLINE', 'UPI', 'IMPS', 'CHEQUE', 'DD', 'CASH'].map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Collections Date</label>
                <input
                  value={form.collections_date || ''}
                  onChange={(e) => setField('collections_date', e.target.value)}
                  placeholder="DD/MM/YYYY"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Transaction / UTR ID</label>
                <input
                  value={form.transaction_id || ''}
                  onChange={(e) => setField('transaction_id', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Consumer Name</label>
                <input
                  value={form.consumer_name || ''}
                  onChange={(e) => setField('consumer_name', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Category</label>
                <input
                  value={form.category || ''}
                  onChange={(e) => setField('category', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Edited By</label>
                <input
                  value={form.edited_by || 'admin@srtpl.com'}
                  onChange={(e) => setField('edited_by', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Admin Edit / Audit Notes</label>
                <input
                  value={form.edit_notes || ''}
                  onChange={(e) => setField('edit_notes', e.target.value)}
                  placeholder="Receipt correction note..."
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Live Formula Verification */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase text-slate-400 font-semibold">1. Energy Charges</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      liveAudit.matchEc ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {liveAudit.matchEc ? 'MATCH ✓' : `Δ ${fmtRs(liveAudit.diffEc)}`}
                  </span>
                </div>
                <div className="font-mono text-slate-200 mt-1">
                  Entered: {fmtRs(liveAudit.ec)} · Audited: {fmtRs(liveAudit.serverCalEc)}
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase text-slate-400 font-semibold">2. Electricity Charge (i)</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      liveAudit.matchElec ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'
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
                  <span className="text-[10px] uppercase text-slate-400 font-semibold">3. Current Total (o)</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      liveAudit.matchCurr ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {liveAudit.matchCurr ? 'MATCH ✓' : `Δ ${fmtRs(liveAudit.diffCurr)}`}
                  </span>
                </div>
                <div className="font-mono text-slate-200 mt-1">
                  Entered: {fmtRs(liveAudit.extCurr)} · Cal: {fmtRs(liveAudit.calCurrFromComponents)}
                </div>
              </div>
            </div>

            {/* Section 1: Identity & Mapping */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                Bill Identity, Consumer &amp; Classification
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Bill Number *</label>
                  <input
                    value={form.bill_number || ''}
                    onChange={(e) => setField('bill_number', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Consumer A/C No. *</label>
                  <input
                    list="review-edit-consumer-list"
                    value={form.consumer_account_no || ''}
                    onChange={(e) => {
                      const ac = e.target.value;
                      const match = consumers.find((c) => String(c.consumer_account_no || '').trim() === ac.trim());
                      setForm((prev) => ({
                        ...prev,
                        consumer_account_no: ac,
                        ...(match
                          ? {
                              toll_plaza_id: match.toll_plaza_id || prev.toll_plaza_id,
                              bill_type: match.bill_type || prev.bill_type,
                              consumer_scope: match.consumer_scope || prev.consumer_scope,
                            }
                          : {}),
                      }));
                    }}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                  <datalist id="review-edit-consumer-list">
                    {consumers.map((c) => (
                      <option key={c.consumer_account_no} value={c.consumer_account_no}>
                        {c.toll_plaza_id} · {c.bill_type} · {c.location}
                      </option>
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Bill Month (MM/YYYY) *</label>
                  <input
                    value={form.bill_month || ''}
                    onChange={(e) => setField('bill_month', e.target.value)}
                    placeholder="08/2026"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Bill Basis</label>
                  <select
                    value={form.bill_basis || 'ACTUAL'}
                    onChange={(e) => setField('bill_basis', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                  >
                    <option value="ACTUAL">ACTUAL</option>
                    <option value="PROVISIONAL">PROVISIONAL</option>
                    <option value="AVERAGE">AVERAGE</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Toll Plaza</label>
                  <select
                    value={form.toll_plaza_id || 'TP01'}
                    onChange={(e) => setField('toll_plaza_id', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                  >
                    <option value="TP01">TP01</option>
                    <option value="TP02">TP02</option>
                    <option value="TP03">TP03</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Feeder Type</label>
                  <select
                    value={form.bill_type || 'LT'}
                    onChange={(e) => setField('bill_type', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                  >
                    <option value="HT">HT</option>
                    <option value="LT">LT</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Consumer Scope</label>
                  <select
                    value={form.consumer_scope || 'HIGHWAY'}
                    onChange={(e) => setField('consumer_scope', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                  >
                    <option value="PLAZA">PLAZA</option>
                    <option value="HIGHWAY">HIGHWAY</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Meter Sl. No.</label>
                  <input
                    value={form.meter_sl_no || ''}
                    onChange={(e) => setField('meter_sl_no', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Tariff Category</label>
                  <input
                    value={form.tariff_category || ''}
                    onChange={(e) => setField('tariff_category', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Contract Demand</label>
                  <input
                    value={form.contract_demand || ''}
                    onChange={(e) => setField('contract_demand', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Sanctioned Load (kW)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.sanctioned_load_kw ?? 0}
                    onChange={(e) => setField('sanctioned_load_kw', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Security Deposit (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.security_deposit ?? 0}
                    onChange={(e) => setField('security_deposit', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Section 2: Units & Calculation Breakdown */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Units, Charges &amp; Rebate Calculation Fields
                </span>
                <button
                  type="button"
                  onClick={handleRecalculateTotals}
                  className="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  Auto-Recalculate Totals from Breakdown
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Slab Normal (kWh/kVAh)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.slab_normal_kwh ?? 0}
                    onChange={(e) => handleSlabChange('slab_normal_kwh', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Slab Peak</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.slab_peak_kwh ?? 0}
                    onChange={(e) => handleSlabChange('slab_peak_kwh', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Slab Solar</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.slab_solar_kwh ?? 0}
                    onChange={(e) => handleSlabChange('slab_solar_kwh', e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Total Billed Units</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.total_billed_kwh ?? 0}
                    onChange={(e) => handleTotalUnitsChange(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sky-300 font-mono font-bold"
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
                      value={form[field] ?? 0}
                      onChange={(e) => setField(field, e.target.value)}
                      className={`w-full bg-slate-800 border rounded-xl px-3 py-2 font-mono ${
                        field === 'total_amount_payable'
                          ? 'border-emerald-500/50 text-emerald-300 font-bold'
                          : 'border-slate-700 text-slate-100'
                      }`}
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Section 3: Dates, Demand & Location Metadata */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Dates, Division &amp; Demand Readings
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {(
                  [
                    ['bill_issue_date', 'Bill Issue Date', 'DD/MM/YYYY'],
                    ['rebate_date', 'Rebate Date', 'DD/MM/YYYY'],
                    ['due_date', 'Due Date', 'DD/MM/YYYY'],
                    ['bill_period', 'Bill Period', 'e.g. 01/08 - 31/08'],
                    ['division', 'Division', 'SED'],
                    ['sub_division', 'Sub-Division', ''],
                    ['section', 'Section', ''],
                  ] as [string, string, string][]
                ).map(([field, label, ph]) => (
                  <div key={field}>
                    <label className="block text-slate-400 mb-1 font-semibold">{label}</label>
                    <input
                      value={form[field] || ''}
                      onChange={(e) => setField(field, e.target.value)}
                      placeholder={ph}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                    />
                  </div>
                ))}

                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">MD / MD-KVA</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      value={form.md ?? 0}
                      onChange={(e) => setField('md', e.target.value)}
                      placeholder="MD"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2 py-2 text-slate-100 font-mono"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={form.md_kva ?? 0}
                      onChange={(e) => setField('md_kva', e.target.value)}
                      placeholder="KVA"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2 py-2 text-slate-100 font-mono"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Section 4: Verification Status & Audit Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Posting Verification Status</label>
                <select
                  value={form.verification_status || 'CORRECTED'}
                  onChange={(e) => setField('verification_status', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="CORRECTED">CORRECTED (Edited &amp; Fixed)</option>
                  <option value="MANUALLY_VERIFIED">MANUALLY_VERIFIED (Admin Override)</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Edited By</label>
                <input
                  value={form.edited_by || 'admin@srtpl.com'}
                  onChange={(e) => setField('edited_by', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Admin Edit / Audit Notes</label>
                <input
                  value={form.edit_notes || ''}
                  onChange={(e) => setField('edit_notes', e.target.value)}
                  placeholder="Explain correction or override reason..."
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
            </div>
          </>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>
              Save edits to update the Hold Queue in Supabase OR post directly to the permanent{' '}
              {itemKind === 'RECEIPT' ? 'Payment Receipts' : 'Energy Bills'} table.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting !== null}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleAction('save')}
              disabled={submitting !== null}
              className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              {submitting === 'save' ? 'Saving Draft...' : 'Save Edits (Keep Held)'}
            </button>
            <button
              type="button"
              onClick={() => handleAction('post')}
              disabled={submitting !== null}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting === 'post'
                ? 'Posting...'
                : itemKind === 'RECEIPT'
                ? 'Verify & Post Receipt'
                : 'Verify & Post Bill'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
