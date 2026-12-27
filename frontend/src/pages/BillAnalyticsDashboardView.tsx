import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { LazyVisible } from '../components/LazyVisible';
import {
  IndianRupee,
  Zap,
  CreditCard,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Building2,
  Filter,
  RefreshCw,
  RotateCcw,
  Users,
  Award,
  Flame,
  Edit3,
  PieChart as PieChartIcon,
  ShieldAlert,
  History,
  Download,
} from 'lucide-react';
// Recharts is heavy; load chart components only when the dashboard charts render
const AnalyticsCashflowChart = lazy(() =>
  import('../components/AnalyticsCharts').then((m) => ({ default: m.AnalyticsCashflowChart }))
);
const AnalyticsChargeDonut = lazy(() =>
  import('../components/AnalyticsCharts').then((m) => ({ default: m.AnalyticsChargeDonut }))
);
const AnalyticsEnergyPenaltyChart = lazy(() =>
  import('../components/AnalyticsCharts').then((m) => ({ default: m.AnalyticsEnergyPenaltyChart }))
);

const ChartFallback = () => (
  <div className="h-full w-full flex items-center justify-center text-xs text-slate-500">Loading chart…</div>
);

interface BillAnalyticsProps {
  onNavigateToCrud?: (tab?: 'bills' | 'receipts' | 'consumers' | 'budgets') => void;
}

