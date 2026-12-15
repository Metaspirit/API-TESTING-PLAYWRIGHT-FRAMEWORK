---
name: api-test-design-istqb
description: Derive API test conditions and test cases from an OpenAPI spec, user stories or acceptance criteria using ISTQB techniques (equivalence partitioning, boundary value analysis, decision tables, state transition, use case, error guessing) with risk-based priority and requirement traceability. Use before writing tests for any API resource or endpoint, or when asked for API test cases, coverage or a test design.
---

# API Test Design (ISTQB)

Output: `docs/test-design/<api>/<resource>.md`. Follow the ISTQB fundamental test process: **analyse → design → (then) implement**.
Never invent behaviour. Anything unspecified goes into **Open Questions**, not into a test.

## Step 1 — Analyse the test basis
For each endpoint record: method, path, purpose, roles allowed, request fields (type, required, format, min/max, enum, pattern, default), response codes documented, side effects, state changes, idempotency, rate limits, pagination, related stories/AC IDs.
Flag: missing error codes, undefined limits, unclear validation, contradictions between spec and stories.

## Step 2 — Risk assessment (risk-based testing)
Score each endpoint: **Likelihood** (complexity, change frequency, defect history) × **Impact** (money, data, security, customers) on 1–3.
Score 6–9 → `@P1`, 3–4 → `@P2`, 1–2 → `@P3`. Depth of testing follows priority.

## Step 3 — Identify test conditions with techniques
| Input / behaviour | Technique | What to derive |
|---|---|---|
| Any field with a value set (enum, type, format) | **EP** | 1 valid partition each + each invalid partition (wrong type, null, empty, not in enum, bad format) |
| Strings with length limits, numbers, dates, page size, arrays | **BVA** (2-value; 3-value for P1) | min-1, min, max, max+1 (and min+1, max-1 for 3-value) |
| Combined business rules (role × status × flag) | **Decision table** | One test per rule column; collapse impossible combos with reason |
| Resources with lifecycle (status field) | **State transition** | All valid transitions (0-switch), every invalid transition from each state → 409/422 |
| Multi-step business flows | **Use case** | Main flow + alternative + exception flows across resources |
| Experience-based | **Error guessing** / checklist below | Faults typical for APIs |

## Step 4 — API error-guessing checklist (apply to every endpoint)
- Request: missing body, malformed JSON, wrong `Content-Type` (415), unknown fields (ignored or 400 — per spec), extra-large payload (413), unicode/emoji, leading/trailing spaces, SQL/NoSQL/script injection strings (must not 5xx or echo unescaped)
- Path/query: non-existent ID (404), malformed ID (400), other user's ID (BOLA → 403/404), negative/zero page, page size > max, unsupported sort field
- Method: unsupported verb (405 + `Allow` header)
- Auth: no token, malformed, expired, wrong audience/scope (401/403); each role vs each endpoint (role matrix)
- Mass assignment: sending read-only/privileged fields (`id`, `createdAt`, `role`, `price`) — must be ignored or rejected
- Concurrency/idempotency: duplicate POST (409 or idempotency-key replay), repeated PUT/DELETE gives same result
- Response: no sensitive fields (passwords, internal IDs, stack traces), correct headers (`Content-Type`, security headers, `Cache-Control` on sensitive data), consistent error format
- NFR: response time vs SLA, 429 with `Retry-After` when rate-limited

## Step 5 — Status code oracle
Use the spec first. When the spec is silent, do not assume — raise an Open Question proposing the conventional code:
200 read/update · 201 create (+`Location`) · 202 async accepted · 204 delete · 400 malformed · 401 unauthenticated · 403 unauthorised · 404 not found · 405 method · 409 conflict/invalid state · 415 media type · 422 validation · 429 rate limit · 5xx never acceptable as an expected result.

## Step 6 — Write test cases
Table per endpoint:

| ID | Title | Technique | Priority | Preconditions | Input / Steps | Expected result (status, schema ID, key fields, headers) | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|
| TC-ORD-001 | Create order with valid mandatory fields | EP | P1 | auth: standard | POST /orders valid body | 201, `shop-api.orders.create.201`, status=DRAFT, Location header | ORD-US-12 | @functional @smoke @EP @P1 |

Rules: one condition per test case; expected result is specific and checkable; every case traces to a requirement ID (use `SPEC:<operationId>` when only the OpenAPI exists).

## Step 7 — Coverage summary & exit criteria
End the document with:
- Coverage: endpoints covered / total, documented status codes covered / total, requirements covered / total, techniques used per endpoint
- State transition coverage (valid and invalid transitions)
- Role matrix coverage
- **Open Questions** (numbered, each with the risk if unanswered)
- Suggested exit criteria: 100 % P1 executed and passed or defect raised; 0 open critical/high defects; all documented responses schema-validated
