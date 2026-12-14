/**
 * Reading the copy's JSON without trusting it: every accessor checks the type and throws a
 * `CopyFormatError` that names the record and the key, never a value (the copy is one seller's
 * private data, and nothing of it may reach a log line).
 */

export type Json = Record<string, unknown>;

export class CopyFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CopyFormatError';
  }
}

export function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Typed reads of one record; `where` is what an error calls it ("item 12", "sale 3"). */
export class CopyRecord {
  readonly where: string;
  readonly value: Json;

  constructor(where: string, value: unknown) {
    if (!isObject(value)) throw new CopyFormatError(`${where} is not an object`);
    this.where = where;
    this.value = value;
  }

  has(key: string): boolean {
    return this.value[key] !== undefined && this.value[key] !== null;
  }

  private fail(key: string, expected: string): never {
    throw new CopyFormatError(`${this.where}: ${key} is missing or not ${expected}`);
  }

  str(key: string): string {
    const value = this.value[key];
    return typeof value === 'string' ? value : this.fail(key, 'text');
  }

  optStr(key: string): string | undefined {
    return this.has(key) ? this.str(key) : undefined;
  }

  /** Text that is one of `values` (a status, a marketplace). */
  oneOf<T extends string>(key: string, values: readonly T[]): T {
    const value = this.str(key);
    const known = values.find((candidate) => candidate === value);
    return known ?? this.fail(key, `one of ${values.join(', ')}`);
  }

  optOneOf<T extends string>(key: string, values: readonly T[]): T | undefined {
    return this.has(key) ? this.oneOf(key, values) : undefined;
  }

  int(key: string): number {
    const value = this.value[key];
    return typeof value === 'number' && Number.isSafeInteger(value)
      ? value
      : this.fail(key, 'a whole number');
  }

  optInt(key: string): number | undefined {
    return this.has(key) ? this.int(key) : undefined;
  }

  bool(key: string): boolean {
    const value = this.value[key];
    return typeof value === 'boolean' ? value : this.fail(key, 'true or false');
  }

  id(key: string): string {
    const value = this.str(key);
    return ID.test(value) ? value : this.fail(key, 'an id');
  }

  optId(key: string): string | undefined {
    return this.has(key) ? this.id(key) : undefined;
  }

  /** An ISO timestamp, as the `Date` it names. */
  time(key: string): Date {
    const at = new Date(this.str(key));
    return Number.isNaN(at.getTime()) ? this.fail(key, 'a timestamp') : at;
  }

  optTime(key: string): Date | undefined {
    return this.has(key) ? this.time(key) : undefined;
  }

  /** A calendar day, `YYYY-MM-DD`. */
  day(key: string): string {
    const value = this.str(key);
    return DAY.test(value) ? value : this.fail(key, 'a day');
  }

  optDay(key: string): string | undefined {
    return this.has(key) ? this.day(key) : undefined;
  }

  obj(key: string): CopyRecord {
    return new CopyRecord(`${this.where}.${key}`, this.value[key]);
  }

  optObj(key: string): CopyRecord | undefined {
    return this.has(key) ? this.obj(key) : undefined;
  }

  /** A list, each entry as a record. */
  list(key: string): CopyRecord[] {
    const value = this.value[key];
    if (!Array.isArray(value)) return this.fail(key, 'a list');
    return value.map(
      (entry, index) => new CopyRecord(`${this.where}.${key} ${String(index + 1)}`, entry),
    );
  }

  optList(key: string): CopyRecord[] {
    return this.has(key) ? this.list(key) : [];
  }

  /** A list of text. */
  texts(key: string): string[] {
    const value = this.value[key];
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) {
      return this.fail(key, 'a list of text');
    }
    return value;
  }

  optTexts(key: string): string[] {
    return this.has(key) ? this.texts(key) : [];
  }

  /** Any list, kept as it is (OCR lines, barcodes). */
  rawList(key: string): unknown[] {
    const value = this.value[key];
    return Array.isArray(value) ? (value as unknown[]) : this.fail(key, 'a list');
  }

  /** A `Money` in the one currency the schema keeps (USD), as whole cents, not negative. */
  cents(key: string): number {
    const money = this.obj(key);
    if (money.str('currency') !== 'USD') {
      throw new CopyFormatError(`${this.where}: ${key} is not in USD, the only currency kept`);
    }
    const amount = money.int('amountCents');
    return amount >= 0 ? amount : this.fail(key, 'an amount of zero or more');
  }

  optCents(key: string): number | undefined {
    return this.has(key) ? this.cents(key) : undefined;
  }

  /** A `Money` in USD that may be negative (a fee line that gives money back). */
  signedCents(key: string): number {
    const money = this.obj(key);
    if (money.str('currency') !== 'USD') {
      throw new CopyFormatError(`${this.where}: ${key} is not in USD, the only currency kept`);
    }
    return money.int('amountCents');
  }
}
