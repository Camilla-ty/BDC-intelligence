#!/usr/bin/env node
// Refreshes obs.filing_loan_line from the two most recent periodic filings of each listed BDC.
// Needs the network and SEC_USER_AGENT. Never run in CI.
//
//   npm run loans:refresh -- --db NAME --cik CIK [--cik CIK ...] [--data-dir DIR]
//
// It keeps its own fetch log, so it does not touch the bulk registry store. --db is required:
// this command never picks a database by default.

import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractFilingLoanLines } from "./extract/filing-loan-lines.mjs";
import { REPO_ROOT, padCik, submissionsPageUrl, submissionsUrl } from "./lib/config.mjs";
import { lit, num, queryRows } from "./lib/db.mjs";
import { createFetchLog } from "./lib/fetch-log.mjs";
import { createSecClient, requireUserAgent } from "./lib/http.mjs";
import { createStore } from "./lib/store.mjs";
import { fetchStoredFilingDocument, linkFilingDocumentArtifact } from "./load/filing-document-artifact.mjs";
import { LOAN_LINE_RULE, storeFilingLoanLines } from "./load/filing-loan-lines.mjs";
import { ensureAndLinkRuleForRun } from "./load/rules.mjs";
import { pipelineCodeVersion, runLoad } from "./load/run.mjs";
import { inspectSubmissionsMain } from "./parse/submissions.mjs";

const DATA_DIR = path.join(REPO_ROOT, ".data", "loan-maturities");
const PERIODIC_FORMS = new Set(["10-Q", "10-K"]);

// The two most recent report dates. Amendments are not selected.
export function recentPeriodicFilings(recent, count = 2) {
  const filings = recent.accessionNumber.map((accession, i) => ({
    accession, form: recent.form[i], reportDate: recent.reportDate[i], filingDate: recent.filingDate[i],
  })).filter((f) => PERIODIC_FORMS.has(f.form) && /^\d{4}-\d{2}-\d{2}$/.test(f.reportDate));
  filings.sort((a, b) => b.reportDate.localeCompare(a.reportDate) || b.filingDate.localeCompare(a.filingDate));
  const seen = new Set();
  return filings.filter((f) => !seen.has(f.reportDate) && seen.add(f.reportDate)).slice(0, count);
}

async function fetchSubmissions({ client, dataDir, sessionId, ciks }) {
  const store = createStore(dataDir);
  const log = createFetchLog(dataDir);
  async function get(url, sourceType, context) {
    const requestedAt = new Date().toISOString();
    const r = await client.get(url);
    if (r.status !== 200) throw new Error(`HTTP ${r.status} from ${url}`);
    const stored = store.put(r.body);
    const entry = log.append({
      session_id: sessionId, requested_at: requestedAt, url, final_url: r.finalUrl, http_status: r.status,
      content_type: r.contentType, last_modified: r.lastModified, etag: r.etag,
      byte_size: stored.byteSize, sha256: stored.sha256, storage_key: stored.storageKey,
      source_type: sourceType, context,
    });
    return { entry, body: r.body };
  }
  const selected = [];
  for (const cik of ciks) {
    const main = await get(submissionsUrl(cik), "SEC_SUBMISSIONS_JSON", { kind: "submissions", cik });
    for (const file of inspectSubmissionsMain(main.body, cik).files) {
      const url = submissionsPageUrl(file.name);
      if (url) await get(url, "SEC_SUBMISSIONS_PAGE_JSON", { kind: "submissions_page", cik, parent_seq: main.entry.seq, name: file.name });
    }
    const filings = recentPeriodicFilings(JSON.parse(main.body.toString("utf8")).filings.recent);
    if (filings.length === 0) throw new Error(`CIK ${padCik(cik)} has no periodic filing`);
    selected.push(...filings.map((filing) => ({ cik, ...filing })));
  }
  return selected;
}

