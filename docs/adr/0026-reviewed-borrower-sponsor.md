# 0026. Reviewed sponsor findings on the loan list

## Status

Accepted

## Context

The maturing-loan list groups loans by the borrower name printed in the filing. That name is
not a resolved legal entity. Customers asked who owns the borrower. The filing usually names
the lender, and it names an owner only when the filing itself shows equity or affiliation.
A sponsor found on a company page, a sponsor portfolio, or a later sale release is a separate
reviewed finding. An unreviewed borrower must stay Unknown.

## Decision

- The product owner approved showing a reviewed sponsor finding under the borrower name on
  2027-01-02. A borrower with no current review shows Unknown.
- `obs.borrower_sponsor` is append-only. One current row belongs to one printed-name grouping
  key, the same key the loan list uses. The key is not a legal entity and not an economic group.
- A finding is `NAMED`, `NOT_FOUND`, or `NO_PRIVATE_EQUITY_SPONSOR`. `NAMED` keeps the sponsor
  text. The other two keep no sponsor name. Resolution uses MATCHED, PROBABLE, UNRESOLVED, or
  REJECTED. A missing row is Unknown, not Not found.
- Every finding keeps the source URL, the source date when the page states one, the quoted
  text, and evidence on the stored page. The page is source `S15`. It is not a filing.
- The loan list shows the finding, the source link, and any status note, such as a completed
  sale or a sale that has not closed. The web layer does not look up a sponsor.

## Consequences

- Sponsor names appear only after a reviewed row is loaded. Until then the line reads Unknown.
- A later correction supersedes the earlier row. The earlier row stays queryable.
- Matching one borrower across BDCs remains a separate open question.
