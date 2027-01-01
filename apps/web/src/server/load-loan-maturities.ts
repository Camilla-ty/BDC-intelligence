import {
  amountText, loanSourceUrl, loanText, LOANS_PAGE_SIZE, LOANS_READ_ERROR, maturityNote, maturityText, percentText, pikNote,
  type LoanCoverage, type LoanFilters, type LoanRow,
} from "@/lib/loan-maturities";
import { requireAuthenticatedUser } from "@/server/auth/access";
import { executeSql } from "@/server/sql-text";

function sqlLikeContains(value: string): string {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
    .replace(/'/g, "''");
  return `'%${escaped}%' ESCAPE '\\'`;
}

const VIEW_SQL: Record<LoanFilters["view"], string> = {
  current: "l.listing_state = 'CURRENT'",
  changed: "l.listing_state = 'CURRENT' AND l.maturity_change IN ('LATER', 'EARLIER')",
  gone: "l.listing_state = 'PRIOR_ONLY'",
};
const YEAR_SQL: Record<LoanFilters["years"], string> = {
  "2027-2028": "l.maturity_year IN (2027, 2028)",
  "2027": "l.maturity_year = 2027",
  "2028": "l.maturity_year = 2028",
  all: "TRUE",
};

export function loanListSql(filters: LoanFilters, page: number): string {
  const where = [VIEW_SQL[filters.view], YEAR_SQL[filters.years]];
  if (/^[0-9]{10}$/.test(filters.cik)) where.push(`l.registrant_cik = '${filters.cik}'`);
  if (filters.search !== "") where.push(`l.borrower_text ILIKE ${sqlLikeContains(filters.search)}`);
  if (filters.pik) where.push("l.pik_state = 'REPORTED' AND l.pik_rate > 0");
  const offset = (Number.isSafeInteger(page) && page >= 1 ? page - 1 : 0) * LOANS_PAGE_SIZE;
  return `SET ROLE bdc_reader;
SET statement_timeout = '30s';
WITH base AS MATERIALIZED (SELECT * FROM registry.loan_maturity_list),
hits AS MATERIALIZED (SELECT l.* FROM base l WHERE ${where.join(" AND ")})
SELECT jsonb_build_object(
  'total', (SELECT count(*) FROM hits),
  'borrowers', (SELECT count(DISTINCT obs.printed_text_key(borrower_text)) FROM hits),
  'coverage', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name, c.cik) FROM (
    SELECT registrant_cik AS cik, min(registrant_name) AS name, max(report_date)::text AS report_date,
           max(compared_report_date)::text AS compared_date, count(*) AS lines, count(maturity_year) AS with_maturity
    FROM base WHERE listing_state = 'CURRENT' GROUP BY registrant_cik) c), '[]'::jsonb),
  'rows', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.ord) FROM (
    SELECT row_number() OVER (ORDER BY maturity_year NULLS LAST, maturity_month, maturity_day NULLS LAST, borrower_text, line_id) AS ord,
           line_id::text AS id, borrower_text, registrant_name, registrant_cik, instrument_raw, section_raw,
           maturity_year, maturity_month, maturity_day, maturity_change, prior_maturity_raw,
           principal_state, principal_amount::text AS principal_amount, principal_currency,
           spread_state, trim_scale(spread_rate * 100)::text AS spread_percent,
           pik_state, trim_scale(pik_rate * 100)::text AS pik_percent, pik_change,
           report_date::text AS report_date, source_fact_id, document_url
    FROM hits ORDER BY ord LIMIT ${LOANS_PAGE_SIZE} OFFSET ${offset}) r), '[]'::jsonb)
);
RESET ROLE;
`;
}

type Json = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const whole = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) ? value : null);

function rowFrom(row: Json): LoanRow | null {
  const id = text(row.id);
  const borrower = text(row.borrower_text);
  if (id == null || borrower == null) return null;
  return {
    id,
    borrower,
    lender: text(row.registrant_name) ?? text(row.registrant_cik) ?? "Unknown",
    loan: loanText(text(row.instrument_raw), text(row.section_raw)),
    maturity: maturityText(whole(row.maturity_year), whole(row.maturity_month), whole(row.maturity_day)),
    maturityNote: maturityNote(text(row.maturity_change) ?? "", text(row.prior_maturity_raw)),
    principal: amountText(text(row.principal_state) ?? "", text(row.principal_amount), text(row.principal_currency)),
    spread: percentText(text(row.spread_state) ?? "", text(row.spread_percent), "Unknown"),
    pik: percentText(text(row.pik_state) ?? "", text(row.pik_percent), "Not reported"),
    pikNote: pikNote(text(row.pik_change)),
    reportDate: text(row.report_date) ?? "Unknown",
    sourceUrl: loanSourceUrl(text(row.document_url), text(row.source_fact_id)),
  };
}

export type LoanList = { rows: LoanRow[]; coverage: LoanCoverage[]; total: number; borrowers: number; error: string | null };
const FAILED: LoanList = { rows: [], coverage: [], total: 0, borrowers: 0, error: LOANS_READ_ERROR };

export async function loadLoanMaturities(filters: LoanFilters, page: number): Promise<LoanList> {
  await requireAuthenticatedUser();
  const executed = await executeSql(loanListSql(filters, page));
  if (!executed.ok) return FAILED;
  try {
    const body = JSON.parse(executed.text) as Json;
    const total = whole(body.total);
    const borrowers = whole(body.borrowers);
    if (total == null || borrowers == null || !Array.isArray(body.rows) || !Array.isArray(body.coverage)) return FAILED;
    const rows = body.rows.map((row) => rowFrom(row as Json));
    if (rows.some((row) => row == null)) return FAILED;
    const coverage = (body.coverage as Json[]).map((item) => ({
      cik: text(item.cik) ?? "",
      name: text(item.name) ?? text(item.cik) ?? "Unknown",
      reportDate: text(item.report_date) ?? "Unknown",
      comparedDate: text(item.compared_date) ?? "Unknown",
      lines: String(item.lines),
      withMaturity: String(item.with_maturity),
    }));
    return { rows: rows as LoanRow[], coverage, total, borrowers, error: null };
  } catch {
    return FAILED;
  }
}
