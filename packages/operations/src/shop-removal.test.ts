/**
 * Taking a listing off its shop (docs/features/shop-removal.md) as a check on the code itself.
 * `enqueueOperation` is the one place a marketplace operation is queued, and it refuses an end
 * or a mark-sold whose cause is not a recorded sale or the seller's own tap. This test walks
 * every caller: each one is listed here with the one cause it may name, so a new caller, or a
 * caller that starts to name a cause, fails until someone decides it here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { certainJoin, isRemovalKind, REMOVAL_KINDS } from './shop-removal.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every runtime TypeScript file of the backend workspaces (tests and test helpers excluded). */
function runtimeSources(): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== 'node_modules' && name !== '.tsbuild') walk(path);
        continue;
      }
      const isTest =
        name.endsWith('.test.ts') || name === 'test-support.ts' || name === 'testing.ts';
      if (name.endsWith('.ts') && !isTest) {
        files.push({ path: relative(ROOT, path), text: readFileSync(path, 'utf8') });
      }
    }
  };
  for (const group of ['apps', 'packages']) {
    for (const workspace of readdirSync(join(ROOT, group))) {
      const src = join(ROOT, group, workspace, 'src');
      try {
        if (statSync(src).isDirectory()) walk(src);
      } catch {
        // A workspace without sources.
      }
    }
  }
  return files;
}

const COMMANDS = 'packages/operations/src/commands.ts';
const GUARD = 'packages/operations/src/shop-removal.ts';

/**
 * Every caller of `enqueueOperation`, and the cause it names for an end or a mark-sold; `null`
 * for one that never queues either.
 */
const CALLERS: Readonly<Record<string, 'seller_tap' | 'recorded_sale' | null>> = {
  // The seller's taps in the app: End listing, and an item given back to its client.
  'apps/api/src/listings/actions.ts': 'seller_tap',
  // Her tap on the task that asks whether to end a listing still for sale.
  'packages/operations/src/still-for-sale.ts': 'seller_tap',
  // The delist of the same item on another shop after a sale Listora recorded.
  'packages/auto-delist/src/fan-out.ts': 'recorded_sale',
  // A scheduled price drop: a price change.
  'packages/price-drops/src/scheduler.ts': null,
  // A scheduled refresh.
  'packages/listing-refresh/src/scheduler.ts': null,
};

describe('a listing is taken off a shop from two places only, in the code', () => {
  const sources = runtimeSources();
  const textOf = (path: string): string => {
    const file = sources.find((source) => source.path === path);
    if (file === undefined) throw new Error(`${path} is not a runtime source`);
    return file.text;
  };

  it('finds the sources it reads', () => {
    expect(sources.map((file) => file.path)).toEqual(
      expect.arrayContaining([COMMANDS, GUARD, ...Object.keys(CALLERS)]),
    );
  });

  it('queues an operation only through enqueueOperation, which asks the guard first', () => {
    const writers = sources
      .filter((file) => /insertInto\(\s*['"]marketplace_operation['"]/.test(file.text))
      .map((file) => file.path);
    expect(writers).toEqual([COMMANDS]);
    const commands = textOf(COMMANDS);
    const guard = commands.indexOf('await assertRemovalAllowed(');
    const insert = commands.indexOf(".insertInto('marketplace_operation')");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(insert);
  });

  it('walks every caller of enqueueOperation: each is listed, with the one cause it may name', () => {
    const callers = sources
      .filter((file) => file.path !== COMMANDS && /\benqueueOperation\(/.test(file.text))
      .map((file) => file.path)
      .toSorted();
    expect(callers).toEqual(Object.keys(CALLERS).toSorted());

    for (const [path, cause] of Object.entries(CALLERS)) {
      const text = textOf(path);
      const named = ['seller_tap', 'recorded_sale'].filter((type) =>
        text.includes(`type: '${type}'`),
      );
      expect(named, path).toEqual(cause === null ? [] : [cause]);
      if (cause === null) {
        // It queues one kind, and that kind takes nothing off a shop.
        const calls = text.split(/\benqueueOperation\(/).slice(1);
        expect(calls.length, path).toBeGreaterThan(0);
        for (const call of calls) {
          const kind = /kind: '([a-z_]+)'/.exec(call.slice(0, call.indexOf('});')))?.[1];
          expect(kind, path).toBeDefined();
          expect(isRemovalKind(kind as never), `${path} queues ${String(kind)}`).toBe(false);
        }
      }
    }
  });

  it('lets no other file name a cause', () => {
    const naming = sources
      .filter(
        (file) =>
          file.path !== GUARD &&
          (file.text.includes("type: 'seller_tap'") || file.text.includes("type: 'recorded_sale'")),
      )
      .map((file) => file.path)
      .toSorted();
    expect(naming).toEqual(
      Object.entries(CALLERS)
        .flatMap(([path, cause]) => (cause === null ? [] : [path]))
        .toSorted(),
    );
  });

  it('counts an end and a mark-sold, and nothing else, as taking a listing off its shop', () => {
    expect([...REMOVAL_KINDS]).toEqual(['end', 'mark_sold']);
    for (const kind of ['create', 'revise', 'price', 'relist', 'verify', 'refresh'] as const) {
      expect(isRemovalKind(kind)).toBe(false);
    }
  });

  it('is certain of a listing Listora posted or one that joined by its SKU or her code, and of an answer or a likeness only once she said so again', () => {
    const at = new Date();
    expect(certainJoin({ joined_by: null, join_confirmed_at: null })).toBe(true);
    expect(certainJoin({ joined_by: 'sku', join_confirmed_at: null })).toBe(true);
    expect(certainJoin({ joined_by: 'code', join_confirmed_at: null })).toBe(true);
    expect(certainJoin({ joined_by: 'seller', join_confirmed_at: null })).toBe(false);
    expect(certainJoin({ joined_by: 'title_photos', join_confirmed_at: null })).toBe(false);
    expect(certainJoin({ joined_by: 'seller', join_confirmed_at: at })).toBe(true);
    expect(certainJoin({ joined_by: 'title_photos', join_confirmed_at: at })).toBe(true);
  });
});
