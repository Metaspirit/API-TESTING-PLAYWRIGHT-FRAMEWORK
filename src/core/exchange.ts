import type { APIResponse, TestInfo } from '@playwright/test';
import type { Environment } from '@config/env';
import type { Redactor } from '@utils/redact';
import type { Collection, HttpMethod } from './collection';

/** A redacted record of one HTTP attempt. Safe to log and attach. */
export interface ExchangeRecord {
  readonly attempt: number;
  readonly correlationId: string;
  readonly request: {
    readonly method: HttpMethod;
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body?: string;
  };
  readonly response?: {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
  };
  readonly error?: string;
  readonly durationMs: number;
}

/** What custom matchers need to know about the call behind a response. */
export interface ResponseMetadata {
  readonly collection: Collection;
  readonly endpointKey: string;
  readonly record: ExchangeRecord;
  readonly env: Environment;
  readonly redactor: Redactor;
}

const metadata = new WeakMap<APIResponse, ResponseMetadata>();

/** Kept beside the response, not in a wrapper, so callers get a genuine Playwright APIResponse. */
export function setMetadata(response: APIResponse, value: ResponseMetadata): void {
  metadata.set(response, value);
}

export function getMetadata(response: APIResponse): ResponseMetadata | undefined {
  return metadata.get(response);
}

export class ExchangeRecorder {
  private readonly records: ExchangeRecord[] = [];

  add(record: ExchangeRecord): void {
    this.records.push(record);
  }

  get all(): readonly ExchangeRecord[] {
    return this.records;
  }

  /** Attaches the traffic when the test did not end as expected, or always when debugging. */
  async attachTo(testInfo: TestInfo, always = false): Promise<void> {
    if (this.records.length === 0) return;
    if (!always && testInfo.status === testInfo.expectedStatus) return;
    await testInfo.attach('api-exchanges', {
      body: JSON.stringify(this.records, null, 2),
      contentType: 'application/json',
    });
  }
}
