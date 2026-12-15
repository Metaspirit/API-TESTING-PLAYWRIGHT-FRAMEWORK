# DEF-PET-001: All pet operations work without valid credentials

| | |
|---|---|
| Status | Draft |
| API and operation | `petstore`: all 8 `/pet` operations (`addPet`, `updatePet`, `findPetsByStatus`, `findPetsByTags`, `getPetById`, `updatePetWithForm`, `deletePet`, `uploadFile`) |
| Environment | `dev` (`https://petstore3.swagger.io/api/v3`), API version 1.0.27 (spec), observed 2026-12-15 |
| Severity | Critical: anyone can read, create, change and delete pets |
| Priority | P1 |
| Requirement | `SPEC:addPet`, `SPEC:updatePet`, `SPEC:findPetsByStatus`, `SPEC:findPetsByTags`, `SPEC:getPetById`, `SPEC:updatePetWithForm`, `SPEC:deletePet`, `SPEC:uploadFile` |
| Failing tests | TC-PET-019, 020, 029, 038, 043, 053, 054, 059, 062, 069 |
| Correlation ID | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-c8a072a1ba1587a103a8` (TC-PET-062). One per test is listed below |

## Summary

The spec requires authentication on every pet operation, but all eight return 200 and do the work when no credentials are sent. A random bearer token on `addPet` and a random `api_key` on `getPetById` are accepted too. Anyone who can reach the API can change or permanently delete any pet whose id they know.

## Steps to reproduce

1. Create a pet with `POST /pet`.
2. Send `DELETE /pet/{petId}` for that pet with no `Authorization` and no `api_key` header.
3. Send `GET /pet/{petId}`. The pet is gone.

The other operations behave the same way. See the table under "Actual result".

## Request

```http
DELETE /api/v3/pet/1439404669373488
accept: application/json
x-correlation-id: qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-c8a072a1ba1587a103a8
```

## Expected result

The request is refused and nothing changes.

- **Documented:** seven operations declare `"security":[{"petstore_auth":["write:pets","read:pets"]}]`. `getPetById` declares `"security":[{"api_key":[]},{"petstore_auth":["write:pets","read:pets"]}]`.
- **Agreed assumption, not documented:** the status is 401. The spec gives no status for missing or invalid credentials. Design decision D3: "Missing or invalid credentials: 401. **Agreed assumption**, because the spec documents no code".

The defect does not depend on the exact code, because the requests succeed.

## Actual result

`200 OK`, body `Pet deleted`.

| Test | Operation | Credentials sent | Status | Result | Correlation ID |
|---|---|---|---|---|---|
| TC-PET-019 | `addPet` | None | 200 | Pet returned as created | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-56f20416710d2804e600` |
| TC-PET-020 | `addPet` | Random bearer token | 200 | Pet returned as created | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-ccd49bbfab73e4aca24b` |
| TC-PET-029 | `updatePet` | None | 200 | Pet returned with the new name | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-91d63cbd34117bad7d80` |
| TC-PET-038 | `findPetsByStatus` | None | 200 | List of pets, including other users' pets | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-fbd537cb206a2b1bac28` |
| TC-PET-043 | `findPetsByTags` | None | 200 | `[]` (the tag was unused) | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-0b0e210da9a3db3987f8` |
| TC-PET-053 | `getPetById` | None | 200 | Pet returned | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-43e2126c28585ec366dd` |
| TC-PET-054 | `getPetById` | Random `api_key`, no token | 200 | Pet returned | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-13774407677902c7af6f` |
| TC-PET-059 | `updatePetWithForm` | None | 200 | Pet returned with the new name | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-ec8aab4430ebfe6e88f4` |
| TC-PET-062 | `deletePet` | None | 200 | `Pet deleted` | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-c8a072a1ba1587a103a8` |
| TC-PET-069 | `uploadFile` | None | 200 | Pet returned with a second photo entry | `qa-mxp079qf-4f92-5c31316ed35d3b8a2b6d-136a3c89f7ea41a4e24a` |

## Notes

- Seen in both runs made during this triage (one of the failing tests only, one full run).
- Persistence was checked with a separate manual probe on the same day, using pets created and then deleted by QA (correlation ID prefix `qa-probe-c390c71140`, no credentials sent). A create, an update and a delete sent without credentials all took effect: a later `GET` showed the new name, and after the delete it returned 404. This matters for the delete, because `deletePet` also answers 200 `Pet deleted` for an id that does not exist, so its response alone proves nothing.
- Not tested: real credentials, expired tokens and scopes. Only dummy values are available, and the API accepts those as well.
- The spec should also document the status for missing and invalid credentials. All eight operations lack it.
- Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.
