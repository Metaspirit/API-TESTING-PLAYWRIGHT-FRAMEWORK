# API Test Plan

| | |
|---|---|
| Version | 0.2 DRAFT |
| Date | 2026-12-15 |
| Structure | Aligned to ISO/IEC/IEEE 29119-3 and the ISTQB test process |
| Status | Framework-level content complete. Items marked **PENDING** need the test basis or a stakeholder decision. |

## 1. Scope

**In scope**
- Functional, negative, contract, security and workflow testing of every API in `docs/api-inventory.md`
- Lightweight non-functional checks: response time against SLA, idempotency, rate-limit behaviour
- The test framework itself: unit checks of the production guard, redaction, retry policy and custom matchers

**Out of scope**
- Load, stress and soak testing (recommend k6 as a separate project)
- Full penetration testing; `@security` covers automated OWASP API Security Top 10 checks only
- UI testing, and direct testing of third-party dependencies

**Test items:** `petstore` (OpenAPI v1.0.27): 3 resources, 19 operations. Petstore is a public demo used to build and
prove the framework. Proposed pilot: `petstore/pet`.

## 2. Test basis

| Source | Use | Status |
|---|---|---|
| OpenAPI / Swagger spec | Contract oracle, types, schemas, boundaries | Available for `petstore` |
| Postman collections | Supplementary endpoints and examples | None supplied |
| Stories / acceptance criteria | Business rules, requirement IDs | None supplied; using `SPEC:<operationId>` |

Where only a spec exists, tests trace to `SPEC:<operationId>`. Behaviour the basis does not define becomes an
open question, never an assumed expected result.

## 3. Test levels and types

Level: API system test and system integration test, against deployed environments.

| Type | Tag | Main techniques | Purpose |
|---|---|---|---|
| Smoke | `@smoke` | EP | Is the build worth testing? |
| Functional | `@functional` | EP, DT, UC | CRUD, filtering, sorting, pagination |
| Negative | `@negative` | EP, BVA, EG | Invalid partitions, boundaries, protocol errors |
| Contract | `@contract` | EP | Every documented response against its schema |
| Security | `@security` | DT, EG | Authentication, role matrix, BOLA, mass assignment, data exposure |
| Workflow | `@workflow` | ST, UC | Valid and invalid transitions, multi-resource flows |
| Non-functional lite | `@nfr` | BVA, EG | SLA, idempotency, 429 handling |

`@readonly` is added to tests that are safe in production. `@nightly` keeps a test out of pull request runs, for example
because it depends on data that other users can change.

## 4. Approach

1. **Analyse** the test basis and raise open questions.
2. **Score risk** per endpoint: likelihood (1-3) x impact (1-3). 6-9 = `@P1`, 3-4 = `@P2`, 1-2 = `@P3`.
3. **Design** cases in `docs/test-design/<api>/<resource>.md`, approved before implementation.
4. **Implement** against typed collections. Positive tests check status, schema and business fields.
5. **Execute** in parallel with self-created, self-cleaned data.
6. **Triage** failures as test defect, environment/data issue, product defect or spec ambiguity.
7. **Report** results and requirement traceability.

BVA uses 2-value boundaries by default and 3-value for P1. Assertions are never weakened to obtain a pass.

## 5. Risks

### 5.1 Product risks (provisional)
Generic API risks, to be re-scored per endpoint. L = likelihood, I = impact.

| ID | Risk | L | I | Score | Mitigation |
|---|---|---|---|---|---|
| PR-1 | A user can access another user's data (BOLA) | 2 | 3 | 6 | Cross-user access tests on every ID-based endpoint |
| PR-2 | Role permissions enforced incorrectly | 2 | 3 | 6 | Decision table: each role x each endpoint |
| PR-3 | Implementation drifts from the contract | 3 | 2 | 6 | Schema validation of all documented responses |
| PR-4 | Invalid input accepted or causes 5xx | 3 | 2 | 6 | EP and BVA on every constrained field |
| PR-5 | Invalid state transition allowed | 2 | 3 | 6 | State transition tests, valid and invalid |
| PR-6 | Sensitive data exposed in responses | 2 | 3 | 6 | Field exposure checks, strict schema mode |
| PR-7 | Duplicate requests create duplicate records | 2 | 2 | 4 | Idempotency tests |

### 5.2 Project risks

| ID | Risk | L | I | Score | Mitigation |
|---|---|---|---|---|---|
| PJ-1 | Test basis incomplete | 3 | 2 | 6 | **Already occurred.** Petstore defines no limits or error schemas; gaps are raised as open questions |
| PJ-2 | Tests alter production data | 1 | 3 | 3 | Client-level guard, `@readonly` enforcement, unit tests of the guard |
| PJ-3 | Secrets leak through logs or reports | 2 | 3 | 6 | Redaction by default, redacting reporter, traces off, report scan before publishing |
| PJ-4 | Credentials for every role not available | 2 | 3 | 6 | Agree the role mapping before the pilot |
| PJ-5 | Unstable or shared test environments | 2 | 2 | 4 | Health check in setup, `runId`-prefixed data, orphan sweeper |
| PJ-6 | Security probes trigger WAF or alerts | 2 | 2 | 4 | `allowSecurityProbes` per environment, agreed with its owner |
| PJ-8 | Public demo is unstable, shared and outside our control. **Has occurred** (inventory L8) | 3 | 2 | 6 | Unique IDs, never assert global counts, health check; keep PR gates independent of it |
| PJ-9 | Public demo data is visible to anyone | 2 | 2 | 4 | Synthetic data only |
| PJ-7 | Deployed version differs from the spec | 2 | 2 | 4 | Record and confirm the spec version before triage |

## 6. Entry and exit criteria

