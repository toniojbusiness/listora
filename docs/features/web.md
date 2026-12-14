# The web app

Listora at a desk: the same shop, sign-in, numbers, and words as the iPad, in a browser. It is a
static single-page app in `apps/web` (`@listora/web`) that talks to the same API. It has no
server of its own.

What it is for, what stays on the iPad, and the order the screens are built in are in the web
plan the build follows; this file is how the workspace works and the rules every web piece
keeps.

## Where the code lives

```text
apps/web/
  index.html            The one page. No inline script or style (the content security policy
                        allows none).
  vite.config.ts        The build and the local servers.
  src/                  The app. Runs in a browser: sees the DOM and nothing of Node.
    main.tsx            The entry.
    design/             The design language: tokens, CSS, components, icons (one owner).
    features/<name>/    One folder per screen feature; the frame finds them by folder.
    testing/setup.ts    Runs before every test file.
  public/fonts/         The self-hosted font files.
  tools/                What Node runs: the bundle guard.
  e2e/                  Browser tests (Playwright), one file per feature.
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

Vite is the version Vitest already locks, so the lockfile only gained packages. `@vitejs/plugin-react`
is left out for that reason (it moves a package `rolldown` uses, which builds the phone runtime);
Vite compiles JSX by itself, and a change reloads the page instead of patching it in place.

## Commands

| Command             | What it does                                                                     |
| ------------------- | -------------------------------------------------------------------------------- |
| `npm run dev:web`   | The dev server, at `http://127.0.0.1:5173` (`LISTORA_WEB_PORT`)                  |
| `npm run test:web`  | The `web` Vitest project: `apps/web/src/**/*.test.{ts,tsx}` and the tools' tests |
| `npm run web:build` | The production build into `apps/web/dist`, then the bundle guard on it           |
| `npm run e2e:web`   | The browser tests, on Chromium and WebKit                                        |

`npm run check` runs the web tests and the build with the rest. Lint, the type check, and the
format check cover `apps/web` like every workspace. The browsers the tests drive are installed
once by `npm run e2e:browsers --workspace @listora/web` (into `.local/playwright`, next to the
browser runner's Chromium).

Tests sit next to the code, as everywhere. A component test draws on jsdom with Testing Library
(`render`, `screen`, `userEvent`); a tool's test starts with `// @vitest-environment node`.

## TypeScript

`apps/web/tsconfig.json` points at two projects, so the root `tsc --build` checks both:

- `tsconfig.app.json`: `src/`, without the tests. Its types are the DOM and Vite's client types.
  It has no Node types, so `process` or an import of `node:fs` fails the type check.
- `tsconfig.node.json`: what Node runs (the Vite and Playwright configuration, `tools/`, `e2e/`,
  the tests and `testing/` folders under `src/`). It sees Node and the DOM, and reads the app
  through the first project.

The repository's conventions hold: imports name the real file (`./App.tsx`), type-only imports
use `import type`, and only erasable syntax is used.

## The contract

The web's types are the contract's: `import type { paths, components } from
'@listora/api-contract/types'`. That entry re-exports the generated file and
`IDEMPOTENCY_KEY_HEADER` and nothing else. The package's main entry also reads the contract
document from disk, so a bundler cannot take it, and the lint fence refuses it.

## Rules every web piece keeps

These are requirements. Each has a check, named here.

| Rule                                                                                                                   | Check                                                              |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Of the workspace, `apps/web/src` imports only `@listora/api-contract/types`, and nothing of Node                       | ESLint `no-restricted-imports`; the app project has no Node types  |
| No text becomes markup or code: no `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `eval`, `new Function`         | ESLint `no-restricted-syntax`, `no-eval`, `no-new-func`            |
| A link that leaves the app goes through `ExternalLink`; a bare `<a target>` is refused                                 | ESLint `no-restricted-syntax`                                      |
| Nothing is kept between visits: no `localStorage`, `indexedDB`, `caches`, cookie, or service worker                    | ESLint `no-restricted-globals`, `no-restricted-properties`         |
| `sessionStorage` is used by one file, `src/session/tab-store.ts`                                                       | The same rules, lifted for that file only                          |
| `console` is not used                                                                                                  | ESLint `no-console`, as everywhere                                 |
| The dev and preview servers listen on `127.0.0.1` only, on the one port named                                          | `vite.config.ts`: `host`, `strictPort`                             |
| No source maps are built                                                                                               | `vite.config.ts`; the bundle guard                                 |
| The built files hold no Node import, dev sign-in, database address, key, phone runtime, data file, or foreign resource | `apps/web/tools/bundle-guard.ts`, run by every `npm run web:build` |

### What must never be in the built files

`tools/bundle-guard.ts <folder>` reads every built file and fails on:

- a quoted `node:` import, `/dev/auth`, `postgres://`, `sk-ant`, an AWS access key id (`AKIA` and
  16 more characters), `BEGIN ... PRIVATE KEY`, `TOKEN_ENCRYPTION_KEY`, `phone-runtime`, or a
  `sourceMappingURL`;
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

## What the pieces share

- **Design.** `src/design/` holds the tokens as CSS variables named exactly as the design
  system's tokens with `--` in front (`--background`, `--surface`, `--textPrimary`, `--brand`;
  [design.md](design.md)), the components, and the icons. A client color's four tokens are
  `--clientCoralFill`, `--clientCoralOnFill`, `--clientCoralInk`, and `--clientCoralSoft`, and so
  on for each of the ten names. Its entry is `src/design/index.ts`,
  which imports its own CSS. Fonts are files in `public/fonts/`, loaded by the design CSS from
  `/fonts/...`; nothing is loaded from another site.
- **Features.** A screen piece adds files only in `src/features/<name>/` and
  `e2e/<name>.spec.ts`. It edits no shared list, `package.json`, or the lockfile.
- **Words and math are the server's.** The web draws what the API sends: no arithmetic on money
  and no counting of days in the browser.

## Local development

The web's settings are read from the environment (`.env` at the repository root):

| Key                | Default | What it is                                                                 |
| ------------------ | ------- | -------------------------------------------------------------------------- |
| `LISTORA_WEB_PORT` | `5173`  | The port of the dev and preview servers; one per worktree, as for Postgres |
