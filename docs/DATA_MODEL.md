# Data model

**Status:** Phase 3 schema and SOI ingestion, plus golden-slice P4-min borrower-name
projection, P5-min filing-document checks, P6-min legal-entity resolution, P7-min
instrument identity plus per-registrant continuity, the Phase 8 Golden Borrower Gate
(validation of that slice), and P9-min registrant-first-observed events. These slices do not rewrite SOI rows or scan the SOI universe.
The BDC master registry, filing history, and
raw Schedule of Investments (SOI) rows can be loaded from verified SEC sources into a local
database. Universe-wide entity/instrument resolution, authoritative cost/fair value, and
workspaces other than Borrowers are not in this phase. The schema is
defined by the migrations in `db/migrations/` (PostgreSQL 17) and checked by
`npm run db:test`. `db/schema.snapshot.sql` is the reviewed, normalized schema dump.
`registry.position_read` is the position-observation read contract. It does not
resolve an identity that has no stored decision.

Decisions: [ADR 0009](adr/0009-postgresql-and-plain-sql-migrations.md) (database and
migrations), [ADR 0010](adr/0010-observation-provenance-and-authority-model.md) (observation,
provenance, and authority model), [ADR 0011](adr/0011-registry-ingestion.md) (registry
ingestion), and [ADR 0012](adr/0012-soi-ingestion.md) (SOI ingestion). Source facts:
[SOURCE_SCHEMAS.md](SOURCE_SCHEMAS.md).

## 1. Principles enforced by the schema

| Principle | Mechanism |
| --- | --- |
| SOI has no natural key | Raw rows are identified by location (table load + line number). No unique constraint in `obs` uses business columns. Duplicate rows become separate observations. |
| Raw before normalized | `raw.tabular_row` keeps the exact line, its SHA-256, and cells that must equal the tab split of the line. NUM quoted extra-tab recovery stores a separate 11-cell array on `raw.num_quoted_recovery`; it does not rewrite naive cells. Typed observations keep the raw text next to the normalized value. |
| Append-only history (G-10) | Every table has triggers that reject UPDATE, DELETE, and TRUNCATE (SQLSTATE `BDCA1`). Application roles have INSERT and SELECT only. Corrections supersede. |
| Provenance (G-12) | Every material row has NOT NULL `evidence_id`, `run_id`, and a rule version. Evidence points into a checksummed artifact. |
| Registrant identity (G-09) | CIK exists only in `registry.registrant`. A filing's registrant comes only from `registry.filing_registrant_link` with source SUB, submissions JSON, or filing header. There is no accession-prefix column or option. Portfolio CIK or LEI assertions, when stored, are append-only rows on `identity.legal_entity_identifier` (ADR 0018) and are not `registry.registrant.cik`. |
| Unknown is valid (G-04) | `UNKNOWN` and `NOT_APPLICABLE` are value states. Unknown values cannot carry a normalized value. A normalized zero requires disclosed zero text. No value column has a default. |
| Missing coverage is not zero (G-05) | Coverage is asserted per aspect (`FILING_METADATA`, `FILING_HISTORY`, `SOI_HOLDINGS`) in `ops.coverage_assertion`. A scope without an assertion has UNKNOWN coverage. Only `COVERED` counts as covered. Empty SOI periods are `EMPTY_PERIOD`, never zero holdings. |
| Resolution states (G-13) | Decisions use exactly `MATCHED`, `PROBABLE`, `UNRESOLVED`, `REJECTED`. Only `UNRESOLVED` may have no target. |
| Separate identities (G-14, G-15) | Legal entity, economic group, instrument, and position each have their own decision table. Identity rows hold identifiers only. |
| Deterministic derivation (G-07) | Derived values record the metric rule version and their exact inputs. A database gate blocks provisional inputs and Unknown-to-number conversions. |
| No LLM authority (G-08) | Decision actors are `SYSTEM_RULE` or `HUMAN_REVIEW` only. |

## 2. Layers

