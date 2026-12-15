---
name: api-test-framework
description: Conventions and step-by-step workflow for the Playwright TypeScript API test framework — environments, collections, ApiClient, auth, BaseResource, builders, cleanup, matchers, tagging and running. Use whenever adding, changing, running or debugging API tests or adding a new API resource/endpoint to the framework.
---

# API Test Framework (Playwright + TypeScript)

This skill is the single source of conventions for the framework. It is **API-agnostic and resource-agnostic**:
the same workflow applies to any API in `test-basis/<api>/` and any of its resources.

> **Examples below use `shop-api` / `orders` purely as placeholders.** Substitute the real `<api>` and `<resource>`
> names from `docs/api-inventory.md`. Never copy the placeholder names into code.

### Naming
- `<api>`: kebab-case folder name under `test-basis/` (e.g. `payments-api`). Used in paths, schema IDs, env config keys, Playwright project names.
- `<resource>`: from OpenAPI `tags` (kebab-case), fallback first path segment after the version prefix.
- `<RES>` in test IDs: 3–4 letter uppercase code per resource, unique across all APIs, recorded in `docs/api-inventory.md`.

## 1. Framework map
| Concern | Location | Rule |
|---|---|---|
| Environment config | `config/environments/<env>.json`, `config/env.ts` | Select with `ENV=<env>`; never read `process.env` in tests |
| Secrets | `.env` / CI secrets | Names listed in `.env.example`; never committed or logged |
| Endpoint catalogue ("collection") | `collections/<api>/<resource>.collection.ts` | Tests call endpoints by key, never raw URLs |
| HTTP | `src/core/ApiClient.ts` | Only way to send requests; handles auth, retries, correlation-id, prod guard, redaction |
| Generic CRUD | `src/core/BaseResource.ts` | Extend in `src/resources/<api>/` only for custom behaviour |
| Schemas | `src/schemas/<api>/` | ID format `<api>.<resource>.<endpointKey>.<status>` |
| Types | `src/types/` | Generated from OpenAPI — do not hand-edit |
| Test data | `src/builders/<api>/<resource>.builder.ts` | Unique values prefixed with `runId` |
| Fixtures | `src/fixtures/api.fixture.ts` | Always import `test`/`expect` from here, not from `@playwright/test` |
| Matchers | `src/assertions/matchers.ts` | `toHaveStatus`, `toMatchSchema`, `toRespondWithin`, `toHaveHeader`, `toMatchProblemDetails`, `toBeSortedBy` |

## 2. Golden rules
1. Status + schema + business fields — all three, every positive test.
2. Every created entity is registered with `cleanup` immediately after creation.
3. No test depends on another test. Use `test.describe.serial` only for explicit workflow suites.
4. No hardcoded URLs, IDs, tokens, dates. Use builders, fixtures and config.
5. No `waitForTimeout`. For async processing use `expect.poll` or `utils/eventually`.
6. Never weaken an assertion to pass. Unexpected behaviour → defect (see `api-test-healer` agent).
7. Destructive endpoints must be flagged `destructive: true`; the client blocks them when `capabilities.allowDestructive` is false.
8. If the spec doesn't say what should happen, ask — don't guess.

