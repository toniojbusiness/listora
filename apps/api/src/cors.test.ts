import { fastify } from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import { registerWebOrigins, registerWebPreflights, webOriginProblem } from './cors.ts';

describe('webOriginProblem', () => {
  const production = { loopbackHttp: false };
  const development = { loopbackHttp: true };

  it('takes an https origin exactly as a browser sends it', () => {
    for (const origin of [
      'https://app.example.com',
      'https://app.example.com:8443',
      'https://xn--caf-dma.example',
    ]) {
      expect(webOriginProblem(origin, production), origin).toBeUndefined();
    }
  });

  it('refuses anything a browser would never send as an origin', () => {
    for (const origin of [
      '',
      '*',
      'null',
      'app.example.com',
      'https://*.example.com',
      'https://app.example.com/',
      'https://app.example.com/path',
      'https://app.example.com?x=1',
      'https://App.Example.com',
      'https://app.example.com:443',
      'https://user@app.example.com',
      'https://app.example.com, https://other.example.com',
    ]) {
      expect(webOriginProblem(origin, production), origin).toEqual(expect.any(String));
    }
  });

  it('refuses plain http and other schemes, whatever the host', () => {
    for (const origin of ['http://app.example.com', 'http://192.168.1.20:5173', 'ftp://x.test']) {
      expect(webOriginProblem(origin, development), origin).toBe('must be an https origin');
    }
    expect(webOriginProblem('file://', development)).toEqual(expect.any(String));
  });

  it('takes plain http for a page on this computer, in development only', () => {
    for (const origin of ['http://127.0.0.1:5173', 'http://localhost:5173', 'http://[::1]:5173']) {
      expect(webOriginProblem(origin, development), origin).toBeUndefined();
      expect(webOriginProblem(origin, production), origin).toMatch(/AUTH_DRIVER=dev/);
    }
    // A name that only starts like this computer's is another computer's.
    expect(webOriginProblem('http://localhost.example.com', development)).toBe(
      'must be an https origin',
    );
  });
});

describe('registerWebOrigins', () => {
  it('installs nothing when no origin is listed', () => {
    const app = fastify();
    const addHook = vi.spyOn(app, 'addHook');
    registerWebOrigins(app, []);
    registerWebPreflights(app, []);
    expect(addHook).not.toHaveBeenCalled();
  });

  it('refuses to build an app around an origin that is not exact', () => {
    for (const origin of ['*', 'null', 'https://*.example.com', 'http://app.example.com']) {
      expect(() => {
        registerWebOrigins(fastify(), [origin]);
      }, origin).toThrow(/Web origin/);
    }
  });
});
