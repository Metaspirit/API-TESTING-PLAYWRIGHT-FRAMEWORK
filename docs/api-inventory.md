# API Inventory

Sections between `generated` markers are rewritten by the import scripts. Everything else is written by hand and kept.

<!-- generated:petstore:start -->

## petstore

- Source: `test-basis/petstore/openapi.json`
- Servers: `/api/v3`
- 3 resources, 19 operations

`*` = the response has a JSON schema, so its body is validated.

| Security scheme | Type   | Details                   |
| --------------- | ------ | ------------------------- |
| petstore_auth   | oauth2 | flow: implicit            |
| api_key         | apiKey | in: header, name: api_key |

### petstore/pet (`PET`)

| Key               | Action | Request                        | Auth                     | Responses                     |
| ----------------- | ------ | ------------------------------ | ------------------------ | ----------------------------- |
| addPet            | create | `POST /pet`                    | petstore_auth            | 200\*, 400, 422, default      |
| updatePet         | update | `PUT /pet`                     | petstore_auth            | 200\*, 400, 404, 422, default |
| findPetsByStatus  |        | `GET /pet/findByStatus`        | petstore_auth            | 200\*, 400, default           |
| findPetsByTags    |        | `GET /pet/findByTags`          | petstore_auth            | 200\*, 400, default           |
| getPetById        | get    | `GET /pet/:petId`              | api_key or petstore_auth | 200\*, 400, 404, default      |
| updatePetWithForm |        | `POST /pet/:petId`             | petstore_auth            | 200\*, 400, default           |
| deletePet         | remove | `DELETE /pet/:petId`           | petstore_auth            | 200, 400, default             |
| uploadFile        |        | `POST /pet/:petId/uploadImage` | petstore_auth            | 200\*, 400, 404, default      |

### petstore/store (`STO`)

| Key          | Action | Request                        | Auth    | Responses                |
| ------------ | ------ | ------------------------------ | ------- | ------------------------ |
| getInventory |        | `GET /store/inventory`         | api_key | 200\*, default           |
| placeOrder   | create | `POST /store/order`            | none    | 200\*, 400, 422, default |
| getOrderById | get    | `GET /store/order/:orderId`    | none    | 200\*, 400, 404, default |
| deleteOrder  | remove | `DELETE /store/order/:orderId` | none    | 200, 400, 404, default   |

### petstore/user (`USR`)

| Key                      | Action | Request                     | Auth | Responses                |
| ------------------------ | ------ | --------------------------- | ---- | ------------------------ |
| createUser               | create | `POST /user`                | none | 200\*, default           |
| createUsersWithListInput |        | `POST /user/createWithList` | none | 200\*, default           |
| loginUser                |        | `GET /user/login`           | none | 200\*, 400, default      |
| logoutUser               |        | `GET /user/logout`          | none | 200, default             |
| getUserByName            | get    | `GET /user/:username`       | none | 200\*, 400, 404, default |
| updateUser               | update | `PUT /user/:username`       | none | 200, 400, 404, default   |
| deleteUser               | remove | `DELETE /user/:username`    | none | 200, 400, 404, default   |

### Gaps found by the import

- POST /pet: needs authentication but does not document 401
- PUT /pet: needs authentication but does not document 401
- GET /pet/findByStatus: needs authentication but does not document 401
- GET /pet/findByTags: needs authentication but does not document 401
- GET /pet/{petId}: needs authentication but does not document 401
- POST /pet/{petId}: needs authentication but does not document 401
- DELETE /pet/{petId}: needs authentication but does not document 401
- POST /pet/{petId}/uploadImage: needs authentication but does not document 401
- GET /store/inventory: needs authentication but does not document 401

<!-- generated:petstore:end -->

## petstore: notes

Downloaded on 2026-12-15 from `https://petstore3.swagger.io/api/v3/openapi.json`. The implicit OAuth2 flow needs a
browser, so a token must be supplied as a secret. The spec defines scopes but no named roles.

### Live behaviour observed

One probe run against the public demo on 2026-12-15. These are observations, **not** expected results.

| #   | Observation                                                                                                                                                                                                                                                           | Spec says                                  | Assessment                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| L1  | Pet create, read, update and delete all worked, as did order create, read and delete                                                                                                                                                                                  | Same                                       | Suitable for a pilot                                                                            |
| L2  | Creating, reading, updating, deleting and finding pets by status succeed with no credentials; reading also succeeds with an invalid `api_key`. The other three pet operations were not tried                                                                          | OAuth2 or API key required                 | Candidate product defect                                                                        |
| L3  | Creating a pet without `name` returns 200                                                                                                                                                                                                                             | `name` is required; 400 and 422 documented | Candidate product defect                                                                        |
| L4  | Creating a pet with status `zzz` returns 200                                                                                                                                                                                                                          | Enum: available, pending, sold             | Candidate product defect                                                                        |
| L5  | Create, read and delete on `/user`, and `GET /store/inventory`, all returned 500                                                                                                                                                                                      | 200                                        | Candidate defect or demo outage; re-check                                                       |
| L6  | "Pet not found" is sent as plain text labelled `application/json`                                                                                                                                                                                                     | No error body defined                      | Open question                                                                                   |
| L7  | 415 and 405 returned for wrong content type / method                                                                                                                                                                                                                  | Covered only by `default`                  | Open question                                                                                   |
| L8  | Occasional failures on the evening of 2026-12-15: a 500 on `updatePet` (TC-PET-071) and `findPetsByStatus` (TC-PET-032), and a 404 on `updatePet` right after the pet was created (TC-PET-073). Each test passed when repeated. Not seen in the earlier runs that day | No 5xx is documented                       | Instability of the shared demo, cause unknown. CI retries once and reports such a test as flaky |

### Spec gaps

- No success `Location` header, and create returns 200 rather than 201. Tests follow the spec (200).
- No error response has a body schema, and error formats vary, so RFC 9457 matching does not apply.
- No length or numeric limits on any field. BVA is limited to integer format ranges unless limits are supplied.
- 400 and 422 are both documented for create and update without saying which applies when.
- No pagination, sorting, rate limits or SLA. No pet or order status transition rules.

## Not imported

| File                                | Content                                                       | Why                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `test-basis/FakeRESTApi.Web V1.txt` | OpenAPI 3.0.1: 5 resources, 27 operations, 200 responses only | Not in an API folder, has a `.txt` extension, and Petstore was chosen. No servers, auth or `operationId`s. Candidate for the second-API dry run |
