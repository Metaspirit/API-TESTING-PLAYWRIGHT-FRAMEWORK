# DEF-PET-002: Pets without the required name or photoUrls are accepted

| | |
|---|---|
| Status | Draft |
| API and operation | `petstore`: `POST /pet` (`addPet`), `PUT /pet` (`updatePet`). Also visible in `GET /pet/findByStatus` (`findPetsByStatus`) |
| Environment | `dev` (`https://petstore3.swagger.io/api/v3`), API version 1.0.27 (spec), observed 2026-12-15 |
| Severity | High: invalid records are stored, an update can erase a pet's name, and search results break the contract for every client |
| Priority | P1 |
| Requirement | `SPEC:addPet`, `SPEC:updatePet`, `SPEC:findPetsByStatus` |
| Failing tests | TC-PET-007, 008, 010, 026, 037 |
| Correlation ID | `qa-mxp079qf-4f92-87b50195a102fcd02a17-593b138cad940e41cea9` (TC-PET-007). One per test is listed below |

## Summary

`name` and `photoUrls` are required, but create accepts a pet without either of them, and update accepts a pet without `name`. The update removes the name that the pet had. Nameless pets then appear in search results, so a client that relies on the documented `name` can fail on records it did not create.

## Steps to reproduce

1. Send `POST /pet` with an `id` and `photoUrls`, but no `name`.
2. Note the 200 response without `name`.
3. Send `GET /pet/{petId}`. The nameless pet is stored.

## Request

```http
POST /api/v3/pet
authorization: [REDACTED]
content-type: application/json
x-correlation-id: qa-mxp079qf-4f92-87b50195a102fcd02a17-593b138cad940e41cea9

{"id":1072621167648871,"photoUrls":["qa-mxp079qf-4f92-zn96CUy5.png"]}
```

## Expected result

- **Create and update:** 400 or 422, and nothing is stored. The `Pet` schema says `"required":["name","photoUrls"]` and `"name":{"type":"string"}`, so null is not valid either. The spec documents 400 ("Invalid input" on create, "Invalid ID supplied" on update) and 422 ("Validation exception") without saying which applies. Design decision D2: "Invalid pet data: 400 or 422 passes. Any 2xx fails".
- **Search:** every item matches the `Pet` schema. Design question Q1, accepted default: "Keep the full check in 037 only. It is still a contract violation".

## Actual result

`200 OK`

```json
{"id":1072621167648871,"photoUrls":["qa-mxp079qf-4f92-zn96CUy5.png"],"tags":[]}
```

| Test | Input | Status | Result | Correlation ID |
|---|---|---|---|---|
| TC-PET-007 | Create without `name` | 200 | Returned without `name` | `qa-mxp079qf-4f92-87b50195a102fcd02a17-593b138cad940e41cea9` |
| TC-PET-008 | Create without `photoUrls` | 200 | Returned with `"photoUrls":[]` | `qa-mxp079qf-4f92-87b50195a102fcd02a17-e8bc357946c173aeb8d6` |
| TC-PET-010 | Create with `"name":null` | 200 | Returned without `name` | `qa-mxp079qf-4f92-87b50195a102fcd02a17-9ffe3e0dba3b80d67e59` |
| TC-PET-026 | Update without `name` | 200 | Returned without the name it had before | `qa-mxp079qf-4f92-87b50195a102fcd02a17-a42513739e6deb82ffbd` |
| TC-PET-037 | Search `status=available` | 200 | Item 214 has no `name`: `{"id":123,"photoUrls":[],"tags":[],"status":"available"}` | `qa-mxp079qf-4f92-2c08e6d35f8fc3462029-09e8910367be7e97fc96` |

## Notes

- Seen in both runs made during this triage (one of the failing tests only, one full run).
- Persistence was checked with a separate manual probe on the same day, using pets created and then deleted by QA (correlation ID prefix `qa-probe-c390c71140`, no credentials sent). A pet created without `name` was returned by `GET` without it, and appeared in the `available` search.
- **TC-PET-037 is linked by inference.** Pet 123 was not created by these tests, and how it lost its name was not observed. Create and update both allow it. It was the only violation in the list in both runs. QA did not change or delete it.
- After a fix, records that are already invalid need correcting, or TC-PET-037 will keep failing.
- Update without `photoUrls` was not tested.
- Validation is partial: a non-numeric `id` (TC-PET-012) and a text `photoUrls` (TC-PET-013) are rejected with 400.
- Related: DEF-PET-003 and DEF-PET-004 are other validation gaps on the same operations. They may share a cause, which cannot be seen from outside.
- Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.
