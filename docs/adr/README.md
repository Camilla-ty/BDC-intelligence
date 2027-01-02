# Architecture Decision Records

Each ADR records one decision: its context, the decision, and its consequences. ADRs are
numbered sequentially and never renumbered. To change a decision, add a new ADR that
supersedes the old one and update the old one's status.

Scope: decisions that have actually been made, and established engineering principles.
Implementation choices (database, data access, ingestion pipeline, storage,
authentication, and similar) are recorded in the phase in which they are decided.

## Index

| ADR | Title | Status |
| --- | --- | --- |
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-monorepo-and-web-toolchain.md) | Monorepo and web toolchain | Accepted |
| [0003](0003-local-only-reference-materials.md) | Local-only reference materials | Accepted |
| [0004](0004-evidence-first-source-hierarchy.md) | Evidence-first source hierarchy | Accepted |
| [0005](0005-append-only-history-and-raw-preservation.md) | Append-only history and raw value preservation | Accepted |
| [0006](0006-identity-layers-and-resolution-states.md) | Identity layers and resolution states | Accepted |
| [0007](0007-deterministic-computation-and-llm-boundary.md) | Deterministic computation and the LLM boundary | Accepted |
| [0008](0008-no-opaque-scores-or-rankings.md) | No opaque scores or rankings | Accepted |
| [0009](0009-postgresql-and-plain-sql-migrations.md) | PostgreSQL and plain SQL migrations | Accepted |
| [0010](0010-observation-provenance-and-authority-model.md) | Observation, provenance, and authority model | Accepted |
| [0011](0011-registry-ingestion.md) | Registry ingestion pipeline | Accepted |
| [0012](0012-soi-ingestion.md) | SOI ingestion pipeline | Accepted |
| [0013](0013-supabase-auth-email-otp.md) | Supabase Auth with email one-time codes | Superseded by 0015 |
| [0014](0014-application-authorization.md) | Application authorization ledger | Accepted |
| [0015](0015-supabase-auth-email-otp-and-microsoft-oauth.md) | Supabase Auth with email OTP and Microsoft OAuth | Accepted |
| [0016](0016-num-currency-binding.md) | NUM ingestion and SOI currency binding | Accepted |
| [0017](0017-legal-entity-consolidation.md) | Legal-entity consolidation for canonical Borrower ID | Accepted |
| [0018](0018-legal-entity-external-identifiers.md) | External identifiers for portfolio legal entities | Accepted |
| [0019](0019-num-quoted-tsv-recovery.md) | Quoted TSV recovery for SEC NUM extra-tab rows | Accepted |
| [0020](0020-num-quoted-recovery-admin-review.md) | Future Admin review of NUM quoted-recovery validation failures | Accepted |
| [0021](0021-aug-2026-num-quoted-recovery-backfill.md) | One-time August 2026 NUM quoted-TSV recovery backfill | Accepted |
| [0022](0022-num-currency-binding-v3.md) | NUM currency binding v3: unique-fact, dimension exclusions, and run checkpoints | Accepted |
| [0024](0024-filing-loan-lines.md) | Loan lines and maturities read from filing tables | Accepted |
| [0025](0025-exchange-rates.md) | US dollar amounts from Federal Reserve H.10 rates | Accepted |
| [0026](0026-reviewed-borrower-sponsor.md) | Reviewed sponsor findings on the loan list | Accepted |
| [0027](0027-reviewed-borrower-listing.md) | Reviewed listing findings on the loan list | Accepted |

## Template

```markdown
# NNNN. Title

## Status

Proposed | Accepted | Superseded by NNNN

## Context

Why a decision is needed; forces and constraints.

## Decision

What was decided.

## Consequences

What becomes easier or harder; follow-up work.
```
