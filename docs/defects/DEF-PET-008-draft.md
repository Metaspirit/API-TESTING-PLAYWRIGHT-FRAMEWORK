# DEF-PET-008: Image upload exposes a temporary server file path

| | |
|---|---|
| Status | Open |
| API and operation | `petstore`: `POST /pet/{petId}/uploadImage` (`uploadFile`) |
| Environment | `dev` (`https://petstore3.swagger.io/api/v3`), API version 1.0.27 (spec), observed 2026-12-15 |
| Severity | Low: reveals internal details, and stores a link that no client can use |
| Priority | P3 |
| Requirement | `SPEC:uploadFile` |
| Failing tests | None. The spec does not say what an upload changes (Q14) |
| Correlation ID | `qarun-mxp16g2l-73ef-2c08e6d35f8fc3462029-5cbd244e192b595664c0` |

## Summary

After an upload, the pet's `photoUrls` contains what looks like the path of a temporary file on the server. It shows how the server stores files, and clients cannot open it as an image.

## Steps to reproduce

1. Create a pet with one photo URL.
2. Send `POST /pet/{petId}/uploadImage` with a small image as `application/octet-stream`.
3. Look at `photoUrls` in the response.

## Request

```http
POST /api/v3/pet/8347530806068807/uploadImage
content-type: application/octet-stream
x-correlation-id: qarun-mxp16g2l-73ef-2c08e6d35f8fc3462029-5cbd244e192b595664c0

<42 bytes>
```

## Expected result

**Not specified.** The spec does not describe what an upload changes. Internal server paths should not be returned to clients in any case.

## Actual result

`200 OK`, with a second entry in `photoUrls`:

```json
"photoUrls":["qarun-mxp16g2l-73ef-p5CF0ap9.png","/tmp/inflector10065203912070932677.tmp"]
```

## Notes

- The path is stored: DEF-PET-006 describes a separate check in which it was still there when the pet was read again.
- Separate from DEF-PET-006, which is about the type of the response.
- Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.
