# 0027. Reviewed listing findings on the loan list

## Status

Accepted

## Context

Some borrowers on the maturing-loan list are public companies. The sponsor line can say
No PE sponsor without saying that the shares are listed. A listing is a separate fact from
a sponsor. The printed borrower name is not a resolved legal entity. A listing is shown
only after a reviewed filing cover states the registrant, the trading symbol, and the
exchange.

## Decision

- The product owner approved showing a reviewed listing under the borrower name on
  2027-01-02. A borrower with no listing review shows no listing line. Absence is not a
  finding that the borrower is private.
- `obs.borrower_listing` is append-only. One current row belongs to one printed-name
  grouping key, the same key the loan list uses. The key is not a legal entity and not a
  CIK. CIK stays on the filing registrant (G-09).
- A stored listing is MATCHED. The row keeps the registrant name, exchange, and symbol as
  printed, plus the reviewed display text, the source URL, the source date when the filing
  states one, the quoted cover text, and evidence on the stored filing. The filing is S7.
- The loan list shows the listing, its source link, and any status note. The web layer does
  not look up a listing. A listing is not inferred from a company name, a ticker file, or a
  sponsor finding.

## Consequences

- Listing text appears only after a reviewed row is loaded.
- A later correction supersedes the earlier row. The earlier row stays queryable.
- A printed name that includes more than the listed registrant keeps a status note that
  names the listed registrant. The extra name is not treated as listed.
