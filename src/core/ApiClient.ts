import { setTimeout as delay } from 'node:timers/promises';
import type { APIRequestContext, APIResponse } from '@playwright/test';
import type { AuthManager } from '@auth/AuthManager';
import type { AuthMode } from '@auth/strategies';
import { getApiConfig, type Environment } from '@config/env';
import type { Logger } from '@utils/logger';
import type { Redactor } from '@utils/redact';
import {
  buildPath,
  isMutating,
  type ApiDefinition,
  type Collection,
  type HttpMethod,
  type PathParams,
} from './collection';
import { ConfigError, RequestError } from './errors';
import { setMetadata, type ExchangeRecord, type ExchangeRecorder } from './exchange';
import { assertRequestAllowed } from './guard';
import {
  DEFAULT_RETRY_POLICY,
  isRetryableNetworkError,
  isRetryableStatus,
  nextDelayMs,
  parseRetryAfter,
  type RetryPolicy,
} from './retry';

type QueryValue = string | number | boolean;
type Multipart = NonNullable<NonNullable<Parameters<APIRequestContext['fetch']>[1]>['multipart']>;

export interface CallOptions {
  readonly params?: PathParams;
  /** Arrays are sent as repeated parameters. Undefined values are left out. */
  readonly query?: Readonly<Record<string, QueryValue | readonly QueryValue[] | undefined>>;
  readonly headers?: Readonly<Record<string, string>>;
  /** Sent as JSON. */
  readonly body?: unknown;
  /** Sent byte for byte, e.g. malformed JSON or a file. Set a content-type header with it. */
  readonly rawBody?: string | Buffer;
  readonly form?: Readonly<Record<string, string>>;
  readonly multipart?: Multipart;
  readonly role?: string;
  readonly auth?: AuthMode;
  /** Overrides the documented method, to test unsupported verbs. */
  readonly method?: HttpMethod;
  /** Set to false to observe 429 and 5xx responses directly. */
  readonly retry?: boolean;
  readonly timeoutMs?: number;
}

export interface ApiClientOptions {
  readonly env: Environment;
  readonly definition: ApiDefinition;
  readonly auth: AuthManager;
  readonly redactor: Redactor;
  readonly logger: Logger;
  readonly recorder: ExchangeRecorder;
  readonly newContext: () => Promise<APIRequestContext>;
  /** <runId>-<testId> */
  readonly correlationId: string;
  /** Whether the running test is tagged @readonly. */
  readonly readonlyTest: boolean;
  /** Role for calls that do not choose one. Defaults to the endpoint's own role. */
  readonly role?: string;
  readonly retryPolicy?: RetryPolicy;
}

interface PreparedRequest {
  readonly method: HttpMethod;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly data?: Buffer;
  readonly multipart?: Multipart;
  readonly timeout: number;
}

const MAX_RECORDED_BODY = 10_000;
const TEXT_CONTENT = /json|xml|text|html|javascript|x-www-form-urlencoded/i;

/** The only way to send requests to an API under test. */
export class ApiClient {
  private readonly contexts = new Map<string, Promise<APIRequestContext>>();
  private isolatedContexts = 0;

  constructor(private readonly options: ApiClientOptions) {}

  async call(
    collection: Collection,
    endpointKey: string,
    call: CallOptions = {},
  ): Promise<APIResponse> {
    const { env, definition, auth, readonlyTest } = this.options;
    const endpoint = Object.hasOwn(collection.endpoints, endpointKey)
      ? collection.endpoints[endpointKey]
      : undefined;
    const label = `${collection.api}.${collection.resource}.${endpointKey}`;
    if (!endpoint || collection.api !== definition.api) {
      throw new ConfigError(`Unknown endpoint ${label} for API "${definition.api}"`);
    }

    const method = call.method ?? endpoint.method;
    // First, so that a blocked call cannot even request a token.
    assertRequestAllowed({
      ...{ env, label, endpoint, method, readonlyTest },
      headers: { ...env.defaultHeaders, ...call.headers },
      query: { ...call.query, ...call.form },
      body: bodyForGuard(call),
    });

    const config = getApiConfig(env, definition.api);
    const role = call.role ?? this.options.role ?? endpoint.role;
    const mode = call.auth ?? 'valid';
    const path = buildPath(collection.basePath + endpoint.path, call.params);
    const applied = await auth.authenticate({ definition, config, endpoint, role, mode });

    const request: PreparedRequest = {
      method,
      url: config.baseUrl + path + toQueryString({ ...applied.query, ...call.query }),
      ...this.payload(call, applied.headers),
      timeout: call.timeoutMs ?? env.timeoutMs.request,
    };
    const idempotent = method === endpoint.method ? endpoint.idempotent : !isMutating(method);

    const context = await this.context(role, mode);
    const { response, record } = await this.send(
      context,
      request,
      idempotent && call.retry !== false,
    );
    setMetadata(response, {
      collection,
      endpointKey,
      record,
      env,
      redactor: this.options.redactor,
    });
    return response;
  }

  /** Response bodies cannot be read after this. */
  async dispose(): Promise<void> {
    const contexts = await Promise.allSettled(this.contexts.values());
    this.contexts.clear();
    for (const context of contexts) {
      if (context.status === 'fulfilled') await context.value.dispose();
    }
  }

