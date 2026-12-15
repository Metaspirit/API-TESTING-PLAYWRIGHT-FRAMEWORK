import type { Redactor } from '@utils/redact';

export const SECRET_FIELDS = [
  'TOKEN',
  'EXPIRED_TOKEN',
  'API_KEY',
  'EXPIRED_API_KEY',
  'USERNAME',
  'PASSWORD',
  'CLIENT_ID',
  'CLIENT_SECRET',
] as const;
export type SecretField = (typeof SECRET_FIELDS)[number];

export interface SecretScope {
  readonly api: string;
  readonly role: string;
  readonly scheme: string;
}

const toVariable = (...parts: string[]): string =>
  parts.map((part) => part.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase()).join('_');

/** Reads secrets from environment variables and registers each one for redaction. */
export class Secrets {
  constructor(
    private readonly redactor: Redactor,
    private readonly source: Readonly<Record<string, string | undefined>> = process.env,
  ) {}

  variableName({ api, role }: SecretScope, field: SecretField): string {
    return toVariable(api, role, field);
  }

  /** A scheme-specific variable wins, for APIs that combine several schemes of the same kind. */
  find(scope: SecretScope, field: SecretField): string | undefined {
    const value =
      this.source[toVariable(scope.api, scope.role, scope.scheme, field)] ||
      this.source[this.variableName(scope, field)];
    if (!value) return undefined;
    this.redactor.addSecret(value);
    return value;
  }
}
