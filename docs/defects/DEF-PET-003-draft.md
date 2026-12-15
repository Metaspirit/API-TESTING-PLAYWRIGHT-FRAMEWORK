# DEF-PET-003: Pets with a status outside the documented values are accepted

| | |
|---|---|
| Status | Draft |
| API and operation | `petstore`: `POST /pet` (`addPet`), `PUT /pet` (`updatePet`) |
| Environment | `dev` (`https://petstore3.swagger.io/api/v3`), API version 1.0.27 (spec), observed 2026-12-15 |
| Severity | Medium: pets can be stored in a state that no status search can ask for |
| Priority | P2 |
| Requirement | `SPEC:addPet`, `SPEC:updatePet` |
| Failing tests | TC-PET-009, 027 |
| Correlation ID | `qa-mxp079qf-4f92-87b50195a102fcd02a17-b0f41623e65a0cb6f021` (TC-PET-009), `qa-mxp079qf-4f92-87b50195a102fcd02a17-4afb2b6f10325d1c0eed` (TC-PET-027) |

## Summary

`status` may only be `available`, `pending` or `sold`, but create and update accept and store any text. `findPetsByStatus` rejects such a value with 400, so a pet stored this way cannot be searched for by its status.

## Steps to reproduce

1. Send `POST /pet` with a valid pet and `"status":"not-in-enum"`.
2. Note the 200 response with that status.
3. Send `GET /pet/{petId}`. The invalid status is stored.

TC-PET-027 does the same with `PUT /pet` on a pet that was `available`.

## Request

```http
POST /api/v3/pet
authorization: [REDACTED]
content-type: application/json
x-correlation-id: qa-mxp079qf-4f92-87b50195a102fcd02a17-b0f41623e65a0cb6f021

{"id":8830057025807739,"name":"qa-mxp079qf-4f92-ntuMud8a","photoUrls":["qa-mxp079qf-4f92-4Vga6PpL.png"],"status":"not-in-enum"}
```

## Expected result

400 or 422, and nothing is stored. The `Pet` schema says `"status":{"type":"string","description":"pet status in the store","enum":["available","pending","sold"]}`. Design decision D2: "Invalid pet data: 400 or 422 passes. Any 2xx fails".

## Actual result

`200 OK` for both create and update. Response to the request above:

```json
{"id":8830057025807739,"name":"qa-mxp079qf-4f92-ntuMud8a","photoUrls":["qa-mxp079qf-4f92-4Vga6PpL.png"],"tags":[],"status":"not-in-enum"}
```

## Notes

- Seen in both runs made during this triage (one of the failing tests only, one full run).
- Persistence was checked with a separate manual probe on the same day, using pets created and then deleted by QA (correlation ID prefix `qa-probe-c390c71140`, no credentials sent). A pet created with `not-in-enum` was returned by `GET` with that status. This was not repeated for update.
- The API does know the allowed values: `GET /pet/findByStatus?status=not-in-enum` returns 400 and lists them (TC-PET-036, passing).
- Not tested: whether `updatePetWithForm` accepts an unknown status. Its parameter has no enum (design question Q12).
- Related: DEF-PET-002, DEF-PET-004.
- Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.
