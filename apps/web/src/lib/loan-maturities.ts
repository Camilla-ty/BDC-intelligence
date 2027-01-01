import { PAGE_SIZE, secUrl } from "@/lib/portfolios";

export const LOANS_PAGE_SIZE = PAGE_SIZE;
export const LOANS_SEARCH_LIMIT = 200;
export const LOANS_READ_ERROR = "The loan list could not be read.";
export const LOANS_INVALID_FILTER = "A filter value is not valid. No loan was queried.";
export const LOANS_EMPTY = "No loan line matches these filters. A missing loan is not zero exposure.";
export const LOANS_NOTE =
  "Dates and amounts are as printed in each BDC's latest loaded filing. Loans are grouped by printed borrower name, which is not a verified legal entity.";
export const LOANS_TOTAL_NOTE =
  "Total principal is calculated here from the loans matching your filters. It is Unknown when any of those loans has no single reported amount.";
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
export type LoanFilters = { view: LoanView; years: LoanYears; cik: string; search: string; pik: boolean };

export type LoanRow = {
  id: string;
  borrower: string;
  lender: string;
  loan: string;
  maturity: string;
  maturityNote: string | null;
  principal: string;
  spread: string;
  pik: string;
  pikNote: string | null;
  reportDate: string;
  sourceUrl: string | null;
};

export type LoanGroup = {
  id: string;
  borrower: string;
  maturity: string;
  lastMaturity: string | null;
  lender: string;
  totals: string[];
  totalNote: string | null;
  pik: boolean;
  changed: boolean;
  loans: LoanRow[];
};

export type LoanCoverage = { cik: string; name: string; reportDate: string; comparedDate: string; lines: string; withMaturity: string };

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
  return { view: view as LoanView, years: years as LoanYears, cik, search, pik: one(params.pik) === "1" };
}

export function loansHref(filters: LoanFilters, page: number): string {
  const params = new URLSearchParams({ view: filters.view, years: filters.years });
  if (filters.cik !== "") params.set("bdc", filters.cik);
  if (filters.search !== "") params.set("q", filters.search);
  if (filters.pik) params.set("pik", "1");
  if (page > 1) params.set("page", String(page));
  return `/loans?${params.toString()}`;
}

export function maturityText(year: number | null, month: number | null, day: number | null): string {
  const name = month == null ? undefined : MONTHS[month - 1];
  if (year == null || name == null) return "Unknown";
  return day == null ? `${name} ${year}` : `${day} ${name} ${year}`;
}

export function amountText(state: string, amount: string | null, currency: string | null): string {
  if (state === "MULTIPLE_VALUES") return "Multiple values";
  if (state !== "REPORTED" || amount == null || !/^-?\d+(\.\d+)?$/.test(amount)) return "Unknown";
  const [whole, fraction] = amount.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency ?? "Currency unknown"} ${grouped}${fraction ? `.${fraction}` : ""}`;
}

export function percentText(state: string, percent: string | null, absent: string): string {
  if (state === "MULTIPLE_VALUES") return "Multiple values";
  return state === "REPORTED" && percent != null ? `${percent}%` : absent;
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
