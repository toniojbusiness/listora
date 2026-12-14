import { useState, type SubmitEvent } from 'react';
import { useNavigate } from 'react-router';

import { problemWords } from '../../api/problem.ts';
import {
  Banner,
  Button,
  ButtonLink,
  Card,
  ErrorState,
  Icon,
  List,
  ListRow,
  LoadingState,
  Page,
  Section,
  StatusBadge,
  TextArea,
  toast,
} from '../../design/index.ts';
import {
  canSaveLayout,
  chosenLayout,
  LAYOUT_EXPLAINED,
  layoutLength,
  MAX_LAYOUT_LENGTH,
} from './listing-layout.ts';
import { useDescriptionStyle, useSaveDescriptionStyle, type DescriptionStyle } from './queries.ts';
import './settings.css';

const SETTINGS = { to: '/settings', label: 'Settings' } as const;

function LayoutForm({ style }: { readonly style: DescriptionStyle }) {
  const navigate = useNavigate();
  const save = useSaveDescriptionStyle();
  const [draft, setDraft] = useState(style.depop);
  const chosen = chosenLayout(style, draft);
  const length = layoutLength(draft);
  const tooLong = length > MAX_LAYOUT_LENGTH;

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!canSaveLayout(style, draft) || save.isPending) return;
    save.mutate(draft.trim(), {
      onSuccess: () => {
        toast('Listing layout saved');
        void navigate(SETTINGS.to);
      },
    });
  };

  return (
    <form className="settings-form" onSubmit={submit} noValidate>
      <p className="ds-type-subheadline ds-text-secondary">{LAYOUT_EXPLAINED}</p>
      {style.layouts.length === 0 ? null : (
        <Section title="Start from" detail="Pick a layout, then make it yours below.">
          <Card>
            <List label="Layouts to start from">
              {style.layouts.map((layout) => (
                <ListRow
                  key={layout.id}
                  title={layout.name}
                  subtitle={layout.summary}
                  trailing={
                    chosen?.id === layout.id ? (
                      <Icon name="check" label="Chosen" />
                    ) : (
                      <Button
                        variant="tertiary"
                        size="compact"
                        disabled={save.isPending}
                        onClick={() => {
                          setDraft(layout.depop);
                          save.reset();
                        }}
                      >
                        {/* The visible word starts the button's name, and the layout ends it. */}
                        Use <span className="ds-visually-hidden">{layout.name}</span>
                      </Button>
                    )
                  }
                />
              ))}
            </List>
          </Card>
          {chosen === undefined ? (
            <StatusBadge status={{ tone: 'neutral', label: 'Your own words' }} />
          ) : null}
        </Section>
      )}
      <Card padding="lg">
        <TextArea
          label="Instructions"
          hint={`${String(length)} of ${String(MAX_LAYOUT_LENGTH)} characters`}
          error={
            tooLong
              ? `${String(length)} of ${String(MAX_LAYOUT_LENGTH)} characters. Shorten it to save.`
              : undefined
          }
          name="depop"
          rows={16}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
        />
      </Card>
      {save.isError ? (
        <Banner tone="danger" title="Your layout wasn't saved">
          {problemWords(save.error).message}
        </Banner>
      ) : null}
      <div className="settings-form-actions">
        <Button
          type="submit"
          variant="primary"
          disabled={!canSaveLayout(style, draft)}
          loading={save.isPending}
        >
          Save
        </Button>
        <ButtonLink to={SETTINGS.to} variant="tertiary">
          Cancel
        </ButtonLink>
      </div>
    </form>
  );
}

/**
 * The listing layout: how the item analysis writes her listings, as instructions in her own
 * words. Long text, which is easier at a keyboard than on the iPad.
 */
export function ListingLayoutPage() {
  const style = useDescriptionStyle();
  return (
    <Page title="Listing layout" width="readable" back={SETTINGS}>
      {style.isPending ? (
        <LoadingState label="Loading your layout" shape="rows" count={3} />
      ) : style.isError ? (
        <ErrorState
          problem={style.error}
          onRetry={() => {
            void style.refetch();
          }}
        />
      ) : (
        <LayoutForm style={style.data} />
      )}
    </Page>
  );
}
