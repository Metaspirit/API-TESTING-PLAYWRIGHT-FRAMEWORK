# DEF-PET-005: A pet's status cannot be updated without also sending a name

| | |
|---|---|
| Status | Draft |
| API and operation | `petstore`: `POST /pet/{petId}` (`updatePetWithForm`) |
| Environment | `dev` (`https://petstore3.swagger.io/api/v3`), API version 1.0.27 (spec), observed 2026-12-15 |
| Severity | Medium: a documented update fails, but sending the name as well works |
| Priority | P2 |
| Requirement | `SPEC:updatePetWithForm` |
| Failing tests | TC-PET-057 |
| Correlation ID | `qa-mxp079qf-4f92-88b93008a497f5a44bd6-2ddda22e9dba4e923fee` |

## Summary

The `name` and `status` query parameters are both optional, but the API returns 400 when only `status` is sent. A client that only wants to mark a pet as sold has to know its name and send it again.

## Steps to reproduce

1. Create a pet with `status` = `available`.
2. Send `POST /pet/{petId}?status=sold` without `name`.
3. Note the 400 response. `GET /pet/{petId}` still returns `available`.

## Request

```http
POST /api/v3/pet/4002791358424455?status=sold
authorization: [REDACTED]
accept: application/json
x-correlation-id: qa-mxp079qf-4f92-88b93008a497f5a44bd6-2ddda22e9dba4e923fee
```

## Expected result

200, the pet is returned with `"status":"sold"`, and the change is saved. The spec defines `{"name":"name","in":"query","description":"Name of pet that needs to be updated","schema":{"type":"string"}}` without `required`, which in OpenAPI means optional. `status` is defined the same way. The decision table in section 5.6 of the design covers "status only" as a valid combination.

## Actual result

`400 Bad Request`, labelled `application/json`, with this body:

```text
No Name provided. Try again?
```

## Notes

- Seen in both runs made during this triage (one of the failing tests only, one full run).
- Persistence was checked with a separate manual probe on the same day, using pets created and then deleted by QA (correlation ID prefix `qa-probe-c390c71140`, no credentials sent). After the 400 the pet still had its old status.
- The test sends the parameters correctly: `name` with `status` (TC-PET-055) and `name` alone (TC-PET-056) both return 200.
- If `name` is meant to be required, the spec is wrong and should say `required: true`.
- **Related, not part of this defect:** sending only `name` returns 200 but removes the pet's `status`. Seen in TC-PET-056 and confirmed there by `GET` (`qa-mxp07sd9-6b4b-88b93008a497f5a44bd6-224148c9fb3632ba6ca7`). The spec does not say whether omitted fields are kept, so this stays open as design question Q8 and is logged as DEF-PET-007.
- Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.
