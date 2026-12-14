import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

import { CLIENT_COLORS, clientColorTitle, type ClientColorName } from '../client-color.ts';
import { Icon, type IconName } from '../icons.tsx';
import { formatMoneyInput, parseMoneyInput } from '../money.ts';
import './fields.css';

/** What every field has: its label above it, a hint under it, and what is wrong with it. */
export interface FieldProps {
  /** The field's name, always shown: a placeholder is not a label. */
  readonly label: string;
  /** A line under the field that says what to type. */
  readonly hint?: string | undefined;
  /** What is wrong with what was typed, in words. It takes the hint's place and marks the field. */
  readonly error?: string | undefined;
}

interface FieldIds {
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
}

/** The label, hint, and error around a control, tied to it for a screen reader. */
function Field({
  label,
  hint,
  error,
  children,
}: FieldProps & { readonly children: (ids: FieldIds) => ReactNode }) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className="ds-field" data-invalid={error === undefined ? undefined : ''}>
      <label className="ds-field-label" htmlFor={id}>
        {label}
      </label>
      {children({
        id,
        describedBy: note === undefined ? undefined : noteId,
        invalid: error !== undefined,
      })}
      {note === undefined ? null : (
        <p className={error === undefined ? 'ds-field-hint' : 'ds-field-error'} id={noteId}>
          {error === undefined ? null : <Icon name="failed" size={14} />}
          <span>{note}</span>
        </p>
      )}
    </div>
  );
}

export interface TextFieldProps
  extends FieldProps, Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'id' | 'children'> {
  /** An icon inside the field's start: `search`. */
  readonly icon?: IconName;
  /** Words inside the field's start: a currency sign. */
  readonly prefix?: string;
  readonly ref?: Ref<HTMLInputElement>;
}

/** One line of text with its label: a name, an email, a code, a password, a search. */
export function TextField({ label, hint, error, icon, prefix, ref, ...input }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <div className="ds-field-control">
          {icon === undefined ? null : <Icon name={icon} size={18} className="ds-field-icon" />}
          {prefix === undefined ? null : (
            <span className="ds-field-prefix" aria-hidden="true">
              {prefix}
            </span>
          )}
          <input
            type="text"
            {...input}
            ref={ref}
            id={id}
            className="ds-input"
            aria-describedby={describedBy}
            aria-invalid={invalid ? true : undefined}
          />
        </div>
      )}
    </Field>
  );
}

export interface TextAreaProps
  extends
    FieldProps,
    Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className' | 'id' | 'children'> {
  readonly ref?: Ref<HTMLTextAreaElement>;
}

/** Several lines of text with their label: a note, a description layout. */
export function TextArea({ label, hint, error, ref, rows = 4, ...input }: TextAreaProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <div className="ds-field-control">
          <textarea
            {...input}
            ref={ref}
            id={id}
            rows={rows}
            className="ds-input ds-textarea"
            aria-describedby={describedBy}
            aria-invalid={invalid ? true : undefined}
          />
        </div>
      )}
    </Field>
  );
}

export interface SelectFieldProps
  extends FieldProps, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className' | 'id'> {
  /** The `<option>`s. */
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLSelectElement>;
}

/** A choice of one from a list, as the browser's own menu, with its label. */
export function SelectField({ label, hint, error, ref, children, ...select }: SelectFieldProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <div className="ds-field-control">
          <select
            {...select}
            ref={ref}
            id={id}
            className="ds-input ds-select"
            aria-describedby={describedBy}
            aria-invalid={invalid ? true : undefined}
          >
            {children}
          </select>
          <Icon name="chevronDown" size={18} className="ds-select-arrow" />
        </div>
      )}
    </Field>
  );
}

export interface MoneyFieldProps extends FieldProps {
  /** The amount in cents; null while the field is empty or holds no amount. */
  readonly value: number | null;
  readonly onChange: (cents: number | null) => void;
  /** The currency whose sign stands in the field; USD is the only one for now. */
  readonly currency?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly name?: string;
}

