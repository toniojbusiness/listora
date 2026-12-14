import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { CLIENT_COLORS, type ClientColorName } from '../client-color.ts';
import {
  Checkbox,
  ChoiceChips,
  ChoiceList,
  ClientColorPicker,
  MoneyField,
  SelectField,
  TextArea,
  TextField,
} from './fields.tsx';
import { ClientMark } from './status.tsx';

describe('TextField', () => {
  it('ties its label and its hint to the field', async () => {
    const onChange = vi.fn();
    render(
      <TextField label="Code letters" hint="Codes will read JR001, JR002." onChange={onChange} />,
    );
    const input = screen.getByRole('textbox', { name: 'Code letters' });
    expect(input.getAttribute('aria-invalid')).toBeNull();
    const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe('Codes will read JR001, JR002.');
    await userEvent.type(input, 'JR');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('says what is wrong in the hint’s place, and marks the field', () => {
    render(
      <TextField
        label="Code letters"
        hint="Codes will read JR001, JR002."
        error="Client 2 already uses JR."
        defaultValue="JR"
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Code letters' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const note = document.getElementById(input.getAttribute('aria-describedby') ?? '');
    expect(note?.textContent).toBe('Client 2 already uses JR.');
    expect(screen.queryByText('Codes will read JR001, JR002.')).toBeNull();
  });

  it('passes the input’s own properties through, and hands back the element', () => {
    let element: HTMLInputElement | null = null;
    render(
      <TextField
        label="Password"
        type="password"
        autoComplete="off"
        required
        ref={(node) => {
          element = node;
        }}
      />,
    );
    const input = screen.getByLabelText('Password');
    expect(input.getAttribute('type')).toBe('password');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.hasAttribute('required')).toBe(true);
    expect(element).toBe(input);
  });
});

describe('TextArea and SelectField', () => {
  it('have their labels and take what is typed or chosen', async () => {
    const onSelect = vi.fn();
    render(
      <>
        <TextArea label="Note" hint="Only you see this." />
        <SelectField
          label="Paid by"
          defaultValue="venmo"
          onChange={(event) => {
            onSelect(event.target.value);
          }}
        >
          <option value="venmo">Venmo</option>
          <option value="check">Check</option>
        </SelectField>
      </>,
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Call first');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' }).value).toBe(
      'Call first',
    );
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Paid by' }), 'check');
    expect(onSelect).toHaveBeenCalledWith('check');
  });
});