| Schema | Holds |
| --- | --- |
| `ops` | Runs and outcomes, rule versions and activations, audit events, coverage assertions, artifact-processing ledger, projection exceptions (`FIELD_COUNT_MISMATCH`, `ORPHAN_ADSH`, `FOOTLEN_MISMATCH`), currency-bind batch checkpoints and resume claims (ADR 0022), migration ledger |
| `raw` | Artifacts (downloaded bytes), artifact lineage, ZIP members, table loads, raw rows, NUM quoted-recovery sidecar, JSON documents and flattened JSON values |
| `registry` | Registrants, registrant attribute and name-history observations, data-set releases and listings, BDC Report editions, filings, registrant links, filing attributes, filing documents, amendment decisions |
| `evidence` | Evidence locators and supplementary (corroborating or contradicting) evidence |
| `obs` | SOI row observations and classifications, NUM facts, position observations and sources, groups, field values, corroborations, currency-bind exclusions (ADR 0022), borrower-name observations, cross-artifact equivalence |
| `identity` | Legal entities and aliases, economic groups, instruments and attribute assertions, positions, and append-only external identifier assertions (ADR 0018) |
| `resolution` | Match candidates with per-attribute comparisons (no scores), the four decision tables, and append-only legal-entity consolidation decisions (ADR 0017) |
| `validation` | Validation results and evidence-status assertions |
| `derived` | Derived values, their inputs, and P9-min observation events |
| `ref` | Enums, reference vocabularies, and versioned source-column mappings |

## 3. Lineage (entity-relationship overview)

```mermaid
erDiagram
  OPS_RUN ||--o{ RAW_ARTIFACT : fetched
  RAW_ARTIFACT ||--o{ RAW_ARTIFACT_MEMBER : contains
  RAW_ARTIFACT_MEMBER ||--o{ RAW_TABLE_LOAD : parsed_as
  RAW_TABLE_LOAD ||--o{ RAW_TABULAR_ROW : has_lines
  RAW_ARTIFACT ||--o{ EVIDENCE : located_in
  RAW_TABULAR_ROW ||--o{ EVIDENCE : row_or_cell
  REGISTRY_FILING ||--o{ FILING_REGISTRANT_LINK : explicit_metadata
  REGISTRY_REGISTRANT ||--o{ FILING_REGISTRANT_LINK : named_by
  RAW_TABULAR_ROW ||--o| NUM_QUOTED_RECOVERY : recovered_cells
  RAW_TABULAR_ROW ||--o{ SOI_ROW_OBSERVATION : projected
  REGISTRY_FILING ||--o{ SOI_ROW_OBSERVATION : adsh_equals_accession
  SOI_ROW_OBSERVATION ||--o{ SOI_ROW_CLASSIFICATION : classified
  SOI_ROW_OBSERVATION ||--o| POSITION_OBSERVATION : origin
  POSITION_OBSERVATION ||--|{ POSITION_OBSERVATION_SOURCE : primary_source
  POSITION_OBSERVATION ||--o{ POSITION_FIELD_VALUE : fields
  SOURCE_COLUMN_MAPPING ||--o{ POSITION_FIELD_VALUE : mapped_by
  POSITION_FIELD_VALUE ||--o{ FIELD_VALUE_CORROBORATION : compared
  NUM_FACT_OBSERVATION ||--o{ FIELD_VALUE_CORROBORATION : candidate
  POSITION_FIELD_VALUE ||--o{ DERIVED_VALUE_INPUT : feeds
  DERIVED_VALUE ||--|{ DERIVED_VALUE_INPUT : uses
  POSITION_OBSERVATION ||--o{ BORROWER_NAME_OBSERVATION : names
  BORROWER_NAME_OBSERVATION ||--o{ ENTITY_RESOLUTION_DECISION : resolved
  LEGAL_ENTITY ||--o{ ENTITY_RESOLUTION_DECISION : target
  LEGAL_ENTITY ||--o{ LEGAL_ENTITY_IDENTIFIER : external_ids
  LEGAL_ENTITY ||--o{ GROUP_MEMBERSHIP_DECISION : member
  ECONOMIC_GROUP ||--o{ GROUP_MEMBERSHIP_DECISION : group
  POSITION_OBSERVATION ||--o{ INSTRUMENT_RESOLUTION_DECISION : resolved
  INSTRUMENT ||--o{ INSTRUMENT_RESOLUTION_DECISION : target
  POSITION_OBSERVATION ||--o{ POSITION_CONTINUITY_DECISION : continued
  POSITION ||--o{ POSITION_CONTINUITY_DECISION : target
  REGISTRY_REGISTRANT ||--o{ POSITION : holder
```

Every observation, field value, and decision also references `ops.run`, `ops.rule_version`,
and `evidence.evidence` (omitted from the diagram for readability).

## 4. Position observations and field values

