---
"@altude/core": major
---

Breaking: Solana mnemonic derivation now defaults to SLIP-0010 Ed25519, so existing mnemonics and account indices produce different addresses. To recover a previously derived wallet, use `deriveLegacySolanaKeypair` or `deriveLegacySolanaAddress` with the original mnemonic and index, or pass `LEGACY_BIP32_DERIVATION_SCHEME` explicitly. Verify the recovered address before moving funds; use the new default for new wallets.
