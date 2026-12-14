// One item's code, as she gives it: the client's next code, or the code she already wrote
// down, typed by hand (the iPad's ItemCodeModel and ItemCodeField). A typed code is read the
// one way (`jr 44` is JR044) and must be in the client's letters; a code another item has is
// refused by the server, and its warning shows under the field.
import { useState } from 'react';

import { ApiProblem, problemWords } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { Banner, Button, Row, Stack, TextField } from '../../design/index.ts';
import { setItemCode, useChanged } from './api.ts';
import type { Client, ItemSummary } from './items.ts';
import { checkTypedCode, messageOf, valueOf } from './rules.ts';

interface Failure {
  /** The text the failure is about; typing something else clears it. */
  readonly text: string;
  readonly message: string;
  /** The server's word that another item has the code. */
  readonly isClash: boolean;
}

export function ItemCodeField({
  item,
  client,
  onSaved,
}: {
  readonly item: ItemSummary;
  /** The client whose item it is, as they are now: their letters, and their next code. */
  readonly client: Client;
  /** The server has the item's new code. */
  readonly onSaved: (code: string) => void;
}) {
  const api = useApi();
  const changed = useChanged();
  const [text, setText] = useState(item.clientCode ?? '');
  const [saving, setSaving] = useState<'typed' | 'next' | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);

  const typed = checkTypedCode(text, client.codeLetters);
  const code = valueOf(typed);
  const current = failure?.text === text ? failure : undefined;
  const clash = current?.isClash === true ? current.message : undefined;
  // In the danger color: why this text could not be saved just now, or what is wrong with it.
  const error =
    current !== undefined
      ? current.isClash
        ? undefined
        : current.message
      : text.trim() === ''
        ? undefined
        : messageOf(typed);
  // Otherwise: how the code will be stored, when that differs from what was typed.
  const hint =
    code !== undefined && code !== text && code !== item.clientCode
      ? `Saves as ${code}.`
      : undefined;
  const canSave = code !== undefined && code !== item.clientCode && saving === undefined;
  // Only an item without a code can take the next one: an item that has one keeps it.
  const canTakeNext = item.clientCode === undefined;

  const send = async (sent: string | undefined, kind: 'typed' | 'next'): Promise<void> => {
    setSaving(kind);
    setFailure(undefined);
    try {
      const saved = await setItemCode(api, item.id, sent);
      setText(saved);
      onSaved(saved);
      await changed();
    } catch (problem) {
      setFailure({
        text,
        message: problemWords(problem).message,
        isClash: problem instanceof ApiProblem && problem.code === 'already_exists',
      });
    } finally {
      setSaving(undefined);
    }
  };
  const save = (): void => {
    if (canSave) void send(code, 'typed');
  };

  return (
    <Stack gap="sm">
      <TextField
        label="Code"
        name={`code-${item.id}`}
        value={text}
        placeholder={client.nextCode}
        hint={hint}
        error={error}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            save();
          }
        }}
      />
      {clash === undefined ? null : (
        <Banner tone="warning" title="That code is taken">
          {clash}
        </Banner>
      )}
      <Row>
        <Button variant="primary" disabled={!canSave} loading={saving === 'typed'} onClick={save}>
          Save code
        </Button>
        {canTakeNext ? (
          <Button
            disabled={saving !== undefined}
            loading={saving === 'next'}
            onClick={() => {
              void send(undefined, 'next');
            }}
          >
            Use next code
          </Button>
        ) : null}
      </Row>
    </Stack>
  );
}
