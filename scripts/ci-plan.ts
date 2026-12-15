import { appendFileSync } from 'node:fs';
import { apis } from '@collections/index';
import { loadEnvironment } from '@config/env';
import { planRun } from './lib/ci';
import { runScript } from './lib/run';

/** Prints what the pipeline should run, and passes it on as outputs of the GitHub Actions step. */
await runScript(() => {
  const { GITHUB_EVENT_NAME, GITHUB_OUTPUT, INPUT_ENV, INPUT_API, INPUT_TAGS } = process.env;
  const plan = planRun(
    {
      event: GITHUB_EVENT_NAME ?? 'workflow_dispatch',
      env: INPUT_ENV || undefined,
      api: INPUT_API || undefined,
      tags: INPUT_TAGS || undefined,
    },
    Object.keys(apis),
    (name) => loadEnvironment(name),
  );
  for (const notice of plan.notices) process.stdout.write(`::warning::${notice}\n`);
  process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  if (GITHUB_OUTPUT) {
    appendFileSync(
      GITHUB_OUTPUT,
      [
        `jobs=${JSON.stringify(plan.jobs)}`,
        `envs=${JSON.stringify(plan.envs)}`,
        `grep=${plan.grep}`,
        `grep-invert=${plan.grepInvert}`,
        '',
      ].join('\n'),
    );
  }
  return Promise.resolve();
});
