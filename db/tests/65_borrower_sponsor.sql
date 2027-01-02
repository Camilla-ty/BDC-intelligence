-- Group 65: reviewed sponsor findings (migration 0076, ADR 0026).
-- Obviously fake borrowers and TEST-ONLY URLs. No production sponsor.

CREATE FUNCTION pg_temp.sponsor_page(p_url text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE a bigint; e bigint;
BEGIN
  INSERT INTO raw.artifact (source_url, final_url, source_type_code, http_status, byte_size, sha256, retrieved_at, storage_key, run_id)
  VALUES (p_url, p_url, 'REVIEWED_SPONSOR_SOURCE', 200, 1, repeat('5', 64), '2099-01-02T00:00:00Z', 'test-only/sponsor', pg_temp.fx('run'))
  RETURNING id INTO a;
  INSERT INTO evidence.evidence (evidence_level, artifact_id, locator_type, run_id)
  VALUES ('DISCOVERY', a, 'DOCUMENT', pg_temp.fx('run')) RETURNING id INTO e;
  RETURN e;
END $$;

CREATE FUNCTION pg_temp.sponsor_rule() RETURNS bigint LANGUAGE sql AS $$
  SELECT id FROM ops.rule_version WHERE rule_code = 'review.borrower_sponsor' AND version = '1'
$$;

SELECT pg_temp.put('sponsor_ev', pg_temp.sponsor_page('https://example.test/TEST-ONLY/sponsor'));

INSERT INTO obs.borrower_sponsor (
  borrower_text, borrower_key, finding_state, sponsor_text, status_note, quote_raw, source_url, source_date,
  resolution_state, evidence_id, rule_version_id, run_id)
VALUES (
  'TEST BORROWER A (dba TEST TRADE)', obs.loan_borrower_key('TEST BORROWER A (dba TEST TRADE)'),
  'NAMED', 'TEST SPONSOR A', 'TEST NOTE', 'TEST QUOTE', 'https://example.test/TEST-ONLY/sponsor', '2099-01-02',
  'MATCHED', pg_temp.fx('sponsor_ev'), pg_temp.sponsor_rule(), pg_temp.fx('run'));

SELECT pg_temp.check('a trading name uses the loan-list key',
  obs.loan_borrower_key('TEST BORROWER A (dba TEST TRADE)') = obs.loan_borrower_key('TEST BORROWER A'));
SELECT pg_temp.check('the read view returns the current finding',
  (SELECT sponsor_text = 'TEST SPONSOR A' AND finding_state = 'NAMED'
   FROM registry.borrower_sponsor_read WHERE borrower_key = obs.loan_borrower_key('TEST BORROWER A')));
SELECT pg_temp.check('a borrower with no review has no sponsor row',
  NOT EXISTS (SELECT 1 FROM registry.borrower_sponsor_read WHERE borrower_key = obs.loan_borrower_key('TEST BORROWER B')));

SELECT pg_temp.expect_error('a named finding needs a sponsor name', '23514', ARRAY[
  $$INSERT INTO obs.borrower_sponsor (borrower_text, borrower_key, finding_state, quote_raw, source_url, resolution_state, evidence_id, rule_version_id, run_id)
    VALUES ('TEST BORROWER C', obs.loan_borrower_key('TEST BORROWER C'), 'NAMED', 'TEST QUOTE', 'https://example.test/TEST-ONLY/sponsor', 'MATCHED', pg_temp.fx('sponsor_ev'), pg_temp.sponsor_rule(), pg_temp.fx('run'))$$]);
SELECT pg_temp.expect_error('not found stays unresolved and unnamed', '23514', ARRAY[
  $$INSERT INTO obs.borrower_sponsor (borrower_text, borrower_key, finding_state, sponsor_text, quote_raw, source_url, resolution_state, evidence_id, rule_version_id, run_id)
    VALUES ('TEST BORROWER D', obs.loan_borrower_key('TEST BORROWER D'), 'NOT_FOUND', 'TEST SPONSOR A', 'TEST QUOTE', 'https://example.test/TEST-ONLY/sponsor', 'UNRESOLVED', pg_temp.fx('sponsor_ev'), pg_temp.sponsor_rule(), pg_temp.fx('run'))$$]);
SELECT pg_temp.expect_error('evidence must name the stored source page', 'BDCI1', ARRAY[
  $$INSERT INTO obs.borrower_sponsor (borrower_text, borrower_key, finding_state, sponsor_text, quote_raw, source_url, resolution_state, evidence_id, rule_version_id, run_id)
    VALUES ('TEST BORROWER E', obs.loan_borrower_key('TEST BORROWER E'), 'NAMED', 'TEST SPONSOR A', 'TEST QUOTE', 'https://example.test/TEST-ONLY/other', 'MATCHED', pg_temp.fx('sponsor_ev'), pg_temp.sponsor_rule(), pg_temp.fx('run'))$$]);
SELECT pg_temp.expect_error('a sponsor source cannot use a non-https URL', '23514', ARRAY[
  $$SELECT pg_temp.sponsor_page('http://example.test/TEST-ONLY/sponsor')$$]);
SELECT pg_temp.expect_error('sponsor history cannot be updated', 'BDCA1', ARRAY[
  $$UPDATE obs.borrower_sponsor SET sponsor_text = 'TEST SPONSOR B'$$]);
SELECT pg_temp.check('the application role reads findings and cannot write them',
  has_table_privilege('bdc_reader', 'registry.borrower_sponsor_read', 'SELECT')
  AND NOT has_table_privilege('bdc_reader', 'obs.borrower_sponsor', 'INSERT'));
