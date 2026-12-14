import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';

import { App } from './App.tsx';

test('the app draws its name', () => {
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Listora' })).toBeDefined();
});
