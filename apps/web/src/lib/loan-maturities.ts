import { PAGE_SIZE, secUrl } from "@/lib/portfolios";

export const LOANS_PAGE_SIZE = PAGE_SIZE;
export const LOANS_SEARCH_LIMIT = 200;
export const LOANS_READ_ERROR = "The loan list could not be read.";
export const LOANS_INVALID_FILTER = "A filter value is not valid. No loan was queried.";
export const LOANS_EMPTY = "No loan line matches these filters. A missing loan is not zero exposure.";
export const LOANS_NOTE =
  "Dates and amounts are as printed in each BDC's latest loaded filing. Loans are grouped by printed borrower name, ignoring punctuation and trading or former names in brackets. That is not a verified legal entity. A sponsor is a reviewed finding from its cited source. A borrower with no review shows Unknown. A listing is shown only after a reviewed filing states it. A borrower with no listing review shows no listing line.";
export const LOANS_TOTAL_NOTE =
  "Borrower rows summarize the loans matching your filters. A * marks a note: hover over it or open the row to read it. Total principal is calculated here, and is Unknown when any of those loans has no single reported amount. Spread and PIK show the lowest and highest reported rate. Value is fair value as a percentage of principal, both as reported by the BDC and often rounded. Amounts in other currencies are converted to US dollars at the Federal Reserve rate for the filing date and marked ≈. The BDC may have used a slightly different rate. Without a stated currency nothing is converted. Where the filing gives a full interest rate but no spread, that rate is shown and marked All-in rate. See filing means the loan has PIK but no separate spread is tagged. Non-accrual means the BDC marks the loan that way in its latest filing.";
export const LOANS_GONE_NOTE =
  "These lines were in the earlier filing but not the latest one. The loan may have been repaid, refinanced, sold, or renamed. Check before acting.";
export const LOANS_CHANGED_NOTE =
  "The same printed loan name shows a different maturity month in the latest filing. Check the filing before treating it as an extension.";

export const LOAN_VIEWS = [
  { value: "current", label: "In latest filing" },
  { value: "changed", label: "Maturity date changed" },
  { value: "gone", label: "No longer listed" },
] as const;
export const LOAN_YEARS = [
  { value: "2027-2028", label: "2027–2028" },
  { value: "2027", label: "2027" },
  { value: "2028", label: "2028" },
  { value: "all", label: "All years" },
] as const;

export type LoanView = (typeof LOAN_VIEWS)[number]["value"];
export type LoanYears = (typeof LOAN_YEARS)[number]["value"];
export type LoanFilters = { view: LoanView; years: LoanYears; cik: string; search: string; pik: boolean; nonAccrual: boolean };

/** label is the SEC ticker when sources agree on exactly one, otherwise the registrant name. */
export type Lender = { label: string; name: string };

export type LoanRow = {
  id: string;
  borrower: string;
  lender: Lender;
  loan: string;
  maturity: string;
  maturityNote: string | null;
  principal: string;
  /** US dollar amount of a principal reported in another currency, with the rate used. */
  converted: { amount: string; rate: string; url: string | null } | null;
  value: string;
  fairValue: string;
  spread: string;
  /** True when spread holds the full interest rate because no spread is tagged. */
  allIn: boolean;
  nonAccrual: boolean;
  pik: string;
  pikNote: string | null;
  reportDate: string;
  sourceUrl: string | null;
};

export type Summary = { text: string; note: string | null };

export type LoanGroup = {
  id: string;
  borrower: string;
  maturity: string;
  lastMaturity: string | null;
  lenders: Lender[];
  totals: string[];
  totalNote: string | null;
  value: string;
  nonAccrual: number;
  spread: Summary;
  pik: Summary;
  filing: Summary & { url: string | null };
  changed: boolean;
  /** Reviewed sponsor finding. Missing review is Unknown. */
  sponsor: { text: string; note: string | null; date: string | null; url: string | null };
  /** Reviewed listing. Missing review shows no listing line. */
  listing: { text: string; note: string | null; date: string | null; url: string | null } | null;
  loans: LoanRow[];
};

