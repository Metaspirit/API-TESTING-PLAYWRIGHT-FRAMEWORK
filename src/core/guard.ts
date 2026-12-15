import type { Environment } from '@config/env';
import { isMutating, type EndpointDefinition, type HttpMethod } from './collection';
import { ProdGuardError } from './errors';

export interface GuardedRequest {
  readonly env: Environment;
  readonly label: string;
  readonly endpoint: EndpointDefinition;
  /** The method being sent, which a negative test may have overridden. */
  readonly method: HttpMethod;
  readonly readonlyTest: boolean;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly query?: Readonly<Record<string, unknown>> | undefined;
  /** The body as text, or the names of its parts. */
  readonly body?: string | undefined;
}

/** Some servers let these replace the HTTP method, e.g. turning a POST into a DELETE. */
const METHOD_OVERRIDE = /^(x-(http-)?method(-override)?|_method)$/i;

/** Refuses requests the environment does not allow. Must run before anything is sent. */
export function assertRequestAllowed(request: GuardedRequest): void {
  const { env, label, endpoint, method, readonlyTest } = request;
  if (env.capabilities.allowDestructive) return;

  const overridden = method !== endpoint.method;
  const disguised = [request.headers, request.query]
    .flatMap((values) => Object.keys(values ?? {}))
    .some((name) => METHOD_OVERRIDE.test(name));
  const disguisedBody = /(?<!\w)_method(?!\w)/i.test(request.body ?? '');
  if (endpoint.destructive || disguised || disguisedBody || (overridden && isMutating(method))) {
    throw new ProdGuardError(
      `Blocked ${method} ${label}: destructive requests are not allowed in ENV "${env.name}" ` +
        '(capabilities.allowDestructive is false). No request was sent.',
    );
  }
  if (!readonlyTest) {
    throw new ProdGuardError(
      `Blocked ${method} ${label}: only tests tagged @readonly may run in ENV "${env.name}" ` +
        '(capabilities.allowDestructive is false). No request was sent.',
    );
  }
}
