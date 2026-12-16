# The web app

Listora at a desk: the same shop, sign-in, numbers, and words as the iPad, in a browser. It is a
static single-page app in `apps/web` (`@listora/web`) that talks to the same API. It has no
server of its own.

This file is how the workspace works and the rules every web piece keeps: the frame (sign-in,
the session, the API client, the side list), how a screen feature plugs in, and the checks.

## Where the code lives

```text
apps/web/
  index.html            The one page. No inline script or style (the policy allows none).
  vite.config.ts        The build and the local servers.
  playwright.config.ts  The browser tests' two sites.
  src/                  The app. Runs in a browser: sees the DOM and nothing of Node.
    main.tsx            The entry: reads config.json, builds the session and the API client.
    App.tsx             The sign-in, or the signed-in frame.
    app-context.tsx     `useApi`, `useSession`, `useConfig`; the query cache's rules.
    config/             config.json, checked field by field.
    session/            Sign-in: the two drivers, the session, the idle watch, the tab store.
    api/                The typed API client; an error as words (`ApiProblem`).
    frame/              The side list, the router, the feature contract, the shared states.
    design/             The design language: tokens, CSS, components, icons (one owner).
    features/<name>/    One folder per screen feature; the frame finds them by folder.
    testing/            The test setup, and the whole app over fakes for a component test.
  public/fonts/         The self-hosted font files.
  tools/                What Node runs: the bundle guard, the local site, the test runner.
  e2e/                  Browser tests (Playwright): the frame's, then one file per feature.
  dist/                 The built files (`npm run web:build`); never committed.
```

Stack: React 19, TypeScript, Vite 8, `react-router`, `@tanstack/react-query`, `openapi-fetch`,
plain CSS on the design tokens, `lucide-react` for icons, and `@zip.js/zip.js` for the backup.
No state library, CSS framework, or component kit. The dependency list is fixed here: a piece
that wants another one asks first.

Every dependency of `apps/web` is a `devDependency`, on purpose. The app ships as bundled files,
so nothing needs them at run time, and the server image (`Dockerfile`, `npm ci --omit=dev`)
installs none of them: it copies only the workspace's `package.json`, which `npm ci` needs to
match the lockfile.

Vite is the version Vitest already locks, so the lockfile only gained packages.
`@vitejs/plugin-react` is left out for that reason (it moves a package `rolldown` uses, which
builds the phone runtime); Vite compiles JSX by itself, and a change reloads the page instead of
patching it in place. The React hooks lint plugin is left out for the same reason.

## Commands

| Command             | What it does                                                                     |
| ------------------- | -------------------------------------------------------------------------------- |
| `npm run dev:web`   | The dev server, at `http://127.0.0.1:5173` (`LISTORA_WEB_PORT`)                  |
| `npm run test:web`  | The `web` Vitest project: `apps/web/src/**/*.test.{ts,tsx}` and the tools' tests |
| `npm run web:build` | The production build into `apps/web/dist`, then the bundle guard on it           |
| `npm run e2e:web`   | The browser tests, on Chromium, WebKit, and Firefox, inside the local stack      |

