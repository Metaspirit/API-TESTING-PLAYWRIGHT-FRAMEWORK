import { createHash, randomInt, randomUUID } from 'node:crypto';
import { ConfigError } from '@core/errors';

export interface RunContext {
  /** Prefix of all data this run creates, e.g. "qarun-mj7k2x1a-4f9c". Shared by all workers. */
  readonly runId: string;
  /** Set SEED to this value to get the same random test data again. */
  readonly seed: number;
}

/** qarun-<start time in base 36>-<random>: lets the orphan sweeper recognise and date leftovers. */
const RUN_ID = /(?<![0-9a-z])qarun-([0-9a-z]{8})-[0-9a-f]{4}(?![0-9a-z])/;
/** No run is older than the framework, so an earlier date means the text only looks like an ID. */
const EARLIEST = Date.UTC(2026, 0, 1);

const newRunId = (): string =>
  `qarun-${Date.now().toString(36).padStart(8, '0')}-${randomUUID().slice(0, 4)}`;

/** Workers inherit the environment, so the first call, made by the config, decides for them all. */
export function runContext(): RunContext {
  const runId = (process.env['RUN_ID'] ||= newRunId());
  const seed = Number((process.env['SEED'] ||= String(randomInt(1, 2 ** 31))));
  if (RUN_ID.exec(runId)?.[0] !== runId) {
    throw new ConfigError(`RUN_ID "${runId}" must look like "${newRunId()}"`);
  }
  if (!Number.isSafeInteger(seed)) throw new ConfigError('SEED must be a whole number');
  return { runId, seed };
}

/** Finds a run ID in text, and when that run started. */
export function findRunId(text: string): { runId: string; startedAt: Date } | undefined {
  const [runId, time] = RUN_ID.exec(text) ?? [];
  if (runId === undefined || time === undefined) return undefined;
  const started = parseInt(time, 36);
  if (started < EARLIEST || started > Date.now()) return undefined;
  return { runId, startedAt: new Date(started) };
}

/** A seed that is stable for one test, so that parallel tests get different data. */
export const seedForTest = (seed: number, testId: string): number =>
  createHash('sha256').update(`${seed}:${testId}`).digest().readUInt32BE();

/** A new value for an Idempotency-Key header. Reuse it to repeat the same request. */
export const idempotencyKey = (): string => `${runContext().runId}-${randomUUID()}`;
