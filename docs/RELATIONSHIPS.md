# Transitive relationships and Drill To

Status: **revised design; not implemented**. Updated 14 December 2026 after reviewing Lyric Supply Chain Objects planning schemas at commit `5af957e1b7b1bb92723df6919bf971638bf98883`. The [HTML walkthrough](DRILL_TO_SUPPLY_EXAMPLE.html) owns the complete tabular examples, configuration decisions and acceptance cases. This revision supersedes the earlier static PK/FK-only scope and fictional ComponentResource/Resource–Supplier example.

## Purpose and boundaries

Resolve related tuples, filter a selected target, then return records or evaluate its configured measures. This is related-data navigation, not a new measure aggregation, allocation or editing path. It works independently of Base. No graph database, copied all-pairs relationship table or flattened Product–Supplier population is needed.

Dimensions, Supporting Tables and Transactions may all be origins, intermediate records or targets when explicit links, roles and permitted directions support the navigation. Dimensions identify business members; table keys identify records. Neither category, matching names nor a Transaction's output Dimension alone establishes every entity relationship.

BOM can own measures. Keep it Supporting for structural relationships only; author it as a Transaction when exposing component quantities, scrap or cost as ordinary measures. Do not duplicate it under both categories merely to enable traversal and measures. Dependency checks still govern role changes. Measure policies remain explicit; quantity-per semantics do not imply SUM.

## Schema findings and confirmed design extensions

Use the external package's **planning** variants; do not mix its network/simulation fields or interpret Input/Output as our semantic categories.

- `bom` maps both `(product_id, location_id)` and `(component_id, location_id)` to `planning_policy.(product, location)`. Preserve Finished Product and Component roles on these composite mappings.
- `line_capability.bom → bom.bom_id` does not cover the full BOM record key. A BOM legitimately has multiple components. Import this as a candidate membership relationship, not proof of unique lookup. Confirm additional product/plant conditions when the business route requires them.
- `resource_capability` references operation context without the line-capability version date, and resource/plant without the production-resource version date. Business identity and dated record identity are separate.
- BOM, vendor eligibility and capabilities have validity windows. `production_resource` becomes effective at its start date until the next version of the same resource/plant. Temporal resolution is now in scope.
- Some external primary-key fields are optional, including `bom.bom_item`. Schema declarations alone cannot prove valid non-NULL/unique record identity. Flag gaps; require explicit correction/default/key selection and validation before identity-dependent operation. Never silently invent sentinels or drop key columns.
- `sourcing_matrix.product` describes IDs, types, classes or groups. Literal-ID equality is not a complete interpretation. Require a configured selector expansion/mapping; do not infer fuzzy or wildcard execution.
- No declared production-resource-to-vendor link was found in the reviewed planning schemas. Procurement uses `vendor_location_capacity`; resources use line/resource capability. Do not invent a resource-supplier connection.

## Generic metadata contracts

One authoritative connection definition per equivalent semantic link; reuse existing proven mappings rather than duplicate authorities. The record container/API spelling is implementation work; these responsibilities are fixed:

1. **Relationship:** stable ID, source/target logical semantic owner IDs, ordered type-compatible column-ID pairs, business roles, allowed direction, connection mode (Unique lookup or Related-record membership) and explicit predicates. No physical database/view bindings or hard-coded package table names.
2. **Optional temporal resolution:** Explicit interval or Effective-from-until-next; partition/business-key IDs; start/end column IDs; configured interval boundaries; binding to an As-of request parameter. Record identity stays separate from version-selection identity.
3. **Named navigation:** origin, target contract (member list, records or measures), confirmed path/steps and correlated tuple conditions, allowed source contexts, carry/replace/source-only filters, required parameters and enabled state. All eligible alternatives versus a selected BOM/process must be explicit. Branch/fallback rules, when authored, must also be explicit; no global automatic union or fallback.
4. **Optional import provenance:** package/revision/variant and source references, suggestion diagnostics and confirmed overrides. Re-import reports differences and never silently overwrites manual definitions. Metadata text is not executable code.
5. **Lifecycle validation:** revision/schema/dependency fingerprints, validation results and optimistic guards. Selected members and As-of dates are runtime context, not scenario-specific shared definitions.

Manual authoring is always available. An optional schema adapter prefills candidates from primary/foreign keys, normalises scalar/list key syntax and reports gaps. It does not bypass validation, select business routes or require the external package at runtime. The same generic definitions drive both authoring flows.

## Relationship and temporal semantics

