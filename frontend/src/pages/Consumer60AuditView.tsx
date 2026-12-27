import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Filter,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  Consumer60AuditResponse,
  NonMasterDeleteItem,
  NonMasterRecordItem,
} from '../types';

type AuditTab = 'billed-unpaid' | 'gen-pending' | 'billed-paid' | 'matrix-60' | 'non-master-cleanup';

const formatInr = (val: number | undefined | null): string => {
  const num = Number(val || 0);
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const rowUniqueKey = (r: NonMasterRecordItem): string =>
  `${r.source_table}::${r.key_column}::${r.record_key}`;

export const Consumer60AuditView: React.FC = () => {
  const [billMonth, setBillMonth] = useState<string>('ALL');
  const [tollPlaza, setTollPlaza] = useState<string>('ALL');
  const [billType, setBillType] = useState<string>('ALL');
  const [includePartial, setIncludePartial] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTab, setActiveTab] = useState<AuditTab>('billed-unpaid');

  const [data, setData] = useState<Consumer60AuditResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // DB Cleanup controls for out-of-60 rows
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [deleteReason, setDeleteReason] = useState<string>(
    'Out-of-60 consumer record removed by Admin from 60-Consumer Audit UI'
  );
  const [pendingConfirm, setPendingConfirm] = useState<{
    mode: 'single' | 'bulk';
    items: NonMasterRecordItem[];
  } | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getConsumer60Audit({
        bill_month: billMonth,
        toll_plaza: tollPlaza,
        bill_type: billType,
        include_partial: includePartial,
      });
      setData(res);
      setSelectedKeys(new Set());
    } catch (err: any) {
      setError(err?.message || 'Failed to load 60-Consumer Audit data.');
    } finally {
      setLoading(false);
    }
  }, [billMonth, tollPlaza, billType, includePartial]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const queryLower = searchQuery.trim().toLowerCase();

  const filterBySearch = useCallback(
    <T extends Record<string, any>>(items: T[]): T[] => {
      if (!queryLower) return items;
      return items.filter((item) =>
        [
          item.consumer_account_no,
          item.bill_number,
          item.receipt_no,
          item.document_no,
          item.bill_month,
          item.toll_plaza_id,
          item.bill_type,
          item.location,
          item.asset_code,
          item.source_filename,
          item.source_table,
          item.audit_status,
          item.payment_status,
        ]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(queryLower))
      );
    },
    [queryLower]
  );

  const filteredMonthlySummary = useMemo(
    () =>
      (data?.monthly_summary || []).filter(
        (m) => billMonth === 'ALL' || m.bill_month === billMonth
      ),
    [data?.monthly_summary, billMonth]
  );

  const monthlyTotals = useMemo(
    () =>
      filteredMonthlySummary.reduce(
        (acc, m) => ({
          billed: acc.billed + m.billed_total_consumers,
          paid: acc.paid + m.billed_and_paid_count,
          unpaid: acc.unpaid + m.billed_payment_pending_count,
          partial: acc.partial + m.billed_partial_count,
          genPending: acc.genPending + m.bill_generation_pending_count,
          nonMaster: acc.nonMaster + m.extra_non_master_bills_count,
          billedAmt: acc.billedAmt + m.total_billed_amount,
          paidAmt: acc.paidAmt + m.total_paid_amount,
          pendingAmt: acc.pendingAmt + m.total_outstanding_amount,
        }),
        {
          billed: 0,
          paid: 0,
          unpaid: 0,
          partial: 0,
          genPending: 0,
          nonMaster: 0,
          billedAmt: 0,
          paidAmt: 0,
          pendingAmt: 0,
        }
      ),
    [filteredMonthlySummary]
  );

  const filteredUnpaid = useMemo(
    () => filterBySearch(data?.billed_payment_not_done || []),
    [data?.billed_payment_not_done, filterBySearch]
  );
  const filteredGenPending = useMemo(
    () => filterBySearch(data?.bill_generation_pending || []),
    [data?.bill_generation_pending, filterBySearch]
  );
  const filteredPaid = useMemo(
    () => filterBySearch(data?.billed_and_paid || []),
    [data?.billed_and_paid, filterBySearch]
  );
  const filteredMatrix = useMemo(
    () => filterBySearch(data?.consumer_60_matrix || []),
    [data?.consumer_60_matrix, filterBySearch]
  );
  const filteredNonMaster = useMemo(
    () => filterBySearch(data?.non_master_records || []),
    [data?.non_master_records, filterBySearch]
  );

  const displayedPendingAmount = useMemo(
    () =>
      filteredUnpaid.reduce(
        (sum, row) => sum + Number(row.outstanding_balance ?? (row.total_amount_payable - row.amount_paid)),
        0
      ),
    [filteredUnpaid]
  );
  const displayedPaidAmount = useMemo(
    () => filteredPaid.reduce((sum, row) => sum + Number(row.amount_paid || 0), 0),
    [filteredPaid]
  );

  const toggleSelectRow = (row: NonMasterRecordItem) => {
    const key = rowUniqueKey(row);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAllNonMaster = () => {
    if (selectedKeys.size === filteredNonMaster.length && filteredNonMaster.length > 0) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(filteredNonMaster.map(rowUniqueKey)));
    }
  };

  const executeConfirmedDelete = async () => {
    if (!pendingConfirm || pendingConfirm.items.length === 0) return;
    setDeleting(true);
    setFeedback(null);
    try {
      const items: NonMasterDeleteItem[] = pendingConfirm.items.map((r) => ({
        source_table: r.source_table,
        record_key: r.record_key,
        key_column: r.key_column,
      }));
      if (pendingConfirm.mode === 'single' && items.length === 1) {
        const res = await api.deleteNonMasterRecord({
          ...items[0],
          reason: deleteReason,
          actor: 'Admin',
        });
        setFeedback({
          type: 'success',
          text: `Deleted ${res.source_table} record (${pendingConfirm.items[0].document_no || items[0].record_key}) and stored immutable archive snapshot.`,
        });
      } else {
        const res = await api.bulkDeleteNonMasterRecords({
          records: items,
          reason: deleteReason,
          actor: 'Admin',
        });
        if (res.errors && res.errors.length > 0) {
          setFeedback({
            type: res.deleted_count > 0 ? 'success' : 'error',
            text: `Deleted ${res.deleted_count} record(s); warnings: ${res.errors.join('; ')}`,
          });
        } else {
          setFeedback({
            type: 'success',
            text: `Deleted ${res.deleted_count} out-of-60 record(s) from Supabase and archived audit snapshots.`,
          });
        }
      }
      setPendingConfirm(null);
      await loadAudit();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to delete non-60 consumer record(s).',
      });
    } finally {
      setDeleting(false);
    }
  };

  const kpis = data?.kpis;
  const activeMonthsCount = kpis?.active_months_count ?? data?.available_months?.length ?? 0;
  const excelUrlFor = (
    section: 'all' | 'month-summary' | 'billed-unpaid' | 'gen-pending' | 'billed-paid' | 'matrix-60' | 'non-master'
  ) =>
    api.downloadConsumer60AuditExcelUrl(
      billMonth,
      tollPlaza,
      billType,
      includePartial,
      searchQuery,
      section
    );

  const hasActiveFilters =
    billMonth !== 'ALL' || tollPlaza !== 'ALL' || billType !== 'ALL' || includePartial || queryLower !== '';

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-slate-100">
                60 Consumer Master Audit &amp; Guardrails
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                {data ? `${kpis?.filtered_master_total ?? 0} / ${kpis?.master_total ?? 60} Master Scope` : '60 Consumer Scope'}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/10 text-sky-300 border border-sky-500/30">
                {billMonth === 'ALL' ? `All ${activeMonthsCount} Months` : `Month: ${billMonth}`}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Strict 60-consumer ledger: all sub-modules &amp; Excel exports synchronize dynamically across All Months or any selected cycle.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadAudit()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <a
            href={excelUrlFor('all')}
            download
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/20 transition"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Download 60-Consumer Audit Excel (.xlsx)
          </a>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 mr-1">
          <Filter className="w-3.5 h-3.5 text-emerald-400" />
          <span>Audit Filters:</span>
        </div>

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
          <option value="ALL">All Plazas (60)</option>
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
          <option value="ALL">All Types (3 HT / 57 LT)</option>
          <option value="HT">HT Only</option>
          <option value="LT">LT Only</option>
        </select>

        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none px-2 py-1 rounded-lg bg-slate-950/60 border border-slate-800">
          <input
            type="checkbox"
            checked={includePartial}
            onChange={(e) => setIncludePartial(e.target.checked)}
            className="rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
          />
          Include Partial Paid in Pending List
        </label>

        <div className="relative flex-1 min-w-[210px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search A/C No., Bill #, Receipt #, Asset, Location..."
            className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => {
              setBillMonth('ALL');
              setTollPlaza('ALL');
              setBillType('ALL');
              setIncludePartial(false);
              setSearchQuery('');
            }}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition"
          >
            Reset All
          </button>
        )}
      </div>

      {/* Feedback & Error Alerts */}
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

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Authoritative Scope
          </span>
          <div className="text-2xl font-extrabold text-slate-100 mt-1">
            {kpis?.filtered_master_total ?? 60}{' '}
            <span className="text-xs font-normal text-slate-500">/ {kpis?.master_total ?? 60}</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">Non-60 uploads &amp; CRUD blocked</p>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('billed-unpaid')}
          className="text-left p-4 rounded-2xl bg-slate-900 border border-amber-500/30 hover:border-amber-400/60 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              1. Billed · Pay Pending
            </span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-extrabold text-amber-300 mt-1">
            {filteredUnpaid.length}
            {billMonth === 'ALL' && (data?.latest_month || data?.matrix_month) && (
              <span className="text-xs font-normal text-slate-400 ml-1.5">
                ({data?.latest_month || data?.matrix_month}: {kpis?.active_month_unpaid_count ?? 0})
              </span>
            )}
          </div>
          <p className="text-[11px] text-amber-200/80 mt-1 font-mono">
            Pending: {formatInr(displayedPendingAmount)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('gen-pending')}
          className="text-left p-4 rounded-2xl bg-slate-900 border border-sky-500/30 hover:border-sky-400/60 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
              2. Bill Gen Pending ({billMonth === 'ALL' ? `All ${activeMonthsCount} Mo` : billMonth})
            </span>
            <AlertTriangle className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-extrabold text-sky-300 mt-1">
            {filteredGenPending.length}
            {billMonth !== 'ALL' && (
              <span className="text-xs font-normal text-slate-500">
                {' '}/ {kpis?.filtered_master_total ?? 60}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {billMonth === 'ALL'
              ? `Across ${activeMonthsCount} mo · Latest (${data?.latest_month || '—'}): ${kpis?.active_month_gen_pending_count ?? 0}`
              : `No bill generated for ${billMonth}`}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('billed-paid')}
          className="text-left p-4 rounded-2xl bg-slate-900 border border-emerald-500/30 hover:border-emerald-400/60 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              3. Billed &amp; Paid (Count)
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-extrabold text-emerald-300 mt-1">
            {filteredPaid.length}
            {billMonth === 'ALL' && (data?.latest_month || data?.matrix_month) && (
              <span className="text-xs font-normal text-slate-400 ml-1.5">
                ({data?.latest_month || data?.matrix_month}: {kpis?.active_month_paid_count ?? 0})
              </span>
            )}
          </div>
          <p className="text-[11px] text-emerald-200/80 mt-1 font-mono">
            Paid: {formatInr(displayedPaidAmount)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('non-master-cleanup')}
          className={`text-left p-4 rounded-2xl border transition ${
            filteredNonMaster.length > 0
              ? 'bg-rose-950/30 border-rose-500/50 hover:border-rose-400'
              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">
              4. Out-of-60 DB Rows
            </span>
            <Ban className="w-4 h-4 text-rose-400" />
          </div>
          <div className="text-2xl font-extrabold text-rose-300 mt-1">
            {filteredNonMaster.length}
          </div>
          <p className="text-[11px] text-rose-200/80 mt-1">
            {filteredNonMaster.length > 0
              ? 'Click to review & delete rogue DB rows'
              : 'Clean DB · 0 rogue rows'}
          </p>
        </button>
      </div>

      {/* Month-Wise Numbers Summary Bar */}
      {filteredMonthlySummary.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                {billMonth === 'ALL'
                  ? `Bill Month-Wise Numbers across ${kpis?.filtered_master_total ?? 60} Consumers (${filteredMonthlySummary.length} Months)`
                  : `Selected Month Breakdown (${billMonth})`}
              </h2>
              {billMonth !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setBillMonth('ALL')}
                  className="px-2.5 py-0.5 rounded-lg text-[11px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25 transition"
                >
                  Show All Months
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                Click any month row to filter all sub-modules
              </span>
              <a
                href={excelUrlFor('month-summary')}
                download
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition"
              >
                <Download className="w-3 h-3" />
                Excel
              </a>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-2.5">Bill Month</th>
                  <th className="px-4 py-2.5 text-right">Target 60</th>
                  <th className="px-4 py-2.5 text-right">Billed</th>
                  <th className="px-4 py-2.5 text-right text-emerald-400">Billed &amp; Paid</th>
                  <th className="px-4 py-2.5 text-right text-amber-400">Pay Pending</th>
                  <th className="px-4 py-2.5 text-right">Partial</th>
                  <th className="px-4 py-2.5 text-right text-sky-400">Bill Gen Pending</th>
                  <th className="px-4 py-2.5 text-right text-rose-400">Non-60 Excluded</th>
                  <th className="px-4 py-2.5 text-right">Billed Amt</th>
                  <th className="px-4 py-2.5 text-right">Paid Amt</th>
                  <th className="px-4 py-2.5 text-right">Pending Amt</th>
                  <th className="px-4 py-2.5 text-right">Clearance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {filteredMonthlySummary.map((m) => (
                  <tr
                    key={m.bill_month}
                    onClick={() => setBillMonth(billMonth === m.bill_month ? 'ALL' : m.bill_month)}
                    className={`cursor-pointer hover:bg-slate-800/40 transition ${
                      billMonth === m.bill_month ? 'bg-emerald-950/25' : ''
                    }`}
                  >
                    <td className="px-4 py-2.5 font-bold text-slate-100">{m.bill_month}</td>
                    <td className="px-4 py-2.5 text-right text-slate-400">{m.target_consumers}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-slate-200">
                      {m.billed_total_consumers}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-emerald-400">
                      {m.billed_and_paid_count}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-amber-400">
                      {m.billed_payment_pending_count}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-300">
                      {m.billed_partial_count}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-sky-400">
                      {m.bill_generation_pending_count}
                    </td>
                    <td className="px-4 py-2.5 text-right text-rose-400">
                      {m.extra_non_master_bills_count}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-200">
                      {formatInr(m.total_billed_amount)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-emerald-300">
                      {formatInr(m.total_paid_amount)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-amber-300">
                      {formatInr(m.total_outstanding_amount)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-slate-200">
                      {m.clearance_pct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              {filteredMonthlySummary.length > 1 && (
                <tfoot className="bg-slate-950/90 border-t-2 border-slate-700 font-mono text-xs font-bold">
                  <tr>
                    <td className="px-4 py-2.5 text-slate-100">
                      TOTAL ({filteredMonthlySummary.length} mo)
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-400">
                      {filteredMonthlySummary.length * (kpis?.filtered_master_total ?? 60)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-100">{monthlyTotals.billed}</td>
                    <td className="px-4 py-2.5 text-right text-emerald-400">{monthlyTotals.paid}</td>
                    <td className="px-4 py-2.5 text-right text-amber-400">{monthlyTotals.unpaid}</td>
                    <td className="px-4 py-2.5 text-right text-slate-300">{monthlyTotals.partial}</td>
                    <td className="px-4 py-2.5 text-right text-sky-400">{monthlyTotals.genPending}</td>
                    <td className="px-4 py-2.5 text-right text-rose-400">{monthlyTotals.nonMaster}</td>
                    <td className="px-4 py-2.5 text-right text-slate-100">
                      {formatInr(monthlyTotals.billedAmt)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-emerald-300">
                      {formatInr(monthlyTotals.paidAmt)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-amber-300">
                      {formatInr(monthlyTotals.pendingAmt)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-200">
                      {monthlyTotals.billed > 0
                        ? `${((monthlyTotals.paid / monthlyTotals.billed) * 100).toFixed(1)}%`
                        : '0.0%'}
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
            id: 'billed-unpaid' as AuditTab,
            label: `1. Billed · Payment Not Done (${filteredUnpaid.length})`,
          },
          {
            id: 'gen-pending' as AuditTab,
            label: `2. Bill Generation Pending (${filteredGenPending.length})`,
          },
          {
            id: 'billed-paid' as AuditTab,
            label: `3. Billed & Payment Done (${filteredPaid.length})`,
          },
          {
            id: 'matrix-60' as AuditTab,
            label: `60-Consumer Matrix (${filteredMatrix.length})`,
          },
          {
            id: 'non-master-cleanup' as AuditTab,
            label: `4. Out-of-60 Blocked & DB Cleanup (${filteredNonMaster.length})`,
            danger: filteredNonMaster.length > 0,
          },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition ${
              activeTab === tab.id
                ? tab.danger
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/50'
                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {loading && !data ? (
        <div className="p-12 text-center text-slate-400 text-sm bg-slate-900 rounded-2xl border border-slate-800">
          Loading 60-Consumer audit register...
        </div>
      ) : (
        <>
          {/* Tab 1: Billed · Payment Not Done */}
          {activeTab === 'billed-unpaid' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">
                    Bill Month-Wise · Consumer-Wise Billed Done, Payment NOT Done
                  </h3>
                  <p className="text-xs text-slate-400">
                    Strict 60-consumer scope · {billMonth === 'ALL' ? `All ${activeMonthsCount} months` : `Cycle ${billMonth}`}
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-mono font-bold text-amber-300">
                    {filteredUnpaid.length} records · {formatInr(displayedPendingAmount)}
                  </span>
                  <a
                    href={excelUrlFor('billed-unpaid')}
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Pending (.xlsx)
                  </a>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3">Bill Month</th>
                      <th className="px-4 py-3">Consumer A/C No.</th>
                      <th className="px-4 py-3">Plaza / Type</th>
                      <th className="px-4 py-3">Asset / Location</th>
                      <th className="px-4 py-3">Bill Number</th>
                      <th className="px-4 py-3">Issue / Due Date</th>
                      <th className="px-4 py-3 text-right">Billed (₹)</th>
                      <th className="px-4 py-3 text-right">Paid (₹)</th>
                      <th className="px-4 py-3 text-right">Pending (₹)</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredUnpaid.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                          No unpaid billed consumers found for the selected filters.
                        </td>
                      </tr>
                    ) : (
                      filteredUnpaid.map((row, idx) => (
                        <tr
                          key={`${row.bill_month}-${row.consumer_account_no}-${idx}`}
                          className="hover:bg-slate-800/40"
                        >
                          <td className="px-4 py-2.5 font-mono font-bold text-slate-200">
                            {row.bill_month}
                          </td>
                          <td className="px-4 py-2.5 font-mono font-bold text-sky-400">
                            {row.consumer_account_no}
                          </td>
                          <td className="px-4 py-2.5 text-slate-300">
                            {row.toll_plaza_id} · {row.bill_type}
                          </td>
                          <td className="px-4 py-2.5 text-slate-400">
                            <span className="text-slate-200 font-medium">{row.asset_code}</span> ·{' '}
                            {row.location}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-200">{row.bill_number}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-400">
                            {row.bill_issue_date || '—'} / {row.due_date || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-200">
                            {formatInr(row.total_amount_payable)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-400">
                            {formatInr(row.amount_paid)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right font-bold text-amber-300">
                            {formatInr(row.outstanding_balance)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                row.payment_status === 'PARTIAL'
                                  ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                              }`}
                            >
                              {row.payment_status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 2: Bill Generation Pending */}
          {activeTab === 'gen-pending' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">
                    Bill Generation Pending ({billMonth === 'ALL' ? `All ${activeMonthsCount} Months` : billMonth})
                  </h3>
                  <p className="text-xs text-slate-400">
                    {billMonth === 'ALL'
                      ? `All unbilled consumer-months across ${activeMonthsCount} billing cycles`
                      : `Authorized consumers with NO official bill posted in cycle ${billMonth}`}
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-mono font-bold text-sky-300">
                    {filteredGenPending.length} pending entries
                  </span>
                  <a
                    href={excelUrlFor('gen-pending')}
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Gen Pending (.xlsx)
                  </a>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3">Pending Month</th>
                      <th className="px-4 py-3">Consumer A/C No.</th>
                      <th className="px-4 py-3">Plaza</th>
                      <th className="px-4 py-3">Type / Scope</th>
                      <th className="px-4 py-3">Asset Code</th>
                      <th className="px-4 py-3">Location</th>
                      <th className="px-4 py-3">Division</th>
                      <th className="px-4 py-3 text-right">Sanctioned Load (kW)</th>
                      <th className="px-4 py-3 text-right">Consumer Missing Mo</th>
                      <th className="px-4 py-3">Audit Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredGenPending.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-8 text-center text-emerald-400">
                          All consumers in this scope have generated bills!
                        </td>
                      </tr>
                    ) : (
                      filteredGenPending.map((row, idx) => (
                        <tr
                          key={`${row.bill_month}-${row.consumer_account_no}-${idx}`}
                          className="hover:bg-slate-800/40"
                        >
                          <td className="px-4 py-2.5 font-mono font-bold text-slate-200">
                            {row.bill_month}
                          </td>
                          <td className="px-4 py-2.5 font-mono font-bold text-sky-400">
                            {row.consumer_account_no}
                          </td>
                          <td className="px-4 py-2.5 text-slate-200 font-semibold">
                            {row.toll_plaza_id}
                          </td>
                          <td className="px-4 py-2.5 text-slate-300">
                            {row.bill_type} · {row.consumer_scope}
                          </td>
                          <td className="px-4 py-2.5 text-slate-300">{row.asset_code}</td>
                          <td className="px-4 py-2.5 text-slate-400">{row.location}</td>
                          <td className="px-4 py-2.5 text-slate-400">{row.division_name}</td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-300">
                            {Number(row.sanctioned_load_kw || 0).toFixed(1)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-sky-300">
                            {row.pending_months_count ?? 1} / {row.total_active_months ?? 1}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                              {row.audit_status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 3: Billed & Payment Done */}
          {activeTab === 'billed-paid' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">
                    Billed &amp; Payment Done — Cleared Consumer Ledger
                  </h3>
                  <p className="text-xs text-slate-400">
                    Cleared entries in active filter: {filteredPaid.length} · Total Paid: {formatInr(displayedPaidAmount)}
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    Count: {filteredPaid.length} Paid
                  </span>
                  <a
                    href={excelUrlFor('billed-paid')}
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Paid (.xlsx)
                  </a>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3">Bill Month</th>
                      <th className="px-4 py-3">Consumer A/C No.</th>
                      <th className="px-4 py-3">Plaza / Type</th>
                      <th className="px-4 py-3">Location</th>
                      <th className="px-4 py-3">Bill Number</th>
                      <th className="px-4 py-3">Receipt No.</th>
                      <th className="px-4 py-3">Collection Date / Mode</th>
                      <th className="px-4 py-3 text-right">Billed (₹)</th>
                      <th className="px-4 py-3 text-right">Paid (₹)</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredPaid.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                          No cleared Billed &amp; Paid consumer records match the selected filters.
                        </td>
                      </tr>
                    ) : (
                      filteredPaid.map((row, idx) => (
                        <tr
                          key={`${row.bill_month}-${row.consumer_account_no}-${idx}`}
                          className="hover:bg-slate-800/40"
                        >
                          <td className="px-4 py-2.5 font-mono font-bold text-slate-200">
                            {row.bill_month}
                          </td>
                          <td className="px-4 py-2.5 font-mono font-bold text-sky-400">
                            {row.consumer_account_no}
                          </td>
                          <td className="px-4 py-2.5 text-slate-300">
                            {row.toll_plaza_id} · {row.bill_type}
                          </td>
                          <td className="px-4 py-2.5 text-slate-400">{row.location}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-200">{row.bill_number}</td>
                          <td className="px-4 py-2.5 font-mono text-emerald-300">{row.receipt_no}</td>
                          <td className="px-4 py-2.5 text-slate-400">
                            {row.collections_date || '—'} · {row.payment_type || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right text-slate-200">
                            {formatInr(row.total_amount_payable)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-right font-bold text-emerald-300">
                            {formatInr(row.amount_paid)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              {row.payment_status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 4: Complete 60-Consumer Matrix */}
          {activeTab === 'matrix-60' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">
                    Full {kpis?.filtered_master_total ?? 60}-Consumer Matrix (
                    {billMonth === 'ALL' ? `Rolled up across All ${activeMonthsCount} Months` : billMonth})
                  </h3>
                  <p className="text-xs text-slate-400">
                    1-to-1 status of every authoritative consumer across {billMonth === 'ALL' ? 'all cycles' : `cycle ${billMonth}`}
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-mono text-slate-300">
                    {filteredMatrix.length} rows
                  </span>
                  <a
                    href={excelUrlFor('matrix-60')}
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Matrix (.xlsx)
                  </a>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-3">#</th>
                      <th className="px-4 py-3">Consumer A/C No.</th>
                      <th className="px-4 py-3">Plaza / Type</th>
                      <th className="px-4 py-3">Asset / Location</th>
                      {billMonth === 'ALL' ? (
                        <>
                          <th className="px-4 py-3 text-right">Billed Mo</th>
                          <th className="px-4 py-3 text-right text-emerald-400">Paid Mo</th>
                          <th className="px-4 py-3 text-right text-amber-400">Unpaid Mo</th>
                          <th className="px-4 py-3 text-right text-sky-400">Gen Pend Mo</th>
                        </>
                      ) : (
                        <>
                          <th className="px-4 py-3">Bill Number</th>
                          <th className="px-4 py-3">Receipt No.</th>
                        </>
                      )}
                      <th className="px-4 py-3 text-right">Billed (₹)</th>
                      <th className="px-4 py-3 text-right">Paid (₹)</th>
                      <th className="px-4 py-3 text-right">Outstanding (₹)</th>
                      <th className="px-4 py-3">Audit Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredMatrix.map((row, idx) => (
                      <tr key={row.consumer_account_no} className="hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 text-slate-500 font-mono">{idx + 1}</td>
                        <td className="px-4 py-2.5 font-mono font-bold text-sky-400">
                          {row.consumer_account_no}
                        </td>
                        <td className="px-4 py-2.5 text-slate-300">
                          {row.toll_plaza_id} · {row.bill_type}
                        </td>
                        <td className="px-4 py-2.5 text-slate-400">
                          <span className="text-slate-200">{row.asset_code}</span> · {row.location}
                        </td>
                        {billMonth === 'ALL' ? (
                          <>
                            <td className="px-4 py-2.5 font-mono text-right text-slate-200">
                              {row.months_billed_count ?? 0} / {activeMonthsCount}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-right text-emerald-400 font-bold">
                              {row.months_paid_count ?? 0}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-right text-amber-400 font-bold">
                              {row.months_unpaid_count ?? 0}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-right text-sky-400 font-bold">
                              {row.months_gen_pending_count ?? 0}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-4 py-2.5 font-mono text-slate-200">{row.bill_number}</td>
                            <td className="px-4 py-2.5 font-mono text-slate-300">{row.receipt_no}</td>
                          </>
                        )}
                        <td className="px-4 py-2.5 font-mono text-right text-slate-200">
                          {formatInr(row.total_amount_payable)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-right text-emerald-300">
                          {formatInr(row.amount_paid)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-right text-amber-300">
                          {formatInr(row.outstanding_balance)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              row.audit_status === 'BILLED & PAYMENT DONE' || row.audit_status === 'ALL CYCLES PAID'
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : row.audit_status.includes('PAYMENT NOT DONE') || row.audit_status.includes('PAYMENT PENDING')
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : row.audit_status.includes('PARTIAL')
                                ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                                : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                            }`}
                          >
                            {row.audit_status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 5: Out-of-60 Blocked & DB Cleanup */}
          {activeTab === 'non-master-cleanup' && (
            <div className="space-y-4">
              {/* Guardrail Status Banner */}
              <div className="p-4 rounded-2xl bg-slate-900 border border-rose-500/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">
                      Non-60 Consumer Blocking &amp; Database Cleanup Console
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      New PDF uploads, Review Queue posting, and Bills/Receipts CRUD automatically reject any consumer outside the 60 Master list. Existing rogue records found in Supabase are isolated below for safe Admin deletion (archived permanently in <code className="text-slate-300">unposted_extraction_archive</code>).
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={excelUrlFor('non-master')}
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export (.xlsx)
                  </a>
                  {filteredNonMaster.length > 0 && (
                    <button
                      type="button"
                      disabled={selectedKeys.size === 0 || deleting}
                      onClick={() => {
                        const chosen = filteredNonMaster.filter((r) =>
                          selectedKeys.has(rowUniqueKey(r))
                        );
                        setPendingConfirm({ mode: 'bulk', items: chosen });
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-400 text-slate-950 disabled:opacity-40 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Selected ({selectedKeys.size})
                    </button>
                  )}
                </div>
              </div>

              {/* Inline Confirmation Bar */}
              {pendingConfirm && (
                <div className="p-4 rounded-2xl bg-rose-950/50 border border-rose-400/60 space-y-3">
                  <div className="flex items-center gap-2 text-rose-200 text-xs font-bold">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>
                      Confirm permanent deletion of {pendingConfirm.items.length} out-of-60 DB record(s)?
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                    <input
                      type="text"
                      value={deleteReason}
                      onChange={(e) => setDeleteReason(e.target.value)}
                      placeholder="Audit deletion reason..."
                      className="flex-1 bg-slate-950 border border-rose-500/40 rounded-xl px-3 py-1.5 text-xs text-slate-100"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void executeConfirmedDelete()}
                        className="px-4 py-1.5 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-400 text-slate-950 disabled:opacity-50"
                      >
                        {deleting ? 'Deleting...' : 'Confirm Delete & Archive'}
                      </button>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => setPendingConfirm(null)}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Out-of-60 Records Table */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/60 text-[11px] uppercase text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-3 w-10">
                          <input
                            type="checkbox"
                            aria-label="Select all out-of-60 records"
                            checked={
                              filteredNonMaster.length > 0 &&
                              selectedKeys.size === filteredNonMaster.length
                            }
                            onChange={toggleSelectAllNonMaster}
                            className="rounded border-slate-600 bg-slate-900 text-rose-500"
                          />
                        </th>
                        <th className="px-4 py-3">Database Table</th>
                        <th className="px-4 py-3">Consumer A/C No.</th>
                        <th className="px-4 py-3">Bill / Receipt No.</th>
                        <th className="px-4 py-3">Bill Month</th>
                        <th className="px-4 py-3 text-right">Amount (₹)</th>
                        <th className="px-4 py-3">Source File</th>
                        <th className="px-4 py-3">Violation Reason</th>
                        <th className="px-4 py-3 text-right">Admin Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredNonMaster.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-10 text-center text-emerald-400">
                            All billing &amp; receipt tables match strictly the 60 Consumer Master list. Zero rogue rows found.
                          </td>
                        </tr>
                      ) : (
                        filteredNonMaster.map((row) => {
                          const rk = rowUniqueKey(row);
                          return (
                            <tr key={rk} className="hover:bg-rose-950/15">
                              <td className="px-4 py-2.5">
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${row.source_table} ${row.record_key}`}
                                  checked={selectedKeys.has(rk)}
                                  onChange={() => toggleSelectRow(row)}
                                  className="rounded border-slate-600 bg-slate-900 text-rose-500"
                                />
                              </td>
                              <td className="px-4 py-2.5 font-mono text-rose-300">
                                {row.source_table}
                              </td>
                              <td className="px-4 py-2.5 font-mono font-bold text-rose-400">
                                {row.consumer_account_no || '(BLANK)'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-slate-200">
                                {row.document_no || '—'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-slate-300">
                                {row.bill_month || '—'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-right text-slate-200">
                                {formatInr(row.amount)}
                              </td>
                              <td className="px-4 py-2.5 text-slate-400 max-w-[180px] truncate" title={row.source_filename}>
                                {row.source_filename || '—'}
                              </td>
                              <td className="px-4 py-2.5 text-slate-300">{row.reason}</td>
                              <td className="px-4 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingConfirm({ mode: 'single', items: [row] })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Delete
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
