import {
  amountText, convertedText, filingSummary, listingText, rateSourceUrl, rateText, loanSourceUrl, loanText, LOANS_PAGE_SIZE, LOANS_READ_ERROR, maturityNote, maturityText, percentText, pikNote, sponsorText, sponsorSourceUrl, valueText,
  pikSummary, spreadSummary, spreadText, type Lender, type LoanCoverage, type LoanFilters, type LoanGroup, type LoanRow,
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

// A bracketed trading or former name, for example "(dba NAME)" or "(f/k/a NAME)".
const OTHER_NAME = "\\((dba|d/b/a|fka|f/k/a)\\s[^()]*\\)";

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
  // A name only one BDC prints still finds every loan of that group. ARRAY runs the lookup once; IN was 5x slower.
  if (filters.search !== "") where.push(`l.k = ANY (ARRAY(SELECT k FROM base WHERE borrower_text ILIKE ${sqlLikeContains(filters.search)}))`);
  if (filters.nonAccrual) where.push("l.accrual_state = 'NON_ACCRUAL'");
  if (filters.pik) where.push("l.pik_state = 'REPORTED' AND l.pik_rate > 0");
  const offset = (Number.isSafeInteger(page) && page >= 1 ? page - 1 : 0) * LOANS_PAGE_SIZE;
  return `SET ROLE bdc_reader;
SET statement_timeout = '30s';
WITH base AS MATERIALIZED (
  SELECT m.*, u.principal_usd AS converted_usd, u.quote_basis, u.rate_raw, u.rate_date, u.rate_url,
         CASE WHEN m.principal_currency = 'USD' THEN m.principal_amount ELSE u.principal_usd END AS usd_amount,
         COALESCE(NULLIF(obs.printed_text_key(regexp_replace(m.borrower_text, '${OTHER_NAME}', '', 'gi')), ''), obs.printed_text_key(m.borrower_text)) AS k
  FROM registry.loan_maturity_list m LEFT JOIN registry.loan_line_usd u USING (line_id)),
hits AS MATERIALIZED (
  SELECT l.*,
         l.maturity_year * 10000 + l.maturity_month * 100 + COALESCE(l.maturity_day, 99) AS due,
         COALESCE(l.principal_state = 'REPORTED' AND l.principal_amount IS NOT NULL, false) AS has_amount,
         -- Fair value is compared with principal in its own currency, converted only when that is US dollars.
         CASE WHEN l.value_state = 'CURRENCY_DIFFERS' AND l.fair_value_currency = 'USD' THEN l.converted_usd
              WHEN l.value_state <> 'CURRENCY_DIFFERS' THEN l.principal_amount END AS basis,
         CASE WHEN l.value_state = 'CURRENCY_DIFFERS' AND l.fair_value_currency = 'USD' AND l.converted_usd IS NOT NULL
              THEN CASE WHEN l.converted_usd = 0 THEN 'NO_BALANCE' ELSE 'COMPUTED' END ELSE l.value_state END AS shown_state
  FROM base l WHERE ${where.join(" AND ")}),
grp AS MATERIALIZED (
  SELECT k, min(due) AS due, COALESCE(min(borrower_text) FILTER (WHERE borrower_text ~* '${OTHER_NAME}'), min(borrower_text)) AS name, count(*) FILTER (WHERE NOT has_amount) AS missing,
         CASE WHEN bool_or(shown_state = 'UNKNOWN') THEN 'UNKNOWN'
              WHEN bool_or(shown_state = 'CURRENCY_DIFFERS') OR count(DISTINCT fair_value_currency) > 1 THEN 'CURRENCY_DIFFERS'
              WHEN sum(basis) = 0 THEN 'NO_BALANCE' ELSE 'COMPUTED' END AS value_state,
         round(100 * sum(fair_value_amount) / NULLIF(sum(basis), 0))::text AS value_percent,
         -- One dollar total, only when a loan was converted and every loan has a dollar amount.
         CASE WHEN bool_or(converted_usd IS NOT NULL) AND bool_and(usd_amount IS NOT NULL) THEN round(sum(usd_amount))::text END AS total_usd,
         bool_or(COALESCE(maturity_change IN ('LATER', 'EARLIER'), false)) AS changed
  FROM hits GROUP BY k),
shown AS MATERIALIZED (
  SELECT grp.*, row_number() OVER (ORDER BY due NULLS LAST, name, k) AS ord
  FROM grp ORDER BY ord LIMIT ${LOANS_PAGE_SIZE} OFFSET ${offset}),
loan AS (
  SELECT k, jsonb_agg(jsonb_build_object(
           'id', line_id::text, 'borrower_text', borrower_text, 'registrant_name', registrant_name, 'registrant_cik', registrant_cik,
           'instrument_raw', instrument_raw, 'section_raw', section_raw,
           'maturity_year', maturity_year, 'maturity_month', maturity_month, 'maturity_day', maturity_day,
           'maturity_change', maturity_change, 'prior_maturity_raw', prior_maturity_raw,
           'principal_state', principal_state, 'principal_amount', principal_amount::text, 'principal_currency', principal_currency,
           'value_state', shown_state, 'value_percent', round(100 * fair_value_amount / NULLIF(basis, 0))::text,
           'converted_usd', round(converted_usd)::text, 'quote_basis', quote_basis, 'rate_raw', rate_raw, 'rate_date', rate_date::text, 'rate_url', rate_url,
           'fair_value_state', fair_value_state, 'fair_value_amount', fair_value_amount::text, 'fair_value_currency', fair_value_currency,
           'accrual_state', accrual_state, 'interest_rate_state', interest_rate_state, 'interest_rate_percent', trim_scale(interest_rate * 100)::text,
           'spread_state', spread_state, 'spread_percent', trim_scale(spread_rate * 100)::text,
           'pik_state', pik_state, 'pik_percent', trim_scale(pik_rate * 100)::text, 'pik_change', pik_change,
           'report_date', report_date::text, 'source_fact_id', source_fact_id, 'document_url', document_url
         ) ORDER BY due NULLS LAST, registrant_cik, instrument_raw NULLS LAST, line_id) AS loans
  FROM hits WHERE k IN (SELECT k FROM shown) GROUP BY k),
total AS (
  SELECT k, jsonb_agg(jsonb_build_object('currency', principal_currency, 'amount', amount) ORDER BY principal_currency NULLS LAST) AS totals
  FROM (SELECT k, principal_currency, trim_scale(sum(principal_amount))::text AS amount
        FROM hits WHERE has_amount AND k IN (SELECT k FROM shown) GROUP BY k, principal_currency) c
  GROUP BY k),
sponsor AS (
  SELECT borrower_key AS k, finding_state, sponsor_text, status_note, source_url, source_date
  FROM registry.borrower_sponsor_read WHERE borrower_key IN (SELECT k FROM shown)),
listing AS (
  SELECT borrower_key AS k, listing_text, status_note, source_url, source_date
  FROM registry.borrower_listing_read WHERE borrower_key IN (SELECT k FROM shown))
SELECT jsonb_build_object(
  'total', (SELECT count(*) FROM hits),
  'borrowers', (SELECT count(*) FROM grp),
  'tickers', COALESCE((SELECT jsonb_object_agg(lpad(a.cik::text, 10, '0'), a.ticker) FROM (
    SELECT cik, min(raw_value) AS ticker FROM registry.current_registrant_attribute
    WHERE attribute_code = 'TICKER' AND cik IN (SELECT DISTINCT registrant_cik::bigint FROM base)
    GROUP BY cik HAVING count(DISTINCT raw_value) = 1) a), '{}'::jsonb),
  'coverage', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name, c.cik) FROM (
    SELECT registrant_cik AS cik, min(registrant_name) AS name, max(report_date)::text AS report_date,
           max(compared_report_date)::text AS compared_date, count(*) AS lines, count(maturity_year) AS with_maturity,
           CASE WHEN bool_and(COALESCE(accrual_state IN ('NON_ACCRUAL', 'NOT_MARKED'), false))
                THEN count(*) FILTER (WHERE accrual_state = 'NON_ACCRUAL') END AS non_accrual
    FROM base WHERE listing_state = 'CURRENT' GROUP BY registrant_cik) c), '[]'::jsonb),
  'groups', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'borrower', s.name, 'missing', s.missing, 'value_state', s.value_state, 'value_percent', s.value_percent, 'changed', s.changed, 'total_usd', s.total_usd,
      'totals', COALESCE(t.totals, '[]'::jsonb), 'loans', l.loans,
      'sponsor_state', p.finding_state, 'sponsor_text', p.sponsor_text, 'sponsor_note', p.status_note,
      'sponsor_url', p.source_url, 'sponsor_date', p.source_date,
      'listing_text', g.listing_text, 'listing_note', g.status_note,
      'listing_url', g.source_url, 'listing_date', g.source_date) ORDER BY s.ord)
    FROM shown s JOIN loan l ON l.k = s.k LEFT JOIN total t ON t.k = s.k LEFT JOIN sponsor p ON p.k = s.k LEFT JOIN listing g ON g.k = s.k), '[]'::jsonb)
);
RESET ROLE;
`;
}

