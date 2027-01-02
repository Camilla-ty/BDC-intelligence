"use client";

import { Fragment, useState, type ReactNode } from "react";
import { StateText } from "@/components/StateText";
import { ALL_IN_NOTE, listedAs, maturityRange } from "@/lib/loan-maturities";
import type { Lender, LoanGroup, LoanRow } from "@/lib/loan-maturities";

// Borrower rows and loan rows share these columns, so every value lines up whichever borrowers are open.
const WIDTHS = ["w-[25.5%]", "w-[4.5%]", "w-[9%]", "w-[14%]", "w-[12%]", "w-[9.5%]", "w-[9.5%]", "w-[8%]", "w-[8%]"];
const CELL = "px-2 py-1.5";
const NUMBER = `${CELL} whitespace-nowrap md:text-right tabular-nums`;
const NOTE = "block whitespace-normal text-xs font-normal text-muted";
const BADGE = "inline-block whitespace-nowrap rounded border border-line bg-white px-1.5 text-xs leading-[18px] text-foreground";

/** A closed row keeps one line: its note becomes a marker outside the number, so figures stay aligned. */
function Noted({ note, open, children }: { note: string | null; open: boolean; children: ReactNode }) {
  return (
    <>
      <span className="relative inline-block" title={note ?? undefined}>
        {children}
        {note && !open ? (
          <>
            <span aria-hidden="true" className="absolute left-full top-0 font-normal leading-none text-muted">*</span>
            {" "}<span className="sr-only">{note}</span>
          </>
        ) : null}
      </span>
      {note && open ? <span className={NOTE}>{note}</span> : null}
    </>
  );
}

function LenderText({ lender }: { lender: Lender }) {
  return lender.label === lender.name
    ? <StateText text={lender.name} />
    : <abbr title={lender.name} className="no-underline">{lender.label}</abbr>;
}

const ALERT = "inline-block shrink-0 whitespace-nowrap rounded border border-amber-700/40 bg-amber-50 px-1.5 text-xs font-semibold leading-[18px] text-amber-900";

function RateText({ text, strong = false }: { text: string; strong?: boolean }) {
  const absent = ["Not reported", "See filing", "No balance", "Currency differs"].includes(text);
  return <span className={absent ? "text-muted" : strong ? "font-semibold" : undefined}>{text}</span>;
}

