-- 0071 Loan lines read from the schedule of investments in a periodic filing (ADR 0024).
-- One row is one iXBRL investment context on the filing's own period end. The maturity is
-- the date printed in the Maturity column of the table row that carries that context.
-- No row is matched by name, no day is invented for a month, and no borrower is resolved.

CREATE TABLE obs.filing_loan_line (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  filing_id          bigint NOT NULL REFERENCES registry.filing (id),
  report_date        date NOT NULL,
  filing_context_id  text NOT NULL CHECK (filing_context_id ~ '^[A-Za-z0-9_-]+$'),
  source_fact_id     text CHECK (source_fact_id ~ '^[A-Za-z0-9_.-]+$'),
  identifier_raw     text NOT NULL CHECK (btrim(identifier_raw) <> ''),
  borrower_text      text NOT NULL CHECK (btrim(borrower_text) <> ''),
  instrument_raw     text CHECK (btrim(instrument_raw) <> ''),
  section_raw        text CHECK (btrim(section_raw) <> ''),
  maturity_state     text NOT NULL CHECK (maturity_state IN ('DAY', 'MONTH', 'UNAVAILABLE', 'UNRESOLVED')),
  maturity_raw       text CHECK (btrim(maturity_raw) <> ''),
  maturity_year      integer CHECK (maturity_year BETWEEN 1900 AND 2199),
  maturity_month     integer CHECK (maturity_month BETWEEN 1 AND 12),
  maturity_day       integer CHECK (maturity_day BETWEEN 1 AND 31),
  principal_state    text NOT NULL CHECK (principal_state IN ('REPORTED', 'NOT_TAGGED', 'MULTIPLE_VALUES')),
  principal_raw      text,
  principal_amount   numeric,
  principal_currency text CHECK (principal_currency ~ '^[A-Z]{3}$'),
  spread_state       text NOT NULL CHECK (spread_state IN ('REPORTED', 'NOT_TAGGED', 'MULTIPLE_VALUES')),
  spread_raw         text,
  spread_rate        numeric,
  pik_state          text NOT NULL CHECK (pik_state IN ('REPORTED', 'NOT_TAGGED', 'MULTIPLE_VALUES')),
  pik_raw            text,
  pik_rate           numeric,
  evidence_id        bigint NOT NULL REFERENCES evidence.evidence (id),
  rule_version_id    bigint NOT NULL REFERENCES ops.rule_version (id),
  run_id             bigint NOT NULL REFERENCES ops.run (id),
  supersedes_id      bigint REFERENCES obs.filing_loan_line (id),
  supersede_reason   text,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT filing_loan_line_maturity_parts CHECK (
    CASE maturity_state
      WHEN 'DAY' THEN num_nonnulls(maturity_raw, maturity_year, maturity_month, maturity_day) = 4
      WHEN 'MONTH' THEN num_nonnulls(maturity_raw, maturity_year, maturity_month) = 3 AND maturity_day IS NULL
      WHEN 'UNAVAILABLE' THEN num_nonnulls(maturity_raw, maturity_year, maturity_month, maturity_day) = 0
      ELSE maturity_raw IS NOT NULL AND num_nonnulls(maturity_year, maturity_month, maturity_day) = 0
    END
  ),
  CONSTRAINT filing_loan_line_principal_parts CHECK (
    (principal_state = 'REPORTED') = (principal_raw IS NOT NULL AND principal_amount IS NOT NULL)
    AND (principal_state = 'REPORTED' OR num_nonnulls(principal_raw, principal_amount, principal_currency) = 0)
  ),
  CONSTRAINT filing_loan_line_spread_parts CHECK (
    (spread_state = 'REPORTED') = (spread_raw IS NOT NULL AND spread_rate IS NOT NULL)
    AND (spread_state = 'REPORTED' OR num_nonnulls(spread_raw, spread_rate) = 0)
  ),
  CONSTRAINT filing_loan_line_pik_parts CHECK (
    (pik_state = 'REPORTED') = (pik_raw IS NOT NULL AND pik_rate IS NOT NULL)
    AND (pik_state = 'REPORTED' OR num_nonnulls(pik_raw, pik_rate) = 0)
  )
);

