import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Filter,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api';
import type {
  RegularIrregularAuditResponse,
  RegularIrregularConsumerSummary,
} from '../types';

type ViewTab = 'month-grid' | 'regular-pending' | 'irregular-audit' | 'regular-paid' | 'classification';

const formatInr = (val: number | undefined | null): string => {
  const num = Number(val || 0);
  const abs = Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-₹${abs}` : `₹${abs}`;
};

const gridBadgeStyle = (status: string) => {
  switch (status) {
    case 'PAID':
      return {
        label: 'PAID',
        cls: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
      };
    case 'UNPAID':
      return {
        label: 'UNPAID',
        cls: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
      };
    case 'PARTIAL':
      return {
        label: 'PARTIAL',
        cls: 'bg-sky-500/15 text-sky-300 border border-sky-500/30',
      };
    case 'NEGATIVE':
      return {
        label: 'NEG CR',
        cls: 'bg-purple-500/20 text-purple-300 border border-purple-500/40',
      };
    default:
      return {
        label: 'NO BILL',
        cls: 'bg-rose-500/10 text-rose-300/80 border border-rose-500/25',
      };
  }
};

export const RegularIrregularAuditView: React.FC = () => {
  const [billMonth, setBillMonth] = useState<string>('ALL');
  const [tollPlaza, setTollPlaza] = useState<string>('ALL');
  const [billType, setBillType] = useState<string>('ALL');
  const [regularity, setRegularity] = useState<string>('ALL');
  const [includePartial, setIncludePartial] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTab, setActiveTab] = useState<ViewTab>('month-grid');
  const [regSubTab, setRegSubTab] = useState<'pay-pending' | 'gen-pending'>('pay-pending');

  const [data, setData] = useState<RegularIrregularAuditResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [savingAc, setSavingAc] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});

  const loadAudit = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getRegularIrregularAudit(
          {
            bill_month: billMonth,
            toll_plaza: tollPlaza,
            bill_type: billType,
            regularity,
            include_partial: includePartial,
          },
          forceRefresh
        );
        setData(res);
      } catch (err: any) {
        setError(err?.message || 'Failed to load Regular vs Irregular audit report.');
      } finally {
        setLoading(false);
      }
    },
    [billMonth, tollPlaza, billType, regularity, includePartial]
  );

  useEffect(() => {
    void loadAudit(false);
  }, [loadAudit]);

  const queryLower = searchQuery.trim().toLowerCase();

  const matchesSearch = useCallback(
    (item: Record<string, any>): boolean => {
      if (!queryLower) return true;
      return [
        item.consumer_account_no,
        item.bill_number,
        item.receipt_no,
        item.bill_month,
        item.toll_plaza_id,
        item.bill_type,
        item.location,
        item.asset_code,
        item.billing_regularity,
        item.irregular_diagnosis,
        item.payment_status,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(queryLower));
    },
    [queryLower]
  );

  const filteredMonthlyStatus = useMemo(() => data?.monthly_whole_status || [], [data?.monthly_whole_status]);
  const filteredGrid = useMemo(
    () => (data?.consumer_grid || []).filter(matchesSearch),
    [data?.consumer_grid, matchesSearch]
  );
  const filteredRegPayPending = useMemo(
    () => (data?.regular_pay_pending || []).filter(matchesSearch),
    [data?.regular_pay_pending, matchesSearch]
  );
  const filteredRegGenPending = useMemo(
    () => (data?.regular_gen_pending || []).filter(matchesSearch),
    [data?.regular_gen_pending, matchesSearch]
  );
  const filteredRegPaid = useMemo(
    () => (data?.regular_paid || []).filter(matchesSearch),
    [data?.regular_paid, matchesSearch]
  );
  const filteredIrregularSummary = useMemo(
    () => (data?.irregular_consumers_summary || []).filter(matchesSearch),
    [data?.irregular_consumers_summary, matchesSearch]
  );
  const filteredIrregularBills = useMemo(
    () => (data?.irregular_bill_records || []).filter(matchesSearch),
    [data?.irregular_bill_records, matchesSearch]
  );
  const filteredClassification = useMemo(
    () => (data?.classification_list || []).filter(matchesSearch),
    [data?.classification_list, matchesSearch]
  );

  const monthlyTotals = useMemo(
    () =>
      filteredMonthlyStatus.reduce(
        (acc, m) => ({
          regBilled: acc.regBilled + m.regular_billed,
          regPaid: acc.regPaid + m.regular_paid,
          regUnpaid: acc.regUnpaid + m.regular_unpaid,
          regPartial: acc.regPartial + m.regular_partial,
          regGenPend: acc.regGenPend + m.regular_gen_pending,
          regOutAmt: acc.regOutAmt + m.regular_outstanding_amount,
          regPaidAmt: acc.regPaidAmt + m.regular_paid_amount,
          irregBilled: acc.irregBilled + m.irregular_billed,
          irregUnpaid: acc.irregUnpaid + m.irregular_unpaid,
          irregNeg: acc.irregNeg + m.irregular_negative_count,
          irregBilledAmt: acc.irregBilledAmt + m.irregular_billed_amount,
        }),
        {
          regBilled: 0,
          regPaid: 0,
          regUnpaid: 0,
          regPartial: 0,
          regGenPend: 0,
          regOutAmt: 0,
          regPaidAmt: 0,
          irregBilled: 0,
          irregUnpaid: 0,
          irregNeg: 0,
          irregBilledAmt: 0,
        }
      ),
    [filteredMonthlyStatus]
  );

  const handleToggleClassification = async (
    row: RegularIrregularConsumerSummary,
    targetReg: 'REGULAR' | 'IRREGULAR'
  ) => {
    setSavingAc(row.consumer_account_no);
    setFeedback(null);
    try {
      const customReason =
        reasonDrafts[row.consumer_account_no]?.trim() ||
        (targetReg === 'IRREGULAR'
          ? 'Marked less-important / irregular bill (late, negative, or unused) by Admin'
          : 'Promoted to Regular monthly consumer by Admin');
      await api.classifyConsumerRegularity({
        consumer_account_no: row.consumer_account_no,
        billing_regularity: targetReg,
        regularity_reason: customReason,
        actor: 'Admin',
      });
      setFeedback({
        type: 'success',
        text: `Consumer ${row.consumer_account_no} (${row.location}) updated to ${targetReg}.`,
      });
      await loadAudit(true);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || `Failed to update consumer ${row.consumer_account_no}.`,
      });
    } finally {
      setSavingAc(null);
    }
  };

  const kpis = data?.kpis;
  const activeMonths = data?.active_months || [];

  const excelHref = (
    section:
      | 'all'
      | 'month-status'
      | 'regular-pay-pending'
      | 'regular-gen-pending'
      | 'irregular'
      | 'month-grid'
      | 'classification'
  ) =>
    api.downloadRegularIrregularAuditExcelUrl(
      billMonth,
      tollPlaza,
      billType,
      regularity,
      includePartial,
      searchQuery,
      section
    );

  return (
    <div className="p-2 sm:p-4 space-y-5 max-w-7xl mx-auto text-xs">
      {/* Header Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <Layers className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-slate-100">
                Regular vs Irregular Audit · Whole-Month Status
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                {kpis?.regular_count ?? 52} Regular
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30">
                {kpis?.irregular_count ?? 8} Irregular / Less-Important
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Isolates late, negative-credit, and dormant VMS/Bhojpur accounts from regular active billing so Admin sees whole-month payment and generation readiness at a glance.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              api.clearCache();
              void loadAudit(true);
            }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <a
            href={excelHref('all')}
            download
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/20 transition"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Download Regular/Irregular Audit Excel (.xlsx)
          </a>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 mr-1">
          <Filter className="w-3.5 h-3.5 text-emerald-400" />
          <span>Audit Scope:</span>
        </div>

        <select
          aria-label="Filter by Regularity"
          value={regularity}
          onChange={(e) => setRegularity(e.target.value)}
          className="bg-slate-950 border border-emerald-500/40 rounded-xl px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
        >
          <option value="ALL">All (Regular + Irregular)</option>
          <option value="REGULAR">Regular Only ({kpis?.regular_count ?? 52})</option>
          <option value="IRREGULAR">Irregular / Less-Important ({kpis?.irregular_count ?? 8})</option>
        </select>

        <select
          aria-label="Filter by Bill Month"
          value={billMonth}
          onChange={(e) => setBillMonth(e.target.value)}
          className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
        >
          <option value="ALL">All Months ({data?.available_months?.length || 0})</option>
          {(data?.available_months || []).map((mo) => (
            <option key={mo} value={mo}>
              {mo}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Toll Plaza"
          value={tollPlaza}
          onChange={(e) => setTollPlaza(e.target.value)}
          className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
        >
          <option value="ALL">All Plazas</option>
          <option value="TP01">TP01</option>
          <option value="TP02">TP02</option>
          <option value="TP03">TP03</option>
        </select>

        <select
          aria-label="Filter by Feeder Type"
          value={billType}
          onChange={(e) => setBillType(e.target.value)}
          className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
        >
          <option value="ALL">All Types (HT / LT)</option>
          <option value="HT">HT Only</option>
          <option value="LT">LT Only</option>
        </select>

        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none px-2 py-1 rounded-lg bg-slate-950/60 border border-slate-800">
          <input
            type="checkbox"
            checked={includePartial}
            onChange={(e) => setIncludePartial(e.target.checked)}
            className="rounded border-slate-600 bg-slate-900 text-emerald-500"
          />
          Include Partial in Pending
        </label>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search A/C No., Bill #, Location, Asset..."
            className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-400 hover:text-slate-200 font-bold px-2"
          >
            ✕
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="p-4 rounded-2xl bg-slate-900 border border-emerald-500/30">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              Regular Cleared Months
            </span>
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-extrabold text-slate-100 mt-1">
            {kpis?.cleared_regular_months_count ?? 0}
            <span className="text-xs font-normal text-slate-500">
              {' '}/ {kpis?.active_months_count ?? 0} mo
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {kpis?.regular_count ?? 52} active regular consumers
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setRegSubTab('pay-pending');
            setActiveTab('regular-pending');
          }}
          className="text-left p-4 rounded-2xl bg-slate-900 border border-amber-500/30 hover:border-amber-400/60 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              Regular · Pay Pending
            </span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-extrabold text-amber-300 mt-1">
            {filteredRegPayPending.length}
          </div>
          <p className="text-[11px] text-amber-200/80 mt-1 font-mono">
            Pending: {formatInr(kpis?.regular_pending_amount)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setRegSubTab('gen-pending');
            setActiveTab('regular-pending');
          }}
          className="text-left p-4 rounded-2xl bg-slate-900 border border-sky-500/30 hover:border-sky-400/60 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
              Regular · Gen Pending
            </span>
            <Calendar className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-extrabold text-sky-300 mt-1">
            {filteredRegGenPending.length}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            Excludes the {kpis?.irregular_count ?? 8} irregular meters
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('regular-paid')}
          className="text-left p-4 rounded-2xl bg-slate-900 border border-slate-800 hover:border-emerald-400/40 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              Regular · Billed &amp; Paid
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-extrabold text-emerald-300 mt-1">
            {filteredRegPaid.length}
          </div>
          <p className="text-[11px] text-emerald-200/80 mt-1 font-mono">
            Paid: {formatInr(kpis?.regular_paid_amount)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('irregular-audit')}
          className="text-left p-4 rounded-2xl bg-purple-950/25 border border-purple-500/40 hover:border-purple-400 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-purple-300">
              Irregular ({kpis?.irregular_count ?? 8} Meters)
            </span>
            <ShieldAlert className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-2xl font-extrabold text-purple-200 mt-1">
            {filteredIrregularBills.length}{' '}
            <span className="text-xs font-normal text-purple-300/80">
              bills ({kpis?.irregular_negative_bills_count ?? 0} neg)
            </span>
          </div>
          <p className="text-[11px] text-purple-200/80 mt-1">
            {kpis?.irregular_dormant_consumers_count ?? 0} dormant · {kpis?.irregular_unpaid_count ?? 0} unpaid
          </p>
        </button>
      </div>

      {/* Whole-Month Regular vs Irregular Scorecard */}
      {filteredMonthlyStatus.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Whole-Month Status: Regular ({kpis?.regular_count ?? 52}) vs Irregular ({kpis?.irregular_count ?? 8})
              </h2>
              {billMonth !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setBillMonth('ALL')}
                  className="px-2.5 py-0.5 rounded-lg text-[11px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25"
                >
                  Show All Months
                </button>
              )}
            </div>
            <a
              href={excelHref('month-status')}
              download
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition"
            >
              <Download className="w-3 h-3" />
              Export Month Status (.xlsx)
            </a>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-3.5 py-2.5">Bill Month</th>
                  <th className="px-3 py-2.5 text-right text-slate-300">Reg Billed</th>
                  <th className="px-3 py-2.5 text-right text-emerald-400">Reg Paid</th>
                  <th className="px-3 py-2.5 text-right text-amber-400">Reg Pay Pend</th>
                  <th className="px-3 py-2.5 text-right">Reg Partial</th>
                  <th className="px-3 py-2.5 text-right text-sky-400">Reg Gen Pend</th>
                  <th className="px-3 py-2.5 text-right">Reg Clear %</th>
                  <th className="px-3 py-2.5 text-right text-purple-300">Irreg Billed</th>
                  <th className="px-3 py-2.5 text-right text-purple-300">Irreg Neg</th>
                  <th className="px-3 py-2.5 text-right text-amber-300">Reg Pending Amt</th>
                  <th className="px-3.5 py-2.5">Whole Month Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {filteredMonthlyStatus.map((m) => (
                  <tr
                    key={m.bill_month}
                    onClick={() => setBillMonth(billMonth === m.bill_month ? 'ALL' : m.bill_month)}
                    className={`cursor-pointer hover:bg-slate-800/40 transition ${
                      billMonth === m.bill_month ? 'bg-emerald-950/25' : ''
                    }`}
                  >
                    <td className="px-3.5 py-2 font-bold text-slate-100">{m.bill_month}</td>
                    <td className="px-3 py-2 text-right text-slate-200">
                      {m.regular_billed} / {m.regular_target}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-emerald-400">
                      {m.regular_paid}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-amber-400">
                      {m.regular_unpaid}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-300">{m.regular_partial}</td>
                    <td className="px-3 py-2 text-right font-bold text-sky-400">
                      {m.regular_gen_pending}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-slate-200">
                      {m.regular_clearance_pct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-purple-300">
                      {m.irregular_billed} / {m.irregular_target}
                    </td>
                    <td className="px-3 py-2 text-right text-purple-300">
                      {m.irregular_negative_count}
                    </td>
                    <td className="px-3 py-2 text-right text-amber-300">
                      {formatInr(m.regular_outstanding_amount)}
                    </td>
                    <td className="px-3.5 py-2 font-sans">
                      <span
                        title={m.whole_month_note}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          m.whole_month_status === '100% REGULAR CLEARED'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : m.whole_month_status === 'REGULAR BILLED · PARTIAL BAL'
                            ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                            : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {m.whole_month_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
              {filteredMonthlyStatus.length > 1 && (
                <tfoot className="bg-slate-950/90 border-t-2 border-slate-700 font-mono text-xs font-bold">
                  <tr>
                    <td className="px-3.5 py-2.5 text-slate-100">
                      TOTAL ({filteredMonthlyStatus.length} mo)
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-200">{monthlyTotals.regBilled}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-400">{monthlyTotals.regPaid}</td>
                    <td className="px-3 py-2.5 text-right text-amber-400">{monthlyTotals.regUnpaid}</td>
                    <td className="px-3 py-2.5 text-right text-slate-300">{monthlyTotals.regPartial}</td>
                    <td className="px-3 py-2.5 text-right text-sky-400">{monthlyTotals.regGenPend}</td>
                    <td className="px-3 py-2.5 text-right text-slate-200">—</td>
                    <td className="px-3 py-2.5 text-right text-purple-300">{monthlyTotals.irregBilled}</td>
                    <td className="px-3 py-2.5 text-right text-purple-300">{monthlyTotals.irregNeg}</td>
                    <td className="px-3 py-2.5 text-right text-amber-300">
                      {formatInr(monthlyTotals.regOutAmt)}
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-400 font-sans">
                      {kpis?.cleared_regular_months_count ?? 0} cleared mo
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-2">
        {[
          {
            id: 'month-grid' as ViewTab,
            label: `Whole-Month Consumer Grid (${filteredGrid.length})`,
          },
          {
            id: 'regular-pending' as ViewTab,
            label: `Regular Pending (${filteredRegPayPending.length} Pay / ${filteredRegGenPending.length} Gen)`,
          },
          {
            id: 'irregular-audit' as ViewTab,
            label: `Irregular / Less-Important Meters (${filteredIrregularSummary.length})`,
            purple: true,
          },
          {
            id: 'regular-paid' as ViewTab,
            label: `Regular Paid Ledger (${filteredRegPaid.length})`,
          },
          {
            id: 'classification' as ViewTab,
            label: `Manage 52 / 8 Classification (${filteredClassification.length})`,
          },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition ${
              activeTab === tab.id
                ? tab.purple
                  ? 'bg-purple-500/20 text-purple-200 border border-purple-500/50'
                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <div className="p-12 text-center text-slate-400 text-sm bg-slate-900 rounded-2xl border border-slate-800">
          Loading Regular vs Irregular whole-month audit...
        </div>
      ) : (
        <>
          {/* Tab 1: Whole-Month Consumer × Month Status Grid */}
          {activeTab === 'month-grid' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">
                    Whole-Month Consumer × Month Payment &amp; Bill Status Matrix
                  </h3>
                  <p className="text-xs text-slate-400">
                    Shows every consumer across {activeMonths.length} month(s): PAID, UNPAID, PARTIAL, NEG CR, or NO BILL.
                  </p>
                </div>
                <a
                  href={excelHref('month-grid')}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Whole-Month Grid (.xlsx)
                </a>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-950/70 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-3 py-2.5 sticky left-0 bg-slate-950 z-10">Consumer A/C No.</th>
                      <th className="px-3 py-2.5">Class</th>
                      <th className="px-3 py-2.5">Plaza · Location</th>
                      <th className="px-3 py-2.5 text-right">Paid / Pend / Neg</th>
                      {activeMonths.map((mo) => (
                        <th key={mo} className="px-2.5 py-2.5 text-center font-mono whitespace-nowrap">
                          {mo}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono">
                    {filteredGrid.map((row) => (
                      <tr
                        key={row.consumer_account_no}
                        className={row.billing_regularity === 'IRREGULAR' ? 'bg-purple-950/10 hover:bg-purple-950/20' : 'hover:bg-slate-800/40'}
                      >
                        <td className="px-3 py-2 font-bold text-sky-400 sticky left-0 bg-slate-900/95 z-10 whitespace-nowrap">
                          {row.consumer_account_no}
                        </td>
                        <td className="px-3 py-2 font-sans whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              row.billing_regularity === 'IRREGULAR'
                                ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            }`}
                          >
                            {row.billing_regularity}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-sans text-slate-300 whitespace-nowrap">
                          {row.toll_plaza_id} · {row.location}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <span className="text-emerald-400">{row.months_paid}</span> /{' '}
                          <span className="text-amber-400">{row.months_unpaid}</span> /{' '}
                          <span className="text-purple-300">{row.months_negative}</span>
                        </td>
                        {activeMonths.map((mo) => {
                          const cell = row.month_statuses?.[mo];
                          const badge = gridBadgeStyle(cell?.status || 'GEN_PENDING');
                          return (
                            <td key={mo} className="px-1.5 py-2 text-center whitespace-nowrap">
                              <span
                                title={`${mo} · ${badge.label}${cell?.bill_number ? ` · Bill #${cell.bill_number}` : ''} · Billed ${formatInr(cell?.billed)} · Pending ${formatInr(cell?.pending)}`}
                                className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 2: Regular Consumers Pending Status (Pay Pending & Gen Pending) */}
          {activeTab === 'regular-pending' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRegSubTab('pay-pending')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                      regSubTab === 'pay-pending'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-slate-950 text-slate-400 border border-slate-800'
                    }`}
                  >
                    Payment Pending ({filteredRegPayPending.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRegSubTab('gen-pending')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                      regSubTab === 'gen-pending'
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                        : 'bg-slate-950 text-slate-400 border border-slate-800'
                    }`}
                  >
                    Bill Generation Pending ({filteredRegGenPending.length})
                  </button>
                </div>
                <a
                  href={excelHref(regSubTab === 'pay-pending' ? 'regular-pay-pending' : 'regular-gen-pending')}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Excel (.xlsx)
                </a>
              </div>

              <div className="overflow-x-auto">
                {regSubTab === 'pay-pending' ? (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-3">Bill Month</th>
                        <th className="px-4 py-3">Consumer A/C No.</th>
                        <th className="px-4 py-3">Plaza / Type</th>
                        <th className="px-4 py-3">Location</th>
                        <th className="px-4 py-3">Bill Number</th>
                        <th className="px-4 py-3 text-right">Billed (₹)</th>
                        <th className="px-4 py-3 text-right">Paid (₹)</th>
                        <th className="px-4 py-3 text-right">Pending (₹)</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredRegPayPending.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-8 text-center text-emerald-400">
                            Zero unpaid Regular bills in the selected scope!
                          </td>
                        </tr>
                      ) : (
                        filteredRegPayPending.map((row, idx) => (
                          <tr key={`${row.bill_month}-${row.consumer_account_no}-${idx}`} className="hover:bg-slate-800/40">
                            <td className="px-4 py-2.5 font-mono font-bold text-slate-200">{row.bill_month}</td>
                            <td className="px-4 py-2.5 font-mono font-bold text-sky-400">{row.consumer_account_no}</td>
                            <td className="px-4 py-2.5 text-slate-300">{row.toll_plaza_id} · {row.bill_type}</td>
                            <td className="px-4 py-2.5 text-slate-400">{row.location}</td>
                            <td className="px-4 py-2.5 font-mono text-slate-200">{row.bill_number}</td>
                            <td className="px-4 py-2.5 font-mono text-right text-slate-200">{formatInr(row.total_amount_payable)}</td>
                            <td className="px-4 py-2.5 font-mono text-right text-slate-400">{formatInr(row.amount_paid)}</td>
                            <td className="px-4 py-2.5 font-mono text-right font-bold text-amber-300">{formatInr(row.outstanding_balance)}</td>
                            <td className="px-4 py-2.5">
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                {row.payment_status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-3">Pending Month</th>
                        <th className="px-4 py-3">Consumer A/C No.</th>
                        <th className="px-4 py-3">Plaza / Type</th>
                        <th className="px-4 py-3">Asset Code</th>
                        <th className="px-4 py-3">Location</th>
                        <th className="px-4 py-3">Division</th>
                        <th className="px-4 py-3 text-right">Sanctioned Load (kW)</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredRegGenPending.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-emerald-400">
                            All Regular consumers have bills generated for the selected period!
                          </td>
                        </tr>
                      ) : (
                        filteredRegGenPending.map((row, idx) => (
                          <tr key={`${row.bill_month}-${row.consumer_account_no}-${idx}`} className="hover:bg-slate-800/40">
                            <td className="px-4 py-2.5 font-mono font-bold text-slate-200">{row.bill_month}</td>
                            <td className="px-4 py-2.5 font-mono font-bold text-sky-400">{row.consumer_account_no}</td>
                            <td className="px-4 py-2.5 text-slate-300">{row.toll_plaza_id} · {row.bill_type}</td>
                            <td className="px-4 py-2.5 text-slate-300">{row.asset_code}</td>
                            <td className="px-4 py-2.5 text-slate-400">{row.location}</td>
                            <td className="px-4 py-2.5 text-slate-400">{row.division_name}</td>
                            <td className="px-4 py-2.5 font-mono text-right text-slate-300">
                              {Number(row.sanctioned_load_kw || 0).toFixed(1)}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                {row.pending_type}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* Tab 3: Irregular / Less-Important Meters Audit */}
          {activeTab === 'irregular-audit' && (
            <div className="space-y-4">
              <div className="bg-slate-900 border border-purple-500/30 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-purple-200">
                      Irregular / Less-Important Meters Audit Summary ({filteredIrregularSummary.length})
                    </h3>
                    <p className="text-xs text-slate-400">
                      Meters flagged for delayed billing, negative credit bills, or dormant/unused lines so Regular monthly tracking remains clean.
                    </p>
                  </div>
                  <a
                    href={excelHref('irregular')}
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-500/40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Irregular Audit (.xlsx)
                  </a>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-3">Consumer A/C No.</th>
                        <th className="px-4 py-3">Plaza · Asset · Location</th>
                        <th className="px-4 py-3 text-right">Billed Mo</th>
                        <th className="px-4 py-3 text-right">Unpaid</th>
                        <th className="px-4 py-3 text-right text-purple-300">Neg Bills</th>
                        <th className="px-4 py-3 text-right">No Bill Mo</th>
                        <th className="px-4 py-3">Last Billed</th>
                        <th className="px-4 py-3 text-right">Net Billed (₹)</th>
                        <th className="px-4 py-3">Diagnosis</th>
                        <th className="px-4 py-3 text-right">Classification</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredIrregularSummary.map((row) => (
                        <tr key={row.consumer_account_no} className="hover:bg-purple-950/15">
                          <td className="px-4 py-2.5 font-mono font-bold text-sky-400">
                            {row.consumer_account_no}
                          </td>
                          <td className="px-4 py-2.5 text-slate-300">
                            {row.toll_plaza_id} · {row.asset_code} · <span className="text-slate-100 font-medium">{row.location}</span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-200">
                            {row.months_billed} / {row.total_active_months}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-amber-300 font-bold">
                            {row.months_unpaid}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-purple-300 font-bold">
                            {row.months_negative}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-400">
                            {row.months_gen_pending}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-300">{row.last_billed_month}</td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-200">
                            {formatInr(row.total_billed_amount)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/20 text-purple-200 border border-purple-500/30">
                              {row.irregular_diagnosis || 'IRREGULAR'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              disabled={savingAc === row.consumer_account_no}
                              onClick={() => void handleToggleClassification(row, 'REGULAR')}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 disabled:opacity-50"
                            >
                              {savingAc === row.consumer_account_no ? 'Saving...' : 'Mark Regular'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Individual Irregular Bill History */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Irregular Individual Bills &amp; Negative Credit Records ({filteredIrregularBills.length})
                  </h4>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-2.5">Bill Month</th>
                        <th className="px-4 py-2.5">Consumer A/C No.</th>
                        <th className="px-4 py-2.5">Plaza · Location</th>
                        <th className="px-4 py-2.5">Bill Number</th>
                        <th className="px-4 py-2.5 text-right">Billed (₹)</th>
                        <th className="px-4 py-2.5 text-right">Paid (₹)</th>
                        <th className="px-4 py-2.5 text-right">Outstanding (₹)</th>
                        <th className="px-4 py-2.5">Status / Flag</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredIrregularBills.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                            No bills issued for these irregular consumers in the selected period.
                          </td>
                        </tr>
                      ) : (
                        filteredIrregularBills.map((b, idx) => (
                          <tr key={`${b.bill_month}-${b.bill_number}-${idx}`} className="hover:bg-slate-800/40">
                            <td className="px-4 py-2 font-mono font-bold text-slate-200">{b.bill_month}</td>
                            <td className="px-4 py-2 font-mono text-sky-400 font-bold">{b.consumer_account_no}</td>
                            <td className="px-4 py-2 text-slate-300">{b.toll_plaza_id} · {b.location}</td>
                            <td className="px-4 py-2 font-mono text-slate-200">{b.bill_number}</td>
                            <td className={`px-4 py-2 font-mono text-right font-bold ${b.total_amount_payable < 0 ? 'text-purple-300' : 'text-slate-200'}`}>
                              {formatInr(b.total_amount_payable)}
                            </td>
                            <td className="px-4 py-2 font-mono text-right text-slate-400">{formatInr(b.amount_paid)}</td>
                            <td className="px-4 py-2 font-mono text-right text-amber-300">{formatInr(b.outstanding_balance)}</td>
                            <td className="px-4 py-2">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  b.payment_status === 'NEGATIVE'
                                    ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40'
                                    : b.payment_status === 'UNPAID'
                                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                    : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                }`}
                              >
                                {b.payment_status === 'NEGATIVE' ? 'NEGATIVE CREDIT' : b.payment_status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Tab 4: Regular Paid Ledger */}
          {activeTab === 'regular-paid' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-100">
                  Regular Consumers · Cleared &amp; Paid Ledger ({filteredRegPaid.length})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3">Bill Month</th>
                      <th className="px-4 py-3">Consumer A/C No.</th>
                      <th className="px-4 py-3">Plaza · Location</th>
                      <th className="px-4 py-3">Bill Number</th>
                      <th className="px-4 py-3">Receipt No.</th>
                      <th className="px-4 py-3 text-right">Billed (₹)</th>
                      <th className="px-4 py-3 text-right">Paid (₹)</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredRegPaid.map((row, idx) => (
                      <tr key={`${row.bill_month}-${row.consumer_account_no}-${idx}`} className="hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono font-bold text-slate-200">{row.bill_month}</td>
                        <td className="px-4 py-2.5 font-mono font-bold text-sky-400">{row.consumer_account_no}</td>
                        <td className="px-4 py-2.5 text-slate-300">{row.toll_plaza_id} · {row.location}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-200">{row.bill_number}</td>
                        <td className="px-4 py-2.5 font-mono text-emerald-300">{row.receipt_no}</td>
                        <td className="px-4 py-2.5 font-mono text-right text-slate-200">{formatInr(row.total_amount_payable)}</td>
                        <td className="px-4 py-2.5 font-mono text-right font-bold text-emerald-300">{formatInr(row.amount_paid)}</td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            {row.payment_status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 5: Admin Classification Manager (52 Regular vs 8 Irregular) */}
          {activeTab === 'classification' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">
                    Manage Consumer Classification (Regular vs Irregular / Less-Important)
                  </h3>
                  <p className="text-xs text-slate-400">
                    Admin updates persist directly in Supabase <code className="text-slate-300">energy_master.consumer_account</code>.
                  </p>
                </div>
                <a
                  href={excelHref('classification')}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Classification Roster (.xlsx)
                </a>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3">Consumer A/C No.</th>
                      <th className="px-4 py-3">Plaza · Type · Location</th>
                      <th className="px-4 py-3 text-right">Billed / Active Mo</th>
                      <th className="px-4 py-3 text-right">Neg / Unpaid</th>
                      <th className="px-4 py-3">Current Class</th>
                      <th className="px-4 py-3">Audit Reason / Note</th>
                      <th className="px-4 py-3 text-right">Switch Class</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredClassification.map((row) => {
                      const isIrreg = row.billing_regularity === 'IRREGULAR';
                      return (
                        <tr key={row.consumer_account_no} className={isIrreg ? 'bg-purple-950/15' : 'hover:bg-slate-800/40'}>
                          <td className="px-4 py-2.5 font-mono font-bold text-sky-400">
                            {row.consumer_account_no}
                          </td>
                          <td className="px-4 py-2.5 text-slate-300">
                            {row.toll_plaza_id} · {row.bill_type} · {row.location}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-200">
                            {row.months_billed} / {row.total_active_months}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-300">
                            <span className="text-purple-300">{row.months_negative}</span> /{' '}
                            <span className="text-amber-300">{row.months_unpaid}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                isIrreg
                                  ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40'
                                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              }`}
                            >
                              {row.billing_regularity}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 min-w-[220px]">
                            <input
                              type="text"
                              value={reasonDrafts[row.consumer_account_no] ?? row.regularity_reason}
                              onChange={(e) =>
                                setReasonDrafts((prev) => ({
                                  ...prev,
                                  [row.consumer_account_no]: e.target.value,
                                }))
                              }
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-[11px] text-slate-200"
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              disabled={savingAc === row.consumer_account_no}
                              onClick={() =>
                                void handleToggleClassification(row, isIrreg ? 'REGULAR' : 'IRREGULAR')
                              }
                              className={`px-3 py-1 rounded-lg text-[11px] font-bold transition disabled:opacity-50 ${
                                isIrreg
                                  ? 'bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-300 border border-emerald-500/40'
                                  : 'bg-purple-500/20 hover:bg-purple-500/35 text-purple-200 border border-purple-500/40'
                              }`}
                            >
                              <Ban className="w-3 h-3 inline mr-1" />
                              {savingAc === row.consumer_account_no
                                ? 'Updating...'
                                : isIrreg
                                ? 'Mark Regular'
                                : 'Mark Irregular'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
