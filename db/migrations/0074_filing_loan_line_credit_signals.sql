-- 0074 Interest rate, fair value, and non-accrual status on filing loan lines (ADR 0024).
-- Rows read by rule version 1 keep NULL in the new state columns: those fields were not read.
-- The view keeps its columns and comparison rules from 0073 and adds the new fields at the end.

ALTER TABLE obs.filing_loan_line
  ADD COLUMN principal_currency_tagged text CHECK (principal_currency_tagged ~ '^[A-Z]{3}$'),
  ADD COLUMN interest_rate_state text CHECK (interest_rate_state IN ('REPORTED', 'NOT_TAGGED', 'MULTIPLE_VALUES')),
  ADD COLUMN interest_rate_raw   text,
  ADD COLUMN interest_rate       numeric,
  ADD COLUMN fair_value_state    text CHECK (fair_value_state IN ('REPORTED', 'NOT_TAGGED', 'MULTIPLE_VALUES')),
  ADD COLUMN fair_value_raw      text,
  ADD COLUMN fair_value_amount   numeric,
  ADD COLUMN fair_value_currency text CHECK (fair_value_currency ~ '^[A-Z]{3}$'),
  ADD COLUMN accrual_state       text CHECK (accrual_state IN ('NON_ACCRUAL', 'NOT_MARKED', 'UNAVAILABLE')),
  ADD COLUMN accrual_note_raw    text CHECK (btrim(accrual_note_raw) <> ''),
  ADD COLUMN accrual_footnote_id text,
  ADD CONSTRAINT filing_loan_line_signals_read_together CHECK (
    num_nonnulls(interest_rate_state, fair_value_state, accrual_state) IN (0, 3)),
  ADD CONSTRAINT filing_loan_line_interest_rate_parts CHECK (
    CASE WHEN interest_rate_state = 'REPORTED' THEN num_nonnulls(interest_rate_raw, interest_rate) = 2
         ELSE num_nonnulls(interest_rate_raw, interest_rate) = 0 END),
  ADD CONSTRAINT filing_loan_line_fair_value_parts CHECK (
    CASE WHEN fair_value_state = 'REPORTED' THEN num_nonnulls(fair_value_raw, fair_value_amount) = 2
         ELSE num_nonnulls(fair_value_raw, fair_value_amount, fair_value_currency) = 0 END),
  ADD CONSTRAINT filing_loan_line_accrual_parts CHECK (
    CASE WHEN accrual_state = 'NON_ACCRUAL' THEN num_nonnulls(accrual_note_raw, accrual_footnote_id) = 2
         ELSE num_nonnulls(accrual_note_raw, accrual_footnote_id) = 0 END);

COMMENT ON COLUMN obs.filing_loan_line.accrual_state IS
  'NON_ACCRUAL: the filer links its non-accrual footnote for this period end to the loan. NOT_MARKED: the filing has that footnote, but not on this loan. UNAVAILABLE: the filing has no such footnote, so nothing is known.';
COMMENT ON COLUMN obs.filing_loan_line.principal_currency_tagged IS
  'Set only when the printed row shows another currency than the tag. principal_currency is then the printed currency, or NULL when the row prints two.';

CREATE OR REPLACE VIEW obs.current_filing_loan_line AS
SELECT l.*
FROM obs.filing_loan_line l
WHERE NOT EXISTS (SELECT 1 FROM obs.filing_loan_line s WHERE s.supersedes_id = l.id);

