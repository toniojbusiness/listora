import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

import { devSignInAsked, localSite } from './tools/local-site.ts';

// The web app's build and its local servers (docs/features/web.md).

// Settings come from the environment, and from the repository's `.env` for what it does not set.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

/** The port of the dev and preview servers; each worktree sets its own in `.env`. */
function webPort(): number {
  const port = Number(process.env['LISTORA_WEB_PORT'] ?? '5173');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('LISTORA_WEB_PORT must be a port number');
  }
  return port;
}

// Loopback only, and never a port other than the one named: the API allows this exact origin.
const localServer = { host: '127.0.0.1', port: webPort(), strictPort: true };

export default defineConfig({
  // Vite's cache stays with the rest of the checkout's local state.
  cacheDir: '../../.local/web/vite',
  plugins: [localSite(process.env)],
  define: {
    // The dev sign-in is compiled in only when the build names it. In every other build this
    // is `false`, and the bundler drops the dev driver with the branch that loads it.
    __LISTORA_DEV_SIGN_IN__: JSON.stringify(devSignInAsked(process.env)),
  },
  server: localServer,
  preview: localServer,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // No source maps are built, so none can reach the public bucket.
    sourcemap: false,
    // A picture a screen imports stays a file of the site, however small. Inlined as a `data:`
    // address it would be refused by the page's own policy (`img-src 'self'`).
    assetsInlineLimit: 0,
    rolldownOptions: {
      onLog(level, log, handler) {
        // Libraries mark files "use client" for servers that render React. This app is only
        // ever a client, so the mark means nothing here and its warning says nothing.
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.message.includes('"use client"')) return;
        handler(level, log);
      },
    },
  },
});
