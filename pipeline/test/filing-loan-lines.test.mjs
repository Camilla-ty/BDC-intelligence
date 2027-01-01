import assert from "node:assert/strict";
import test from "node:test";
import { borrowerText, extractFilingLoanLines, scaledDecimal } from "../extract/filing-loan-lines.mjs";
import { recentPeriodicFilings } from "../loan-maturities.mjs";

const PERIOD = "2099-09-30";
const context = (id, name, date = PERIOD, extra = "") => `<xbrli:context id="${id}"><xbrli:entity><xbrli:segment><xbrldi:typedMember dimension="us-gaap:InvestmentIdentifierAxis"><us-gaap:x.domain>${name}</us-gaap:x.domain></xbrldi:typedMember>${extra}</xbrli:segment></xbrli:entity><xbrli:period><xbrli:instant>${date}</xbrli:instant></xbrli:period></xbrli:context>`;
const fact = (id, ctx, name, text, attrs = "") => `<ix:nonFraction id="${id}" contextRef="${ctx}" name="us-gaap:${name}" ${attrs}>${text}</ix:nonFraction>`;
const spread = (id, ctx, text) => fact(id, ctx, "InvestmentBasisSpreadVariableRate", text, 'unitRef="pure" scale="-2"');
const principal = (id, ctx, text, unit = "usd") => fact(id, ctx, "InvestmentOwnedBalancePrincipalAmount", text, `unitRef="${unit}" scale="3"`);
const UNITS = '<xbrli:unit id="usd"><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit><xbrli:unit id="eur"><xbrli:measure>iso4217:EUR</xbrli:measure></xbrli:unit>';
const HEAD = '<tr><td>Company</td><td colspan="2">Acquisition Date</td><td>Maturity Date (1)</td><td>Par</td></tr>';
const row = (name, acquired, maturity, facts) => `<tr><td>${name}</td><td/><td>${acquired}</td><td>${maturity}</td><td>${facts}</td></tr>`;
const doc = (contexts, rows) => `${contexts.join("")}${UNITS}<table>${HEAD}${rows.join("")}</table>`;
const read = (contexts, rows) => extractFilingLoanLines(doc(contexts, rows), PERIOD);

test("reads the Maturity column by row context and never the acquisition date", () => {
  const [line] = read(
    [context("c-1", "TEST BORROWER A | First lien loan | Non-Affiliated"), context("c-2", "TEST BORROWER A | First lien loan | Non-Affiliated", "2098-12-31")],
    [row("TEST BORROWER A (3)(4)", "01/2090", "04/2099", `${spread("f-1", "c-1", "5.25")}</td><td>\u20ac</td><td>${principal("f-2", "c-1", "1,000", "eur")}`),
      row("TEST BORROWER A", "01/2090", "05/2099", spread("f-3", "c-2", "5.25"))],
  );
  assert.deepEqual(line.maturity, { state: "MONTH", raw: "04/2099", year: 2099, month: 4, day: null });
  assert.equal(line.borrower, "TEST BORROWER A");
  assert.equal(line.instrument, "First lien loan");
  assert.equal(line.spread.value, "0.0525");
  assert.deepEqual([line.principal.value, line.principal.currency], ["1000000", "EUR"]);
  assert.equal(line.pik.state, "NOT_TAGGED");
  assert.equal(line.sourceFactId, "f-1");
});

test("keeps only the filing period and leaves a missing or conflicting date unselected", () => {
  const lines = read(
    [context("c-1", "TEST BORROWER A | Term loan"), context("c-2", "TEST BORROWER B | Term loan"), context("c-3", "TEST BORROWER C | Term loan", "2098-12-31")],
    [row("A", "01/2090", "N/A", spread("f-1", "c-1", "5.00")), row("B", "01/2090", "04/2099", spread("f-2", "c-2", "5.00")),
      row("B", "01/2090", "05/2099", spread("f-3", "c-2", "5.00")), row("C", "01/2090", "05/2099", spread("f-4", "c-3", "5.00"))],
  );
  assert.deepEqual(lines.map((l) => [l.contextId, l.maturity.state, l.maturity.raw]), [["c-1", "UNAVAILABLE", null], ["c-2", "UNRESOLVED", "04/2099 | 05/2099"]]);
});

test("does not list equity, a second dimension, or a row that mixes two contexts as a dated loan", () => {
  const second = '<xbrldi:explicitMember dimension="us-gaap:RangeAxis">us-gaap:MaximumMember</xbrldi:explicitMember>';
  const lines = read(
    [context("c-1", "TEST BORROWER A | Preferred stock"), context("c-2", "TEST BORROWER B | Term loan", PERIOD, second), context("c-3", "TEST BORROWER C | Term loan"), context("c-4", "TEST BORROWER D | Term loan")],
    [row("A", "01/2090", "04/2099", spread("f-1", "c-1", "5.00")), row("B", "01/2090", "04/2099", spread("f-2", "c-2", "5.00")),
      row("C", "01/2090", "04/2099", spread("f-3", "c-3", "5.00") + spread("f-4", "c-4", "5.00"))],
  );
  assert.deepEqual(lines.map((l) => [l.contextId, l.maturity.state]), [["c-3", "UNAVAILABLE"], ["c-4", "UNAVAILABLE"]]);
});