const fmtMoney = (n?: number | null) =>
  `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const fmtMoneyDec = (n?: number | null) =>
  `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const BillAnalyticsDashboardView: React.FC<BillAnalyticsProps> = ({ onNavigateToCrud }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [plaza, setPlaza] = useState('ALL');
  const [billType, setBillType] = useState('ALL');
  const [billMonth, setBillMonth] = useState('ALL');
  const [scope, setScope] = useState('ALL');
  const [paymentStatus, setPaymentStatus] = useState('ALL');

  // Deep-dive subtab
  const [detailTab, setDetailTab] = useState<'consumers' | 'unpaid' | 'risks' | 'clearance' | 'budgets' | 'audit'>('consumers');
  const [unpaidMonthFilter, setUnpaidMonthFilter] = useState<string>('ALL');
  const [unpaidMode, setUnpaidMode] = useState<'UNPAID' | 'ALL'>('UNPAID');
  const [unpaidSearch, setUnpaidSearch] = useState<string>('');

  const abortRef = useRef<AbortController | null>(null);

  const fetchAnalytics = async (forceRefresh = false) => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await api.getBillAnalytics(
        {
          toll_plaza: plaza,
          bill_type: billType,
          bill_month: billMonth,
          consumer_scope: scope,
          payment_status: paymentStatus,
          refresh: forceRefresh,
        },
        controller.signal
      );
      if (!controller.signal.aborted) {
        setData(res);
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      setError(e?.message || 'Failed to load Energy Bill Analytics');
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchAnalytics(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [plaza, billType, billMonth, scope, paymentStatus]);

  const resetFilters = () => {
    setPlaza('ALL');
    setBillType('ALL');
    setBillMonth('ALL');
    setScope('ALL');
    setPaymentStatus('ALL');
  };

  const kpis = data?.kpis || {};
  const availableMonths: string[] = data?.filters?.available_months || [];
  const monthlyTrend: any[] = data?.monthly_trend || [];
  const chargeBreakdown: any[] = data?.charge_breakdown || [];
  const plazaMatrix: any[] = data?.plaza_matrix || [];
  const feederSplit: any[] = data?.feeder_split || [];
  const paymentModes: any[] = data?.payment_modes || [];
  const topConsumers: any[] = data?.top_consumers || [];
  const riskWatchlist: any[] = data?.risk_watchlist || [];
  const budgetVsActual: any[] = data?.budget_vs_actual || [];
  const monthClearance: any[] = data?.month_wise_clearance || [];
  const billedUnpaidConsumers: any[] = data?.billed_unpaid_consumers || [];
  const billedUnpaidSummary: any = data?.billed_unpaid_summary || {};
  const billedUnpaidMonths: any[] = billedUnpaidSummary?.months || [];
  const auditEvents: any[] = data?.recent_audit_events || [];

  const totalChargeSum = chargeBreakdown.reduce((acc, c) => acc + (c.value || 0), 0) || 1;

  const headerBanner = (
        <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-900 via-slate-900 to-emerald-950/40 border border-slate-800 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  Live Cloud Supabase PostgreSQL
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-sky-500/15 text-sky-400 border border-sky-500/30">
                  {data ? `${kpis.billed_accounts || 0} / ${kpis.master_accounts || 0} Master Consumers Billed` : 'Loading live metrics...'}
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-100 tracking-tight mt-2">
                ENERGY BILLS &amp; RECEIPTS ANALYTICS COMMAND
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Executive financial intelligence, tariff efficiency, prompt-rebate profit &amp; loss, receipt clearance, and risk surveillance across TP01 · TP02 · TP03.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onNavigateToCrud && (
                <button
                  onClick={() => onNavigateToCrud('bills')}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-emerald-950/30 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Open CRUD Manager
                </button>
              )}
              <button
                onClick={() => window.open(api.downloadMergedReconciliationExcelUrl, '_blank')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-sky-400" />
                Export Unified Excel
              </button>
              <button
                onClick={() => fetchAnalytics(true)}
                disabled={loading}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="mt-5 pt-4 border-t border-slate-800/80 flex flex-wrap items-center gap-2.5 text-xs">
            <div className="flex items-center gap-1.5 text-slate-400 font-semibold mr-1">
              <Filter className="w-3.5 h-3.5 text-emerald-400" />
              <span>SLICERS:</span>
            </div>

            <select
              aria-label="Filter by toll plaza"
              value={plaza}
              onChange={(e) => setPlaza(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-slate-200 font-medium outline-none cursor-pointer"
            >
              <option value="ALL">All Toll Plazas</option>
              <option value="TP01">TP01 · Km 24+500</option>
              <option value="TP02">TP02 · Km 68+200</option>
              <option value="TP03">TP03 · Km 112+800</option>
            </select>

            <select
              aria-label="Filter by feeder type"
              value={billType}
              onChange={(e) => setBillType(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-slate-200 font-medium outline-none cursor-pointer"
            >
              <option value="ALL">All Feeders (HT + LT)</option>
              <option value="HT">HT Substations</option>
              <option value="LT">LT Streetlights</option>
            </select>

            <select
              aria-label="Filter by consumer scope"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-slate-200 font-medium outline-none cursor-pointer"
            >
              <option value="ALL">All Scopes</option>
              <option value="PLAZA">PLAZA</option>
              <option value="HIGHWAY">HIGHWAY</option>
            </select>

            <select
              aria-label="Filter by bill month"
              value={billMonth}
              onChange={(e) => setBillMonth(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-slate-200 font-medium outline-none cursor-pointer"
            >
              <option value="ALL">All Bill Months ({availableMonths.length})</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by payment status"
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-slate-200 font-medium outline-none cursor-pointer"
            >
              <option value="ALL">All Payment Statuses</option>
              <option value="PAID">PAID</option>
              <option value="PARTIAL">PARTIAL</option>
              <option value="UNPAID">UNPAID</option>
            </select>

            {(plaza !== 'ALL' || billType !== 'ALL' || billMonth !== 'ALL' || scope !== 'ALL' || paymentStatus !== 'ALL') && (
              <button
                onClick={resetFilters}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 font-semibold transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>
        </div>
  );


  if (loading && !data) {
    return (
      <div className="space-y-6">
        {headerBanner}
        <div className="p-10 rounded-3xl bg-slate-900 border border-slate-800 flex items-center justify-center gap-3 text-slate-300">
          <RefreshCw className="w-5 h-5 animate-spin text-emerald-400" />
          <span className="text-sm font-medium">Loading Energy Bills & Receipts Analytics from Supabase...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {headerBanner}

      {error && (
        <div className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/40 text-rose-300 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 8 Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* 1. Total Billed Payable */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-emerald-500/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Billed Value</span>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-100 mt-2">{fmtMoney(kpis.total_payable)}</div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>{kpis.total_bills || 0} active bills</span>
            <span className="text-emerald-400 font-mono">{kpis.payment_status_counts?.PAID || 0} paid · {kpis.payment_status_counts?.UNPAID || 0} unpaid</span>
          </div>
        </div>

        {/* 2. Receipts Collected */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-sky-500/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Receipts Treasury</span>
            <div className="p-2 rounded-xl bg-sky-500/10 text-sky-400 border border-sky-500/20">
              <CreditCard className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-sky-300 mt-2">{fmtMoney(kpis.total_receipt_amount)}</div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>{kpis.receipts_count || 0} bank receipts</span>
            <span className="text-sky-400 font-mono">Matched to bills: {fmtMoney(kpis.total_paid)}</span>
          </div>
        </div>

        {/* 3. Outstanding Balance & Clearance */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-indigo-500/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Unmatched / Outstanding</span>
            <div className="p-2 rounded-xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-indigo-300 mt-2">{fmtMoney(kpis.total_outstanding)}</div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>Bill Match Clearance</span>
            <span className="text-indigo-400 font-bold">{kpis.collection_rate_pct || 0}% matched</span>
          </div>
        </div>

        {/* 4. Energy Billed & Unit Rate */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-teal-500/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Energy Units &amp; Unit Cost</span>
            <div className="p-2 rounded-xl bg-teal-500/10 text-teal-400 border border-teal-500/20">
              <Zap className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-teal-300 mt-2">
            {(kpis.total_kwh || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })} <span className="text-sm font-bold text-slate-400">kWh</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>Effective Blended Tariff</span>
            <span className="text-teal-400 font-mono font-bold">₹{(kpis.avg_cost_per_kwh || 0).toFixed(2)} / kWh</span>
          </div>
        </div>

        {/* 5. Prompt Rebate Eligible vs Availed */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-emerald-500/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Prompt Rebate Profit</span>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Award className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-emerald-400 mt-2">{fmtMoneyDec(kpis.rebate_availed)}</div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>Eligible Pool: {fmtMoney(kpis.prompt_rebate_eligible)}</span>
            <span className="text-emerald-400 font-bold">{kpis.rebate_realization_pct || 0}% realized</span>
          </div>
        </div>

        {/* 6. Forfeited Rebate & DPS Penalty Loss */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-rose-900/40 hover:border-rose-500/50 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-400">Rebate Loss &amp; DPS Penalty</span>
            <div className="p-2 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
              <Flame className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-rose-400 mt-2">
            {fmtMoneyDec((kpis.rebate_loss || 0) + (kpis.dps_rs || 0))}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>Rebate Lost: {fmtMoney(kpis.rebate_loss)}</span>
            <span className="text-rose-400 font-mono">DPS: {fmtMoney(kpis.dps_rs)}</span>
          </div>
        </div>

        {/* 7. Charge Structure Split */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-purple-500/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Demand + Duty + Meter Fixed</span>
            <div className="p-2 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20">
              <PieChartIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-purple-300 mt-2">
            {fmtMoney((kpis.demand_charge || 0) + (kpis.electricity_duty || 0) + (kpis.meter_rent || 0) + (kpis.customer_service_charge || 0))}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>Energy: {fmtMoney(kpis.energy_charges)}</span>
            <span className="text-purple-400 font-mono">ED: {fmtMoney(kpis.electricity_duty)}</span>
          </div>
        </div>

        {/* 8. Governance & Exceptions */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-amber-500/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Audit &amp; Queue Health</span>
            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-amber-300 mt-2">
            {kpis.billed_accounts || 0} <span className="text-sm font-semibold text-slate-400">/ {kpis.master_accounts || 0} A/Cs</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>Review Holds: {kpis.held_for_review || 0}</span>
            <span className="text-amber-400 font-mono">Mismatches: {kpis.mismatch_bills || 0}</span>
          </div>
        </div>
      </div>

      {/* Main Chart Row 1: Monthly Trend & Cost Anatomy */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Monthly Billed vs Paid vs Receipts Trend (2 cols) */}
        <div className="lg:col-span-2 p-5 rounded-2xl bg-slate-900 border border-slate-800 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2 uppercase tracking-wide">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                Monthly Billing Demand vs Receipt Cashflow (₹)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Chronological comparison of Billed Payable, Matched Paid, and Bank Receipts Collected
              </p>
            </div>
            <span className="text-[10px] font-mono px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 border border-slate-700">
              {monthlyTrend.length} Active Months
            </span>
          </div>

          <div className="h-72">
            {monthlyTrend.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No monthly bill or receipt records match the current filters.
              </div>
            ) : (
              <LazyVisible>
                <Suspense fallback={<ChartFallback />}>
                  <AnalyticsCashflowChart data={monthlyTrend} />
                </Suspense>
              </LazyVisible>
            )}
          </div>
        </div>

        {/* Charge Component Anatomy Donut (1 col) */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wide flex items-center gap-2">
              <PieChartIcon className="w-4 h-4 text-sky-400" />
              Tariff &amp; Charge Anatomy
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">Distribution of gross billed charges across tariff heads</p>

            <div className="h-44 mt-2">
              {chargeBreakdown.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500">No charge breakdown available</div>
              ) : (
                <LazyVisible>
                  <Suspense fallback={<ChartFallback />}>
                    <AnalyticsChargeDonut data={chargeBreakdown} />
                  </Suspense>
                </LazyVisible>
              )}
            </div>
          </div>

          <div className="space-y-2 mt-2">
            {chargeBreakdown.map((c) => {
              const pct = ((c.value / totalChargeSum) * 100).toFixed(1);
              return (
                <div key={c.name} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                    <span className="text-slate-300">{c.name}</span>
                  </div>
                  <div className="font-mono text-slate-200">
                    {fmtMoney(c.value)} <span className="text-[10px] text-slate-400">({pct}%)</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Chart Row 2: Plaza Performance Matrix + Feeder & Payment Mode Split */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Plaza Matrix */}
        <div className="lg:col-span-2 p-5 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2 uppercase tracking-wide">
                <Building2 className="w-4 h-4 text-sky-400" />
                Corridor Toll Plaza Financial &amp; Rebate Scorecard
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">Live spend, kWh efficiency, clearance progress, and rebate leakage per section</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {plazaMatrix.map((p) => (
              <div key={p.plaza_id} className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 font-mono font-bold text-xs border border-emerald-500/30">
                    {p.plaza_id}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    {p.consumer_accounts} A/Cs · {p.bill_count} Bills
                  </span>
                </div>

                <div>
                  <div className="text-[10px] uppercase text-slate-400 font-semibold">Total Billed</div>
                  <div className="text-xl font-black text-slate-100">{fmtMoney(p.total_payable)}</div>
                  <div className="text-[11px] text-teal-400 font-mono mt-0.5">
                    {(p.billed_kwh || 0).toLocaleString('en-IN')} kWh · ₹{(p.unit_cost || 0).toFixed(2)}/kWh
                  </div>
                </div>

                <div className="space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Paid Matched</span>
                    <span className="text-sky-300 font-mono">{fmtMoney(p.paid_amount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Outstanding</span>
                    <span className="text-indigo-300 font-mono">{fmtMoney(p.outstanding)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Rebate Lost + DPS</span>
                    <span className="text-rose-400 font-mono">{fmtMoney(p.rebate_loss + p.dps_rs)}</span>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                    <span>Clearance Rate</span>
                    <span className="font-bold text-emerald-400">{p.collection_pct}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 to-sky-400 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(4, p.collection_pct || 0))}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Feeder & Payment Modes Breakdown */}
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-5">
          <div>
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wide flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-400" />
              Feeder Split (HT vs LT)
            </h3>
            <div className="space-y-2.5 mt-3">
              {feederSplit.map((f) => (
                <div key={f.feeder_type} className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className={f.feeder_type === 'HT' ? 'text-amber-400' : 'text-sky-400'}>
                      {f.feeder_type} Feeders ({f.bill_count} bills)
                    </span>
                    <span className="text-slate-100 font-mono">{fmtMoney(f.total_payable)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
                    <span>{(f.billed_kwh || 0).toLocaleString('en-IN')} kWh</span>
                    <span className="font-mono text-emerald-400">₹{(f.unit_cost || 0).toFixed(2)}/kWh</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800">
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wide flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-400" />
              Receipt Payment Channels
            </h3>
            <div className="space-y-2 mt-3">
              {paymentModes.length === 0 ? (
                <div className="text-xs text-slate-500">No payment receipts found for filters.</div>
              ) : (
                paymentModes.map((pm) => (
                  <div key={pm.mode} className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-slate-800/50 border border-slate-800">
                    <div>
                      <span className="font-bold text-slate-200">{pm.mode}</span>
                      <span className="text-[10px] text-slate-400 ml-2">({pm.count} txns)</span>
                    </div>
                    <span className="font-mono font-bold text-emerald-400">{fmtMoney(pm.amount)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Monthly Energy & Penalty Chart */}
      <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wide flex items-center gap-2">
              <Flame className="w-4 h-4 text-rose-400" />
              Monthly Consumption (kWh) &amp; Prompt Rebate Loss / DPS Surveillance
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">Track monthly kWh volume alongside avoidable late-payment penalties &amp; lost prompt rebates</p>
          </div>
        </div>
        <div className="h-60">
          {monthlyTrend.length > 0 && (
            <LazyVisible>
              <Suspense fallback={<ChartFallback />}>
                <AnalyticsEnergyPenaltyChart data={monthlyTrend} />
              </Suspense>
            </LazyVisible>
          )}
        </div>
      </div>

      {/* Deep-Dive Tabs Section */}
      <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden shadow-xl">
        <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/40">
          <div className="flex flex-wrap gap-2 text-xs">
            {[
              { id: 'consumers', label: `Top Consumers (${topConsumers.length})`, icon: Users },
              {
                id: 'unpaid',
                label: `Billed · Payment Pending (${billedUnpaidSummary.unpaid_count ?? billedUnpaidConsumers.length})`,
                icon: AlertTriangle,
              },
              { id: 'risks', label: `Rebate / DPS Watchlist (${riskWatchlist.length})`, icon: ShieldAlert },
              { id: 'clearance', label: `Month-Wise Clearance (${monthClearance.length})`, icon: CheckCircle2 },
              { id: 'budgets', label: `Budget vs Actual (${budgetVsActual.length})`, icon: TrendingUp },
              { id: 'audit', label: `Recent Audit Trail (${auditEvents.length})`, icon: History },
            ].map((t) => {
              const Icon = t.icon;
              const active = detailTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setDetailTab(t.id as any)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-xl font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          {detailTab === 'consumers' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-3">Consumer A/C No.</th>
                  <th className="px-4 py-3">Plaza / Feeder</th>
                  <th className="px-4 py-3 text-right">Bills</th>
                  <th className="px-4 py-3 text-right">Units (kWh)</th>
                  <th className="px-4 py-3 text-right">Unit Cost</th>
                  <th className="px-4 py-3 text-right">Total Billed</th>
                  <th className="px-4 py-3 text-right">Matched Paid</th>
                  <th className="px-4 py-3 text-right">Outstanding</th>
                  <th className="px-4 py-3 text-right">Rebate Loss + DPS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {topConsumers.map((c) => (
                  <tr key={c.consumer_account_no} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono font-bold text-slate-200">{c.consumer_account_no}</td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-emerald-400 font-mono text-[10px] mr-1">{c.toll_plaza_id}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-400 font-mono text-[10px]">{c.bill_type}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">{c.bill_count}</td>
                    <td className="px-4 py-3 text-right font-mono text-teal-300">{(c.billed_kwh || 0).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">₹{(c.unit_cost || 0).toFixed(2)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-slate-100">{fmtMoney(c.total_payable)}</td>
                    <td className="px-4 py-3 text-right font-mono text-sky-400">{fmtMoney(c.paid_amount)}</td>
                    <td className="px-4 py-3 text-right font-mono text-indigo-300">{fmtMoney(c.outstanding)}</td>
                    <td className="px-4 py-3 text-right font-mono text-rose-400">{fmtMoneyDec(c.rebate_loss + c.dps_rs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {detailTab === 'unpaid' && (() => {
            const q = unpaidSearch.trim().toLowerCase();
            const filteredUnpaid = billedUnpaidConsumers.filter((row) => {
              if (unpaidMode === 'UNPAID' && row.payment_status !== 'UNPAID') return false;
              if (unpaidMonthFilter !== 'ALL' && row.bill_month !== unpaidMonthFilter) return false;
              if (!q) return true;
              return (
                String(row.consumer_account_no || '').toLowerCase().includes(q) ||
                String(row.bill_number || '').toLowerCase().includes(q) ||
                String(row.asset_code || '').toLowerCase().includes(q) ||
                String(row.location || '').toLowerCase().includes(q) ||
                String(row.toll_plaza_id || '').toLowerCase().includes(q)
              );
            });
            const unpaidOnlySum = filteredUnpaid.reduce((acc, r) => acc + (Number(r.outstanding_balance) || 0), 0);

            return (
              <div className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                      Billed Done · Payment Not Done (Consumer No.-Wise)
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Showing {filteredUnpaid.length} consumer bills totaling {fmtMoney(unpaidOnlySum)} pending settlement.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5">
                      <button
                        type="button"
                        onClick={() => setUnpaidMode('UNPAID')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          unpaidMode === 'UNPAID' ? 'bg-rose-500 text-slate-950 font-bold' : 'text-slate-400'
                        }`}
                      >
                        No Payment (UNPAID)
                      </button>
                      <button
                        type="button"
                        onClick={() => setUnpaidMode('ALL')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          unpaidMode === 'ALL' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400'
                        }`}
                      >
                        Include Partial Balances
                      </button>
                    </div>
                    <input
                      value={unpaidSearch}
                      onChange={(e) => setUnpaidSearch(e.target.value)}
                      placeholder="Search consumer no, bill #, location..."
                      className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500"
                    />
                    <a
                      href={api.downloadBilledUnpaidUrl(
                        unpaidMonthFilter,
                        plaza,
                        billType,
                        unpaidMode === 'ALL',
                        'xlsx'
                      )}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" /> Export Excel
                    </a>
                  </div>
                </div>

                {/* Month Chips showing exactly which months have pending payments */}
                {billedUnpaidMonths.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-1">
                    <button
                      type="button"
                      onClick={() => setUnpaidMonthFilter('ALL')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold cursor-pointer ${
                        unpaidMonthFilter === 'ALL'
                          ? 'bg-sky-500 text-slate-950 font-bold'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      All Months ({billedUnpaidMonths.reduce((a, m) => a + (unpaidMode === 'UNPAID' ? m.unpaid_count : m.unpaid_count + m.partial_count), 0)})
                    </button>
                    {billedUnpaidMonths.map((m) => {
                      const cnt = unpaidMode === 'UNPAID' ? m.unpaid_count : m.unpaid_count + m.partial_count;
                      if (cnt <= 0) return null;
                      return (
                        <button
                          key={m.bill_month}
                          type="button"
                          onClick={() => setUnpaidMonthFilter(m.bill_month)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold cursor-pointer ${
                            unpaidMonthFilter === m.bill_month
                              ? 'bg-sky-500 text-slate-950 font-bold'
                              : 'bg-slate-800 text-amber-300 hover:bg-slate-700'
                          }`}
                        >
                          {m.bill_month}: {cnt}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                      <tr>
                        <th className="px-4 py-3">Bill Month</th>
                        <th className="px-4 py-3">Consumer A/C No.</th>
                        <th className="px-4 py-3">Asset / Location</th>
                        <th className="px-4 py-3">Plaza / Feeder</th>
                        <th className="px-4 py-3">Bill Number</th>
                        <th className="px-4 py-3">Due / Issue Date</th>
                        <th className="px-4 py-3 text-right">Billed (₹)</th>
                        <th className="px-4 py-3 text-right">Paid (₹)</th>
                        <th className="px-4 py-3 text-right">Pending Balance (₹)</th>
                        <th className="px-4 py-3 text-center">Status</th>
                        {onNavigateToCrud && <th className="px-4 py-3 text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredUnpaid.length === 0 ? (
                        <tr>
                          <td colSpan={onNavigateToCrud ? 11 : 10} className="px-4 py-8 text-center text-slate-500">
                            No pending consumer bills match the selected month/status filters.
                          </td>
                        </tr>
                      ) : (
                        filteredUnpaid.map((row, idx) => (
                          <tr key={`${row.bill_number}-${idx}`} className="hover:bg-slate-800/40">
                            <td className="px-4 py-2.5 font-mono font-bold text-sky-400">{row.bill_month}</td>
                            <td className="px-4 py-2.5 font-mono font-bold text-slate-100 select-all">{row.consumer_account_no}</td>
                            <td className="px-4 py-2.5 text-slate-300">
                              <div className="font-mono text-[11px] text-slate-400">{row.asset_code}</div>
                              <div className="truncate max-w-[180px]">{row.location}</div>
                            </td>
                            <td className="px-4 py-2.5">
                              <span className="px-2 py-0.5 rounded bg-slate-800 text-emerald-400 font-mono text-[10px] mr-1">{row.toll_plaza_id}</span>
                              <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-400 font-mono text-[10px]">{row.bill_type}</span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-slate-300 select-all">{row.bill_number}</td>
                            <td className="px-4 py-2.5 font-mono text-slate-400">{row.due_date !== '—' ? row.due_date : row.bill_issue_date}</td>
                            <td className="px-4 py-2.5 text-right font-mono text-slate-200">{fmtMoney(row.total_amount_payable)}</td>
                            <td className="px-4 py-2.5 text-right font-mono text-emerald-400">{fmtMoney(row.amount_paid)}</td>
                            <td className="px-4 py-2.5 text-right font-mono font-bold text-rose-400">{fmtMoneyDec(row.outstanding_balance)}</td>
                            <td className="px-4 py-2.5 text-center">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  row.payment_status === 'UNPAID'
                                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                }`}
                              >
                                {row.payment_status === 'UNPAID' ? 'NOT PAID' : 'PARTIAL'}
                              </span>
                            </td>
                            {onNavigateToCrud && (
                              <td className="px-4 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => onNavigateToCrud('receipts')}
                                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-400 font-semibold cursor-pointer"
                                >
                                  Record Pay
                                </button>
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {detailTab === 'risks' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-3">Severity</th>
                  <th className="px-4 py-3">Bill #</th>
                  <th className="px-4 py-3">Consumer A/C</th>
                  <th className="px-4 py-3">Month / Plaza</th>
                  <th className="px-4 py-3">Bill Issue Date</th>
                  <th className="px-4 py-3 text-right">Billed (₹)</th>
                  <th className="px-4 py-3 text-right">Rebate Loss</th>
                  <th className="px-4 py-3 text-right">DPS Penalty</th>
                  <th className="px-4 py-3">Detected Flags</th>
                  {onNavigateToCrud && <th className="px-4 py-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {riskWatchlist.map((r) => (
                  <tr key={r.bill_number} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.severity === 'HIGH' ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30' : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      }`}>
                        {r.severity}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-slate-200">{r.bill_number}</td>
                    <td className="px-4 py-3 font-mono text-slate-300">{r.consumer_account_no}</td>
                    <td className="px-4 py-3 font-mono text-slate-400">{r.bill_month} · {r.toll_plaza_id}</td>
                    <td className="px-4 py-3 font-mono text-slate-300">{r.bill_issue_date || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-200">{fmtMoney(r.total_amount_payable)}</td>
                    <td className="px-4 py-3 text-right font-mono text-rose-400">{fmtMoneyDec(r.rebate_loss)}</td>
                    <td className="px-4 py-3 text-right font-mono text-amber-400">{fmtMoneyDec(r.dps_rs)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {r.reasons.map((rsn: string, idx: number) => (
                          <span key={idx} className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">{rsn}</span>
                        ))}
                      </div>
                    </td>
                    {onNavigateToCrud && (
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => onNavigateToCrud('bills')}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-emerald-500 hover:text-slate-950 text-emerald-400 text-[11px] font-semibold transition cursor-pointer"
                        >
                          Manage
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {detailTab === 'clearance' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-3">Bill Month</th>
                  <th className="px-4 py-3 text-right">Master A/Cs</th>
                  <th className="px-4 py-3 text-right">Bills Gen</th>
                  <th className="px-4 py-3 text-right">Unbilled Gap</th>
                  <th className="px-4 py-3 text-right">Paid Bills</th>
                  <th className="px-4 py-3 text-right">Pending (No Pay)</th>
                  <th className="px-4 py-3 text-right">Billed (₹)</th>
                  <th className="px-4 py-3 text-right">Paid (₹)</th>
                  <th className="px-4 py-3 text-right">Profit (Rebate)</th>
                  <th className="px-4 py-3 text-right">Loss (Rebate)</th>
                  <th className="px-4 py-3 text-right">Clearance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {monthClearance.map((m) => (
                  <tr key={m.bill_month} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono font-bold text-slate-200">{m.bill_month}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400">{m.total_master_accounts}</td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-400 font-bold">{m.bills_generated}</td>
                    <td className="px-4 py-3 text-right font-mono text-amber-400">{m.bills_unbilled}</td>
                    <td className="px-4 py-3 text-right font-mono text-sky-400">{m.payment_done}</td>
                    <td className="px-4 py-3 text-right font-mono">
                      <button
                        type="button"
                        onClick={() => {
                          setUnpaidMonthFilter(m.bill_month);
                          setUnpaidMode('ALL');
                          setDetailTab('unpaid');
                        }}
                        className="px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 font-bold cursor-pointer"
                        title={`View consumers billed in ${m.bill_month} whose payment is pending`}
                      >
                        {m.bills_pending || 0}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-200">{fmtMoney(m.total_billed_amount)}</td>
                    <td className="px-4 py-3 text-right font-mono text-sky-300">{fmtMoney(m.total_paid_amount)}</td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-400">{fmtMoney(m.company_profit_rs)}</td>
                    <td className="px-4 py-3 text-right font-mono text-rose-400">{fmtMoney(m.company_loss_rs)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400">{m.clearance_rate_pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {detailTab === 'budgets' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-3">Plaza</th>
                  <th className="px-4 py-3">Month / FY</th>
                  <th className="px-4 py-3">Feeder</th>
                  <th className="px-4 py-3 text-right">Approved Budget</th>
                  <th className="px-4 py-3 text-right">Actual Billed</th>
                  <th className="px-4 py-3 text-right">Actual Paid</th>
                  <th className="px-4 py-3 text-right">Variance (₹)</th>
                  <th className="px-4 py-3 text-right">Variance (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {budgetVsActual.map((b, idx) => (
                  <tr key={idx} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono font-bold text-emerald-400">{b.toll_plaza_id}</td>
                    <td className="px-4 py-3 font-mono text-slate-300">{b.bill_month} · {b.financial_year}</td>
                    <td className="px-4 py-3 font-mono text-sky-400">{b.bill_type || 'ALL'}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-200">{fmtMoney(b.approved_budget)}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-100 font-bold">{fmtMoney(b.actual_billed_amount)}</td>
                    <td className="px-4 py-3 text-right font-mono text-sky-300">{fmtMoney(b.actual_paid_amount)}</td>
                    <td className={`px-4 py-3 text-right font-mono font-bold ${(b.budget_variance_amount || 0) > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {fmtMoney(b.budget_variance_amount)}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono ${(b.budget_variance_percentage || 0) > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {b.budget_variance_percentage}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {detailTab === 'audit' && (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Event Type</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">Details</th>
                  <th className="px-4 py-3">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {auditEvents.map((ev, idx) => (
                  <tr key={idx} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-slate-400 text-[11px]">{String(ev.created_at || '').slice(0, 19).replace('T', ' ')}</td>
                    <td className="px-4 py-3 font-mono font-bold text-sky-400">{ev.event_type}</td>
                    <td className="px-4 py-3 font-mono text-slate-300">{ev.entity_type} · {ev.entity_id}</td>
                    <td className="px-4 py-3 text-slate-300">{ev.details}</td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-emerald-400 font-mono text-[10px]">{ev.result}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
