// The addresses of the clients' screens, as every web piece links to them. The side list's
// client rows go to `/clients/<id>`; the two views under `/clients` that are no one client's
// have names no id can be.
export const EVERYONE_PATH = '/clients';
export const MY_OWN_PATH = '/clients/my-own';
export const TO_SORT_PATH = '/clients/to-sort';

export function clientPath(clientId: string): string {
  return `/clients/${encodeURIComponent(clientId)}`;
}

export function clientCodesPath(clientId: string): string {
  return `${clientPath(clientId)}/codes`;
}
