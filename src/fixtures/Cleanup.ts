import type { APIResponse } from '@playwright/test';

type Teardown = () => Promise<APIResponse | void | undefined>;

/** Records that are already gone do not need cleaning up. */
const DONE = new Set([404, 410]);

/** Undoes what a test created, newest first, whether or not the test passed. */
export class Cleanup {
  private readonly actions: Teardown[] = [];

  /** Call this right after creating something, before any assertion that could fail. */
  register(action: Teardown): void {
    this.actions.push(action);
  }

  /** Runs every action even if some fail, and describes the failures. */
  async run(): Promise<string[]> {
    const failures: string[] = [];
    for (let action = this.actions.pop(); action; action = this.actions.pop()) {
      try {
        const response = await action();
        if (response && !response.ok() && !DONE.has(response.status())) {
          failures.push(`teardown returned status ${response.status()}`);
        }
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
    return failures;
  }
}
