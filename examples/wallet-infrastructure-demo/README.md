# Wallet SDK browser fixture

This offline fixture exercises the experimental `@altude/wallet` managed UI.
It uses simulated authentication and transactions; it does not contact the
Altude API or submit to Solana. The simulated OTP is `246810`.

Run `pnpm --filter wallet-infrastructure-demo dev` from the repository root.
For the live reference application, see the
[Embedded Wallet Demo](https://github.com/AltudePlatform/Embedded-wallet-demo).
SDK integration details are in [`packages/wallet/README.md`](../../packages/wallet/README.md).
