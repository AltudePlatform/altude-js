# @altude/gasstation

## 3.2.0

### Minor Changes

- fd34e25: Use merchant-signed Kora envelopes for payouts and standalone deposit setup, including payouts with vault-funded account creation or rent reimbursement. The API key selects the tenant and cluster; no Altude IDs go in the signed payload.

## 3.1.0

### Minor Changes

- 1d6f200: Add typed server-side Kora requests for Metis route preview, validation, and ticket-bound submission, plus merchant payout v1, payout v2, and deposit setup. The browser request guard rejects route tickets and payout orders; the transport continues to forward upstream responses without retries.

## 3.0.1

### Patch Changes

- 045b409: Avoid requesting sponsored token-account creation when the recipient already has an associated token account. Transfers to recipients without an account still include idempotent account creation.

## 3.0.0

### Major Changes

- d9c9684: Remove `baseUrl` from `AltudeKoraClientOptions`. The client always sends Kora requests to `https://api.altude.so/api/kora`. If you passed `baseUrl`, remove it when constructing the client.

## 2.3.0

### Minor Changes

- 2489da2: Add the server-side `AltudeKoraClient` for Devnet fee sponsorship through
  `POST /api/kora`. It forwards Lazorkit JSON-RPC requests without retries or
  redirects and preserves the HTTP response for the caller.

## 2.2.5

### Patch Changes

- 707c86d: Recheck approved transfer networks and cancellation before relay dispatch.
- 707c86d: Classify only API-proven pre-processing rejections as `RELAY_ERROR`; ambiguous
  relay outcomes remain `RELAY_SUBMISSION_UNCERTAIN`. Neither outcome triggers
  automatic resubmission. Treat success responses without a queued status and
  non-empty signature as uncertain.
- Updated dependencies [707c86d]
  - @altude/core@0.1.4

## 2.2.4

### Patch Changes

- 1d9075e: Allow transfer and account-provisioning approvals to bind to the stable Altude cluster ID and surface a relay cluster mismatch as a definite rejection.

  Export the named Altude RPC client type used by Gas Station's config snapshots.

- 1d9075e: Apply approval-time network and cancellation constraints to account provisioning
  and relay dispatch, including revalidation immediately before HTTP requests.
- 1d9075e: Avoid automatic transaction resubmission after an ambiguous relay failure and
  return an actionable `RELAY_SUBMISSION_UNCERTAIN` error.
- Updated dependencies [1d9075e]
- Updated dependencies [1d9075e]
  - @altude/core@0.1.3

## 2.2.3

### Patch Changes

- 9a8616d: Support legacy, v0, and v1 transactions when loading Gas Station account history.
- Updated dependencies [9a8616d]
  - @altude/core@0.1.2

## 2.2.2

### Patch Changes

- 683d809: Make `createAccount` idempotent by skipping existing associated token accounts, and default an omitted or empty token list to Wrapped SOL. The `closeAccount` default remains unchanged.

## 2.2.1

### Patch Changes

- af470ab: Use the Altude-configured Solana RPC client for `getBalance` and `getAccountInfo` now that the relay account endpoints are gone.

## 2.2.0

### Minor Changes

- a928905: redirect gethistory to rpc

## 2.1.0

### Minor Changes

- d70d947: React Native / Hermes compatibility fix for Altude SDK package exports and Node-only runtime assumptions

### Patch Changes

- Updated dependencies [d70d947]
  - @altude/core@0.1.1

## 2.0.0

### Major Changes

- 6a6f41c: Require RPC node URLs and JWTs from Altude's API-key-scoped transaction config
  instead of falling back to public Solana endpoints.

### Patch Changes

- ec540e9: Add dedicated browser and React Native/Hermes entrypoints, lazy RPC subscription
  initialization, and Buffer-free native transaction construction.
- Updated dependencies [6a6f41c]
- Updated dependencies [ec540e9]
  - @altude/core@0.1.0

## 1.0.0

### Major Changes

- b1478d5: fix "blockhas not found error" and improved partial transaction generation

## 0.0.2

### Patch Changes

- 572e582: Ensure pack and publish build package outputs before creating tarballs, and fix package export metadata ordering for published entrypoints.
- Updated dependencies [572e582]
  - @altude/core@0.0.2

## 0.0.1

### Patch Changes

- c65c42b: Add repository metadata and npm provenance publishing configuration to the published packages.
- Updated dependencies [c65c42b]
  - @altude/core@0.0.1

## 0.0.0

### Minor Changes

- 04c5e0d: Add RPC auth headers to core client and extend gas station with init, account info, history, close account, and batch transaction APIs.

### Patch Changes

- Updated dependencies [04c5e0d]
  - @altude/core@0.0.0