- **Grain:** one `obs.position_observation` per SOI row with a non-empty identifier, per builder
  rule version. Rows are never merged. Duplicates, lots, and comparative rows can be grouped in
  `obs.position_observation_group` with a resolution state; the observations stay intact.
- **Dates:** the reported date is month-end rounded by the source (`date_precision =
  MONTH_END_ROUNDED`). `qtrs` determines `duration_kind` (0 = point in time). Whether a row is
  the current period is a rule-versioned classification that may be `UNRESOLVED` (Q6, Q15).
- **Field values** (`obs.position_field_value`): one row per field, with source column label and
  position, raw text, at most one normalized value typed by the field definition, currency and
  currency state, scale state, value state, reasons for Unknown or Not applicable, the
  normalization rule version, and evidence. The trigger checks that the raw text equals the
  source cell and that the mapping matches the column and field.
- **Absent fields:** `obs.position_field_status` lists every field for every position
  observation and shows `UNKNOWN` where no value row exists.

## 5. Authority (computed, never stored)

`obs.field_value_authority` classifies each current field value, first match wins:

| Order | Condition | Authority |
| --- | --- | --- |
| 1 | value state `UNKNOWN` / `NOT_APPLICABLE` | `UNKNOWN` / `NOT_APPLICABLE` |
| 2 | current column mapping `REJECTED` | `UNRESOLVED` |
| 3 | field requires Level 2 evidence and has neither Level 2 evidence nor `FILING_VERIFIED` | `UNKNOWN` |
| 4 | evidence status `FILING_MISMATCH` | `UNRESOLVED` |
| 5 | current mapping `OPEN_QUESTION` or `OBSERVED_UNCONFIRMED` | `PROVISIONAL` |
| 6 | currency taken from a unique-fact NUM match (an undocumented join; ADR 0022) | `PROVISIONAL` |
| 7 | scale `UNRESOLVED` (Q4) | `UNRESOLVED` |
| 8 | `FILING_VERIFIED`, or Level 2 evidence | `AUTHORITATIVE` |
| 9 | otherwise (documented data-set column, not yet filing-verified) | `REPORTED_STRUCTURED` |

Derived values carry `DERIVED` in `derived.derived_value.result_state`.

## 6. Source-column mappings and the derivation gate

`ref.source_column_mapping` records, per source column label, the target field, the basis
(documented preset, other documentation, observed value agreement, observed label), and the
status. It was seeded from `SOURCE_SCHEMAS.md`:

- the documented SOI preset columns (`DOCUMENTED_AND_OBSERVED`; the empty preset cost and fair
  value columns `DOCUMENTED`);
- **"Adjusted cost basis" and "Initial fair value of Investment": `OPEN_QUESTION` (Q14)**;
- other dynamic columns named in the availability matrix: `OBSERVED_UNCONFIRMED`;
- `cstm`: raw only, `OPEN_QUESTION` (Q19).

`derived.derived_value_input` rejects (SQLSTATE `BDCD1`) any field value whose *current* mapping
is not `DOCUMENTED` or `DOCUMENTED_AND_OBSERVED`, any superseded field value, and any Unknown
input to a `DERIVED` result. A mapping changes only by a new superseding row (by migration or
review; the pipeline writer role cannot write mappings).

## 7. History and "current"

- Single-chain tables (decisions, classifications, mappings, field values, evidence status,
  coverage): the first row for a subject is the root; every later row must supersede the
  current head with a reason (SQLSTATE `BDCS1` otherwise); a row can be superseded once, so the
  head is unique. `current_*` views return the head.
- Multi tables (registrant links, registrant and filing attributes, aliases, instrument
  attributes, groups): several independent rows per subject may be current at once; views
  return all of them. `registry.current_filing_registrant` reports `LINKED`, `MULTIPLE`, or
  `UNKNOWN` instead of choosing.
- SEC refreshes: a new checksum at the same URL is a new `raw.artifact` linked by
  `raw.artifact_lineage`; unchanged rows can be linked by `obs.observation_equivalence`.
- Amendments: both filings and all observations are kept. Phase 2 records an `UNRESOLVED`
  `AMENDS` decision with no target (`NO_AMENDMENT_MATCHING`); `PREVRPT` is raw only (Q17).
- Cross-source disagreements (form, filed date, registrant CIK) remain as separate values
  plus a `FAIL` validation result and `CONTRADICTS` supplementary evidence. Nothing picks
  a winner.