**Entry**
- Spec available and passes validation; target version deployed and healthy
- Credentials available for every role under test
- Test design approved, with no open questions affecting P1 cases

**Exit**
- 100% of P1 cases executed, and each passed or has a defect raised
- All documented responses schema-validated
- No open critical or high defects, or written risk acceptance
- Traceability matrix generated; flaky results reported
- No blocking findings from the reviewer gate

**Suspend** when the health check or authentication fails. **Resume** after smoke passes.

## 7. Environments

| ENV | Suite | Destructive calls | Security probes | Rate-limit tests | Base URLs |
|---|---|---|---|---|---|
| dev | All; PR runs `@smoke` + `@contract`, without `@nightly` | Yes | Limited (public demo) | **No** (public demo) | `https://petstore3.swagger.io/api/v3` |
| sit | Nightly regression | Yes | Yes | No | PENDING |
| uat | Nightly regression | Yes | No | No | PENDING |
| preprod | Release `@smoke` | No | No | No | PENDING |
| prod | `@readonly` smoke | **No** | **No** | **No** | PENDING |

Capabilities are proposed defaults for confirmation by environment owners.

## 8. Test data

- Built by typed builders, prefixed with `runId`, reproducible from a logged seed
- Teardown registered on creation and run in reverse order, including after failure
- Static reference data in `test-data/<env>/<api>/`; no secrets and no real personal data

## 9. Tools

Versions are the latest published on 2026-12-15 unless noted.

| Tool | Version | Purpose |
|---|---|---|
| Node.js | 24 (installed) | Runtime |
| `@playwright/test` | 1.66.0 | Runner, HTTP client, assertions |
| TypeScript | 5.x, **not 7.0.2** | `openapi-typescript` requires `^5.x`; `typescript-eslint` requires `<6.1.0` |
| `openapi-typescript` / `swagger-parser` | 7.13.0 / 13.1.0 | Type generation, spec validation |
| `ajv` / `ajv-formats` | 8.20.0 / 3.0.1 | Schema validation |
| `zod` | 4.6.7 | Configuration validation, typed parsing |
| ESLint / `eslint-plugin-playwright` / Prettier | 10.17.0 / 2.12.3 / 3.10.3 | Static quality gates |

## 10. Defects, reporting and deliverables

- Product defects keep the failing assertion and record expected, actual, correlation ID and requirement.
- Reports: HTML, JUnit (CI), JSON and a requirement-to-result CSV.
- Playwright retries: 0 locally, at most 1 in CI. A pass on retry is reported as flaky.
- Deliverables: this plan, inventory, test designs, automated suites, traceability matrix, defect reports.

## 11. Open items

### Needed from stakeholders

| # | Question | Proposed default |
|---|---|---|
| Q1 | Where is the spec for each API? | **Resolved:** Petstore v3 |
| Q2 | Base URL per environment, where different from the spec's `servers` | Use `servers` for dev; leave others unset and fail clearly if selected |
| Q3 | Which roles exist, and what credentials map to each? | `standard` (both scopes) and `read-only` (`read:pets`). The demo ignores credentials, so use dummy values |
| Q4 | Which resource is the pilot? | `petstore/pet`: full CRUD, the only resource with declared auth on every operation, and working live |
| Q5 | CI platform | **Decided:** GitHub Actions, see `.github/workflows/api-tests.yml` |
| Q6 | Source of requirements | `SPEC:<operationId>` |
| Q7 | SLA thresholds | None. `@nfr` timing tests wait for agreed values |
| Q8 | How should known product defects appear in CI? | Leave the test failing and link the defect; do not use `test.fail()` |
| Q9 | Should release tests in preprod create, update or delete data? | **Decided 2026-12-15:** no. `allowDestructive` stays `false`, so only `@readonly` tests run there |

### Petstore open questions

| # | Question | Proposed default |
|---|---|---|
| P1 | Which code applies to invalid pets: 400 or 422? | Accept either documented code; any 2xx is a failure |
| P2 | What should missing or invalid credentials return? 401/403 are not documented | Expect 401; failures are logged as defects |
| P3 | What format should error bodies have? | Check status only, as no schema exists to check against; record the gap |
| P4 | Are there limits on name, tags or photo URLs? | No length boundary tests until limits are supplied |
| P5 | Are any pet status changes forbidden? | Treat all changes between the three statuses as valid; no invalid-transition tests |

### Ambiguities in the framework brief, with proposed resolution

| # | Ambiguity | Proposed resolution |
|---|---|---|
| A1 | Endpoint keys are defined as camelCase `operationId`, but examples use generic `create` / `get` / `remove`. Generic CRUD, `seed` and cleanup need to know which endpoint does what. | Key = `operationId`, plus an `action` field (`list`, `get`, `create`, `update`, `remove`) inferred by the importer and editable |
| A2 | The guard blocks only endpoints flagged `destructive`, so a mis-flagged endpoint could write to production. | `destructive` is mandatory; importer sets it `true` for every POST/PUT/PATCH/DELETE. Setting `false` (e.g. a search via POST) is a reviewed change |
| A3 | Projects are described both as per test type and as per API. | Per API; test types are tags |
| A4 | Projects are "generated from the inventory", which is a Markdown file. | Derive from the `collections/` folders; the inventory stays a human-readable report |
| A5 | Seven test categories, but only six spec files listed. | Add `<resource>.nfr.spec.ts` |
| A6 | The contract template tags a test `@readonly` although its `seed` call creates data. | `seed` reads `test-data/` where destructive calls are disallowed and fails clearly if data is missing |
| A7 | Automatic retry on 429 would hide the behaviour rate-limit tests check. | Per-call `retry: false` option |
| A8 | Builder imports are shown without the API folder, unlike the architecture. | `@builders/<api>/<resource>.builder` |
