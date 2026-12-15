# Test Design: petstore / pet (`PET`)

| | |
|---|---|
| Status | **APPROVED** by the user on 2026-12-15, with the proposed defaults for Q1 to Q4. Amended after the pilot, with the user's approval (section 12) |
| Date | 2026-12-15 |
| Test basis | `test-basis/petstore/openapi.json` v1.0.27. There are no user stories |
| Requirement IDs | `SPEC:<operationId>` |
| Related | [API inventory](../../api-inventory.md) (live observations L1 to L7), [test plan](../../test-plan.md) (risks, agreed defaults) |

## 1. Summary

**78 test cases** cover all 8 operations and all 7 categories.

| Category | P1 | P2 | P3 | Total |
|---|---|---|---|---|
| Smoke | 4 | 1 | 0 | 5 |
| Functional | 2 | 11 | 5 | 18 |
| Negative | 7 | 12 | 6 | 25 |
| Contract | 0 | 1 | 4 | 5 |
| Security | 10 | 4 | 0 | 14 |
| Workflow | 4 | 5 | 0 | 9 |
| NFR | 0 | 2 | 0 | 2 |
| **Total** | **27** | **36** | **15** | **78** |

Each case is counted once, under its main category. Seventeen cases from other categories also carry the `@contract` tag, so a `@contract` run executes 22 cases (section 8.1).

### Expected to fail: 12 cases, all P1 (prediction before the pilot)

Live behaviour already observed contradicts the spec or an agreed decision. The expected results stay as they are, and each failure is a candidate product defect.

| Candidate defect | Observation | Cases |
|---|---|---|
| Credentials are not enforced | L2 | TC-PET-019, 020, 029, 038, 043, 053, 054, 059, 062, 069 |
| Pet without `name` is accepted | L3 | TC-PET-007 |
| Pet with an unknown `status` is accepted | L4 | TC-PET-009 |

Eight of these were observed directly. Four are inferred from L2 and have not been tried: TC-PET-020 (invalid bearer token), and TC-PET-043, 059 and 069 (`findPetsByTags`, `updatePetWithForm` and `uploadFile` without credentials).

**After the pilot:** all 12 failed as expected. With the cases below and those changed in section 12, 21 cases fail, 15 of them P1. See [defects](../../defects/README.md) for the current list of failures.

Four more cases **may** fail for the same reason as L3 and L4, but nobody has observed it: TC-PET-008, 010, 026 and 027.

### Questions to answer before implementation

No open question affects a P1 case. Four affect the expected result of a P2 or P3 case. If you approve without comment, the proposed default applies. Details are in section 10.

| # | Question | Cases | Proposed default |
|---|---|---|---|
| Q1 | Should a schema failure caused by another user's pet fail our test? | 037 | Yes, in this one case only |
| Q2 | How are several tags sent: repeated parameter or comma-separated? | 040 | Repeated parameter, as the schema says |
| Q3 | Is every int64 value a valid `petId`, including negative ones? | 048 to 051 | Yes, the format is the only rule |
| Q4 | Does leaving out the required `tags` parameter return 400? | 042 | Yes, it is the only documented error |

### Main gaps

403 by role, access to another user's pet, and expired tokens are **not covered**: they have no valid oracle or cannot be executed here (section 9).

## 2. Rules that apply to every case

**Where expected results come from.** The spec, or a decision already accepted:

| # | Agreed decision |
|---|---|
| D1 | Create returns 200, not 201. No `Location` header is expected |
| D2 | Invalid pet data: 400 or 422 passes. Any 2xx fails |
| D3 | Missing or invalid credentials: 401. **Agreed assumption**, because the spec documents no code |
| D4 | Error responses have no body schema, so only the status is checked |
| D5 | No length boundaries, because the spec sets no limits |
| D6 | Every change between available, pending and sold is valid |
| D7 | No response-time cases (no SLA) and no rate-limit cases (not allowed on dev) |
| D8 | Known product defects stay as failing tests |

**Terms used in the tables**

| Term | Meaning |
|---|---|
| Base pet | Unique random `id` in JavaScript's safe integer range, `name` containing the run ID, and one `photoUrls` entry containing the run ID |
| Own pet | A base pet created by the test itself with `status` = `available`, unless stated otherwise |
| Unused id | A random id in the same range that the test has not created |
| Rejected | Status is 400 or 422 (D2). No body schema exists |

**Credentials.** Cases send the `standard` role's credentials unless the case says otherwise. These are dummy values, so a pass does not prove that real credentials are accepted.

**Test data and cleanup**
- Each test creates its own data and removes it, whether or not it passes.
- Negative and security cases also register cleanup, in case the API wrongly accepts the request. If the id is not known for certain, the test deletes the returned id only when the returned record contains the run ID. This protects other users' pets.
- Nothing asserts global counts or the absence of other users' data.

**Titles.** The test title is the ID followed by the title, for example `TC-PET-001 create pet with mandatory fields returns 200`.

**`@readonly`** marks the 13 cases that send no mutating request and need no created data.

**Security cases** run only where `allowSecurityProbes` is true.

## 3. Endpoint analysis