  /**
   * Playwright contexts remember cookies. Each role gets its own context, and calls with missing
   * or bad credentials a fresh one, so that an earlier session cannot authenticate them.
   */
  private context(role: string | null, mode: AuthMode): Promise<APIRequestContext> {
    const key =
      mode === 'valid' ? JSON.stringify(role) : `isolated-${(this.isolatedContexts += 1)}`;
    let context = this.contexts.get(key);
    if (!context) {
      context = this.options.newContext();
      this.contexts.set(key, context);
    }
    return context;
  }

  private payload(
    call: CallOptions,
    authHeaders: Record<string, string>,
  ): Pick<PreparedRequest, 'headers' | 'data' | 'multipart'> {
    const given = [call.body, call.rawBody, call.form, call.multipart];
    if (given.filter((value) => value !== undefined).length > 1) {
      throw new ConfigError('Use only one of body, rawBody, form and multipart');
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    // Buffers, because Playwright re-encodes string data that is not valid JSON.
    let data: Buffer | undefined;
    if (call.body !== undefined) {
      headers['content-type'] = 'application/json';
      data = Buffer.from(JSON.stringify(call.body));
    } else if (call.form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      data = Buffer.from(new URLSearchParams(call.form).toString());
    } else if (call.rawBody !== undefined) {
      data = Buffer.from(call.rawBody as string);
    }
    for (const source of [this.options.env.defaultHeaders, authHeaders, call.headers ?? {}]) {
      for (const [name, value] of Object.entries(source)) headers[name.toLowerCase()] = value;
    }
    headers['x-correlation-id'] = this.options.correlationId;
    return {
      headers,
      ...(data ? { data } : {}),
      ...(call.multipart ? { multipart: call.multipart } : {}),
    };
  }

  private async send(
    context: APIRequestContext,
    request: PreparedRequest,
    mayRetry: boolean,
  ): Promise<{ response: APIResponse; record: ExchangeRecord }> {
    const { logger, recorder, redactor, retryPolicy = DEFAULT_RETRY_POLICY } = this.options;
    const { url, ...init } = request;

    for (let attempt = 1; ; attempt += 1) {
      const started = performance.now();
      let response: APIResponse | undefined;
      let failure: unknown;
      try {
        // Redirects are returned, not followed: they could lead past the guard to another host.
        response = await context.fetch(url, { ...init, maxRedirects: 0, failOnStatusCode: false });
      } catch (error) {
        failure = error;
      }
      const durationMs = Math.round(performance.now() - started);
      const record = await this.describe(request, attempt, durationMs, response, failure);
      recorder.add(record);

      const retryable = response
        ? isRetryableStatus(response.status())
        : isRetryableNetworkError(failure);
      const wait =
        mayRetry && retryable
          ? nextDelayMs(retryPolicy, attempt, parseRetryAfter(response?.headers()['retry-after']))
          : undefined;

      if (wait === undefined) {
        if (response) return { response, record };
        // No "cause": Playwright's original error lists the request headers, credentials included.
        throw new RequestError(
          `${request.method} ${redactor.url(url)} failed after ${attempt} attempt(s): ` +
            `${record.error} [correlation-id: ${record.correlationId}]`,
        );
      }
      logger.log('warn', `Retrying ${request.method} ${redactor.url(url)} in ${wait} ms`, {
        attempt,
        reason: response?.status() ?? record.error,
        correlationId: record.correlationId,
      });
      await delay(wait);
    }
  }

  private async describe(
    request: PreparedRequest,
    attempt: number,
    durationMs: number,
    response: APIResponse | undefined,
    failure: unknown,
  ): Promise<ExchangeRecord> {
    const { redactor, correlationId } = this.options;
    const body = request.multipart
      ? `<multipart: ${multipartNames(request.multipart).join(', ')}>`
      : request.data && this.bodyText(request.data, request.headers['content-type']);
    return {
      attempt,
      correlationId,
      durationMs,
      request: {
        method: request.method,
        url: redactor.url(request.url),
        headers: redactor.headers(request.headers),
        ...(body === undefined ? {} : { body }),
      },
      ...(response
        ? {
            response: {
              status: response.status(),
              headers: redactor.headers(response.headers()),
              body: this.bodyText(await response.body(), response.headers()['content-type']),
            },
          }
        : { error: redactor.text(String(failure).split('\n')[0] ?? '') }),
    };
  }

  private bodyText(body: Buffer, contentType = 'text/plain'): string {
    if (!TEXT_CONTENT.test(contentType)) return `<${body.length} bytes, ${contentType}>`;
    // Redact before truncating, so that a secret cut in half is not missed.
    const text = this.options.redactor.text(body.toString('utf8'));
    return text.length > MAX_RECORDED_BODY
      ? `${text.slice(0, MAX_RECORDED_BODY)}… (${text.length} characters)`
      : text;
  }
}

const bodyForGuard = ({ body, rawBody, multipart }: CallOptions): string =>
  [
    body === undefined ? '' : JSON.stringify(body),
    rawBody?.toString() ?? '',
    multipart ? multipartNames(multipart).join(' ') : '',
  ].join(' ');

const multipartNames = (multipart: Multipart): string[] =>
  multipart instanceof FormData ? [...multipart.keys()] : Object.keys(multipart);

function toQueryString(query: NonNullable<CallOptions['query']>): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? (value as readonly QueryValue[]) : [value]) {
      search.append(name, String(item));
    }
  }
  const text = search.toString();
  return text && `?${text}`;
}
