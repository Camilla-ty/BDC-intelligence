# 0025. US dollar amounts from Federal Reserve H.10 rates

## Status

Accepted

## Context

BXSL and OBDC print some principal amounts in the loan's own currency and fair value in US dollars.
Value as a percentage of principal could not be computed for those loans, and a borrower with several
currencies had no single total. The BXSL filing says it translates at the rate of the last business day
of the period, but does not print that rate.

## Decision

- The rate source is the Federal Reserve H.10 daily history, one page per currency:
  `https://www.federalreserve.gov/releases/h10/hist/dat00_{code}.htm`. The product owner approved this
  source on 2027-01-02. `raw.artifact` accepts that path for source type `FRB_H10_HISTORY` only.
- Each page prints its own quote unit, for example "Rates in Canadian dollars per U.S. dollar". A page
  with another unit line than expected is refused. Currencies read: AUD, CAD, DKK, EUR, GBP, NOK, SEK.
- The rate used is that of the filing's report date, or of the last published day in the week before it.
  `ND` is not a rate. A later day is never used.
- `npm run fx:refresh` stores only the rates that loaded loan lines need. Rates are append-only, with the
  printed text, the page, and a date anchor as evidence. The evidence level is `REGISTRY`, because the
  page is an official reference and not a filing.
- `registry.loan_line_usd` derives the US dollar amount. The printed amount and currency stay as they are
  and are shown with the rate, its date, and a link. Converted amounts are marked with "≈".
- Value uses the converted principal when fair value is in US dollars and principal is not. A borrower
  total is one dollar amount only when every loan in it has one. Otherwise currencies stay apart.

## Consequences

- The BDC may have used another rate, so a converted Value can differ by a fraction of a percent.
- A loan whose currency the filing does not state is not converted.
- After a new quarter is loaded, `fx:refresh` must run. Until then those loans show "Currency differs".
