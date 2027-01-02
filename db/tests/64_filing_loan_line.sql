-- Group 64: loan lines read from filing tables (migrations 0071 to 0074, ADR 0024).
-- Obviously fake borrowers, contexts, accessions, and 2099+ dates. No production filing.

DO $$
DECLARE k text; acc text; url text; f bigint; d bigint; a bigint;
BEGIN
  FOREACH k IN ARRAY ARRAY['latest', 'prior'] LOOP
    acc := CASE k WHEN 'latest' THEN '0000000000-00-000064' ELSE '0000000000-00-000063' END;
    url := 'https://www.sec.gov/Archives/edgar/data/9999999901/' || replace(acc, '-', '') || '/test-only.htm';
    INSERT INTO registry.filing (accession_number, run_id, evidence_id)
    VALUES (acc, pg_temp.fx('run'), pg_temp.fx('e_sub')) RETURNING id INTO f;
    INSERT INTO registry.filing_registrant_link (filing_id, registrant_id, link_source, run_id, evidence_id)
    VALUES (f, pg_temp.fx('registrant'), 'SUB_TABLE', pg_temp.fx('run'), pg_temp.fx('e_sub'));
    INSERT INTO registry.filing_document (filing_id, document_name, document_url, named_by, rule_version_id, run_id, evidence_id)
    VALUES (f, 'test-only.htm', url, 'FILING_INDEX_JSON', pg_temp.fx('r_project'), pg_temp.fx('run'), pg_temp.fx('e_sub')) RETURNING id INTO d;
    INSERT INTO raw.artifact (source_url, final_url, source_type_code, http_status, byte_size, sha256, retrieved_at, storage_key, run_id)
    VALUES (url, url, 'SEC_FILING_DOCUMENT', 200, 1, repeat(CASE k WHEN 'latest' THEN '6' ELSE '7' END, 64), '2099-12-01T00:00:00Z', 'test-only/loan-' || k, pg_temp.fx('run')) RETURNING id INTO a;
    INSERT INTO registry.filing_document_artifact (filing_document_id, artifact_id, run_id) VALUES (d, a, pg_temp.fx('run'));
    PERFORM pg_temp.put('ll_filing_' || k, f);
    PERFORM pg_temp.put('ll_artifact_' || k, a);
  END LOOP;
END $$;

-- Both filings are linked to the same BDC by a second source, as loaded filings are.
DO $$
DECLARE a bigint; e bigint; i integer;
  body constant text := '{"cik":"9999999901","filings":{"recent":{"accessionNumber":["0000000000-00-000064","0000000000-00-000063"]}}}';
BEGIN
  INSERT INTO raw.artifact (source_url, final_url, source_type_code, http_status, byte_size, sha256, retrieved_at, storage_key, run_id)
  VALUES ('https://data.sec.gov/submissions/CIK9999999901.json', 'https://data.sec.gov/submissions/CIK9999999901.json',
          'SEC_SUBMISSIONS_JSON', 200, octet_length(body), encode(sha256(convert_to(body, 'UTF8')), 'hex'),
          '2099-12-01T00:00:00Z', 'test-only/loan-json', pg_temp.fx('run')) RETURNING id INTO a;
  INSERT INTO raw.json_document (artifact_id, body, run_id) VALUES (a, body, pg_temp.fx('run'));
  FOR i IN 0..1 LOOP
    INSERT INTO evidence.evidence (evidence_level, artifact_id, locator_type, json_path, run_id)
    VALUES ('REGISTRY', a, 'JSON_PATH', format('$."filings"."recent"."accessionNumber"[%s]', i), pg_temp.fx('run')) RETURNING id INTO e;
    INSERT INTO registry.filing_registrant_link (filing_id, registrant_id, link_source, run_id, evidence_id)
    VALUES (pg_temp.fx(CASE i WHEN 0 THEN 'll_filing_latest' ELSE 'll_filing_prior' END), pg_temp.fx('registrant'), 'SUBMISSIONS_JSON', pg_temp.fx('run'), e);
  END LOOP;
END $$;

