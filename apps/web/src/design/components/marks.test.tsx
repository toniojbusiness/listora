import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Avatar, Chip, IconTile, StampMark, avatarInitials } from './marks.tsx';

describe('Chip', () => {
  it('is a small label in one of three emphases, with its words', () => {
    const { container } = render(
      <>
        <Chip>Front</Chip>
        <Chip emphasis="prominent">Cover</Chip>
        <Chip emphasis="muted" icon="link">
          You finish each step
        </Chip>
      </>,
    );
    const chips = [...container.querySelectorAll('.ds-chip')];
    expect(chips.map((chip) => chip.className)).toEqual([
      'ds-chip ds-chip-surface',
      'ds-chip ds-chip-prominent',
      'ds-chip ds-chip-muted',
    ]);
    expect(chips.map((chip) => chip.textContent)).toEqual([
      'Front',
      'Cover',
      'You finish each step',
    ]);
    // It is not a control, and its icon is decoration.
    expect(screen.queryByRole('button')).toBeNull();
    expect(chips[2]?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('avatarInitials', () => {
  // The cases of the iPad's `AvatarTests`.
  it('come from the first name that has letters', () => {
    expect(avatarInitials(['Sam Rivera', 'Second Spin'])).toBe('SR');
    expect(avatarInitials([null, 'second spin vintage'])).toBe('SS');
    expect(avatarInitials(['  ', null, 'sam.rivera@example.com'])).toBe('S');
    expect(avatarInitials(['Zoë'])).toBe('Z');
    expect(avatarInitials([null, null])).toBe('');
  });

  it('take whole letters, whatever the alphabet, and nothing from a name with none', () => {
    expect(avatarInitials(['élise durand'])).toBe('ÉD');
    expect(avatarInitials(['𝒜lice 𝒷ob'])).toBe('𝒜𝒷');
    expect(avatarInitials([undefined, '--', '42 Vintage'])).toBe('4V');
    expect(avatarInitials(['@handle'])).toBe('H');
    expect(avatarInitials([])).toBe('');
  });
});

describe('Avatar', () => {
  it('is decoration: the row or button it sits in says whose it is', () => {
    const { container } = render(<Avatar initials="PS" />);
    const avatar = container.querySelector('.ds-avatar');
    expect(avatar?.getAttribute('aria-hidden')).toBe('true');
    expect(avatar?.className).toBe('ds-avatar ds-avatar-row');
    expect(avatar?.textContent).toBe('PS');
    // The seller's: no client's color.
    expect(avatar?.hasAttribute('data-client-color')).toBe(false);
  });

  it('is a client’s round mark, with their letters on their color', () => {
    const { container } = render(<Avatar initials="JR" color="coral" size="large" />);
    const avatar = container.querySelector('.ds-avatar');
    expect(avatar?.getAttribute('data-client-color')).toBe('coral');
    expect(avatar?.className).toBe('ds-avatar ds-avatar-large');
    expect(avatar?.textContent).toBe('JR');
  });

  it('fits a client’s three or four code letters, as their mark does', () => {
    const { container, rerender } = render(<Avatar initials="SPX" color="teal" />);
    const avatar = (): Element | null => container.querySelector('.ds-avatar');
    expect(avatar()?.getAttribute('data-letters')).toBe('3');
    rerender(<Avatar initials="ABCD" color="teal" />);
    expect(avatar()?.getAttribute('data-letters')).toBe('4');
    expect(avatar()?.textContent).toBe('ABCD');
    expect(avatar()?.querySelectorAll('.ds-monogram-pair')).toHaveLength(2);
  });

  it('shows a person when there are no initials yet', () => {
    const { container } = render(<Avatar initials="" size="toolbar" />);
    expect(container.querySelector('.ds-avatar svg')).not.toBeNull();
    expect(container.querySelector('.ds-avatar')?.textContent).toBe('');
  });

  it('shows the photo in the letters’ place, and the letters again if it cannot be loaded', () => {
    const { container } = render(
      <Avatar initials="PS" imageUrl="https://photos.listora.test/seller.jpg" />,
    );
    const image = container.querySelector('img');
    expect(image?.getAttribute('alt')).toBe('');
    expect(container.querySelector('.ds-avatar')?.textContent).toBe('');
    expect(container.querySelector('.ds-avatar')?.hasAttribute('data-photo')).toBe(true);
    if (image !== null) fireEvent.error(image);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.ds-avatar')?.textContent).toBe('PS');
    expect(container.querySelector('.ds-avatar')?.hasAttribute('data-photo')).toBe(false);
  });
});

describe('StampMark', () => {
  it('stamps a symbol in the brand’s clay, as decoration', () => {
    const { container } = render(<StampMark icon="link" />);
    const mark = container.querySelector('.ds-stamp-mark');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(mark?.getAttribute('data-tone')).toBe('brand');
    expect(mark?.className).toBe('ds-stamp-mark ds-stamp-mark-card');
    expect(mark?.querySelector('svg')).not.toBeNull();
  });

  it('stamps a letter or two, in a tone or in plain ink', () => {
    const { container, rerender } = render(<StampMark letters="eB" tone="warning" size="hero" />);
    const mark = (): Element | null => container.querySelector('.ds-stamp-mark');
    expect(mark()?.textContent).toBe('eB');
    expect(mark()?.getAttribute('data-tone')).toBe('warning');
    expect(mark()?.className).toBe('ds-stamp-mark ds-stamp-mark-hero');
    rerender(<StampMark letters="P" tone="neutral" />);
    // Plain ink is the page's own text color: no tone of its own.
    expect(mark()?.hasAttribute('data-tone')).toBe(false);
  });
});

describe('IconTile', () => {
  it('is a quiet tile by default, with a symbol or a letter or two, as decoration', () => {
    const { container, rerender } = render(<IconTile icon="mail" />);
    const tile = (): Element | null => container.querySelector('.ds-icon-tile');
    expect(tile()?.getAttribute('aria-hidden')).toBe('true');
    expect(tile()?.getAttribute('data-tone')).toBe('neutral');
    expect(tile()?.className).toBe('ds-icon-tile ds-icon-tile-row');
    expect(tile()?.querySelector('svg')).not.toBeNull();
    rerender(<IconTile letters="eB" tone="info" size="card" />);
    expect(tile()?.textContent).toBe('eB');
    expect(tile()?.getAttribute('data-tone')).toBe('info');
    expect(tile()?.className).toBe('ds-icon-tile ds-icon-tile-card');
  });
});
