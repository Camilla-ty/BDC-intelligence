-- Group 66: reviewed listing findings (migration 0077, ADR 0027).
-- Obviously fake borrowers and TEST-ONLY URLs. No production listing.

CREATE FUNCTION pg_temp.listing_filing(p_url text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE a bigint; e bigint;
BEGIN
  INSERT INTO raw.artifact (source_url, final_url, source_type_code, http_status, byte_size, sha256, retrieved_at, storage_key, run_id)
  VALUES (p_url, p_url, 'SEC_FILING_DOCUMENT', 200, 1, repeat('6', 64), '2099-01-02T00:00:00Z', 'test-only/listing', pg_temp.fx('run'))
  RETURNING id INTO a;
  INSERT INTO evidence.evidence (evidence_level, artifact_id, locator_type, run_id)
  VALUES ('L2_ORIGINAL_FILING', a, 'DOCUMENT', pg_temp.fx('run')) RETURNING id INTO e;
  RETURN e;
END $$;

CREATE FUNCTION pg_temp.listing_rule() RETURNS bigint LANGUAGE sql AS $$
  SELECT id FROM ops.rule_version WHERE rule_code = 'review.borrower_listing' AND version = '1'
$$;

SELECT pg_temp.put('listing_ev', pg_temp.listing_filing('https://www.sec.gov/files/TEST-ONLY/listing.htm'));

INSERT INTO obs.borrower_listing (
  borrower_text, borrower_key, listed_name_raw, exchange_raw, symbol_raw, listing_text, status_note,
  quote_raw, source_url, source_date, resolution_state, evidence_id, rule_version_id, run_id)
VALUES (
  'TEST BORROWER A (dba TEST TRADE)', obs.loan_borrower_key('TEST BORROWER A (dba TEST TRADE)'),
  'TEST BORROWER A', 'TEST MARKET', 'TESTX', 'TEST MARKET TESTX', 'TEST NOTE',
  'TEST BORROWER A TESTX TEST MARKET', 'https://www.sec.gov/files/TEST-ONLY/listing.htm', '2099-01-02',
  'MATCHED', pg_temp.fx('listing_ev'), pg_temp.listing_rule(), pg_temp.fx('run'));

SELECT pg_temp.check('the read view returns the current listing',
  (SELECT listing_text = 'TEST MARKET TESTX'
   FROM registry.borrower_listing_read WHERE borrower_key = obs.loan_borrower_key('TEST BORROWER A')));
SELECT pg_temp.check('a borrower with no listing review has no listing row',
  NOT EXISTS (SELECT 1 FROM registry.borrower_listing_read WHERE borrower_key = obs.loan_borrower_key('TEST BORROWER B')));

SELECT pg_temp.expect_error('a listing stays matched', '23514', ARRAY[
  $$INSERT INTO obs.borrower_listing (borrower_text, borrower_key, listed_name_raw, exchange_raw, symbol_raw, listing_text, quote_raw, source_url, resolution_state, evidence_id, rule_version_id, run_id)
    VALUES ('TEST BORROWER C', obs.loan_borrower_key('TEST BORROWER C'), 'TEST BORROWER C', 'TEST MARKET', 'TESTX', 'TEST MARKET TESTX', 'TESTX TEST MARKET', 'https://www.sec.gov/files/TEST-ONLY/listing.htm', 'PROBABLE', pg_temp.fx('listing_ev'), pg_temp.listing_rule(), pg_temp.fx('run'))$$]);
SELECT pg_temp.expect_error('the quote must contain the printed symbol and exchange', '23514', ARRAY[
  $$INSERT INTO obs.borrower_listing (borrower_text, borrower_key, listed_name_raw, exchange_raw, symbol_raw, listing_text, quote_raw, source_url, resolution_state, evidence_id, rule_version_id, run_id)
    VALUES ('TEST BORROWER D', obs.loan_borrower_key('TEST BORROWER D'), 'TEST BORROWER D', 'TEST MARKET', 'TESTX', 'TEST MARKET TESTX', 'TEST QUOTE', 'https://www.sec.gov/files/TEST-ONLY/listing.htm', 'MATCHED', pg_temp.fx('listing_ev'), pg_temp.listing_rule(), pg_temp.fx('run'))$$]);
SELECT pg_temp.expect_error('evidence must name the stored filing', 'BDCI1', ARRAY[
  $$INSERT INTO obs.borrower_listing (borrower_text, borrower_key, listed_name_raw, exchange_raw, symbol_raw, listing_text, quote_raw, source_url, resolution_state, evidence_id, rule_version_id, run_id)
    VALUES ('TEST BORROWER E', obs.loan_borrower_key('TEST BORROWER E'), 'TEST BORROWER E', 'TEST MARKET', 'TESTX', 'TEST MARKET TESTX', 'TESTX TEST MARKET', 'https://www.sec.gov/files/TEST-ONLY/other.htm', 'MATCHED', pg_temp.fx('listing_ev'), pg_temp.listing_rule(), pg_temp.fx('run'))$$]);
SELECT pg_temp.expect_error('listing history cannot be updated', 'BDCA1', ARRAY[
  $$UPDATE obs.borrower_listing SET listing_text = 'TEST MARKET TESTY'$$]);
SELECT pg_temp.check('the application role reads listings and cannot write them',
  has_table_privilege('bdc_reader', 'registry.borrower_listing_read', 'SELECT')
  AND NOT has_table_privilege('bdc_reader', 'obs.borrower_listing', 'INSERT'));