CREATE OR REPLACE VIEW registry.loan_maturity_list AS
WITH loaded AS MATERIALIZED (
  SELECT DISTINCT filing_id FROM obs.filing_loan_line
),
filer AS MATERIALIZED (
  SELECT d.filing_id, h.registrant_id
  FROM loaded d
  CROSS JOIN LATERAL (
    SELECT min(k.registrant_id) AS registrant_id
    FROM registry.filing_registrant_link k
    WHERE k.filing_id = d.filing_id
      AND NOT EXISTS (SELECT 1 FROM registry.filing_registrant_link s WHERE s.supersedes_id = k.id)
    HAVING count(DISTINCT k.registrant_id) = 1
  ) h
),
filer_name AS MATERIALIZED (
  SELECT g.registrant_id, v.name_raw
  FROM (SELECT DISTINCT registrant_id FROM filer) g
  CROSS JOIN LATERAL (
    SELECT CASE WHEN count(DISTINCT o.raw_value) = 1 THEN min(o.raw_value) END AS name_raw
    FROM registry.registrant_attribute_observation o
    WHERE o.registrant_id = g.registrant_id AND o.attribute_code = 'NAME'
      AND NOT EXISTS (SELECT 1 FROM registry.registrant_attribute_observation s WHERE s.supersedes_id = o.id)
      AND (SELECT a.source_type_code FROM evidence.evidence e JOIN raw.artifact a ON a.id = e.artifact_id
           WHERE e.id = o.evidence_id) = 'SEC_SUBMISSIONS_JSON'
  ) v
),
line AS MATERIALIZED (
  SELECT l.id, fr.registrant_id, l.report_date, l.maturity_raw, l.pik_state, l.pik_rate,
         l.maturity_year * 12 + l.maturity_month AS month_no,
         obs.printed_text_key(l.identifier_raw) AS line_key,
         obs.printed_text_key(l.borrower_text) AS borrower_key,
         dense_rank() OVER (PARTITION BY fr.registrant_id ORDER BY l.report_date DESC) AS recency
  FROM obs.current_filing_loan_line l
  JOIN filer fr ON fr.filing_id = l.filing_id
),
-- One pass per printed line key and per borrower key. o_* is the single earlier line of that key.
keyed AS MATERIALIZED (
  SELECT line.*,
         count(*) FILTER (WHERE recency = 1) OVER k AS latest_count,
         count(*) FILTER (WHERE recency = 2) OVER k AS prior_count,
         max(month_no) FILTER (WHERE recency = 2) OVER k AS o_month_no,
         max(maturity_raw) FILTER (WHERE recency = 2) OVER k AS o_maturity_raw,
         max(pik_state) FILTER (WHERE recency = 2) OVER k AS o_pik_state,
         max(pik_rate) FILTER (WHERE recency = 2) OVER k AS o_pik_rate,
         count(*) FILTER (WHERE recency = 1) OVER (PARTITION BY registrant_id, borrower_key) AS borrower_latest_count
  FROM line WHERE recency <= 2
  WINDOW k AS (PARTITION BY registrant_id, line_key)
),
period AS MATERIALIZED (
  SELECT registrant_id, max(report_date) FILTER (WHERE recency = 1) AS latest_date,
         max(report_date) FILTER (WHERE recency = 2) AS prior_date
  FROM keyed GROUP BY registrant_id
),
borrower_month AS MATERIALIZED (
  SELECT DISTINCT registrant_id, recency, borrower_key, month_no FROM keyed
),
compared AS (
  SELECT n.id AS line_id, n.registrant_id, 'CURRENT'::text AS listing_state, p.prior_date AS compared_report_date,
         CASE
           WHEN p.prior_date IS NULL THEN 'NO_PRIOR_FILING'
           WHEN NOT n.paired AND n.latest_count = 1 THEN 'NAME_NOT_IN_PRIOR'
           WHEN NOT n.paired OR n.o_month_no IS NULL OR n.month_no IS NULL THEN 'NOT_COMPARABLE'
           WHEN n.month_no = n.o_month_no THEN 'SAME_MONTH'
           WHEN EXISTS (
             SELECT 1 FROM borrower_month b
             WHERE b.registrant_id = n.registrant_id AND b.borrower_key = n.borrower_key
               AND ((b.recency = 2 AND b.month_no = n.month_no) OR (b.recency = 1 AND b.month_no = n.o_month_no))
           ) THEN 'NOT_COMPARABLE'
           WHEN n.month_no > n.o_month_no THEN 'LATER'
           ELSE 'EARLIER'
         END AS maturity_change,
         CASE WHEN n.paired THEN n.o_maturity_raw END AS prior_maturity_raw,
         CASE
           WHEN n.pik_state <> 'REPORTED' OR n.pik_rate = 0 THEN NULL
           WHEN NOT n.paired OR n.o_pik_state = 'MULTIPLE_VALUES' OR n.o_month_no IS DISTINCT FROM n.month_no THEN 'NOT_COMPARABLE'
           WHEN n.o_pik_state = 'NOT_TAGGED' OR n.o_pik_rate = 0 THEN 'NEW'
           WHEN n.pik_rate > n.o_pik_rate THEN 'HIGHER'
           WHEN n.pik_rate < n.o_pik_rate THEN 'LOWER'
           ELSE 'UNCHANGED'
         END AS pik_change
  FROM (SELECT keyed.*, latest_count = 1 AND prior_count = 1 AS paired FROM keyed WHERE recency = 1) n
  JOIN period p ON p.registrant_id = n.registrant_id
  UNION ALL
  SELECT o.id, o.registrant_id, 'PRIOR_ONLY', p.latest_date,
         CASE WHEN o.borrower_latest_count > 0 THEN 'LINE_NOT_IN_LATEST' ELSE 'BORROWER_NOT_IN_LATEST' END,
         NULL, NULL
  FROM keyed o
  JOIN period p ON p.registrant_id = o.registrant_id
  WHERE o.recency = 2 AND o.latest_count = 0
)
SELECT l.id AS line_id, c.listing_state, lpad(r.cik::text, 10, '0') AS registrant_cik,
       nm.name_raw AS registrant_name, l.report_date, c.compared_report_date,
       l.borrower_text, l.instrument_raw, l.section_raw, l.identifier_raw,
       l.maturity_state, l.maturity_raw, l.maturity_year, l.maturity_month, l.maturity_day,
       c.maturity_change, c.prior_maturity_raw,
       l.principal_state, l.principal_amount, l.principal_currency,
       l.spread_state, l.spread_rate, l.pik_state, l.pik_rate, c.pik_change,
       f.accession_number, l.filing_context_id, l.source_fact_id, doc.document_url,
       l.principal_currency_tagged, l.interest_rate_state, l.interest_rate,
       l.fair_value_state, l.fair_value_amount, l.fair_value_currency, l.accrual_state,
       CASE
         WHEN l.principal_state = 'REPORTED' AND l.fair_value_state = 'REPORTED'
              AND l.principal_currency IS NOT NULL AND l.fair_value_currency IS NOT NULL THEN
           CASE WHEN l.principal_currency <> l.fair_value_currency THEN 'CURRENCY_DIFFERS'
                WHEN l.principal_amount = 0 THEN 'NO_BALANCE'
                ELSE 'COMPUTED' END
         ELSE 'UNKNOWN'
       END AS value_state
FROM compared c
JOIN obs.filing_loan_line l ON l.id = c.line_id
JOIN registry.registrant r ON r.id = c.registrant_id
JOIN registry.filing f ON f.id = l.filing_id
LEFT JOIN filer_name nm ON nm.registrant_id = c.registrant_id
LEFT JOIN LATERAL (
  SELECT fd.document_url
  FROM evidence.evidence e
  JOIN registry.filing_document_artifact fda ON fda.artifact_id = e.artifact_id
  JOIN registry.filing_document fd ON fd.id = fda.filing_document_id AND fd.filing_id = l.filing_id
  WHERE e.id = l.evidence_id
  ORDER BY fd.id LIMIT 1
) doc ON true;
