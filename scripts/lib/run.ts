import { ConfigError } from '@core/errors';

/** Runs a script, showing expected problems as one line and unexpected ones in full. */
export async function runScript(main: () => Promise<void>): Promise<void> {
  try {
    await main();
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write(
      `${error instanceof ConfigError ? error.message : ((error as Error).stack ?? String(error))}\n`,
    );
  }
}