- `ref.registry_field_mapping` records each loaded source field and whether it is
  documented or only observed. Observed is not authoritative.

## 8. Vocabularies

Guardrail-fixed sets are PostgreSQL enums in `ref` (`resolution_state`, `value_state`,
`mapping_status`, `evidence_level`, `evidence_status`, `coverage_state`, `parse_status`,
`period_role`, `duration_kind`, `currency_state`, `scale_state`, `validation_outcome`,
`actor_kind`, `filing_link_source`, and others). `parse_status` includes `OK` (naive
width equals the header), `FIELD_COUNT_MISMATCH` (unquoted extra tabs or invalid quotes),
and `QUOTED_RECOVERY` (NUM-only valid quoted extra-tab rows). Extensible sets are reference tables
(`ref.source_type`, `ref.dataset_table`, `ref.field_definition`, `ref.registrant_attribute`,
`ref.filing_attribute`).

A decision's confidence classification is its resolution state. No separate data-confidence
column is stored; value state, evidence status, and computed authority cover it (see
`METHODOLOGY.md`).

## 9. Roles

| Role | Privileges |
| --- | --- |
| migration owner | Owns every object; applies migrations; writes reference mappings and rule activations |
| `bdc_pipeline_writer` | SELECT and INSERT on history tables; SELECT on reference tables and views; no UPDATE, DELETE, or TRUNCATE anywhere. Direct INSERT is revoked on helper-only tables (`resolution.legal_entity_consolidation_decision`, `identity.legal_entity_identifier`). |
| `bdc_reader` | SELECT on views only. No SELECT on `identity.legal_entity_identifier`. |

No web role exists yet.

## 10. Error codes