export type LoanCoverage = { cik: string; name: string; ticker: string | null; reportDate: string; comparedDate: string; lines: string; withMaturity: string; nonAccrual: string | null };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function one(value: string | string[] | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function parseLoanFilters(params: Record<string, string | string[] | undefined>): LoanFilters | null {
  const view = one(params.view) || "current";
  const years = one(params.years) || (view === "changed" ? "all" : "2027-2028");
  const cik = one(params.bdc);
  const search = one(params.q);
  if (!LOAN_VIEWS.some((item) => item.value === view) || !LOAN_YEARS.some((item) => item.value === years)) return null;
  if ((cik !== "" && !/^[0-9]{10}$/.test(cik)) || search.length > LOANS_SEARCH_LIMIT) return null;
  return { view: view as LoanView, years: years as LoanYears, cik, search, pik: one(params.pik) === "1", nonAccrual: one(params.nonaccrual) === "1" };
}

export function loansHref(filters: LoanFilters, page: number): string {
  const params = new URLSearchParams({ view: filters.view, years: filters.years });
  if (filters.cik !== "") params.set("bdc", filters.cik);
  if (filters.search !== "") params.set("q", filters.search);
  if (filters.pik) params.set("pik", "1");
  if (filters.nonAccrual) params.set("nonaccrual", "1");
  if (page > 1) params.set("page", String(page));
  return `/loans?${params.toString()}`;
}

export function maturityText(year: number | null, month: number | null, day: number | null): string {
  const name = month == null ? undefined : MONTHS[month - 1];
  if (year == null || name == null) return "Unknown";
  return day == null ? `${name} ${year}` : `${day} ${name} ${year}`;
}

/** Short form for a closed row: months only, and one year when both share it. The open row keeps the days. */
export function maturityRange(first: string, last: string | null): string {
  if (last == null) return first;
  const [from, to] = [first, last].map((date) => date.replace(/^\d{1,2} (?=[A-Z])/, ""));
  if (from === to) return from;
  const [fromMonth, fromYear] = from.split(" ");
  return fromYear != null && fromYear === to.split(" ")[1] ? `${fromMonth} – ${to}` : `${from} – ${to}`;
}

export function amountText(state: string, amount: string | null, currency: string | null): string {
  if (state === "MULTIPLE_VALUES") return "Multiple values";
  if (state !== "REPORTED" || amount == null || !/^-?\d+(\.\d+)?$/.test(amount)) return "Unknown";
  const [whole, fraction] = amount.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency ?? "Currency unknown"} ${grouped}${fraction ? `.${fraction}` : ""}`;
}

export function convertedText(amount: string | null): string {
  return `≈ ${amountText("REPORTED", amount, "USD")}`;
}

/** The published quote in its own direction, so it can be checked against the source page. */
export function rateText(rate: string | null, basis: string | null, currency: string | null, date: string | null): string {
  if (rate == null || currency == null || date == null || (basis !== "USD_PER_UNIT" && basis !== "UNITS_PER_USD")) return "Rate unknown";
  const [year, month, day] = date.split("-").map(Number);
  return `${rate} ${basis === "USD_PER_UNIT" ? `USD per ${currency}` : `${currency} per USD`}, ${maturityText(year, month, day)}`;
}

export function rateSourceUrl(url: string | null): string | null {
  return url != null && /^https:\/\/www\.federalreserve\.gov\/releases\/h10\/hist\/[a-z0-9_-]+\.htm$/.test(url) ? url : null;
}

export function percentText(state: string, percent: string | null, absent: string): string {
  if (state === "MULTIPLE_VALUES") return "Multiple values";
  return state === "REPORTED" && percent != null ? `${percent}%` : absent;
}

// Some filers tag a floating spread as PIK when all of it is paid in kind, so "Not reported" would be wrong there.
export function spreadText(state: string, percent: string | null, pikState: string): string {
  return percentText(state, percent, pikState === "NOT_TAGGED" ? "Not reported" : "See filing");
}

export const ALL_IN_NOTE = "All-in rate";

// The percentage is computed in SQL. Nothing is calculated across two currencies.
export function valueText(state: string | null, percent: string | null): string {
  if (state === "COMPUTED" && percent != null) return `${percent}%`;
  if (state === "NO_BALANCE") return "No balance";
  return state === "CURRENCY_DIFFERS" ? "Currency differs" : "Unknown";
}

const PERCENT = /^-?\d+(\.\d+)?%$/;

/** Lowest and highest printed rate. Null when no loan has a single reported rate. */
function rateRange(rates: string[]): { text: string; count: number } | null {
  const sorted = rates.filter((rate) => PERCENT.test(rate)).sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b));
  if (sorted.length === 0) return null;
  const [low, high] = [sorted[0], sorted[sorted.length - 1]];
  return { text: low === high ? low : `${low} – ${high}`, count: sorted.length };
}

export function spreadSummary(loans: Pick<LoanRow, "spread" | "allIn">[]): Summary {
  const rates = loans.map((loan) => loan.spread);
  const range = rateRange(loans.filter((loan) => !loan.allIn).map((loan) => loan.spread));
  const allIn = range == null ? rateRange(rates) : null;
  if (allIn != null) return { text: allIn.text, note: allIn.count < rates.length ? `${ALL_IN_NOTE} on ${allIn.count} of ${rates.length} loans` : ALL_IN_NOTE };
  if (range == null) return { text: rates.every((rate) => rate === rates[0]) ? rates[0] : "See filing", note: null };
  const missing = rates.length - range.count;
  return { text: range.text, note: missing > 0 ? `No single spread on ${missing} of ${rates.length} loans` : null };
}

export function pikSummary(rates: string[]): Summary {
  const range = rateRange(rates);
  if (range == null) return { text: rates.includes("Multiple values") ? "Multiple values" : "Not reported", note: null };
  return { text: range.text, note: range.count < rates.length ? `On ${range.count} of ${rates.length} loans` : null };
}

/** Links only when every loan comes from the same filing document. */
export function filingSummary(loans: Pick<LoanRow, "reportDate" | "sourceUrl">[]): LoanGroup["filing"] {
  const dates = [...new Set(loans.map((loan) => loan.reportDate))].sort();
  const documents = new Set(loans.map((loan) => loan.sourceUrl?.split("#")[0] ?? null));
  const [document] = documents;
  const url = documents.size > 1 || document == null ? null : loans.length === 1 ? loans[0].sourceUrl : document;
  const text = documents.size === 1 && document == null ? "Unavailable" : dates.join(", ");
  return { text, url, note: documents.size > 1 && !documents.has(null) ? `${documents.size} filings` : null };
}

const PIK_NOTES: Record<string, string> = {
  NEW: "New since last filing",
  HIGHER: "Higher than last filing",
  LOWER: "Lower than last filing",
};

export function maturityNote(change: string, prior: string | null): string | null {
  if (change === "LATER") return `Was ${prior ?? "Unknown"} (later)`;
  if (change === "EARLIER") return `Was ${prior ?? "Unknown"} (earlier)`;
  if (change === "NAME_NOT_IN_PRIOR") return "Loan name new in this filing";
  if (change === "BORROWER_NOT_IN_LATEST") return "Borrower not in latest filing";
  if (change === "LINE_NOT_IN_LATEST") return "Borrower still listed, this line is not";
  return null;
}

export function pikNote(change: string | null): string | null {
  return change == null ? null : (PIK_NOTES[change] ?? null);
}

/** Reviewed sponsor text. No row, or a name without a finding, stays Unknown. */
export function sponsorText(state: string | null, name: string | null): string {
  if (state === "NAMED" && name != null && name.trim() !== "") return name;
  if (state === "NOT_FOUND") return "Not found";
  if (state === "NO_PRIVATE_EQUITY_SPONSOR") return "No PE sponsor";
  return "Unknown";
}

/** Reviewed listing text. No row stays absent. */
export function listingText(value: string | null): string | null {
  return value != null && value.trim() !== "" ? value : null;
}

/** A sponsor source link is kept only when it is an https URL. */
export function sponsorSourceUrl(url: string | null): string | null {
  if (url == null) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.username === "" && parsed.password === "" ? url : null;
  } catch {
    return null;
  }
}

// The filing opens at the printed row when the row carries a tagged number.
export function loanSourceUrl(url: string | null, factId: string | null): string | null {
  const base = secUrl(url);
  if (base == null) return null;
  return factId != null && /^[A-Za-z0-9_.-]+$/.test(factId) ? `${base}#${factId}` : base;
}

// BXSL-style schedules print the loan type as a section heading instead of on the line.
export function loanText(instrument: string | null, section: string | null): string {
  if (instrument != null && instrument.trim() !== "") return instrument;
  const heading = section?.split(" - ")[0]?.trim();
  return heading ? heading : "Unknown";
}

const lettersOnly = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Says how a loan's own filing names the borrower when that differs from the row it is grouped under. */
export function listedAs(borrower: string, group: string): string | null {
  return lettersOnly(borrower) === lettersOnly(group) ? null : `Listed as ${borrower}`;
}

/** Page numbers to offer. null marks a gap. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: Math.max(pages, 0) }, (_, index) => index + 1);
  const wanted = [1, page - 1, page, page + 1, pages].filter((n) => n >= 1 && n <= pages);
  const kept = [...new Set(wanted)].sort((a, b) => a - b);
  return kept.flatMap((n, index) => (index > 0 && n - kept[index - 1] > 1 ? [null, n] : [n]));
}

export function countText(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}