function storedFiling(database, { cik, accession }) {
  const rows = queryRows(database, `
SELECT DISTINCT f.id, d.id, d.document_url
FROM registry.filing f
JOIN registry.current_filing_registrant fr ON fr.filing_id = f.id AND fr.registrant_link_status = 'LINKED' AND fr.cik = ${num(cik)}
JOIN registry.filing_document d ON d.filing_id = f.id AND d.named_by = 'SUBMISSIONS_PRIMARY_DOCUMENT'
WHERE f.accession_number = ${lit(accession)};`);
  if (rows.length !== 1) throw new Error(`${accession}: expected one stored primary document, found ${rows.length}`);
  return { filingId: Number(rows[0][0]), documentId: Number(rows[0][1]), documentUrl: rows[0][2] };
}

export async function refreshLoanMaturities({ database, dataDir = DATA_DIR, ciks, client, log = console.log }) {
  mkdirSync(dataDir, { recursive: true });
  const sessionId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
  const selected = await fetchSubmissions({ client, dataDir, sessionId, ciks });
  await runLoad({ dataDir, database, log });

  const runId = Number(queryRows(database, `INSERT INTO ops.run (run_kind, code_version, parameters, started_at)
VALUES ('FILING_LOAN_LINES', ${lit(pipelineCodeVersion())}, ${lit(JSON.stringify({ ciks: ciks.map(padCik) }))}::jsonb, now())
RETURNING id;`)[0][0]);
  const results = [];
  try {
    const rule = ensureAndLinkRuleForRun(database, runId, LOAN_LINE_RULE);
    const store = createStore(dataDir);
    for (const filing of selected) {
      const stored = storedFiling(database, filing);
      const fetched = await fetchStoredFilingDocument({ documentUrl: stored.documentUrl, dataDir, client, sessionId, log: () => {} });
      const entry = fetched.entries_by_url[stored.documentUrl];
      const linked = linkFilingDocumentArtifact({ database, runId, filingDocumentId: stored.documentId, entry });
      if (linked.artifact_id == null) throw new Error(`${filing.accession}: primary document is not available`);
      const html = store.read(entry.storage_key, entry.sha256).toString("utf8");
      const lines = extractFilingLoanLines(html, filing.reportDate);
      if (lines.length === 0) throw new Error(`${filing.accession}: no loan line was read; an empty filing is not stored as zero loans`);
      const counts = storeFilingLoanLines({
        database, runId, ruleId: rule.id, filingId: stored.filingId,
        artifactId: Number(linked.artifact_id), reportDate: filing.reportDate, lines,
      });
      const result = {
        cik: padCik(filing.cik), form: filing.form, report_date: filing.reportDate, accession: filing.accession,
        lines: lines.length, with_maturity: lines.filter((l) => l.maturity.year !== null).length, ...counts,
      };
      log(JSON.stringify(result));
      results.push(result);
    }
    queryRows(database, `INSERT INTO ops.run_outcome (run_id, status, finished_at, counts)
VALUES (${num(runId)}, 'SUCCEEDED', now(), ${lit(JSON.stringify({ filings: results }))}::jsonb);`);
    return { runId, results };
  } catch (error) {
    queryRows(database, `INSERT INTO ops.run_outcome (run_id, status, finished_at, counts, error_summary)
VALUES (${num(runId)}, 'FAILED', now(), ${lit(JSON.stringify({ filings: results }))}::jsonb, ${lit(error.message)});`);
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const all = (name) => args.flatMap((arg, i) => (arg === name && args[i + 1] ? [args[i + 1]] : []));
  try {
    const [database] = all("--db");
    const ciks = all("--cik").map((cik) => Number(padCik(cik)));
    if (!database || ciks.length === 0) throw new Error("--db NAME and at least one --cik CIK are required");
    await refreshLoanMaturities({
      database, ciks, dataDir: all("--data-dir")[0] ?? DATA_DIR,
      client: createSecClient({ userAgent: requireUserAgent() }),
    });
  } catch (error) {
    console.error(`loans:refresh stopped: ${error.message}`);
    process.exit(1);
  }
}