- **Unique lookup:** the referenced tuple must be proven unique under its predicates and temporal resolution. A strict FK to a valid declared unique tuple is one source of this evidence, not the only assumed meaning of every imported FK. Duplicate matches fail; no arbitrary MAX/FIRST winner.
- **Related-record membership:** any complete allowed witness qualifies a target identity. Several BOM components or eligible vendors are legitimate. Preserve each target record once without flattening their raw measures together.
- **Explicit interval:** equality tuples plus configured start/end conditions. The walkthrough uses inclusive start/end dates. All relevant active/category/type predicates are explicit navigation/saved-output configuration, not magic field-name rules.
- **Effective-from-until-next:** for the exact business-key tuple, latest start not after As-of is effective; the next start is the exclusive end. Before the first start there is no match. The last version has no derived end unless another explicit predicate/horizon bounds it. Duplicate starts under the same declared identity fail.
- **Initial time input:** an explicit calendar As-of date is required for dated routes. No implicit today or period-start date. A selected week/month needs a chosen As-of date; whole-period overlap/coverage questions are outside this version.
- Overlapping membership records may be legitimate alternatives. A declared unique lookup cannot produce multiple qualifying versions. Cardinality is a validated contract, not a guess based on table names or keys containing dates.
- NULL equality values are nonmatches, never wildcards. Valid no-match returns an empty target with unresolved-link diagnostics. Missing/ambiguous/stale/unsupported definitions fail clearly; never drop a condition or return unfiltered data.

## Planning examples and exact assumptions

