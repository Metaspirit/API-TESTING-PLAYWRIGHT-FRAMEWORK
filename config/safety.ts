import { ConfigError } from '@core/errors';

const REDACTING_REPORTER = 'src/reporters/RedactingReporter.ts';

/** Values of a command-line option, given as "--name=value" or "--name value value". */
export function optionValues(args: readonly string[], name: string): string[] {
  return args.flatMap((arg, index) => {
    if (arg.startsWith(`--${name}=`)) return [arg.slice(name.length + 3)];
    if (arg !== `--${name}`) return [];
    const rest = args.slice(index + 1);
    const end = rest.findIndex((value) => value.startsWith('-'));
    return end === -1 ? rest : rest.slice(0, end);
  });
}

/** Whether a run is limited to the framework's own tests. When in doubt, it is not. */
export function isUnitOnly(args: readonly string[]): boolean {
  const projects = optionValues(args, 'project');
  if (projects.length > 0) return projects.every((name) => name === 'unit');
  const files = args.filter((arg) => /(^|[\\/])tests[\\/]/.test(arg));
  return files.length > 0 && files.every((file) => /(^|[\\/])tests[\\/]unit([\\/]|$)/.test(file));
}

/**
 * Redaction relies on the reporter list and on traces being off, and both can be overridden from
 * outside the config. Refuses to start in that case, because credentials would be written to disk.
 */
export function assertSafeOptions(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): void {
  // Playwright uses the last one when the option is repeated, so each must be safe.
  const reporters = args.flatMap((arg, index) => {
    if (arg === '--reporter') return [args[index + 1] ?? ''];
    return arg.startsWith('--reporter=') ? [arg.slice('--reporter='.length)] : [];
  });
  for (const value of reporters) {
    const [first = ''] = value.split(',');
    if (!first.replaceAll('\\', '/').endsWith(REDACTING_REPORTER)) {
      throw new ConfigError(
        `--reporter=${value} would replace the reporter that removes credentials. ` +
          `Use --reporter=./${REDACTING_REPORTER},${value}`,
      );
    }
  }
  if (optionValues(args, 'trace').some((value) => value !== 'off')) {
    throw new ConfigError('--trace is not allowed: traces contain unredacted credentials');
  }
  // Wildcards are refused too, because they can match Playwright's own channels.
  if (/(^|[\s,])pw|\*/i.test(env['DEBUG'] ?? '')) {
    throw new ConfigError(
      'DEBUG=pw:* is not allowed: it prints unredacted credentials. Use DEBUG_API=1 instead.',
    );
  }
}
