import { SECRET_FIELDS } from '@auth/secrets';
import { loadDotEnv } from '@config/env';
import { ConfigError } from '@core/errors';
import { runScript } from './lib/run';
import { findSecrets, MIN_LENGTH } from './lib/scan';

const FOLDERS = ['playwright-report', 'reports', 'test-results', 'blob-report'];

/** Fails if a report contains a credential. Run it before publishing anything. */
await runScript(() => {
  loadDotEnv();
  const isSecret = new RegExp(`_(?:${SECRET_FIELDS.join('|')})$`);
  const secrets = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => isSecret.test(entry[0]) && !!entry[1],
    ),
  );
  const found = findSecrets(FOLDERS, secrets);
  if (found.length > 0) {
    const lines = found.map(({ file, variable }) => `${variable} in ${file}`);
    throw new ConfigError(`Do not publish these reports:\n  ${lines.join('\n  ')}`);
  }
  const names = Object.keys(secrets);
  const short = names.filter((name) => secrets[name]!.length < MIN_LENGTH);
  if (names.length === 0) {
    process.stdout.write('::warning::No credentials are set, so there was nothing to look for\n');
  }
  if (short.length > 0) {
    process.stdout.write(`::warning::Too short to look for: ${short.join(', ')}\n`);
  }
  process.stdout.write(
    `No credentials found in the reports (${names.length - short.length} variables checked)\n`,
  );
  return Promise.resolve();
});