| SQLSTATE | Meaning |
| --- | --- |
| `BDCA1` | Append-only violation |
| `BDCS1` | Invalid supersession |
| `BDCL1` | Missing required link (source, member, or input), checked at commit |
| `BDCD1` | Derivation gate violation |
| `BDCI1` | Cross-row integrity violation (for example raw text not matching its source cell) |
| `BDCR1` | Run state transition refused (currency-bind start, resume, abandon, or a write without the run's liveness lock; ADR 0022) |

## 11. Not in this phase

NUM and other ZIP tables beyond SUB metadata and SOI, universe-wide entity/instrument/position
resolution, authoritative cost and fair-value normalization (Q14 remains OPEN QUESTION),
analytics, and workspaces other than Borrowers. Amendment matching is not
performed. Currency via the undocumented SOI-to-NUM join is not applied. P5-min lands
Golden filing-document bytes and records exact-string `DOCUMENT` checks; it does not
parse iXBRL facts or change Q14 mapping status. P6-min creates one Golden legal entity
from exact normalized names; near-name candidates stay UNRESOLVED. P7-min MATCHED instruments
require a disclosed Investment Type Axis member and keep per-registrant continuity series
separate; unknown type stays UNRESOLVED. Economic groups remain unused. Q14 cost/fair value
stay OPEN_QUESTION. The Phase 8 Golden Gate evaluates this slice and records
`derived.golden_observation_count` v1 on the gate run; it does not insert COST/FV into
`derived.derived_value`, does not MATCH instruments from missing type attributes, and does
not start Phase 10 UI. P9-min stores `derived.observation_event` rows only for
`REGISTRANT_FIRST_OBSERVED_NAME`. That event copies the observation date and evidence.
It does not create an instrument, an amount, a coverage-gap exit, or a Q14 valuation.
Other event types stay blocked. Phase 10-min reads `registry.borrower_observation_listing`
for the Borrowers, Borrower Intelligence, and Sources pages. That view has no cost,
fair value, or instrument identity column. Refinancing, portfolio, market, authentication,
watchlists, and export are not started.

## 12. Position read model

`registry.position_read` is one row per `obs.position_observation`. It is the
shared read contract for later borrower, portfolio, valuation, credit,
refinancing, and market screens. It does not implement those screens.

Observed values are the current `obs.position_field_value` head for principal,
cost, fair value, acquisition date, interest rate, spread, and interest-rate
floor. A head is `REPORTED` only when that field has exactly one current raw
value. The normalized number or calendar date is the stored normalized value.
The view does not parse raw text into a number.

`UNKNOWN` is the text state `UNKNOWN` with a null raw value and a null
normalized value. A field with no row, and a single current row whose stored
state is `UNKNOWN`, both read as `UNKNOWN`. Neither becomes zero.
`NOT_APPLICABLE` is passed through when that is the single current state.
`MULTIPLE_VALUES` means more than one current head, and the view does not pick
one.

`UNRESOLVED` is the resolution state when a legal entity, economic group,
instrument, or position has no single current decision. The target id is null.
A stored `MATCHED`, `PROBABLE`, or `REJECTED` decision is repeated with its
id, method, and evidence. More than one current decision is not collapsed:
the state stays `UNRESOLVED` and the id stays null. Economic-group membership
is read only from `resolution.current_group_membership`. Instrument identity
is read only from a current instrument decision on that observation. Position
continuity is read only from a current continuity decision on that observation.

Maturity columns are `registry.maturity_read`, which reads
`obs.maturity_provenance`. A calendar day stays in `maturity_date`. A month
stays in `maturity_precision`, `maturity_year`, and `maturity_month`, with
`maturity_date` null. Filing-month and reported-month states are the existing
provenance states. This view does not recompute them.

Provenance on each row includes the position observation id, origin SOI row,
filing id, accession, reported date, observation evidence id and level, the
field evidence id when one current field head exists, the resolution evidence
id when one current decision exists, and the maturity evidence id. CIK is the
filing registrant from `registry.current_filing_registrant`, and only when
that link is a single `LINKED` registrant.

`first_observed_event_code` is `REGISTRANT_FIRST_OBSERVED_NAME` when that
stored event exists, and null otherwise.

The view does not infer a fair-value ratio, an origination date, an economic
group, instrument continuity, a similarity score, a rank, or an exit.
`acquisition_date` is the stored acquisition date. A month-only acquisition
does not become a calendar day, and neither form is an origination date.
A period with no position observation has no row. Absence in a later period
is not a repayment or an exit. Cost is not derived from principal. Fair value
is not derived from cost. Q14 cost and fair-value authority stays open:
`principal_currency_state` and the matching cost and fair-value currency
states are the stored states, including `UNKNOWN`.

`registry.borrower_position_observations(uuid)` returns the matched rows of
that view for one legal entity. It filters `legal_entity_id` and
`entity_resolution_state = 'MATCHED'`. It does not match a raw borrower name,
and it does not add a row for a period that has no observation.

## 12b. Legal-entity consolidation (canonical Borrower ID)

`resolution.legal_entity_consolidation_decision` is append-only. The current head
per `from_legal_entity_id` is `resolution.current_legal_entity_consolidation`.
`PROBABLE` proposals do not change identity. `MATCHED` approvals are followed by
`resolution.canonical_legal_entity(uuid)`. Reversal inserts `REJECTED` with a
null target. Legal-entity rows are never deleted. See ADR 0017. Borrower detail
loaders may expand scope with `resolution.legal_entities_with_canonical(uuid)`
so a canonical page includes matched observations from consolidated source UUIDs
without rewriting stored entity-resolution decisions.

## 12c. External identifiers for portfolio legal entities

`identity.legal_entity.id` remains the only canonical Borrower ID. Typed external
identifiers are supporting assertions on append-only
`identity.legal_entity_identifier` (ADR 0018). They are not stored on
`identity.legal_entity_alias`. CUSIP and ISIN stay out of this table.

`ref.legal_entity_identifier_scheme` is the controlled vocabulary. v1 seeds `CIK`
and `LEI`. `relationship_role` is `OWN`, `PARENT`, `AFFILIATE`, or `UNKNOWN`.
`FILER` is not a v1 role. A filer CIK on `registry.registrant` is not copied here
as `OWN`.

v1 stores `raw_value` exactly as retrieved and keeps `normalized_value` NULL.
Supersession is `single_chain` on
`(legal_entity_id, scheme, relationship_role, raw_value)`. Distinct raw strings
remain distinct subjects. `identity.current_legal_entity_identifier` is the
non-superseded tip view. `identity.ambiguous_verified_own_identifier` lists
`(legal_entity_id, scheme)` groups with more than one current `VERIFIED` `OWN`
tip; consumers must not pick a winner.

Writes are helper-only. `bdc_pipeline_writer` and `resolution_writer` have SELECT
but not INSERT on the table and no sequence `USAGE`. Pipeline UNVERIFIED rows go
through `identity.record_unverified_legal_entity_identifier`. Human VERIFIED and
withdrawal rows go through `identity.verify_legal_entity_identifier` and
`identity.withdraw_legal_entity_identifier`, which mint their own `ops.run`.
Identifier helpers do not write entity-resolution or consolidation decisions.
Until a versioned identifier-matching rule is accepted, these rows are storage
and reporting only.

`bdc_reader` reads `identity.current_legal_entity_identifier` and
`identity.ambiguous_verified_own_identifier`. It has no base-table SELECT.
`resolution.canonical_legal_entity` and related canonical helpers run as
`SECURITY DEFINER` so the reader can resolve canonical identity without SELECT
on `identity.legal_entity`.

## 13. Confirmed position period comparison

`registry.position_period_comparison` is one row for one confirmed position
and two observations. The position is `identity.position`. An observation is
eligible only when `resolution.current_position_continuity` is `MATCHED` to
that position. `PROBABLE`, `UNRESOLVED`, `REJECTED`, and a missing decision
produce no row.

The two reporting dates are the observations' `reported_date` values. The
earlier date is strictly before the later date. The pair is the next stored
`MATCHED` observation of that position: no other `MATCHED` observation of the
position has a reporting date strictly between them. A date with more than one
`MATCHED` observation is not an endpoint, and it blocks a comparison across
that date. The view does not pair an observation with itself, does not pair
two observations from the same reporting date, and does not pair observations
because their row ids are adjacent. Filing date is not the comparison period.

Principal, cost, fair value, interest rate, spread, and interest-rate floor
use the normalized numbers already on `registry.position_read`. When both
numbers are stored, `delta` is the later number minus the earlier number.
When either number is missing, `delta` is null and the comparison state is
`INSUFFICIENT_DATA`. Unknown is not zero. A reported raw rate with no
normalized number is not parsed. No percentage is calculated.

Maturity is comparable only when both sides are calendar days
(`REPORTED_STRUCTURED` or `FILING_DISPLAYED`) or both sides are month
precision (`REPORTED_MONTH` or `FILING_MONTH`) with a stored year and month.
`maturity_changed` is true only in those cases when the stored values differ.
A month is not turned into a calendar day. A calendar day compared with a
month is `INSUFFICIENT_DATA`.

Acquisition exposes the earlier and later stored values, including month
precision. A difference is not an origination and not a new investment.

Each row keeps `position_id`, both `position_observation_id` values, both
reporting dates, both accession numbers, and both observation evidence ids.
The chain is comparison, later observation, earlier observation, filing and
evidence.

Observed field change is not itself a credit event.
Absence of a later observation is not evidence of repayment or exit.

The view does not calculate a fair-value ratio, yield, OID, credit score,
risk score, or rank. It does not insert `derived.observation_event`. That
table still allows only `REGISTRANT_FIRST_OBSERVED_NAME`. A principal change,
a fair-value decrease, and a maturity change stay numeric or date comparisons.
They are not repayment, exit, credit deterioration, default, non-accrual, or
refinancing.

`registry.borrower_position_comparisons(uuid)` returns those rows when both
the earlier and the later observation are `MATCHED` to that legal entity on
`registry.position_read`. It copies the stored deltas and comparison states.
It does not subtract, and it does not match a raw borrower name. A comparison
whose two observations resolve to different legal entities is not returned
for either entity.

## 14. Historical valuation

`registry.borrower_position_valuation(uuid)` is one row per matched position
observation of one legal entity. It starts from `registry.matched_entity_position`
for that entity and then reads `registry.position_read`. It does not scan the
observation population for other entities.

Fair value, principal, and cost are the stored states, raw text, and normalized
numbers already on `registry.position_read`. A missing field stays unknown.
Currency codes are the stored codes. The function does not convert currency.

A fair-value change is copied from the entity-scoped period comparison when
the observation is the later endpoint of a confirmed pair, both the
instrument and the position continuity are `MATCHED`, and that comparison is
`COMPARABLE`. Principal, cost, and fair-value period deltas are `COMPARABLE`
only when both sides are reported numerics and stored currency is established
and compatible: both currency states are present and not `UNKNOWN` or
`AMBIGUOUS`, both currency codes are present, and the codes are equal.
Null or unknown currency on either side is `INSUFFICIENT_DATA` and no numeric
delta. The function does not subtract the two fair values again. The
percentage is that stored delta divided by the earlier stored fair value,
times 100, rounded to 6 decimal places, and only when the earlier number is
stored and not zero and currency is established. A zero denominator is
`INSUFFICIENT_DATA` and null.

Fair value / principal and fair value / cost are the stored fair-value number
divided by the stored denominator on the same observation, rounded to 6
decimal places. The denominator must be stored and not zero. The instrument
must be `MATCHED`. An unresolved instrument keeps the reported fair value and
does not receive a change, a percentage, or either quotient. A matching
borrower name is not enough.

Two stored currency codes that differ are not combined. An `AMBIGUOUS`
currency state is not used as a denominator input. `UNKNOWN` currency stays
unknown and is not treated as zero.

`cross_bdc_comparison_state` is `UNAVAILABLE`. A cross-BDC comparison requires
a resolved legal entity, a resolved instrument, established position
continuity, comparable valuation observations, and compatible currency. This
read does not perform that comparison.

The definition label is `valuation.position_history.v1`. These figures are not
a score, a rank, or a credit event. Acquisition date is not an origination date.

## 15. Maturity wall

`registry.borrower_maturity_observations(uuid)` is one row per matched
position observation of one legal entity. It starts from
`registry.matched_entity_position` and reads maturity from
`registry.position_read`, which reads `registry.maturity_read`. It does not
recompute a maturity and it does not turn a month into a calendar day.

`OBSERVED` means the instrument and the position continuity are `MATCHED` and
the stored maturity is either a calendar day (`REPORTED_STRUCTURED` or
`FILING_DISPLAYED`) or a month (`REPORTED_MONTH` or `FILING_MONTH`). A
resolved position with no such maturity is `UNKNOWN`. An unresolved instrument
is `UNRESOLVED_INSTRUMENT`. A matched instrument whose continuity is not
`MATCHED` is `UNRESOLVED_POSITION`. Those rows are not maturity-year buckets.

`registry.borrower_maturity_summary(uuid)` counts resolved observations, known
maturities, unknown maturities, and unresolved rows. The earliest calendar
maturity is the stored raw text of the earliest calendar day. The earliest
month maturity is the stored raw text of the earliest month. The two are not
compared with each other.

`registry.borrower_maturity_years(uuid)` groups observed maturities by the
stored year and the precision class. A calendar year comes from
`maturity_date`. A month-precision year comes from `maturity_year`. Principal
is summed only when every observation in the bucket has a reported principal
number and the same currency code, and none of those currency states is
`UNKNOWN` or `AMBIGUOUS`. The same rule applies independently to fair value.
A missing amount is not zero. Unknown currency is not a total. Fair value is
not used as principal.

`refinancing_outcome_state` is `UNKNOWN`. A maturity change stored on
`registry.position_period_comparison` stays a maturity comparison. It is not
a refinancing. A period with no observation is not a refinancing or an exit.
An acquisition date is not an origination date. Maturity approaching is not
calculated. No probability, score, or rank is calculated. The definition label
is `maturity.position_history.v1`.

## 16. Historical refinancing outcomes

`registry.borrower_refinancing_outcomes(uuid)` reads
`registry.borrower_position_comparisons` for one legal entity. It emits a row
only when that comparison already stores `maturity_changed` and
`maturity_comparison_state = 'COMPARABLE'`, and both observations are
`MATCHED` to the same instrument and the same position. The event type is
`MATURITY_CHANGED`. `refinancing_outcome_state` is `UNKNOWN`. `event_date` is
null. The earlier and later `reported_date` values stay report dates.

No documented SOI field, filing relationship, or observation event states that
a debt was refinanced, replaced, repaid, or paid off.
`derived.observation_event` still allows only `REGISTRANT_FIRST_OBSERVED_NAME`.
Filing `AMENDS` decisions stay `UNRESOLVED` with method `NO_AMENDMENT_MATCHING`.
The function does not search raw text. A maturity change, a missing later
observation, a new instrument, an acquisition date, and an instrument type
that contains the word refinanced do not become another event type.

Principal values are the stored raw text and currency code. A missing
principal stays unknown. Currency is not converted. No amount is estimated.
The definition label is `refinancing.outcome_history.v1`.

## 17. BDC portfolio holdings

`registry.bdc_portfolio_scope(text, date)` is the position-observation
population for one registrant CIK and one reported date. The CIK filter is
`registry.portfolio_detail_filing`: a filing is included only when every
current registrant link names that one CIK. Another reported date is absent.

`registry.bdc_portfolio_holdings(text, date, integer, integer)` returns one
page of holdings from that scope. Facts are copied from
`registry.position_read`. Instrument type is the stored research field when
exactly one reported value exists; otherwise the state is `UNKNOWN` or
`MULTIPLE_VALUES`. A missing amount stays unknown. Currency is not converted.
The definition label is `portfolio.holdings.v1`.

`registry.bdc_portfolio_summary(text, date)` counts observations, resolved
positions (`MATCHED` instrument and continuity), unresolved rows, known
principal, known fair value, known maturity, and unknown or ambiguous
currency. Principal and fair value are totaled only when every holding on
that date has a reported number and the same known currency. A missing
amount is not zero. Unknown currency is not a total. Counts are stored rows,
not a score.

`registry.bdc_portfolio_changes(text, date)` lists confirmed
`registry.position_period_comparison` rows whose later observation is in that
CIK and reported date. Deltas are copied. A missing later observation is not
a row and is not a repayment or a refinancing.

## 18. BDC portfolio period changes

`registry.bdc_portfolio_period_identity(text, date)` returns position identity
for one CIK and reported date from `registry.bdc_portfolio_scope` and
`registry.position_read`.

`registry.bdc_portfolio_period_changes(text, date, date)` compares two
reporting periods of one CIK under `portfolio.period_changes.v1`. Only
positions with `MATCHED` instrument resolution, `MATCHED` continuity, and a
non-null `position_id` participate. Change types are:

- `EXISTING_POSITION_CHANGED` — a stored `registry.position_period_comparison`
  joins the two dates and at least one of fair value, principal, cost, or
  maturity changed.
- `NEW_POSITION_OBSERVED` — a resolved position present only in the later
  period. It is not an origination.
- `POSITION_NO_LONGER_OBSERVED` — a resolved position present only in the
  earlier period. It is not a repayment or a refinancing.

An unresolved instrument is absent from change rows. A borrower name is not
an instrument. A position with more than one matched observation on a
selected date is ambiguous and is not treated as new or absent.

`registry.bdc_portfolio_period_summary(text, date, date)` counts earlier and
later observations, unresolved rows, resolved positions observed in both
periods, confirmed changes, new observations, no-longer-observed positions,
and ambiguous positions. Counts are stored rows or stored positions, not a
score.

## 19. Filing loan lines

`obs.filing_loan_line` is append-only, one row per loan-like iXBRL investment context at a
periodic filing's period end (ADR 0024). The maturity is the date printed on the row carrying that
context. `NOT_TAGGED`, `UNAVAILABLE`, and `UNRESOLVED` are not zero. `borrower_text` is printed
text, not a resolved legal entity.

Rule version 2 adds the full interest rate, fair value, and `accrual_state`. `NON_ACCRUAL` needs the
filer's footnote for that period end. `NOT_MARKED` means that footnote is not on the loan.
`UNAVAILABLE` means the filing has no such footnote. Rows read by version 1 keep these fields NULL.
`principal_currency_tagged` keeps a tag that the printed row does not support. `principal_currency` is then
the printed currency, or NULL when the row prints none or two (rule version 3).

`registry.loan_maturity_list` is the latest loaded filing per BDC compared with the one before it by
printed name. It is not instrument continuity. `LINE_NOT_IN_LATEST` and `BORROWER_NOT_IN_LATEST`
are not repayments.

`obs.exchange_rate` is append-only: one published Federal Reserve H.10 rate per currency and day (ADR 0025).
`registry.loan_line_usd` derives the US dollar amount of a non-dollar principal. A line without a stated
currency or a published rate has no row, which is unknown and not zero. `value_state` in
`registry.loan_maturity_list` still compares the reported currencies.

`obs.borrower_sponsor` is append-only: one reviewed sponsor finding for one printed borrower-name
key (ADR 0026). The key is the loan-list grouping key, not a legal entity. `NAMED` keeps the
sponsor text. `NOT_FOUND` and `NO_PRIVATE_EQUITY_SPONSOR` keep no sponsor name. A borrower with
no current row is Unknown. `registry.borrower_sponsor_read` is the list read path.

`obs.borrower_listing` is append-only: one reviewed listing for one printed borrower-name
key (ADR 0027). The key is the loan-list grouping key, not a legal entity and not a CIK.
The row keeps the registrant name, exchange, and symbol as printed. A borrower with no
current row shows no listing line. That absence is not a finding that the borrower is
private. `registry.borrower_listing_read` is the list read path.
