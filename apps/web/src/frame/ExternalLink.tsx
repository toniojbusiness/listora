import type { ReactNode } from 'react';

/** The address, when it is one a link from data may open: `https:` only. */
export function safeExternalUrl(address: string): string | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  return url.protocol === 'https:' ? url.href : undefined;
}

/**
 * A link that leaves the app, built from data (a listing's address, a research link). It opens
 * only an `https:` address, in a new tab, with nothing of this page passed along: no opener, no
 * referrer. An address that is anything else (`javascript:`, `data:`, plain `http:`) is drawn as
 * its words, not as a link. The lint rules refuse a bare `<a target>` everywhere else.
 */
export function ExternalLink({
  href,
  children,
  className,
}: {
  readonly href: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const safe = safeExternalUrl(href);
  if (safe === undefined) return <span className={className}>{children}</span>;
  return (
    // The one place a link opens a new tab: the address was checked just above.
    // eslint-disable-next-line no-restricted-syntax
    <a href={safe} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}
