// Adding a client, or editing one: the name, the letters their codes start with, their color,
// when they want updates, how to reach them, and how they are paid (the iPad's ClientEditorView
// and ClientEditorModel). The letters are suggested from the name until she types her own, and
// letters another client has are warned about as they are typed. Editing a client also has its
// next code: the code its codes go on from, which she can set herself or leave to follow the
// highest code on its items (docs/features/clients.md, "A next code the seller set"). Nothing
// is saved until Save.
import { useEffect, useRef, useState } from 'react';

import { newIdempotencyKey, TYPED_REMOVAL } from '../../api/client.ts';
import { ApiProblem, problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  Button,
  ChoiceChips,
  CLIENT_COLORS,
  ClientColorPicker,
  RemovalDialog,
  Dialog,
  Section,
  Stack,
  suggestedClientColor,
  TextField,
  type ClientColorName,
} from '../../design/index.ts';
import { useChanged, useDirectory } from './api.ts';
import { clientLabel, colorOf, type Client } from './items.ts';
import {
  checkEmail,
  checkLetters,
  checkName,
  checkNextCode,
  checkPayout,
  checkPhone,
  countOf,
  formatCode,
  messageOf,
  typedLetters,
  valueOf,
  type ClientPayoutMethod,
} from './rules.ts';

import './clients.css';

type Cadence = 'weekly' | 'before_payday';

const CADENCES: readonly { readonly value: Cadence; readonly label: string }[] = [
  { value: 'weekly', label: 'Every week' },
  { value: 'before_payday', label: 'Before payday' },
];

/** When the client wants updates, in the words a client's page shows. */
export function cadenceTitle(cadence: string): string {
  return CADENCES.find((choice) => choice.value === cadence)?.label ?? cadence;
}

/** A client's details as she saves them, each already checked and stored one way. */
interface ClientDetails {
  readonly name: string;
  readonly codeLetters: string;
  readonly color: ClientColorName;
  readonly phone?: string;
  readonly email?: string;
  readonly updateCadence: Cadence;
  readonly payoutMethod?: ClientPayoutMethod;
}

/**
 * The color a new client starts with: the shade the fewest clients have, as the server would
 * pick, the first of the suggestion order among equals.
 */
export function leastUsedColor(clients: readonly Client[]): ClientColorName {
  const used = new Map<ClientColorName, number>();
  for (const client of clients) {
    const color = colorOf(client);
    used.set(color, (used.get(color) ?? 0) + 1);
  }
  // The suggestion order is the order new clients are offered colors in, client 1 first.
  const order = CLIENT_COLORS.map((_, index) => suggestedClientColor(index + 1));
  return order.reduce((best, color) =>
    (used.get(color) ?? 0) < (used.get(best) ?? 0) ? color : best,
  );
}

const SUGGESTION_PAUSE_MS = 400;