type Json = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const whole = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) ? value : null);

function rowFrom(row: Json, tickers: Json): LoanRow | null {
  const id = text(row.id);
  const borrower = text(row.borrower_text);
  if (id == null || borrower == null) return null;
  const cik = text(row.registrant_cik);
  const name = text(row.registrant_name) ?? cik ?? "Unknown";
  const allIn = text(row.spread_state) === "NOT_TAGGED" && text(row.interest_rate_state) === "REPORTED" && text(row.interest_rate_percent) != null;
  return {
    id,
    borrower,
    lender: { label: (cik == null ? null : text(tickers[cik])) ?? name, name },
    loan: loanText(text(row.instrument_raw), text(row.section_raw)),
    maturity: maturityText(whole(row.maturity_year), whole(row.maturity_month), whole(row.maturity_day)),
    maturityNote: maturityNote(text(row.maturity_change) ?? "", text(row.prior_maturity_raw)),
    principal: amountText(text(row.principal_state) ?? "", text(row.principal_amount), text(row.principal_currency)),
    converted: text(row.converted_usd) == null ? null : {
      amount: convertedText(text(row.converted_usd)),
      rate: rateText(text(row.rate_raw), text(row.quote_basis), text(row.principal_currency), text(row.rate_date)),
      url: rateSourceUrl(text(row.rate_url)),
    },
    value: valueText(text(row.value_state), text(row.value_percent)),
    fairValue: amountText(text(row.fair_value_state) ?? "", text(row.fair_value_amount), text(row.fair_value_currency)),
    allIn,
    nonAccrual: text(row.accrual_state) === "NON_ACCRUAL",
    spread: allIn ? `${text(row.interest_rate_percent)}%` : spreadText(text(row.spread_state) ?? "", text(row.spread_percent), text(row.pik_state) ?? ""),
    pik: percentText(text(row.pik_state) ?? "", text(row.pik_percent), "Not reported"),
    pikNote: pikNote(text(row.pik_change)),
    reportDate: text(row.report_date) ?? "Unknown",
    sourceUrl: loanSourceUrl(text(row.document_url), text(row.source_fact_id)),
  };
}