test("reports facts that disagree on one context as multiple values", () => {
  const [line] = read([context("c-1", "TEST BORROWER A | Term loan")],
    [row("A", "01/2090", "04/2099", spread("f-1", "c-1", "5.00") + principal("f-2", "c-1", "1") + principal("f-3", "c-1", "2"))]);
  assert.equal(line.principal.state, "MULTIPLE_VALUES");
  assert.equal(line.principal.value, null);
});

test("reads non-accrual only from a linked footnote for this period end", () => {
  const body = (notes) => doc(
    [context("c-1", "TEST BORROWER A | Term loan"), context("c-2", "TEST BORROWER B | Term loan")],
    [row("A", "01/2090", "04/2099", principal("f-1", "c-1", "10")), row("B", "01/2090", "04/2099", principal("f-2", "c-2", "10"))],
  ) + notes;
  const note = (id, text) => `<ix:footnote id="${id}">${text}</ix:footnote>`;
  const link = (from, to) => `<ix:relationship fromRefs="${from}" toRefs="${to}"/>`;
  const states = (notes) => extractFilingLoanLines(body(notes), PERIOD).map((l) => l.accrual.state);
  assert.deepEqual(states(note("fn-1", "Loan was on non-accrual status as of September 30, 2099.") + link("f-1", "fn-1")), ["NON_ACCRUAL", "NOT_MARKED"]);
  assert.deepEqual(states(note("fn-1", "Loan was on non-accrual status as of December 31, 2098.") + link("f-1", "fn-1")), ["UNAVAILABLE", "UNAVAILABLE"]);
  assert.deepEqual(states(note("fn-1", "A portion of this loan was on non-accrual status as of September 30, 2099.") + link("f-1", "fn-1")), ["UNAVAILABLE", "UNAVAILABLE"]);
});

test("reads fair value and the all-in rate with their own states", () => {
  const [line] = read([context("c-1", "TEST BORROWER A | Term loan")], [row("A", "01/2090", "04/2099", principal("f-1", "c-1", "10")
    + fact("f-2", "c-1", "InvestmentOwnedAtFairValue", "7.8", 'unitRef="usd" scale="3"') + fact("f-3", "c-1", "InvestmentInterestRate", "9.75", 'unitRef="pure" scale="-2"'))]);
  assert.deepEqual([line.fairValue.value, line.fairValue.currency, line.interestRate.value], ["7800", "USD", "0.0975"]);
  assert.equal(line.spread.state, "NOT_TAGGED");
});

test("does not trust a currency tag that the printed row contradicts", () => {
  const currency = (name, symbol, unit) => {
    const [line] = read([context("c-1", name)], [row("A", "01/2090", "04/2099", `${symbol}</td><td>${principal("f-1", "c-1", "10", unit)}`)]);
    return [line.principal.currency, line.principal.currencyTagged];
  };
  assert.deepEqual(currency("TEST BORROWER A | Term loan", "\u20ac", "usd"), ["EUR", "USD"]);
  assert.deepEqual(currency("TEST BORROWER A | Term loan", "\u20ac</td><td>\u00a3", "usd"), [null, "USD"]);
  assert.deepEqual(currency("TEST BORROWER A | Term loan", "\u20ac", "eur"), ["EUR", null]);
  assert.deepEqual(currency("TEST BORROWER A | Term loan", "$", "usd"), ["USD", null]);
  assert.deepEqual(currency("TEST BORROWER A | Term loan", "", "eur"), [null, "EUR"]);
  assert.deepEqual(currency("TEST BORROWER A | Term loan", "EUR", "eur"), ["EUR", null]);
});

test("removes a line number only when the printed name confirms it", () => {
  assert.equal(borrowerText("TEST BORROWER A 2 | Non-Affiliated Issuer", ["TEST BORROWER A (4)(5)"]), "TEST BORROWER A");
  assert.equal(borrowerText("TEST NEWCO 2 | Term loan", ["TEST NEWCO 2"]), "TEST NEWCO 2");
  assert.equal(borrowerText("TEST BORROWER A, LLC, | Term loan", []), "TEST BORROWER A, LLC");
  assert.equal(borrowerText("TEST BORROWER A, LLC, First lien senior secured loan 4 | Affiliated Issuer", []), "TEST BORROWER A, LLC");
});

test("applies the iXBRL scale and sign as exact decimal text", () => {
  assert.equal(scaledDecimal("41.9", "6"), "41900000");
  assert.equal(scaledDecimal("10.50", "-2"), "0.105");
  assert.equal(scaledDecimal("1,234", "3", "-"), "-1234000");
  assert.equal(scaledDecimal("\u2014", "3"), "0");
  assert.equal(scaledDecimal("n/a", "3"), null);
});

test("selects the two latest report dates and ignores amendments", () => {
  const recent = {
    accessionNumber: ["0000000000-99-000004", "0000000000-99-000003", "0000000000-99-000002", "0000000000-99-000001"],
    form: ["8-K", "10-Q/A", "10-Q", "10-K"],
    reportDate: ["2099-10-01", "2099-09-30", "2099-09-30", "2098-12-31"],
    filingDate: ["2099-10-01", "2099-12-01", "2099-11-01", "2099-02-01"],
  };
  assert.deepEqual(recentPeriodicFilings(recent).map((f) => f.accession), ["0000000000-99-000002", "0000000000-99-000001"]);
});
