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

### Upgrade and recovery

**Before upgrading**, record the original account index and derivation scheme
with every backup/export, along with the expected public address. Existing
wallets created by the previous Core implementation use
`legacy-bip32-secp256k1-v1`; newly created wallets use `slip10-ed25519-v1`.
Keep the mnemonic secret. Existing calls with only `(mnemonic, index)` still
compile after the upgrade, but now derive a different address by default.

Imports must read the index and scheme from the backup metadata and pass both
explicitly to `deriveSolanaAddress` and `deriveSolanaKeypair`. For an
unversioned backup, prompt for the original index and expected public address
from an authoritative record, derive and display both candidate public
addresses at that index, and ask the user to verify which matches. If neither
matches, or the expected address or index is uncertain, stop recovery; do not
guess. Save the verified index and scheme with the backup for future imports.
For every recovery, compare the recovered address with the expected,
authoritative address **before signing**; stop on a mismatch.

For example, the following public test mnemonic at index 0 has these two
addresses (never use this mnemonic for a real wallet):

```typescript
import {
  deriveSolanaAddress,
  deriveSolanaKeypair,
  LEGACY_BIP32_DERIVATION_SCHEME,
  SLIP10_ED25519_DERIVATION_SCHEME,
} from '@altude/core'

const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const index = 0
const legacyAddress = await deriveSolanaAddress(mnemonic, index, LEGACY_BIP32_DERIVATION_SCHEME)
// 4nFZgXtZAEwbfA56LRVRdsDGNeW3U55gr5hL9c5E5de5
const standardAddress = await deriveSolanaAddress(mnemonic, index, SLIP10_ED25519_DERIVATION_SCHEME)
// HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk

// Example: the authoritative backup record identifies the legacy address.
const expectedAddress = '4nFZgXtZAEwbfA56LRVRdsDGNeW3U55gr5hL9c5E5de5'
const scheme = LEGACY_BIP32_DERIVATION_SCHEME
if (legacyAddress !== expectedAddress) throw new Error('Recovery address mismatch')
const keypair = await deriveSolanaKeypair(mnemonic, index, scheme)
```

The mnemonic API supports only `m/44'/501'/index'/0'`, with integer account
indices from 0 to 2147483647 inclusive; arbitrary paths are not supported. A
BIP-39 mnemonic passphrase is separate from the Solana derivation path and
must remain explicit: this API currently has no passphrase parameter and
derives with an empty BIP-39 passphrase. It cannot recover a wallet requiring a
non-empty BIP-39 passphrase. A wallet encryption/unlock passphrase is a separate
concern and is not a BIP-39 mnemonic passphrase.

### Android mnemonic helper compatibility

The [Android mnemonic helper at `e153ccd`](https://github.com/AltudePlatform/AndroidSDK/blob/e153ccd3d0d090d0a51a9242b7ee0416979c2d2b/core/src/main/java/com/altude/core/helper/Mnemonic.kt)
uses BIP-39 and SLIP-0010 Ed25519 at the fixed hardened path
`m/44'/501'/0'/0'`. A valid English 12- or 24-word BIP-39 mnemonic can
derive the same index-0 key in both helpers when the BIP-39 passphrase is
empty. Matching non-empty passphrases are required in general, but this Core
API has no passphrase parameter, so it cannot recover Android helper wallets
created with a non-empty BIP-39 passphrase. The Android helper has no account
index parameter; JS indices other than 0 and the legacy JS scheme are not
covered by this compatibility case.

Public mnemonic-helper fixture (never use it for a real wallet):

| Input or output | Value |
| --- | --- |
| Mnemonic | `abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about` |
| BIP-39 passphrase | empty |
| Account index | `0` |
| Path | `m/44'/501'/0'/0'` |
| Solana address | `HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk` |

The Core test checks this address against the SDK and an independent Node.js
PBKDF2/SLIP-0010 reference. The pinned Android helper source also produced
this address in a JVM run using a BouncyCastle Ed25519 adapter in place of
Metaplex; that is not an Android runtime or Metaplex integration test. The
same public fixture can be checked in the Android SDK's instrumented tests:

```kotlin
import com.altude.core.helper.Mnemonic
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

@Test
fun publicCrossSdkMnemonicFixture() = runBlocking {
    val mnemonic = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    val address = Mnemonic(mnemonic, "").getKeyPair().publicKey.toBase58()
    assertEquals("HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk", address)
}
```

The experimental [Android Vault at `9e4c3b5`](https://github.com/AltudePlatform/AndroidSDK/blob/9e4c3b5f0411289a7f0d56a2215e9d9476a16d60/vault/src/main/java/com/altude/vault/manager/VaultManager.kt)
is a different custody and recovery scheme: it derives a key from a randomly
generated root seed using HKDF, app ID, and wallet index. Recovery requires
the original root material and correct app ID, index, derivation/version
details, and any relevant backup passphrase; the pinned Vault derivation
itself does not take a BIP-39 passphrase. The mnemonic-helper fixture does not
cover Vault or establish Vault portability between SDKs.

**Release gate:** do not release the major version until the responsible
maintainers have approved a rollout and migration decision covering existing
backups, importers, user communication, and address verification. The major
Changeset and legacy helper alone are not approval. Never automatically switch
an existing wallet's scheme or move funds; any transfer requires a separate,
explicit user decision.

See the [monorepo README](https://github.com/AltudePlatform/altude-js) for the full
SDK overview.

## License

MIT
