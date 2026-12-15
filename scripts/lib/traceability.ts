import type { Collection } from '@core/collection';
import { camelCase } from './model';

/** The parts of Playwright's JSON report that are used here. */
export interface JsonReport {
  readonly config: { readonly metadata?: { environment?: string; runId?: string } };
  readonly suites: readonly JsonSuite[];
}
interface JsonSuite {
  readonly file?: string;
  readonly specs?: readonly JsonSpec[];
  readonly suites?: readonly JsonSuite[];
}
interface JsonSpec {
  readonly title: string;
  readonly file: string;
  readonly tags: readonly string[];
  readonly tests: readonly {
    readonly projectName: string;
    readonly status: 'expected' | 'unexpected' | 'flaky' | 'skipped';
    readonly annotations: readonly { type: string; description?: string }[];
  }[];
}

export type Result = 'passed' | 'failed' | 'flaky' | 'skipped' | 'no test';

export interface TraceRow {
  readonly requirement: string;
  readonly api: string;
  readonly resource: string;
  readonly test: string;
  readonly title: string;
  readonly type: string;
  readonly technique: string;
  readonly priority: string;
  readonly result: Result;
  readonly defects: string;
  readonly environment: string;
  readonly run: string;
}

export interface Traceability {
  readonly rows: readonly TraceRow[];
  /** Tests that cannot be traced. These make the script fail. */
  readonly problems: readonly string[];
  /** APIs whose tests were skipped because the startup check failed. */
  readonly setupFailures: readonly string[];
}

const RESULTS = {
  expected: 'passed',
  unexpected: 'failed',
  flaky: 'flaky',
  skipped: 'skipped',
} as const;
const TYPES = /^(smoke|functional|negative|contract|security|workflow|nfr|readonly|nightly)$/;
const TECHNIQUES = /^(EP|BVA|DT|ST|UC|EG)$/;
const CASE_ID = /^(TC-[A-Z0-9]{3,4}-[A-Z]?\d{2,}) (.+)$/;

const specsIn = (suite: JsonSuite): JsonSpec[] => [
  ...(suite.specs ?? []),
  ...(suite.suites ?? []).flatMap(specsIn),
];

/**
 * Links requirements to tests and results. Operations in the collections that no test refers to are
 * listed as "no test", so that gaps are visible.
 */
export function trace(
  report: JsonReport,
  apis: Readonly<Record<string, { collections: Readonly<Record<string, Collection>> }>>,
): Traceability {
  const { environment = '', runId: run = '' } = report.config.metadata ?? {};
  const rows: TraceRow[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  const setupFailures = new Set<string>();

  for (const spec of report.suites.flatMap(specsIn)) {
    for (const { projectName: api, status, annotations } of spec.tests) {
      if (api.startsWith('setup:') && status === 'unexpected') setupFailures.add(api.slice(6));
      if (!Object.hasOwn(apis, api)) continue;
      const [, id = '', title = spec.title] = CASE_ID.exec(spec.title) ?? [];
      if (!id) problems.push(`No case ID: "${spec.title}"`);
      else if (seen.has(id)) problems.push(`Duplicate case ID: ${id}`);
      seen.add(id);

      const described = (type: string): string[] =>
        annotations.filter((item) => item.type === type).map((item) => item.description ?? '');
      const requirements = described('requirement').filter(Boolean);
      if (requirements.length === 0) problems.push(`No requirement: "${spec.title}"`);

      const tags = spec.tags.map((tag) => tag.replace(/^@/, ''));
      const segments = spec.file.split(/[\\/]/);
      for (const requirement of new Set(requirements)) {
        rows.push({
          requirement,
          api,
          resource: segments[segments.lastIndexOf(api) + 1] ?? '',
          test: id,
          title,
          type: tags.filter((tag) => TYPES.test(tag)).join(' '),
          technique: tags.filter((tag) => TECHNIQUES.test(tag)).join(' '),
          priority: tags.find((tag) => /^P[123]$/.test(tag)) ?? '',
          result: RESULTS[status],
          defects: described('issue').join(' '),
          environment,
          run,
        });
      }
    }
  }

  const covered = new Set(
    rows.map(({ api, requirement }) => `${api}:${camelCase(requirement.replace(/^SPEC:/, ''))}`),
  );
  for (const [api, { collections }] of Object.entries(apis)) {
    for (const [resource, { endpoints }] of Object.entries(collections)) {
      for (const key of Object.keys(endpoints)) {
        if (covered.has(`${api}:${camelCase(key)}`)) continue;
        rows.push({
          ...{ requirement: `SPEC:${key}`, api, resource, test: '', title: '', type: '' },
          ...{ technique: '', priority: '', result: 'no test', defects: '', environment, run },
        });
      }
    }
  }
  rows.sort(
    (a, b) =>
      a.api.localeCompare(b.api) ||
      a.resource.localeCompare(b.resource) ||
      a.requirement.localeCompare(b.requirement) ||
      a.test.localeCompare(b.test),
  );
  return { rows, problems, setupFailures: [...setupFailures] };
}

/** Excel treats cells starting with these characters as formulas, hence the leading apostrophe. */
const cell = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export function toCsv(rows: readonly TraceRow[]): string {
  const header = [
    'requirement',
    'api',
    'resource',
    'test',
    'title',
    'type',
    'technique',
    'priority',
    'result',
    'defects',
    'environment',
    'run',
  ] as const;
  const lines = rows.map((row) => header.map((name) => cell(row[name])).join(','));
  return `${[header.join(','), ...lines].join('\n')}\n`;
}

/** A Markdown table with one line per resource. */
export function toSummary(rows: readonly TraceRow[]): string {
  const lines = [
    '| Resource | Requirements tested | Passed | Failed | Flaky | Skipped | Failed without a defect |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const [resource, group] of Map.groupBy(rows, (row) => `${row.api}/${row.resource}`)) {
    const requirements = new Set(group.map((row) => row.requirement));
    const tested = new Set(
      group
        .filter((row) => !['no test', 'skipped'].includes(row.result))
        .map((row) => row.requirement),
    );
    // A test with several requirements has several rows but counts once.
    const tests = [...new Map(group.filter((row) => row.test).map((r) => [r.test, r])).values()];
    const count = (result: Result) => tests.filter((row) => row.result === result).length;
    const unexplained = tests.filter((row) => row.result === 'failed' && !row.defects).length;
    lines.push(
      `| ${resource} | ${tested.size} of ${requirements.size} | ` +
        `${count('passed')} | ${count('failed')} | ${count('flaky')} | ${count('skipped')} | ` +
        `${unexplained} |`,
    );
  }
  return lines.join('\n');
}
