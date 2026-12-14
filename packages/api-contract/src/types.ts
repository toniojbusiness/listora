// The contract's types and nothing that needs Node: what a browser bundle may import
// (`@listora/api-contract/types`). The package's main entry also reads the contract document
// from disk, which no bundler can take.
export * from './generated/openapi.ts';

/** Request header that makes a POST safe to retry; required on every POST (see openapi.yaml). */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
