import { base, en, Faker } from '@faker-js/faker';
import type { CallOptions } from '@core/ApiClient';
import { ConfigError } from '@core/errors';
import { runContext } from '@utils/run';

/** What the contract says about a field. Leave out anything it does not say. */
export interface FieldRule {
  readonly type: 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';
  readonly required?: boolean;
  readonly nullable?: boolean;
  readonly enum?: readonly unknown[];
  readonly format?: string;
  readonly pattern?: string;
  /** Limits of the value, the length or the number of items, depending on the type. */
  readonly min?: number;
  readonly max?: number;
}

export type InvalidClass = 'missing' | 'null' | 'wrongType' | 'empty' | 'notInEnum' | 'badFormat';
export type Boundary = 'min-1' | 'min' | 'min+1' | 'max-1' | 'max' | 'max+1';

/** A call that lists existing records, used to find leftovers of old runs. */
export interface Listing {
  readonly endpoint: string;
  readonly options?: CallOptions;
  /** Dotted path to the records. Omit when the body itself is the array. */
  readonly items?: string;
}

const INT32: Pick<FieldRule, 'min' | 'max'> = { min: -(2 ** 31), max: 2 ** 31 - 1 };

/** Re-seeded by the fixtures before each test, so any test can be reproduced from its seed. */
export const faker = new Faker({ locale: [en, base] });

export abstract class BaseBuilder<T extends object> {
  /** Field of the created record that identifies it. */
  readonly idField: string = 'id';
  /** Only needed when the collection has no "list" action. */
  readonly listings: readonly Listing[] = [];

  protected readonly faker = faker;
  protected readonly runId = runContext().runId;
  protected abstract readonly rules: Readonly<Partial<Record<keyof T, FieldRule>>>;
  private data: Partial<Record<keyof T, unknown>> = {};

  /** Fills every mandatory field with valid data. */
  abstract valid(): this;

  /** Sets valid, typed data. */
  protected set(data: Partial<T>): this {
    this.data = { ...this.data, ...data };
    return this;
  }

  /** Overrides fields with any value, valid or not. */
  with(overrides: Partial<Record<keyof T, unknown>>): this {
    this.data = { ...this.data, ...overrides };
    return this;
  }

  without(...fields: (keyof T)[]): this {
    for (const field of fields) delete this.data[field];
    return this;
  }

  /**
   * Makes one field invalid according to the contract. Throws when the contract does not rule the
   * value out, because the expected result would then be a guess.
   */
  invalid(field: keyof T, kind: InvalidClass): this {
    const rule = this.rule(field);
    switch (kind) {
      case 'missing':
        if (!rule.required) this.reject(field, 'does not require it');
        return this.without(field);
      case 'null':
        if (rule.nullable) this.reject(field, 'allows null');
        return this.change(field, null);
      case 'wrongType':
        return this.change(field, rule.type === 'string' ? 12345 : `not-a-valid-${rule.type}`);
      case 'empty':
        if (rule.type !== 'string' && rule.type !== 'array') this.reject(field, 'has no length');
        if (!rule.min && !rule.enum && !rule.format) this.reject(field, 'allows it to be empty');
        return this.change(field, rule.type === 'array' ? [] : '');
      case 'notInEnum':
        if (!rule.enum) this.reject(field, 'defines no list of values');
        return this.change(field, 'not-in-enum');
      case 'badFormat':
        if (!rule.format && !rule.pattern) this.reject(field, 'defines no format');
        return this.change(field, 'not a valid format');
    }
  }

  /** Puts one field at or next to a documented limit. Throws when there is no such limit. */
  boundary(field: keyof T, position: Boundary): this {
    const rule = this.rule(field);
    const { min, max } = rule.format === 'int32' ? { ...INT32, ...defined(rule) } : rule;
    const [edge, offset] = [position.slice(0, 3), Number(position.slice(3) || 0)];
    const limit = edge === 'min' ? min : max;
    if (limit === undefined) return this.reject(field, `defines no ${edge}imum`);

    const size = limit + offset;
    if (rule.type === 'integer' || rule.type === 'number') return this.change(field, size);
    if (size < 0) return this.reject(field, 'has a minimum length of 0, so nothing is below it');
    if (rule.type === 'string') {
      if (rule.format || rule.pattern) {
        return this.reject(field, 'also defines a format: pass a value of that length to with()');
      }
      // Starts with the valid value, which keeps the run ID where there is room for it.
      const start = String(this.data[field] ?? '').slice(0, size);
      return this.change(field, start + this.faker.string.alpha(size - start.length));
    }
    const [item] = (this.data[field] as unknown[] | undefined) ?? [];
    if (item === undefined && size > 0) {
      return this.reject(field, 'needs an item to repeat: call with() first');
    }
    return this.change(field, Array<unknown>(size).fill(item));
  }

  /** The payload. Each call returns a separate copy. */
  build(): T {
    return structuredClone(this.data) as T;
  }

  /** Text that identifies this run and is different on each call. */
  protected unique(maxLength = Infinity): string {
    const text = `${this.runId}-${this.faker.string.alphanumeric(8)}`;
    if (text.length <= maxLength) return text;
    return this.faker.string.alphanumeric(maxLength);
  }

  private change(field: keyof T, value: unknown): this {
    this.data[field] = value;
    return this;
  }

  private rule(field: keyof T): FieldRule {
    const rule = this.rules[field];
    if (!rule) {
      throw new ConfigError(`${this.constructor.name} has no rule for "${String(field)}"`);
    }
    return rule;
  }

  private reject(field: keyof T, reason: string): never {
    throw new ConfigError(
      `${this.constructor.name}: the contract for "${String(field)}" ${reason}. ` +
        'Raise an open question instead of assuming a result.',
    );
  }
}

const defined = ({ min, max }: FieldRule): Pick<FieldRule, 'min' | 'max'> => ({
  ...(min === undefined ? {} : { min }),
  ...(max === undefined ? {} : { max }),
});
