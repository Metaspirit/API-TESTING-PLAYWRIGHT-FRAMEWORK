# DEF-PET-007: Updating only a pet's name removes its status

| | |
|---|---|
| Status | Open |
| API and operation | `petstore`: `POST /pet/{petId}` (`updatePetWithForm`) |
| Environment | `dev` (`https://petstore3.swagger.io/api/v3`), API version 1.0.27 (spec), observed 2026-12-15 |
| Severity | Medium: data is lost without any warning |
| Priority | P2 |
| Requirement | `SPEC:updatePetWithForm` |
| Failing tests | None. TC-PET-056 shows the behaviour but does not check it, because the expected result is not specified (Q8) |
| Correlation ID | `qarun-mxp16g2l-73ef-88b93008a497f5a44bd6-224148c9fb3632ba6ca7` |

## Summary

Updating a pet's `name` without sending `status` returns 200 and deletes the stored status. The caller gets no warning, and the pet no longer has a status for `findPetsByStatus` to match.

## Steps to reproduce

1. Create a pet with `status` = `available`.
2. Send `POST /pet/{petId}?name=<new name>`.
3. Send `GET /pet/{petId}`.

## Request

```http
POST /api/v3/pet/7843526977469959?name=qarun-mxp16g2l-73ef-MJ45ifR2
x-correlation-id: qarun-mxp16g2l-73ef-88b93008a497f5a44bd6-224148c9fb3632ba6ca7
```

## Expected result

**Not specified.** The spec marks `name` and `status` as optional, and does not say what happens to one that is left out. The design proposes that omitted fields are kept (Q8). The API's owner needs to confirm this.

## Actual result

`200 OK`. `status` is missing from the response, and from the pet when it is read again:

```json
{"id":7843526977469959,"name":"qarun-mxp16g2l-73ef-MJ45ifR2","photoUrls":["qarun-mxp16g2l-73ef-KM7uoCMO.png"],"tags":[]}
```

## Notes

- Related to DEF-PET-005: updating only `status` is refused. The status can therefore only be kept by sending both fields.
- Once the rule is confirmed, add it to the spec and check it in TC-PET-056 and 057.
- Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.