| Operation | Request | Input | Documented responses | Effect | Idempotent |
|---|---|---|---|---|---|
| `addPet` | `POST /pet` | Pet body (JSON, XML or form), required | 200 Pet, 400, 422 | Creates a pet | No |
| `updatePet` | `PUT /pet` | Pet body (JSON, XML or form), required; `id` is in the body | 200 Pet, 400, 404, 422 | Changes a pet | Yes |
| `findPetsByStatus` | `GET /pet/findByStatus` | Query `status`: required, enum, default `available` | 200 Pet[], 400 | None | Yes |
| `findPetsByTags` | `GET /pet/findByTags` | Query `tags`: required, array of strings | 200 Pet[], 400 | None | Yes |
| `getPetById` | `GET /pet/{petId}` | Path `petId`: int64 | 200 Pet, 400, 404 | None | Yes |
| `updatePetWithForm` | `POST /pet/{petId}` | Path `petId`; query `name`, `status`: optional strings | 200 Pet, 400 | Changes a pet | Not stated |
| `deletePet` | `DELETE /pet/{petId}` | Path `petId`; header `api_key`: optional | 200 (no body), 400 | Deletes a pet | Yes |
| `uploadFile` | `POST /pet/{petId}/uploadImage` | Path `petId`; query `additionalMetadata`; binary body | 200 ApiResponse, 400, 404 | Not described | Not stated |

Every operation also documents `default` ("Unexpected error"). Every operation needs `petstore_auth` with both `write:pets` and `read:pets`; `getPetById` accepts `api_key` instead. "Idempotent" follows the HTTP definition of the method.

**Pet fields**

| Field | Type | Required | Rule |
|---|---|---|---|
| `id` | integer, int64 | No | None |
| `name` | string | **Yes** | No length or pattern |
| `photoUrls` | array of strings | **Yes** | No minimum number of items, no URL format |
| `category` | object: `id` (int64), `name` | No | None |
| `tags` | array of objects: `id` (int64), `name` | No | None |
| `status` | string | No | `available`, `pending`, `sold` |

No field is nullable or read-only. There is no pagination, sorting or rate limit.

## 4. Risk assessment

Likelihood (L) x impact (I), each 1 to 3. A score of 6 to 9 is P1, 3 to 4 is P2, 1 to 2 is P3.

| Operation | L | I | Score | Priority | Reason |
|---|---|---|---|---|---|
| `addPet` | 3 | 2 | 6 | P1 | Most input rules; validation gaps already seen (L3, L4) |
| `updatePet` | 3 | 2 | 6 | P1 | Same rules as create, and it overwrites existing data |
| `getPetById` | 2 | 3 | 6 | P1 | Most other tests rely on it to confirm results |
| `deletePet` | 2 | 3 | 6 | P1 | Permanent data loss |
| `findPetsByStatus` | 2 | 2 | 4 | P2 | Spec is contradictory about its parameter |
| `findPetsByTags` | 2 | 2 | 4 | P2 | Spec is contradictory about its parameter |
| `updatePetWithForm` | 2 | 2 | 4 | P2 | Second way to change a pet, loosely specified |
| `uploadFile` | 2 | 1 | 2 | P3 | No documented effect on the pet |

| Cross-cutting risk | Plan risk | L | I | Score | Priority |
|---|---|---|---|---|---|
| Credentials not enforced (L2) | PR-2 | 3 | 3 | 9 | P1 on every operation |
| Status change fails or is lost | PR-5 | 2 | 3 | 6 | P1 for changes on the route to a sale, P2 for the others |
| Injection or leaked internals | PR-6 | 1 | 3 | 3 | P2 |
| Repeated request has a different effect | PR-7 | 2 | 2 | 4 | P2 |

A case starts from the priority of its operation. It is lowered when it checks a less likely variant (for example XML input), and raised only for a cross-cutting risk above.

## 5. Test cases

### 5.1 `addPet`: POST /pet (22 cases)

