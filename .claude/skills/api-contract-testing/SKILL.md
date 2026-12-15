---
name: api-contract-testing
description: OpenAPI and JSON Schema contract testing for the Playwright API framework — generating types, schemas and collections from OpenAPI or Postman v2.1, ajv validation, problem-details errors, and breaking-change detection. Use when importing a spec or Postman collection, adding or regenerating schemas, writing @contract tests, or when a schema validation fails.
---

# API Contract Testing

The OpenAPI spec in `test-basis/<api>/` is the contract. Tests prove the implementation matches it; they never
"fix" the contract to match the implementation without a confirmed spec change.

## 1. Tooling
- `openapi-typescript` → `src/types/<api>.d.ts` (request/response types)
- `ajv` (draft 2020-12 or 07 matching the spec) + `ajv-formats` → schema registry in `src/schemas/registry.ts`
- `@apidevtools/swagger-parser` → dereference `$ref`s before extracting schemas
- Optional: `oasdiff` in CI to detect breaking changes between spec versions

## 2. Import from OpenAPI — `scripts/import-openapi.ts`
`npx tsx scripts/import-openapi.ts --api <api> [--resource <resource>]   (finds the spec in test-basis/<api>/)`
1. Validate and dereference the spec; fail on invalid spec.
2. Generate types.
3. For every operation × response code with a JSON body, write schema ID `<api>.<resource>.<endpointKey>.<status>` where `endpointKey` = `operationId` in camelCase (fallback: method + path).
4. Write or update `collections/<api>/<resource>.collection.ts` (method, path, role from `security`, responses list). Preserve hand-edited fields (`role`, `destructive`, `idempotent`, tags) — merge, never overwrite blindly. Print a diff.

## 3. Import from Postman v2.1 — `scripts/import-postman.ts`
`npx tsx scripts/import-postman.ts --api <api>   (reads test-basis/<api>/*.postman_collection.json and *.postman_environment.json)`
- Folders → resources; requests → endpoints; `{{var}}` in URLs → path params or config keys.
- Postman environment values → keys in `config/environments/<env>.json`; anything secret-looking (token, password, key, secret) → `.env.example` names only, values never copied.
- Postman test scripts are **not** converted automatically — list them in a migration report so they become proper test cases via the `api-test-design-istqb` skill.

## 4. Validation rules
- Every positive test calls `toMatchSchema()`; every `@contract` test covers **all documented status codes** for the endpoint.
- An undocumented status code is a failure (contract violation), even if the business result looks right.
- `additionalProperties`: keep spec behaviour by default. Contract project may run in **strict mode** (`STRICT_SCHEMA=1`) that treats undeclared properties as failures to catch data leakage — report these as findings, not automatic defects.
- Validate `Content-Type` header and, for 201, the `Location` header.
- Error bodies: validate against the shared error schema (RFC 9457 problem details or the API's documented format).
- Matcher failure output: schema ID, JSON pointer of each error, expected vs actual, redacted body excerpt.

## 5. Contract test template
```ts
test.describe('Orders — contract', { tag: ['@orders', '@contract'] }, () => {
  test('TC-ORD-C01 GET /orders/:id 200 matches schema', {
    tag: ['@EP', '@P1', '@readonly'], annotation: [{ type: 'requirement', description: 'SPEC:getOrder' }],
  }, async ({ resource, seed }) => {
    const orders = resource('shop-api', 'orders');
    const seededOrderId = await seed('shop-api', 'orders');  // creates + registers cleanup, or reads test-data in read-only envs
    const res = await orders.call('get', { params: { id: seededOrderId } });
    await expect(res).toHaveStatus(200);
    await expect(res).toMatchSchema('shop-api.orders.get.200');
    await expect(res).toHaveHeader('content-type', /application\/json/);
  });

  test('TC-ORD-C02 GET /orders/:id 404 matches error schema', {
    tag: ['@EG', '@P2', '@readonly'], annotation: [{ type: 'requirement', description: 'SPEC:getOrder' }],
  }, async ({ resource }) => {
    const orders = resource('shop-api', 'orders');
    const res = await orders.call('get', { params: { id: crypto.randomUUID() } });
    await expect(res).toHaveStatus(404);
    await expect(res).toMatchSchema('shop-api.orders.get.404');
  });
});
```

## 6. When a schema validation fails
1. Re-run with `DEBUG_API=1` and read the attached response.
2. Confirm the spec version in `test-basis/<api>/` is the one deployed to that environment.
3. If implementation ≠ spec → product defect (or spec defect) with schema ID, JSON pointer and correlation-id. Do **not** edit the schema to pass.
4. If the spec legitimately changed → update `test-basis/<api>/`, regenerate, review the diff, and note it in the PR.

## 7. CI breaking-change check (optional)
On PRs that change a spec in `test-basis/<api>/`, run `oasdiff breaking <old> <new>` and fail on breaking changes unless the PR is labelled `api-breaking-approved`.