## 3. Workflow: add a new API resource
1. **Test design first** — run the `api-test-design-istqb` skill (or `api-test-planner` agent) → `docs/test-design/<api>/<resource>.md`.
2. **Contract** — run `npx tsx scripts/import-openapi.ts --api <api> --resource <resource>` (see `api-contract-testing` skill) to generate types, schemas and a draft collection.
3. **Collection** — review/complete `collections/<api>/<resource>.collection.ts`:
```ts
import { defineCollection } from '@core/collection';

export const ordersCollection = defineCollection({
  api: 'shop-api',
  resource: 'orders',
  basePath: '/api/v1/orders',
  endpoints: {
    list:   { method: 'GET',    path: '',            role: 'standard', idempotent: true,  destructive: false, responses: [200, 400, 401] },
    get:    { method: 'GET',    path: '/:id',        role: 'standard', idempotent: true,  destructive: false, responses: [200, 401, 403, 404] },
    create: { method: 'POST',   path: '',            role: 'standard', idempotent: false, destructive: true,  responses: [201, 400, 401, 409, 422] },
    update: { method: 'PUT',    path: '/:id',        role: 'standard', idempotent: true,  destructive: true,  responses: [200, 400, 404, 409] },
    submit: { method: 'POST',   path: '/:id/submit', role: 'standard', idempotent: false, destructive: true,  responses: [200, 404, 409] },
    remove: { method: 'DELETE', path: '/:id',        role: 'admin',    idempotent: true,  destructive: true,  responses: [204, 403, 404] },
  },
});
```
   Schema IDs are derived automatically: `shop-api.orders.create.201`, `shop-api.orders.get.404`, …
4. **Builder** — `src/builders/shop-api/orders.builder.ts`:
```ts
export class OrderBuilder extends BaseBuilder<CreateOrderRequest> {
  valid() { return this.set({ reference: `${this.runId}-${faker.string.alphanumeric(8)}`, quantity: 1, currency: 'GBP' }); }
}
// usage: new OrderBuilder().valid().with({ quantity: 0 }).build()
//        new OrderBuilder().valid().boundary('quantity', 'max+1').build()
//        new OrderBuilder().valid().without('currency').build()
```
5. **Resource** — nothing to write by default: the generic `resource(api, resourceName, role?)` fixture builds a `BaseResource` from the collection registry. Create `src/resources/<api>/<Resource>Api.ts` only for custom calls/polling, and register it in `collections/<api>/index.ts`.
6. **Scaffold** — `npx tsx scripts/scaffold-resource.ts --api <api> --resource <resource>` creates the builder stub and empty spec files from templates.
7. **Write specs** — one file per category in `tests/<api>/<resource>/` (smoke, functional, negative, contract, security, workflow; nfr optional).
8. **Run & verify** — `ENV=dev npx playwright test tests/<api>/<resource>`, then `npx tsc --noEmit`, then lint.
9. **Traceability** — `npx tsx scripts/traceability.ts` and check the resource appears.

## 4. Test template
```ts
import { test, expect } from '@fixtures/api.fixture';
import { OrderBuilder } from '@builders/order.builder';

test.describe('Orders API — create', { tag: ['@orders'] }, () => {
  test('TC-ORD-001 create order with valid mandatory fields returns 201', {
    tag: ['@functional', '@smoke', '@EP', '@P1'],
    annotation: [{ type: 'requirement', description: 'ORD-US-12' }],
  }, async ({ resource, cleanup }) => {
    const orders = resource('shop-api', 'orders');
    const payload = new OrderBuilder().valid().build();

    const res = await orders.call('create', { body: payload });

    await expect(res).toHaveStatus(201);
    await expect(res).toMatchSchema();          // resolves shop-api.orders.create.201 from response metadata
    const body = await res.json();
    cleanup.register(() => orders.call('remove', { params: { id: body.id } }));
    expect(body).toMatchObject({ reference: payload.reference, quantity: 1, status: 'DRAFT' });
    await expect(res).toRespondWithin('shop-api.orders.write');  // SLA group from env config
  });

  // Data-driven BVA — one test per boundary value, never a loop inside one test
  for (const { value, status } of [
    { value: 1, status: 201 }, { value: 999, status: 201 },   // min, max (valid)
    { value: 0, status: 422 }, { value: 1000, status: 422 },  // min-1, max+1 (invalid)
  ]) {
    test(`TC-ORD-0xx quantity=${value} returns ${status}`, {
      tag: ['@negative', '@BVA', '@P2'],
      annotation: [{ type: 'requirement', description: 'ORD-US-12-AC3' }],
    }, async ({ resource, cleanup }) => {
    const orders = resource('shop-api', 'orders');
      const res = await orders.call('create', { body: new OrderBuilder().valid().with({ quantity: value }).build() });
      await expect(res).toHaveStatus(status);
      if (status === 201) cleanup.register(async () => orders.call('remove', { params: { id: (await res.json()).id } }));
      else await expect(res).toMatchProblemDetails({ field: 'quantity' });
    });
  }
});
```