All cases trace to `SPEC:addPet`.

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-001 | create pet with mandatory fields returns 200 | Smoke | EP | P1 | None | Base pet. `id` is optional but sent, so the pet can be removed | 200; `petstore.pet.addPet.200`; `id`, `name` and `photoUrls` equal the input | SPEC:addPet | @smoke @EP @P1 |
| TC-PET-002 | create pet with all documented fields returns 200 | Functional | EP | P1 | None | Base pet plus `category`, two `tags`, `status` = `available` | 200; `petstore.pet.addPet.200`; every field equals the input | SPEC:addPet | @functional @contract @EP @P1 |
| TC-PET-003 | create pet with status pending returns 200 | Functional | EP | P2 | None | Base pet, `status` = `pending` | 200; `petstore.pet.addPet.200`; `status` = `pending` | SPEC:addPet | @functional @EP @P2 |
| TC-PET-004 | create pet with status sold returns 200 | Functional | EP | P2 | None | Base pet, `status` = `sold` | 200; `petstore.pet.addPet.200`; `status` = `sold` | SPEC:addPet | @functional @EP @P2 |
| TC-PET-005 | create pet with non-ASCII name returns 200 | Functional | EG | P2 | None | Base pet, `name` = run ID plus accented, Chinese and emoji characters | 200; `petstore.pet.addPet.200`; `name` equals the input exactly | SPEC:addPet | @functional @EG @P2 |
| TC-PET-006 | create pet with category id at int64 maximum returns 200 | Functional | BVA | P3 | None | Base pet, `category.id` = 9223372036854775807, sent as raw JSON (section 6) | 200; `petstore.pet.addPet.200`; the response text contains exactly that number as `category.id` | SPEC:addPet | @functional @BVA @P3 |
| TC-PET-007 | create pet without name returns 400 or 422 | Negative | EP | P1 | None | Base pet without `name` | Rejected. **Expected to fail: candidate defect (L3)** | SPEC:addPet | @negative @EP @P1 |
| TC-PET-008 | create pet without photoUrls returns 400 or 422 | Negative | EP | P1 | None | Base pet without `photoUrls` | Rejected | SPEC:addPet | @negative @EP @P1 |
| TC-PET-009 | create pet with status outside the enum returns 400 or 422 | Negative | EP | P1 | None | Base pet, `status` = `not-in-enum` | Rejected. **Expected to fail: candidate defect (L4)** | SPEC:addPet | @negative @EP @P1 |
| TC-PET-010 | create pet with null name returns 400 or 422 | Negative | EP | P2 | None | Base pet, `name` = null | Rejected | SPEC:addPet | @negative @EP @P2 |
| TC-PET-011 | create pet with numeric name returns 400 or 422 | Negative | EP | P2 | None | Base pet, `name` = 12345 (number) | Rejected | SPEC:addPet | @negative @EP @P2 |
| TC-PET-012 | create pet with non-numeric id returns 400 or 422 | Negative | EP | P2 | None | Base pet, `id` = `"not-a-number"` | Rejected | SPEC:addPet | @negative @EP @P2 |
| TC-PET-013 | create pet with photoUrls as text returns 400 or 422 | Negative | EP | P2 | None | Base pet, `photoUrls` = one string, not an array | Rejected | SPEC:addPet | @negative @EP @P2 |
| TC-PET-014 | create pet with empty body returns 400 or 422 | Negative | EG | P2 | None | Empty body with `Content-Type: application/json` | Rejected | SPEC:addPet | @negative @EG @P2 |
| TC-PET-015 | create pet with malformed JSON returns 400 or 422 | Negative | EG | P2 | None | Base pet as JSON with the closing brace removed | Rejected | SPEC:addPet | @negative @contract @EG @P2 |
| TC-PET-016 | create pet with category id above int64 maximum returns 400 or 422 | Negative | BVA | P3 | None | Base pet, `category.id` = 9223372036854775808, sent as raw JSON | Rejected | SPEC:addPet | @negative @BVA @P3 |
| TC-PET-017 | create pet with XML body returns 200 | Contract | EP | P3 | None | Base pet as XML (`<pet>` root, wrapped `<photoUrls>`); `Content-Type: application/xml`, `Accept: application/json` | 200; `petstore.pet.addPet.200`; `id` and `name` equal the input | SPEC:addPet | @contract @EP @P3 |
| TC-PET-018 | create pet with form-encoded body returns 200 | Contract | EP | P3 | None | Base pet as `application/x-www-form-urlencoded` with one `photoUrls` value | 200; `petstore.pet.addPet.200`; `id` and `name` equal the input | SPEC:addPet | @contract @EP @P3 |
| TC-PET-019 | create pet without credentials returns 401 | Security | DT | P1 | None | Base pet, no credentials | 401 (D3), and `getPetById` then returns 404. **Expected to fail: candidate defect (L2)** | SPEC:addPet | @security @DT @P1 |
| TC-PET-020 | create pet with invalid bearer token returns 401 | Security | DT | P1 | None | Base pet, random bearer token | 401 (D3), and `getPetById` then returns 404. **Expected to fail: candidate defect (inferred from L2)** | SPEC:addPet | @security @DT @P1 |
| TC-PET-021 | create pet with SQL-like name returns 200 with the name unchanged | Security | EG | P2 | None | Base pet, `name` = `<runId>' OR '1'='1` | 200, as any string is valid; `petstore.pet.addPet.200`; `name` equals the input exactly | SPEC:addPet | @security @EG @P2 |
| TC-PET-022 | create pet with markup in name returns 200 with the name unchanged | Security | EG | P2 | None | Base pet, `name` = `<b>runId</b>` (harmless, no script) | 200; `petstore.pet.addPet.200`; `Content-Type` is `application/json`; `name` equals the input exactly | SPEC:addPet | @security @EG @P2 |

### 5.2 `updatePet`: PUT /pet (9 cases)

Create and update share one schema, so update repeats only the highest-risk invalid inputs.

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-023 | update pet name returns 200 | Smoke | EP | P1 | Own pet | Same pet with a new `name` | 200; `petstore.pet.updatePet.200`; same `id`, new `name`; `getPetById` then returns the new `name` | SPEC:updatePet | @smoke @contract @EP @P1 |
| TC-PET-024 | update all pet fields returns 200 | Functional | EP | P1 | Own pet with every field set | Same `id`, new value in every other field | 200; `petstore.pet.updatePet.200`; every field equals the input; `getPetById` then returns the same values | SPEC:updatePet | @functional @EP @P1 |
| TC-PET-025 | update pet with unused id returns 404 | Negative | EP | P1 | Unused id | Valid base pet with the unused id | 404; no body schema | SPEC:updatePet | @negative @contract @EP @P1 |
| TC-PET-026 | update pet without name returns 400 or 422 | Negative | EP | P1 | Own pet | Same pet without `name` | Rejected | SPEC:updatePet | @negative @EP @P1 |
| TC-PET-027 | update pet with status outside the enum returns 400 or 422 | Negative | EP | P1 | Own pet | Same pet, `status` = `not-in-enum` | Rejected | SPEC:updatePet | @negative @EP @P1 |
| TC-PET-028 | update pet with non-numeric id returns 400 or 422 | Negative | EP | P2 | None | Base pet, `id` = `"not-a-number"` | Rejected | SPEC:updatePet | @negative @contract @EP @P2 |
| TC-PET-029 | update pet without credentials returns 401 | Security | DT | P1 | Own pet | Same pet with a new `name`, no credentials | 401 (D3), and `getPetById` then returns the pet unchanged. **Expected to fail: candidate defect (L2)** | SPEC:updatePet | @security @DT @P1 |
| TC-PET-030 | update pet with malformed JSON returns an error without a stack trace | Security | EG | P2 | Own pet | Same pet as JSON with the closing brace removed | Rejected; the response text contains no stack trace (such as Java `at package.Class(File.java:123)` lines) | SPEC:updatePet | @security @EG @P2 |
| TC-PET-031 | repeat identical pet update returns the same result | NFR | EG | P2 | Own pet | The same changed pet, sent twice | Both return 200 and `petstore.pet.updatePet.200`; `getPetById` returns the same pet after the second call as after the first | SPEC:updatePet | @nfr @EG @P2 |

