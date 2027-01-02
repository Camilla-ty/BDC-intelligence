#!/usr/bin/env node
// Stores the H.10 rate for every report date and currency of the loaded loan lines that has none
// (ADR 0025). Needs the network. Never run in CI. --db is required: no database is a default.
//
//   npm run fx:refresh -- --db NAME [--data-dir DIR]

import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { H10_PAGES, h10Rates, rateOn } from "./extract/h10-rates.mjs";
import { REPO_ROOT } from "./lib/config.mjs";
import { lit, num, queryRows, runScript } from "./lib/db.mjs";
import { createFetchLog } from "./lib/fetch-log.mjs";
import { createSecClient } from "./lib/http.mjs";
import { createStore } from "./lib/store.mjs";
import { ensureAndLinkRuleForRun } from "./load/rules.mjs";
import { pipelineCodeVersion } from "./load/run.mjs";
import { artifactBlock } from "./load/sql.mjs";

export const EXCHANGE_RATE_RULE = Object.freeze({ code: "obs.exchange_rate", version: "1" });
const DATA_DIR = path.join(REPO_ROOT, ".data", "exchange-rates");
const H10_HOSTS = new Set(["www.federalreserve.gov"]);

// No contact detail is sent: the SEC User-Agent belongs to SEC requests only.
export const createH10Client = (options = {}) => createSecClient({ userAgent: "BDC-Intelligence", allowedHosts: H10_HOSTS, ...options });

function missingRates(database) {
  return queryRows(database, `
SELECT DISTINCT l.principal_currency, l.report_date::text
FROM obs.current_filing_loan_line l
WHERE l.principal_state = 'REPORTED' AND l.principal_currency <> 'USD'
  AND NOT EXISTS (SELECT 1 FROM registry.loan_line_usd u WHERE u.line_id = l.id)
ORDER BY 1, 2;`);
}

function storeRate({ database, runId, ruleId, entry, rate }) {
  runScript(database, `
BEGIN;
CREATE TEMP TABLE _ctx (k text PRIMARY KEY, v bigint) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ctx(key text) RETURNS bigint LANGUAGE sql STABLE AS $f$ SELECT v FROM _ctx WHERE k = key $f$;
${artifactBlock("artifact", entry, runId)}
WITH ev AS (
  INSERT INTO evidence.evidence (evidence_level, artifact_id, locator_type, html_anchor, run_id)
  VALUES ('REGISTRY', pg_temp.ctx('artifact'), 'HTML_ANCHOR', ${lit(`h10-date:${rate.dateRaw}`)}, ${num(runId)})
  RETURNING id)
INSERT INTO obs.exchange_rate (currency, rate_date, rate_date_raw, quote_basis, quote_raw, rate_raw, rate, evidence_id, rule_version_id, run_id)
SELECT ${lit(rate.currency)}, ${lit(rate.date)}::date, ${lit(rate.dateRaw)}, ${lit(rate.basis)}, ${lit(rate.quote)},
       ${lit(rate.raw)}, ${lit(rate.raw)}::numeric, ev.id, ${num(ruleId)}, ${num(runId)} FROM ev;
COMMIT;`);
}

export async function refreshExchangeRates({ database, dataDir = DATA_DIR, client, log = console.log }) {
  const wanted = new Map();
  for (const [currency, date] of missingRates(database)) {
    if (!H10_PAGES[currency]) log(JSON.stringify({ currency, report_date: date, result: "no documented H.10 page; not converted" }));
    else wanted.set(currency, [...(wanted.get(currency) ?? []), date]);
  }
  if (wanted.size === 0) return { stored: [] };
  mkdirSync(dataDir, { recursive: true });
  const store = createStore(dataDir);
  const fetchLog = createFetchLog(dataDir);
  const sessionId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
  const runId = Number(queryRows(database, `INSERT INTO ops.run (run_kind, code_version, parameters, started_at)
VALUES ('EXCHANGE_RATES', ${lit(pipelineCodeVersion())}, ${lit(JSON.stringify({ wanted: Object.fromEntries(wanted) }))}::jsonb, now())
RETURNING id;`)[0][0]);
  const stored = [];
  const finish = (status, error) => queryRows(database, `INSERT INTO ops.run_outcome (run_id, status, finished_at, counts, error_summary)
VALUES (${num(runId)}, ${lit(status)}, now(), ${lit(JSON.stringify({ rates: stored }))}::jsonb, ${lit(error)});`);
  try {
    const rule = ensureAndLinkRuleForRun(database, runId, EXCHANGE_RATE_RULE);
    for (const [currency, dates] of wanted) {
      const { url } = H10_PAGES[currency];
      const requestedAt = new Date().toISOString();
      const r = await client.get(url);
      if (r.status !== 200) throw new Error(`HTTP ${r.status} from ${url}`);
      const rates = h10Rates(r.body.toString("utf8"), currency);
      const file = store.put(r.body);
      const entry = fetchLog.append({
        session_id: sessionId, requested_at: requestedAt, url, final_url: r.finalUrl, http_status: r.status,
        content_type: r.contentType, last_modified: r.lastModified, etag: r.etag, byte_size: file.byteSize,
        sha256: file.sha256, storage_key: file.storageKey, source_type: "FRB_H10_HISTORY", context: { kind: "exchange_rate", currency },
      });
      // Two report dates can share one published day.
      const found = new Map(dates.map((date) => [rateOn(rates, date)?.date, rateOn(rates, date)]));
      for (const rate of found.values()) {
        if (!rate) { log(JSON.stringify({ currency, result: "no published rate for a report date; not converted" })); continue; }
        storeRate({ database, runId, ruleId: rule.id, entry, rate });
        stored.push({ currency, date: rate.date, rate: rate.raw });
        log(JSON.stringify(stored.at(-1)));
      }
    }
    finish("SUCCEEDED", null);
    return { runId, stored };
  } catch (error) {
    finish("FAILED", error.message);
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  try {
    if (!option("--db")) throw new Error("--db NAME is required");
    const { stored } = await refreshExchangeRates({ database: option("--db"), dataDir: option("--data-dir") ?? DATA_DIR, client: createH10Client() });
    console.log(`fx:refresh stored ${stored.length} rate(s)`);
  } catch (error) {
    console.error(`fx:refresh stopped: ${error.message}`);
    process.exit(1);
  }
}
