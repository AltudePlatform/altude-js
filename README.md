# altude-js

[![CI](https://github.com/AltudePlatform/altude-js/actions/workflows/ci.yml/badge.svg)](https://github.com/AltudePlatform/altude-js/actions/workflows/ci.yml)

Production TypeScript SDK for Altude gasless Solana infrastructure.

## Production packages

| Package                                       | Description                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| [`@altude/core`](./packages/core)             | Shared types, BIP-39/BIP-44 key derivation, RPC client, error taxonomy |
| [`@altude/gasstation`](./packages/gasstation) | Gasless transaction relay via the Altude API                           |

Only packages in this table are supported and published. Experimental packages
remain unpublished and carry no release commitment.

## Experimental packages

The experimental
[`@altude/wallet-react-native`](./packages/wallet-react-native) package is a
React Native SDK-owned login-to-wallet flow over the native callback broker,
with app-scoped wallet lookup, protected local signing keys and explicit
recovery-required handling. It remains unpublished; the coordinated API/browser
wallet-access bridge and real-device release gates are described in its README.

The in-development [`@altude/wallet`](./packages/wallet) package contains
browser wallet primitives, API session integration, and a managed UI. It is
not published or part of the supported production package set.

The [`wallet-infrastructure-demo`](./examples/wallet-infrastructure-demo)
SDK integration and browser-test harness shows how to mount the experimental
wallet package's managed modal UI. It complements, rather than replaces, the
[standalone Embedded Wallet Demo](https://github.com/AltudePlatform/Embedded-wallet-demo).
Run it with `pnpm --filter wallet-infrastructure-demo dev`. Its simulated mode
is the default; live mode defaults to the Altude browser broker included in
`@altude/wallet`, using a publishable API key and an operator-enrolled exact
website origin. An explicit direct Auth0 SPA mode remains available.

## Quick Start

```bash
pnpm add @altude/gasstation
```

```typescript
import { AltudeGasStation } from '@altude/gasstation'

const gasStation = new AltudeGasStation({
  apiKey: process.env.ALTUDE_API_KEY,
  network: 'devnet',
})

await gasStation.init()

const balance = await gasStation.getBalance({
  address: 'YOUR_WALLET_ADDRESS',
})
// Uses the Altude-configured Solana RPC client for account data.
console.log('Balance:', balance.uiAmount, 'SOL')
```

Applications retain custody of user keys and provide the signer used for
transaction-building operations. Altude supplies the fee payer and relays the
locally signed transaction.

## Development

```bash
# Install dependencies
pnpm install

# Build all packages
pnpm build

# Run all tests
pnpm test

# Typecheck
pnpm typecheck
```

### Requirements

- Node.js ≥ 18
- pnpm ≥ 9

## Releases

### Publish manifest

`release-manifest.json` at the repo root is the single source of truth for which packages are published to npm:

```json
{ "publish": ["@altude/core", "@altude/gasstation", "@altude/wallet", "@altude/wallet-react-native"] }
```

The manifest is an explicit release allowlist. A workspace package is not
publishable unless it is listed there.

To promote a package, add its name to `publish` and run:

```bash
pnpm manifest:sync   # applies the manifest to package.json + .changeset/config.json
pnpm manifest:check  # verifies everything is in sync (run in CI)
```

The release workflow builds, lints, typechecks and tests the packages listed in
the manifest, including `@altude/wallet-react-native`, which is now eligible for
Changesets publishing. React Native export checks are additional validation, not
a publication safeguard. Before merging this release-enabling change, complete
the [browser wallet runtime, API, and custody reviews](packages/wallet/README.md)
and the [native wallet integrated release gates](packages/wallet-react-native/README.md#integrated-release-gates),
including backend HTTP interoperability, deployment and migration verification,
and real iOS/Android sign-in and transfer validation.

### Workflow

- CI runs on every PR and push via `.github/workflows/ci.yml`.
- PRs that change publishable packages must include a Changeset; CI verifies this before merge.
- Publishing is automated by `.github/workflows/release.yml` on every merge to `main`, and the workflow can also be re-run manually with `workflow_dispatch`.
- Configure npm credentials in a repository secret named `NPM_TOKEN`; the release job exposes it to pnpm/npm as `NODE_AUTH_TOKEN`.
- Version bumps are handled with Changesets. Add a changeset in feature PRs (`pnpm changeset`) and the release workflow will:
  - open/update a release PR with incremented versions and changelogs
  - publish to npm and create release tags when that release PR is merged to `main`

## Architecture

Built on:

- **[Gill](https://gill.web3.builders/)** — ergonomic Solana transaction utilities
- **[@solana/rpc](https://www.npmjs.com/package/@solana/rpc)** — version-aware Solana JSON-RPC client
- **[@scure/bip39](https://github.com/paulmillr/scure-bip39)** + **[@scure/bip32](https://github.com/paulmillr/scure-bip32)** — audited BIP-39/BIP-44
- **[@noble/ed25519](https://github.com/paulmillr/noble-ed25519)** — audited Ed25519

## License

MIT
