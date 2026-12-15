import type { Redactor } from './redact';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  log(level: LogLevel, message: string, details?: Readonly<Record<string, unknown>>): void;
}

const ORDER: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

/** Writes one redacted line per event to stderr. */
export function createLogger(
  redactor: Redactor,
  minimum: LogLevel = 'warn',
  write: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): Logger {
  return {
    log(level, message, details) {
      if (ORDER.indexOf(level) < ORDER.indexOf(minimum)) return;
      const suffix = details ? ` ${JSON.stringify(redactor.value(details))}` : '';
      write(`[${level}] ${redactor.text(message)}${suffix}`);
    },
  };
}
