import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { apis } from '@collections/index';
import { ConfigError } from '@core/errors';
import { runScript } from './lib/run';
import { toCsv, toSummary, trace, type JsonReport } from './lib/traceability';

/** Turns the results of the last run into a requirement-to-test matrix. */
await runScript(() => {
  const { values } = parseArgs({
    options: {
      results: { type: 'string', default: 'reports/results.json' },
      output: { type: 'string', default: 'reports/traceability-matrix.csv' },
    },
  });
  if (!existsSync(values.results)) {
    throw new ConfigError(`${values.results} not found. Run the API tests first.`);
  }
  const report = JSON.parse(readFileSync(values.results, 'utf8')) as JsonReport;
  const { rows, problems, setupFailures } = trace(report, apis);
  mkdirSync(path.dirname(path.resolve(values.output)), { recursive: true });
  writeFileSync(values.output, toCsv(rows));

  const warning = setupFailures
    .map((api) => `**The startup check of ${api} failed, so its tests did not run.**\n\n`)
    .join('');
  const summary = warning + toSummary(rows);
  process.stdout.write(`${summary}\n\nWritten to ${values.output}\n`);
  const jobSummary = process.env['GITHUB_STEP_SUMMARY'];
  if (jobSummary) {
    const { environment = '', runId = '' } = report.config.metadata ?? {};
    appendFileSync(jobSummary, `### API tests: ${environment} (${runId})\n\n${summary}\n`);
  }
  if (problems.length > 0) {
    throw new ConfigError(`Tests that cannot be traced:\n  ${problems.join('\n  ')}`);
  }
  return Promise.resolve();
});
