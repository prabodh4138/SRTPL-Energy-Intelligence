import React, { Suspense, lazy, useState } from 'react';
import { Sidebar, ModuleKey, BILLING_MODULES, PROTECTED_MODULES } from './components/Sidebar';
import { Header } from './components/Header';

// Core Energy Bills & Receipts Analytics + Full CRUD Suite (Lazy-loaded chunks)
const BillAnalyticsDashboardView = lazy(() =>
  import('./pages/BillAnalyticsDashboardView').then((m) => ({ default: m.BillAnalyticsDashboardView }))
);
const BillsReceiptsCrudView = lazy(() =>
  import('./pages/BillsReceiptsCrudView').then((m) => ({ default: m.BillsReceiptsCrudView }))
);
const Consumer60AuditView = lazy(() =>
  import('./pages/Consumer60AuditView').then((m) => ({ default: m.Consumer60AuditView }))
);
const ManualEntryView = lazy(() =>
  import('./pages/ManualEntryView').then((m) => ({ default: m.ManualEntryView }))
);
const RegularIrregularAuditView = lazy(() =>
  import('./pages/RegularIrregularAuditView').then((m) => ({
    default: m.RegularIrregularAuditView,
  }))
);

// Preserved & Protected Modules (Untouched files, lazy-loaded for fast startup)
const DashboardView = lazy(() =>
  import('./pages/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const ValidationView = lazy(() =>
  import('./pages/ValidationView').then((m) => ({ default: m.ValidationView }))
);
const BillReconciliationView = lazy(() =>
  import('./pages/BillReconciliationView').then((m) => ({ default: m.BillReconciliationView }))
);
const ReportsView = lazy(() =>
  import('./pages/ReportsView').then((m) => ({ default: m.ReportsView }))
);

import {
  BarChart3,
  ClipboardPlus,
  Edit3,
  FileCheck2,
  Layers,
  LayoutDashboard,
  Menu,
  ShieldCheck,
} from 'lucide-react';

export function App() {
  const [activeModule, setActiveModule] = useState<ModuleKey>('bill-analytics');
  const [crudInitialTab, setCrudInitialTab] = useState<'bills' | 'receipts' | 'consumers' | 'budgets'>('bills');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const allModules = [...BILLING_MODULES, ...PROTECTED_MODULES];
  const currentModuleTitle =
    allModules.find((m) => m.id === activeModule)?.label || 'Energy Bills & Receipts';

  const navigateToCrud = (tab: 'bills' | 'receipts' | 'consumers' | 'budgets' = 'bills') => {
    setCrudInitialTab(tab);
    setActiveModule('bills-crud');
  };

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100 antialiased selection:bg-emerald-500 selection:text-slate-950 font-sans">
      {/* Sidebar (Desktop Static + Mobile Drawer) */}
      <Sidebar
        activeModule={activeModule}
        onSelectModule={setActiveModule}
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          currentModule={`SRTPL · ${currentModuleTitle}`}
          onToggleMobileMenu={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
        />

        {/* Responsive Content Container */}
        <main className="flex-1 p-3.5 sm:p-5 md:p-6 lg:p-8 max-w-7xl mx-auto w-full pb-24 lg:pb-8">
          <Suspense
            fallback={
              <div className="p-10 rounded-3xl bg-slate-900 border border-slate-800 flex items-center justify-center text-sm text-slate-300">
                Loading module...
              </div>
            }
          >
            {/* Energy Bills & Receipts Analytics & CRUD Modules */}
            {activeModule === 'bill-analytics' && (
              <BillAnalyticsDashboardView onNavigateToCrud={navigateToCrud} />
            )}
            {activeModule === 'bills-crud' && (
              <BillsReceiptsCrudView initialTab={crudInitialTab} />
            )}
            {activeModule === 'consumer-60-audit' && <Consumer60AuditView />}
            {activeModule === 'manual-entry' && (
              <ManualEntryView onNavigateToCrud={navigateToCrud} />
            )}
            {activeModule === 'regular-irregular-audit' && <RegularIrregularAuditView />}

            {/* Protected Modules (Preserved & Accessible) */}
            {activeModule === 'bills' && <BillReconciliationView />}
            {activeModule === 'reports' && <ReportsView />}
            {activeModule === 'dashboard' && <DashboardView />}
            {activeModule === 'validation' && <ValidationView />}
          </Suspense>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (Visible on screens < lg) */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-slate-900/95 backdrop-blur-md border-t border-slate-800 px-3 py-2 flex items-center justify-around shadow-2xl safe-area-bottom"
      >
        <button
          onClick={() => setActiveModule('bill-analytics')}
          className={`flex flex-col items-center gap-1 py-1 px-2 rounded-xl text-[10px] font-semibold transition ${
            activeModule === 'bill-analytics'
              ? 'text-emerald-400 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <div
            className={`p-1 rounded-lg ${
              activeModule === 'bill-analytics' ? 'bg-emerald-500/20 text-emerald-400' : ''
            }`}
          >
            <BarChart3 className="w-4 h-4" />
          </div>
          <span>Analytics</span>
        </button>

        <button
          onClick={() => navigateToCrud('bills')}
          className={`flex flex-col items-center gap-1 py-1 px-2 rounded-xl text-[10px] font-semibold transition ${
            activeModule === 'bills-crud'
              ? 'text-emerald-400 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <div
            className={`p-1 rounded-lg ${
              activeModule === 'bills-crud' ? 'bg-emerald-500/20 text-emerald-400' : ''
            }`}
          >
            <Edit3 className="w-4 h-4" />
          </div>
          <span>CRUD</span>
        </button>

        <button
          onClick={() => setActiveModule('consumer-60-audit')}
          className={`flex flex-col items-center gap-1 py-1 px-2 rounded-xl text-[10px] font-semibold transition ${
            activeModule === 'consumer-60-audit'
              ? 'text-emerald-400 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <div
            className={`p-1 rounded-lg ${
              activeModule === 'consumer-60-audit' ? 'bg-emerald-500/20 text-emerald-400' : ''
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span>60 Audit</span>
        </button>

        <button
          onClick={() => setActiveModule('manual-entry')}
          className={`flex flex-col items-center gap-1 py-1 px-2 rounded-xl text-[10px] font-semibold transition ${
            activeModule === 'manual-entry'
              ? 'text-emerald-400 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <div
            className={`p-1 rounded-lg ${
              activeModule === 'manual-entry' ? 'bg-emerald-500/20 text-emerald-400' : ''
            }`}
          >
            <ClipboardPlus className="w-4 h-4" />
          </div>
          <span>Entry</span>
        </button>

        <button
          onClick={() => setActiveModule('regular-irregular-audit')}
          className={`flex flex-col items-center gap-1 py-1 px-2 rounded-xl text-[10px] font-semibold transition ${
            activeModule === 'regular-irregular-audit'
              ? 'text-emerald-400 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <div
            className={`p-1 rounded-lg ${
              activeModule === 'regular-irregular-audit' ? 'bg-emerald-500/20 text-emerald-400' : ''
            }`}
          >
            <Layers className="w-4 h-4" />
          </div>
          <span>Reg/Irreg</span>
        </button>

        <button
          onClick={() => setActiveModule('bills')}
          className={`flex flex-col items-center gap-1 py-1 px-2 rounded-xl text-[10px] font-semibold transition ${
            activeModule === 'bills'
              ? 'text-sky-400 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <div
            className={`p-1 rounded-lg ${
              activeModule === 'bills' ? 'bg-sky-500/20 text-sky-400' : ''
            }`}
          >
            <FileCheck2 className="w-4 h-4" />
          </div>
          <span>Bills</span>
        </button>

        <button
          onClick={() => setActiveModule('dashboard')}
          className={`flex flex-col items-center gap-1 py-1 px-2 rounded-xl text-[10px] font-semibold transition ${
            activeModule === 'dashboard'
              ? 'text-sky-400 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <div
            className={`p-1 rounded-lg ${
              activeModule === 'dashboard' ? 'bg-sky-500/20 text-sky-400' : ''
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
          </div>
          <span>Dashboard</span>
        </button>

        <button
          onClick={() => setIsMobileMenuOpen(true)}
          className="flex flex-col items-center gap-1 py-1 px-2 rounded-xl text-[10px] font-semibold text-slate-400 hover:text-slate-200 transition"
        >
          <div className="p-1 rounded-lg hover:bg-slate-800">
            <Menu className="w-4 h-4" />
          </div>
          <span>Modules</span>
        </button>
      </nav>
    </div>
  );
}

export default App;