## 4a. Assertions — which to use
Only Playwright's `expect` plus the custom matchers and ajv. No Chai or Jest `expect`.
```ts
await expect(res).toHaveStatus(200);                      // custom: shows body + correlation-id on failure
await expect(res).toMatchSchema();                        // ajv contract check
const body = await res.json();

expect.soft(body.id).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
expect.soft(body.total).toBeCloseTo(payload.quantity * payload.unitPrice, 2);
expect.soft(body).toMatchObject({ status: 'DRAFT', items: expect.arrayContaining([expect.objectContaining({ sku: payload.sku })]) });
await expect(res).toNotExposeFields(['password', 'internalNotes']);

// async processing — poll, never sleep
await expect.poll(async () => (await (await orders.call('get', { params: { id: body.id } })).json()).status,
  { timeout: env.timeouts.asyncMs, intervals: [500, 1000, 2000] }).toBe('CONFIRMED');
```
- Use `expect.soft` for independent field checks so one run reports every wrong field.
- Use hard `expect` when later steps depend on the value (e.g. the `id` used for cleanup).
- Use asymmetric matchers for generated values (IDs, timestamps); don't skip asserting them.
- Use `toBeCloseTo` for money and decimals, never `toEqual` on floats.

## 5. Tagging & naming
- Test title: `TC-<RES>-<NNN> <action> <condition> returns <outcome>`.
- Tags (all three groups required):
  - Type: `@smoke @functional @negative @contract @security @workflow @nfr` (+ `@readonly` if safe for prod)
  - Technique (ISTQB): `@EP @BVA @DT @ST @UC @EG`
  - Priority (risk-based): `@P1 @P2 @P3`
- Annotation: `{ type: 'requirement', description: '<story/AC id>' }`; for known defects add `{ type: 'issue', description: '<defect id>' }`.

## 6. Run commands
```bash
ENV=dev npx playwright test                          # everything, all APIs
ENV=dev npx playwright test --project=<api>          # one API
ENV=uat npx playwright test --grep @smoke            # smoke on UAT
ENV=sit npx playwright test --grep "@P1|@contract"   # risk-based subset
ENV=prod npx playwright test --grep @readonly        # only safe prod checks
DEBUG_API=1 ENV=dev npx playwright test tests/shop-api/orders # attach all req/resp
npx playwright show-report
```

## 7. Adding a whole new API
1. Create `test-basis/<api>/` and add the OpenAPI spec and/or Postman exports.
2. `npx tsx scripts/import-openapi.ts --api <api>` (or `import-postman.ts`) → collections, schemas, types, inventory, Playwright project.
3. Add `apis.<api>.baseUrl` to each `config/environments/<env>.json`; add credential names to `.env.example` and values to `.env`/CI secrets.
4. Continue with "Add a new API resource" for each resource, highest risk first.
No changes to `src/core`, `src/auth`, `src/assertions`, `src/utils` or `scripts` should be needed — if they are, the core has a gap: raise it rather than adding API-specific code.

## 8. Troubleshooting
| Symptom | Check |
|---|---|
| `ConfigError` at start | env JSON fails zod validation — message names the field |
| 401 in every test | secret missing for role; `global.setup` logs which role failed |
| `ProdGuardError` | endpoint flagged destructive in an env with `allowDestructive: false` — expected |
| Schema ID not found | collection response list doesn't include that status, or schemas not regenerated |
| Flaky on parallel | shared data — use builder `runId` values, never fixed records |
