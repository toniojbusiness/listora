import { useState, type SubmitEvent } from 'react';
import { useNavigate } from 'react-router';

import { ApiProblem, problemWords } from '../../api/problem.ts';
import { useSessionState } from '../../app-context.tsx';
import {
  Banner,
  Button,
  ButtonLink,
  Card,
  ErrorState,
  LoadingState,
  Page,
  TextField,
  toast,
} from '../../design/index.ts';
import { profileChanged, profileReplace } from './profile.ts';
import { useProfile, useSaveProfile, type Profile } from './queries.ts';
import './settings.css';

const SETTINGS = { to: '/settings', label: 'Settings' } as const;

/** The API's words about one field of the body, when it named that field. */
function fieldProblem(problem: unknown, field: string): string | undefined {
  if (!(problem instanceof ApiProblem)) return undefined;
  return problem.fieldErrors.find((error) => error.field === field)?.message;
}

function ProfileForm({
  profile,
  signedInEmail,
}: {
  readonly profile: Profile;
  readonly signedInEmail: string;
}) {
  const navigate = useNavigate();
  const save = useSaveProfile();
  const [name, setName] = useState(profile.displayName ?? '');
  const [businessName, setBusinessName] = useState(profile.businessName ?? '');
  const changed = profileChanged(profile, name, businessName);
  const email = profile.email ?? (signedInEmail === '' ? undefined : signedInEmail);

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!changed || save.isPending) return;
    save.mutate(profileReplace(name, businessName), {
      onSuccess: () => {
        toast('Profile saved');
        void navigate(SETTINGS.to);
      },
    });
  };

  return (
    <Card padding="lg">
      <form className="settings-form" onSubmit={submit} noValidate>
        <TextField
          label="Your name"
          hint="How Listora greets you."
          error={fieldProblem(save.error, 'displayName')}
          name="displayName"
          autoComplete="name"
          maxLength={200}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <TextField
          label="Business name"
          hint="The shop or brand you sell as."
          error={fieldProblem(save.error, 'businessName')}
          name="businessName"
          autoComplete="organization"
          maxLength={200}
          value={businessName}
          onChange={(event) => {
            setBusinessName(event.target.value);
          }}
        />
        <div className="settings-email">
          <span className="ds-type-emphasis">Email</span>
          <span className="ds-type-body ds-text-secondary">{email ?? 'No email'}</span>
          <span className="ds-type-footnote ds-text-secondary">You sign in with this email.</span>
        </div>
        {save.isError ? (
          <Banner tone="danger" title="Your profile wasn't saved">
            {problemWords(save.error).message}
          </Banner>
        ) : null}
        <div className="settings-form-actions">
          <Button type="submit" variant="primary" disabled={!changed} loading={save.isPending}>
            Save
          </Button>
          <ButtonLink to={SETTINGS.to} variant="tertiary">
            Cancel
          </ButtonLink>
        </div>
      </form>
    </Card>
  );
}

/** Her name and the business she sells as. The email is the sign-in's and cannot change here. */
export function ProfilePage() {
  const profile = useProfile();
  const state = useSessionState();
  return (
    <Page title="Profile" width="readable" back={SETTINGS}>
      {profile.isPending ? (
        <LoadingState label="Loading your profile" shape="rows" count={2} />
      ) : profile.isError ? (
        <ErrorState
          problem={profile.error}
          onRetry={() => {
            void profile.refetch();
          }}
        />
      ) : (
        <ProfileForm
          profile={profile.data}
          signedInEmail={state.status === 'signed_in' ? state.email : ''}
        />
      )}
    </Page>
  );
}
