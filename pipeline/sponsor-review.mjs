#!/usr/bin/env node
// Loads reviewed sponsor findings from the git-ignored local store (ADR 0026).
// Offline. --db is required. The review file holds the finding; the stored page is the evidence.
//
//   node pipeline/sponsor-review.mjs --db NAME

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./lib/config.mjs";
import { lit, num, queryRows, runScript } from "./lib/db.mjs";
import { pipelineCodeVersion } from "./load/run.mjs";

const DATA = path.join(REPO_ROOT, ".data", "sponsors");

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

const database = arg("--db");
if (!database) {
  console.error("sponsor-review: --db NAME is required");
  process.exit(1);
}

const reviews = JSON.parse(readFileSync(path.join(DATA, "reviewed.json"), "utf8"));
const runId = Number(queryRows(database, `INSERT INTO ops.run (run_kind, code_version, parameters, started_at)
VALUES ('SPONSOR_REVIEW', ${lit(pipelineCodeVersion())}, ${lit(JSON.stringify({ findings: reviews.length }))}::jsonb, now())
RETURNING id;`)[0][0]);

const ruleId = Number(queryRows(database, `SELECT id FROM ops.rule_version
WHERE rule_code = 'review.borrower_sponsor' AND version = '1';`)[0][0]);

let stored = 0;
try {
  for (const review of reviews) {
    const file = path.join(DATA, "raw", createHash("sha256").update(review.source_url).digest("hex"));
    const body = readFileSync(file);
    const sha = createHash("sha256").update(body).digest("hex");
    const sec = review.source_url.startsWith("https://www.sec.gov/");
    runScript(database, `
BEGIN;
INSERT INTO raw.artifact (source_url, final_url, source_type_code, http_status, byte_size, sha256, retrieved_at, storage_key, run_id)
VALUES (${lit(review.source_url)}, ${lit(review.source_url)}, ${lit(sec ? "SEC_FILING_DOCUMENT" : "REVIEWED_SPONSOR_SOURCE")},
        200, ${num(body.length)}, ${lit(sha)}, now(), ${lit(`sponsors/${sha}`)}, ${num(runId)})
ON CONFLICT (source_url, sha256) DO NOTHING;
INSERT INTO evidence.evidence (evidence_level, artifact_id, locator_type, run_id)
SELECT ${lit(sec ? "L2_ORIGINAL_FILING" : "DISCOVERY")}, a.id, 'DOCUMENT', ${num(runId)}
FROM raw.artifact a
WHERE a.source_url = ${lit(review.source_url)} AND a.sha256 = ${lit(sha)}
  AND NOT EXISTS (
    SELECT 1 FROM evidence.evidence e
    WHERE e.artifact_id = a.id AND e.locator_type = 'DOCUMENT' AND e.run_id = ${num(runId)});
INSERT INTO obs.borrower_sponsor (
  borrower_text, borrower_key, finding_state, sponsor_text, status_note, quote_raw, source_url, source_date,
  resolution_state, evidence_id, rule_version_id, run_id)
SELECT ${lit(review.borrower_text)}, obs.loan_borrower_key(${lit(review.borrower_text)}), ${lit(review.finding_state)},
       ${review.sponsor_text == null ? "NULL" : lit(review.sponsor_text)},
       ${review.status_note == null ? "NULL" : lit(review.status_note)},
       ${lit(review.quote_raw)}, ${lit(review.source_url)},
       ${review.source_date == null ? "NULL" : `${lit(review.source_date)}::date`},
       ${lit(review.resolution_state)}, e.id, ${num(ruleId)}, ${num(runId)}
FROM evidence.evidence e
JOIN raw.artifact a ON a.id = e.artifact_id
WHERE a.source_url = ${lit(review.source_url)} AND a.sha256 = ${lit(sha)} AND e.locator_type = 'DOCUMENT' AND e.run_id = ${num(runId)}
  AND NOT EXISTS (
    SELECT 1 FROM obs.current_borrower_sponsor c
    WHERE c.borrower_key = obs.loan_borrower_key(${lit(review.borrower_text)}));
COMMIT;`);
    stored += 1;
  }
  queryRows(database, `INSERT INTO ops.run_outcome (run_id, status, finished_at, counts)
VALUES (${num(runId)}, 'SUCCEEDED', now(), ${lit(JSON.stringify({ findings: stored }))}::jsonb);`);
  console.log(`sponsor-review: stored ${stored} findings`);
} catch (error) {
  queryRows(database, `INSERT INTO ops.run_outcome (run_id, status, finished_at, counts, error_summary)
VALUES (${num(runId)}, 'FAILED', now(), ${lit(JSON.stringify({ findings: stored }))}::jsonb, ${lit(error instanceof Error ? error.message : "load failed")});`);
  throw error;
}
