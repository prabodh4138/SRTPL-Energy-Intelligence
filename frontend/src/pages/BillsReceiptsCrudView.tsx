import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { ReviewEditPostModal } from '../components/ReviewEditPostModal';
import {
  FileText,
  CreditCard,
  Users,
  Wallet,
  Plus,
  Search,
  Eye,
  Edit3,
  Trash2,
  RefreshCw,
  X,
  CheckCircle2,
  AlertTriangle,
  Link2,
  Ban,
  ShieldAlert,
  RotateCcw,
} from 'lucide-react';

interface CrudProps {
  initialTab?: 'bills' | 'receipts' | 'consumers' | 'budgets';
}

const fmtMoney = (n?: number | null) =>
  `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const deriveIndianFinancialYear = (rawMonth: string, fallback = '2026-27'): string => {
  const s = String(rawMonth || '').trim();
  if (!s) return fallback;
  let mm: number | null = null;
  let yyyy: number | null = null;
  const std = s.match(/^(\d{1,2})[/-](\d{4})$/);
  const iso = s.match(/^(\d{4})[/-](\d{1,2})/);
  if (std) {
    mm = parseInt(std[1], 10);
    yyyy = parseInt(std[2], 10);
  } else if (iso) {
    yyyy = parseInt(iso[1], 10);
    mm = parseInt(iso[2], 10);
  } else {
    const txt = s.match(/([A-Za-z]+)[^0-9]*(\d{2,4})/);
    if (txt) {
      const idx = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
        .indexOf(txt[1].slice(0, 3).toLowerCase());
      if (idx >= 0) {
        mm = idx + 1;
        const yrNum = parseInt(txt[2], 10);
        yyyy = yrNum < 100 ? 2000 + yrNum : yrNum;
      }
    }
  }
  if (mm !== null && yyyy !== null && mm >= 1 && mm <= 12) {
    const sy = mm >= 4 ? yyyy : yyyy - 1;
    return `${sy}-${String((sy + 1) % 100).padStart(2, '0')}`;
  }
  return fallback;
};

export const BillsReceiptsCrudView: React.FC<CrudProps> = ({ initialTab = 'bills' }) => {
  const [activeTab, setActiveTab] = useState<'bills' | 'receipts' | 'consumers' | 'budgets'>(initialTab);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Live datasets
  const [bills, setBills] = useState<any[]>([]);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [consumers, setConsumers] = useState<any[]>([]);
  const [budgets, setBudgets] = useState<any[]>([]);
  const [allocations, setAllocations] = useState<any[]>([]);
  const [reviewQueue, setReviewQueue] = useState<any[]>([]);
  const [rejectedBucket, setRejectedBucket] = useState<any[]>([]);
  const [unpostedArchive, setUnpostedArchive] = useState<any[]>([]);

  // Filters & Selection
  const [search, setSearch] = useState('');
  const [plazaFilter, setPlazaFilter] = useState('ALL');
  const [feederFilter, setFeederFilter] = useState('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [selectedBills, setSelectedBills] = useState<Set<string>>(new Set());

  // Modals
  const [viewBill, setViewBill] = useState<any | null>(null);
  const [billModal, setBillModal] = useState<{ mode: 'create' | 'edit'; form: Record<string, any> } | null>(null);

  const [viewReceipt, setViewReceipt] = useState<any | null>(null);
  const [receiptModal, setReceiptModal] = useState<{ mode: 'create' | 'edit'; form: Record<string, any> } | null>(null);
  const [allocateModal, setAllocateModal] = useState<{ receipt: any; billNumber: string; amount: string } | null>(null);

  const [consumerModal, setConsumerModal] = useState<{ mode: 'create' | 'edit'; form: Record<string, any> } | null>(null);
  const [budgetModal, setBudgetModal] = useState<Record<string, any> | null>(null);
  const [reviewEditItem, setReviewEditItem] = useState<any | null>(null);

  const [saving, setSaving] = useState(false);

  const notify = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 5000);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [regRes, mrgRes, rcpRes, conRes, budRes, alcRes, revRes, rejRes, arcRes] = await Promise.all([
        api.getOfficialRegister().catch(() => ({ bills: [] })),
        api.getMergedReconciliation().catch(() => ({ records: [] })),
        api.getReceipts().catch(() => ({ receipts: [] })),
        api.getConsumers().catch(() => ({ consumers: [] })),
        api.getBudgets().catch(() => ({ budgets: [] })),
        api.getAllocations().catch(() => ({ allocations: [] })),
        api.getReviewQueue().catch(() => ({ items: [] })),
        api.getRejectedBucket().catch(() => ({ items: [] })),
        api.getUnpostedArchive(150).catch(() => ({ items: [] })),
      ]);

      // Overlay receipt-matched paid/outstanding onto official register rows
      const reconMap = new Map<string, any>();
      for (const m of mrgRes.records || []) {
        if (m.bill_number && m.bill_number !== '—') {
          reconMap.set(String(m.bill_number).trim(), m);
        }
      }
      const enrichedBills = (regRes.bills || []).map((b: any) => {
        const m = reconMap.get(String(b.bill_number || '').trim());
        return m
          ? {
              ...b,
              amount_paid: m.amount_paid ?? b.amount_paid,
              outstanding_balance: m.outstanding_balance ?? b.outstanding_balance,
              payment_status: m.payment_status ?? b.payment_status,
              matched_receipt_no: m.receipt_no || '',
              rebate_availed: m.rebate_availed ?? b.rebate_availed,
              rebate_loss: m.rebate_loss ?? b.rebate_loss,
            }
          : b;
      });

      setBills(enrichedBills);
      setReceipts(rcpRes.receipts || []);
      setConsumers(conRes.consumers || []);
      setBudgets(budRes.budgets || []);
      setAllocations(alcRes.allocations || []);
      setReviewQueue(revRes.items || []);
      setRejectedBucket(rejRes.items || []);
      setUnpostedArchive(arcRes.items || []);
    } catch (e: any) {
      notify('error', e?.message || 'Error loading data from Supabase');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Derived months list for filters
  const availableMonths = useMemo(() => {
    const s = new Set<string>();
    bills.forEach((b) => b.bill_month && s.add(String(b.bill_month)));
    receipts.forEach((r) => r.bill_month && s.add(String(r.bill_month)));
    return Array.from(s).sort();
  }, [bills, receipts]);

  // Filtered Lists
  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bills.filter((b) => {
      if (plazaFilter !== 'ALL' && String(b.toll_plaza_id || '').toUpperCase() !== plazaFilter) return false;
      if (feederFilter !== 'ALL' && String(b.bill_type || '').toUpperCase() !== feederFilter) return false;
      if (monthFilter !== 'ALL' && String(b.bill_month || '') !== monthFilter) return false;
      if (!q) return true;
      return (
        String(b.bill_number || '').toLowerCase().includes(q) ||
        String(b.consumer_account_no || '').toLowerCase().includes(q) ||
        String(b.meter_sl_no || '').toLowerCase().includes(q) ||
        String(b.division_name || b.division || '').toLowerCase().includes(q)
      );
    });
  }, [bills, search, plazaFilter, feederFilter, monthFilter]);

  const filteredReceipts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return receipts.filter((r) => {
      if (monthFilter !== 'ALL' && String(r.bill_month || '') !== monthFilter) return false;
      if (!q) return true;
      return (
        String(r.receipt_no || '').toLowerCase().includes(q) ||
        String(r.consumer_no || r.account_no || '').toLowerCase().includes(q) ||
        String(r.payment_type || '').toLowerCase().includes(q) ||
        String(r.transaction_id || '').toLowerCase().includes(q)
      );
    });
  }, [receipts, search, monthFilter]);

  const filteredConsumers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return consumers.filter((c) => {
      if (plazaFilter !== 'ALL' && String(c.toll_plaza_id || '').toUpperCase() !== plazaFilter) return false;
      if (feederFilter !== 'ALL' && String(c.bill_type || '').toUpperCase() !== feederFilter) return false;
      if (!q) return true;
      return (
        String(c.consumer_account_no || '').toLowerCase().includes(q) ||
        String(c.asset_code || '').toLowerCase().includes(q) ||
        String(c.location || '').toLowerCase().includes(q) ||
        String(c.division_name || '').toLowerCase().includes(q)
      );
    });
  }, [consumers, search, plazaFilter, feederFilter]);

  // --- CRUD Handlers ---
  const openCreateBill = () => {
    setBillModal({
      mode: 'create',
      form: {
        bill_number: '',
        consumer_account_no: consumers[0]?.consumer_account_no || '',
        toll_plaza_id: 'TP01',
        bill_type: 'LT',
        consumer_scope: 'HIGHWAY',
        bill_month: '09/2026',
        bill_basis: 'ACTUAL',
        total_billed_kwh: 0,
        energy_charges: 0,
        demand_charge: 0,
        electricity_duty: 0,
        meter_rent: 0,
        customer_service_charge: 0,
        dps_rs: 0,
        prompt_rebate: 0,
        total_amount_payable: 0,
        rebate_date: '',
        due_date: '',
        bill_issue_date: '',
        verification_status: 'MANUALLY_VERIFIED',
        edit_notes: 'Created manually via CRUD Manager',
      },
    });
  };

  const openEditBill = (b: any) => {
    setBillModal({
      mode: 'edit',
      form: {
        bill_number: b.bill_number,
        consumer_account_no: b.consumer_account_no || '',
        toll_plaza_id: b.toll_plaza_id || 'TP01',
        bill_type: b.bill_type || 'LT',
        consumer_scope: b.consumer_scope || 'HIGHWAY',
        bill_month: b.bill_month || '',
        bill_basis: b.bill_basis || 'ACTUAL',
        total_billed_kwh: b.total_billed_kwh ?? b.slab_normal_kwh ?? 0,
        energy_charges: b.energy_charges ?? 0,
        demand_charge: b.demand_charge ?? 0,
        electricity_duty: b.electricity_duty ?? 0,
        meter_rent: b.meter_rent ?? 0,
        customer_service_charge: b.customer_service_charge ?? 0,
        dps_rs: b.dps_rs ?? 0,
        prompt_rebate: b.prompt_rebate ?? 0,
        total_amount_payable: b.total_amount_payable ?? 0,
        rebate_date: b.rebate_date || '',
        due_date: b.due_date || '',
        bill_issue_date: b.bill_issue_date || '',
        verification_status: b.verification_status || 'CORRECTED',
        edit_notes: '',
      },
    });
  };

  const handleSaveBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!billModal) return;
    setSaving(true);
    try {
      const f = billModal.form;
      const numericFields = [
        'total_billed_kwh',
        'energy_charges',
        'demand_charge',
        'electricity_duty',
        'meter_rent',
        'customer_service_charge',
        'dps_rs',
        'prompt_rebate',
        'total_amount_payable',
      ];
      const payload: Record<string, any> = { ...f };
      for (const k of numericFields) {
        payload[k] = Number(payload[k]) || 0;
      }

      if (billModal.mode === 'create') {
        await api.createBill(payload);
        notify('success', `Bill #${payload.bill_number} created in Supabase.`);
      } else {
        await api.updateBill(f.bill_number, payload);
        notify('success', `Bill #${f.bill_number} updated cleanly in Supabase.`);
      }
      setBillModal(null);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to save bill');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBill = async (billNumber: string) => {
    if (!window.confirm(`Permanently delete Bill #${billNumber} from Supabase? This cannot be undone.`)) return;
    try {
      await api.deleteBill(billNumber);
      notify('success', `Deleted Bill #${billNumber}.`);
      setSelectedBills((prev) => {
        const next = new Set(prev);
        next.delete(billNumber);
        return next;
      });
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to delete bill');
    }
  };

  const handleVoidBill = async (billNumber: string) => {
    const reason = window.prompt(`Enter reason for marking Bill #${billNumber} VOID:`, 'Duplicate or superseded invoice');
    if (reason === null) return;
    try {
      await api.voidBill(billNumber, reason || 'Voided by operator');
      notify('success', `Marked Bill #${billNumber} as VOID.`);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to void bill');
    }
  };

  const handleBulkDeleteBills = async () => {
    const list = Array.from(selectedBills);
    if (list.length === 0) return;
    if (!window.confirm(`Permanently delete ${list.length} selected bills from Supabase?`)) return;
    try {
      await api.bulkDeleteBills(list);
      notify('success', `Deleted ${list.length} selected bills.`);
      setSelectedBills(new Set());
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Bulk delete failed');
    }
  };

  // Receipt CRUD Handlers
  const openCreateReceipt = () => {
    setReceiptModal({
      mode: 'create',
      form: {
        receipt_no: '',
        consumer_no: consumers[0]?.consumer_account_no || '',
        consumer_name: 'SRTPL',
        bill_month: '09/2026',
        collections_date: '',
        amount_paid: 0,
        payment_type: 'NEFT',
        transaction_id: '',
        category: 'PUBLIC LIGHT',
      },
    });
  };

  const openEditReceipt = (r: any) => {
    setReceiptModal({
      mode: 'edit',
      form: {
        receipt_no: r.receipt_no,
        consumer_no: r.consumer_no || r.account_no || '',
        consumer_name: r.consumer_name || 'SRTPL',
        bill_month: r.bill_month || '',
        collections_date: r.collections_date || '',
        amount_paid: r.amount_paid ?? r.receipt_amount ?? 0,
        payment_type: r.payment_type || r.payment_mode || 'NEFT',
        transaction_id: r.transaction_id || '',
        category: r.category || 'PUBLIC LIGHT',
      },
    });
  };

  const handleSaveReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiptModal) return;
    setSaving(true);
    try {
      const f = receiptModal.form;
      const payload: Record<string, any> = {
        ...f,
        account_no: f.consumer_no,
        amount_paid: Number(f.amount_paid) || 0,
      };
      if (receiptModal.mode === 'create') {
        await api.createReceipt(payload);
        notify('success', `Receipt #${payload.receipt_no} created.`);
      } else {
        await api.updateReceipt(f.receipt_no, payload);
        notify('success', `Receipt #${f.receipt_no} updated.`);
      }
      setReceiptModal(null);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to save receipt');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteReceipt = async (receiptNo: string) => {
    if (!window.confirm(`Permanently delete Receipt #${receiptNo}?`)) return;
    try {
      await api.deleteReceipt(receiptNo);
      notify('success', `Deleted Receipt #${receiptNo}.`);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to delete receipt');
    }
  };

  const handleAllocateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocateModal) return;
    setSaving(true);
    try {
      await api.allocateReceipt({
        receipt_no: allocateModal.receipt.receipt_no,
        bill_number: allocateModal.billNumber,
        allocation_amount: Number(allocateModal.amount) || 0,
        notes: 'Manual allocation via CRUD Manager',
      });
      notify('success', `Allocated Receipt #${allocateModal.receipt.receipt_no} to Bill #${allocateModal.billNumber}.`);
      setAllocateModal(null);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Allocation failed');
    } finally {
      setSaving(false);
    }
  };

  // Consumer CRUD Handlers
  const openCreateConsumer = () => {
    setConsumerModal({
      mode: 'create',
      form: {
        consumer_account_no: '',
        toll_plaza_id: 'TP01',
        bill_type: 'LT',
        consumer_scope: 'HIGHWAY',
        asset_code: '',
        division_name: 'SED',
        usage_type: 'Street Light',
        sanctioned_load_kw: 10,
        location: '',
        is_active: true,
        remarks: '',
      },
    });
  };

  const openEditConsumer = (c: any) => {
    setConsumerModal({
      mode: 'edit',
      form: { ...c },
    });
  };

  const handleSaveConsumer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consumerModal) return;
    setSaving(true);
    try {
      const f = consumerModal.form;
      const payload: Record<string, any> = { ...f, sanctioned_load_kw: Number(f.sanctioned_load_kw) || 10 };
      if (consumerModal.mode === 'create') {
        await api.createConsumer(payload);
        notify('success', `Consumer account ${payload.consumer_account_no} added.`);
      } else {
        await api.updateConsumer(f.consumer_account_no, payload);
        notify('success', `Consumer account ${f.consumer_account_no} updated.`);
      }
      setConsumerModal(null);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to save consumer account');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConsumer = async (acNo: string) => {
    if (!window.confirm(`Delete Consumer Account ${acNo} from Supabase master catalog?`)) return;
    try {
      await api.deleteConsumer(acNo);
      notify('success', `Deleted consumer account ${acNo}.`);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to delete consumer');
    }
  };

  // Budget CRUD Handlers
  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!budgetModal) return;
    setSaving(true);
    try {
      await api.upsertBudget({
        financial_year: budgetModal.financial_year || deriveIndianFinancialYear(budgetModal.bill_month),
        bill_month: budgetModal.bill_month,
        toll_plaza_id: budgetModal.toll_plaza_id || 'TP01',
        bill_type: budgetModal.bill_type || 'ALL',
        budget_amount: Number(budgetModal.budget_amount) || 0,
      });
      notify('success', `Saved monthly budget for ${budgetModal.toll_plaza_id} · ${budgetModal.bill_month}.`);
      setBudgetModal(null);
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to save budget');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBudget = async (id: string) => {
    if (!window.confirm('Delete this budget target?')) return;
    try {
      await api.deleteBudget(id);
      notify('success', 'Budget entry removed.');
      await loadAll();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to delete budget');
    }
  };

  return (
    <div className="space-y-6">
      {/* Banner */}
      <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-900 via-slate-900 to-sky-950/40 border border-slate-800 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-sky-500/15 text-sky-400 border border-sky-500/30">
              Full Cloud CRUD Operations · Direct Supabase Sync
            </span>
            <h2 className="text-xl sm:text-2xl font-black text-slate-100 tracking-tight mt-2">
              ENERGY BILLS, RECEIPTS &amp; MASTER CRUD MANAGER
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              View, Add, Modify, Void, Allocate, and Permanently Delete Energy Bills, Bank Receipts, Consumer Accounts, Budgets, and Review Holds from one unified workbench.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'bills' && (
              <button
                onClick={openCreateBill}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Add Energy Bill
              </button>
            )}
            {activeTab === 'receipts' && (
              <button
                onClick={openCreateReceipt}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Add Payment Receipt
              </button>
            )}
            {activeTab === 'consumers' && (
              <button
                onClick={openCreateConsumer}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Add Consumer Account
              </button>
            )}
            {activeTab === 'budgets' && (
              <button
                onClick={() =>
                  setBudgetModal({
                    financial_year: '2026-27',
                    bill_month: '09/2026',
                    toll_plaza_id: 'TP01',
                    bill_type: 'ALL',
                    budget_amount: 250000,
                  })
                }
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Add Monthly Budget
              </button>
            )}
            <button
              onClick={loadAll}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loading ? 'animate-spin' : ''}`} />
              Reload
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="mt-5 pt-4 border-t border-slate-800/80 flex flex-wrap gap-2 text-xs">
          {[
            { id: 'bills', label: `Energy Bills (${bills.length})`, icon: FileText },
            { id: 'receipts', label: `Payment Receipts (${receipts.length})`, icon: CreditCard },
            { id: 'consumers', label: `Consumer Master (${consumers.length})`, icon: Users },
            { id: 'budgets', label: `Budgets (${budgets.length}) & Queues (${reviewQueue.length + rejectedBucket.length})`, icon: Wallet },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id as any)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-bold transition cursor-pointer ${
                  active
                    ? 'bg-sky-500 text-slate-950 shadow'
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

      {/* Toast */}
      {toast && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between ${
            toast.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-950/60 border-rose-500/40 text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{toast.msg}</span>
          </div>
          <button onClick={() => setToast(null)} className="p-1 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Filters Bar */}
      {activeTab !== 'budgets' && (
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 flex-1 min-w-[220px] bg-slate-800 border border-slate-700 rounded-xl px-3 py-2">
            <Search className="w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by Bill #, Receipt #, Consumer A/C, Meter, UTR, Location..."
              className="bg-transparent text-slate-100 outline-none w-full placeholder:text-slate-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(activeTab === 'bills' || activeTab === 'consumers') && (
              <>
                <select
                  value={plazaFilter}
                  onChange={(e) => setPlazaFilter(e.target.value)}
                  className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 outline-none cursor-pointer"
                >
                  <option value="ALL">All Plazas</option>
                  <option value="TP01">TP01</option>
                  <option value="TP02">TP02</option>
                  <option value="TP03">TP03</option>
                </select>
                <select
                  value={feederFilter}
                  onChange={(e) => setFeederFilter(e.target.value)}
                  className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 outline-none cursor-pointer"
                >
                  <option value="ALL">All Feeders</option>
                  <option value="HT">HT</option>
                  <option value="LT">LT</option>
                </select>
              </>
            )}

            {(activeTab === 'bills' || activeTab === 'receipts') && (
              <select
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 outline-none cursor-pointer"
              >
                <option value="ALL">All Months</option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}

            {activeTab === 'bills' && selectedBills.size > 0 && (
              <button
                onClick={handleBulkDeleteBills}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 font-bold transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Selected ({selectedBills.size})
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB 1: ENERGY BILLS TABLE */}
      {activeTab === 'bills' && (
        <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-3">
                    <input
                      type="checkbox"
                      checked={filteredBills.length > 0 && filteredBills.slice(0, 100).every((b) => selectedBills.has(b.bill_number))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedBills(new Set(filteredBills.map((b) => b.bill_number)));
                        } else {
                          setSelectedBills(new Set());
                        }
                      }}
                    />
                  </th>
                  <th className="px-3 py-3">Bill Number</th>
                  <th className="px-3 py-3">Consumer A/C</th>
                  <th className="px-3 py-3">Month / Plaza</th>
                  <th className="px-3 py-3">Bill Issue Date</th>
                  <th className="px-3 py-3 text-right">Units (kWh)</th>
                  <th className="px-3 py-3 text-right">Billed (₹)</th>
                  <th className="px-3 py-3 text-right">Paid (₹)</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">CRUD Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredBills.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                      No bills match the search or filters.
                    </td>
                  </tr>
                ) : (
                  filteredBills.map((b) => (
                    <tr key={b.bill_number} className={`hover:bg-slate-800/40 ${b.is_voided ? 'opacity-50' : ''}`}>
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={selectedBills.has(b.bill_number)}
                          onChange={(e) => {
                            setSelectedBills((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(b.bill_number);
                              else next.delete(b.bill_number);
                              return next;
                            });
                          }}
                        />
                      </td>
                      <td className="px-3 py-3 font-mono font-bold text-slate-200">
                        {b.bill_number}
                        {b.is_edited && <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">EDITED</span>}
                        {b.is_voided && <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-400">VOID</span>}
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-300">{b.consumer_account_no}</td>
                      <td className="px-3 py-3 font-mono text-slate-400">
                        {b.bill_month} · <span className="text-emerald-400">{b.toll_plaza_id || 'TP01'}</span> ({b.bill_type || 'LT'})
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-300">{b.bill_issue_date || '—'}</td>
                      <td className="px-3 py-3 text-right font-mono text-teal-300">
                        {Number(b.total_billed_kwh || b.slab_normal_kwh || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-bold text-slate-100">{fmtMoney(b.total_amount_payable)}</td>
                      <td className="px-3 py-3 text-right font-mono text-sky-300">{fmtMoney(b.amount_paid)}</td>
                      <td className="px-3 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            b.payment_status === 'PAID'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : b.payment_status === 'PARTIAL'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {b.payment_status || 'UNPAID'}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setViewBill(b)}
                            title="View full bill details"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => openEditBill(b)}
                            title="Modify bill"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-sky-500/20 text-sky-400 transition cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {!b.is_voided && (
                            <button
                              onClick={() => handleVoidBill(b.bill_number)}
                              title="Void bill"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-amber-500/20 text-amber-400 transition cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => handleDeleteBill(b.bill_number)}
                            title="Delete permanently"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-rose-400 transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: PAYMENT RECEIPTS TABLE */}
      {activeTab === 'receipts' && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-3">Receipt No.</th>
                    <th className="px-3 py-3">Consumer A/C</th>
                    <th className="px-3 py-3">Bill Month</th>
                    <th className="px-3 py-3">Collection Date</th>
                    <th className="px-3 py-3">Mode</th>
                    <th className="px-3 py-3 text-right">Amount Paid (₹)</th>
                    <th className="px-3 py-3">Allocation Status</th>
                    <th className="px-3 py-3 text-right">CRUD Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredReceipts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        No receipts found matching filters.
                      </td>
                    </tr>
                  ) : (
                    filteredReceipts.map((r) => (
                      <tr key={r.receipt_no} className="hover:bg-slate-800/40">
                        <td className="px-3 py-3 font-mono font-bold text-slate-200">{r.receipt_no}</td>
                        <td className="px-3 py-3 font-mono text-slate-300">{r.consumer_no || r.account_no}</td>
                        <td className="px-3 py-3 font-mono text-slate-400">{r.bill_month}</td>
                        <td className="px-3 py-3 font-mono text-slate-400">{r.collections_date || '—'}</td>
                        <td className="px-3 py-3">
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-400 font-mono text-[10px]">
                            {r.payment_type || r.payment_mode || 'ONLINE'}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold text-emerald-400">
                          {fmtMoney(r.amount_paid ?? r.receipt_amount)}
                        </td>
                        <td className="px-3 py-3">
                          <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[10px] font-mono">
                            {r.allocation_status || 'RECORDED'}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => setViewReceipt(r)}
                              title="View receipt details"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => {
                                const cno = String(r.consumer_no || r.account_no || '').trim();
                                const matchedBill = bills.find(
                                  (b) => String(b.consumer_account_no).trim() === cno && String(b.bill_month).trim() === String(r.bill_month).trim()
                                ) || bills.find((b) => String(b.consumer_account_no).trim() === cno);
                                setAllocateModal({
                                  receipt: r,
                                  billNumber: matchedBill?.bill_number || '',
                                  amount: String(r.amount_paid ?? r.receipt_amount ?? 0),
                                });
                              }}
                              title="Link / Allocate to Bill"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-emerald-500/20 text-emerald-400 transition cursor-pointer"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => openEditReceipt(r)}
                              title="Modify receipt"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-sky-500/20 text-sky-400 transition cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteReceipt(r.receipt_no)}
                              title="Delete receipt"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-rose-400 transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Explicit Allocations Ledger */}
          {allocations.length > 0 && (
            <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 text-xs font-bold text-slate-200 uppercase">
                Manual Receipt Allocations ({allocations.length})
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="px-4 py-2.5">Receipt #</th>
                    <th className="px-4 py-2.5">Bill #</th>
                    <th className="px-4 py-2.5">Consumer A/C</th>
                    <th className="px-4 py-2.5">Month</th>
                    <th className="px-4 py-2.5 text-right">Allocated (₹)</th>
                    <th className="px-4 py-2.5 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {allocations.map((a) => (
                    <tr key={a.allocation_id}>
                      <td className="px-4 py-2.5 font-mono text-slate-200">{a.receipt_no}</td>
                      <td className="px-4 py-2.5 font-mono text-emerald-400">{a.bill_number}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-400">{a.consumer_account_no}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-400">{a.bill_month}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-sky-300">{fmtMoney(a.allocated_amount)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={async () => {
                            await api.deleteAllocation(a.allocation_id);
                            notify('success', 'Allocation deleted.');
                            loadAll();
                          }}
                          className="p-1 text-rose-400 hover:opacity-75 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CONSUMER MASTER ACCOUNTS CRUD */}
      {activeTab === 'consumers' && (
        <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-3">Consumer A/C No.</th>
                  <th className="px-3 py-3">Plaza</th>
                  <th className="px-3 py-3">Feeder / Scope</th>
                  <th className="px-3 py-3">Division · Location</th>
                  <th className="px-3 py-3 text-right">Sanctioned Load (kW)</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">CRUD Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredConsumers.map((c) => (
                  <tr key={c.consumer_account_no} className="hover:bg-slate-800/40">
                    <td className="px-3 py-3 font-mono font-bold text-slate-200">{c.consumer_account_no}</td>
                    <td className="px-3 py-3 font-mono text-emerald-400">{c.toll_plaza_id}</td>
                    <td className="px-3 py-3">
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-400 font-mono text-[10px] mr-1">{c.bill_type}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">{c.consumer_scope}</span>
                    </td>
                    <td className="px-3 py-3 text-slate-300">{c.division_name} · {c.location}</td>
                    <td className="px-3 py-3 text-right font-mono text-teal-300">{c.sanctioned_load_kw} kW</td>
                    <td className="px-3 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${c.is_active ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}`}>
                        {c.is_active ? 'ACTIVE' : 'INACTIVE'}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => openEditConsumer(c)}
                          title="Edit consumer"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-sky-500/20 text-sky-400 transition cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteConsumer(c.consumer_account_no)}
                          title="Delete consumer"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-rose-400 transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: BUDGETS + REVIEW & REJECTED QUEUE */}
      {activeTab === 'budgets' && (
        <div className="space-y-6">
          {/* Monthly Budgets */}
          <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-200 uppercase">Configured Monthly Energy Budgets ({budgets.length})</span>
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-2.5">FY</th>
                  <th className="px-4 py-2.5">Bill Month</th>
                  <th className="px-4 py-2.5">Toll Plaza</th>
                  <th className="px-4 py-2.5">Feeder</th>
                  <th className="px-4 py-2.5 text-right">Approved Budget (₹)</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {budgets.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                      No custom budgets stored yet. Click "Add Monthly Budget" above to define monthly targets.
                    </td>
                  </tr>
                ) : (
                  budgets.map((b) => (
                    <tr key={b.budget_id}>
                      <td className="px-4 py-2.5 font-mono text-slate-300">{b.financial_year}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-200 font-bold">{b.bill_month}</td>
                      <td className="px-4 py-2.5 font-mono text-emerald-400">{b.toll_plaza_id}</td>
                      <td className="px-4 py-2.5 font-mono text-sky-400">{b.bill_type}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-100">{fmtMoney(b.budget_amount)}</td>
                      <td className="px-4 py-2.5 text-right space-x-1.5">
                        <button
                          onClick={() => setBudgetModal({ ...b })}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-sky-500/20 text-sky-400 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteBudget(b.budget_id)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Held Review Queue */}
          <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 text-xs font-bold text-amber-300 uppercase flex items-center gap-2">
              <ShieldAlert className="w-4 h-4" />
              Held Review Queue ({reviewQueue.length})
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Bill / Receipt #</th>
                  <th className="px-4 py-2.5">Consumer A/C</th>
                  <th className="px-4 py-2.5">Month / Basis</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5">Reason</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {reviewQueue.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                      Review queue is clean — no held bills or receipts awaiting resolution.
                    </td>
                  </tr>
                ) : (
                  reviewQueue.map((q) => (
                    <tr key={q.candidate_id}>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            q.item_kind === 'RECEIPT' ? 'bg-indigo-500/20 text-indigo-300' : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {q.item_kind || 'BILL'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-200">
                        {q.receipt_no || q.bill_number || '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-300">{q.consumer_account_no || '—'}</td>
                      <td className="px-4 py-2.5 font-mono text-amber-300">
                        {q.bill_month || '—'} · {q.item_kind === 'RECEIPT' ? (q.payment_type || 'RECEIPT') : q.bill_basis}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">{fmtMoney(q.amount)}</td>
                      <td className="px-4 py-2.5 text-slate-400">{q.exception_reason}</td>
                      <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => setReviewEditItem(q)}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-semibold cursor-pointer inline-flex items-center gap-1"
                          title="Edit charges, units, or details before posting"
                        >
                          <Edit3 className="w-3 h-3" /> Edit &amp; Post
                        </button>
                        <button
                          onClick={async () => {
                            try {
                              await api.postReviewCandidate(q.candidate_id, {});
                              notify('success', `Verified & posted #${q.receipt_no || q.bill_number}`);
                              loadAll();
                            } catch (err: any) {
                              notify('error', err?.message || 'Failed to post candidate');
                            }
                          }}
                          className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 font-semibold cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          onClick={async () => {
                            try {
                              await api.rejectReviewCandidate(q.candidate_id, q.exception_reason || 'Operator rejected');
                              notify('success', `Moved #${q.receipt_no || q.bill_number} to Permanent Rejected Archive.`);
                              loadAll();
                            } catch (err: any) {
                              notify('error', err?.message || 'Failed to reject candidate');
                            }
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 font-semibold cursor-pointer"
                        >
                          Reject
                        </button>
                        <button
                          onClick={async () => {
                            try {
                              await api.deleteReviewCandidate(q.candidate_id);
                              notify('success', 'Removed from Hold Queue & archived permanently in Supabase.');
                              loadAll();
                            } catch (err: any) {
                              notify('error', err?.message || 'Failed to archive deleted draft');
                            }
                          }}
                          className="px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-400 font-semibold cursor-pointer"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Rejected & Deleted Permanent Bucket */}
          {rejectedBucket.length > 0 && (
            <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 text-xs font-bold text-rose-400 uppercase flex items-center justify-between">
                <span>Permanent Rejected &amp; Deleted Extractions ({rejectedBucket.length})</span>
                <span className="text-[10px] font-mono text-slate-400">Stored in Supabase · public.bill_rejected_bucket</span>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="px-4 py-2">Kind / Action</th>
                    <th className="px-4 py-2">Bill / Receipt #</th>
                    <th className="px-4 py-2">Consumer · Month</th>
                    <th className="px-4 py-2">Reason</th>
                    <th className="px-4 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {rejectedBucket.map((r) => (
                    <tr key={r.rejection_id}>
                      <td className="px-4 py-2.5 space-x-1">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 text-[10px] font-bold">
                          {r.item_kind || 'BILL'}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            r.disposition_action === 'DELETED'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {r.disposition_action || 'REJECTED'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-200">{r.receipt_no || r.bill_number}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-400">{r.consumer_account_no} · {r.bill_month}</td>
                      <td className="px-4 py-2.5 text-rose-300">{r.rejection_reason || r.reason || '—'}</td>
                      <td className="px-4 py-2.5 text-right space-x-2">
                        <button
                          onClick={async () => {
                            await api.restoreRejectedCandidate(r.rejection_id);
                            notify('success', 'Restored to Review Queue.');
                            loadAll();
                          }}
                          className="px-2 py-1 rounded bg-sky-500/20 text-sky-300 font-semibold cursor-pointer inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        <button
                          onClick={async () => {
                            await api.purgeRejectedCandidate(r.rejection_id);
                            notify('success', 'Removed from working bucket (history retained in unposted_extraction_archive).');
                            loadAll();
                          }}
                          className="px-2 py-1 rounded bg-rose-500/20 text-rose-400 font-semibold cursor-pointer"
                        >
                          Purge
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Immutable Extraction Disposition History */}
          {unpostedArchive.length > 0 && (
            <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 text-xs font-bold text-slate-300 uppercase flex items-center justify-between">
                <span>Permanent Unposted Extraction Audit History ({unpostedArchive.length})</span>
                <span className="text-[10px] font-mono text-slate-500">public.unposted_extraction_archive</span>
              </div>
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="px-4 py-2">Timestamp</th>
                      <th className="px-4 py-2">Kind · Disposition</th>
                      <th className="px-4 py-2">Doc #</th>
                      <th className="px-4 py-2">Consumer · Month</th>
                      <th className="px-4 py-2 text-right">Amount</th>
                      <th className="px-4 py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {unpostedArchive.map((a) => (
                      <tr key={a.archive_id}>
                        <td className="px-4 py-2 font-mono text-[11px] text-slate-400">
                          {String(a.created_at || '').slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="px-4 py-2 space-x-1">
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 text-[10px] font-bold">
                            {a.item_kind || 'BILL'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 text-[10px] font-bold">
                            {a.disposition_status}
                          </span>
                        </td>
                        <td className="px-4 py-2 font-mono text-slate-200">{a.receipt_no || a.bill_number || '—'}</td>
                        <td className="px-4 py-2 font-mono text-slate-400">
                          {a.consumer_account_no || '—'} · {a.bill_month || '—'}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-200">{fmtMoney(a.amount)}</td>
                        <td className="px-4 py-2 text-slate-400 truncate max-w-xs">{a.disposition_reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW BILL MODAL */}
      {viewBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-100">Bill #{viewBill.bill_number}</h3>
                <p className="text-xs text-slate-400">
                  Consumer {viewBill.consumer_account_no} · {viewBill.toll_plaza_id} · {viewBill.bill_month}
                </p>
              </div>
              <button onClick={() => setViewBill(null)} className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              {[
                ['Billed Payable', fmtMoney(viewBill.total_amount_payable)],
                ['Matched Paid', fmtMoney(viewBill.amount_paid)],
                ['Outstanding', fmtMoney(viewBill.outstanding_balance)],
                ['Total Units', `${Number(viewBill.total_billed_kwh || 0).toLocaleString('en-IN')} kWh`],
                ['Energy Charges', fmtMoney(viewBill.energy_charges)],
                ['Demand Charge', fmtMoney(viewBill.demand_charge)],
                ['Electricity Duty', fmtMoney(viewBill.electricity_duty)],
                ['Meter Rent', fmtMoney(viewBill.meter_rent)],
                ['Customer Service', fmtMoney(viewBill.customer_service_charge)],
                ['DPS Penalty', fmtMoney(viewBill.dps_rs)],
                ['Prompt Rebate', fmtMoney(viewBill.prompt_rebate)],
                ['Bill Issue Date', viewBill.bill_issue_date || '—'],
                ['Rebate Date', viewBill.rebate_date || '—'],
                ['Due Date', viewBill.due_date || '—'],
                ['Meter Sl. No.', viewBill.meter_sl_no || '—'],
                ['Sanctioned Load', `${viewBill.sanctioned_load_kw || 0} kW`],
                ['Verification', viewBill.verification_status || '—'],
                ['Matched Receipt #', viewBill.matched_receipt_no || 'Unmatched'],
                ['Source File', viewBill.source_filename || '—'],
              ].map(([k, v]) => (
                <div key={String(k)} className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                  <div className="text-[10px] uppercase text-slate-500">{k}</div>
                  <div className="font-mono font-bold text-slate-200 mt-0.5 truncate">{String(v)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT BILL MODAL */}
      {billModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveBill}
            className="bg-slate-900 border border-slate-800 rounded-3xl max-w-3xl w-full max-h-[88vh] overflow-y-auto p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-100">
                {billModal.mode === 'create' ? 'Add New Energy Bill' : `Edit Bill #${billModal.form.bill_number}`}
              </h3>
              <button type="button" onClick={() => setBillModal(null)} className="p-1.5 rounded-lg bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Bill Number *</label>
                <input
                  required
                  disabled={billModal.mode === 'edit'}
                  value={billModal.form.bill_number}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, bill_number: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Consumer A/C No. *</label>
                <input
                  required
                  list="crud-consumer-list"
                  value={billModal.form.consumer_account_no}
                  onChange={(e) => {
                    const ac = e.target.value;
                    const match = consumers.find((c) => c.consumer_account_no === ac);
                    setBillModal({
                      ...billModal,
                      form: {
                        ...billModal.form,
                        consumer_account_no: ac,
                        ...(match
                          ? {
                              toll_plaza_id: match.toll_plaza_id,
                              bill_type: match.bill_type,
                              consumer_scope: match.consumer_scope,
                            }
                          : {}),
                      },
                    });
                  }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
                <datalist id="crud-consumer-list">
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
                  required
                  value={billModal.form.bill_month}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, bill_month: e.target.value } })}
                  placeholder="09/2026"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Toll Plaza</label>
                <select
                  value={billModal.form.toll_plaza_id}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, toll_plaza_id: e.target.value } })}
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
                  value={billModal.form.bill_type}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, bill_type: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="HT">HT</option>
                  <option value="LT">LT</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Bill Basis</label>
                <select
                  value={billModal.form.bill_basis}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, bill_basis: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="ACTUAL">ACTUAL</option>
                  <option value="PROVISIONAL">PROVISIONAL</option>
                  <option value="AVERAGE">AVERAGE</option>
                </select>
              </div>

              {[
                ['total_billed_kwh', 'Total Units (kWh)'],
                ['energy_charges', 'Energy Charges (₹)'],
                ['demand_charge', 'Demand Charge (₹)'],
                ['electricity_duty', 'Electricity Duty (₹)'],
                ['meter_rent', 'Meter Rent (₹)'],
                ['customer_service_charge', 'Customer Service (₹)'],
                ['dps_rs', 'DPS Penalty (₹)'],
                ['prompt_rebate', 'Prompt Rebate (₹)'],
                ['total_amount_payable', 'Total Amount Payable (₹) *'],
              ].map(([field, label]) => (
                <div key={field}>
                  <label className="block text-slate-400 mb-1 font-semibold">{label}</label>
                  <input
                    type="number"
                    step="0.01"
                    required={field === 'total_amount_payable'}
                    value={billModal.form[field]}
                    onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, [field]: e.target.value } })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                  />
                </div>
              ))}

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Bill Issue Date</label>
                <input
                  value={billModal.form.bill_issue_date || ''}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, bill_issue_date: e.target.value } })}
                  placeholder="DD/MM/YYYY"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Rebate Date</label>
                <input
                  value={billModal.form.rebate_date}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, rebate_date: e.target.value } })}
                  placeholder="DD/MM/YYYY"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Due Date</label>
                <input
                  value={billModal.form.due_date}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, due_date: e.target.value } })}
                  placeholder="DD/MM/YYYY"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Edit / Audit Notes</label>
                <input
                  value={billModal.form.edit_notes}
                  onChange={(e) => setBillModal({ ...billModal, form: { ...billModal.form, edit_notes: e.target.value } })}
                  placeholder="Reason for add/edit"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setBillModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving to Supabase...' : billModal.mode === 'create' ? 'Create Bill' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* VIEW RECEIPT MODAL */}
      {viewReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-100">Receipt #{viewReceipt.receipt_no}</h3>
              <button onClick={() => setViewReceipt(null)} className="p-1.5 rounded-lg bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[
                ['Consumer A/C', viewReceipt.consumer_no || viewReceipt.account_no],
                ['Bill Month', viewReceipt.bill_month],
                ['Amount Paid', fmtMoney(viewReceipt.amount_paid ?? viewReceipt.receipt_amount)],
                ['Payment Mode', viewReceipt.payment_type || viewReceipt.payment_mode],
                ['Collection Date', viewReceipt.collections_date || '—'],
                ['Transaction / UTR', viewReceipt.transaction_id || '—'],
                ['Category', viewReceipt.category || '—'],
                ['Source File', viewReceipt.source_pdf || '—'],
              ].map(([k, v]) => (
                <div key={String(k)} className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                  <div className="text-[10px] uppercase text-slate-500">{k}</div>
                  <div className="font-mono font-bold text-slate-200 mt-0.5 truncate">{String(v)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT RECEIPT MODAL */}
      {receiptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveReceipt}
            className="bg-slate-900 border border-slate-800 rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-100">
                {receiptModal.mode === 'create' ? 'Add Payment Receipt' : `Edit Receipt #${receiptModal.form.receipt_no}`}
              </h3>
              <button type="button" onClick={() => setReceiptModal(null)} className="p-1.5 rounded-lg bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Receipt No. *</label>
                <input
                  required
                  disabled={receiptModal.mode === 'edit'}
                  value={receiptModal.form.receipt_no}
                  onChange={(e) => setReceiptModal({ ...receiptModal, form: { ...receiptModal.form, receipt_no: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Consumer A/C No. *</label>
                <input
                  required
                  list="crud-consumer-list-rcp"
                  value={receiptModal.form.consumer_no}
                  onChange={(e) => setReceiptModal({ ...receiptModal, form: { ...receiptModal.form, consumer_no: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
                <datalist id="crud-consumer-list-rcp">
                  {consumers.map((c) => (
                    <option key={c.consumer_account_no} value={c.consumer_account_no} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Amount Paid (₹) *</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={receiptModal.form.amount_paid}
                  onChange={(e) => setReceiptModal({ ...receiptModal, form: { ...receiptModal.form, amount_paid: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Bill Month (MM/YYYY)</label>
                <input
                  value={receiptModal.form.bill_month}
                  onChange={(e) => setReceiptModal({ ...receiptModal, form: { ...receiptModal.form, bill_month: e.target.value } })}
                  placeholder="09/2026"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Collections Date</label>
                <input
                  value={receiptModal.form.collections_date}
                  onChange={(e) => setReceiptModal({ ...receiptModal, form: { ...receiptModal.form, collections_date: e.target.value } })}
                  placeholder="DD/MM/YYYY"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Payment Mode</label>
                <select
                  value={receiptModal.form.payment_type}
                  onChange={(e) => setReceiptModal({ ...receiptModal, form: { ...receiptModal.form, payment_type: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="NEFT">NEFT</option>
                  <option value="RTGS">RTGS</option>
                  <option value="ONLINE">ONLINE</option>
                  <option value="CHEQUE">CHEQUE</option>
                  <option value="SD">SD</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Transaction / UTR ID</label>
                <input
                  value={receiptModal.form.transaction_id}
                  onChange={(e) => setReceiptModal({ ...receiptModal, form: { ...receiptModal.form, transaction_id: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Category</label>
                <input
                  value={receiptModal.form.category}
                  onChange={(e) => setReceiptModal({ ...receiptModal, form: { ...receiptModal.form, category: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button type="button" onClick={() => setReceiptModal(null)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer">
                {saving ? 'Saving...' : receiptModal.mode === 'create' ? 'Create Receipt' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ALLOCATE RECEIPT MODAL */}
      {allocateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form onSubmit={handleAllocateSubmit} className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-100">Allocate Receipt #{allocateModal.receipt.receipt_no}</h3>
              <button type="button" onClick={() => setAllocateModal(null)} className="p-1.5 rounded-lg bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Target Bill Number *</label>
              <input
                required
                list="crud-alloc-bills"
                value={allocateModal.billNumber}
                onChange={(e) => setAllocateModal({ ...allocateModal, billNumber: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
              />
              <datalist id="crud-alloc-bills">
                {bills.map((b) => (
                  <option key={b.bill_number} value={b.bill_number}>
                    {b.consumer_account_no} · {b.bill_month} · ₹{b.total_amount_payable}
                  </option>
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Allocation Amount (₹) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={allocateModal.amount}
                onChange={(e) => setAllocateModal({ ...allocateModal, amount: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button type="button" onClick={() => setAllocateModal(null)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold cursor-pointer">
                {saving ? 'Linking...' : 'Link Receipt to Bill'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CREATE / EDIT CONSUMER MODAL */}
      {consumerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form onSubmit={handleSaveConsumer} className="bg-slate-900 border border-slate-800 rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-100">
                {consumerModal.mode === 'create' ? 'Add Consumer Master Account' : `Edit Account ${consumerModal.form.consumer_account_no}`}
              </h3>
              <button type="button" onClick={() => setConsumerModal(null)} className="p-1.5 rounded-lg bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Consumer A/C No. *</label>
                <input
                  required
                  disabled={consumerModal.mode === 'edit'}
                  value={consumerModal.form.consumer_account_no}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, consumer_account_no: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Toll Plaza</label>
                <select
                  value={consumerModal.form.toll_plaza_id}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, toll_plaza_id: e.target.value } })}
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
                  value={consumerModal.form.bill_type}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, bill_type: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="HT">HT</option>
                  <option value="LT">LT</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Scope</label>
                <select
                  value={consumerModal.form.consumer_scope}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, consumer_scope: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="PLAZA">PLAZA</option>
                  <option value="HIGHWAY">HIGHWAY</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Sanctioned Load (kW)</label>
                <input
                  type="number"
                  step="0.1"
                  value={consumerModal.form.sanctioned_load_kw}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, sanctioned_load_kw: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Division Name</label>
                <input
                  value={consumerModal.form.division_name}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, division_name: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Location</label>
                <input
                  value={consumerModal.form.location}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, location: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Asset Code</label>
                <input
                  value={consumerModal.form.asset_code}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, asset_code: e.target.value } })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  checked={Boolean(consumerModal.form.is_active)}
                  onChange={(e) => setConsumerModal({ ...consumerModal, form: { ...consumerModal.form, is_active: e.target.checked } })}
                />
                <span className="text-slate-300 font-medium">Account Active for Monthly Billing</span>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button type="button" onClick={() => setConsumerModal(null)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold cursor-pointer">
                {saving ? 'Saving...' : 'Save Consumer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* BUDGET MODAL */}
      {budgetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form onSubmit={handleSaveBudget} className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-slate-100">Monthly Plaza Energy Budget</h3>
              <button type="button" onClick={() => setBudgetModal(null)} className="p-1.5 rounded-lg bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Financial Year</label>
                <input
                  required
                  value={budgetModal.financial_year}
                  onChange={(e) => setBudgetModal({ ...budgetModal, financial_year: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Bill Month (MM/YYYY)</label>
                <input
                  required
                  value={budgetModal.bill_month}
                  onChange={(e) => {
                    const nextMonth = e.target.value;
                    setBudgetModal({
                      ...budgetModal,
                      bill_month: nextMonth,
                      financial_year: deriveIndianFinancialYear(nextMonth, budgetModal.financial_year || '2026-27'),
                    });
                  }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Toll Plaza</label>
                <select
                  value={budgetModal.toll_plaza_id}
                  onChange={(e) => setBudgetModal({ ...budgetModal, toll_plaza_id: e.target.value })}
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
                  value={budgetModal.bill_type}
                  onChange={(e) => setBudgetModal({ ...budgetModal, bill_type: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="ALL">ALL</option>
                  <option value="HT">HT</option>
                  <option value="LT">LT</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-slate-400 mb-1 font-semibold">Approved Budget (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={budgetModal.budget_amount}
                  onChange={(e) => setBudgetModal({ ...budgetModal, budget_amount: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-slate-100 font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button type="button" onClick={() => setBudgetModal(null)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold cursor-pointer">
                {saving ? 'Saving...' : 'Save Budget'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REVIEW QUEUE EDIT & POST MODAL */}
      <ReviewEditPostModal
        item={reviewEditItem}
        consumers={consumers}
        onClose={() => setReviewEditItem(null)}
        onCompleted={async (_action, message) => {
          notify('success', message);
          await loadAll();
        }}
      />
    </div>
  );
};
