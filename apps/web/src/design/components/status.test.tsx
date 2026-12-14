import { knownStatusToneValues } from '@listora/api-contract/types';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { statusLook } from '../tone.ts';
import { BrightTag, ClientMark, CodeChip, Stamp, StatusBadge } from './status.tsx';

describe('StatusBadge', () => {
  it('shows the server’s words in full, with the tone’s look', () => {
    const label = 'Action needed - delist on Poshmark before the buyer pays twice';
    const { container } = render(<StatusBadge status={{ tone: 'action_needed', label }} />);
    expect(screen.getByText(label)).toBeDefined();
    expect(container.querySelector('.ds-status-badge')?.getAttribute('data-tone')).toBe('warning');
    // The icon is decoration: the words say it.
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('knows every tone of the contract, and only success looks done', () => {
    expect(knownStatusToneValues.map((tone) => [tone, statusLook(tone).tone])).toEqual([
      ['success', 'success'],
      ['in_progress', 'info'],
      ['checking', 'info'],
      ['failed', 'danger'],
      ['action_needed', 'warning'],
      ['neutral', 'neutral'],
    ]);
  });

  it('draws a tone it does not know as neutral, never as done', () => {
    for (const tone of ['celebrating', '', 'toString', 'SUCCESS']) {
      expect(statusLook(tone)).toEqual({ tone: 'neutral', icon: 'neutral' });
    }
    const { container } = render(
      <StatusBadge status={{ tone: 'celebrating', label: 'Shipped' }} />,
    );
    expect(container.querySelector('.ds-status-badge')?.getAttribute('data-tone')).toBe('neutral');
  });

  it('is plain colored words at the end of a row', () => {
    const { container } = render(
      <StatusBadge variant="inline" status={{ tone: 'success', label: 'Sold' }} />,
    );
    expect(container.querySelector('.ds-status-inline')?.getAttribute('data-tone')).toBe('success');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('shows the status’s detail only when asked', () => {
    const status = {
      tone: 'failed',
      label: 'Delist failed - Retry',
      detail: 'The listing is gone.',
    };
    const { rerender } = render(<StatusBadge status={status} />);
    expect(screen.queryByText('The listing is gone.')).toBeNull();
    rerender(<StatusBadge status={status} showDetail />);
    expect(screen.getByText('The listing is gone.')).toBeDefined();
  });
});

describe('BrightTag', () => {
  it('is quiet by default, and bold in a client’s color, a tone, or ink', () => {
    const { container } = render(
      <>
        <BrightTag>Listed</BrightTag>
        <BrightTag client="coral">JR001</BrightTag>
        <BrightTag tone="success" icon="check">
          Sold
        </BrightTag>
        <BrightTag ink>$48.00</BrightTag>
      </>,
    );
    const tags = [...container.querySelectorAll('.ds-bright-tag')];
    expect(tags.map((tag) => tag.className)).toEqual([
      'ds-bright-tag ds-bright-tag-plain',
      'ds-bright-tag ds-bright-tag-client',
      'ds-bright-tag ds-bright-tag-tone',
      'ds-bright-tag ds-bright-tag-ink',
    ]);
    expect(tags[1]?.getAttribute('data-client-color')).toBe('coral');
    expect(tags[2]?.getAttribute('data-tone')).toBe('success');
    // The color only groups: every fact is there in words.
    expect(tags.map((tag) => tag.textContent)).toEqual(['Listed', 'JR001', 'Sold', '$48.00']);
  });
});

describe('CodeChip', () => {
  it('is the code in the client’s color, or a quiet tag for an item that is no client’s', () => {
    const { container, rerender } = render(<CodeChip code="SP014" color="teal" />);
    const chip = (): Element | null => container.querySelector('.ds-bright-tag');
    expect(chip()?.textContent).toBe('SP014');
    expect(chip()?.getAttribute('data-client-color')).toBe('teal');
    rerender(<CodeChip code="LST-0042" color={null} />);
    expect(chip()?.className).toBe('ds-bright-tag ds-bright-tag-plain');
    expect(chip()?.hasAttribute('data-client-color')).toBe(false);
  });
});

describe('Stamp', () => {
  it('is one inked word, in a tone when it has one', () => {
    const { container, rerender } = render(<Stamp>Soon</Stamp>);
    expect(screen.getByText('Soon')).toBeDefined();
    expect(container.querySelector('.ds-stamp')?.hasAttribute('data-tone')).toBe(false);
    rerender(<Stamp tone="danger">Urgent</Stamp>);
    expect(container.querySelector('.ds-stamp')?.getAttribute('data-tone')).toBe('danger');
  });
});

describe('ClientMark', () => {
  it('is decoration: the row beside it names the client', () => {
    const { container } = render(<ClientMark color="violet" letters="MV" size="row" />);
    const mark = container.querySelector('.ds-client-mark');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(mark?.getAttribute('data-client-color')).toBe('violet');
    expect(mark?.textContent).toBe('MV');
  });

  it('is a plain dot at its smallest, with no letters', () => {
    const { container } = render(<ClientMark color="violet" letters="MV" />);
    expect(container.querySelector('.ds-client-mark-dot')?.textContent).toBe('');
  });

  it('is neutral, with an icon, for a view that is no one client’s', () => {
    const { container } = render(<ClientMark color={null} icon="everyone" size="large" />);
    const mark = container.querySelector('.ds-client-mark');
    expect(mark?.hasAttribute('data-client-color')).toBe(false);
    expect(mark?.querySelector('svg')).not.toBeNull();
  });

  it('draws three code letters smaller and four two over two, so every one fits', () => {
    const { container, rerender } = render(<ClientMark color="sky" letters="AB" size="row" />);
    const mark = (): Element | null => container.querySelector('.ds-client-mark');
    expect(mark()?.hasAttribute('data-letters')).toBe(false);
    rerender(<ClientMark color="sky" letters="ABC" size="row" />);
    expect(mark()?.getAttribute('data-letters')).toBe('3');
    expect(mark()?.textContent).toBe('ABC');
    expect(mark()?.querySelector('.ds-monogram-pair')).toBeNull();
    rerender(<ClientMark color="sky" letters="ABCD" size="large" />);
    expect(mark()?.getAttribute('data-letters')).toBe('4');
    // The letters keep their order: the first two over the last two.
    expect(mark()?.textContent).toBe('ABCD');
    expect(
      [...(mark()?.querySelectorAll('.ds-monogram-pair') ?? [])].map((pair) => pair.textContent),
    ).toEqual(['AB', 'CD']);
  });
});
