-- 0072 One filer row per filing in registry.loan_maturity_list (ADR 0024).
-- registry.current_filing_registrant has one row per link source. A filing linked to the same BDC by
-- both SUB_TABLE and SUBMISSIONS_JSON would list each of its loan lines twice. Only DISTINCT is new.

CREATE OR REPLACE VIEW registry.loan_maturity_list AS
WITH filer AS MATERIALIZED (
  SELECT DISTINCT fr.filing_id, fr.registrant_id
  FROM registry.current_filing_registrant fr
  WHERE fr.registrant_link_status = 'LINKED'
    AND fr.filing_id IN (SELECT filing_id FROM obs.filing_loan_line)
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
keyed AS MATERIALIZED (
  SELECT line.*, count(*) OVER (PARTITION BY registrant_id, recency, line_key) AS key_count
  FROM line WHERE recency <= 2
),
period AS (
  SELECT DISTINCT registrant_id, recency, report_date FROM keyed
),
borrower_month AS MATERIALIZED (
  SELECT DISTINCT registrant_id, recency, borrower_key, month_no FROM keyed
),
compared AS (
  SELECT n.id AS line_id, n.registrant_id, 'CURRENT'::text AS listing_state, pp.report_date AS compared_report_date,
         CASE
           WHEN pp.report_date IS NULL THEN 'NO_PRIOR_FILING'
           WHEN o.id IS NULL AND n.key_count = 1 THEN 'NAME_NOT_IN_PRIOR'
           WHEN o.id IS NULL OR o.month_no IS NULL OR n.month_no IS NULL THEN 'NOT_COMPARABLE'
           WHEN n.month_no = o.month_no THEN 'SAME_MONTH'
           WHEN EXISTS (
             SELECT 1 FROM borrower_month b
             WHERE b.registrant_id = n.registrant_id AND b.borrower_key = n.borrower_key
               AND ((b.recency = 2 AND b.month_no = n.month_no) OR (b.recency = 1 AND b.month_no = o.month_no))
           ) THEN 'NOT_COMPARABLE'
           WHEN n.month_no > o.month_no THEN 'LATER'
           ELSE 'EARLIER'
         END AS maturity_change,
         o.maturity_raw AS prior_maturity_raw,
         CASE
           WHEN n.pik_state <> 'REPORTED' OR n.pik_rate = 0 THEN NULL
           WHEN o.id IS NULL OR o.pik_state = 'MULTIPLE_VALUES' OR o.month_no IS DISTINCT FROM n.month_no THEN 'NOT_COMPARABLE'
           WHEN o.pik_state = 'NOT_TAGGED' OR o.pik_rate = 0 THEN 'NEW'
           WHEN n.pik_rate > o.pik_rate THEN 'HIGHER'
           WHEN n.pik_rate < o.pik_rate THEN 'LOWER'
           ELSE 'UNCHANGED'
         END AS pik_change
  FROM keyed n
  LEFT JOIN period pp ON pp.registrant_id = n.registrant_id AND pp.recency = 2
  LEFT JOIN keyed o ON o.registrant_id = n.registrant_id AND o.recency = 2
    AND o.line_key = n.line_key AND o.key_count = 1 AND n.key_count = 1
  WHERE n.recency = 1
  UNION ALL
  SELECT o.id, o.registrant_id, 'PRIOR_ONLY', lp.report_date,
         CASE WHEN EXISTS (
           SELECT 1 FROM borrower_month b
           WHERE b.registrant_id = o.registrant_id AND b.recency = 1 AND b.borrower_key = o.borrower_key
         ) THEN 'LINE_NOT_IN_LATEST' ELSE 'BORROWER_NOT_IN_LATEST' END,
         NULL, NULL
  FROM keyed o
  JOIN period lp ON lp.registrant_id = o.registrant_id AND lp.recency = 1
  WHERE o.recency = 2 AND NOT EXISTS (
    SELECT 1 FROM keyed n
    WHERE n.registrant_id = o.registrant_id AND n.recency = 1 AND n.line_key = o.line_key)
)
SELECT l.id AS line_id, c.listing_state, lpad(r.cik::text, 10, '0') AS registrant_cik,
       nm.name_raw AS registrant_name, l.report_date, c.compared_report_date,
       l.borrower_text, l.instrument_raw, l.section_raw, l.identifier_raw,
       l.maturity_state, l.maturity_raw, l.maturity_year, l.maturity_month, l.maturity_day,
       c.maturity_change, c.prior_maturity_raw,
       l.principal_state, l.principal_amount, l.principal_currency,
       l.spread_state, l.spread_rate, l.pik_state, l.pik_rate, c.pik_change,
       f.accession_number, l.filing_context_id, l.source_fact_id, doc.document_url
FROM compared c
JOIN obs.filing_loan_line l ON l.id = c.line_id
JOIN registry.registrant r ON r.id = c.registrant_id
JOIN registry.filing f ON f.id = l.filing_id
LEFT JOIN (
  SELECT registrant_id,
         CASE WHEN count(DISTINCT raw_value) = 1 THEN min(raw_value) END AS name_raw
  FROM registry.current_registrant_attribute
  WHERE attribute_code = 'NAME'
  GROUP BY registrant_id
) nm ON nm.registrant_id = c.registrant_id
LEFT JOIN LATERAL (
  SELECT fd.document_url
  FROM evidence.evidence e
  JOIN registry.filing_document_artifact fda ON fda.artifact_id = e.artifact_id
  JOIN registry.filing_document fd ON fd.id = fda.filing_document_id AND fd.filing_id = l.filing_id
  WHERE e.id = l.evidence_id
  ORDER BY fd.id LIMIT 1
) doc ON true;
