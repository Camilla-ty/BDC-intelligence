// Stores the loan lines of one filing (ADR 0024). Append-only: an unchanged line is skipped and a
// changed line supersedes the stored one with a reason. Nothing is updated or deleted.

import { copyBlock, lit, num, queryRows } from "../lib/db.mjs";

export const LOAN_LINE_RULE = Object.freeze({ code: "obs.filing_loan_line", version: "2" });

const VALUES = [
  "source_fact_id", "identifier_raw", "borrower_text", "instrument_raw", "section_raw",
  "maturity_state", "maturity_raw", "maturity_year", "maturity_month", "maturity_day",
  "principal_state", "principal_raw", "principal_amount", "principal_currency",
  "spread_state", "spread_raw", "spread_rate", "pik_state", "pik_raw", "pik_rate",
  "principal_currency_tagged", "interest_rate_state", "interest_rate_raw", "interest_rate",
  "fair_value_state", "fair_value_raw", "fair_value_amount", "fair_value_currency",
  "accrual_state", "accrual_note_raw", "accrual_footnote_id",
];

export function loanLineRow(line) {
  return [
    line.contextId, line.sourceFactId, line.identifier, line.borrower, line.instrument, line.section,
    line.maturity.state, line.maturity.raw, line.maturity.year, line.maturity.month, line.maturity.day,
    line.principal.state, line.principal.raw, line.principal.value, line.principal.currency,
    line.spread.state, line.spread.raw, line.spread.value, line.pik.state, line.pik.raw, line.pik.value,
    line.principal.currencyTagged, line.interestRate.state, line.interestRate.raw, line.interestRate.value,
    line.fairValue.state, line.fairValue.raw, line.fairValue.value, line.fairValue.currency,
    line.accrual.state, line.accrual.raw, line.accrual.footnoteId,
  ];
}

export function storeFilingLoanLines({ database, runId, ruleId, filingId, artifactId, reportDate, lines }) {
  const rows = queryRows(database, `
BEGIN;
CREATE TEMP TABLE _line (
  filing_context_id text PRIMARY KEY, source_fact_id text, identifier_raw text, borrower_text text, instrument_raw text, section_raw text,
  maturity_state text, maturity_raw text, maturity_year integer, maturity_month integer, maturity_day integer,
  principal_state text, principal_raw text, principal_amount numeric, principal_currency text,
  spread_state text, spread_raw text, spread_rate numeric, pik_state text, pik_raw text, pik_rate numeric,
  principal_currency_tagged text, interest_rate_state text, interest_rate_raw text, interest_rate numeric,
  fair_value_state text, fair_value_raw text, fair_value_amount numeric, fair_value_currency text,
  accrual_state text, accrual_note_raw text, accrual_footnote_id text
) ON COMMIT DROP;
${copyBlock("_line", ["filing_context_id", ...VALUES], lines.map(loanLineRow))}
CREATE TEMP TABLE _change ON COMMIT DROP AS
SELECT s.*, h.id AS supersedes_id
FROM _line s
LEFT JOIN obs.current_filing_loan_line h
  ON h.filing_id = ${num(filingId)} AND h.filing_context_id = s.filing_context_id
WHERE h.id IS NULL
   OR (${VALUES.map((c) => `s.${c}`).join(", ")}) IS DISTINCT FROM (${VALUES.map((c) => `h.${c}`).join(", ")});
CREATE TEMP TABLE _ev (id bigint, html_anchor text) ON COMMIT DROP;
WITH ins AS (
  INSERT INTO evidence.evidence (evidence_level, artifact_id, locator_type, html_anchor, run_id)
  SELECT 'L2_ORIGINAL_FILING', ${num(artifactId)}, 'HTML_ANCHOR', 'ix-context-row:' || filing_context_id, ${num(runId)}
  FROM _change
  RETURNING id, html_anchor)
INSERT INTO _ev SELECT * FROM ins;
INSERT INTO obs.filing_loan_line (filing_id, report_date, filing_context_id, ${VALUES.join(", ")},
  evidence_id, rule_version_id, run_id, supersedes_id, supersede_reason)
SELECT ${num(filingId)}, ${lit(reportDate)}::date, c.filing_context_id, ${VALUES.map((v) => `c.${v}`).join(", ")},
  e.id, ${num(ruleId)}, ${num(runId)}, c.supersedes_id,
  CASE WHEN c.supersedes_id IS NOT NULL THEN 'loan line read differently by a newer extraction' END
FROM _change c JOIN _ev e ON e.html_anchor = 'ix-context-row:' || c.filing_context_id;
SELECT (SELECT count(*) FROM _change WHERE supersedes_id IS NULL),
       (SELECT count(*) FROM _change WHERE supersedes_id IS NOT NULL),
       (SELECT count(*) FROM _line) - (SELECT count(*) FROM _change);
COMMIT;`);
  const [added, superseded, unchanged] = rows.at(-1).map(Number);
  return { added, superseded, unchanged };
}
