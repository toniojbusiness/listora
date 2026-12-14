// The headers every file of the web app is served with (docs/features/web.md, "The page's
// headers"). The deployed site sets them at CloudFront; the local preview server sets the same
// ones from here, so the app's own tests run under the policy it ships with.

export interface SiteAddresses {
  /** The API's origin. */
  readonly apiBaseUrl: string;
  /** The photo host's origin. */
  readonly photoBaseUrl: string;
  /** The user pool's region; undefined when the site signs in through the dev API only. */
  readonly cognitoRegion: string | undefined;
}

function originOf(address: string): string {
  return new URL(address).origin;
}

/**
 * The content security policy. Nothing is allowed unless named: scripts, styles, and fonts are
 * the site's own files; pictures are the site's and the photo host's; and the page may talk only
 * to its own site (for `config.json`), the API, the sign-in service, and the photo host. That
 * last list is also what keeps a script that should not be there from sending a token anywhere.
 * No inline script or style, no `eval`, no frame, no form posted anywhere, and text can only
 * become markup through a Trusted Type, of which the app makes none. `https` is whether the
 * site itself is served over https, which only a deployed one is.
 */
export function contentSecurityPolicy(site: SiteAddresses, https: boolean): string {
  const api = originOf(site.apiBaseUrl);
  const photos = originOf(site.photoBaseUrl);
  const connect = new Set(["'self'", api]);
  if (site.cognitoRegion !== undefined) {
    connect.add(`https://cognito-idp.${site.cognitoRegion}.amazonaws.com`);
  }
  connect.add(photos);
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    `img-src 'self' blob: ${photos}`,
    `connect-src ${[...connect].join(' ')}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "require-trusted-types-for 'script'",
    // On this computer the site is plain http, and this directive would rewrite its own files'
    // addresses to https.
    ...(https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

/** Every header of the site's files. `Strict-Transport-Security` only where the site is https. */
export function securityHeaders(site: SiteAddresses, https: boolean): Record<string, string> {
  return {
    'Content-Security-Policy': contentSecurityPolicy(site, https),
    ...(https ? { 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains' } : {}),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
}
