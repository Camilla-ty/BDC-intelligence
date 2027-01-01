// Loan lines from the schedule of investments of one inline XBRL filing (ADR 0024).
// The join between a printed row and a loan is the row's iXBRL contextRef. The maturity is the
// date printed in that row's Maturity column. Nothing is matched by name and no day is invented.

import { normalizeDisclosedDate } from "../normalize/date-heading.mjs";
import { decodeHtmlEntities, stripTags } from "../normalize/filing-text.mjs";
import { factFootnoteLinks } from "../normalize/instrument-type-footnote-ref.mjs";

const IDENTIFIER_DIMENSION = "us-gaap:InvestmentIdentifierAxis";
const PRINCIPAL = "us-gaap:InvestmentOwnedBalancePrincipalAmount";
const SPREAD = "us-gaap:InvestmentBasisSpreadVariableRate";
const RATE = "us-gaap:InvestmentInterestRate";
const PIK = "us-gaap:InvestmentInterestRatePaidInKind";
const FAIR_VALUE = "us-gaap:InvestmentOwnedAtFairValue";
const KEPT_CONCEPTS = new Set([PRINCIPAL, SPREAD, RATE, PIK, FAIR_VALUE]);

// The whole footnote must open with this statement, so a partial or past non-accrual is not read as one.
const NON_ACCRUAL_NOTE = /^(?:loan|investment|debt investment|position)s? (?:was|were|is|are) on non-?accrual status as of ([a-z]+) (\d{1,2}), (\d{4})\b/i;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// A printed symbol or code that names one currency. A bare "$" does not, so it is never read.
const PRINTED_CURRENCY = new Map([["\u20ac", "EUR"], ["\u00a3", "GBP"], ["A$", "AUD"], ["C$", "CAD"]]);
const CURRENCY_CELL = /^(\u20ac|\u00a3|[AC]\$|(?:EUR|GBP|AUD|CAD|CHF|SEK|NOK|DKK|NZD|JPY)\b)\s*[\d,.\u2014]*$/;

const MATURITY_HEADING = /^Maturity(?:\s*\/\s*(?:Expiration|Dissolution))?(?:\s+Date)?(?:\s*\(\w+\))*$/i;
const DATE_TEXT = /^(?:\d{1,2}\/)?\d{1,2}\/\d{4}$/;
const DEBT_WORD = /\b(?:loans?|notes?|debt|bonds?|debentures?)\b/i;
const EQUITY_WORD = /\b(?:preferred|common|stock|shares?|units?|warrants?|equity|interests?)\b/i;
const SECTION_HEADING = /\b(?:lien|debt|unsecured|subordinated|equity)\b/i;
const TRAILING_FOOTNOTES = /(?:\s*\(\d{1,3}\))+$/;

const clean = (fragment) => stripTags(decodeHtmlEntities(fragment)).replace(/[\s\u200b]+/g, " ").trim();
// Tags go first: a decoded "&lt;" inside the text must not be read as markup.
const cellText = (fragment) => clean(stripTags(fragment));

