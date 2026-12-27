import type {
  Consumer60AuditResponse,
  ManualEntryLookupsResponse,
  NonMasterDeleteItem,
  RegularIrregularAuditResponse,
} from './types';

const isValidHttpUrl = (raw: string): boolean => {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const normalizeApiUrl = (raw: string): string => {
  const trimmed = raw.trim();
  if (!isValidHttpUrl(trimmed)) {
    throw new Error('Invalid API URL: only http:// and https:// URLs are permitted.');
  }
  const clean = trimmed.replace(/\/+$/, '').replace(/\/api$/, '');
  return `${clean}/api`;
};

export const getApiBase = (): string => {
  if (typeof window !== 'undefined') {
    const override = localStorage.getItem('SRTPL_API_URL');
    if (override && override.trim() && isValidHttpUrl(override)) {
      return normalizeApiUrl(override);
    }
  }
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl && envUrl.trim() && isValidHttpUrl(envUrl)) {
    return normalizeApiUrl(envUrl);
  }
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return 'https://srtpl-energy-backend.onrender.com/api';
  }
  return 'http://localhost:8000/api';
};

// ---------------------------------------------------------------------------
// HTTP client helpers: GET cache + in-flight dedupe + retry + cancellation,
// and Idempotency-Key protected mutations.
// ---------------------------------------------------------------------------

const GET_CACHE_TTL_MS = 15_000;
const GET_RETRIES = 2;
const MUTATION_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 250;

interface CacheEntry {
  data: any;
  expiresAt: number;
}

const getCache = new Map<string, CacheEntry>();
const inFlightGets = new Map<string, Promise<any>>();
let cacheEpoch = 0;

export const clearApiCache = (): void => {
  cacheEpoch += 1;
  getCache.clear();
  inFlightGets.clear();
};

const delay = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