function LoanLine({ loan, borrower }: { loan: LoanRow; borrower: string }) {
  const listed = listedAs(loan.borrower, borrower);
  return (
    <tr className="border-b border-line bg-white align-top">
      <td data-label="Loan" className={`${CELL} pl-7`}>
        <span className="flex items-start justify-between gap-2">
          <span>
            <StateText text={loan.loan} />
            {listed ? <span className={NOTE}>{listed}</span> : null}
          </span>
          {loan.nonAccrual ? <span className={ALERT}>Non-accrual</span> : null}
        </span>
      </td>
      {/* The loan count applies to borrower rows only. */}
      <td className="max-md:hidden!" />
      <td data-label="Lender" className={CELL}><LenderText lender={loan.lender} /></td>
      <td data-label="Maturity" className={CELL}>
        <StateText text={loan.maturity} />
        {loan.maturityNote ? <span className={NOTE}>{loan.maturityNote}</span> : null}
      </td>
      <td data-label="Principal" className={NUMBER}>
        <StateText text={loan.principal} />
        {loan.converted ? (
          <span className={NOTE}>
            {loan.converted.amount}
            <br />
            {loan.converted.url ? <a href={loan.converted.url} target="_blank" rel="noreferrer" title="Federal Reserve H.10 rates" className="text-accent">{loan.converted.rate}</a> : loan.converted.rate}
          </span>
        ) : null}
      </td>
      <td data-label="Value" title={`Fair value: ${loan.fairValue}`} className={NUMBER}><RateText text={loan.value} /></td>
      <td data-label="Spread" className={NUMBER}>
        <RateText text={loan.spread} />
        {loan.allIn ? <span className={NOTE}>{ALL_IN_NOTE}</span> : null}
      </td>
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
      <table aria-label="Borrowers" className="record-table w-full min-w-[78rem] table-fixed border-collapse text-sm">
        <colgroup className="max-md:hidden">
          {WIDTHS.map((width, index) => <col key={index} className={width} />)}
        </colgroup>
        <thead>
          <tr className="border-b border-line text-left align-bottom text-xs font-semibold text-muted">
            <th scope="col" className={`${CELL} pl-7`}>Borrower / loan</th>
            <th scope="col" className={NUMBER}>Loans</th>
            <th scope="col" className={CELL}>Lender</th>
            <th scope="col" className={CELL}>Maturity</th>
            <th scope="col" className={NUMBER}>Principal<span className={NOTE}>Totals calculated</span></th>
            <th scope="col" title="Fair value as a percentage of principal, calculated" className={NUMBER}>Value %<span className={NOTE}>Calculated</span></th>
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
                    <span className="flex items-start justify-between gap-2">
                      <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined} className="flex min-w-0 gap-2 text-left font-semibold">
                        <span aria-hidden="true" className="w-3 shrink-0 text-muted">{open ? "▾" : "▸"}</span>
                        <span title={open ? undefined : group.borrower} className={open ? "min-w-0" : "min-w-0 md:truncate"}>{group.borrower}</span>
                      </button>
                      {group.nonAccrual > 0 ? (
                        <span className={ALERT}>Non-accrual{group.nonAccrual < group.loans.length ? ` ${group.nonAccrual} of ${group.loans.length}` : ""}</span>
                      ) : null}
                    </span>
                    <span className={`${NOTE} pl-5`}>
                      Sponsor: <StateText text={group.sponsor.text} />
                      {group.sponsor.url ? <> · <a href={group.sponsor.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="text-accent">Source</a></> : null}
                      {group.sponsor.date ? ` · ${group.sponsor.date}` : null}
                      {group.sponsor.note ? ` · ${group.sponsor.note}` : null}
                    </span>
                    {group.listing ? (
                      <span className={`${NOTE} pl-5`}>
                        Listed: <StateText text={group.listing.text} />
                        {group.listing.url ? <> · <a href={group.listing.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="text-accent">Listing source</a></> : null}
                        {group.listing.date ? ` · ${group.listing.date}` : null}
                        {group.listing.note ? ` · ${group.listing.note}` : null}
                      </span>
                    ) : null}
                  </td>
                  <td data-label="Loans" className={NUMBER}>{group.loans.length}</td>
                  <td data-label="Lender" className={CELL}>
                    {group.lenders.map((lender, index) => <Fragment key={lender.name}>{index > 0 ? ", " : ""}<LenderText lender={lender} /></Fragment>)}
                  </td>
                  <td data-label="Maturity" className={CELL}>
                    <span className="flex flex-wrap items-start gap-x-2">
                      <span title={group.lastMaturity && !open ? `${group.maturity} – ${group.lastMaturity}` : undefined}>
                        <StateText text={open && group.lastMaturity ? `${group.maturity} – ${group.lastMaturity}` : maturityRange(group.maturity, group.lastMaturity)} />
                      </span>
                      {group.changed ? <span className={BADGE}>Date changed</span> : null}
                    </span>
                  </td>
                  <td data-label="Total principal (calculated)" className={`${NUMBER} font-semibold`}>
                    <Noted note={group.totalNote} open={open}>
                      {/* One line per currency. An unknown currency may wrap instead of covering the next column. */}
                      {group.totals.map((total) => (
                        <span key={total} className={total.startsWith("Currency unknown") ? "block whitespace-normal" : "block"}><StateText text={total} /></span>
                      ))}
                    </Noted>
                  </td>
                  <td data-label="Value" className={`${NUMBER} font-semibold`}><RateText text={group.value} /></td>
                  <td data-label="Spread" className={NUMBER}>
                    <Noted note={group.spread.note} open={open}><RateText text={group.spread.text} /></Noted>
                  </td>
                  <td data-label="PIK" className={NUMBER}>
                    <Noted note={group.pik.note} open={open}><RateText text={group.pik.text} strong /></Noted>
                  </td>
                  <td data-label="Filing" className={NUMBER}>
                    <Noted note={group.filing.note} open={open}>{group.filing.url ? (
                      <a href={group.filing.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="text-accent">{group.filing.text}</a>
                    ) : <StateText text={group.filing.text} />}</Noted>
                  </td>
                </tr>
              </tbody>
              {open ? (
                <tbody id={panel} aria-label={`Loans to ${group.borrower}`}>
                  {group.loans.map((loan) => <LoanLine key={loan.id} loan={loan} borrower={group.borrower} />)}
                </tbody>
              ) : null}
            </Fragment>
          );
        })}
      </table>
    </div>
  );
}