function currencySign(currency: string): string {
  const parts = new Intl.NumberFormat('en-US', { style: 'currency', currency }).formatToParts(0);
  return parts.find((part) => part.type === 'currency')?.value ?? currency;
}

/**
 * An amount of money, typed as dollars and cents and handed back as whole cents. What is typed
 * is read as text, never as a floating-point number, and is tidied to two decimals when the
 * field is left. Text that is not an amount says so under the field; `error` says anything else.
 */
export function MoneyField({
  label,
  hint,
  error,
  value,
  onChange,
  currency = 'USD',
  ...input
}: MoneyFieldProps) {
  const [text, setText] = useState(() => (value === null ? '' : formatMoneyInput(value)));
  const [left, setLeft] = useState(false);
  // An amount set from outside (a reload, a reset) replaces what was typed.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== parseMoneyInput(text)) setText(value === null ? '' : formatMoneyInput(value));
  }
  const unreadable = left && text.trim() !== '' && parseMoneyInput(text) === null;
  return (
    <TextField
      {...input}
      label={label}
      hint={hint}
      error={error ?? (unreadable ? 'Type an amount, such as 12.50.' : undefined)}
      prefix={currencySign(currency)}
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        setLeft(false);
        const cents = parseMoneyInput(event.target.value);
        setSeen(cents);
        onChange(cents);
      }}
      onBlur={() => {
        setLeft(true);
        const cents = parseMoneyInput(text);
        if (cents !== null) setText(formatMoneyInput(cents));
      }}
    />
  );
}

export interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className' | 'type' | 'children'
> {
  /** The words beside the box; clicking them ticks it. */
  readonly label: ReactNode;
  /** A quieter line under the label. */
  readonly detail?: string;
}

/** A tick box with its words: one thing that is on or off. */
export function Checkbox({ label, detail, ...input }: CheckboxProps) {
  return (
    <label className="ds-checkbox">
      <input {...input} type="checkbox" className="ds-checkbox-input" />
      <span className="ds-checkbox-words">
        <span>{label}</span>
        {detail === undefined ? null : <span className="ds-checkbox-detail">{detail}</span>}
      </span>
    </label>
  );
}

export interface ChoiceOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

export interface ChoiceChipsProps<Value extends string> {
  /** What is being chosen: the group's name for a screen reader, shown unless `hideLabel`. */
  readonly label: string;
  readonly hideLabel?: boolean;
  /** A line under the label that says what the choice is for. */
  readonly hint?: string;
  readonly options: readonly ChoiceOption<Value>[];
  readonly value: Value | null;
  readonly onChange: (value: Value) => void;
  readonly disabled?: boolean;
}

/**
 * One choice of a few, as chips that wrap: how often a client hears from her, a list's filter,
 * the wall or the list. The chosen chip is filled and ticked. Arrow keys move the choice, as
 * with any group of radio buttons.
 */
