// Daily rates from a Federal Reserve H.10 history page (ADR 0025). The page states its own quote
// unit; a page whose unit line is not the expected one is refused, so a rate is never inverted.

const H10_BASE = "https://www.federalreserve.gov/releases/h10/hist/";
const page = (code, quote, basis) => Object.freeze({ url: `${H10_BASE}dat00_${code}.htm`, quote, basis });
export const H10_PAGES = Object.freeze({
  AUD: page("al", "Rates in U.S. dollars per Australian dollar", "USD_PER_UNIT"),
  CAD: page("ca", "Rates in Canadian dollars per U.S. dollar", "UNITS_PER_USD"),
  DKK: page("dn", "Rates in Danish kroner per U.S. dollar", "UNITS_PER_USD"),
  EUR: page("eu", "Rates in U.S. dollars per EU euro", "USD_PER_UNIT"),
  GBP: page("uk", "Rates in U.S. dollars per Great British Pound", "USD_PER_UNIT"),
  NOK: page("no", "Rates in Norwegian kroner per U.S. dollar", "UNITS_PER_USD"),
  SEK: page("sd", "Rates in Swedish kronor per U.S. dollar", "UNITS_PER_USD"),
});

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAY_MS = 86_400_000;
const WINDOW_DAYS = 7;

/** Published rates by ISO date. "ND" (no data) is skipped, never filled in. */
export function h10Rates(html, currency) {
  const expected = H10_PAGES[currency];
  if (!expected) throw new Error(`no H.10 page is documented for ${currency}`);
  const units = [...html.matchAll(/<span class="tableunit">\s*\(([^)<]*)\)\s*<\/span>/g)].map((m) => m[1].trim());
  if (units.length !== 1 || units[0] !== expected.quote) throw new Error(`H.10 ${currency}: unexpected quote unit: ${units.join(" | ") || "none"}`);
  const rates = new Map();
  for (const [, dateRaw, text] of html.matchAll(/<th\b[^>]*>\s*(\d{1,2}-[A-Z]{3}-\d{2})\s*<\/th>\s*<td\b[^>]*>([^<]*)<\/td>/g)) {
    const raw = text.trim();
    if (raw === "ND") continue;
    const [day, name, year] = dateRaw.split("-");
    const month = MONTHS.indexOf(name) + 1;
    if (month === 0 || !/^\d+\.\d+$/.test(raw)) throw new Error(`H.10 ${currency}: unreadable row ${dateRaw} ${raw}`);
    const date = `20${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
    if (rates.has(date)) throw new Error(`H.10 ${currency}: ${date} is printed twice`);
    rates.set(date, { currency, date, dateRaw, raw, quote: expected.quote, basis: expected.basis });
  }
  if (rates.size === 0) throw new Error(`H.10 ${currency}: no rate was read`);
  return rates;
}

/** The rate of a date, or of the last published day in the week before it. Otherwise null. */
export function rateOn(rates, isoDate) {
  for (let back = 0; back < WINDOW_DAYS; back += 1) {
    const found = rates.get(new Date(Date.parse(`${isoDate}T00:00:00Z`) - back * DAY_MS).toISOString().slice(0, 10));
    if (found) return found;
  }
  return null;
}
