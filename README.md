# Dojang Access Kit

An attestation-based access toolkit for GIWA, with wallet-bound challenges and server-side policy enforcement.

Independent community tooling; not an official GIWA product.

## Development

Requires Node.js 22 or later. Run `npm ci`, then `npm run dev`.

GIWA Sepolia uses chain ID 91342 and test ETH. Production-chain transactions are outside this project's current scope.

## Run

```sh
npm ci
npm test
npm run build
PORT=19082 npm start
```

Set a random `ADMIN_TOKEN` of at least 32 characters in the service environment before saving policies. Store it outside this repository. `DATA_FILE` defaults to `.data/gate.sqlite`; keep this directory private and persistent. There is no default admin password. The public gate-builder UI can export a draft without an admin key.

## Access flow

1. An operator saves a gate through authenticated `POST /api/policies`, defining trusted issuer **addresses**, schema, credential type, permitted origins and session lifetime.
2. The wallet requests `POST /api/challenge` with `policyId`, `address` and `origin`.
3. It signs the returned EIP-4361 message. The nonce, wallet, origin, chain and exact policy revision are bound together for five minutes.
4. `POST /api/verify` accepts the challenge `id`, `signature` and attestation `uid`. It verifies wallet control, matching recipient/schema/issuer, current revocation and expiry, and decoded claim contents.
5. The application receives a short-lived opaque bearer token. **Its own backend** calls `GET /api/session?policyId=EXPECTED_GATE` with `Authorization: Bearer TOKEN`, requires HTTP 200 and checks the returned `policyId` equals its configured gate. Only then may it release protected content.

The session endpoint reads the attestation again on each check, so a revoked credential or changed policy closes access. RPC failures also close access. Sessions are not JWTs and are valid only in the service instance's persistent database. No protected content or session token is placed in a URL. Use HTTPS outside localhost.

## Embed

After building, serve `dist/web/widget.js` from the same base URL as the API:

```html
<script type="module" src="https://your-gate.example/widget.js"></script>
<dojang-gate policy="your-gate" endpoint="https://your-gate.example"></dojang-gate>
```

The `dojang-access` event contains the issued token. Send it to your backend for the session check described above. Browser events and visible widgets do not enforce protected access on their own. For cross-origin widgets, append `?policyId=your-gate` to API requests; the supplied Origin must be registered in the policy. The bundled widget does this automatically.

## SDK

After `npm run build`, `dist/sdk/index.js` and its declarations export `policySchema`, `evaluateAttestation`, the policy and attestation types, and published GIWA schema constants. `evaluateAttestation` evaluates a record; the caller must fetch that record from the trusted EAS deployment and verify wallet ownership before authorizing access.

Verified-address gates require the ABI-encoded `isVerified` value to be true. Verified-code gates require a nonzero code hash and the configured domain. This toolkit does not issue attestations, collect identity documents or implement a zero-knowledge protocol. Default contracts are the official GIWA Sepolia EAS predeploy and Dojang attester book. Known issuer IDs are resolved from the current on-chain book instead of trusting cached addresses.

## Validation

`npm test` exercises real generated-wallet signatures, replay prevention, wrong wallets/issuers, revoked and expired attestations, policy changes, origin binding and widget preflights. `npm run build` checks types and builds the UI, server, SDK and widget.