### 5.3 `findPetsByStatus`: GET /pet/findByStatus (7 cases)

The result includes every user's pets. Only TC-PET-037 validates the whole list against the schema, because another user's invalid pet (possible, see L3) would otherwise fail every case here.

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-032 | find pets by status available returns 200 | Smoke | EP | P2 | None | `status=available` | 200; `Content-Type` is `application/json`; body is an array. Schema: see 037 | SPEC:findPetsByStatus | @smoke @readonly @EP @P2 |
| TC-PET-033 | find pets by status available returns only the matching own pet | Functional | EP | P2 | Own pets: one `available`, one `sold` | `status=available` | 200; contains the available own pet with its `id`, `name` and `status`; does not contain the sold own pet. Schema: see 037 | SPEC:findPetsByStatus | @functional @EP @P2 |
| TC-PET-034 | find pets by status pending returns only the matching own pet | Functional | EP | P2 | Own pets: one `pending`, one `available` | `status=pending` | 200; contains the pending own pet with its `id`, `name` and `status`; does not contain the available own pet. Schema: see 037 | SPEC:findPetsByStatus | @functional @EP @P2 |
| TC-PET-035 | find pets by status sold returns only the matching own pet | Functional | EP | P2 | Own pets: one `sold`, one `available` | `status=sold` | 200; contains the sold own pet with its `id`, `name` and `status`; does not contain the available own pet. Schema: see 037 | SPEC:findPetsByStatus | @functional @EP @P2 |
| TC-PET-036 | find pets by status outside the enum returns 400 | Negative | EP | P2 | None | `status=not-in-enum` | 400 ("Invalid status value"); no body schema | SPEC:findPetsByStatus | @negative @contract @readonly @EP @P2 |
| TC-PET-037 | find pets by status returns 200 matching the schema | Contract | EP | P2 | None | `status=available` | 200; `petstore.pet.findPetsByStatus.200` for the whole list. Can fail because of another user's pet (Q1), so it runs nightly and not on pull requests | SPEC:findPetsByStatus | @contract @nightly @readonly @EP @P2 |
| TC-PET-038 | find pets by status without credentials returns 401 | Security | DT | P1 | None | `status=available`, no credentials | 401 (D3). **Expected to fail: candidate defect (L2)** | SPEC:findPetsByStatus | @security @readonly @DT @P1 |

### 5.4 `findPetsByTags`: GET /pet/findByTags (6 cases)

Tags contain the run ID, so results hold only this run's pets and the schema can be checked safely.

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-039 | find pets by one tag returns only the matching own pet | Functional | EP | P2 | Own pets: one with tag A, one with tag B | `tags=A` | 200; `petstore.pet.findPetsByTags.200`; contains the first pet, not the second | SPEC:findPetsByTags | @functional @contract @EP @P2 |
| TC-PET-040 | find pets by two tags returns the own pet with both | Functional | EP | P2 | Own pet with tags A and B | `tags=A&tags=B` (Q2) | 200; `petstore.pet.findPetsByTags.200`; contains the pet. Valid whether the filter means "any" or "all" | SPEC:findPetsByTags | @functional @EP @P2 |
| TC-PET-041 | find pets by unused tag returns 200 with an empty list | Functional | EP | P3 | None | `tags` = a unique tag given to no pet | 200; `petstore.pet.findPetsByTags.200`; body is `[]` | SPEC:findPetsByTags | @functional @readonly @EP @P3 |
| TC-PET-042 | find pets without the tags parameter returns 400 | Negative | EP | P2 | None | No query parameter | 400; no body schema (Q4) | SPEC:findPetsByTags | @negative @contract @readonly @EP @P2 |
| TC-PET-043 | find pets by tags without credentials returns 401 | Security | DT | P1 | None | `tags` = a unique tag, no credentials | 401 (D3). **Expected to fail: candidate defect (inferred from L2)** | SPEC:findPetsByTags | @security @readonly @DT @P1 |
| TC-PET-044 | find pets by SQL-like tag returns 200 without unrelated pets | Security | EG | P2 | Own pet with tag A | `tags` = `<runId>' OR '1'='1` | 200, as any string is valid; `petstore.pet.findPetsByTags.200`; does not contain the own pet | SPEC:findPetsByTags | @security @EG @P2 |

