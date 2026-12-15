export const REDACTED = '[REDACTED]';

const SECRET_NAMES = [
  'authorization',
  'cookie',
  'token',
  'password',
  'passwd',
  'pwd',
  'secret',
  'api[-_]?key',
  'credential',
  'session[-_]?id',
  'private[-_]?key',
];
/** Shorter values are too likely to match unrelated text. They are still redacted by name. */
const MIN_SECRET_LENGTH = 6;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalise = (name: string): string => name.toLowerCase().replace(/[-_\s]/g, '');

/** Standard in Node.js 22 and later, but missing from TypeScript's types. */
const json = JSON as unknown as {
  rawJSON(text: string): unknown;
  isRawJSON(value: unknown): boolean;
  parse(
    text: string,
    reviver: (key: string, value: unknown, context: { source?: string }) => unknown,
  ): unknown;
};

/** Parses JSON without rounding integers that are too large for a JavaScript number. */
const parseExact = (text: string): unknown =>
  json.parse(text, (_, value, { source }) =>
    Number.isInteger(value) && !Number.isSafeInteger(value) && source !== undefined
      ? json.rawJSON(source)
      : value,
  );

/** Removes secrets and configured personal data from anything that is logged or attached. */
export class Redactor {
  private readonly secretName = new RegExp(SECRET_NAMES.join('|'), 'i');
  private readonly fields: ReadonlySet<string>;
  private readonly pairInText: RegExp;
  private readonly xmlElement: RegExp;
  private readonly secrets = new Set<string>();

  constructor(redactFields: readonly string[] = []) {
    this.fields = new Set(redactFields.map(normalise));
    const names = [
      `[\\w.-]*(?:${SECRET_NAMES.join('|')})[\\w.-]*`,
      ...redactFields.map((field) => `\\b${escapeRegExp(field)}\\b`),
    ].join('|');
    // Quoted values run to the closing quote; unquoted ones to the next delimiter.
    this.pairInText = new RegExp(
      `((?:${names})\\\\*["']?\\s*[:=]\\s*)(\\\\+".*?\\\\+"|"(?:[^"\\\\]|\\\\.)*"?|'[^']*'?|[^"'&,;}\\]\\r\\n]+)`,
      'gi',
    );
    this.xmlElement = new RegExp(`(<(?:${names})(?:\\s[^>]*)?>)[^<]+`, 'gi');
  }

  /** Registers a secret value so that it is removed wherever it appears. */
  addSecret(value: string): void {
    if (value.length < MIN_SECRET_LENGTH) return;
    this.secrets.add(value);
    this.secrets.add(encodeURIComponent(value));
    // Query strings encode spaces and some punctuation differently.
    this.secrets.add(new URLSearchParams([['', value]]).toString().slice(1));
    this.secrets.add(JSON.stringify(value).slice(1, -1));
  }

  isSensitiveName(name: string): boolean {
    return this.secretName.test(name) || this.fields.has(normalise(name));
  }

  text(input: string): string {
    const trimmed = input.trim();
    if (/^[[{]/.test(trimmed)) {
      try {
        return JSON.stringify(this.value(parseExact(trimmed)));
      } catch {
        // Not JSON, or truncated: fall through to the text patterns.
      }
    }
    return this.inline(input);
  }

  value(input: unknown): unknown {
    if (typeof input === 'string') return this.text(input);
    if (Array.isArray(input)) return input.map((item) => this.value(item));
    if (input !== null && typeof input === 'object' && !json.isRawJSON(input)) {
      return Object.fromEntries(
        Object.entries(input).map(([key, value]) => [
          this.inline(key),
          value !== null && value !== undefined && this.isSensitiveName(key)
            ? REDACTED
            : this.value(value),
        ]),
      );
    }
    return input;
  }

  headers(headers: Readonly<Record<string, string>>): Record<string, string> {
    return this.value(headers) as Record<string, string>;
  }

  url(input: string): string {
    const [base = '', query] = input.split(/\?(.*)/s);
    if (query === undefined) return this.inline(base);
    const pairs = query.split('&').map((pair) => {
      const [name = ''] = pair.split('=');
      let decoded = name;
      try {
        decoded = decodeURIComponent(name);
      } catch {
        // Keep the undecodable name as it is.
      }
      return this.isSensitiveName(decoded) ? `${name}=${REDACTED}` : this.inline(pair);
    });
    return `${this.inline(base)}?${pairs.join('&')}`;
  }

  /** Redacts within text of any kind, keeping its layout. */
  inline(input: string): string {
    let output = input;
    // Longest first, so that a secret containing another one is removed whole.
    for (const secret of [...this.secrets].sort((a, b) => b.length - a.length)) {
      output = output.replaceAll(secret, REDACTED);
    }
    return output
      .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, `$1 ${REDACTED}`)
      .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, REDACTED)
      .replace(this.xmlElement, `$1${REDACTED}`)
      .replace(this.pairInText, (_, name: string, value: string) => {
        // Keeps the quotes, so that redacted JSON is still JSON.
        const quote = /^\\*["']/.exec(value)?.[0] ?? '';
        return `${name}${quote}${REDACTED}${quote}`;
      });
  }
}
