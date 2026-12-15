import type { APIRequestContext } from '@playwright/test';
import { AuthManager } from '@auth/AuthManager';
import { Secrets } from '@auth/secrets';
import type { Environment } from '@config/env';
import { ApiClient } from '@core/ApiClient';
import type { ApiDefinition } from '@core/collection';
import type { ExchangeRecorder } from '@core/exchange';
import { createLogger, type Logger } from '@utils/logger';
import { Redactor } from '@utils/redact';

export interface ClientContext {
  readonly recorder: ExchangeRecorder;
  readonly correlationId: string;
  readonly readonlyTest: boolean;
  readonly role?: string | undefined;
}

/** What all clients of one worker, or of one script, have in common. */
export interface Session {
  readonly env: Environment;
  readonly auth: AuthManager;
  readonly redactor: Redactor;
  readonly logger: Logger;
  /** Sends a plain GET, for health checks. Returns the status. */
  probe(url: string): Promise<number>;
  client(definition: ApiDefinition, context: ClientContext): ApiClient;
}

export function createSession(
  env: Environment,
  newContext: () => Promise<APIRequestContext>,
): Session {
  const redactor = new Redactor(env.redactFields);
  const logger = createLogger(redactor);
  const auth = new AuthManager(new Secrets(redactor), redactor, newContext);
  return {
    env,
    auth,
    redactor,
    logger,
    probe: async (url) => {
      const context = await newContext();
      try {
        return (await context.get(url)).status();
      } finally {
        await context.dispose();
      }
    },
    client: (definition, { role, ...context }) =>
      new ApiClient({
        ...{ env, auth, redactor, logger, newContext, definition },
        ...context,
        ...(role === undefined ? {} : { role }),
      }),
  };
}