### 5.5 `getPetById`: GET /pet/{petId} (10 cases)

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-045 | get existing pet returns 200 | Smoke | EP | P1 | Own pet with every field set | Its `id` | 200; `petstore.pet.getPetById.200`; every field equals the created pet | SPEC:getPetById | @smoke @contract @EP @P1 |
| TC-PET-046 | get pet with unused id returns 404 | Negative | EP | P1 | Unused id | The unused id | 404; no body schema (L6) | SPEC:getPetById | @negative @contract @readonly @EP @P1 |
| TC-PET-047 | get pet with non-numeric id returns 400 | Negative | EP | P2 | None | `petId` = `not-a-number` | 400 ("Invalid ID supplied"); no body schema | SPEC:getPetById | @negative @contract @readonly @EP @P2 |
| TC-PET-048 | get pet with id at int64 maximum returns 200 or 404 | Functional | BVA | P3 | None | `petId` = 9223372036854775807 | 200 or 404, depending on whether another user has created it; never 400. If 200, `petstore.pet.getPetById.200` (Q3) | SPEC:getPetById | @functional @readonly @BVA @P3 |
| TC-PET-049 | get pet with id at int64 minimum returns 200 or 404 | Functional | BVA | P3 | None | `petId` = -9223372036854775808 | As 048 (Q3) | SPEC:getPetById | @functional @readonly @BVA @P3 |
| TC-PET-050 | get pet with id above int64 maximum returns 400 | Negative | BVA | P3 | None | `petId` = 9223372036854775808 | 400; no body schema (Q3) | SPEC:getPetById | @negative @readonly @BVA @P3 |
| TC-PET-051 | get pet with id below int64 minimum returns 400 | Negative | BVA | P3 | None | `petId` = -9223372036854775809 | 400; no body schema (Q3) | SPEC:getPetById | @negative @readonly @BVA @P3 |
| TC-PET-052 | get pet as XML returns 200 | Contract | EP | P3 | Own pet | Its `id`, with `Accept: application/xml` | 200; `Content-Type` is `application/xml`; the text contains the pet's `id` and `name`. The schema check supports JSON only | SPEC:getPetById | @contract @EP @P3 |
| TC-PET-053 | get pet without credentials returns 401 | Security | DT | P1 | Own pet | Its `id`, no credentials | 401 (D3). **Expected to fail: candidate defect (L2)** | SPEC:getPetById | @security @DT @P1 |
| TC-PET-054 | get pet with invalid API key returns 401 | Security | DT | P1 | Own pet | Its `id`, random `api_key`, no token | 401 (D3). **Expected to fail: candidate defect (L2)** | SPEC:getPetById | @security @DT @P1 |

### 5.6 `updatePetWithForm`: POST /pet/{petId} (5 cases)

Despite its name, this operation takes `name` and `status` as **query parameters**. Decision table:

| `name` sent | `status` sent | Case |
|---|---|---|
| Yes | Yes | TC-PET-055 |
| Yes | No | TC-PET-056 |
| No | Yes | TC-PET-057 |
| No | No | Not specified (Q8) |

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-055 | update pet name and status by query returns 200 | Functional | DT | P2 | Own pet | New `name`, `status=pending` | 200; `petstore.pet.updatePetWithForm.200`; new `name`, `status` = `pending`; `getPetById` then returns both | SPEC:updatePetWithForm | @functional @contract @DT @P2 |
| TC-PET-056 | update only pet name by query returns 200 | Functional | DT | P2 | Own pet | New `name` | 200; `petstore.pet.updatePetWithForm.200`; new `name`; `getPetById` then returns it. `status` is not checked (Q8) | SPEC:updatePetWithForm | @functional @DT @P2 |
| TC-PET-057 | update only pet status by query returns 200 | Functional | DT | P2 | Own pet | `status=sold` | 200; `petstore.pet.updatePetWithForm.200`; `status` = `sold`; `getPetById` then returns it. `name` is not checked (Q8) | SPEC:updatePetWithForm | @functional @DT @P2 |
| TC-PET-058 | update pet by query with non-numeric id returns 400 | Negative | EP | P2 | None | `petId` = `not-a-number`, valid `name` and `status` | 400 ("Invalid input"); no body schema | SPEC:updatePetWithForm | @negative @contract @EP @P2 |
| TC-PET-059 | update pet by query without credentials returns 401 | Security | DT | P1 | Own pet | New `name`, no credentials | 401 (D3), and `getPetById` then returns the pet unchanged. **Expected to fail: candidate defect (inferred from L2)** | SPEC:updatePetWithForm | @security @DT @P1 |

### 5.7 `deletePet`: DELETE /pet/{petId} (4 cases)

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-060 | delete existing pet returns 200 | Smoke | EP | P1 | Own pet, `available` | Its `id` | 200; no body schema; `getPetById` then returns 404 | SPEC:deletePet | @smoke @contract @EP @P1 |
| TC-PET-061 | delete pet with non-numeric id returns 400 | Negative | EP | P2 | None | `petId` = `not-a-number` | 400 ("Invalid pet value"); no body schema | SPEC:deletePet | @negative @contract @EP @P2 |
| TC-PET-062 | delete pet without credentials returns 401 | Security | DT | P1 | Own pet | Its `id`, no credentials | 401 (D3), and `getPetById` then still returns the pet. **Expected to fail: candidate defect (L2)** | SPEC:deletePet | @security @DT @P1 |
| TC-PET-063 | repeat pet deletion returns no server error and leaves the pet deleted | NFR | EG | P2 | Own pet, `pending` | Delete the same `id` twice | First call: 200. Second call: below 500; its exact status is not specified (Q9). `getPetById` then returns 404 | SPEC:deletePet | @nfr @EG @P2 |

### 5.8 `uploadFile`: POST /pet/{petId}/uploadImage (6 cases)

