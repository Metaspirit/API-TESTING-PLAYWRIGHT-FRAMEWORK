# DEF-PET-006: Image upload returns a pet instead of the documented ApiResponse

| | |
|---|---|
| Status | Draft |
| API and operation | `petstore`: `POST /pet/{petId}/uploadImage` (`uploadFile`) |
| Environment | `dev` (`https://petstore3.swagger.io/api/v3`), API version 1.0.27 (spec), observed 2026-12-15 |
| Severity | Medium: clients that follow the contract get none of the documented fields |
| Priority | P3 |
| Requirement | `SPEC:uploadFile` |
| Failing tests | TC-PET-064, 065 |
| Correlation ID | `qa-mxp07sd9-6b4b-2c08e6d35f8fc3462029-5cbd244e192b595664c0` (TC-PET-064), `qa-mxp07sd9-6b4b-88b93008a497f5a44bd6-c1e3e3e4588d9d46803e` (TC-PET-065) |

## Summary

A successful upload should return an `ApiResponse` with `code`, `type` and `message`. The API returns the whole pet instead, with none of those fields. The normal contract check does not notice, because the schema requires no field and does not forbid extra ones.

## Steps to reproduce

1. Create a pet.
2. Send `POST /pet/{petId}/uploadImage` with a small image as `application/octet-stream`.
3. Compare the response with the `ApiResponse` schema.

Or run `npx playwright test --project=petstore --grep "TC-PET-06[45]"`.

## Request

```http
POST /api/v3/pet/5739559201331247/uploadImage
authorization: [REDACTED]
content-type: application/octet-stream
x-correlation-id: qa-mxp07sd9-6b4b-2c08e6d35f8fc3462029-5cbd244e192b595664c0

<42 bytes>
```

## Expected result

200 with an `ApiResponse`. The spec gives `"200":{"description":"successful operation","content":{"application/json":{"schema":{"$ref":"#/components/schemas/ApiResponse"}}}}`, and defines `ApiResponse` as `{"type":"object","properties":{"code":{"type":"integer","format":"int32"},"type":{"type":"string"},"message":{"type":"string"}}}`.

In strict JSON Schema terms the actual response is **valid**: no property is required and additional ones are allowed. This draft reports a mismatch with the documented intent, not a schema violation.

## Actual result

`200 OK`. None of `code`, `type` or `message` is present, and `id`, `name`, `photoUrls`, `tags` and `status` are not declared.

```json
{"id":5739559201331247,"name":"qa-mxp07sd9-6b4b-Rw59YF7S","photoUrls":["qa-mxp07sd9-6b4b-8rcUP4P4.png","/tmp/inflector2611251545115965679.tmp"],"tags":[],"status":"available"}
```

## Notes

- Seen in every successful upload whose response was examined: TC-PET-064, 065 and 069.
- Either side may be wrong. If returning the pet is intended, the spec should refer to `Pet`. If not, the API should return `ApiResponse`. In both cases the 200 schema should list its required fields, so that the normal check can detect a mismatch.
- TC-PET-064 and 065 first passed, because they checked only status and schema. Since 2026-12-15 they also require the three documented fields, and fail.
- **Separate concern, logged as DEF-PET-008:** the upload adds a path that looks like a temporary file on the server (`/tmp/inflector….tmp`) to `photoUrls`. Persistence was checked with a separate manual probe on the same day, using pets created and then deleted by QA (correlation ID prefix `qa-probe-c390c71140`, no credentials sent). The path was still there when the pet was read again. It is not a URL a client can use, and it reveals internal details. The spec does not say what an upload changes.
- Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.
