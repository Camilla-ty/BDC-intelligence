"use client";

import { Fragment, useState } from "react";
import { StateText } from "@/components/StateText";
import type { Lender, LoanGroup, LoanRow } from "@/lib/loan-maturities";

// Borrower rows and loan rows share these columns, so every value lines up whichever borrowers are open.
const WIDTHS = ["w-[27%]", "w-[5%]", "w-[10%]", "w-[15%]", "w-[14%]", "w-[10%]", "w-[10%]", "w-[9%]"];
const CELL = "px-2 py-1.5";
const NUMBER = `${CELL} whitespace-nowrap md:text-right tabular-nums`;
const NOTE = "block whitespace-normal text-xs font-normal text-muted";
const BADGE = "inline-block whitespace-nowrap rounded border border-line bg-white px-1.5 text-xs leading-[18px] text-foreground";

function LenderText({ lender }: { lender: Lender }) {
  return lender.label === lender.name
    ? <StateText text={lender.name} />
    : <abbr title={lender.name} className="no-underline">{lender.label}</abbr>;
}

function RateText({ text, strong = false }: { text: string; strong?: boolean }) {
  const absent = text === "Not reported" || text === "See filing";
  return <span className={absent ? "text-muted" : strong ? "font-semibold" : undefined}>{text}</span>;
}

function LoanLine({ loan }: { loan: LoanRow }) {
  return (
    <tr className="border-b border-line bg-white align-top">
      <td data-label="Loan" className={`${CELL} pl-7`}><StateText text={loan.loan} /></td>
      {/* The loan count applies to borrower rows only. */}
      <td className="max-md:hidden!" />
      <td data-label="Lender" className={CELL}><LenderText lender={loan.lender} /></td>
      <td data-label="Maturity" className={CELL}>
        <StateText text={loan.maturity} />
        {loan.maturityNote ? <span className={NOTE}>{loan.maturityNote}</span> : null}
      </td>
      <td data-label="Principal" className={NUMBER}><StateText text={loan.principal} /></td>
      <td data-label="Spread" className={NUMBER}><RateText text={loan.spread} /></td>
      <td data-label="PIK" className={NUMBER}>
        <RateText text={loan.pik} strong />
        {loan.pikNote ? <span className={NOTE}>{loan.pikNote}</span> : null}
      </td>
      <td data-label="Filing" className={NUMBER}>
        {loan.sourceUrl ? (
          <a href={loan.sourceUrl} target="_blank" rel="noreferrer" className="text-accent">{loan.reportDate}</a>
        ) : <StateText text="Unavailable" />}
      </td>
    </tr>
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
      <table aria-label="Borrowers" className="record-table w-full min-w-[72rem] table-fixed border-collapse text-sm">
        <colgroup className="max-md:hidden">
          {WIDTHS.map((width, index) => <col key={index} className={width} />)}
        </colgroup>
        <thead>
          <tr className="border-b border-line text-left align-bottom text-xs font-semibold text-muted">
            <th scope="col" className={`${CELL} pl-7`}>Borrower / loan</th>
            <th scope="col" className={NUMBER}>Loans</th>
            <th scope="col" className={CELL}>Lender</th>
            <th scope="col" className={CELL}>Maturity</th>
            <th scope="col" className={NUMBER}>Principal<span className={NOTE}>Borrower totals calculated</span></th>
            <th scope="col" className={NUMBER}>Spread</th>
            <th scope="col" className={NUMBER}>PIK</th>
            <th scope="col" className={NUMBER}>Filing</th>
          </tr>
        </thead>
        {groups.map((group) => {
          const open = opened.has(group.id);
          const panel = `loans-${group.id}`;
          return (
            <Fragment key={group.id}>
              <tbody>
                {/* The button carries the keyboard and screen-reader behaviour; its click reaches the row. */}
                <tr onClick={() => toggle(group.id)} className={`cursor-pointer border-b border-line align-top hover:bg-white ${open ? "bg-white" : ""}`}>
                  <td data-label="Borrower" className={CELL}>
                    <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined} className="flex gap-2 text-left font-semibold">
                      <span aria-hidden="true" className="w-3 shrink-0 text-muted">{open ? "▾" : "▸"}</span>
                      {group.borrower}
                    </button>
                  </td>
                  <td data-label="Loans" className={NUMBER}>{group.loans.length}</td>
                  <td data-label="Lender" className={CELL}>
                    {group.lenders.map((lender, index) => <Fragment key={lender.name}>{index > 0 ? ", " : ""}<LenderText lender={lender} /></Fragment>)}
                  </td>
                  <td data-label="Maturity" className={CELL}>
                    <StateText text={group.lastMaturity ? `${group.maturity} – ${group.lastMaturity}` : group.maturity} />
                    {group.changed ? <span className="block"><span className={BADGE}>Date changed</span></span> : null}
                  </td>
                  <td data-label="Total principal (calculated)" className={`${NUMBER} font-semibold`}>
                    {group.totals.map((total) => <span key={total} className="block"><StateText text={total} /></span>)}
                    {group.totalNote ? <span className={NOTE}>{group.totalNote}</span> : null}
                  </td>
                  <td data-label="Spread" className={NUMBER}>
                    <RateText text={group.spread.text} />
                    {group.spread.note ? <span className={NOTE}>{group.spread.note}</span> : null}
                  </td>
                  <td data-label="PIK" className={NUMBER}>
                    <RateText text={group.pik.text} strong />
                    {group.pik.note ? <span className={NOTE}>{group.pik.note}</span> : null}
                  </td>
                  <td data-label="Filing" className={NUMBER}>
                    {group.filing.url ? (
                      <a href={group.filing.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="text-accent">{group.filing.text}</a>
                    ) : <StateText text={group.filing.text} />}
                    {group.filing.note ? <span className={NOTE}>{group.filing.note}</span> : null}
                  </td>
                </tr>
              </tbody>
              {open ? (
                <tbody id={panel} aria-label={`Loans to ${group.borrower}`}>
                  {group.loans.map((loan) => <LoanLine key={loan.id} loan={loan} />)}
                </tbody>
              ) : null}
            </Fragment>
          );
        })}
      </table>
    </div>
  );
}