See the [sample data and three cases](DRILL_TO_SUPPLY_EXAMPLE.html#data). Values are fictional; tables show selected fields, not complete import templates. Complete loads must satisfy remaining required fields and referenced catalogs.

### Eligible component suppliers

Input: BIKE-A, PLANT-1, explicit As-of date. Filter `bom` on finished product/location, active Production-category rows and configured input component literal `IP`; resolve its validity. Carry `(component_id, location_id)` tuples intact to active, effective `vendor_location_capacity.(product_id, location_id)`, then resolve `vendor_id → vendor.vendor_id`.

On 15 January 2027 the example returns S1/S2; on 15 February it returns S1/S3. Other plants and unrelated seat components remain excluded. All eligible vendors are returned; no capacity threshold, source priority, contract preference or split allocation is inferred. Other allowed input-component spellings require explicit normalisation/inclusion in predicates.

### Related component purchase orders

Use the same effective BOM tuples to filter `purchase_order.(product_id, receipt_location_id)`. Return matching `(order, order_item)` identities and/or actual supplier via `supply_vendor_id`. This route does not pass through current vendor eligibility. As-of selects the BOM, not PO delivery/creation dates. Those require separately named predicates; saved Transaction filters remain in force.

PO-100/10 and PO-101/10 qualify in the example. PO-102 concerns a different component; PO-103 receives at another plant. WHEEL-1 is shared with BIKE-B: related quantity is not proven to be reserved for BIKE-A. No forecast multiplication, requirements explosion or allocation is performed.

### Production resources

Confirm BIKE-A / PLANT-1 / PROC-1 / OP-10 / LINE-1 / BOM-A. Resolve active, Production-type effective line capability, then effective resource capability using all five product/plant/process/operation/line columns. Where tracing operation BOM membership, match `line_capability.(bom, product, plant)` to `bom.(bom_id, product_id, location_id)` and preserve role/context. Matching multiple BOM components must not multiply the operation/resource result.

Resolve `resource_capability.(resource_id, plant)` to `production_resource.(resource_id, plant_id)` using Until-next version semantics. RES-1 has four available units on 15 January and two on 25 January; required quantity remains two. This is record navigation, not a capacity-feasibility solver. No automatic process selection from priority and no supplier connection are inferred.

## Filter context and exact measure capability

Carry one original role-qualified typed context, not feedback from sibling targets. A finished-product filter resolves finished members and is replaced by component members where the route changes roles; finished Brand must not be reapplied to component Brand. Plant, demand location and receipt location require explicit applicable mappings. Every relevant filter is carried, replaced or visibly source-only; unsupported unhandled context fails.

The As-of parameter controls only its configured predicates, not every target date field. A Forecast Week does not become PO Due Week. The examples require an explicit production-plant context and selected date rather than guessing from an unrelated demand location/period. Reverse/linked filtering is opt-in.

Member targets return identities; record targets return records; measure targets require sufficient detail to apply membership before existing policy-aware aggregation and formula evaluation. AggregateFirst recomputes at the requested filtered grain. A coarser total mixing matching/nonmatching records cannot be exactly filtered by retaining the entire total. Use sufficient detail or report exact filtered measures unsupported. Do not combine incompatible measures merely because a navigation path exists.

Related subsets may overlap. One shared order/charge may appear in multiple product drills, but is not automatically attributed to each. No pegging, allocation, disaggregation or additional edit permission follows. Existing imported pegging reports may be ordinary target data; exact contribution is not inferred from names or descriptions. No promise of source reconciliation for manual edits, given the absence of a durable edit journal. Existing mixed-grain assignment/NULL/date-resolution semantics also cannot be replaced by raw related-row sums.

## Query planning and execution

1. Capture typed filters, member roles, complete tuples and required As-of/operation context. Preserve AND/OR and same-intermediate-row correlation.
2. Discover bounded candidate paths from explicit/proven links, then execute only a modeller-confirmed named route. Shortest route is not business meaning. Validate operation/BOM selection or explicitly return all eligible alternatives as defined.
3. Validate relationship/schema versions, identities, relied-upon cardinality and temporal contracts under existing revision/read/build guards. Missing or changed bindings invalidate the plan. Use saved transformed semantic outputs and their filters; no fallback to raw physical input or unsaved drafts.
4. Compile server-side equality/temporal predicates and tuple membership (SEMI JOIN or equivalent subqueries). Keep intermediate keys and bulk work inside ClickHouse; Python/browser receives bounded outputs/status only. Deduplicate key membership and target identity, never unrelated records with equal display values.
5. For measure targets, apply filters at sufficient supporting detail before configured aggregation/formulas. Existing single-compatible-source requirements and edit/grain invariants remain authoritative; no arbitrary raw-fact flattening or cross-source assembly.
6. Return target results, applied context, total counts and Why connected diagnostics with bounded witness detail. Pagination limits display rows only, never upstream membership. Missing mappings are empty valid matches, whereas schema/definition ambiguity or resource bounds produce explicit errors, not partial results.
7. Dependency/schema changes invalidate cached plans; runtime key-set caches require explicit data-freshness/invalidation guarantees. No new materialised closure or duplicated planning/value table is introduced. Externally mutable live views retain their existing snapshot-consistency limitations.

The existing grain relationship analyzer proves roll-up/down, formula availability and edit compatibility; it is not this general relational/temporal path catalog. Keep a separate pure relationship planner and reuse repositories, saved schemas, predicates, lifecycle guards and warehouse adapters. Verify generated queries on pinned ClickHouse during implementation. See the [official JOIN reference](https://clickhouse.com/docs/reference/statements/select/join).

## Scope and delivery acceptance

In scope: read-only, role-qualified equality paths with composite conditions; unique lookup versus membership; explicit validity windows and Until-next versions; explicit As-of dates; confirmed alternative/path choices; generic manual setup and optional schema suggestions. Authored branches/fallbacks require an explicit contract and validation, not automatic inference; the real-schema examples require no fictional Resource–Supplier fallback.

Out of scope: recursive BOM explosion; automatic alternative/process optimisation; whole-period overlap/coverage; arbitrary range/fuzzy/wildcard joins; selector expansion without a configured resolution; new pegging/allocation calculation; write-through navigation; new edit permissions; manual-edit reconciliation. Fail unsupported requests rather than approximate.

Before delivery verify January/February eligibility, version changes, compound plant/operation correlations, distinct target identities, NULL/orphans, missing dates, duplicate/optional keys, unique-lookup overlap, partial-key membership, ambiguous/manual routes, stale definitions, reverse-direction permissions, no fan-out, sufficiently detailed measure filtering, bounded query/search/paging and existing materialisation/edit regressions. The [HTML final section](DRILL_TO_SUPPLY_EXAMPLE.html#conclusion) lists concrete expected outputs.

No application implementation, migration or live-data change is implied by this document update. APIs, schema records, planners, user interfaces and tests remain implementation work.

## Vendor references and limits of the comparison


These are public product patterns, not claims about proprietary storage schemas or exact internal algorithms:

- SAP IBP 2511 documents contextual navigation passing component product ID as product ID, retaining previous-navigation filters and BOM navigation using Product/Location/Component Product. This directly supports the role-remapping example. See [What's New 2511, contextual navigations, printed pages 81–82](https://help.sap.com/doc/45c890e3fae24341bba7f2ee37edd1aa/2511/en-US/ef619e53b0004247b6aca7d94f3e0fc3.pdf#page=82). Its 2502 documentation also describes attribute mapping using master data to obtain target filter values.
- Kinaxis describes mapped business objects/relationships and traceable impact paths in its [Semantic Graph](https://www.kinaxis.com/en/semantic-graph). Its public [author certification objectives](https://www.kinaxis.com/en/knowledge-services/certification) include configuring drill to details and worksheet variables. Public material does not expose the exact configuration schema needed to reproduce its implementation.
- o9 describes an Enterprise Knowledge Graph connecting enterprise systems and products/customers/suppliers/resources in its [IBP overview](https://o9solutions.com/solutions/integrated-business-planning). This supports explicit business relationship modelling; it does not document arbitrary automatic A/B/C filter inference or exact UI fields.

Our proposed modeller-configured relationships plus named navigation/filter mappings adopt those observable patterns while retaining MongoDB metadata and ClickHouse execution. They do not require copying a vendor's database architecture.

