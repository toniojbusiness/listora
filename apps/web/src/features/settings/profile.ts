// The profile's words, as the iPad's `ProfileModel` reads them.
import type { Profile, ProfileReplace } from './queries.ts';

/** What was typed, trimmed; undefined when nothing is left, which clears the name. */
export function trimmedName(text: string): string | undefined {
  const value = text.trim();
  return value === '' ? undefined : value;
}

/** The body that saves both names: one left empty is left out, and so cleared. */
export function profileReplace(name: string, businessName: string): ProfileReplace {
  const displayName = trimmedName(name);
  const business = trimmedName(businessName);
  return {
    ...(displayName === undefined ? {} : { displayName }),
    ...(business === undefined ? {} : { businessName: business }),
  };
}

/** Whether what is typed differs from what is saved. */
export function profileChanged(profile: Profile, name: string, businessName: string): boolean {
  return (
    trimmedName(name) !== profile.displayName || trimmedName(businessName) !== profile.businessName
  );
}

/** The name Settings leads with: hers, else the business's, else an invitation to add one. */
export function profileTitle(profile: Profile): string {
  return profile.displayName ?? profile.businessName ?? 'Add your name';
}