export function ChoiceChips<Value extends string>({
  label,
  hideLabel = false,
  hint,
  options,
  value,
  onChange,
  disabled = false,
}: ChoiceChipsProps<Value>) {
  const name = useId();
  const hintId = `${name}-hint`;
  return (
    <fieldset
      className="ds-choices"
      disabled={disabled}
      aria-describedby={hint === undefined ? undefined : hintId}
    >
      <legend className={hideLabel ? 'ds-visually-hidden' : 'ds-choices-label'}>{label}</legend>
      {hint === undefined ? null : (
        <p className="ds-field-hint" id={hintId}>
          {hint}
        </p>
      )}
      <div className="ds-choices-chips">
        {options.map((option) => (
          <label key={option.value} className="ds-choice">
            <input
              type="radio"
              className="ds-choice-input"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => {
                onChange(option.value);
              }}
            />
            <span className="ds-choice-chip">
              <Icon name="check" size={16} className="ds-choice-check" />
              <span>{option.label}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface ClientColorPickerProps {
  /** The group's name: "Color". */
  readonly label: string;
  readonly hint?: string;
  readonly value: ClientColorName | null;
  readonly onChange: (color: ClientColorName) => void;
  readonly disabled?: boolean;
}

/**
 * The ten client colors as swatches with their names, one chosen: ringed and ticked. The name
 * under each swatch means the choice never rests on telling two colors apart.
 */
export function ClientColorPicker({
  label,
  hint,
  value,
  onChange,
  disabled = false,
}: ClientColorPickerProps) {
  const name = useId();
  const hintId = `${name}-hint`;
  return (
    <fieldset
      className="ds-choices"
      disabled={disabled}
      aria-describedby={hint === undefined ? undefined : hintId}
    >
      <legend className="ds-choices-label">{label}</legend>
      {hint === undefined ? null : (
        <p className="ds-field-hint" id={hintId}>
          {hint}
        </p>
      )}
      <div className="ds-swatches">
        {CLIENT_COLORS.map((color) => (
          <label key={color} className="ds-swatch" data-client-color={color}>
            <input
              type="radio"
              className="ds-choice-input"
              name={name}
              value={color}
              checked={color === value}
              onChange={() => {
                onChange(color);
              }}
            />
            <span className="ds-swatch-color">
              <Icon name="check" size={20} className="ds-choice-check" />
            </span>
            <span className="ds-swatch-name">{clientColorTitle(color)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface ChoiceRowOption<Value extends string> {
  readonly value: Value;
  /** The row's main line: "Client 1". */
  readonly title: string;
  /** A quieter line under the title: the client's name. */
  readonly subtitle?: string | undefined;
  /** What stands before the words: a `ClientMark`. */
  readonly leading?: ReactNode;
}

export interface ChoiceListProps<Value extends string> {
  /** What is being chosen: the group's name for a screen reader, shown unless `hideLabel`. */
  readonly label: string;
  readonly hideLabel?: boolean;
  /** A line under the label that says what the choice is for. */
  readonly hint?: string;
  readonly options: readonly ChoiceRowOption<Value>[];
  readonly value: Value | null;
  readonly onChange: (value: Value) => void;
  readonly disabled?: boolean;
}

/**
 * One choice of several, as rows: each a mark, a title, and a line under it, the chosen one
 * tinted and ticked. For a choice with more to say than a chip holds (which client to move
 * items to). Arrow keys move the choice, as with any group of radio buttons.
 */
export function ChoiceList<Value extends string>({
  label,
  hideLabel = false,
  hint,
  options,
  value,
  onChange,
  disabled = false,
}: ChoiceListProps<Value>) {
  const name = useId();
  const hintId = `${name}-hint`;
  return (
    <fieldset
      className="ds-choices"
      disabled={disabled}
      aria-describedby={hint === undefined ? undefined : hintId}
    >
      <legend className={hideLabel ? 'ds-visually-hidden' : 'ds-choices-label'}>{label}</legend>
      {hint === undefined ? null : (
        <p className="ds-field-hint" id={hintId}>
          {hint}
        </p>
      )}
      <div className="ds-choice-rows">
        {options.map((option) => (
          <label key={option.value} className="ds-choice ds-choice-row">
            <input
              type="radio"
              className="ds-choice-input"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => {
                onChange(option.value);
              }}
            />
            <span className="ds-choice-row-box">
              {option.leading}
              <span className="ds-choice-row-words">
                <span className="ds-choice-row-title">{option.title}</span>
                {/* The space keeps the two apart when the row is read out. */}
                {option.subtitle === undefined ? null : ' '}
                {option.subtitle === undefined ? null : (
                  <span className="ds-choice-row-subtitle">{option.subtitle}</span>
                )}
              </span>
              <Icon name="check" size={20} className="ds-choice-check" />
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
