---
"@altude/core": major
---

Breaking: mnemonic-derived Solana wallets now default to SLIP-0010 Ed25519
derivation, producing different addresses from the previous default. To recover
an existing wallet, use `deriveLegacySolanaKeypair` or
`deriveLegacySolanaAddress`, or explicitly select
`LEGACY_BIP32_DERIVATION_SCHEME` with the original mnemonic and account index.