The file is a tiny image generated in memory, sent as `application/octet-stream`. Every `ApiResponse` field is optional and its content is not described, so the schema alone accepts almost any object. 064 and 065 therefore also require its three documented fields (Q14).

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-064 | upload image for existing pet returns 200 | Contract | EP | P3 | Own pet | Its `id`, image | 200; `petstore.pet.uploadFile.200`; `code` is a number, `type` and `message` are text. **Fails: DEF-PET-006** | SPEC:uploadFile | @contract @nightly @EP @P3 |
| TC-PET-065 | upload image with metadata returns 200 | Functional | EP | P3 | Own pet | Its `id`, image, `additionalMetadata` = run ID | 200; `petstore.pet.uploadFile.200`; `code` is a number, `type` and `message` are text. **Fails: DEF-PET-006** | SPEC:uploadFile | @functional @EP @P3 |
| TC-PET-066 | upload without a file returns 400 | Negative | EP | P3 | Own pet | Its `id`, empty body | 400 ("No file uploaded"); no body schema | SPEC:uploadFile | @negative @contract @EP @P3 |
| TC-PET-067 | upload image for unused id returns 404 | Negative | EP | P3 | Unused id | The unused id, image | 404; no body schema | SPEC:uploadFile | @negative @contract @EP @P3 |
| TC-PET-068 | upload image with non-numeric id returns 400 | Negative | EP | P3 | None | `petId` = `not-a-number`, image | 400; no body schema | SPEC:uploadFile | @negative @EP @P3 |
| TC-PET-069 | upload image without credentials returns 401 | Security | DT | P1 | Own pet | Its `id`, image, no credentials | 401 (D3), and `getPetById` then returns the pet unchanged. **Expected to fail: candidate defect (inferred from L2)** | SPEC:uploadFile | @security @DT @P1 |

### 5.9 Workflows (9 cases)

TC-PET-070 to 075 are one data-driven test with six rows.

| ID | Title | Category | Technique | Priority | Preconditions | Input | Expected result | Requirement | Tags |
|---|---|---|---|---|---|---|---|---|---|
| TC-PET-070 | change pet status from available to pending returns 200 | Workflow | ST | P1 | Own pet, `available` | `updatePet`, `status` = `pending` | 200; `petstore.pet.updatePet.200`; `getPetById` then returns `pending` | SPEC:updatePet | @workflow @ST @P1 |
| TC-PET-071 | change pet status from available to sold returns 200 | Workflow | ST | P1 | Own pet, `available` | `updatePet`, `status` = `sold` | 200; `petstore.pet.updatePet.200`; `getPetById` then returns `sold` | SPEC:updatePet | @workflow @ST @P1 |
| TC-PET-072 | change pet status from pending to available returns 200 | Workflow | ST | P2 | Own pet, `pending` | `updatePet`, `status` = `available` | 200; `petstore.pet.updatePet.200`; `getPetById` then returns `available` | SPEC:updatePet | @workflow @ST @P2 |
| TC-PET-073 | change pet status from pending to sold returns 200 | Workflow | ST | P1 | Own pet, `pending` | `updatePet`, `status` = `sold` | 200; `petstore.pet.updatePet.200`; `getPetById` then returns `sold` | SPEC:updatePet | @workflow @ST @P1 |
| TC-PET-074 | change pet status from sold to available returns 200 | Workflow | ST | P2 | Own pet, `sold` | `updatePet`, `status` = `available` | 200; `petstore.pet.updatePet.200`; `getPetById` then returns `available` | SPEC:updatePet | @workflow @ST @P2 |
| TC-PET-075 | change pet status from sold to pending returns 200 | Workflow | ST | P2 | Own pet, `sold` | `updatePet`, `status` = `pending` | 200; `petstore.pet.updatePet.200`; `getPetById` then returns `pending` | SPEC:updatePet | @workflow @ST @P2 |
| TC-PET-076 | sell and remove a pet returns 200 at every step | Workflow | UC | P1 | None | 1. Create as `available`. 2. Update to `pending`. 3. Update to `sold`. 4. Delete | Each step returns 200. Steps 1 to 3 match `petstore.pet.addPet.200` or `petstore.pet.updatePet.200`, and `getPetById` returns the new status after each. After step 4 `getPetById` returns 404 | SPEC:addPet, SPEC:updatePet, SPEC:getPetById, SPEC:deletePet | @workflow @UC @P1 |
| TC-PET-077 | change pet status returns the pet only in the new status search | Workflow | UC | P2 | Own pet, `available` | Update to `sold`, then search by `sold` and by `available` | Update: 200, `petstore.pet.updatePet.200`. Both searches: 200; the pet is in the `sold` result and not in the `available` result. List schema: see 037 | SPEC:updatePet, SPEC:findPetsByStatus | @workflow @UC @P2 |
| TC-PET-078 | update deleted pet returns 404 | Workflow | ST | P2 | Own pet, then deleted | `updatePet` with the deleted pet's data | 404; no body schema | SPEC:updatePet | @workflow @ST @P2 |

## 6. Boundary values for int64 ids

JavaScript numbers are exact only up to 9007199254740991 (2^53 - 1), which is smaller than the int64 maximum.

| Field | Boundaries | Decision |
|---|---|---|
| `petId` in the path | Minimum, maximum, and one outside each | **Included** (048 to 051). Path values are text, so they are exact, and reading is harmless |
| `category.id` in the body | Maximum, and one above | **Included** (006, 016). Sent as raw JSON text, and 006 is checked against the response text, because parsing would round the number |
| `category.id` minimum | Minimum, and one below | **Excluded.** Same parser as the maximum; low risk |
| Pet `id` in the body | All | **Excluded.** These are fixed ids. On a shared demo they could overwrite or delete another user's pet |
| `tags[].id` | All | **Excluded.** Same type and rule as `category.id` |
| `petId` on the other operations | All | **Excluded.** Same parameter definition; each operation has a non-numeric id case instead |

These P3 cases use two values per boundary, in line with the test plan.

## 7. State model

`Absent` means never created or already deleted.

```mermaid
stateDiagram-v2
    [*] --> Available: create
    [*] --> Pending: create
    [*] --> Sold: create
    Available --> Pending
    Available --> Sold
    Pending --> Available
    Pending --> Sold
    Sold --> Available
    Sold --> Pending
    Available --> Absent: delete
    Pending --> Absent: delete
    Sold --> Absent: delete
```

