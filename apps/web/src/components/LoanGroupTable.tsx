"use client";

import { Fragment, useState } from "react";
import { StateText } from "@/components/StateText";
import { countText, type LoanGroup, type LoanRow } from "@/lib/loan-maturities";

const HEAD = "py-1.5 pr-3 font-semibold";
const CELL = "py-1.5 pr-3";
const BADGE = "inline-block whitespace-nowrap rounded border border-line bg-white px-1.5 py-0.5 text-xs text-foreground";

function LoanDetails({ borrower, loans }: { borrower: string; loans: LoanRow[] }) {
  return (
    <table aria-label={`Loans to ${borrower}`} className="record-table w-full border-collapse text-sm">
      <thead>
        <tr className="text-left text-xs text-muted">
          <th scope="col" className={HEAD}>Loan</th>
          <th scope="col" className={HEAD}>Lender</th>
          <th scope="col" className={HEAD}>Maturity</th>
          <th scope="col" className={`${HEAD} text-right`}>Principal</th>
          <th scope="col" className={`${HEAD} text-right`}>Spread</th>
          <th scope="col" className={HEAD}>PIK</th>
          <th scope="col" className={HEAD}>Filing</th>
        </tr>
      </thead>
      <tbody>
        {loans.map((loan) => (
          <tr key={loan.id} className="border-t border-line align-top">
            <td data-label="Loan" className={CELL}><StateText text={loan.loan} /></td>
            <td data-label="Lender" className={CELL}>{loan.lender}</td>
            <td data-label="Maturity" className={`${CELL} whitespace-nowrap`}>
              <StateText text={loan.maturity} />
              {loan.maturityNote ? <span className="block whitespace-normal text-xs text-muted">{loan.maturityNote}</span> : null}
            </td>
            <td data-label="Principal" className={`${CELL} whitespace-nowrap md:text-right tabular-nums`}><StateText text={loan.principal} /></td>
            <td data-label="Spread" className={`${CELL} md:text-right tabular-nums`}><StateText text={loan.spread} /></td>
            <td data-label="PIK" className={`${CELL} whitespace-nowrap tabular-nums`}>
              {loan.pik}
              {loan.pikNote ? <span className="block text-xs text-muted">{loan.pikNote}</span> : null}
            </td>
            <td data-label="Filing" className={`${CELL} whitespace-nowrap`}>
              {loan.sourceUrl ? (
                <a href={loan.sourceUrl} target="_blank" rel="noreferrer" className="text-accent">{loan.reportDate}</a>
              ) : <StateText text="Unavailable" />}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function LoanGroupTable({ groups }: { groups: LoanGroup[] }) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setOpened((before) => {
    const next = new Set(before);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <div className="mt-2 overflow-x-auto">
      <table aria-label="Borrowers" className="record-table w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th scope="col" className={HEAD}>Borrower</th>
            <th scope="col" className={HEAD}>Earliest maturity</th>
            <th scope="col" className={`${HEAD} text-right`}>Loans</th>
            <th scope="col" className={HEAD}>Lender</th>
            <th scope="col" className={`${HEAD} text-right`}>Total principal (calculated)</th>
            <th scope="col" className={HEAD}>Flags</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => {
            const open = opened.has(group.id);
            const panel = `loans-${group.id}`;
            return (
              <Fragment key={group.id}>
                {/* The button carries the keyboard and screen-reader behaviour; its click reaches the row. */}
                <tr onClick={() => toggle(group.id)} className={`cursor-pointer border-b border-line align-top hover:bg-white ${open ? "bg-white" : ""}`}>
                  <td data-label="Borrower" className={CELL}>
                    <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined} className="flex gap-2 text-left font-semibold">
                      <span aria-hidden="true" className="w-3 shrink-0 text-muted">{open ? "▾" : "▸"}</span>
                      {group.borrower}
                    </button>
                  </td>
                  <td data-label="Earliest maturity" className={`${CELL} whitespace-nowrap`}>
                    <StateText text={group.maturity} />
                    {group.lastMaturity ? <span className="block text-xs text-muted">Latest: {group.lastMaturity}</span> : null}
                  </td>
                  <td data-label="Loans" className={`${CELL} md:text-right tabular-nums`}>{group.loans.length}</td>
                  <td data-label="Lender" className={CELL}>{group.lender}</td>
                  <td data-label="Total principal (calculated)" className={`${CELL} whitespace-nowrap md:text-right tabular-nums`}>
                    {group.totals.map((total) => <span key={total} className="block"><StateText text={total} /></span>)}
                    {group.totalNote ? <span className="block whitespace-normal text-xs text-muted">{group.totalNote}</span> : null}
                  </td>
                  <td data-label="Flags" className={CELL}>
                    <span className="flex flex-wrap gap-1">
                      {group.pik ? <span className={BADGE}>PIK reported</span> : null}
                      {group.changed ? <span className={BADGE}>Date changed</span> : null}
                    </span>
                  </td>
                </tr>
                {open ? (
                  <tr id={panel} className="border-b border-line bg-white">
                    <td colSpan={6} className="py-2 md:pl-8">
                      <p className="sr-only">{countText(group.loans.length, "loan", "loans")}</p>
                      <LoanDetails borrower={group.borrower} loans={group.loans} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
