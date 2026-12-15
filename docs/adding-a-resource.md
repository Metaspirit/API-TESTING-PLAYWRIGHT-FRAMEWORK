# Adding a resource

This guide has examples that match the code. For the conventions behind them, see the skills in `.claude/skills/`. Some
examples there were written before the framework and differ from it: see [the last section](#differences-from-the-skills).

`shop-api` and `orders` are placeholders.

## 1. Design

Write `docs/test-design/<api>/<resource>.md` and have it approved before any test is written. In Claude Code, the
`api-test-planner` agent drafts it. Anything the spec does not say becomes an open question, not a guess.

## 2. Check the collection

`collections/<api>/<resource>.collection.ts` comes from the import. Review these fields. The importer keeps your changes:

| Field | Meaning |
|---|---|
| `role` | Whose credentials are used by default |
| `destructive` | Blocked in preprod and production. `true` for every POST, PUT, PATCH and DELETE unless you change it |
| `idempotent` | May be retried automatically |
| `action` | Makes the endpoint available as `list`, `get`, `create`, `update` or `remove` |

## 3. Scaffold

```bash
npx tsx scripts/scaffold-resource.ts --api shop-api --resource orders
```

This drafts a builder and seven spec files, and never overwrites existing ones. Review the builder:

```ts
export default class OrdersBuilder extends BaseBuilder<CreateOrderRequest> {
  // Only what the contract says. invalid() and boundary() refuse to guess the rest.
  protected readonly rules = {
    reference: { type: 'string', required: true },
    quantity: { type: 'integer', required: true, min: 1, max: 999 },
    currency: { type: 'string', required: true, enum: ['GBP', 'EUR'] },
  } as const;

  valid(): this {
    return this.set({ reference: this.unique(), quantity: 1, currency: 'GBP' });
  }
}
```

`unique()` contains the run ID. Keep it in at least one field, so that leftovers can be found. If the resource has no
`list` action, also set `listings`, as `src/builders/petstore/pet.builder.ts` does.

## 4. Write the tests

```ts
import OrdersBuilder from '@builders/shop-api/orders.builder';
import { expect, test } from '@fixtures/api.fixture';

test(
  'TC-ORD-001 create order with mandatory fields returns 201',
  {
    tag: ['@smoke', '@EP', '@P1'],
    annotation: { type: 'requirement', description: 'ORD-US-12' },
  },
  async ({ resource, cleanup }) => {
    const orders = resource('shop-api', 'orders');
    const payload = new OrdersBuilder().valid().build();

    const res = await orders.create(payload);
    const body = (await res.json()) as { id: string };
    // Before any check that can fail.
    if (res.ok()) cleanup.register(() => orders.remove(body.id));

    await expect(res).toHaveStatus(201);
    await expect(res).toMatchSchema();
    expect(body).toMatchObject({ reference: payload.reference, quantity: 1 });
  },
);
```

| To | Use |
|---|---|
| Call an endpoint without a shortcut | `orders.call('submitOrder', { params: { id } })`, with the key from the collection |
| Create a record that the test only reads | The `seed('shop-api', 'orders')` fixture. It also cleans up |
| Break one field | `new OrdersBuilder().valid().invalid('currency', 'notInEnum')` |
| Test a limit | `new OrdersBuilder().valid().boundary('quantity', 'max+1')` |
| Send broken JSON | `{ rawBody: '{', headers: { 'content-type': 'application/json' } }` |
| Test login | `{ auth: 'missing' }`, `'invalid'` or `'expired'`, or another role with `resource(api, name, role)` |
| Wait for a result | `await expect.poll(() => ..., polling)`, with the `polling` fixture |
| Skip where something is not allowed | The `requireCapability('allowSecurityProbes')` fixture |
| Add custom calls | A class in `src/resources/<api>/` that takes a client: `new OrdersApi(api('shop-api'))` |

Good to know:

- Every successful response needs a status, a schema and a field check. `toMatchSchema()` fails if the contract has no
  schema for that status: check the status only, and report the gap.
- A test that expects a request to be refused should also check that nothing changed.
- Use one test per value, with valid and invalid values in separate loops. Lint rejects `expect` inside `if`.

## 5. Check

```bash
npm run check
npx playwright test --project=shop-api tests/shop-api/orders
npm run trace
```

## Differences from the skills

| The skill shows | Use |
|---|---|
| Endpoint keys such as `create` and `get`, and schema IDs such as `shop-api.orders.create.201` | The `operationId`: `createOrder`, `shop-api.orders.createOrder.201`. `create` and `get` are shortcuts |
| Collections without `security` and `action` | Both, as the import writes them |
| `import { OrderBuilder } from '@builders/order.builder'` | `import OrdersBuilder from '@builders/shop-api/orders.builder'` |
| `expect` inside `if` in the boundary value example | Separate loops |
| `env.timeouts.asyncMs` | The `polling` fixture |
| Custom resource classes registered in `index.ts` | No registration. That file is generated |
