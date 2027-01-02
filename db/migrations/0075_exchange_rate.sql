-- 0075 Federal Reserve H.10 exchange rates and the US dollar amount of a loan line (ADR 0025).
-- The printed amount and currency are never changed. The US dollar amount is a derived value.
-- registry.loan_maturity_list is not replaced: its value_state still compares the reported currencies.

INSERT INTO ref.source_type (code, source_register_id, description) VALUES
  ('FRB_H10_HISTORY', 'S14', 'Federal Reserve H.10 daily exchange rate history page of one currency');

-- SEC hosts stay the only source of every other type.
ALTER TABLE raw.artifact
  DROP CONSTRAINT artifact_source_url_check,
  DROP CONSTRAINT artifact_final_url_check,
  ADD CONSTRAINT artifact_source_url_check CHECK (
    CASE WHEN source_type_code = 'FRB_H10_HISTORY'
         THEN source_url ~ '^https://www\.federalreserve\.gov/releases/h10/hist/'
         ELSE source_url ~ '^https://(www|data|xbrl)\.sec\.gov/' END),
  ADD CONSTRAINT artifact_final_url_check CHECK (
    CASE WHEN source_type_code = 'FRB_H10_HISTORY'
         THEN final_url ~ '^https://www\.federalreserve\.gov/releases/h10/hist/'
         ELSE final_url ~ '^https://(www|data|xbrl)\.sec\.gov/' END);

CREATE TABLE obs.exchange_rate (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  currency         text NOT NULL CHECK (currency ~ '^[A-Z]{3}$' AND currency <> 'USD'),
  rate_date        date NOT NULL,
  rate_date_raw    text NOT NULL CHECK (rate_date_raw = upper(to_char(rate_date, 'FMDD-MON-YY'))),
  quote_basis      text NOT NULL CHECK (quote_basis IN ('USD_PER_UNIT', 'UNITS_PER_USD')),
  quote_raw        text NOT NULL CHECK (btrim(quote_raw) <> ''),
  rate_raw         text NOT NULL,
  rate             numeric NOT NULL CHECK (rate > 0),
  evidence_id      bigint NOT NULL REFERENCES evidence.evidence (id),
  rule_version_id  bigint NOT NULL REFERENCES ops.rule_version (id),
  run_id           bigint NOT NULL REFERENCES ops.run (id),
  supersedes_id    bigint REFERENCES obs.exchange_rate (id),
  supersede_reason text,
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exchange_rate_matches_raw CHECK (rate::text = rate_raw)
);
COMMENT ON TABLE obs.exchange_rate IS
  'Append-only. One published H.10 daily rate. quote_basis follows the unit line printed on the page. A date printed as ND has no row.';

SELECT ops.add_supersession('obs.exchange_rate', 'currency, rate_date', 'single_chain');

CREATE FUNCTION obs.check_exchange_rate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM evidence.evidence e JOIN raw.artifact a ON a.id = e.artifact_id
    WHERE e.id = NEW.evidence_id AND a.source_type_code = 'FRB_H10_HISTORY'
      AND e.locator_type = 'HTML_ANCHOR' AND e.html_anchor = 'h10-date:' || NEW.rate_date_raw
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'BDCI1',
      MESSAGE = 'exchange rate requires an h10-date anchor for its own date on an H.10 page';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER check_exchange_rate
  BEFORE INSERT ON obs.exchange_rate
  FOR EACH ROW EXECUTE FUNCTION obs.check_exchange_rate();

CREATE VIEW obs.current_exchange_rate AS
SELECT r.*
FROM obs.exchange_rate r
WHERE NOT EXISTS (SELECT 1 FROM obs.exchange_rate s WHERE s.supersedes_id = r.id);

-- The rate of the report date, or of the last published day in the week before it.
CREATE VIEW registry.loan_line_usd AS
SELECT l.id AS line_id,
       CASE r.quote_basis WHEN 'USD_PER_UNIT' THEN l.principal_amount * r.rate
                          WHEN 'UNITS_PER_USD' THEN l.principal_amount / r.rate END AS principal_usd,
       r.currency, r.quote_basis, r.rate_raw, r.rate_date, a.source_url AS rate_url
FROM obs.current_filing_loan_line l
CROSS JOIN LATERAL (
  SELECT x.* FROM obs.current_exchange_rate x
  WHERE x.currency = l.principal_currency AND x.rate_date <= l.report_date AND x.rate_date > l.report_date - 7
  ORDER BY x.rate_date DESC LIMIT 1
) r
JOIN evidence.evidence e ON e.id = r.evidence_id
JOIN raw.artifact a ON a.id = e.artifact_id
WHERE l.principal_state = 'REPORTED' AND l.principal_amount IS NOT NULL AND l.principal_currency <> 'USD';

COMMENT ON VIEW registry.loan_line_usd IS
  'Derived. US dollar amount of a reported non-dollar principal. A line without a stated currency or a published rate has no row; that is unknown, not zero.';

REVOKE ALL ON obs.exchange_rate, obs.current_exchange_rate, registry.loan_line_usd FROM PUBLIC;
GRANT SELECT, INSERT ON obs.exchange_rate TO bdc_pipeline_writer;
GRANT USAGE ON SEQUENCE obs.exchange_rate_id_seq TO bdc_pipeline_writer;
GRANT SELECT ON obs.current_exchange_rate, registry.loan_line_usd TO bdc_pipeline_writer, bdc_reader;
SELECT ops.apply_append_only_to_all();