function groupFrom(group: Json, tickers: Json): LoanGroup | null {
  const borrower = text(group.borrower);
  const missing = whole(group.missing);
  if (borrower == null || missing == null || !Array.isArray(group.loans) || !Array.isArray(group.totals)) return null;
  const loans: LoanRow[] = [];
  for (const item of group.loans) {
    const loan = rowFrom(item as Json, tickers);
    if (loan == null) return null;
    loans.push(loan);
  }
  if (loans.length === 0) return null;
  const lenders = new Map<string, Lender>(loans.map((loan) => [loan.lender.name, loan.lender]));
  const last = loans[loans.length - 1].maturity;
  const totals = (group.totals as Json[]).map((item) => ({ currency: text(item.currency), amount: amountText("REPORTED", text(item.amount), text(item.currency)) }));
  const totalUsd = missing > 0 ? null : text(group.total_usd);
  return {
    id: loans[0].id,
    borrower,
    maturity: loans[0].maturity,
    lastMaturity: last === loans[0].maturity ? null : last,
    lenders: [...lenders.values()].sort((a, b) => (a.label < b.label ? -1 : 1)),
    totals: missing > 0 ? ["Unknown"] : totalUsd != null ? [convertedText(totalUsd)] : totals.map((item) => item.amount),
    totalNote: missing > 0 ? `No single amount on ${missing} of ${loans.length} loans`
      : totalUsd != null ? `Converted from ${totals.filter((item) => item.currency !== "USD").map((item) => item.amount).join(" and ")}` : null,
    spread: spreadSummary(loans),
    pik: pikSummary(loans.map((loan) => loan.pik)),
    filing: filingSummary(loans),
    value: valueText(text(group.value_state), text(group.value_percent)),
    nonAccrual: loans.filter((loan) => loan.nonAccrual).length,
    changed: group.changed === true,
    sponsor: {
      text: sponsorText(text(group.sponsor_state), text(group.sponsor_text)),
      note: text(group.sponsor_note),
      date: text(group.sponsor_date),
      url: sponsorSourceUrl(text(group.sponsor_url)),
    },
    listing: (() => {
      const listed = listingText(text(group.listing_text));
      return listed == null ? null : {
        text: listed,
        note: text(group.listing_note),
        date: text(group.listing_date),
        url: sponsorSourceUrl(text(group.listing_url)),
      };
    })(),
    loans,
  };
}

export type LoanList = { groups: LoanGroup[]; coverage: LoanCoverage[]; total: number; borrowers: number; error: string | null };
const FAILED: LoanList = { groups: [], coverage: [], total: 0, borrowers: 0, error: LOANS_READ_ERROR };

export async function loadLoanMaturities(filters: LoanFilters, page: number): Promise<LoanList> {
  await requireAuthenticatedUser();
  const executed = await executeSql(loanListSql(filters, page));
  if (!executed.ok) return FAILED;
  try {
    const body = JSON.parse(executed.text) as Json;
    const total = whole(body.total);
    const borrowers = whole(body.borrowers);
    if (total == null || borrowers == null || !Array.isArray(body.groups) || !Array.isArray(body.coverage)) return FAILED;
    const tickers = (body.tickers ?? {}) as Json;
    const groups = body.groups.map((group) => groupFrom(group as Json, tickers));
    if (groups.some((group) => group == null)) return FAILED;
    const coverage = (body.coverage as Json[]).map((item) => ({
      cik: text(item.cik) ?? "",
      name: text(item.name) ?? text(item.cik) ?? "Unknown",
      ticker: text(tickers[text(item.cik) ?? ""]),
      reportDate: text(item.report_date) ?? "Unknown",
      comparedDate: text(item.compared_date) ?? "Unknown",
      lines: String(item.lines),
      withMaturity: String(item.with_maturity),
      nonAccrual: whole(item.non_accrual)?.toString() ?? null,
    }));
    return { groups: groups as LoanGroup[], coverage, total, borrowers, error: null };
  } catch {
    return FAILED;
  }
}