`npm run check` runs the web tests and the build with the rest. Lint, the type check, and the
format check cover `apps/web` like every workspace. The browsers the tests drive are installed
once by `npm run e2e:browsers --workspace @listora/web` (into `.local/playwright`, next to the
browser runner's Chromium; about 800 MB for the three). The script names that folder by its
whole path, so it lands inside the checkout wherever `npm` was started.

Tests sit next to the code, as everywhere. A component test draws on jsdom with Testing Library
(`render`, `screen`, `userEvent`); `src/testing/app.tsx` draws the whole app over a sign-in
service and an API that live in the test. A tool's test starts with
`// @vitest-environment node`.

That API answers at once, so a test that reads what an answer brings without waiting for it
(`getByText` where `findByText` is meant) passes on a fast computer and fails now and then on a
busy CI runner. `LISTORA_WEB_TEST_API_DELAY_MS=150 npm run test:web` holds every answer back
that long and shows each such test; run it when a web test is added or flakes.

## TypeScript

`apps/web/tsconfig.json` points at two projects, so the root `tsc --build` checks both:

- `tsconfig.app.json`: `src/`, without the tests. Its types are the DOM and Vite's client types.
  It has no Node types, so `process` or an import of `node:fs` fails the type check.
- `tsconfig.node.json`: what Node runs (the Vite and Playwright configuration, `tools/`, `e2e/`,
  the tests and `testing/` folders under `src/`). It sees Node and the DOM, and reads the app
  through the first project.

The repository's conventions hold: imports name the real file (`./App.tsx`), type-only imports
use `import type`, and only erasable syntax is used.

## config.json

The built files hold no address and no setting. The app reads `/config.json` from its own site
when it starts (`src/config/config.ts`), and stops with words when the file is missing or wrong:

```json
{
  "apiBaseUrl": "https://api.example.com",
  "photoBaseUrl": "https://photos.example.com",
  "signIn": { "driver": "cognito", "region": "us-east-1", "clientId": "<the web app client>" },
  "idleSignOutMinutes": 30
}
```

- `apiBaseUrl`, `photoBaseUrl`: `https` origins (plain `http` only on `127.0.0.1` or `localhost`).
- `signIn`: the user pool's region and the web's own app client id, which is public (the client
  has no secret). `{ "driver": "dev" }` is accepted only by a build that holds the dev sign-in.
- `idleSignOutMinutes`: 1 to 1440; 30 when left out.

It is the one file a deploy writes next to the built files, from the environment's outputs. It
holds nothing to protect: no secret, no data, nothing per account. Locally the dev and preview
servers answer it from the environment ([Local development](#local-development)).

## Signing in

The same people as the app: the same pool, the same email, the same account. There is no
password and no sign-up page. She types her email, the pool emails a code, she types the code.
The page says "If <email> can sign in to Listora, a code is on its way", so it never tells a
stranger whether an address has an account.

Two drivers sit behind one interface (`SignInDriver`, `src/session/driver.ts`):

- **The pool** (`cognito-driver.ts`), in every deployed environment. Four calls to the user
  pool's public JSON API, straight from the page, as the iPhone app makes them
  (`CognitoSignInClient.swift`): `InitiateAuth` (`USER_AUTH`, `EMAIL_OTP`),
  `RespondToAuthChallenge`, `GetTokensFromRefreshToken`, and `RevokeToken`. The bearer of API
  requests is the ID token. Cognito's own error text is never shown: each exception has
  Listora's words, the same as on the iPhone.
- **The dev driver** (`dev-driver.ts`), locally and in tests: the API's `/dev/auth` endpoints
  ([auth.md](auth.md#signing-in-locally)), signing in as the web client (`client: "web"`). It is
  part of a build only when the build sets `LISTORA_WEB_DEV_SIGN_IN=1`. That switch is its own
  name, never a general "development" one. In every other build the constant is `false`, the
  bundler drops the driver's file, a `config.json` that names the dev driver stops the app, and
  the bundle guard fails a production build that holds `/dev/auth`. `npm run web:build` clears
  the variable, so `dist` never holds it whatever `.env` says.

### Where the tokens live

| What                  | Where                                       | How long                               |
| --------------------- | ------------------------------------------- | -------------------------------------- |
| The bearer (ID) token | The page's memory (`Session`), nowhere else | Until it runs out, or the page reloads |
| The refresh token     | Memory, and the tab's session storage       | Until sign-out, or the tab closes      |
| Everything read       | The query cache, in memory                  | Until sign-out; never between visits   |

Nothing is ever put in local storage, IndexedDB, a cookie, an address, or a log. One file,
`src/session/tab-store.ts`, touches `sessionStorage`; the lint rules refuse it everywhere else.
The API is called with a bearer header, `credentials: 'omit'`, and `cache: 'no-store'`: no
cookie exists for another site to ride on.

**Token lifetimes are settings, not constants.** They are the web app client's, set where the
pool is defined (`infra`): 15 minutes for the ID and access tokens and 12 hours for the refresh
token to start with. The page reads each token's own expiry (`ExpiresIn`) and assumes nothing,
and the idle time is `idleSignOutMinutes` in `config.json`. Changing how long she stays signed
in is a change of those settings, with no change to the app.

**Rotation.** The web client rotates refresh tokens, so each refresh gives a new one and makes
the old one worthless. The session therefore runs one refresh at a time, keeps the new token at
once, and treats a refresh answer with no new refresh token as a failure. A tab that was
duplicated shares one refresh token with its twin: whichever refreshes second is signed out.

**Renewing.** A bearer within a minute of its end is renewed before it is used. A request the
API answers `401` is sent again once with a renewed bearer, body and `Idempotency-Key` included;
a second `401` ends the session. A refresh that gets no answer fails the request and keeps the
session.

**Signing out** (the button, or the idle time) clears the memory, the tab's storage, and every
cached answer at once, then revokes the refresh token at the pool (`RevokeToken`, sent so that
it finishes even if the tab closes). If the pool cannot be reached, the page still signs out
and says the session ends by itself.

**Idle.** After `idleSignOutMinutes` without a key, a click, a scroll, or a touch, the session
signs out and says why. A timer in a background tab runs late and a sleeping computer runs
none, so the time is also checked when the tab is seen or used again and before any token is
handed out: a computer that slept past the idle time gets no token on waking. The last-used time
is kept with the refresh token, so a reload does not start the time again.

**A reload** renews the kept refresh token and shows the page again without asking for a code.
If the pool cannot be reached at that moment, the kept sign-in stays and the page offers to try
again.

### Signed out means nothing runs

`App.tsx` draws the sign-in page in place of everything while nobody is signed in: the router,
and so every screen's code, exists only while someone is. So a deep link opened signed out
shows only the sign-in, asks the API nothing, and keeps its address, and signing in opens the
page that was asked for. After sign-out, Back and Forward show the sign-in on every address.

## The API client

`useApi()` is the typed client (`src/api/client.ts`, `openapi-fetch` over the contract's
`paths`). The web's types are the contract's: `import type { paths, components } from
'@listora/api-contract/types'`. That entry re-exports the generated file and
`IDEMPOTENCY_KEY_HEADER` and nothing else; the package's main entry also reads the contract
document from disk, so a bundler cannot take it, and the lint fence refuses it. A call that does
not match the contract fails the type check.

```ts
const api = useApi();
const clients = useQuery({
  queryKey: ['clients'],
  queryFn: async ({ signal }) => unwrap(await api.GET('/v1/clients', { signal })),
});

const key = newIdempotencyKey(); // once per action; the same key again on a retry
await api.POST('/v1/clients', { body, params: { header: { 'Idempotency-Key': key } } });
```

- `unwrap` gives the data of a call that worked and throws an `ApiProblem` for one that did
  not. `ApiProblem` carries the API's own message (every one is written to be shown), its code,
  `retryable`, `retryAfterSeconds`, `fieldErrors`, and the request id.
- Every POST needs an `Idempotency-Key`; the contract's types refuse a call without one. Make
  it when the action starts (`newIdempotencyKey()`), and send the same key when the same action
  is retried.
- A stale change is `409`: show the API's words and read the item again. There is no live sync;
  a read is asked again when she comes back to the tab.
- The query cache retries a read up to twice, only when the API said the same request can work
  later, and never after "too many requests". A change is never sent twice by itself.
- No connection is an `ApiProblem` with the code `unreachable`. The web has no offline mode:
  nothing is saved or queued.

## How a feature plugs in

A screen feature is a folder, `src/features/<name>/`, with a `feature.ts` (or `feature.tsx`)
that exports `feature: WebFeature` (`src/frame/feature.ts`), and a browser test
`e2e/<name>.spec.ts`. The frame finds every feature by folder at build time
(`import.meta.glob`, `src/frame/features.ts`). No piece edits a route table, the side list,
`src/design`, another feature, `package.json`, or the lockfile.

```ts
// src/features/money/feature.ts
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';
import { MoneySection } from './MoneySection.tsx';

export const feature: WebFeature = {
  name: 'money', // the folder's name
  routes: [
    {
      path: 'money',
      lazy: async () => ({ Component: (await import('./MoneyPage.tsx')).MoneyPage }),
    },
  ],
  nav: [{ label: 'Money', to: '/money', order: NAV_ORDER.money }],
  clientSections: [{ id: 'money', title: 'Money', order: 20, Component: MoneySection }],
  saleSections: [{ id: 'split', title: 'The split', order: 20, Component: SaleSplit }],
  everyoneSections: [{ id: 'money', title: 'Money', order: 20, Component: EveryoneMoney }],
};
```

- **Routes** are drawn inside the signed-in frame, beside the side list. Paths are relative to
  the app's root. One feature may claim the home page with `index: true`; until one does, the
  frame shows a short welcome.
- **Rows of the side list** come in `NAV_ORDER`'s order (`src/frame/nav-order.ts`), which has a
  place for every feature of the first version already, in the iPad sidebar's order. Under them
  the frame lists the clients by number, with their color and code letters (`listClients`;
  `useClients()` shares that one answer). A client's row goes to `/clients/<id>`, which the
  clients feature owns.
- **Rows of the side list**, continued. A row is lit on its own address and on the pages under
  it. A row with `end: true` is lit only on its own address: `{ label: 'Inventory', to:
'/items', order: NAV_ORDER.items, end: true }`. Under the Clients heading the frame draws
  Everyone (`/clients`), each client (`/clients/<id>`), My own (`/clients/my-own`), and To sort
  (`/clients/to-sort`), which is there only while `unsortedItemCount` is above 0, with the
  count. The clients feature owns those four routes.
- **Sections of a client's page** (`clientSections`): the clients feature assembles the page
  from the sections every feature hands over, each drawn with the client:
  `Component: ({ client }) => ...`.
- **Sections of a sale's page** (`saleSections`): the same, for the sales feature's page of one
  sale, each drawn with the sale's id: `saleSections: [{ id: 'split', title: 'The split',
order: 20, Component: ({ saleId }) => ... }]`.
- **Sections of the Everyone page** (`everyoneSections`): the same, for the page of every
  client together, drawn with nothing: `everyoneSections: [{ id: 'money', title: 'Money',
order: 20, Component: () => ... }]`.
- **Reading them.** A screen that assembles a page reads every feature's contribution with
  `useFeatures()` (`src/frame/features.ts`): `const { clientSections } = useFeatures();`. It
  works in any screen inside the signed-in frame, and a screen never calls `discoverFeatures()`
  itself.
- Two features may not claim one route, one side-list address, one section id of a page, or the
  home page, and a feature's `name` must be its folder: the app and its tests fail naming both
  features, instead of one quietly hiding the other.

## States

`src/frame/states.tsx` hands on the states every screen has besides its content, so that a
wait, an empty list, and a failure look and read the same everywhere. They are the design
language's own ([src/design/README.md](../../apps/web/src/design/README.md)), and a screen may
import them from either place:

- `LoadingState`: placeholders shaped like the content to come, never a spinner, with a label
  for a screen reader.
- `EmptyState`: nothing here yet, and what would put something here. A page that is only this
  state passes `heading="h1"`.
- `ErrorState`: the problem in words (`problemWords`), and "Try again" when given `onRetry`.
  "Too many requests" adds how long to wait, from the API's `retryAfterSeconds`. A status
  number, a code, or a stack is never shown.
- `OfflineBanner` (already in the frame): says there is no connection.
- `ExternalLink` (`src/frame/ExternalLink.tsx`): the only way to link out of the app.

The frame itself is drawn with the design language's components: the side list is its
`AppFrame`, the sign-in its fields and buttons. A component missing from `src/design` is asked
for; until it lands a piece keeps a private one in its own folder.

## What the pieces share

- **Design.** `src/design/` holds the tokens as CSS variables named exactly as the design
  system's tokens with `--` in front (`--background`, `--surface`, `--textPrimary`, `--brand`;
  [design.md](design.md)), the components, and the icons. A client color's four tokens are
  `--clientCoralFill`, `--clientCoralOnFill`, `--clientCoralInk`, and `--clientCoralSoft`, and so
  on for each of the ten names. Its entry is `src/design/index.ts`, which imports its own CSS;
  `main.tsx` loads it. Fonts are files in `public/fonts/`, loaded by the design CSS from
  `/fonts/...`; nothing is loaded from another site. A screen imports its components from that
  entry ([src/design/README.md](../../apps/web/src/design/README.md) has a line on each). The
  frame's own CSS (`src/frame/frame.css`) only places the design's components, uses only these
  variables, and repeats no value of the palette.
- **Words and math are the server's.** The web draws what the API sends: no arithmetic on money
  and no counting of days in the browser. A missing field or sentence is a finding for the
  server, not something to work around.
- **Her time zone.** Where the API needs the seller's calendar day (a pickup's days left,
  "today"), a screen passes `sellerTimeZone()` (`src/frame/time-zone.ts`), the computer's own
  zone by name, and the server does the counting.
- **A link to one part of a page.** A section's id is its anchor: `/clients/<id>#pickups` is
  the Pickups section of a client's page. A screen draws after it has read, so the browser's
  own jump finds nothing; the screen calls `useAnchorInView(ready)` (`src/frame/anchor.ts`)
  once its parts are there, and the part is kept in view while what stands above it still
  arrives, until she scrolls, clicks, or presses a key.
- **Pictures are files.** A picture a screen imports is built as a file of the site, however
  small (`build.assetsInlineLimit: 0`): inlined as a `data:` address it would be refused by the
  page's policy. The site's icon is `favicon.ico`, `favicon.svg`, and `apple-touch-icon.png` in
  `public/`, linked from `index.html`.

## Rules every web piece keeps

These are requirements. Each has a check, named here.

| Rule                                                                                                                   | Check                                                              |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Of the workspace, `apps/web/src` imports only `@listora/api-contract/types`, and nothing of Node                       | ESLint `no-restricted-imports`; the app project has no Node types  |
| No text becomes markup or code: no `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `eval`, `new Function`         | ESLint `no-restricted-syntax`, `no-eval`, `no-new-func`            |
| A link built from data opens only `https:`, in a new tab, with `rel="noopener noreferrer"`                             | `ExternalLink`; a bare `<a target>` is refused by ESLint           |
| Nothing is kept between visits: no `localStorage`, `indexedDB`, `caches`, cookie, or service worker                    | ESLint `no-restricted-globals`, `no-restricted-properties`         |
| `sessionStorage` is used by one file, `src/session/tab-store.ts`                                                       | The same rules, lifted for that file only                          |
| `console` is not used                                                                                                  | ESLint `no-console`, as everywhere                                 |
| The dev and preview servers listen on `127.0.0.1` only, on the one port named                                          | `vite.config.ts`: `host`, `strictPort`                             |
| No source maps are built                                                                                               | `vite.config.ts`; the bundle guard                                 |
| The built files hold no Node import, dev sign-in, database address, key, phone runtime, data file, or foreign resource | `apps/web/tools/bundle-guard.ts`, run by every `npm run web:build` |
| Nothing is loaded from anyone else at run time: no analytics, error reporting, or embed                                | The content security policy; the bundle guard                      |

### The page's headers

The deployed site sets these on every file. `tools/security-headers.ts` writes the same ones
for the local preview server, so the app's own browser tests run under the policy it ships
with:

```text
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self';
  font-src 'self'; img-src 'self' blob: <photo host>;
  connect-src 'self' <API> https://cognito-idp.<region>.amazonaws.com <photo host>;
  worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none';
  frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script';
  upgrade-insecure-requests
Strict-Transport-Security: max-age=63072000; includeSubDomains
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cross-Origin-Opener-Policy: same-origin
X-Frame-Options: DENY
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
```

`connect-src` needs `'self'`: the page reads `config.json` from its own site. The rest of that
list (the API, the pool's regional endpoint, the photo host) is also what keeps a script that
should not be there from sending a token anywhere else. The local preview leaves out
`upgrade-insecure-requests` and `Strict-Transport-Security`, because the site itself is plain
`http` on `127.0.0.1`; the dev server sends no policy, since it injects styles in ways the
policy rightly refuses.

### What must never be in the built files

`tools/bundle-guard.ts <folder>` reads every built file and fails on:

- a quoted `node:` import, `/dev/auth`, `postgres://`, `sk-ant`, an AWS access key id (`AKIA` and
  16 more characters), `BEGIN ... PRIVATE KEY`, `TOKEN_ENCRYPTION_KEY`, `phone-runtime`, or a
  `sourceMappingURL`;
- a picture inlined as a `data:image` address, which the page's own policy would refuse
  (`img-src` allows the site's files, a `blob:`, and the photo host);
- a file that is not code, a style sheet, a font, or a picture (a `.json` or a `.map` is data or
  a leak; the one `config.json` is written at deploy time, not built);
- a page or style sheet that loads anything from another site;
- a folder with no `index.html`.

Two patterns are narrower than their plain words, so they cannot fail by chance: a bare `node:`
matches every minified object with a `node` property, and the letters `AKIA` turn up in encoded
data. A leaked Node import and a real key id still match.

`--allow-dev-sign-in` lets `/dev/auth` pass. It is for the build the web's own tests run
against, which goes to `.local/web`, never to `dist`. A deploy runs the guard on `dist` without
the flag before it uploads anything.

### The size of the built files

Every `npm run web:build` ends with the sizes (`tools/bundle-size.ts`): what a browser downloads
to show the first page (the page and the scripts and style sheets it names), then every kind of
file, each on disk and as it travels (gzip). Each screen's code is a file of its own, loaded
when the screen is first opened, so a new screen adds to "everything" and not to the first page.
The tool only measures; it fails no build.

### The checks that an anonymous visitor is refused

| Check                                                                                                           | Where                                                    |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| A deep link opened signed out shows only the sign-in, on both sites, and the browser makes no `/v1` request     | `e2e/anonymous.spec.ts`; `src/App.test.tsx`              |
| The API answers a request from the web's origin with no token `401` and `WWW-Authenticate: Bearer`              | `e2e/anonymous.spec.ts`, against the local stack         |
| After sign-out, Back, Forward, and a reload show the sign-in; storage, cookies, and caches are empty            | `e2e/anonymous.spec.ts`                                  |
| Sign-out revokes the refresh token, and the pool refuses it afterwards                                          | `e2e/anonymous.spec.ts`; `src/session/session.test.ts`   |
| The built files hold none of the forbidden strings and no data                                                  | The bundle guard, on every build; `bundle-guard.test.ts` |
| A build without the dev sign-in refuses a `config.json` that names it                                           | `src/session/drivers.test.ts`                            |
| Every screen's address, signed out, is only the sign-in; every read the screens make is refused without a token | `e2e/pass/security.spec.ts`, against the local stack     |

## Browser tests

`npm run e2e:web` (`tools/e2e.ts`) builds `dist` and the test build, starts the local stack
(`packages/e2e`), telling it the web's origin (`LISTORA_E2E_WEB_ORIGIN`), and runs Playwright
inside it on Chromium, WebKit, and Firefox. Arguments go to Playwright:
`npm run e2e:web -- e2e/money.spec.ts --project chromium`.

Two copies of the app are served, each by the preview server under the headers above:

- **The stack site** (`STACK_ORIGIN`, the port `LISTORA_WEB_PORT`): the test build, with the
  dev sign-in, against the stack's real API and its seeds. A screen's test signs in through the
  screen as `e2e/sign-in.spec.ts` does: the code is read from the stack's control endpoint
  (`GET /dev/sign-in-code`), as she would read it from her email.
- **The pool site** (`POOL_ORIGIN`, the next port): the production build, exactly the files a
  deploy uploads, set up for a user pool. No pool exists on this computer, so the test answers
  for the pool and the API (`e2e/support/pool.ts`), with the pool's rules: rotation, revocation,
  and tokens that run out on the page's clock, which the test moves.

The frame's own tests are `anonymous.spec.ts`, `session.spec.ts`, and `sign-in.spec.ts`. They
start on an address no screen has (`NO_SCREEN_PATH`), so what they count is the frame's whatever
screens exist, and the stand-in API answers each path in the contract's own shape (the clients, a
quiet Today, "no such endpoint" for the rest). Test output goes to `.local/web/`. The stack has
one seller and one code at a time, so the tests run one after another.

### The web pass

`e2e/pass/` looks at the whole app at once, over one seeded shop that has something on every
screen (`pass/world.ts` lists the screens; a new screen is added there):

| File                        | What it proves                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `screens.spec.ts`           | Every screen, in light and dark, at a phone's, a tablet's, and a desk's width: it draws, does not scroll sideways, passes the accessibility scan, lights its own row of the side list, and logs no error. `LISTORA_WEB_PASS_PICTURES=<folder>` saves a picture of each                                                                 |
| `links.spec.ts`             | Every link of the app is followed until no new kind of address turns up, and each leads to a screen; a link to a part of a page shows that part; the side list has Everyone, the clients, My own, and To sort only while something waits                                                                                               |
| `keyboard.spec.ts`          | With a keyboard only: signing in, the side list top to bottom, every control of every screen reached with Tab, and a dialog that takes the keyboard, keeps it, and gives it back                                                                                                                                                       |
| `security.spec.ts`          | Signed out, every screen is only the sign-in and asks nothing; the API refuses every read the screens make when it has no token, and gives no other origin leave to read; signed in, every answer is `no-store`, the page talks to its own site and the API only, and keeps only its session; a web sign-in is refused a device's work |
| `unexpected-answer.spec.ts` | When the API answers something the contract does not say, every screen shows the error state or what it could, inside the frame, and nothing is thrown past the page                                                                                                                                                                   |

A screen that reads an answer it does not expect fails while it draws; the route's error state
(`src/frame/router.tsx`) is drawn in its place, inside the frame, with "Try again". The browser's
console still names the failure, which is how a test that watches the console finds it.

## Local development

```sh
npm run dev:api & npm run dev:worker &      # the API on 127.0.0.1:3000, AUTH_DRIVER=dev
LISTORA_WEB_DEV_SIGN_IN=1 npm run dev:web   # http://127.0.0.1:5173
```

The API must allow the web's origin: `WEB_ORIGINS=http://127.0.0.1:5173` in `.env`. The code is
printed in the API's log.

The web's settings are read from the environment, and from `.env` at the repository root for
what the environment does not set:

| Key                             | Default                 | What it is                                                                 |
| ------------------------------- | ----------------------- | -------------------------------------------------------------------------- |
| `LISTORA_WEB_PORT`              | `5173`                  | The port of the dev and preview servers; one per worktree, as for Postgres |
| `LISTORA_WEB_DEV_SIGN_IN`       | unset                   | `1` builds the dev sign-in in and makes the local `config.json` name it    |
| `LISTORA_WEB_API_URL`           | `http://127.0.0.1:3000` | The API the local `config.json` names                                      |
| `LISTORA_WEB_PHOTO_URL`         | the API's               | The photo host; locally the API's storage driver serves the photos         |
| `LISTORA_WEB_COGNITO_REGION`    | unset                   | With the client id: the local `config.json` names a user pool instead      |
| `LISTORA_WEB_COGNITO_CLIENT_ID` | unset                   | The pool's web app client                                                  |
| `LISTORA_WEB_IDLE_MINUTES`      | `30`                    | `idleSignOutMinutes` of the local `config.json`                            |

With neither the dev sign-in nor a pool named, the local servers refuse to start instead of
guessing.
