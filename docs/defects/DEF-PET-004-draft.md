# DEF-PET-004: A numeric pet name is converted to text instead of rejected

| | |
|---|---|
| Status | Draft |
| API and operation | `petstore`: `POST /pet` (`addPet`) |
| Environment | `dev` (`https://petstore3.swagger.io/api/v3`), API version 1.0.27 (spec), observed 2026-12-15 |
| Severity | Low: the value is kept as text, but a client error is hidden |
| Priority | P3 |
| Requirement | `SPEC:addPet` |
| Failing tests | TC-PET-011 |
| Correlation ID | `qa-mxp079qf-4f92-87b50195a102fcd02a17-663f74326d93961e04d4` |

## Summary

`name` must be a string, but create accepts the number 12345 and stores it as `"12345"`. The client is not told that it broke the contract or that its data was changed.

## Steps to reproduce

1. Send `POST /pet` with a valid pet and `"name":12345` (a number).
2. Note the 200 response with `"name":"12345"`.

## Request

```http
POST /api/v3/pet
authorization: [REDACTED]
content-type: application/json
x-correlation-id: qa-mxp079qf-4f92-87b50195a102fcd02a17-663f74326d93961e04d4

{"id":415773163069450,"name":12345,"photoUrls":["qa-mxp079qf-4f92-9ZpYdMTr.png"]}
```

## Expected result

400 or 422, and nothing is stored. The `Pet` schema says `"name":{"type":"string","example":"doggie"}`, and a JSON number is not a string. Design decision D2: "Invalid pet data: 400 or 422 passes. Any 2xx fails".

## Actual result

`200 OK`

```json
{"id":415773163069450,"name":"12345","photoUrls":["qa-mxp079qf-4f92-9ZpYdMTr.png"],"tags":[]}
```

## Notes

- Seen in both runs made during this triage (one of the failing tests only, one full run).
- Persistence was checked with a separate manual probe on the same day, using pets created and then deleted by QA (correlation ID prefix `qa-probe-c390c71140`, no credentials sent). `GET` returned the name as the text `"12345"`.
- Kept apart from DEF-PET-002, because here a value is present and gets converted. Other type errors are rejected with 400: a text `id` (TC-PET-012) and a text `photoUrls` (TC-PET-013).
- Converting the value may be intended. If so, the spec should say so, and the team can reject this defect and change the expected result in the design.
- Other fields and other types were not tested for conversion.
- Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.
