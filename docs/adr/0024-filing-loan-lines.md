# 0024. Loan lines and maturities read from filing tables

## Status

Accepted

## Context

The product's main list is loans maturing in a chosen period. Several large BDCs print a
maturity for every loan but do not tag it, so the SEC's BDC data sets contain no maturity for
them. The filing's schedule of investments is inline XBRL: each printed row carries the
`contextRef` of exactly one investment.

## Decision

- `npm run loans:refresh` reads the submissions file and the primary document of the two latest
  10-Q or 10-K report dates of each listed CIK, using only the S5 and S7 sources in
  `docs/SOURCE_SCHEMAS.md`. It keeps its own git-ignored store. Amendments are not selected.
- `obs.filing_loan_line` holds one row per loan-like investment context at the filing's period
  end. The maturity is the date printed in the Maturity column of the row with that context.
  A month stays a month. A missing date is `UNAVAILABLE`; conflicting dates are `UNRESOLVED`.
- Principal, spread, and PIK come from tagged facts on the same context. Disagreeing facts are
  `MULTIPLE_VALUES`. An untagged value is `NOT_TAGGED`, never zero.
- `borrower_text` is printed text. It is not a legal entity, and no resolution is written.
- `registry.loan_maturity_list` compares the latest filing with the one before it by printed name.
  This is not instrument continuity (G-15). Because a BDC can renumber its loans, a changed date
  is stated only when no line of that borrower already had the new month or still has the old one.
- The page groups lines by printed borrower name, ignoring punctuation and a bracketed "(dba …)" or
  "(f/k/a …)" name, which some BDCs add and others leave out. The bracketed name stays visible and
  searchable, and a loan whose filing names the borrower differently says so. That is a display grouping,
  not an entity decision. Total principal is an exact SQL sum per currency over the lines matching the
  filters, and is Unknown when any of those lines has no single reported amount.
- A borrower row also shows the lowest and highest reported spread and PIK rate, and says how many of
  its loans have none. A lender is shown by its SEC ticker when current sources agree on exactly one,
  otherwise by its full name.
- A spread that is not tagged reads "Not reported", or "See filing" when the loan has PIK. In the June
  and September 2026 filings, 143 of 162 untagged spreads are not printed either. The other 19 are OBDC
  loans whose whole floating spread is paid in kind and tagged as PIK.
- Non-accrual is the filer's own footnote "on non-accrual status as of" the filing's period end, linked
  by `ix:relationship` to a fact of that loan (`docs/SOURCE_SCHEMAS.md` 8.1). A filing without that
  footnote gives `UNAVAILABLE`, which is not the same as accruing.
- Value is reported fair value divided by reported principal, computed in SQL and rounded to a whole
  percent. Across two currencies it uses the converted principal of ADR 0025. It is not computed without a balance, or with a missing input.
- When no spread is tagged but a full interest rate is, the page shows that rate as "All-in rate". It is
  not called fixed, because no tag says so.
- When the printed row shows another currency than the tag, the printed currency is used and the tag is
  kept in `principal_currency_tagged`. Nine OBDC loans in the September 2026 filing need this. Six more
  are tagged EUR or GBP on rows that print no currency. The filing states no default, so those stay unknown.
- A line missing from the latest filing is shown as no longer listed, never as repaid.

## Consequences

- BDCs without tagged maturities can be listed, with a link to the printed row.
- A filing whose rows carry no context, or whose heading is not a known Maturity heading, gives
  `UNAVAILABLE` dates. Each new BDC needs its coverage checked before it is shown.
- OPEN QUESTION: matching one borrower across BDCs is not part of this. A reviewed sponsor finding is ADR 0026.
