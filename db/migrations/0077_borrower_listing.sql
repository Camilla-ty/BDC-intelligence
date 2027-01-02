-- 0077 Reviewed listing findings for printed borrower names (ADR 0027).
-- The grouping key is the loan-list key. It is not a legal entity and not a CIK.
-- A missing row shows no listing. It is not a finding that the borrower is private.

INSERT INTO ops.rule_version (rule_code, rule_kind, version, definition_sha256, spec_reference, description, created_by)
VALUES (
  'review.borrower_listing',
  'RESOLUTION',
  '1',
  encode(sha256(convert_to(
    'review.borrower_listing v1: printed-name key; MATCHED listing; registrant, exchange, and symbol as printed; S7 filing evidence required',
    'UTF8')), 'hex'),
  'docs/adr/0027-reviewed-borrower-listing.md',
  'Reviewed listing finding for one printed borrower name on the loan list',
  'migration 0077_borrower_listing'
);

CREATE TABLE obs.borrower_listing (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  borrower_text     text NOT NULL CHECK (btrim(borrower_text) <> ''),
  borrower_key      text NOT NULL CHECK (borrower_key <> ''),
  listed_name_raw   text NOT NULL CHECK (btrim(listed_name_raw) <> ''),
  exchange_raw      text NOT NULL CHECK (btrim(exchange_raw) <> ''),
  symbol_raw        text NOT NULL CHECK (btrim(symbol_raw) <> ''),
  listing_text      text NOT NULL CHECK (btrim(listing_text) <> ''),
  status_note       text CHECK (status_note IS NULL OR btrim(status_note) <> ''),
  quote_raw         text NOT NULL CHECK (btrim(quote_raw) <> ''),
  source_url        text NOT NULL CHECK (source_url ~ '^https://www\.sec\.gov/'),
  source_date       date,
  resolution_state  ref.resolution_state NOT NULL,
  evidence_id       bigint NOT NULL REFERENCES evidence.evidence (id),
  rule_version_id   bigint NOT NULL REFERENCES ops.rule_version (id),
  run_id            bigint NOT NULL REFERENCES ops.run (id),
  supersedes_id     bigint REFERENCES obs.borrower_listing (id),
  supersede_reason  text,
  recorded_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT borrower_listing_key CHECK (borrower_key = obs.loan_borrower_key(borrower_text)),
  CONSTRAINT borrower_listing_symbol CHECK (position(symbol_raw IN listing_text) > 0 AND position(symbol_raw IN quote_raw) > 0),
  CONSTRAINT borrower_listing_exchange CHECK (position(exchange_raw IN quote_raw) > 0),
  CONSTRAINT borrower_listing_resolution CHECK (resolution_state = 'MATCHED')
);

COMMENT ON TABLE obs.borrower_listing IS
  'Append-only. One reviewed listing for one printed borrower-name key. Not a legal entity and not a CIK. A missing current row shows no listing.';

SELECT ops.add_supersession('obs.borrower_listing', 'borrower_key', 'single_chain');

CREATE FUNCTION obs.check_borrower_listing() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM evidence.evidence e JOIN raw.artifact a ON a.id = e.artifact_id
    WHERE e.id = NEW.evidence_id
      AND a.source_type_code = 'SEC_FILING_DOCUMENT'
      AND a.source_url = NEW.source_url
      AND e.locator_type IN ('DOCUMENT', 'HTML_ANCHOR')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'BDCI1',
      MESSAGE = 'listing finding requires evidence on the stored filing named by source_url';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM ops.rule_version r
    WHERE r.id = NEW.rule_version_id AND r.rule_code = 'review.borrower_listing'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'BDCI1',
      MESSAGE = 'listing finding requires rule review.borrower_listing';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER check_borrower_listing
  BEFORE INSERT ON obs.borrower_listing
  FOR EACH ROW EXECUTE FUNCTION obs.check_borrower_listing();

CREATE VIEW obs.current_borrower_listing AS
SELECT s.*
FROM obs.borrower_listing s
WHERE NOT EXISTS (SELECT 1 FROM obs.borrower_listing n WHERE n.supersedes_id = s.id);

CREATE VIEW registry.borrower_listing_read AS
SELECT borrower_key, listing_text, status_note, source_url, source_date::text AS source_date
FROM obs.current_borrower_listing;

REVOKE ALL ON obs.borrower_listing, obs.current_borrower_listing, registry.borrower_listing_read FROM PUBLIC;
GRANT SELECT, INSERT ON obs.borrower_listing TO bdc_pipeline_writer;
GRANT USAGE ON SEQUENCE obs.borrower_listing_id_seq TO bdc_pipeline_writer;
GRANT SELECT ON obs.current_borrower_listing, registry.borrower_listing_read TO bdc_pipeline_writer, bdc_reader;
SELECT ops.apply_append_only_to_all();
