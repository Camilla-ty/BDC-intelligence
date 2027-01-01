import Link from "next/link";
import { StateText } from "@/components/StateText";
import {
  LOAN_VIEWS, LOAN_YEARS, LOANS_CHANGED_NOTE, LOANS_EMPTY, LOANS_GONE_NOTE, LOANS_NOTE, loansHref, type LoanFilters,
} from "@/lib/loan-maturities";
import type { LoanList } from "@/server/load-loan-maturities";

const FIELD = "rounded-md border border-line bg-white px-2 py-1.5 text-sm";
const LABEL = "flex flex-col gap-1 text-xs font-semibold text-muted";
const HEAD = "py-1.5 pr-3 font-semibold";
const CELL = "py-1.5 pr-3";

export function LoanMaturities({
  list, filters, window,
}: {
  list: LoanList;
  filters: LoanFilters;
  window: { page: number; pastEnd: boolean; hasPrevious: boolean; hasNext: boolean };
}) {
  return (
    <section>
      <h1 className="text-lg font-semibold text-navy">Maturing loans</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">{LOANS_NOTE}</p>
      <form action="/loans" method="get" role="search" className="mt-4 flex flex-wrap items-end gap-2">
        <label className={LABEL}>Show
          <select name="view" defaultValue={filters.view} className={FIELD}>
            {LOAN_VIEWS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label className={LABEL}>Maturity
          <select name="years" defaultValue={filters.years} className={FIELD}>
            {LOAN_YEARS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label className={LABEL}>Lender
          <select name="bdc" defaultValue={filters.cik} className={FIELD}>
            <option value="">All loaded BDCs</option>
            {list.coverage.map((bdc) => <option key={bdc.cik} value={bdc.cik}>{bdc.name}</option>)}
          </select>
        </label>
        <label className={LABEL}>Borrower
          <input name="q" defaultValue={filters.search} maxLength={200} className={FIELD} />
        </label>
        <label className="flex items-center gap-2 py-1.5 text-sm">
          <input type="checkbox" name="pik" value="1" defaultChecked={filters.pik} /> PIK reported
        </label>
        <button type="submit" className="rounded-md bg-navy px-3 py-1.5 text-sm font-semibold text-white">Apply</button>
      </form>
      {filters.view === "gone" ? <p className="mt-3 max-w-3xl text-sm">{LOANS_GONE_NOTE}</p> : null}
      {filters.view === "changed" ? <p className="mt-3 max-w-3xl text-sm">{LOANS_CHANGED_NOTE}</p> : null}
      {list.error ? <p className="mt-6 text-sm">{list.error}</p> : null}
      {!list.error ? (
        <p className="mt-4 text-sm font-semibold text-navy">
          {list.total} loan lines · {list.borrowers} borrower names
        </p>
      ) : null}
      {!list.error && list.total === 0 ? <p className="mt-3 text-sm">{LOANS_EMPTY}</p> : null}
      {window.pastEnd ? (
        <p className="mt-3 text-sm">This page is past the last loan. <Link href={loansHref(filters, 1)} className="text-accent">First page</Link></p>
      ) : null}
      {list.rows.length > 0 ? (
        <div className="mt-2 overflow-x-auto">
          <table className="record-table w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className={HEAD}>Maturity</th>
                <th scope="col" className={HEAD}>Borrower</th>
                <th scope="col" className={HEAD}>Lender</th>
                <th scope="col" className={HEAD}>Loan</th>
                <th scope="col" className={`${HEAD} text-right`}>Principal</th>
                <th scope="col" className={`${HEAD} text-right`}>Spread</th>
                <th scope="col" className={HEAD}>PIK</th>
                <th scope="col" className="py-1.5 font-semibold">Source</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr key={row.id} className="border-b border-line align-top">
                  <td data-label="Maturity" className={`${CELL} whitespace-nowrap`}>
                    <StateText text={row.maturity} />
                    {row.maturityNote ? <span className="block whitespace-normal text-xs text-muted">{row.maturityNote}</span> : null}
                  </td>
                  <td data-label="Borrower" className={`${CELL} font-semibold`}>{row.borrower}</td>
                  <td data-label="Lender" className={CELL}>{row.lender}</td>
                  <td data-label="Loan" className={CELL}><StateText text={row.loan} /></td>
                  <td data-label="Principal" className={`${CELL} whitespace-nowrap text-right tabular-nums`}><StateText text={row.principal} /></td>
                  <td data-label="Spread" className={`${CELL} text-right tabular-nums`}><StateText text={row.spread} /></td>
                  <td data-label="PIK" className={`${CELL} whitespace-nowrap tabular-nums`}>
                    {row.pik}
                    {row.pikNote ? <span className="block text-xs text-muted">{row.pikNote}</span> : null}
                  </td>
                  <td data-label="Source" className="py-1.5 whitespace-nowrap">
                    {row.sourceUrl ? (
                      <a href={row.sourceUrl} target="_blank" rel="noreferrer" className="text-accent">{row.reportDate}</a>
                    ) : <StateText text="Unavailable" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {window.hasPrevious || window.hasNext ? (
        <p className="mt-3 text-sm">
          {window.hasPrevious ? <Link href={loansHref(filters, window.page - 1)} className="text-accent">Previous</Link> : <span className="text-muted">Previous</span>}
          {" · "}Page {window.page}{" · "}
          {window.hasNext ? <Link href={loansHref(filters, window.page + 1)} className="text-accent">Next</Link> : <span className="text-muted">Next</span>}
        </p>
      ) : null}
      {list.coverage.length > 0 ? (
        <div className="mt-6 text-xs text-muted">
          <p className="font-semibold">Coverage</p>
          {list.coverage.map((bdc) => (
            <p key={bdc.cik}>
              {bdc.name}: filing for {bdc.reportDate}, compared with {bdc.comparedDate}. Maturity read on {bdc.withMaturity} of {bdc.lines} loan lines.
            </p>
          ))}
          <p>Other BDCs are not loaded here. That is missing coverage, not zero exposure.</p>
        </div>
      ) : null}
    </section>
  );
}
