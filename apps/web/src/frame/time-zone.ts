/**
 * The seller's time zone as this computer keeps it (`America/New_York`). The server reads her
 * calendar day in it, so a "today", a due date, or the days left are hers and not the server's;
 * a screen only passes it on (`params: { query: { timeZone: sellerTimeZone() } }`) and never
 * counts a day itself.
 */
export function sellerTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}