export function ClientEditor({
  open,
  client: editing,
  onClose,
  onDeleted,
}: {
  readonly open: boolean;
  /** The client being edited; undefined while adding one. */
  readonly client: Client | undefined;
  readonly onClose: () => void;
  /** The client is gone: the page that showed them has nothing to show. */
  readonly onDeleted?: () => void;
}) {
  const api = useApi();
  const changed = useChanged();
  const directory = useDirectory();
  const isNew = editing === undefined;

  const [name, setName] = useState(editing?.name ?? '');
  const [letters, setLetters] = useState(editing?.codeLetters ?? '');
  const [color, setColor] = useState<ClientColorName>(() =>
    editing === undefined ? leastUsedColor(directory.clients) : colorOf(editing),
  );
  const [cadence, setCadence] = useState<Cadence>(
    editing?.updateCadence === 'weekly' ? 'weekly' : 'before_payday',
  );
  const [phone, setPhone] = useState(editing?.phone ?? '');
  const [email, setEmail] = useState(editing?.email ?? '');
  const [payoutLabel, setPayoutLabel] = useState(editing?.payoutMethod?.label ?? '');
  const [payoutHandle, setPayoutHandle] = useState(editing?.payoutMethod?.handle ?? '');
  /** The code she set the next code to, as typed; empty while it follows the items. */
  const [nextCode, setNextCode] = useState(editing?.nextCodeSet ?? '');

  /** She typed letters of her own, so the name no longer changes them. */
  const [lettersAreTyped, setLettersAreTyped] = useState(false);
  /** The letters the server offered for the name, while adding a client. */
  const [suggestion, setSuggestion] = useState<
    { readonly initials?: string; readonly letters: string } | undefined
  >(undefined);
  /** A save was tried, so what is wrong shows under each field. */
  const [showsErrors, setShowsErrors] = useState(false);
  /** The server's word that the letters are taken, for the letters it was said about. */
  const [refused, setRefused] = useState<
    { readonly letters: string; readonly message: string } | undefined
  >(undefined);
  const [failure, setFailure] = useState<
    { readonly title: string; readonly message: string } | undefined
  >(undefined);
  const [busy, setBusy] = useState<'saving' | 'deleting' | undefined>(undefined);
  const [confirmsDelete, setConfirmsDelete] = useState(false);
  /** The key of the create being tried, kept for a retry of the same details. */
  const createAttempt = useRef<{ readonly details: string; readonly key: string } | undefined>(
    undefined,
  );

  // The letters follow the name once she pauses, until she types her own.
  const askedName = valueOf(checkName(name));
  useEffect(() => {
    if (!open || !isNew || lettersAreTyped || askedName === undefined) return undefined;
    let stale = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const offered = unwrap(
            await api.GET('/v1/client-code-letters', { params: { query: { name: askedName } } }),
          );
          // The name moved on, or she typed letters, while the answer was on its way.
          if (stale) return;
          setSuggestion(offered);
          setLetters(offered.letters);
        } catch {
          // No answer changes nothing: she types the letters.
        }
      })();
    }, SUGGESTION_PAUSE_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [api, open, isNew, lettersAreTyped, askedName]);

  const nameCheck = checkName(name);
  const lettersCheck = checkLetters(letters);
  const phoneCheck = checkPhone(phone);
  const emailCheck = checkEmail(email);
  const payoutCheck = checkPayout(payoutLabel, payoutHandle);
  const typed = valueOf(lettersCheck);

  /** The other client who has these letters, if any. */
  const sameLetters =
    typed === undefined
      ? undefined
      : directory.clients.find(
          (other) => other.id !== editing?.id && other.codeLetters.toUpperCase() === typed,
        );
  // The warning under the letters field: it shows as they are typed, and again if the server
  // says so at Save (a client added on the iPad meanwhile).
  const lettersClash =
    sameLetters !== undefined
      ? `${clientLabel(sameLetters)} already has the letters ${sameLetters.codeLetters}. Add a letter to tell them apart.`
      : refused !== undefined && refused.letters === typed
        ? refused.message
        : undefined;

  const lettersHint = ((): string => {
    if (editing !== undefined && typed !== undefined && typed !== editing.codeLetters) {
      if (editing.itemCount > 0)
        return `Codes already on items stay. New ones start with ${typed}.`;
    }
    if (
      isNew &&
      suggestion?.initials !== undefined &&
      suggestion.initials !== suggestion.letters &&
      typed === suggestion.letters
    ) {
      return `Another client has ${suggestion.initials}, so ${suggestion.letters} is suggested. Codes will read ${formatCode(suggestion.letters, 1)}.`;
    }
    if (typed !== undefined) {
      return `Codes will read ${formatCode(typed, 1)}, ${formatCode(typed, 2)}, and so on.`;
    }
    return '2 to 4 letters, usually the initials.';
  })();

  // The next code is checked in the letters as they will be saved.
  const nextCodeCheck = checkNextCode(nextCode, typed ?? editing?.codeLetters ?? '');
  const nextCodeTyped = valueOf(nextCodeCheck);
  /** True when Save has a next code to set or to take away. */
  const nextCodeChanged =
    editing !== undefined && (!nextCodeCheck.ok || nextCodeTyped !== editing.nextCodeSet);
  const nextCodeHint = ((): string | undefined => {
    if (editing === undefined) return undefined;
    if (nextCodeTyped === undefined) {
      const follows =
        editing.nextCodeSet === undefined
          ? `The next item takes ${editing.nextCode}.`
          : 'The next code will follow the highest code on their items again.';
      return `${editing.nextCodeSet === undefined ? (editing.nextCodeNote ?? follows) : follows} Type a code to go on from it instead.`;
    }
    if (nextCodeTyped === editing.nextCodeSet) {
      return `${editing.nextCodeNote ?? `The next item takes ${editing.nextCode}.`} Clear this to follow the highest code on their items again.`;
    }
    return `The next item takes ${nextCodeTyped}, or the first code after it that is not in use.`;
  })();

  /** The details as they would be saved with these letters; undefined while a field is wrong. */
  const detailsWith = (codeLetters: string): ClientDetails | undefined => {
    if (!nameCheck.ok || !phoneCheck.ok || !emailCheck.ok || !payoutCheck.ok) return undefined;
    return {
      name: nameCheck.value,
      codeLetters,
      color,
      updateCadence: cadence,
      ...(phoneCheck.value === undefined ? {} : { phone: phoneCheck.value }),
      ...(emailCheck.value === undefined ? {} : { email: emailCheck.value }),
      ...(payoutCheck.value === undefined ? {} : { payoutMethod: payoutCheck.value }),
    };
  };

  /** The details as they would be saved; undefined while something is wrong or letters clash. */
  const details =
    lettersCheck.ok && sameLetters === undefined ? detailsWith(lettersCheck.value) : undefined;

  /**
   * Save was pressed before the letters offered for the name arrived (she typed the name and
   * went straight to Save): the letters field is still empty, and nothing else is wrong.
   */
  const lettersOnTheirWay =
    isNew && !lettersAreTyped && letters === '' && askedName !== undefined && details === undefined;

  /** True when the fields differ from the client as saved; always while adding one. */
  const differs = (saved: Client, now: ClientDetails): boolean =>
    now.name !== saved.name ||
    now.codeLetters !== saved.codeLetters ||
    now.color !== saved.color ||
    now.updateCadence !== saved.updateCadence ||
    now.phone !== saved.phone ||
    now.email !== saved.email ||
    now.payoutMethod?.label !== saved.payoutMethod?.label ||
    now.payoutMethod?.handle !== saved.payoutMethod?.handle;
  const detailsChanged =
    editing === undefined || details === undefined || differs(editing, details);
  const hasChanges = detailsChanged || nextCodeChanged;

  const title = editing === undefined ? 'New client' : clientLabel(editing);

  /** One key per set of details: a retry of the same create is the same request. */
  const createKey = (sent: ClientDetails): string => {
    const wanted = JSON.stringify(sent);
    if (createAttempt.current?.details === wanted) return createAttempt.current.key;
    const key = newIdempotencyKey();
    createAttempt.current = { details: wanted, key };
    return key;
  };

  const save = async (): Promise<void> => {
    setShowsErrors(true);
    setFailure(undefined);
    if (busy !== undefined) return;
    let sent = details;
    if (lettersOnTheirWay) {
      // Her press is not lost: the letters are asked for now, and the client is saved with them.
      setBusy('saving');
      try {
        const offered = unwrap(
          await api.GET('/v1/client-code-letters', { params: { query: { name: askedName } } }),
        );
        setSuggestion(offered);
        setLetters(offered.letters);
        sent = detailsWith(offered.letters);
      } catch {
        // No letters came: the field says to type them.
      }
    }
    if (!hasChanges || sent === undefined || !nextCodeCheck.ok) {
      setBusy(undefined);
      return;
    }
    setBusy('saving');
    try {
      if (editing === undefined) {
        unwrap(
          await api.POST('/v1/clients', {
            params: { header: { 'Idempotency-Key': createKey(sent) } },
            body: sent,
          }),
        );
      } else {
        if (detailsChanged) {
          unwrap(
            await api.PUT('/v1/clients/{clientId}', {
              params: { path: { clientId: editing.id } },
              body: sent,
            }),
          );
        }
        // The next code is its own call: saving the details never changes it.
        if (nextCodeChanged) {
          unwrap(
            await api.PUT('/v1/clients/{clientId}/next-code', {
              params: { path: { clientId: editing.id } },
              body: nextCodeCheck.value === undefined ? {} : { code: nextCodeCheck.value },
            }),
          );
        }
      }
      await changed();
      setBusy(undefined);
      onClose();
    } catch (problem) {
      const { message } = problemWords(problem);
      if (problem instanceof ApiProblem && problem.code === 'already_exists') {
        setRefused({ letters: sent.codeLetters, message });
      } else {
        setFailure({ title: "Couldn't save", message });
      }
      setBusy(undefined);
    }
  };

  // Only a client with no items goes.
  const deleteBlocked =
    editing !== undefined && editing.itemCount > 0
      ? `${clientLabel(editing)} still has ${countOf(editing.itemCount, 'item')}. Move them to another client or to My own first.`
      : undefined;

  const remove = async (): Promise<void> => {
    if (editing === undefined || deleteBlocked !== undefined || busy !== undefined) return;
    setBusy('deleting');
    setFailure(undefined);
    try {
      unwrap(
        await api.DELETE('/v1/clients/{clientId}', {
          params: { path: { clientId: editing.id } },
          // The word she typed in the question: the API deletes a client only with it.
          headers: TYPED_REMOVAL,
        }),
      );
      setConfirmsDelete(false);
      onDeleted?.();
      await changed();
      setBusy(undefined);
      onClose();
    } catch (problem) {
      setFailure({ title: "Couldn't delete", message: problemWords(problem).message });
      setConfirmsDelete(false);
      setBusy(undefined);
    }
  };

  const shown = (message: string | undefined): string | undefined =>
    showsErrors ? message : undefined;

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title={title}
        size="large"
        busy={busy !== undefined}
        actions={
          <>
            <Button variant="tertiary" onClick={onClose} disabled={busy !== undefined}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!hasChanges || busy === 'deleting'}
              loading={busy === 'saving'}
              onClick={() => {
                void save();
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <Stack gap="lg">
          {failure === undefined ? null : (
            <Banner tone="danger" title={failure.title}>
              {failure.message}
            </Banner>
          )}
          <Stack gap="md">
            <TextField
              label="Name"
              name="client-name"
              value={name}
              placeholder="First and last name"
              error={shown(messageOf(nameCheck))}
              autoComplete="off"
              autoCapitalize="words"
              spellCheck={false}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            <TextField
              label="Code letters"
              name="client-letters"
              value={letters}
              placeholder="JR"
              hint={lettersHint}
              error={shown(messageOf(lettersCheck))}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              onChange={(event) => {
                setLetters(typedLetters(event.target.value));
                setLettersAreTyped(true);
              }}
            />
            {lettersClash === undefined ? null : (
              <Banner tone="warning" title="Those letters are taken">
                {lettersClash}
              </Banner>
            )}
            {editing === undefined ? null : (
              <TextField
                label="Next code"
                name="client-next-code"
                value={nextCode}
                placeholder={editing.nextCode}
                hint={nextCodeHint}
                error={shown(messageOf(nextCodeCheck))}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                onChange={(event) => {
                  setNextCode(event.target.value);
                }}
              />
            )}
          </Stack>
          <ClientColorPicker
            label="Color"
            hint="Marks this client's items everywhere. You can change it any time."
            value={color}
            onChange={setColor}
          />
          <ChoiceChips
            label="Updates"
            hint="When they want to hear how their items are doing."
            options={CADENCES}
            value={cadence}
            onChange={setCadence}
          />
          <Stack gap="md">
            <TextField
              label="Phone"
              name="client-phone"
              type="tel"
              value={phone}
              placeholder="Optional"
              error={shown(messageOf(phoneCheck))}
              autoComplete="off"
              onChange={(event) => {
                setPhone(event.target.value);
              }}
            />
            <TextField
              label="Email"
              name="client-email"
              type="email"
              value={email}
              placeholder="Optional"
              error={shown(messageOf(emailCheck))}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
          </Stack>
          <Stack gap="md">
            <TextField
              label="Paid by"
              name="client-payout-label"
              value={payoutLabel}
              placeholder="Venmo, Zelle, Cash"
              error={shown(messageOf(payoutCheck))}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setPayoutLabel(event.target.value);
              }}
            />
            <TextField
              label="Their name there"
              name="client-payout-handle"
              value={payoutHandle}
              placeholder="Optional"
              hint="A note for you, since you pay by hand. Never an account or card number."
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                setPayoutHandle(event.target.value);
              }}
            />
          </Stack>
          {editing === undefined ? null : (
            <Section title="Delete">
              {deleteBlocked !== undefined ? (
                <p className="clients-text ds-type-footnote ds-text-secondary">{deleteBlocked}</p>
              ) : (
                <Stack gap="xs">
                  <p className="clients-text ds-type-footnote ds-text-secondary">
                    Their number is never given to another client.
                  </p>
                  <div>
                    <Button
                      variant="destructiveText"
                      disabled={busy !== undefined}
                      onClick={() => {
                        setConfirmsDelete(true);
                      }}
                    >
                      Delete client
                    </Button>
                  </div>
                </Stack>
              )}
            </Section>
          )}
        </Stack>
      </Dialog>
      <RemovalDialog
        open={open && confirmsDelete}
        title={`Delete ${title}?`}
        message={`${title} has no items, so no item changes. Their details and their pickups leave Listora for good, and their number is never given to another client. Nothing changes on your shops.`}
        confirmLabel="Delete client"
        keepLabel="Keep the client"
        busy={busy === 'deleting'}
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => {
          setConfirmsDelete(false);
        }}
      />
    </>
  );
}
