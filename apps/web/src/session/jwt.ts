// Reading a token's own claims, for display and timing only. The API verifies tokens; the page
// never decides who may do what from a claim it read here.

function claims(token: string): Record<string, unknown> {
  const payload = token.split('.')[1];
  if (payload === undefined) return {};
  try {
    const base64 = payload.replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The email a token names, if it names one. */
export function tokenEmail(token: string): string | undefined {
  const email = claims(token)['email'];
  return typeof email === 'string' && email !== '' ? email : undefined;
}

/** When a token expires, in milliseconds since the epoch, if it says. */
export function tokenExpiresAt(token: string): number | undefined {
  const exp = claims(token)['exp'];
  return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : undefined;
}
