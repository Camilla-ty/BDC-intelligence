"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LOAN_VIEWS, LOAN_YEARS, LOANS_SEARCH_LIMIT, loansHref, type LoanFilters, type LoanView, type LoanYears } from "@/lib/loan-maturities";

const FIELD = "rounded-md border border-line bg-white px-2 py-1.5 text-sm text-foreground";
const LABEL = "flex flex-col gap-1 text-xs font-semibold text-muted";
const SEARCH_DELAY_MS = 400;

const hrefFor = (filters: LoanFilters) => loansHref({ ...filters, search: filters.search.trim() }, 1);

/** Each choice reloads the list. Typing waits for a short pause; Enter searches at once. */
export function LoanFilterBar({ filters, lenders }: { filters: LoanFilters; lenders: { cik: string; name: string }[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState(filters);
  const [loaded, setLoaded] = useState(hrefFor(filters));
  const [sent, setSent] = useState(loaded);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Back, Forward, or a link changed the filters: show them. Our own request must not undo newer typing.
  const current = hrefFor(filters);
  if (current !== loaded) {
    setLoaded(current);
    if (current !== sent) {
      setSent(current);
      setDraft(filters);
    }
  }

  const stopTimer = () => {
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => () => {
    if (timer.current != null) clearTimeout(timer.current);
  }, []);

  const go = (next: LoanFilters) => {
    stopTimer();
    const href = hrefFor(next);
    setSent(href);
    startTransition(() => router.push(href));
  };
  const choose = (change: Partial<LoanFilters>) => {
    const next = { ...draft, ...change };
    setDraft(next);
    go(next);
  };
  const type = (search: string) => {
    const next = { ...draft, search };
    setDraft(next);
    stopTimer();
    timer.current = setTimeout(() => go(next), SEARCH_DELAY_MS);
  };

  return (
    <form
      action="/loans"
      method="get"
      role="search"
      className="mt-4 flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        go(draft);
      }}
    >
      <label className={LABEL}>Show
        <select name="view" value={draft.view} onChange={(event) => choose({ view: event.target.value as LoanView })} className={FIELD}>
          {LOAN_VIEWS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className={LABEL}>Maturity
        <select name="years" value={draft.years} onChange={(event) => choose({ years: event.target.value as LoanYears })} className={FIELD}>
          {LOAN_YEARS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className={LABEL}>Lender
        <select name="bdc" value={draft.cik} onChange={(event) => choose({ cik: event.target.value })} className={FIELD}>
          <option value="">All loaded BDCs</option>
          {lenders.map((bdc) => <option key={bdc.cik} value={bdc.cik}>{bdc.name}</option>)}
        </select>
      </label>
      <label className={LABEL}>Borrower
        <input name="q" type="search" placeholder="Search by name" value={draft.search} maxLength={LOANS_SEARCH_LIMIT} onChange={(event) => type(event.target.value)} className={FIELD} />
      </label>
      <label className="flex items-center gap-2 py-1.5 text-sm">
        <input type="checkbox" name="pik" value="1" checked={draft.pik} onChange={(event) => choose({ pik: event.target.checked })} /> PIK reported
      </label>
      <label className="flex items-center gap-2 py-1.5 text-sm">
        <input type="checkbox" name="nonaccrual" value="1" checked={draft.nonAccrual} onChange={(event) => choose({ nonAccrual: event.target.checked })} /> Non-accrual
      </label>
      <span role="status" className="py-1.5 text-sm text-muted">{pending ? "Updating…" : ""}</span>
    </form>
  );
}
