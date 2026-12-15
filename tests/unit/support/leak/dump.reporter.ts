import type { FullConfig, Reporter, Suite } from '@playwright/test/reporter';

/** Prints everything a later reporter can see in the results. */
export default class DumpReporter implements Reporter {
  private suite?: Suite;

  onBegin(_config: FullConfig, suite: Suite): void {
    this.suite = suite;
  }

  onEnd(): void {
    const results = this.suite?.allTests().flatMap((test) => test.results) ?? [];
    const visible = results.map(({ steps, errors, attachments }) => ({
      steps,
      errors,
      attachments: attachments.map((item) => item.body?.toString()),
    }));
    const seen = new WeakSet<object>();
    process.stdout.write(
      JSON.stringify(visible, (key, value: unknown) => {
        if (key === 'parent') return undefined;
        if (value !== null && typeof value === 'object') {
          if (seen.has(value)) return '[seen]';
          seen.add(value);
        }
        return value;
      }),
    );
  }
}