| From | To Available | To Pending | To Sold | To Absent (delete) |
|---|---|---|---|---|
| New pet | 002 | 003 | 004 | Not applicable |
| Available | Not a change | 070 | 071 | 060 |
| Pending | 072 | Not a change | 073 | 063 |
| Sold | 074 | 075 | Not a change | 076 |

All 12 valid transitions are covered. No change between the three statuses is forbidden (D6).

| Operation on an absent pet | Expected | Case |
|---|---|---|
| `getPetById` | 404 | 046, 060 |
| `updatePet` | 404 | 025, 078 |
| `uploadFile` | 404 | 067 |
| `updatePetWithForm`, `deletePet` | Not documented | Q9 |

`status` is optional, so a pet can exist without one. Its state is then undefined (Q12).

## 8. Coverage

### 8.1 Documented responses

"Also `@contract`" means that the case belongs to another category and carries the contract tag, so the check is not duplicated.

| Operation | 200 | 400 | 404 | 422 |
|---|---|---|---|---|
| `addPet` | 002, also `@contract` | 015, also `@contract`: 400 **or** 422 | Not documented | See 400 |
| `updatePet` | 023, also `@contract` | 028, also `@contract`: 400 **or** 422 | 025, also `@contract` | See 400 |
| `findPetsByStatus` | 037 | 036, also `@contract` | Not documented | Not documented |
| `findPetsByTags` | 039, also `@contract` | 042, also `@contract` | Not documented | Not documented |
| `getPetById` | 045, also `@contract` | 047, also `@contract` | 046, also `@contract` | Not documented |
| `updatePetWithForm` | 055, also `@contract` | 058, also `@contract` | Not documented | Not documented |
| `deletePet` | 060, also `@contract` (no body schema) | 061, also `@contract` | Not documented | Not documented |
| `uploadFile` | 064 | 066, also `@contract` | 067, also `@contract` | Not documented |

- **17 of 21** explicit status codes are targeted individually.
- **The other 4** (400 and 422 on `addPet` and `updatePet`) are covered only as "either one". The spec does not say what triggers which, so neither can be provoked on purpose.
- **`default`** on all 8 operations is not covered. It means "unexpected error", and the spec gives no way to cause one.
- All 7 response schemas are validated.
- Pull requests run `@smoke` and `@contract`, except cases tagged `@nightly` (037, 064). The 200 responses of `findPetsByStatus` and `uploadFile` are therefore validated nightly only. The contract cases for 400/422 were chosen to avoid the known L3 and L4 defects, so that those do not block every pull request.

### 8.2 Overall

| Measure | Covered |
|---|---|
| Operations and requirements (`SPEC:<operationId>`) | 8 of 8 |
| Explicit status codes | 17 of 21 individually, 4 as either/or |
| Valid state transitions | 12 of 12 |
| Missing credentials | 8 of 8 operations |
| Invalid credentials | 2 of 2 schemes, on one operation each |
| Scope-based 403, ownership, expired credentials | 0, see section 9 |

| Operation | Cases | EP | BVA | DT | EG |
|---|---|---|---|---|---|
| `addPet` | 22 | 13 | 2 | 2 | 5 |
| `updatePet` | 9 | 6 | 0 | 1 | 2 |
| `findPetsByStatus` | 7 | 6 | 0 | 1 | 0 |
| `findPetsByTags` | 6 | 4 | 0 | 1 | 1 |
| `getPetById` | 10 | 4 | 4 | 2 | 0 |
| `updatePetWithForm` | 5 | 1 | 0 | 4 | 0 |
| `deletePet` | 4 | 2 | 0 | 1 | 1 |
| `uploadFile` | 6 | 5 | 0 | 1 | 0 |
| **Subtotal** | **69** | **41** | **6** | **13** | **9** |

The 9 workflow cases use state transition (7) and use case (2) testing, giving 78.

### 8.3 Role matrix

| Operation | No credentials | Invalid credentials | `standard` (both scopes) | `read-only` (`read:pets`) | Expired |
|---|---|---|---|---|---|
| `addPet` | 401: 019 | 401: 020 (token) | Allowed: 001 | Not covered | Not covered |
| `updatePet` | 401: 029 | Not repeated | Allowed: 023 | Not covered | Not covered |
| `findPetsByStatus` | 401: 038 | Not repeated | Allowed: 032 | Not covered | Not covered |
| `findPetsByTags` | 401: 043 | Not repeated | Allowed: 039 | Not covered | Not covered |
| `getPetById` | 401: 053 | 401: 054 (API key) | Allowed: 045 | Not covered | Not covered |
| `updatePetWithForm` | 401: 059 | Not repeated | Allowed: 055 | Not covered | Not covered |
| `deletePet` | 401: 062 | Not repeated | Allowed: 060 | Not covered | Not covered |
| `uploadFile` | 401: 069 | Not repeated | Allowed: 064 | Not covered | Not covered |

Invalid credentials are tested once per scheme. The "Allowed" column uses dummy credentials on an API that ignores them, so it shows only that the operation works, **not** that authorisation works.

## 9. Not covered, and why

