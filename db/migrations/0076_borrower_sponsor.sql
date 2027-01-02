-- 0076 Reviewed sponsor findings for printed borrower names (ADR 0026).
-- The grouping key is the loan-list key. It is not a legal entity. A missing row is Unknown.

INSERT INTO ref.source_type (code, source_register_id, description) VALUES
  ('REVIEWED_SPONSOR_SOURCE', 'S15', 'Reviewed public page stored for one sponsor finding');

ALTER TABLE raw.artifact
  DROP CONSTRAINT artifact_source_url_check,
  DROP CONSTRAINT artifact_final_url_check,
  ADD CONSTRAINT artifact_source_url_check CHECK (
    CASE source_type_code
      WHEN 'FRB_H10_HISTORY' THEN source_url ~ '^https://www\.federalreserve\.gov/releases/h10/hist/'
      WHEN 'REVIEWED_SPONSOR_SOURCE' THEN source_url ~ '^https://[^[:space:]]+$'
      ELSE source_url ~ '^https://(www|data|xbrl)\.sec\.gov/'
    END),
  ADD CONSTRAINT artifact_final_url_check CHECK (
    CASE source_type_code
      WHEN 'FRB_H10_HISTORY' THEN final_url ~ '^https://www\.federalreserve\.gov/releases/h10/hist/'
      WHEN 'REVIEWED_SPONSOR_SOURCE' THEN final_url ~ '^https://[^[:space:]]+$'
      ELSE final_url ~ '^https://(www|data|xbrl)\.sec\.gov/'
    END);

INSERT INTO ops.rule_version (rule_code, rule_kind, version, definition_sha256, spec_reference, description, created_by)
VALUES (
  'review.borrower_sponsor',
  'RESOLUTION',
  '1',
  encode(sha256(convert_to(
    'review.borrower_sponsor v1: printed-name key; NAMED, NOT_FOUND, or NO_PRIVATE_EQUITY_SPONSOR; source URL, quote, and evidence required',
    'UTF8')), 'hex'),
  'docs/adr/0026-reviewed-borrower-sponsor.md',
  'Reviewed sponsor finding for one printed borrower name on the loan list',
  'migration 0076_borrower_sponsor'
);

CREATE FUNCTION obs.loan_borrower_key(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(
    NULLIF(obs.printed_text_key(regexp_replace(p_text, '\((dba|d/b/a|fka|f/k/a)\s[^()]*\)', '', 'gi')), ''),
    obs.printed_text_key(p_text))
$$;

CREATE TABLE obs.borrower_sponsor (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  borrower_text     text NOT NULL CHECK (btrim(borrower_text) <> ''),
  borrower_key      text NOT NULL CHECK (borrower_key <> ''),
  finding_state     text NOT NULL CHECK (finding_state IN ('NAMED', 'NOT_FOUND', 'NO_PRIVATE_EQUITY_SPONSOR')),
  sponsor_text      text CHECK (sponsor_text IS NULL OR btrim(sponsor_text) <> ''),
  status_note       text CHECK (status_note IS NULL OR btrim(status_note) <> ''),
  quote_raw         text NOT NULL CHECK (btrim(quote_raw) <> ''),
  source_url        text NOT NULL CHECK (source_url ~ '^https://[^[:space:]]+$'),
  source_date       date,
  resolution_state  ref.resolution_state NOT NULL,
  evidence_id       bigint NOT NULL REFERENCES evidence.evidence (id),
  rule_version_id   bigint NOT NULL REFERENCES ops.rule_version (id),
  run_id            bigint NOT NULL REFERENCES ops.run (id),
  supersedes_id     bigint REFERENCES obs.borrower_sponsor (id),
  supersede_reason  text,
  recorded_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT borrower_sponsor_key CHECK (borrower_key = obs.loan_borrower_key(borrower_text)),
  CONSTRAINT borrower_sponsor_name CHECK (
    (finding_state = 'NAMED') = (sponsor_text IS NOT NULL)
  ),
  CONSTRAINT borrower_sponsor_resolution CHECK (
    CASE finding_state
      WHEN 'NAMED' THEN resolution_state IN ('MATCHED', 'PROBABLE')
      WHEN 'NOT_FOUND' THEN resolution_state = 'UNRESOLVED'
      ELSE resolution_state = 'MATCHED'
    END
  )
);

COMMENT ON TABLE obs.borrower_sponsor IS
  'Append-only. One reviewed sponsor finding for one printed borrower-name key. Not a legal entity. A missing current row is Unknown.';

SELECT ops.add_supersession('obs.borrower_sponsor', 'borrower_key', 'single_chain');

CREATE FUNCTION obs.check_borrower_sponsor() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM evidence.evidence e JOIN raw.artifact a ON a.id = e.artifact_id
    WHERE e.id = NEW.evidence_id
      AND a.source_type_code IN ('REVIEWED_SPONSOR_SOURCE', 'SEC_FILING_DOCUMENT')
      AND a.source_url = NEW.source_url
      AND e.locator_type IN ('DOCUMENT', 'HTML_ANCHOR')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'BDCI1',
      MESSAGE = 'sponsor finding requires evidence on the stored source page named by source_url';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM ops.rule_version r
    WHERE r.id = NEW.rule_version_id AND r.rule_code = 'review.borrower_sponsor'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'BDCI1',
      MESSAGE = 'sponsor finding requires rule review.borrower_sponsor';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER check_borrower_sponsor
  BEFORE INSERT ON obs.borrower_sponsor
  FOR EACH ROW EXECUTE FUNCTION obs.check_borrower_sponsor();

CREATE VIEW obs.current_borrower_sponsor AS
SELECT s.*
FROM obs.borrower_sponsor s
WHERE NOT EXISTS (SELECT 1 FROM obs.borrower_sponsor n WHERE n.supersedes_id = s.id);

CREATE VIEW registry.borrower_sponsor_read AS
SELECT borrower_key, finding_state, sponsor_text, status_note, source_url, source_date::text AS source_date
FROM obs.current_borrower_sponsor;

REVOKE ALL ON obs.borrower_sponsor, obs.current_borrower_sponsor, registry.borrower_sponsor_read FROM PUBLIC;
GRANT SELECT, INSERT ON obs.borrower_sponsor TO bdc_pipeline_writer;
GRANT USAGE ON SEQUENCE obs.borrower_sponsor_id_seq TO bdc_pipeline_writer;
GRANT SELECT ON obs.current_borrower_sponsor, registry.borrower_sponsor_read TO bdc_pipeline_writer, bdc_reader;
GRANT EXECUTE ON FUNCTION obs.loan_borrower_key(text) TO bdc_pipeline_writer, bdc_reader;
SELECT ops.apply_append_only_to_all();
