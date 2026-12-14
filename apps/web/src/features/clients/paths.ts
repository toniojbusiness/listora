// The addresses of the clients' screens. The side list's client rows go to `/clients/<id>`
// (frame/Shell.tsx); the three views that are no one client's have names no id can be.
export const EVERYONE_PATH = '/clients/everyone';
export const MY_OWN_PATH = '/clients/my-own';
export const TO_SORT_PATH = '/clients/to-sort';

export function clientPath(clientId: string): string {
  return `/clients/${encodeURIComponent(clientId)}`;
}

export function clientCodesPath(clientId: string): string {
  return `${clientPath(clientId)}/codes`;
}
