-- Migration: Upgrade Hold/Review & Rejected/Deleted Permanent Archive + Consumer-Wise Billed-Pending View
-- Applies to public.bill_review_queue, public.bill_rejected_bucket,
-- public.unposted_extraction_archive, and public.vw_month_billed_payment_pending_consumer_wise.

ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS item_kind VARCHAR(16) NOT NULL DEFAULT 'BILL';
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS receipt_no VARCHAR(64);
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS consumer_name VARCHAR(256);
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS payment_type VARCHAR(32);
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS collections_date VARCHAR(32);
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS transaction_id VARCHAR(64);
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS category VARCHAR(128);
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS is_edited BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS edited_by VARCHAR(128);
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
ALTER TABLE public.bill_review_queue ADD COLUMN IF NOT EXISTS edit_notes TEXT;

CREATE INDEX IF NOT EXISTS idx_bill_review_queue_status_kind
    ON public.bill_review_queue (status, item_kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bill_review_queue_month
    ON public.bill_review_queue (bill_month);

ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS item_kind VARCHAR(16) NOT NULL DEFAULT 'BILL';
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS receipt_no VARCHAR(64);
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS consumer_name VARCHAR(256);
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS payment_type VARCHAR(32);
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS collections_date VARCHAR(32);
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS transaction_id VARCHAR(64);
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS category VARCHAR(128);
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS disposition_action VARCHAR(24) NOT NULL DEFAULT 'REJECTED';
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(128);
ALTER TABLE public.bill_rejected_bucket ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_bill_rejected_bucket_action_at
    ON public.bill_rejected_bucket (disposition_action, rejected_at DESC);

ALTER TABLE public.bill_rejected_bucket ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public access to bill_rejected_bucket" ON public.bill_rejected_bucket;
CREATE POLICY "Public access to bill_rejected_bucket"
    ON public.bill_rejected_bucket
    FOR ALL
    USING (true)
    WITH CHECK (true);

GRANT ALL ON TABLE public.bill_review_queue TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.bill_rejected_bucket TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.unposted_extraction_archive (
    archive_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    candidate_id VARCHAR(64),
    item_kind VARCHAR(16) NOT NULL DEFAULT 'BILL',
    bill_number VARCHAR(64),
    receipt_no VARCHAR(64),
    consumer_account_no VARCHAR(64),
    toll_plaza_id VARCHAR(16),
    bill_type VARCHAR(32),
    bill_month VARCHAR(32),
    amount NUMERIC(14, 2) DEFAULT 0.0,
    units NUMERIC(14, 2) DEFAULT 0.0,
    hold_reason_code VARCHAR(64),
    disposition_status VARCHAR(24) NOT NULL DEFAULT 'HELD',
    disposition_reason TEXT,
    actor VARCHAR(128) DEFAULT 'Admin',
    source_filename VARCHAR(256),
    raw_payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_unposted_extraction_archive_status_at
    ON public.unposted_extraction_archive (disposition_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_unposted_extraction_archive_kind_month
    ON public.unposted_extraction_archive (item_kind, bill_month);

ALTER TABLE public.unposted_extraction_archive ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public access to unposted_extraction_archive" ON public.unposted_extraction_archive;
CREATE POLICY "Public access to unposted_extraction_archive"
    ON public.unposted_extraction_archive
    FOR ALL
    USING (true)
    WITH CHECK (true);

GRANT ALL ON TABLE public.unposted_extraction_archive TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_norm_bill_month(raw_val TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    s TEXT;
    m TEXT[];
    mon_txt TEXT;
    mon_num TEXT;
BEGIN
    IF raw_val IS NULL THEN
        RETURN '';
    END IF;
    s := pg_catalog.btrim(raw_val);
    IF s = '' THEN
        RETURN '';
    END IF;

    m := pg_catalog.regexp_match(s, '^(\d{1,2})/(\d{4})$');
    IF m IS NOT NULL THEN
        RETURN pg_catalog.lpad(m[1], 2, '0') || '/' || m[2];
    END IF;

    m := pg_catalog.regexp_match(s, '^(\d{4})[-/](\d{1,2})');
    IF m IS NOT NULL THEN
        RETURN pg_catalog.lpad(m[2], 2, '0') || '/' || m[1];
    END IF;

    m := pg_catalog.regexp_match(s, '^(\d{1,2})-(\d{4})$');
    IF m IS NOT NULL THEN
        RETURN pg_catalog.lpad(m[1], 2, '0') || '/' || m[2];
    END IF;

    m := pg_catalog.regexp_match(s, '([A-Za-z]+)[^0-9]*(\d{4})');
    IF m IS NOT NULL THEN
        mon_txt := pg_catalog.lower(m[1]);
        mon_num := CASE
            WHEN mon_txt LIKE 'jan%' THEN '01'
            WHEN mon_txt LIKE 'feb%' THEN '02'
            WHEN mon_txt LIKE 'mar%' THEN '03'
            WHEN mon_txt LIKE 'apr%' THEN '04'
            WHEN mon_txt LIKE 'may%' THEN '05'
            WHEN mon_txt LIKE 'jun%' THEN '06'
            WHEN mon_txt LIKE 'jul%' THEN '07'
            WHEN mon_txt LIKE 'aug%' THEN '08'
            WHEN mon_txt LIKE 'sep%' THEN '09'
            WHEN mon_txt LIKE 'oct%' THEN '10'
            WHEN mon_txt LIKE 'nov%' THEN '11'
            WHEN mon_txt LIKE 'dec%' THEN '12'
            ELSE NULL
        END;
        IF mon_num IS NOT NULL THEN
            RETURN mon_num || '/' || m[2];
        END IF;
    END IF;

    RETURN s;
END;
$$;

CREATE OR REPLACE VIEW public.vw_month_billed_payment_pending_consumer_wise
WITH (security_invoker = true) AS
WITH norm_bills AS (
    SELECT
        b.*,
        pg_catalog.btrim(b.consumer_account_no) AS ac_clean,
        public.fn_norm_bill_month(b.bill_month::text) AS norm_bill_month
    FROM public.energy_bills b
    WHERE COALESCE(b.is_voided, false) = false
      AND COALESCE(b.verification_status::text, '') <> 'SUPERSEDED'
),
receipt_agg AS (
    SELECT
        pg_catalog.btrim(COALESCE(NULLIF(r.consumer_no::text, ''), r.account_no::text)) AS ac_clean,
        public.fn_norm_bill_month(r.bill_month::text) AS norm_bill_month,
        SUM(COALESCE(r.amount_paid, 0::numeric)) AS total_paid,
        STRING_AGG(DISTINCT r.receipt_no::text, ', ') AS receipt_nos,
        MAX(r.collections_date::text) AS latest_payment_date
    FROM public.payment_receipts r
    GROUP BY 1, 2
),
alloc_agg AS (
    SELECT
        pg_catalog.btrim(a.bill_number::text) AS b_no,
        SUM(COALESCE(a.allocated_amount, 0::numeric)) AS total_alloc
    FROM public.receipt_allocations a
    GROUP BY 1
)
SELECT
    nb.bill_id,
    nb.norm_bill_month AS bill_month,
    nb.bill_number,
    nb.ac_clean AS consumer_account_no,
    COALESCE(m.toll_plaza_id, nb.toll_plaza_id, 'TP01'::varchar) AS toll_plaza_id,
    COALESCE(nb.bill_type, m.bill_type, 'LT'::varchar) AS bill_type,
    COALESCE(nb.consumer_scope, m.consumer_scope, 'HIGHWAY'::varchar) AS consumer_scope,
    COALESCE(m.asset_code, ''::varchar) AS asset_code,
    COALESCE(m.location, 'Corridor Lighting'::varchar) AS location,
    COALESCE(nb.division, m.division_name, 'SED'::varchar) AS division_name,
    COALESCE(nb.tariff_category, m.usage_type, ''::varchar) AS tariff_category,
    nb.bill_basis,
    nb.bill_issue_date,
    nb.rebate_date,
    nb.due_date,
    COALESCE(nb.slab_normal_kwh, 0::numeric) + COALESCE(nb.slab_peak_kwh, 0::numeric) + COALESCE(nb.slab_solar_kwh, 0::numeric) AS total_billed_kwh,
    COALESCE(nb.total_amount_payable, nb.current_total, 0::numeric) AS total_amount_payable,
    GREATEST(COALESCE(ra.total_paid, 0::numeric), COALESCE(aa.total_alloc, 0::numeric)) AS amount_paid,
    GREATEST(
        0::numeric,
        COALESCE(nb.total_amount_payable, nb.current_total, 0::numeric)
        - GREATEST(COALESCE(ra.total_paid, 0::numeric), COALESCE(aa.total_alloc, 0::numeric))
    ) AS outstanding_balance,
    CASE
        WHEN GREATEST(COALESCE(ra.total_paid, 0::numeric), COALESCE(aa.total_alloc, 0::numeric)) > 0::numeric THEN 'PARTIAL'
        ELSE 'UNPAID'
    END AS payment_status,
    ra.receipt_nos,
    ra.latest_payment_date,
    nb.verification_status
FROM norm_bills nb
LEFT JOIN energy_master.consumer_account m
    ON nb.ac_clean = pg_catalog.btrim(m.consumer_account_no::text)
LEFT JOIN receipt_agg ra
    ON nb.ac_clean = ra.ac_clean AND nb.norm_bill_month = ra.norm_bill_month
LEFT JOIN alloc_agg aa
    ON pg_catalog.btrim(nb.bill_number::text) = aa.b_no
WHERE (
    COALESCE(nb.total_amount_payable, nb.current_total, 0::numeric)
    - GREATEST(COALESCE(ra.total_paid, 0::numeric), COALESCE(aa.total_alloc, 0::numeric))
) > 1.0;

GRANT SELECT ON public.vw_month_billed_payment_pending_consumer_wise TO anon, authenticated, service_role;
