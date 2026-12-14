import { defineConfig } from 'vite';

// The web app's build and its local servers (docs/features/web.md).

/** The port of the dev and preview servers; each worktree sets its own in `.env`. */
function webPort(): number {
  const raw = process.env['LISTORA_WEB_PORT'] ?? '5173';
  const port = Number(raw);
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
  server: localServer,
  preview: localServer,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // No source maps are built, so none can reach the public bucket.
    sourcemap: false,
  },
});
