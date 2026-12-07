# @altude/core

## 0.1.4

### Patch Changes

- 707c86d: Classify only API-proven pre-processing rejections as `RELAY_ERROR`; ambiguous
  relay outcomes remain `RELAY_SUBMISSION_UNCERTAIN`. Neither outcome triggers
  automatic resubmission. Treat success responses without a queued status and
  non-empty signature as uncertain.

## 0.1.3

### Patch Changes

- 1d9075e: Allow transfer and account-provisioning approvals to bind to the stable Altude cluster ID and surface a relay cluster mismatch as a definite rejection.

  Export the named Altude RPC client type used by Gas Station's config snapshots.

- 1d9075e: Avoid automatic transaction resubmission after an ambiguous relay failure and
  return an actionable `RELAY_SUBMISSION_UNCERTAIN` error.

## 0.1.2

### Patch Changes

- 9a8616d: Support legacy, v0, and v1 transactions when loading Gas Station account history.

## 0.1.1

### Patch Changes

- d70d947: React Native / Hermes compatibility fix for Altude SDK package exports and Node-only runtime assumptions

## 0.1.0

### Minor Changes

- 6a6f41c: Require RPC node URLs and JWTs from Altude's API-key-scoped transaction config
  instead of falling back to public Solana endpoints.

### Patch Changes

- ec540e9: Add dedicated browser and React Native/Hermes entrypoints, lazy RPC subscription
  initialization, and Buffer-free native transaction construction.

## 0.0.2

### Patch Changes

- 572e582: Ensure pack and publish build package outputs before creating tarballs, and fix package export metadata ordering for published entrypoints.

## 0.0.1

### Patch Changes

- c65c42b: Add repository metadata and npm provenance publishing configuration to the published packages.

## 0.0.0

### Minor Changes

- 04c5e0d: Add RPC auth headers to core client and extend gas station with init, account info, history, close account, and batch transaction APIs.
