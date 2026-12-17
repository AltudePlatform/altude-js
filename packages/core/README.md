# @altude/core

Shared types, cryptographic primitives, and RPC client for the Altude SDK.

`@altude/core` is the foundational package used by
[`@altude/gasstation`](https://www.npmjs.com/package/@altude/gasstation). Most
consumers install Gas Station rather than depending on `@altude/core` directly.

## Install

```bash
pnpm add @altude/core
# or
npm install @altude/core
```

## What's included

- **Types** — shared TypeScript types used across the Altude SDK.
- **Errors** — the Altude error taxonomy (`AltudeError` and subclasses).
- **Mnemonic** — BIP-39 mnemonic generation and BIP-44 key derivation via
  [`@scure/bip39`](https://github.com/paulmillr/scure-bip39) and
  [`@scure/bip32`](https://github.com/paulmillr/scure-bip32).
- **RPC** — a thin RPC client built on [Gill](https://gill.web3.builders/) with
  support for the API-key-scoped node URL and RPC JWT returned by Altude.

## React Native

The package publishes dedicated `react-native` and `browser` entrypoints. Metro
selects Gill's React Native build instead of its Node/WebSocket build, so
creating a client and using HTTP RPC methods does not require Node polyfills.

`createAltudeClient` creates its HTTP RPC transport immediately and initializes
RPC subscriptions only when `rpcSubscriptions` or a subscription-dependent
helper is accessed. Subscription use still requires the WebSocket capabilities
expected by Gill in the target runtime.

RPC clients must be constructed from the `RpcUrl` and `Token` returned by the
Altude transaction config API. The SDK intentionally does not fall back to
public Solana endpoints because the API key determines the cluster and JWT.

## Usage

```typescript
import { generateMnemonic, deriveSolanaKeypair } from '@altude/core'

const mnemonic = generateMnemonic()
const keypair = await deriveSolanaKeypair(mnemonic, 0)
```

New wallets use the `slip10-ed25519-v1` derivation scheme by default. To
recover a wallet created by the previous `@altude/core` implementation, use
`deriveLegacySolanaKeypair(mnemonic, index)` or pass
`LEGACY_BIP32_DERIVATION_SCHEME` explicitly. The legacy scheme is recovery-only
and must not be used for newly created wallets.

See the [monorepo README](https://github.com/AltudePlatform/altude-js) for the full
SDK overview.

## License

MIT
