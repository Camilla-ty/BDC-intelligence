import Link from "next/link";
import { LoanFilterBar } from "@/components/LoanFilterBar";
import { LoanGroupTable } from "@/components/LoanGroupTable";
import {
  countText, LOANS_CHANGED_NOTE, LOANS_EMPTY, LOANS_GONE_NOTE, LOANS_NOTE, LOANS_PAGE_SIZE, LOANS_TOTAL_NOTE, loansHref, pageNumbers,
  type LoanFilters,
} from "@/lib/loan-maturities";
import type { LoanList } from "@/server/load-loan-maturities";

type PageWindow = { page: number; start: number; end: number; pastEnd: boolean; hasPrevious: boolean; hasNext: boolean };

const STEP = "rounded-md border border-line px-2.5 py-1";

function Pager({ label, filters, window, borrowers, loans }: {
  label: string; filters: LoanFilters; window: PageWindow; borrowers: number; loans: number;
}) {
  const pages = Math.ceil(borrowers / LOANS_PAGE_SIZE);
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
      <p>
        <span className="font-semibold text-navy">
          Showing {window.start + 1}–{window.end} of {countText(borrowers, "borrower", "borrowers")}
        </span>
        <span className="text-muted"> · {countText(loans, "loan", "loans")} in total</span>
      </p>
      {pages > 1 ? (
        <nav aria-label={label} className="flex flex-wrap items-center gap-1">
          {window.hasPrevious
            ? <Link href={loansHref(filters, window.page - 1)} className={`${STEP} bg-white text-accent`}>‹ Previous</Link>
            : <span aria-disabled="true" className={`${STEP} text-muted opacity-50`}>‹ Previous</span>}
          {pageNumbers(window.page, pages).map((n, index) => {
            if (n == null) return <span key={`gap-${index}`} className="px-1 text-muted">…</span>;
            return n === window.page
              ? <span key={n} aria-current="page" className={`${STEP} border-navy bg-navy font-semibold text-white`}>{n}</span>
              : <Link key={n} href={loansHref(filters, n)} aria-label={`Page ${n}`} className={`${STEP} bg-white text-accent`}>{n}</Link>;
          })}
          {window.hasNext
            ? <Link href={loansHref(filters, window.page + 1)} className={`${STEP} bg-white text-accent`}>Next ›</Link>
            : <span aria-disabled="true" className={`${STEP} text-muted opacity-50`}>Next ›</span>}
        </nav>
      ) : null}
    </div>
  );
}

export function LoanMaturities({ list, filters, window }: { list: LoanList; filters: LoanFilters; window: PageWindow }) {
  const pager = { filters, window, borrowers: list.borrowers, loans: list.total };
  return (
    <section>
      <h1 className="text-lg font-semibold text-navy">Maturing loans</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">{LOANS_NOTE}</p>
      <LoanFilterBar filters={filters} lenders={list.coverage.map(({ cik, name, ticker }) => ({ cik, name: ticker ? `${ticker} · ${name}` : name }))} />
      {filters.view === "gone" ? <p className="mt-3 max-w-3xl text-sm">{LOANS_GONE_NOTE}</p> : null}
      {filters.view === "changed" ? <p className="mt-3 max-w-3xl text-sm">{LOANS_CHANGED_NOTE}</p> : null}
      {list.error ? <p className="mt-6 text-sm">{list.error}</p> : null}
      {!list.error && list.total === 0 ? <p className="mt-4 text-sm">{LOANS_EMPTY}</p> : null}
      {window.pastEnd ? (
        <p className="mt-4 text-sm">This page is past the last borrower. <Link href={loansHref(filters, 1)} className="text-accent">First page</Link></p>
      ) : null}
      {list.groups.length > 0 ? (
        <>
          <Pager label="Pages, top" {...pager} />
          <LoanGroupTable groups={list.groups} />
          <Pager label="Pages, bottom" {...pager} />
        </>
      ) : null}
      {list.coverage.length > 0 ? (
        <div className="mt-6 text-xs text-muted">
          <p>{LOANS_TOTAL_NOTE}</p>
          <p className="mt-2 font-semibold">Coverage</p>
          {list.coverage.map((bdc) => (
            <p key={bdc.cik}>
              {bdc.ticker ? `${bdc.ticker} (${bdc.name})` : bdc.name}: filing for {bdc.reportDate}, compared with {bdc.comparedDate}. Maturity read on {bdc.withMaturity} of {bdc.lines} loan lines.{" "}
              {bdc.nonAccrual == null ? "Non-accrual status could not be read." : `${bdc.nonAccrual} marked non-accrual.`}
            </p>
          ))}
          <p>Other BDCs are not loaded here. That is missing coverage, not zero exposure.</p>
        </div>
      ) : null}
    </section>
  );
}