CREATE FUNCTION pg_temp.loan_line(p_filing text, p_context text, p_identifier text, p_month integer, p_year integer,
  p_pik numeric DEFAULT NULL, p_anchor text DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE e bigint; n bigint;
BEGIN
  INSERT INTO evidence.evidence (evidence_level, artifact_id, locator_type, html_anchor, run_id)
  VALUES ('L2_ORIGINAL_FILING', pg_temp.fx('ll_artifact_' || p_filing), 'HTML_ANCHOR',
          'ix-context-row:' || coalesce(p_anchor, p_context), pg_temp.fx('run')) RETURNING id INTO e;
  INSERT INTO obs.filing_loan_line (filing_id, report_date, filing_context_id, identifier_raw, borrower_text,
    maturity_state, maturity_raw, maturity_year, maturity_month, principal_state, spread_state,
    pik_state, pik_raw, pik_rate, evidence_id, rule_version_id, run_id)
  VALUES (pg_temp.fx('ll_filing_' || p_filing),
    CASE p_filing WHEN 'latest' THEN DATE '2099-09-30' ELSE DATE '2099-06-30' END,
    p_context, p_identifier, btrim(split_part(p_identifier, '|', 1)),
    CASE WHEN p_year IS NULL THEN 'UNAVAILABLE' ELSE 'MONTH' END,
    CASE WHEN p_year IS NOT NULL THEN p_month || '/' || p_year END, p_year, p_month,
    'NOT_TAGGED', 'NOT_TAGGED', CASE WHEN p_pik IS NULL THEN 'NOT_TAGGED' ELSE 'REPORTED' END,
    p_pik::text, p_pik, e, pg_temp.fx('r_project'), pg_temp.fx('run')) RETURNING id INTO n;
  RETURN n;
END $$;

CREATE FUNCTION pg_temp.change_of(p_context text, p_listing text DEFAULT 'CURRENT') RETURNS text LANGUAGE sql AS $$
  SELECT maturity_change || coalesce('/' || pik_change, '') FROM registry.loan_maturity_list
  WHERE filing_context_id = p_context AND listing_state = p_listing
$$;

SELECT pg_temp.loan_line('latest', 'n-a', 'TEST BORROWER A LLC | TEST LOAN | Non-Affiliated', 4, 2101, 0.02);
SELECT pg_temp.loan_line('latest', 'n-b', 'TEST BORROWER B | TEST LOAN', 5, 2103);
SELECT pg_temp.loan_line('latest', 'n-c1', 'TEST BORROWER C | TEST LOAN 1', 5, 2103);
SELECT pg_temp.loan_line('latest', 'n-e', 'TEST BORROWER E | TEST LOAN', 4, 2101, 0.02);
SELECT pg_temp.loan_line('latest', 'n-f1', 'TEST BORROWER F | TEST LOAN', 4, 2101);
SELECT pg_temp.loan_line('latest', 'n-f2', 'TEST BORROWER F | TEST LOAN', 5, 2101);
SELECT pg_temp.loan_line('latest', 'n-g', 'TEST BORROWER G | TEST LOAN', 4, 2100);
SELECT pg_temp.loan_line('latest', 'n-h', 'TEST BORROWER H | TEST LOAN', NULL, NULL);

SELECT pg_temp.check('one loaded filing claims no change', (
  SELECT count(*) = 8 AND bool_and(maturity_change = 'NO_PRIOR_FILING' AND compared_report_date IS NULL)
  FROM registry.loan_maturity_list WHERE registrant_cik = '9999999901'));

SELECT pg_temp.loan_line('prior', 'p-a', 'TEST BORROWER A, LLC | TEST LOAN', 4, 2101);
SELECT pg_temp.loan_line('prior', 'p-b', 'TEST BORROWER B | TEST LOAN', 4, 2101);
SELECT pg_temp.loan_line('prior', 'p-c1', 'TEST BORROWER C | TEST LOAN 1', 4, 2101);
SELECT pg_temp.loan_line('prior', 'p-c2', 'TEST BORROWER C | TEST LOAN 2', 5, 2103);
SELECT pg_temp.loan_line('prior', 'p-d', 'TEST BORROWER D | TEST LOAN', 4, 2101);
SELECT pg_temp.loan_line('prior', 'p-g', 'TEST BORROWER G | TEST LOAN', 4, 2101);
SELECT pg_temp.loan_line('prior', 'p-h', 'TEST BORROWER H | TEST LOAN', 4, 2101);

SELECT pg_temp.check('a moved comma and an affiliation label are the same line, and PIK is new',
  pg_temp.change_of('n-a') = 'SAME_MONTH/NEW');
SELECT pg_temp.check('a later month is stated as later', pg_temp.change_of('n-b') = 'LATER');
SELECT pg_temp.check('an earlier month is stated as earlier', pg_temp.change_of('n-g') = 'EARLIER');
SELECT pg_temp.check('a renumbered loan is not called an extension', pg_temp.change_of('n-c1') = 'NOT_COMPARABLE');
SELECT pg_temp.check('a name absent from the prior filing is not called a new loan',
  pg_temp.change_of('n-e') = 'NAME_NOT_IN_PRIOR/NOT_COMPARABLE');
SELECT pg_temp.check('two lines under one name are not compared',
  pg_temp.change_of('n-f1') = 'NOT_COMPARABLE' AND pg_temp.change_of('n-f2') = 'NOT_COMPARABLE');
SELECT pg_temp.check('a missing maturity stays missing and is not compared', (
  SELECT maturity_state = 'UNAVAILABLE' AND maturity_year IS NULL AND maturity_change = 'NOT_COMPARABLE'
  FROM registry.loan_maturity_list WHERE filing_context_id = 'n-h'));
SELECT pg_temp.check('unlisted lines separate a listed borrower from an unlisted one',
  pg_temp.change_of('p-c2', 'PRIOR_ONLY') = 'LINE_NOT_IN_LATEST'
  AND pg_temp.change_of('p-d', 'PRIOR_ONLY') = 'BORROWER_NOT_IN_LATEST'
  AND pg_temp.change_of('p-a', 'PRIOR_ONLY') IS NULL);

SELECT pg_temp.check('a BDC linked by two sources lists each loan line once', (
  SELECT count(*) = count(DISTINCT line_id) AND count(*) = 10
  FROM registry.loan_maturity_list WHERE registrant_cik = '9999999901'));

-- A newer reading of the same two lines adds fair value and the non-accrual footnote.
CREATE FUNCTION pg_temp.signals(p_context text, p_principal numeric, p_currency text, p_fair_value numeric, p_accrual text,
  p_note text DEFAULT NULL) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO obs.filing_loan_line (filing_id, report_date, filing_context_id, identifier_raw, borrower_text,
    maturity_state, maturity_raw, maturity_year, maturity_month, principal_state, principal_raw, principal_amount, principal_currency,
    spread_state, pik_state, interest_rate_state, fair_value_state, fair_value_raw, fair_value_amount, fair_value_currency,
    accrual_state, accrual_note_raw, accrual_footnote_id, evidence_id, rule_version_id, run_id, supersedes_id, supersede_reason)
  SELECT filing_id, report_date, filing_context_id, identifier_raw, borrower_text,
    maturity_state, maturity_raw, maturity_year, maturity_month, 'REPORTED', p_principal::text, p_principal, p_currency,
    'NOT_TAGGED', 'NOT_TAGGED', 'NOT_TAGGED', 'REPORTED', p_fair_value::text, p_fair_value, 'USD',
    p_accrual, p_note, CASE WHEN p_note IS NOT NULL THEN 'fn-test' END, evidence_id, rule_version_id, run_id, id, 'TEST newer reading'
  FROM obs.current_filing_loan_line WHERE filing_id = pg_temp.fx('ll_filing_latest') AND filing_context_id = p_context
  RETURNING id
$$;
SELECT pg_temp.check('a line read before fair value existed has no value and no accrual claim', (
  SELECT value_state = 'UNKNOWN' AND accrual_state IS NULL FROM registry.loan_maturity_list WHERE filing_context_id = 'n-e'));
SELECT pg_temp.signals('n-b', 100, 'USD', 78, 'NON_ACCRUAL', 'TEST NOTE');
SELECT pg_temp.signals('n-g', 100, 'EUR', 110, 'NOT_MARKED');
SELECT pg_temp.signals('n-f1', 0, 'USD', 0, 'UNAVAILABLE');
SELECT pg_temp.check('a value is comparable only in one currency and with a balance', (
  SELECT array_agg(value_state || '/' || accrual_state ORDER BY filing_context_id)
    = ARRAY['COMPUTED/NON_ACCRUAL', 'NO_BALANCE/UNAVAILABLE', 'CURRENCY_DIFFERS/NOT_MARKED']
  FROM registry.loan_maturity_list WHERE filing_context_id IN ('n-b', 'n-f1', 'n-g')));
SELECT pg_temp.check('a newer reading keeps the maturity comparison', pg_temp.change_of('n-b') = 'LATER');
SELECT pg_temp.expect_error('non-accrual without its footnote is rejected', '23514', ARRAY[
  $$SELECT pg_temp.signals('n-e', 100, 'USD', 78, 'NON_ACCRUAL')$$]);

SELECT pg_temp.expect_error('evidence for another row cannot back a loan line', 'BDCI1', ARRAY[
  $$SELECT pg_temp.loan_line('latest', 'n-x', 'TEST BORROWER X | TEST LOAN', 4, 2101, NULL, 'n-other')$$]);
SELECT pg_temp.expect_error('a month without a year is rejected', '23514', ARRAY[
  $$SELECT pg_temp.loan_line('latest', 'n-y', 'TEST BORROWER Y | TEST LOAN', 4, NULL)$$]);
SELECT pg_temp.expect_error('a second head for one context is rejected', 'BDCS1', ARRAY[
  $$SELECT pg_temp.loan_line('latest', 'n-a', 'TEST BORROWER A LLC | TEST LOAN', 4, 2101)$$]);
SELECT pg_temp.check('the application role can read the list and not write lines',
  has_table_privilege('bdc_reader', 'registry.loan_maturity_list', 'SELECT')
  AND NOT has_table_privilege('bdc_reader', 'obs.filing_loan_line', 'INSERT'));

-- Exchange rates (ADR 0025). Fake rates: 2 dollars per euro, 4 Canadian dollars per dollar.
CREATE FUNCTION pg_temp.fx_page(p_url text, p_type text DEFAULT 'FRB_H10_HISTORY') RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO raw.artifact (source_url, final_url, source_type_code, http_status, byte_size, sha256, retrieved_at, storage_key, run_id)
  VALUES (p_url, p_url, p_type, 200, 1, repeat('5', 64), '2099-12-01T00:00:00Z', 'test-only/fx', pg_temp.fx('run')) RETURNING id
$$;
CREATE FUNCTION pg_temp.fx_rate(p_currency text, p_date date, p_basis text, p_rate text, p_anchor text DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE e bigint; n bigint; d text := upper(to_char(p_date, 'FMDD-MON-YY'));
BEGIN
  INSERT INTO evidence.evidence (evidence_level, artifact_id, locator_type, html_anchor, run_id)
  VALUES ('REGISTRY', pg_temp.fx('fx_page'), 'HTML_ANCHOR', 'h10-date:' || coalesce(p_anchor, d), pg_temp.fx('run')) RETURNING id INTO e;
  INSERT INTO obs.exchange_rate (currency, rate_date, rate_date_raw, quote_basis, quote_raw, rate_raw, rate, evidence_id, rule_version_id, run_id)
  VALUES (p_currency, p_date, d, p_basis, 'TEST QUOTE', p_rate, p_rate::numeric, e, pg_temp.fx('r_project'), pg_temp.fx('run')) RETURNING id INTO n;
  RETURN n;
END $$;
CREATE FUNCTION pg_temp.usd_of(p_context text) RETURNS numeric LANGUAGE sql AS $$
  SELECT u.principal_usd FROM registry.loan_line_usd u JOIN registry.loan_maturity_list l USING (line_id)
  WHERE l.filing_context_id = p_context AND l.listing_state = 'CURRENT'
$$;
SELECT pg_temp.put('fx_page', pg_temp.fx_page('https://www.federalreserve.gov/releases/h10/hist/test-only.htm'));
SELECT pg_temp.signals('n-a', 100, 'CAD', 25, 'NOT_MARKED');
SELECT pg_temp.signals('n-e', 100, NULL, 25, 'NOT_MARKED');
SELECT pg_temp.fx_rate('EUR', '2099-10-01', 'USD_PER_UNIT', '9.0000');
SELECT pg_temp.fx_rate('EUR', '2099-09-23', 'USD_PER_UNIT', '9.0000');
SELECT pg_temp.check('a later or week-old rate is not used', pg_temp.usd_of('n-g') IS NULL);
SELECT pg_temp.fx_rate('EUR', '2099-09-29', 'USD_PER_UNIT', '2.0000');
SELECT pg_temp.fx_rate('CAD', '2099-09-30', 'UNITS_PER_USD', '4.0000');
SELECT pg_temp.check('each quote direction converts the right way', pg_temp.usd_of('n-g') = 200 AND pg_temp.usd_of('n-a') = 25);
SELECT pg_temp.check('dollars and an unknown currency are not converted', pg_temp.usd_of('n-b') IS NULL AND pg_temp.usd_of('n-e') IS NULL);
SELECT pg_temp.check('the reported currencies still differ in the list', (
  SELECT bool_and(value_state = 'CURRENCY_DIFFERS') FROM registry.loan_maturity_list WHERE filing_context_id IN ('n-a', 'n-g')));
SELECT pg_temp.expect_error('a rate needs the anchor of its own date', 'BDCI1', ARRAY[
  $$SELECT pg_temp.fx_rate('SEK', '2099-09-30', 'UNITS_PER_USD', '4.0000', '29-SEP-99')$$]);
SELECT pg_temp.expect_error('a second head for one currency and date is rejected', 'BDCS1', ARRAY[
  $$SELECT pg_temp.fx_rate('CAD', '2099-09-30', 'UNITS_PER_USD', '5.0000')$$]);
SELECT pg_temp.expect_error('each source type keeps its own host', '23514', ARRAY[
  $$SELECT pg_temp.fx_page('https://www.federalreserve.gov/releases/h10/hist/test-only-2.htm', 'SEC_FILING_DOCUMENT')$$,
  $$SELECT pg_temp.fx_page('https://www.sec.gov/test-only.htm')$$]);
SELECT pg_temp.check('the application role reads converted amounts and cannot write rates',
  has_table_privilege('bdc_reader', 'registry.loan_line_usd', 'SELECT') AND NOT has_table_privilege('bdc_reader', 'obs.exchange_rate', 'INSERT'));