COMMENT ON TABLE obs.filing_loan_line IS
  'Append-only. One loan-like investment context of one periodic filing at its period end. borrower_text is printed text, not a resolved legal entity. NOT_TAGGED is not zero.';
COMMENT ON COLUMN obs.filing_loan_line.source_fact_id IS
  'The id attribute of a tagged number on the printed row. It opens the filing at that row.';
COMMENT ON COLUMN obs.filing_loan_line.evidence_id IS
  'L2 HTML_ANCHOR ix-context-row:<filing_context_id> on the filing primary document.';

SELECT ops.add_supersession('obs.filing_loan_line', 'filing_id, filing_context_id', 'single_chain');

CREATE FUNCTION obs.check_filing_loan_line() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM evidence.evidence e
    JOIN registry.filing_document_artifact fda ON fda.artifact_id = e.artifact_id
    JOIN registry.filing_document fd ON fd.id = fda.filing_document_id
    WHERE e.id = NEW.evidence_id
      AND e.evidence_level = 'L2_ORIGINAL_FILING'
      AND e.locator_type = 'HTML_ANCHOR'
      AND e.html_anchor = 'ix-context-row:' || NEW.filing_context_id
      AND fd.filing_id = NEW.filing_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'BDCI1',
      MESSAGE = 'filing loan line requires an L2 ix-context-row anchor on its own filing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM registry.current_filing_registrant fr
    WHERE fr.filing_id = NEW.filing_id AND fr.registrant_link_status = 'LINKED'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'BDCI1',
      MESSAGE = 'filing loan line requires one registrant linked to its filing';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER check_filing_loan_line
  BEFORE INSERT ON obs.filing_loan_line
  FOR EACH ROW EXECUTE FUNCTION obs.check_filing_loan_line();

CREATE VIEW obs.current_filing_loan_line AS
SELECT l.*
FROM obs.filing_loan_line l
WHERE NOT EXISTS (SELECT 1 FROM obs.filing_loan_line s WHERE s.supersedes_id = l.id);

-- Printed text reduced to letters and digits, without a trailing affiliation label. It absorbs a
-- moved comma between two filings. It is a comparison key, never an identity.
CREATE FUNCTION obs.printed_text_key(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT regexp_replace(lower(regexp_replace(p_text, '\|[^|]*affiliated[^|]*$', '', 'i')), '[^[:alnum:]]+', '', 'g')
$$;

-- Latest loaded period per BDC, compared with the loaded period before it. Lines are compared
-- by printed name. That is not instrument continuity. A BDC can renumber its loans, so a later
-- or earlier date is stated only when no line of that borrower already had the new month and no
-- line still has the old one.
CREATE VIEW registry.loan_maturity_list AS
WITH filer AS MATERIALIZED (
  SELECT fr.filing_id, fr.registrant_id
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

COMMENT ON VIEW registry.loan_maturity_list IS
  'Latest loaded filing per BDC against the one before it, by printed name. LINE_NOT_IN_LATEST and BORROWER_NOT_IN_LATEST are not repayments: the loan may have been repaid, refinanced, sold, or renamed.';

-- Granted object by object. ops.grant_layer_privileges() would give back the writes that 0061 and
-- 0063 removed from the consolidation and identifier tables.
REVOKE ALL ON obs.filing_loan_line, obs.current_filing_loan_line, registry.loan_maturity_list FROM PUBLIC;
GRANT SELECT, INSERT ON obs.filing_loan_line TO bdc_pipeline_writer;
GRANT USAGE ON SEQUENCE obs.filing_loan_line_id_seq TO bdc_pipeline_writer;
GRANT SELECT ON obs.current_filing_loan_line, registry.loan_maturity_list TO bdc_pipeline_writer, bdc_reader;
SELECT ops.apply_append_only_to_all();
