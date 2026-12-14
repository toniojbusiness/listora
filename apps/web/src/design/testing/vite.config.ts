// Builds and serves the design gallery (gallery/), a page of its own that is never part of the
// app: `node apps/web/src/design/testing/run.ts`. The preview server sends the headers the
// deployed site is served with (tools/security-headers.ts), so the gallery proves the design
// language draws under the app's content security policy: no inline style, no picture or font
// from anywhere but the site itself.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { defineConfig, type Plugin } from 'vite';

import { securityHeaders } from '../../../tools/security-headers.ts';

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

// The checkout's own web port, from the repository's `.env` for what the environment does not
// set, as the app's own configuration reads it: however this is started, the port is the same.
const rootEnv = at('../../../../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

/** The gallery's port: two above the web app's own, which the app's browser tests use. */
export function galleryPort(env: Readonly<Record<string, string | undefined>>): number {
  const port = Number(env['LISTORA_WEB_PORT'] ?? '5173') + 2;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('LISTORA_WEB_PORT must be a port number');
  }
  return port;
}

// The gallery talks to no API and shows no photo host's pictures; the policy still needs their
// addresses. This one is reserved and resolves nowhere.
const NOWHERE = 'https://gallery.listora.test';

function deployedHeaders(): Plugin {
  const headers = securityHeaders(
    { apiBaseUrl: NOWHERE, photoBaseUrl: NOWHERE, cognitoRegion: undefined },
    false,
  );
  return {
    name: 'listora-design-gallery-headers',
    configurePreviewServer(server) {
      server.middlewares.use((_request, response, next) => {
        for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
        next();
      });
    },
  };
}

// Loopback only, and never a port other than the one named.
const localServer = { host: '127.0.0.1', port: galleryPort(process.env), strictPort: true };

export default defineConfig({
  root: at('./gallery/'),
  // The app's own public files: the gallery loads the same font file from the same address.
  publicDir: at('../../../public/'),
  cacheDir: at('../../../../../.local/web/vite-design-gallery/'),
  plugins: [deployedHeaders()],
  server: localServer,
  preview: localServer,
  build: {
    outDir: at('../../../../../.local/web/design-gallery/'),
    emptyOutDir: true,
    sourcemap: false,
    // A small picture stays a file of the site. Inlined as a `data:` address it would be
    // refused by the page's policy, which allows pictures from the site itself only.
    assetsInlineLimit: 0,
    rolldownOptions: {
      onLog(level, log, handler) {
        // As in the app's build: "use client" marks mean nothing to an app that is only a client.
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.message.includes('"use client"')) return;
        handler(level, log);
      },
    },
  },
});
