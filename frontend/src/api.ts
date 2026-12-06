const normalizeApiUrl = (raw: string): string => {
  const clean = raw.trim().replace(/\/+$/, '').replace(/\/api$/, '');
  return `${clean}/api`;
};

export const getApiBase = (): string => {
  if (typeof window !== 'undefined') {
    const override = localStorage.getItem('SRTPL_API_URL');
    if (override && override.trim()) {
      return normalizeApiUrl(override);
    }
  }
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl && envUrl.trim()) {
    return normalizeApiUrl(envUrl);
  }
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return 'https://srtpl-energy-backend.onrender.com/api';
  }
  return 'http://localhost:8000/api';
};

export const api = {
  getApiBase,
  setApiBase: (url: string) => {
    if (typeof window !== 'undefined') {
      if (!url) {
        localStorage.removeItem('SRTPL_API_URL');
      } else {
        localStorage.setItem('SRTPL_API_URL', url);
      }
    }
  },

  // Health check with fast 4s timeout & non-blocking AbortController
  checkHealth: async (timeoutMs = 4000, forceRefresh = false) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const qs = forceRefresh ? '?refresh=true' : '';
      const res = await fetch(`${getApiBase()}/health${qs}`, {
        signal: controller.signal,
        headers: { 'Accept': 'application/json' },
      });
      clearTimeout(timeoutId);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return await res.json();
    } catch (e: any) {
      clearTimeout(timeoutId);
      if (e.name === 'AbortError') {
        return {
          status: 'WAKING UP...',
          database: 'Standby',
          error: 'Backend is waking up or spinning up on Render. Retrying shortly...',
        };
      }
      return { status: 'OFFLINE', database: 'Unreachable', error: String(e) };
    }
  },

  // Dashboard
  getDashboard: async (plaza = 'ALL', month = 'ALL', type = 'ALL') => {
    const params = new URLSearchParams({ toll_plaza: plaza, bill_month: month, bill_type: type });
    const res = await fetch(`${getApiBase()}/dashboard/summary?${params}`);
    return await res.json();
  },

  // Readings
  getReadings: async (assetType: string) => {
    const res = await fetch(`${getApiBase()}/readings/${assetType}`);
    return await res.json();
  },
  addReading: async (assetType: string, payload: { meter_code: string; plaza: string; reading_value: number; notes?: string }) => {
    const res = await fetch(`${getApiBase()}/readings/${assetType}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  },

  // Validation
  getValidation: async () => {
    const res = await fetch(`${getApiBase()}/validation/summary`);
    return await res.json();
  },

  // Juno Import
  getJunoBatches: async () => {
    const res = await fetch(`${getApiBase()}/juno/batches`);
    return await res.json();
  },
  uploadJunoFile: (
    file: File,
    equipment: string = 'AUTO',
    onProgress?: (percent: number, loaded: number, total: number) => void,
    allowReimport: boolean = false
  ): Promise<any> => {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      formData.append('file', file);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${getApiBase()}/juno/upload?equipment=${encodeURIComponent(equipment)}&allow_reimport=${allowReimport}`);

      if (onProgress) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const percent = Math.round((event.loaded / event.total) * 100);
            onProgress(percent, event.loaded, event.total);
          }
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            reject(new Error('Invalid JSON response'));
          }
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            reject(new Error(err.detail || err.message || `Upload failed (HTTP ${xhr.status})`));
          } catch {
            reject(new Error(`Upload failed (HTTP ${xhr.status})`));
          }
        }
      };

      xhr.onerror = () => reject(new Error('Network error during file upload'));
      xhr.send(formData);
    });
  },
  uploadJunoFilesMulti: (
    files: File[],
    equipment: string = 'AUTO',
    onProgress?: (percent: number, loaded: number, total: number) => void,
    allowReimport: boolean = false
  ): Promise<{
    status: 'SUCCESS' | 'PARTIAL' | 'DUPLICATES_ONLY' | 'ERROR';
    total_files: number;
    successful: number;
    duplicates: number;
    failed: number;
    total_valid_rows: number;
    message: string;
    asset_breakdown?: Record<string, any>;
    file_results: Array<{
      filename: string;
      original_filename?: string;
      status: 'SUCCESS' | 'DUPLICATE_REJECTED' | 'ERROR';
      equipment?: string;
      equipment_label?: string;
      asset_code?: string;
      plaza_id?: string;
      records_count?: number;
      valid_count?: number;
      exception_count?: number;
      cloud_injected?: boolean;
      sha256?: string;
      batch_id?: string;
      asset_breakdown?: Record<string, any>;
      message?: string;
    }>;
  }> => {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      for (const f of files) {
        formData.append('files', f);
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${getApiBase()}/juno/upload-multi?equipment=${encodeURIComponent(equipment)}&allow_reimport=${allowReimport}`);

      if (onProgress) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const percent = Math.round((event.loaded / event.total) * 100);
            onProgress(percent, event.loaded, event.total);
          }
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            reject(new Error('Invalid JSON response'));
          }
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            reject(new Error(err.detail || err.message || `Upload failed (HTTP ${xhr.status})`));
          } catch {
            reject(new Error(`Upload failed (HTTP ${xhr.status})`));
          }
        }
      };

      xhr.onerror = () => reject(new Error('Network error during multi-file upload'));
      xhr.send(formData);
    });
  },

  // Bills Reconciliation Stream (Real-time per-bill extraction progress)
  uploadBillsStream: async (
    files: File[],
    onItemProgress: (current: number, total: number, file: string, candidate: any) => void
  ): Promise<{
    processed: number;
    verified: number;
    review: number;
    duplicates_rejected: number;
    failed: number;
    candidates: any[];
  }> => {
    const formData = new FormData();
    for (const f of files) {
      formData.append('files', f);
    }

    const response = await fetch(`${getApiBase()}/bills/upload-stream`, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      let msg = `Upload failed with status ${response.status}`;
      try {
        const err = await response.json();
        msg = err.detail || msg;
      } catch {}
      throw new Error(msg);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('Streaming response not available.');
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let finalSummary: any = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'item_progress') {
            onItemProgress(ev.current, ev.total, ev.file, ev.candidate);
          } else if (ev.type === 'complete') {
            finalSummary = ev;
          }
        } catch {
          // Ignore partial chunk parsing
        }
      }
    }

    return (
      finalSummary || {
        processed: 0,
        verified: 0,
        review: 0,
        duplicates_rejected: 0,
        failed: 0,
        candidates: [],
      }
    );
  },

  // Bills Reconciliation
  uploadBills: (
    files: File[],
    onProgress?: (percent: number, loaded: number, total: number) => void
  ): Promise<{
    processed: number;
    verified: number;
    review: number;
    duplicates_rejected: number;
    failed: number;
    candidates: any[];
  }> => {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      for (const f of files) {
        formData.append('files', f);
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${getApiBase()}/bills/upload`);

      if (onProgress) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const percent = Math.round((event.loaded / event.total) * 100);
            onProgress(percent, event.loaded, event.total);
          }
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            reject(new Error('Invalid JSON response from server'));
          }
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            reject(new Error(err.detail || `Upload failed with HTTP ${xhr.status}`));
          } catch {
            reject(new Error(`Upload failed with HTTP ${xhr.status}`));
          }
        }
      };

      xhr.onerror = () => reject(new Error('Network error during bill upload'));
      xhr.send(formData);
    });
  },
  getOfficialRegister: async (plaza = 'ALL', month = 'ALL', type = 'ALL') => {
    const params = new URLSearchParams({ toll_plaza: plaza, bill_month: month, bill_type: type });
    const res = await fetch(`${getApiBase()}/bills/register?${params}`);
    return await res.json();
  },
  getReviewQueue: async () => {
    const res = await fetch(`${getApiBase()}/bills/review-queue`);
    return await res.json();
  },
  postReviewCandidate: async (candidateId: string, corrections = {}) => {
    const res = await fetch(`${getApiBase()}/bills/review-queue/${candidateId}/verify-and-post`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corrections }),
    });
    return await res.json();
  },
  deleteReviewCandidate: async (candidateId: string) => {
    const res = await fetch(`${getApiBase()}/bills/review-queue/${candidateId}/delete`, {
      method: 'POST',
    });
    return await res.json();
  },
  voidBill: async (billNumber: string, reason = 'Voided by operator') => {
    const res = await fetch(`${getApiBase()}/bills/register/${encodeURIComponent(billNumber)}/void?reason=${encodeURIComponent(reason)}`, {
      method: 'POST',
    });
    return await res.json();
  },
  getReceipts: async () => {
    const res = await fetch(`${getApiBase()}/bills/receipts`);
    return await res.json();
  },
  allocateReceipt: async (payload: { receipt_no: string; bill_number: string; allocation_amount: number; notes?: string }) => {
    const res = await fetch(`${getApiBase()}/bills/receipts/allocate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  },

  // Consumers
  getConsumers: async (plaza = 'ALL', type = 'ALL') => {
    const params = new URLSearchParams({ plaza, bill_type: type });
    const res = await fetch(`${getApiBase()}/consumers/?${params}`);
    return await res.json();
  },

  // Reports
  getReportsSummary: async () => {
    const res = await fetch(`${getApiBase()}/reports/summary`);
    return await res.json();
  },
  exportCustomReport: async (payload: {
    format: 'xlsx' | 'csv';
    title: string;
    columns: string[];
    labels: Record<string, string>;
    rows: any[];
  }) => {
    const res = await fetch(`${getApiBase()}/reports/custom-export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to export custom report');
    }
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SRTPL_${payload.title.replace(/\s+/g, '_')}.${payload.format}`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },
  get downloadBillsExcelUrl() {
    return `${getApiBase()}/reports/download-bills-excel`;
  },
  get downloadBillsCsvUrl() {
    return `${getApiBase()}/reports/download-bills-csv`;
  },
  get downloadConsumersExcelUrl() {
    return `${getApiBase()}/reports/download-consumers-excel`;
  },
  get downloadReceiptsExcelUrl() {
    return `${getApiBase()}/reports/download-receipts-excel`;
  },
  get downloadReceiptsCsvUrl() {
    return `${getApiBase()}/reports/download-receipts-csv`;
  },
  get downloadMergedReconciliationExcelUrl() {
    return `${getApiBase()}/reports/download-merged-reconciliation-excel`;
  },
  get downloadMergedReconciliationCsvUrl() {
    return `${getApiBase()}/reports/download-merged-reconciliation-csv`;
  },
  getMergedReconciliation: async (): Promise<{ records: any[] }> => {
    const res = await fetch(`${getApiBase()}/reports/merged-reconciliation`);
    if (!res.ok) throw new Error('Failed to fetch merged reconciliation');
    return res.json();
  },
  get downloadMonthWiseExcelUrl() {
    return `${getApiBase()}/reports/download-month-wise-excel`;
  },
  get downloadMonthWiseCsvUrl() {
    return `${getApiBase()}/reports/download-month-wise-csv`;
  },
  getMonthWiseClearance: async (): Promise<{ summary: any[] }> => {
    const res = await fetch(`${getApiBase()}/reports/month-wise-clearance`);
    if (!res.ok) throw new Error('Failed to fetch month-wise clearance');
    return res.json();
  },
  getUnbilledConsumers: async (month: string): Promise<{ unbilled: any[] }> => {
    const res = await fetch(`${getApiBase()}/reports/unbilled-consumers/${encodeURIComponent(month)}`);
    if (!res.ok) throw new Error('Failed to fetch unbilled consumers');
    return res.json();
  },

  // --- SRTPL Energy Bills & Receipts Analytics + Full CRUD APIs ---
  getBillAnalytics: async (filters?: {
    toll_plaza?: string;
    bill_type?: string;
    bill_month?: string;
    consumer_scope?: string;
    payment_status?: string;
  }) => {
    const params = new URLSearchParams({
      toll_plaza: filters?.toll_plaza || 'ALL',
      bill_type: filters?.bill_type || 'ALL',
      bill_month: filters?.bill_month || 'ALL',
      consumer_scope: filters?.consumer_scope || 'ALL',
      payment_status: filters?.payment_status || 'ALL',
    });
    const res = await fetch(`${getApiBase()}/bills/analytics?${params}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Failed to load analytics (HTTP ${res.status})`);
    }
    return await res.json();
  },

  getBillByNumber: async (billNumber: string) => {
    const res = await fetch(`${getApiBase()}/bills/register/${encodeURIComponent(billNumber)}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Failed to fetch bill #${billNumber}`);
    }
    return await res.json();
  },

  createBill: async (payload: Record<string, any>) => {
    const res = await fetch(`${getApiBase()}/bills/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to create bill');
    }
    return await res.json();
  },

  updateBill: async (billNumber: string, payload: Record<string, any>) => {
    const res = await fetch(`${getApiBase()}/bills/register/${encodeURIComponent(billNumber)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to update bill');
    }
    return await res.json();
  },

  deleteBill: async (billNumber: string) => {
    const res = await fetch(`${getApiBase()}/bills/register/${encodeURIComponent(billNumber)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to delete bill');
    }
    return await res.json();
  },

  bulkDeleteBills: async (billNumbers: string[], reason = 'Bulk deleted from CRUD Manager') => {
    const res = await fetch(`${getApiBase()}/bills/register/bulk-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bill_numbers: billNumbers, reason }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed bulk delete');
    }
    return await res.json();
  },

  createReceipt: async (payload: Record<string, any>) => {
    const res = await fetch(`${getApiBase()}/bills/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to create receipt');
    }
    return await res.json();
  },

  updateReceipt: async (receiptNo: string, payload: Record<string, any>) => {
    const res = await fetch(`${getApiBase()}/bills/receipts/${encodeURIComponent(receiptNo)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to update receipt');
    }
    return await res.json();
  },

  deleteReceipt: async (receiptNo: string) => {
    const res = await fetch(`${getApiBase()}/bills/receipts/${encodeURIComponent(receiptNo)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to delete receipt');
    }
    return await res.json();
  },

  getAllocations: async () => {
    const res = await fetch(`${getApiBase()}/bills/allocations`);
    if (!res.ok) throw new Error('Failed to load allocations');
    return await res.json();
  },

  deleteAllocation: async (allocationId: string) => {
    const res = await fetch(`${getApiBase()}/bills/allocations/${encodeURIComponent(allocationId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error('Failed to delete allocation');
    return await res.json();
  },

  createConsumer: async (payload: Record<string, any>) => {
    const res = await fetch(`${getApiBase()}/consumers/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to create consumer account');
    }
    return await res.json();
  },

  updateConsumer: async (consumerAccountNo: string, payload: Record<string, any>) => {
    const res = await fetch(`${getApiBase()}/consumers/${encodeURIComponent(consumerAccountNo)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to update consumer account');
    }
    return await res.json();
  },

  deleteConsumer: async (consumerAccountNo: string) => {
    const res = await fetch(`${getApiBase()}/consumers/${encodeURIComponent(consumerAccountNo)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to delete consumer account');
    }
    return await res.json();
  },

  getBudgets: async () => {
    const res = await fetch(`${getApiBase()}/bills/budgets`);
    if (!res.ok) throw new Error('Failed to load budgets');
    return await res.json();
  },

  upsertBudget: async (payload: {
    financial_year: string;
    bill_month: string;
    toll_plaza_id: string;
    bill_type: string;
    budget_amount: number;
  }) => {
    const res = await fetch(`${getApiBase()}/bills/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to save budget');
    }
    return await res.json();
  },

  deleteBudget: async (budgetId: string) => {
    const res = await fetch(`${getApiBase()}/bills/budgets/${encodeURIComponent(budgetId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error('Failed to delete budget');
    return await res.json();
  },

  getBillAuditLog: async (limit = 100) => {
    const res = await fetch(`${getApiBase()}/bills/audit-log?limit=${limit}`);
    if (!res.ok) throw new Error('Failed to load audit log');
    return await res.json();
  },

  getRejectedBucket: async () => {
    const res = await fetch(`${getApiBase()}/bills/rejected-bucket`);
    if (!res.ok) throw new Error('Failed to load rejected bucket');
    return await res.json();
  },

  rejectReviewCandidate: async (candidateId: string, reason = 'Operator rejected') => {
    const res = await fetch(`${getApiBase()}/bills/review-queue/${encodeURIComponent(candidateId)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) throw new Error('Failed to reject candidate');
    return await res.json();
  },

  restoreRejectedCandidate: async (rejectionId: string) => {
    const res = await fetch(`${getApiBase()}/bills/rejected-bucket/${encodeURIComponent(rejectionId)}/restore`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error('Failed to restore candidate');
    return await res.json();
  },

  purgeRejectedCandidate: async (rejectionId: string) => {
    const res = await fetch(`${getApiBase()}/bills/rejected-bucket/${encodeURIComponent(rejectionId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error('Failed to delete rejected candidate');
    return await res.json();
  },
};
