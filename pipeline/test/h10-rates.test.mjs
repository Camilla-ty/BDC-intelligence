// Rates here are obviously fake test values on far-future dates.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createH10Client } from "../exchange-rates.mjs";
import { H10_PAGES, h10Rates, rateOn } from "../extract/h10-rates.mjs";

const html = (unit, ...rows) => `<span class="tableunit">(${unit})    </span><table>${rows.map(([date, rate]) =>
  `<tr>\n<th id="r1" headers="a1"> ${date} </th>\n<td headers="a2 a1 r1">   ${rate}   </td>\n</tr>`).join("")}</table>`;

test("reads the printed rate with its own quote unit and skips ND", () => {
  const rates = h10Rates(html(H10_PAGES.CAD.quote, ["29-SEP-99", "2.0000"], ["30-SEP-99", "ND"]), "CAD");
  assert.deepEqual(rateOn(rates, "2099-09-30"), {
    currency: "CAD", date: "2099-09-29", dateRaw: "29-SEP-99", raw: "2.0000", quote: H10_PAGES.CAD.quote, basis: "UNITS_PER_USD",
  });
  assert.equal(h10Rates(html(H10_PAGES.EUR.quote, ["1-SEP-99", "3.0000"]), "EUR").get("2099-09-01").basis, "USD_PER_UNIT");
});

test("never uses a later day or one more than a week old", () => {
  const rates = h10Rates(html(H10_PAGES.CAD.quote, ["23-SEP-99", "2.0000"], ["1-OCT-99", "4.0000"]), "CAD");
  assert.equal(rateOn(rates, "2099-09-30"), null);
  assert.equal(rateOn(rates, "2099-09-29").date, "2099-09-23");
});

test("refuses a changed quote unit, an unreadable rate, a repeated date, and an undocumented currency", () => {
  assert.throws(() => h10Rates(html(H10_PAGES.EUR.quote, ["30-SEP-99", "2.0000"]), "CAD"), /unexpected quote unit/);
  assert.throws(() => h10Rates(html(H10_PAGES.CAD.quote, ["30-SEP-99", "n/a"]), "CAD"), /unreadable row/);
  assert.throws(() => h10Rates(html(H10_PAGES.CAD.quote, ["30-SEP-99", "2.0000"], ["30-SEP-99", "2.0000"]), "CAD"), /printed twice/);
  assert.throws(() => h10Rates(html(H10_PAGES.CAD.quote), "CAD"), /no rate was read/);
  assert.throws(() => h10Rates("", "XXX"), /no H.10 page/);
});

test("the H.10 client refuses every other host", async () => {
  const client = createH10Client({ fetchImpl: () => assert.fail("no request expected") });
  await assert.rejects(client.get("https://www.sec.gov/files/x"), /refused/);
});
