import { expect, test } from 'vitest';

import { measurementTitle, measurementValue, orderedMeasurements } from './measurements.ts';

const inches = (name: string, value: number) => ({ name, value, unit: 'in' as const });

test("a top's measurements read pit to pit then length, however they were saved", () => {
  const saved = [inches('length', 27.5), inches('pit_to_pit', 21)];
  const ordered = orderedMeasurements(saved, 'clothing/tops/t_shirts');
  expect(ordered.map(({ name }) => name)).toEqual(['pit_to_pit', 'length']);
  // The saved list is left as it was.
  expect(saved.map(({ name }) => name)).toEqual(['length', 'pit_to_pit']);
});

test('pants read waist, inseam, rise, length, and a skirt waist then length', () => {
  const all = ['length', 'rise', 'pit_to_pit', 'inseam', 'waist'].map((name) => inches(name, 30));
  expect(orderedMeasurements(all, 'clothing/bottoms/jeans').map(({ name }) => name)).toEqual([
    'waist',
    'inseam',
    'rise',
    'length',
    // Not a pair of pants' measurement: after the ones that fit.
    'pit_to_pit',
  ]);
  expect(orderedMeasurements(all, 'clothing/bottoms/skirts').map(({ name }) => name)).toEqual([
    'waist',
    'length',
    'pit_to_pit',
    'inseam',
    'rise',
  ]);
});

test('without a category the iPad’s own order holds, and one it has no name for comes last', () => {
  const saved = [
    { name: 'sleeve_length', value: 60, unit: 'cm' as const },
    { name: 'hip', value: 40, unit: 'in' as const },
    { name: 'waist', value: 38.5, unit: 'cm' as const },
    inches('pit_to_pit', 21),
  ];
  for (const category of [undefined, 'bags/totes', 'clothing', 'clothing/hats', '__proto__/x']) {
    expect(orderedMeasurements(saved, category).map(({ name }) => name)).toEqual([
      'pit_to_pit',
      'waist',
      // In the order they were saved.
      'sleeve_length',
      'hip',
    ]);
  }
});

test('an item with no measurements lists none', () => {
  expect(orderedMeasurements(undefined, 'clothing/tops/t_shirts')).toEqual([]);
  expect(orderedMeasurements([], undefined)).toEqual([]);
});

test('a measurement reads by its name in words, with its value as a listing writes it', () => {
  expect(measurementTitle('pit_to_pit')).toBe('Pit to pit');
  expect(measurementTitle('inseam')).toBe('Inseam');
  expect(measurementTitle('sleeve_length')).toBe('Sleeve length');
  expect(measurementTitle('constructor')).toBe('Constructor');
  expect(measurementValue({ value: 21, unit: 'in' })).toBe('21"');
  expect(measurementValue({ value: 27.5, unit: 'in' })).toBe('27.5"');
  expect(measurementValue({ value: 21.25, unit: 'in' })).toBe('21.25"');
  expect(measurementValue({ value: 21.999, unit: 'in' })).toBe('22"');
  expect(measurementValue({ value: 38.5, unit: 'cm' })).toBe('38.5 cm');
});