const createIdempotencyKey = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `srtpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};

const isRetryableStatus = (status: number): boolean => status >= 500 || status === 429 || status === 408;

const formatErrorPayload = (body: any): string | null => {
  if (!body) return null;
  if (typeof body.detail === 'string') return body.detail;
  if (Array.isArray(body.detail) && body.detail.length > 0) {
    return body.detail
      .map((d: any) => {
        const loc = Array.isArray(d?.loc) ? d.loc.slice(1).join('.') : '';
        const msg = d?.msg || JSON.stringify(d);
        return loc ? `${loc}: ${msg}` : String(msg);
      })
      .join('; ');
  }
  if (typeof body.message === 'string') return body.message;
  return null;
};

const extractErrorDetail = async (res: Response): Promise<string | null> => {
  try {
    const body = await res.json();
    return formatErrorPayload(body);
  } catch {
    // Response body is not JSON
  }
  return null;
};

const fetchGetJson = async <T = any>(
  url: string,
  opts: { signal?: AbortSignal; bypassCache?: boolean; ttlMs?: number; retries?: number } = {}
): Promise<T> => {
  const now = Date.now();
  if (!opts.bypassCache) {
    const hit = getCache.get(url);
    if (hit && hit.expiresAt > now) {
      return hit.data as T;
    }
  }

  if (!opts.signal && !opts.bypassCache) {
    const pending = inFlightGets.get(url);
    if (pending) return pending as Promise<T>;
  }

  const requestEpoch = cacheEpoch;
  const run = async (): Promise<T> => {
    const retries = opts.retries ?? GET_RETRIES;
    let attempt = 0;
    for (;;) {
      if (opts.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      try {
        const res = await fetch(url, {
          signal: opts.signal,
          headers: { Accept: 'application/json' },
          cache: opts.bypassCache || requestEpoch > 0 ? 'no-store' : 'default',
        });
        if (!res.ok) {
          const detail = await extractErrorDetail(res);
          const err = new Error(detail || `Request failed (HTTP ${res.status})`) as Error & {
            status?: number;
            retryable?: boolean;
          };
          err.status = res.status;
          err.retryable = isRetryableStatus(res.status);
          throw err;
        }
        const data = (await res.json()) as T;
        if (requestEpoch === cacheEpoch) {
          getCache.set(url, { data, expiresAt: Date.now() + (opts.ttlMs ?? GET_CACHE_TTL_MS) });
        }
        return data;
      } catch (e: any) {
        if (e?.name === 'AbortError' || opts.signal?.aborted) throw e;
        const status = Number(e?.status) || 0;
        const retryable = e?.retryable === true || status === 0 || isRetryableStatus(status);
        if (retryable && attempt < retries) {
          attempt += 1;
          await delay(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), opts.signal);
          continue;
        }
        throw e;
      }
    }
  };

  const promise = run();
  if (!opts.signal && !opts.bypassCache) {
    inFlightGets.set(url, promise);
    promise
      .finally(() => {
        if (inFlightGets.get(url) === promise) inFlightGets.delete(url);
      })
      .catch(() => undefined);
  }
  return promise;
};

const mutateJson = async <T = any>(
  url: string,
  init: {
    method: 'POST' | 'PUT' | 'DELETE';
    body?: BodyInit;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    retries?: number;
  }
): Promise<T> => {
  const idempotencyKey = createIdempotencyKey();
  const retries = init.retries ?? MUTATION_RETRIES;
  let attempt = 0;

  for (;;) {
    if (init.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const res = await fetch(url, {
        method: init.method,
        headers: {
          Accept: 'application/json',
          'Idempotency-Key': idempotencyKey,
          ...(init.headers || {}),
        },
        body: init.body,
        signal: init.signal,
      });
      const payload = (await res.json().catch(() => ({}))) as any;
      if (!res.ok) {
        const errMsg = formatErrorPayload(payload) || `Request failed (HTTP ${res.status})`;
        const err = new Error(errMsg) as Error & {
          status?: number;
          retryable?: boolean;
        };
        err.status = res.status;
        err.retryable = isRetryableStatus(res.status);
        throw err;
      }
      clearApiCache();
      return payload as T;
    } catch (e: any) {
      if (e?.name === 'AbortError' || init.signal?.aborted) throw e;
      const status = Number(e?.status) || 0;
      const retryable = e?.retryable === true || status === 0 || isRetryableStatus(status);
      if (retryable && attempt < retries) {
        attempt += 1;
        await delay(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), init.signal);
        continue;
      }
      throw e;
    }
  }
};

const buildUrl = (path: string, params?: Record<string, string | number | boolean | undefined>): string => {
  const base = `${getApiBase()}${path}`;
  if (!params) return base;
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      search.set(key, String(value));
    }
  });
  const qs = search.toString();
  return qs ? `${base}?${qs}` : base;
};

const jsonBody = (payload: unknown): { headers: Record<string, string>; body: string } => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});

export const api = {
  getApiBase,
  clearCache: clearApiCache,
  setApiBase: (url: string) => {
    if (typeof window !== 'undefined') {
      const clean = url.trim();
      if (!clean) {
        localStorage.removeItem('SRTPL_API_URL');
      } else if (isValidHttpUrl(clean)) {
        localStorage.setItem('SRTPL_API_URL', clean);
      } else {
        throw new Error('Invalid backend URL: must start with http:// or https://');
      }
      clearApiCache();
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
  getDashboard: (plaza = 'ALL', month = 'ALL', type = 'ALL') =>
    fetchGetJson(buildUrl('/dashboard/summary', { toll_plaza: plaza, bill_month: month, bill_type: type })),

  // Readings
  getReadings: (assetType: string) => fetchGetJson(buildUrl(`/readings/${assetType}`)),
  addReading: (assetType: string, payload: { meter_code: string; plaza: string; reading_value: number; notes?: string }) =>
    mutateJson(buildUrl(`/readings/${assetType}`), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  // Validation
  getValidation: () => fetchGetJson(buildUrl('/validation/summary')),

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
      headers: { 'Idempotency-Key': createIdempotencyKey() },
      body: formData,
    });

    if (!response.ok) {
      let msg = `Upload failed with status ${response.status}`;
      try {
        const err = await response.json();
        msg = err.detail || msg;
      } catch {
        // Ignore non-JSON error body
      }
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

    clearApiCache();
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
      xhr.setRequestHeader('Idempotency-Key', createIdempotencyKey());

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
            clearApiCache();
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
  getOfficialRegister: (plaza = 'ALL', month = 'ALL', type = 'ALL') =>
    fetchGetJson(buildUrl('/bills/register', { toll_plaza: plaza, bill_month: month, bill_type: type })),
  getReviewQueue: () => fetchGetJson(buildUrl('/bills/review-queue')),
  updateReviewCandidate: (candidateId: string, corrections: Record<string, any>) =>
    mutateJson(buildUrl(`/bills/review-queue/${encodeURIComponent(candidateId)}`), {
      method: 'PUT',
      ...jsonBody({ corrections }),
    }),
  postReviewCandidate: (candidateId: string, corrections: Record<string, any> = {}) =>
    mutateJson(buildUrl(`/bills/review-queue/${encodeURIComponent(candidateId)}/verify-and-post`), {
      method: 'POST',
      ...jsonBody({ corrections }),
    }),
  deleteReviewCandidate: (candidateId: string) =>
    mutateJson(buildUrl(`/bills/review-queue/${encodeURIComponent(candidateId)}/delete`), { method: 'POST' }),
  voidBill: (billNumber: string, reason = 'Voided by operator') =>
    mutateJson(buildUrl(`/bills/register/${encodeURIComponent(billNumber)}/void`, { reason }), { method: 'POST' }),
  getReceipts: () => fetchGetJson(buildUrl('/bills/receipts')),
  allocateReceipt: (payload: { receipt_no: string; bill_number: string; allocation_amount: number; notes?: string }) =>
    mutateJson(buildUrl('/bills/receipts/allocate'), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  // Consumers
  getConsumers: (plaza = 'ALL', type = 'ALL') =>
    fetchGetJson(buildUrl('/consumers/', { plaza, bill_type: type })),

  // Reports
  getReportsSummary: () => fetchGetJson(buildUrl('/reports/summary')),
  exportCustomReport: async (payload: {
    format: 'xlsx' | 'csv';
    title: string;
    columns: string[];
    labels: Record<string, string>;
    rows: any[];
  }) => {
    const res = await fetch(`${getApiBase()}/reports/custom-export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': createIdempotencyKey(),
      },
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
    const res = await fetchGetJson(buildUrl('/reports/merged-reconciliation'));
    return res;
  },
  get downloadMonthWiseExcelUrl() {
    return `${getApiBase()}/reports/download-month-wise-excel`;
  },
  get downloadMonthWiseCsvUrl() {
    return `${getApiBase()}/reports/download-month-wise-csv`;
  },
  getMonthWiseClearance: async (): Promise<{ summary: any[] }> => {
    const res = await fetchGetJson(buildUrl('/reports/month-wise-clearance'));
    return res;
  },
  getUnbilledConsumers: async (month: string): Promise<{ unbilled: any[] }> => {
    const res = await fetchGetJson(buildUrl(`/reports/unbilled-consumers/${encodeURIComponent(month)}`));
    return res;
  },
  getBilledUnpaidConsumers: async (filters?: {
    bill_month?: string;
    toll_plaza?: string;
    bill_type?: string;
    include_partial?: boolean;
  }): Promise<{ count: number; items: any[] }> => {
    const res = await fetchGetJson(
      buildUrl('/reports/billed-unpaid-consumers', {
        bill_month: filters?.bill_month || 'ALL',
        toll_plaza: filters?.toll_plaza || 'ALL',
        bill_type: filters?.bill_type || 'ALL',
        include_partial: Boolean(filters?.include_partial),
      })
    );
    return res;
  },
  downloadBilledUnpaidUrl: (
    billMonth = 'ALL',
    tollPlaza = 'ALL',
    billType = 'ALL',
    includePartial = false,
    format: 'xlsx' | 'csv' = 'xlsx'
  ) =>
    buildUrl('/reports/billed-unpaid-consumers', {
      bill_month: billMonth,
      toll_plaza: tollPlaza,
      bill_type: billType,
      include_partial: includePartial,
      format,
    }),
  getUnpostedArchive: (limit = 200) => fetchGetJson(buildUrl('/bills/unposted-archive', { limit })),

  // --- 60 Authoritative Consumers Audit + Non-60 DB Cleanup ---
  getConsumer60Audit: async (filters?: {
    bill_month?: string;
    toll_plaza?: string;
    bill_type?: string;
    include_partial?: boolean;
    search?: string;
  }): Promise<Consumer60AuditResponse> => {
    const url = buildUrl('/reports/consumer-60-audit', {
      bill_month: filters?.bill_month || 'ALL',
      toll_plaza: filters?.toll_plaza || 'ALL',
      bill_type: filters?.bill_type || 'ALL',
      include_partial: Boolean(filters?.include_partial),
      search: filters?.search?.trim() || undefined,
    });
    return fetchGetJson(url);
  },
  downloadConsumer60AuditExcelUrl: (
    billMonth = 'ALL',
    tollPlaza = 'ALL',
    billType = 'ALL',
    includePartial = false,
    search = '',
    section: 'all' | 'month-summary' | 'billed-unpaid' | 'gen-pending' | 'billed-paid' | 'matrix-60' | 'non-master' = 'all'
  ) =>
    buildUrl('/reports/consumer-60-audit-excel', {
      bill_month: billMonth || 'ALL',
      toll_plaza: tollPlaza || 'ALL',
      bill_type: billType || 'ALL',
      include_partial: Boolean(includePartial),
      search: search.trim() || undefined,
      section,
    }),
  deleteNonMasterRecord: async (
    payload: NonMasterDeleteItem & { reason?: string; actor?: string }
  ) =>
    mutateJson(buildUrl('/reports/non-master-records/delete'), {
      method: 'POST',
      ...jsonBody(payload),
    }),
  bulkDeleteNonMasterRecords: async (payload: {
    records: NonMasterDeleteItem[];
    reason?: string;
    actor?: string;
  }) =>
    mutateJson(buildUrl('/reports/non-master-records/bulk-delete'), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  // --- Regular (52) vs Irregular / Less-Important (8) Whole-Month Audit ---
  getRegularIrregularAudit: async (
    filters?: {
      bill_month?: string;
      toll_plaza?: string;
      bill_type?: string;
      regularity?: string;
      include_partial?: boolean;
      search?: string;
    },
    forceRefresh = false
  ): Promise<RegularIrregularAuditResponse> => {
    const url = buildUrl('/reports/regular-irregular-audit', {
      bill_month: filters?.bill_month || 'ALL',
      toll_plaza: filters?.toll_plaza || 'ALL',
      bill_type: filters?.bill_type || 'ALL',
      regularity: filters?.regularity || 'ALL',
      include_partial: Boolean(filters?.include_partial),
      search: filters?.search?.trim() || undefined,
    });
    return fetchGetJson(url, {
      bypassCache: forceRefresh,
      ttlMs: forceRefresh ? 0 : GET_CACHE_TTL_MS,
    });
  },
  downloadRegularIrregularAuditExcelUrl: (
    billMonth = 'ALL',
    tollPlaza = 'ALL',
    billType = 'ALL',
    regularity = 'ALL',
    includePartial = false,
    search = '',
    section:
      | 'all'
      | 'month-status'
      | 'regular-pay-pending'
      | 'regular-gen-pending'
      | 'irregular'
      | 'month-grid'
      | 'classification' = 'all'
  ) =>
    buildUrl('/reports/regular-irregular-audit-excel', {
      bill_month: billMonth || 'ALL',
      toll_plaza: tollPlaza || 'ALL',
      bill_type: billType || 'ALL',
      regularity: regularity || 'ALL',
      include_partial: Boolean(includePartial),
      search: search.trim() || undefined,
      section,
    }),
  classifyConsumerRegularity: async (payload: {
    consumer_account_no: string;
    billing_regularity: 'REGULAR' | 'IRREGULAR';
    regularity_reason?: string;
    actor?: string;
  }) =>
    mutateJson(buildUrl('/reports/regular-irregular-audit/classify'), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  // --- SRTPL Energy Bills & Receipts Analytics + Full CRUD APIs ---
  getBillAnalytics: async (
    filters?: {
      toll_plaza?: string;
      bill_type?: string;
      bill_month?: string;
      consumer_scope?: string;
      payment_status?: string;
      refresh?: boolean;
    },
    signal?: AbortSignal
  ) => {
    const params: Record<string, string | boolean> = {
      toll_plaza: filters?.toll_plaza || 'ALL',
      bill_type: filters?.bill_type || 'ALL',
      bill_month: filters?.bill_month || 'ALL',
      consumer_scope: filters?.consumer_scope || 'ALL',
      payment_status: filters?.payment_status || 'ALL',
    };
    if (filters?.refresh) {
      params.refresh = true;
    }
    return fetchGetJson(buildUrl('/bills/analytics', params), {
      signal,
      bypassCache: Boolean(filters?.refresh),
      ttlMs: filters?.refresh ? 0 : GET_CACHE_TTL_MS,
    });
  },

  getBillByNumber: (billNumber: string) =>
    fetchGetJson(buildUrl(`/bills/register/${encodeURIComponent(billNumber)}`)),

  getReceiptByNumber: (receiptNo: string) =>
    fetchGetJson(buildUrl(`/bills/receipts/${encodeURIComponent(receiptNo)}`)),

  getManualEntryLookups: (forceRefresh = false): Promise<ManualEntryLookupsResponse> =>
    fetchGetJson(buildUrl('/bills/manual-entry/lookups'), {
      bypassCache: forceRefresh,
      ttlMs: forceRefresh ? 0 : GET_CACHE_TTL_MS,
    }),

  holdManualEntry: (payload: Record<string, any>) =>
    mutateJson(buildUrl('/bills/manual-entry/hold'), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  createBill: (payload: Record<string, any>) =>
    mutateJson(buildUrl('/bills/register'), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  updateBill: (billNumber: string, payload: Record<string, any>) =>
    mutateJson(buildUrl(`/bills/register/${encodeURIComponent(billNumber)}`), {
      method: 'PUT',
      ...jsonBody(payload),
    }),

  deleteBill: (billNumber: string) =>
    mutateJson(buildUrl(`/bills/register/${encodeURIComponent(billNumber)}`), { method: 'DELETE' }),

  bulkDeleteBills: (billNumbers: string[], reason = 'Bulk deleted from CRUD Manager') =>
    mutateJson(buildUrl('/bills/register/bulk-delete'), {
      method: 'POST',
      ...jsonBody({ bill_numbers: billNumbers, reason }),
    }),

  createReceipt: (payload: Record<string, any>) =>
    mutateJson(buildUrl('/bills/receipts'), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  updateReceipt: (receiptNo: string, payload: Record<string, any>) =>
    mutateJson(buildUrl(`/bills/receipts/${encodeURIComponent(receiptNo)}`), {
      method: 'PUT',
      ...jsonBody(payload),
    }),

  deleteReceipt: (receiptNo: string) =>
    mutateJson(buildUrl(`/bills/receipts/${encodeURIComponent(receiptNo)}`), { method: 'DELETE' }),

  getAllocations: () => fetchGetJson(buildUrl('/bills/allocations')),

  deleteAllocation: (allocationId: string) =>
    mutateJson(buildUrl(`/bills/allocations/${encodeURIComponent(allocationId)}`), { method: 'DELETE' }),

  createConsumer: (payload: Record<string, any>) =>
    mutateJson(buildUrl('/consumers/'), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  updateConsumer: (consumerAccountNo: string, payload: Record<string, any>) =>
    mutateJson(buildUrl(`/consumers/${encodeURIComponent(consumerAccountNo)}`), {
      method: 'PUT',
      ...jsonBody(payload),
    }),

  deleteConsumer: (consumerAccountNo: string) =>
    mutateJson(buildUrl(`/consumers/${encodeURIComponent(consumerAccountNo)}`), { method: 'DELETE' }),

  getBudgets: () => fetchGetJson(buildUrl('/bills/budgets')),

  upsertBudget: (payload: {
    financial_year: string;
    bill_month: string;
    toll_plaza_id: string;
    bill_type: string;
    budget_amount: number;
  }) =>
    mutateJson(buildUrl('/bills/budgets'), {
      method: 'POST',
      ...jsonBody(payload),
    }),

  deleteBudget: (budgetId: string) =>
    mutateJson(buildUrl(`/bills/budgets/${encodeURIComponent(budgetId)}`), { method: 'DELETE' }),

  getBillAuditLog: (limit = 100) => fetchGetJson(buildUrl('/bills/audit-log', { limit })),

  getRejectedBucket: () => fetchGetJson(buildUrl('/bills/rejected-bucket')),

  rejectReviewCandidate: (candidateId: string, reason = 'Operator rejected') =>
    mutateJson(buildUrl(`/bills/review-queue/${encodeURIComponent(candidateId)}/reject`), {
      method: 'POST',
      ...jsonBody({ reason }),
    }),

  restoreRejectedCandidate: (rejectionId: string) =>
    mutateJson(buildUrl(`/bills/rejected-bucket/${encodeURIComponent(rejectionId)}/restore`), { method: 'POST' }),

  purgeRejectedCandidate: (rejectionId: string) =>
    mutateJson(buildUrl(`/bills/rejected-bucket/${encodeURIComponent(rejectionId)}`), { method: 'DELETE' }),
};
