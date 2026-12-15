import { readFileSync, writeFileSync } from 'node:fs';
import type {
  Reporter,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from '@playwright/test/reporter';
import { SECRET_FIELDS } from '@auth/secrets';
import { loadEnvironment } from '@config/env';
import { Redactor } from '@utils/redact';

const TEXT_ATTACHMENT = /^text\/|json|xml/i;
const SECRET_VARIABLE = new RegExp(`_(?:${SECRET_FIELDS.join('|')})$`);

interface Options {
  readonly redactFields?: readonly string[];
}

/**
 * Playwright puts raw URLs and request headers into step titles and error messages. Reporters share
 * the same result objects, so this one must be listed first: it cleans them before others read them.
 */
export default class RedactingReporter implements Reporter {
  private readonly redactor: Redactor;

  constructor({ redactFields }: Options = {}) {
    // No options are passed when the reporter is named on the command line.
    this.redactor = new Redactor(redactFields ?? loadEnvironment().redactFields);
    for (const [name, value] of Object.entries(process.env)) {
      if (value && SECRET_VARIABLE.test(name)) this.redactor.addSecret(value);
    }
  }

  printsToStdio(): boolean {
    return false;
  }

  onError(error: TestError): void {
    this.cleanError(error);
  }

  onStepBegin(_test: TestCase, _result: TestResult, step: TestStep): void {
    this.cleanStep(step);
  }

  onStepEnd(_test: TestCase, result: TestResult, step: TestStep): void {
    this.cleanStep(step);
    // The blob reporter stores attachments as soon as the step that adds them ends.
    this.cleanAttachments(result);
  }

  onTestEnd(_test: TestCase, result: TestResult): void {
    result.steps.forEach((step) => this.cleanTree(step));
    result.errors.forEach((error) => this.cleanError(error));
    if (result.error) this.cleanError(result.error);
    for (const output of [result.stdout, result.stderr]) {
      output.forEach((chunk, index) => (output[index] = this.redactor.inline(chunk.toString())));
    }
    this.cleanAttachments(result);
  }

  private cleanAttachments(result: TestResult): void {
    for (const attachment of result.attachments) {
      if (!TEXT_ATTACHMENT.test(attachment.contentType)) continue;
      if (attachment.body) {
        attachment.body = Buffer.from(this.redactor.inline(attachment.body.toString('utf8')));
      }
      if (attachment.path) {
        const original = readFileSync(attachment.path, 'utf8');
        const cleaned = this.redactor.inline(original);
        if (cleaned !== original) writeFileSync(attachment.path, cleaned);
      }
    }
  }

  private cleanTree(step: TestStep): void {
    this.cleanStep(step);
    step.steps.forEach((child) => this.cleanTree(child));
  }

  private cleanStep(step: TestStep): void {
    this.cleanStrings(step);
    // Undocumented: the raw arguments of the API call behind this step.
    const params: unknown = Reflect.get(step, 'params');
    if (params !== undefined) Reflect.set(step, 'params', this.redactor.value(params));
    if (step.error) this.cleanError(step.error);
  }

  private cleanError(error: TestError): void {
    this.cleanStrings(error);
    if (error.cause) this.cleanError(error.cause);
  }

  /** Covers every text property, so that ones added by later Playwright versions are included. */
  private cleanStrings(target: object): void {
    for (const [key, value] of Object.entries(target)) {
      if (typeof value === 'string') Reflect.set(target, key, this.redactor.inline(value));
    }
  }
}