| Area | Reason | What would allow it |
|---|---|---|
| 403 by role or scope | The spec requires both scopes everywhere but documents no 403. The `read-only` token is a dummy with no scopes, and the demo ignores credentials | A protected environment, real tokens and an agreed code (Q15) |
| Access to another user's pet (BOLA) | The spec has no ownership concept, so any valid caller may use any pet | An ownership rule and two real users (Q15) |
| Expired token | No genuinely expired token exists. A made-up one only repeats the invalid token case | A real expired token (Q15) |
| Real credentials accepted; `api_key` and token each work on `getPetById` | Only dummy values exist, and success proves nothing while credentials are ignored | A protected environment (Q15) |
| Mass assignment | No field is read-only or privileged, and the handling of unknown fields is not specified | Q11 |
| Sensitive fields in responses | A pet has none. Leaked internals are checked once, in 030 | Not needed |
| Wrong content type, unsupported method | Covered only by `default`, so the expected code is unknown | Q10 |
| Length limits, empty values, large files | No limits in the spec (D5) | Q13, Q14 |
| Response time, rate limiting | D7 | Agreed SLA; an environment that allows rate-limit tests |
| XML and form bodies on `updatePet`; XML from other operations | Low risk. Both input formats are tested on `addPet`, and XML output on `getPetById` | Raise the priority if XML clients exist |
| Orders that refer to pets | Belongs to the `store` resource | The `store` test design |

## 10. Open questions

Nothing below is tested until it is answered, except where "Cases" names a case that uses the default. New cases will start at TC-PET-079.

### Needed before implementation

| # | Question | Risk if unanswered | Proposed default | Cases |
|---|---|---|---|---|
| Q1 | `findPetsByStatus` returns every user's pets. Should one invalid pet from another user fail our schema check? | 037 can fail without any change on our side, and it runs on every pull request | Keep the full check in 037 only. It is still a contract violation; triage by the reported record | 037 |
| Q2 | The descriptions of both searches say "comma separated". The schema defines `tags` as a repeated parameter, and `status` as a single value. Which is right? | Clients that follow the description may get wrong results | Follow the schema: repeat `tags`, send one `status`. No comma-separated or multi-status cases | 040 |
| Q3 | Is every int64 value a valid `petId`, including zero and negative numbers? | 048 to 051 could report false defects | Yes. Values inside the range give 200 or 404, values outside give 400 | 048 to 051 |
| Q4 | Does leaving out the required `tags` parameter return 400? The spec describes 400 as "Invalid tag value" | 042 could report a false defect | Yes, 400 is the only documented error | 042 |

### Can be answered later

| # | Question | Risk if unanswered | Proposed default |
|---|---|---|---|
| Q5 | `status` in `findPetsByStatus` is required but also has a default. What happens when it is left out? | Clients may silently get an unintended list | Ask for a spec correction; no case |
| Q6 | What happens when a pet is created without an `id`, or with an `id` that already exists? | Duplicates, or another pet silently overwritten | Always send a unique `id`; no case |
| Q7 | `updatePet` finds the pet by `id`, but `id` is optional. What happens without it? | The wrong pet is changed, or a new one is created | Expect 400 or 422; add a case once confirmed |
| Q8 | Are fields left out of an update kept or cleared (`updatePet` and `updatePetWithForm`)? What if `updatePetWithForm` gets no fields? | Silent data loss | `updatePet` replaces the pet; `updatePetWithForm` keeps omitted fields. Add cases once confirmed |
| Q9 | What do `deletePet` and `updatePetWithForm` return for a pet that does not exist? 404 is not documented | Clients cannot detect a missing pet | 404; add cases once confirmed. 063 accepts any status below 500 on the second delete |
| Q10 | Which codes apply to a wrong content type and an unsupported method (L7)? | Protocol errors stay untested | 415 and 405; add cases once confirmed |
| Q11 | Are unknown fields ignored, stored or rejected? | Unwanted data could be stored | Ignored; add a case once confirmed |
| Q12 | Which status does a pet have when none is sent? Does `updatePetWithForm` accept a `status` outside the enum? Its parameter has no enum, but the pet's field does | Pets that no status search finds | No default status is assumed. An unknown status returns 400; add a case once confirmed |
| Q13 | Are an empty `name` and an empty `photoUrls` list valid? Are there length limits or trimming? | Unusable records; limits untested | Valid, as no rule forbids them; no case (D5) |
| Q14 | What does `uploadFile` change, what do `code`, `type` and `message` contain, and which file types and sizes are allowed? | A lost upload would still pass 064 | Check the schema and that the three documented fields are present |
| Q15 | Will there be an environment that enforces credentials, with real tokens for `standard`, `read-only` and an expired one? Do pets have owners? | The highest-scoring risks stay untested | Accept the gap for the demo; require this before testing a real API |
| Q16 | What is the optional `api_key` header of `deletePet` for? It is not one of that operation's security schemes | A possible way around the token check | Treat as a spec error; do not send it |

## 11. Exit criteria

- All 27 P1 cases executed, and each passed or has a defect raised. 15 fail, each with a defect.
- All documented responses with a schema validated (7 of 7).
- No open critical or high defects, or a written risk acceptance. Accepted for this pilot only on 2026-12-15, see [defects](../../defects/README.md#risk-acceptance).
- Q1 to Q4 answered, or their defaults accepted.
- Every case appears in the traceability matrix.

## 12. Changes after the pilot

Approved by the user on 2026-12-15.

| Cases | Change | Reason |
|---|---|---|
| 037 | Tagged `@nightly`: runs nightly, not on pull requests. The check is unchanged | Another user's invalid pet would fail every pull request |
| 064, 065 | Also require `code`, `type` and `message` | The schema alone accepted a response of the wrong type (DEF-PET-006) |
| 064 | Tagged `@nightly` | It now fails because of DEF-PET-006 and would block every pull request |
| 019, 020 | Also check that no pet was created | As for 029 |
| 062 | Also checks that the pet still exists | As for 029 |
| 029, 059, 069 | Also check that the pet is unchanged | An API could answer 401 and still make the change |