function attr(source, name) {
  const match = source.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`));
  return match ? match[1] : null;
}

// Contexts with exactly one dimension, the investment identifier. Any other context is ignored.
export function investmentContexts(html) {
  const contexts = new Map();
  for (const match of html.matchAll(/<xbrli:context\b([^>]*)>([\s\S]*?)<\/xbrli:context>/g)) {
    const id = attr(match[1], "id");
    const body = match[2];
    if (!id || (body.match(/\bdimension\s*=/g) ?? []).length !== 1) continue;
    const member = body.match(/<xbrldi:typedMember\b([^>]*)>\s*<[^>]+>([\s\S]*?)<\/[^>]+>\s*<\/xbrldi:typedMember>/);
    if (!member || attr(member[1], "dimension") !== IDENTIFIER_DIMENSION) continue;
    const instant = body.match(/<xbrli:instant>\s*(\d{4}-\d{2}-\d{2})\s*<\/xbrli:instant>/);
    const identifier = decodeHtmlEntities(member[2]).replace(/\s+/g, " ").trim();
    if (!instant || identifier === "") continue;
    contexts.set(id, contexts.has(id) ? null : { identifier, periodEnd: instant[1] });
  }
  return contexts;
}

function currencyUnits(html) {
  const units = new Map();
  for (const match of html.matchAll(/<xbrli:unit\b([^>]*)>([\s\S]*?)<\/xbrli:unit>/g)) {
    const measures = [...match[2].matchAll(/<xbrli:measure>\s*([^<]*?)\s*<\/xbrli:measure>/g)].map((m) => m[1]);
    const code = measures.length === 1 ? /^iso4217:([A-Z]{3})$/.exec(measures[0]) : null;
    if (code) units.set(attr(match[1], "id"), code[1]);
  }
  return units;
}

// Exact decimal text after the iXBRL scale and sign. No floating point.
export function scaledDecimal(text, scale = "0", sign = null) {
  const shift = Number(scale ?? "0");
  const source = text.replace(/[,\s]/g, "");
  if (!Number.isInteger(shift)) return null;
  if (/^[\u2014\u2013-]$/.test(source)) return "0";
  const match = /^(\d*)(?:\.(\d+))?$/.exec(source);
  if (!match || (match[1] === "" && match[2] === undefined)) return null;
  let digits = `${match[1]}${match[2] ?? ""}`;
  let places = (match[2] ?? "").length - shift;
  if (places < 0) {
    digits += "0".repeat(-places);
    places = 0;
  }
  digits = digits.padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places).replace(/^0+(?=\d)/, "");
  const fraction = digits.slice(digits.length - places).replace(/0+$/, "");
  const value = fraction === "" ? whole : `${whole}.${fraction}`;
  return sign === "-" && /[1-9]/.test(value) ? `-${value}` : value;
}

function factsByContext(html, contexts, periodEnd) {
  const facts = new Map();
  for (const match of html.matchAll(/<ix:nonFraction\b([^>]*?)(?:\/>|>([\s\S]*?)<\/ix:nonFraction>)/g)) {
    const name = attr(match[1], "name");
    const contextId = attr(match[1], "contextRef");
    if (!KEPT_CONCEPTS.has(name) || contexts.get(contextId)?.periodEnd !== periodEnd) continue;
    if (attr(match[1], "xsi:nil") === "true" || match[2] === undefined) continue;
    const raw = cellText(match[2]);
    const value = scaledDecimal(raw, attr(match[1], "scale"), attr(match[1], "sign"));
    if (!facts.has(contextId)) facts.set(contextId, new Map());
    const byName = facts.get(contextId);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push({ raw, value, unit: attr(match[1], "unitRef") });
  }
  return facts;
}

// One value only when every fact of the concept on the context agrees.
function soleFact(facts, name) {
  const all = facts?.get(name) ?? [];
  if (all.length === 0) return { state: "NOT_TAGGED", raw: null, value: null, unit: null };
  const distinct = new Set(all.map((fact) => `${fact.value}|${fact.unit}`));
  if (distinct.size !== 1 || all[0].value === null) return { state: "MULTIPLE_VALUES", raw: null, value: null, unit: null };
  return { state: "REPORTED", ...all[0] };
}

function rowCells(rowHtml) {
  const cells = [];
  let column = 0;
  for (const match of rowHtml.matchAll(/<td\b([^>]*?)(?:\/>|>([\s\S]*?)<\/td>)/g)) {
    const span = Number(attr(match[1], "colspan") ?? "1");
    const width = Number.isInteger(span) && span > 0 ? span : 1;
    cells.push({ start: column, end: column + width, html: match[2] ?? "", text: cellText(match[2] ?? "") });
    column += width;
  }
  return cells;
}

// Printed rows of every table that has one Maturity heading, keyed by context.
function printedRows(html, contexts, periodEnd) {
  const rows = new Map();
  let section = null;
  for (const table of html.matchAll(/<table\b[\s\S]*?<\/table>/g)) {
    let column = null;
    for (const row of table[0].matchAll(/<tr\b[\s\S]*?<\/tr>/g)) {
      const cells = rowCells(row[0]);
      const headings = cells.filter((cell) => MATURITY_HEADING.test(cell.text));
      if (headings.length > 0) column = headings.length === 1 ? headings[0] : null;
      if (column === null) continue;
      const contextIds = new Set([...row[0].matchAll(/\bcontextRef="([^"]+)"/g)].map((m) => m[1])
        .filter((id) => contexts.get(id)?.periodEnd === periodEnd));
      const filled = cells.filter((cell) => cell.text !== "");
      if (contextIds.size === 0) {
        if (headings.length === 0 && filled.length === 1 && SECTION_HEADING.test(filled[0].text)) {
          section = filled[0].text.replace(/\s*\(continued\)$/i, "").replace(TRAILING_FOOTNOTES, "");
        }
        continue;
      }
      if (contextIds.size !== 1) continue;
      const [contextId] = contextIds;
      const dates = filled.filter((cell) => cell.start < column.end && cell.end > column.start)
        .map((cell) => cell.text.replace(/\s/g, "")).filter((text) => DATE_TEXT.test(text));
      if (!rows.has(contextId)) rows.set(contextId, []);
      const factId = [...row[0].matchAll(/<ix:nonFraction\b([^>]*)>/g)].map((m) => attr(m[1], "id")).find(Boolean) ?? null;
      const currencies = filled.map((cell) => CURRENCY_CELL.exec(cell.text)?.[1]).filter(Boolean)
        .map((mark) => PRINTED_CURRENCY.get(mark) ?? mark);
      rows.get(contextId).push({ dates, firstCell: filled[0]?.text ?? "", section, factId, currencies });
    }
  }
  return rows;
}

function maturityOf(rows) {
  const none = { state: "UNAVAILABLE", raw: null, year: null, month: null, day: null };
  const raws = [...new Set(rows.flatMap((row) => row.dates))];
  if (raws.length === 0) return none;
  const parsed = raws.length === 1 ? normalizeDisclosedDate(raws[0]) : { accepted: false };
  if (!parsed.accepted) return { ...none, state: "UNRESOLVED", raw: raws.join(" | ") };
  return { state: parsed.precision, raw: raws[0], year: parsed.year, month: parsed.month, day: parsed.day };
}

// "Borrower | Instrument | Affiliation". Some lines print "Borrower, First lien ... loan" instead;
// that form is split only at a comma followed by a seniority word and a debt word.
function identifierParts(identifier) {
  const parts = identifier.split("|").map((part) => part.trim()).filter((part) => part !== "");
  const kept = parts.filter((part, i) => i === 0 || !/affiliated/i.test(part));
  if (kept.length > 1) return { borrower: kept[0].replace(/,$/, ""), instrument: kept[1] };
  const inline = /^(.+?),\s+((?:first lien|second lien|senior|subordinated|unsecured|junior)\b[^,]*\b(?:loan|notes?|debt|bonds?)\b[^,]*)$/i.exec(kept[0]);
  if (inline) return { borrower: inline[1], instrument: inline[2] };
  return { borrower: kept[0].replace(/,$/, ""), instrument: null };
}

// The borrower part of the identifier. A trailing line number is removed only when the
// name printed on the row is the same text without that number.
export function borrowerText(identifier, printedNames) {
  const first = identifierParts(identifier).borrower;
  const name = first.replace(TRAILING_FOOTNOTES, "").trim() || first;
  const numbered = /^(.*\S)\s+\d{1,2}$/.exec(name);
  if (!numbered) return name;
  const printed = printedNames.map((text) => text.replace(TRAILING_FOOTNOTES, "").trim());
  return printed.includes(numbered[1]) ? numbered[1] : name;
}

// A spread, or a principal or rate on a line described as debt. Described equity is not a loan.
function isLoan(identifier, facts) {
  const description = identifierParts(identifier).instrument ?? identifier;
  const debt = DEBT_WORD.test(description);
  if (EQUITY_WORD.test(description) && !debt) return false;
  if (facts?.has(SPREAD)) return true;
  return debt && (facts?.has(PRINCIPAL) || facts?.has(RATE)) === true;
}

// Contexts whose own facts carry the filer's non-accrual footnote for this period end.
// null when the document has no such footnote: then an unmarked loan says nothing.
function nonAccrualNotes(html, periodEnd) {
  const notes = new Map();
  for (const match of html.matchAll(/<ix:footnote\b([^>]*)>([\s\S]*?)<\/ix:footnote>/g)) {
    const text = cellText(match[2]);
    const stated = NON_ACCRUAL_NOTE.exec(text);
    const month = stated ? MONTHS.indexOf(stated[1].toLowerCase()) + 1 : 0;
    if (month === 0 || `${stated[3]}-${String(month).padStart(2, "0")}-${stated[2].padStart(2, "0")}` !== periodEnd) continue;
    notes.set(attr(match[1], "id"), text);
  }
  if (notes.size === 0) return null;
  const contextOfFact = new Map();
  for (const match of html.matchAll(/<ix:nonFraction\b([^>]*)>/g)) contextOfFact.set(attr(match[1], "id"), attr(match[1], "contextRef"));
  const marked = new Map();
  for (const { from, to } of factFootnoteLinks(html)) {
    if (notes.has(to) && contextOfFact.has(from)) marked.set(contextOfFact.get(from), { state: "NON_ACCRUAL", raw: notes.get(to), footnoteId: to });
  }
  return marked;
}

// The tagged currency, unless the row prints another one. Then the printed currency is used and the
// tag is kept beside it. Two printed currencies, or a foreign tag on a row that prints no currency,
// leave it unknown.
function principalCurrency(tagged, rows) {
  const printed = new Set(rows.flatMap((row) => row.currencies));
  if (tagged === null || (printed.size === 0 && tagged === "USD") || (printed.size === 1 && printed.has(tagged))) return { currency: tagged, currencyTagged: null };
  return { currency: printed.size === 1 ? [...printed][0] : null, currencyTagged: tagged };
}

export function extractFilingLoanLines(html, periodEnd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd ?? "")) throw new Error("period end must be yyyy-mm-dd");
  const contexts = investmentContexts(html);
  const units = currencyUnits(html);
  const facts = factsByContext(html, contexts, periodEnd);
  const printed = printedRows(html, contexts, periodEnd);
  const nonAccrual = nonAccrualNotes(html, periodEnd);
  const unmarked = { state: nonAccrual === null ? "UNAVAILABLE" : "NOT_MARKED", raw: null, footnoteId: null };
  const lines = [];
  for (const [contextId, context] of contexts) {
    if (context?.periodEnd !== periodEnd || !isLoan(context.identifier, facts.get(contextId))) continue;
    const rows = printed.get(contextId) ?? [];
    const principal = soleFact(facts.get(contextId), PRINCIPAL);
    const fairValue = soleFact(facts.get(contextId), FAIR_VALUE);
    const sections = new Set(rows.map((row) => row.section));
    lines.push({
      contextId,
      sourceFactId: rows[0]?.factId ?? null,
      identifier: context.identifier,
      borrower: borrowerText(context.identifier, rows.map((row) => row.firstCell)),
      instrument: identifierParts(context.identifier).instrument,
      section: sections.size === 1 ? [...sections][0] : null,
      maturity: maturityOf(rows),
      principal: { ...principal, ...principalCurrency(units.get(principal.unit) ?? null, rows) },
      spread: soleFact(facts.get(contextId), SPREAD),
      pik: soleFact(facts.get(contextId), PIK),
      interestRate: soleFact(facts.get(contextId), RATE),
      fairValue: { ...fairValue, currency: units.get(fairValue.unit) ?? null },
      accrual: nonAccrual?.get(contextId) ?? unmarked,
    });
  }
  return lines;
}
