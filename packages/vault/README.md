# @altude/vault

OWS-conformant encrypted key vault — a TypeScript implementation of the
[Open Wallet Standard (OWS)](https://github.com/AltudePlatform/OWS-core) vault
component.

## Install

```bash
pnpm add @altude/vault
# or
npm install @altude/vault
```

## What it implements

- **Storage format v2** — `~/.ows/wallets/`, `~/.ows/keys/`, `~/.ows/policies/`,
  `~/.ows/logs/` with OWS-mandated filesystem permissions (`chmod 700`/`600`).
- **AES-256-GCM + scrypt** — passphrase-derived wallet encryption
  (`N=65536, r=8, p=1`).
- **HKDF-SHA256** — API key token encryption (`info = "ows-api-key-v1"`).
- **Policy engine** — declarative rules (`allowed_chains`, `expires_at`,
  `allowed_typed_data_contracts`) plus custom executable Node.js policies.
- **Audit log** — append-only JSONL at `~/.ows/logs/audit.jsonl`.
- **Backup / restore** — AES-256-GCM encrypted tar archives.
- **Signing interface** — `sign()` and `signMessage()` (Ed25519).

## Passphrase and migration

Wallet creation and imports require a non-empty passphrase. Use a strong,
unique passphrase; whitespace-only values are rejected. Passphrases are never
written to the audit log.

Existing wallet files are not changed automatically. To migrate a wallet that
was created with an empty passphrase, supply the old empty passphrase and a new
non-empty passphrase explicitly:

```typescript
await vault.changeWalletPassphrase(walletId, '', 'your-strong-passphrase')
```

An owner may first use `detectLegacyEmptyPassphraseWallets()` to identify
wallet envelopes that successfully decrypt with `''`. The result does not change
files. A wallet that does not match the empty credential or cannot be decrypted
is omitted; it must be inspected as damaged or still protected by an unknown
credential. Rotation preserves stored addresses and API-key references, but it
does not retroactively protect backups or revoke existing API tokens.

This re-encrypts the existing wallet file in place, preserving its ID, account
addresses, and API keys. If decryption or writing fails, the operation reports
an error; the new passphrase is never logged. Existing empty-passphrase wallets
can still be accessed with the empty passphrase until explicitly migrated.

Passphrase values beginning with `ows_key_` are reserved for API-agent
credentials and cannot be used for owner passphrases. Signing APIs accept an
explicit `credentialType: 'owner' | 'agent'` argument when a legacy owner
credential may collide with the token prefix.

Wallet, API-key, and policy IDs must be lowercase ASCII identifiers beginning
and ending with a letter or digit; internal dots, underscores, and hyphens are
allowed, but consecutive dots and Windows device names are not. Generated
wallet and API-key UUIDs and the existing lowercase policy slugs remain valid.
Wallet names are not filesystem identifiers and remain free-form.
The identifier limit is 128 bytes for new IDs; legacy uppercase or mixed-case
filenames are readable and reported by `getLegacyIdentifierInventory()` but are
not rewritten automatically. A migration must verify reference collisions before
renaming legacy IDs.

Wallet files created by `@altude/vault` are **byte-for-byte compatible** with those
produced by the `ows` CLI and `@open-wallet-standard/core` Node.js bindings.

## Access model

| Mode  | Credential                  | Policies enforced |
| ----- | --------------------------- | ----------------- |
| Owner | Passphrase                  | No — full access  |
| Agent | OWS API token (`ows_key_*`) | Yes               |

## Usage

```typescript
import { AltudeVault } from '@altude/vault'

const vault = new AltudeVault()

// Create a wallet (owner mode — passphrase required)
const wallet = await vault.createWallet({
  name: 'my-wallet',
  passphrase: 'your-strong-passphrase',
})
console.log('Solana address:', wallet.accounts[0].address)

// Create an API key for agent use
const { token } = await vault.createApiKey({
  name: 'my-agent',
  walletId: wallet.id,
  passphrase: 'your-strong-passphrase',
})

// Sign with the agent token (policies enforced)
const sig = await vault.signMessage(wallet.id, 'Hello Altude', token)
```

See the [monorepo README](https://github.com/AltudePlatform/altude-js) for the full
SDK overview.

## License

MIT