describe('MoneyField', () => {
  function Payout({ onChange }: { readonly onChange: (cents: number | null) => void }) {
    const [value, setValue] = useState<number | null>(null);
    return (
      <>
        <MoneyField
          label="Payout"
          value={value}
          onChange={(cents) => {
            setValue(cents);
            onChange(cents);
          }}
        />
        <button
          type="button"
          onClick={() => {
            setValue(14653);
          }}
        >
          Use the site’s
        </button>
      </>
    );
  }

  it('hands back whole cents as the amount is typed, and tidies it when left', async () => {
    const onChange = vi.fn();
    render(<Payout onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Payout' });
    expect(input.getAttribute('inputmode')).toBe('decimal');
    await userEvent.type(input, '146.5');
    expect(onChange).toHaveBeenLastCalledWith(14650);
    expect(input.value).toBe('146.5');
    await userEvent.tab();
    expect(input.value).toBe('146.50');
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });

  it('says so when what was typed is not an amount, once the field is left', async () => {
    const onChange = vi.fn();
    render(<Payout onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Payout' });
    await userEvent.type(input, '12.505');
    expect(onChange).toHaveBeenLastCalledWith(null);
    // Not while she is still typing.
    expect(input.getAttribute('aria-invalid')).toBeNull();
    await userEvent.tab();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Type an amount, such as 12.50.')).toBeDefined();
    expect(input.value).toBe('12.505');
    await userEvent.clear(input);
    await userEvent.tab();
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });

  it('shows an amount set from outside', async () => {
    render(<Payout onChange={vi.fn()} />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Payout' });
    await userEvent.type(input, '9');
    await userEvent.click(screen.getByRole('button', { name: 'Use the site’s' }));
    expect(input.value).toBe('146.53');
  });

  it('starts from the amount it is given, and shows the caller’s own error', () => {
    render(<MoneyField label="Payout" value={4800} onChange={vi.fn()} error="Too much." />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Payout' });
    expect(input.value).toBe('48.00');
    expect(screen.getByText('Too much.')).toBeDefined();
  });
});

describe('Checkbox', () => {
  it('is ticked by its words', async () => {
    const onChange = vi.fn();
    render(
      <Checkbox label="Include sold items" detail="They are greyed out." onChange={onChange} />,
    );
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: /Include sold items/ });
    await userEvent.click(screen.getByText('Include sold items'));
    expect(box.checked).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('ChoiceChips', () => {
  const options = [
    { value: 'weekly', label: 'Every week' },
    { value: 'payday', label: 'Before payday' },
  ] as const;

  function Cadence({ onChange }: { readonly onChange: (value: string) => void }) {
    const [value, setValue] = useState<'weekly' | 'payday'>('weekly');
    return (
      <ChoiceChips
        label="Updates"
        hint="When they want to hear how their items are doing."
        options={options}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    );
  }

  it('is one choice of a few, named as a group, moved by click or arrow keys', async () => {
    const onChange = vi.fn();
    render(<Cadence onChange={onChange} />);
    const group = screen.getByRole('group', { name: 'Updates' });
    const [weekly, payday] = within(group).getAllByRole<HTMLInputElement>('radio');
    expect(weekly?.checked).toBe(true);
    await userEvent.click(screen.getByText('Before payday'));
    expect(onChange).toHaveBeenLastCalledWith('payday');
    expect(payday?.checked).toBe(true);
    payday?.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('weekly');
  });

  it('can hide its label, which a screen reader still reads', () => {
    render(
      <ChoiceChips label="Show" hideLabel options={options} value={null} onChange={vi.fn()} />,
    );
    expect(screen.getByRole('group', { name: 'Show' })).toBeDefined();
    expect(screen.getByText('Show').className).toBe('ds-visually-hidden');
    for (const radio of screen.getAllByRole<HTMLInputElement>('radio')) {
      expect(radio.checked).toBe(false);
    }
  });
});

describe('ClientColorPicker', () => {
  it('offers the ten colors by name, one chosen', async () => {
    const onChange = vi.fn();
    function Picker() {
      const [color, setColor] = useState<ClientColorName>('coral');
      return (
        <ClientColorPicker
          label="Color"
          hint="Marks this client’s items everywhere."
          value={color}
          onChange={(next) => {
            setColor(next);
            onChange(next);
          }}
        />
      );
    }
    render(<Picker />);
    const group = screen.getByRole('group', { name: 'Color' });
    const radios = within(group).getAllByRole<HTMLInputElement>('radio');
    expect(radios.map((radio) => radio.value)).toEqual(CLIENT_COLORS);
    expect(within(group).getByRole<HTMLInputElement>('radio', { name: 'Coral' }).checked).toBe(
      true,
    );
    await userEvent.click(within(group).getByRole('radio', { name: 'Teal' }));
    expect(onChange).toHaveBeenCalledWith('teal');
    expect(within(group).getByRole<HTMLInputElement>('radio', { name: 'Teal' }).checked).toBe(true);
  });
});

describe('ChoiceList', () => {
  const options = [
    {
      value: 'c1',
      title: 'Client 1',
      subtitle: 'Jane Roe',
      leading: <ClientMark color="coral" letters="JR" size="large" />,
    },
    {
      value: 'c2',
      title: 'Client 2',
      subtitle: 'Sam Poe',
      leading: <ClientMark color="teal" letters="SP" size="large" />,
    },
    { value: 'own', title: 'My own', leading: <ClientMark color={null} icon="own" size="large" /> },
  ] as const;

  function MoveTo({ onChange }: { readonly onChange: (value: string) => void }) {
    const [value, setValue] = useState<'c1' | 'c2' | 'own' | null>(null);
    return (
      <ChoiceList
        label="Move to"
        hint="The items take this client’s next codes."
        options={options}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    );
  }

  it('is one choice of several, each row named by its title and the line under it', async () => {
    const onChange = vi.fn();
    render(<MoveTo onChange={onChange} />);
    const group = screen.getByRole('group', { name: 'Move to' });
    const hint = document.getElementById(group.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe('The items take this client’s next codes.');
    const radios = within(group).getAllByRole<HTMLInputElement>('radio');
    // Nothing is chosen until she chooses. The mark is decoration: the words name the row.
    expect(radios.map((radio) => radio.checked)).toEqual([false, false, false]);
    expect(within(group).getByRole('radio', { name: 'Client 1 Jane Roe' })).toBe(radios[0]);
    expect(within(group).getByRole('radio', { name: 'My own' })).toBe(radios[2]);
    await userEvent.click(screen.getByText('Sam Poe'));
    expect(onChange).toHaveBeenLastCalledWith('c2');
    expect(radios[1]?.checked).toBe(true);
    radios[1]?.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(onChange).toHaveBeenLastCalledWith('own');
    expect(radios.map((radio) => radio.checked)).toEqual([false, false, true]);
  });

  it('can hide its label and be switched off as a whole', () => {
    render(
      <ChoiceList
        label="Move to"
        hideLabel
        options={options}
        value="c1"
        onChange={vi.fn()}
        disabled
      />,
    );
    const group = screen.getByRole<HTMLFieldSetElement>('group', { name: 'Move to' });
    expect(screen.getByText('Move to').className).toBe('ds-visually-hidden');
    expect(group.disabled).toBe(true);
    expect(
      within(group).getByRole<HTMLInputElement>('radio', { name: 'Client 1 Jane Roe' }).checked,
    ).toBe(true);
  });
});
