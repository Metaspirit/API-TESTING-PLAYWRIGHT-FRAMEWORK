# API test framework

API tests in TypeScript with [Playwright](https://playwright.dev/docs/api-testing). It works with any API that has an
OpenAPI or Swagger spec, or a Postman collection. Tests, schemas and settings for each API live in their own folders, so
adding an API or a resource needs no change to the framework.

The public Swagger Petstore is included as a working example (`petstore/pet`, 78 tests).

## Quick start

You need Node.js 24.

```bash
npm ci
cp .env.example .env      # then fill in the values
npm run check             # type check, lint, formatting and the framework's own tests
npx playwright test --project=petstore
npx playwright show-report
```

Petstore ignores credentials, so any made-up values work in `.env`.

**Expect 21 of the 78 Petstore tests to fail.** Petstore breaks its own spec, and known defects stay visible as failing
tests. Each one links to a report in [docs/defects](docs/defects/README.md).

## Running tests

Choose the environment with `ENV` (default `dev`):

```bash
ENV=uat npx playwright test --project=petstore          # macOS, Linux, Git Bash
```

```powershell
$env:ENV = 'uat'; npx playwright test --project=petstore   # PowerShell: stays set for the session
```

| To run | Add |
|---|---|
| One API | `--project=<api>` |
| One resource | `tests/<api>/<resource>` |
| Some tags | `--grep "@smoke\|@P1"` |
| One test | `--grep TC-PET-001` |
| With every request and response in the report | `DEBUG_API=1` |
| With undeclared response fields treated as errors | `STRICT_SCHEMA=1` |
| With the same random data as an earlier run | `SEED=<seed shown in the report>` |

Some options are refused because they would write credentials to disk: `--trace`, `DEBUG=pw:*`, and `--reporter` unless
the redacting reporter comes first. The error message shows what to use instead. Avoid `--ui` with real credentials: it
has not been checked for leaks.

### Tags

| Group | Tags |
|---|---|
| Type | `@smoke` `@functional` `@negative` `@contract` `@security` `@workflow` `@nfr` |
| Technique | `@EP` `@BVA` `@DT` `@ST` `@UC` `@EG` |
| Priority | `@P1` `@P2` `@P3` |
| Where it may run | `@readonly`: safe in production. `@nightly`: not on pull requests |

## Environments

`config/environments/<env>.json` holds URLs, timeouts, limits and what is allowed. It is checked at startup. Secrets never
go there: they belong in `.env` or the CI secret store, named `<API>_<ROLE>_<FIELD>`.

| | dev | sit | uat | preprod | prod |
|---|---|---|---|---|---|
| Create, change and delete data | Yes | Yes | Yes | No | No |
| Security tests | Yes | Yes | No | No | No |

Where changing data is not allowed, only `@readonly` tests run, and the client refuses any request that would change
something. Production cannot be configured otherwise.

## Adding a resource

See [docs/adding-a-resource.md](docs/adding-a-resource.md) for examples. The conventions are in
[.claude/skills/api-test-framework/SKILL.md](.claude/skills/api-test-framework/SKILL.md). In short:

1. **Design** the tests in `docs/test-design/<api>/<resource>.md` and have them approved. In Claude Code, the
   `api-test-planner` agent drafts this.
2. **Scaffold:** `npx tsx scripts/scaffold-resource.ts --api <api> --resource <resource>` drafts a data builder and seven
   spec files. Review the builder.
3. **Write** the tests. `tests/petstore/pet` shows the style.
4. **Check:** `npm run check`, then run the tests.

## Adding an API

1. Put the spec in `test-basis/<api>/`.
2. Run `npx tsx scripts/import-openapi.ts --api <api>`, or `import-postman.ts` for a Postman collection.
3. Set `apis.<api>.baseUrl` in each environment file, and `healthPath` if there is a health endpoint.
4. Fill in the new names from `.env.example` in `.env`.
5. Review `role`, `destructive` and `idempotent` in `collections/<api>/`. **`destructive` decides what is blocked in
   production**, so change it with care.

Run the import again whenever the spec changes. It prints what changed and keeps your edits.

## Scripts

| Command | Purpose |
|---|---|
| `npm run check` | All quality gates |
| `npm run trace` | Requirement-to-test matrix of the last run, in `reports/traceability-matrix.csv` |
| `npm run scan:reports` | Fails if a report contains a credential. Run it before sharing a report |
| `npx tsx scripts/sweep-orphans.ts --api <api>` | Lists data left behind by old runs. Add `--delete` to remove it |

## CI

[.github/workflows/api-tests.yml](.github/workflows/api-tests.yml) runs on GitHub Actions:

| When | What |
|---|---|
| Pull request | Quality gates, then `@smoke` and `@contract` on dev, without `@nightly` |
| Every night, 02:00 UTC | Everything on sit and uat, or on dev until one of them is configured |
| Release published | `@smoke` on preprod. Only `@readonly` tests run there |
| Manual | Any environment, API and tags. Production runs `@readonly` tests only |

To set it up:

1. Create the GitHub environments `dev`, `sit`, `uat`, `preprod` and `prod`.
2. In each one, add a secret named `API_CREDENTIALS` containing the lines of its `.env` file.
3. Require approval for `prod`.
4. Make **Quality gates** a required check. Add the API test check as well only if the API under test is stable enough to
   block merges. For Petstore, a public demo, it is not.

Pull requests from forks run only the quality gates, because forks have no access to credentials.

Nightly runs stay red while known defects are open. The job summary shows how many failures have no defect linked: that is
the number to watch.

## When a test fails

1. Open the report. The `api-exchanges` attachment has each request and response, with secrets removed.
2. Decide what is wrong: the test, the environment, the API or the spec.
3. If it is the API, copy [docs/defect-report-template.md](docs/defect-report-template.md), and add
   `{ type: 'issue', description: '<defect id>' }` to the test. **Do not change the expected result to make it pass.**

## Where things are

| Folder | Content |
|---|---|
| `test-basis/<api>` | Specs, Postman exports and stories |
| `collections/<api>` | Endpoints of each resource |
| `config` | Environments and startup checks |
| `src/core`, `src/auth`, `src/fixtures` | Client, production guard, retries, login, test fixtures |
| `src/assertions`, `src/schemas` | Matchers, and the schemas they use |
| `src/builders/<api>` | Test data |
| `tests/<api>/<resource>` | API tests |
| `tests/unit` | Tests of the framework itself |
| `docs` | [Test plan](docs/test-plan.md), [API inventory](docs/api-inventory.md), test designs and defects |
