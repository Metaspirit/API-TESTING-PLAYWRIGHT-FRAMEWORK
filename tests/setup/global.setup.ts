import { apis } from '@collections/index';
import { getApiConfig } from '@config/env';
import type { ApiDefinition } from '@core/collection';
import { expect, test as base } from '@fixtures/api.fixture';

// Runs once per API before its tests. If it fails, they are not run.
const test = base.extend<{ apiName: string }>({ apiName: ['', { option: true }] });

test('environment, credentials and health', async ({ apiName, env, polling, session }) => {
  const definition: ApiDefinition = apis[apiName as keyof typeof apis];
  const config = getApiConfig(env, apiName);

  const endpoints = Object.values(definition.collections).flatMap((c) =>
    Object.values(c.endpoints),
  );
  const checked = new Set<string>();
  for (const endpoint of endpoints) {
    const key = JSON.stringify([endpoint.role, endpoint.security]);
    if (checked.has(key)) continue;
    checked.add(key);

    await test.step(`credentials for role "${endpoint.role ?? 'none'}"`, () =>
      session.auth.authenticate({
        definition,
        config,
        endpoint,
        role: endpoint.role,
        mode: 'valid',
      }));
  }

  if (config.healthPath === undefined) {
    test.info().annotations.push({
      type: 'warning',
      description: `No health check: set apis.${apiName}.healthPath for ENV "${env.name}"`,
    });
    return;
  }
  const url = config.baseUrl + config.healthPath;
  await expect
    .poll(() => session.probe(url), {
      ...polling,
      message: `${apiName} is not healthy in ENV "${env.name}" (${config.healthPath})`,
    })
    .toBe(200);
});
