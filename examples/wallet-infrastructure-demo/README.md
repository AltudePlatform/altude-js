# Wallet SDK browser example

**Live mode is legacy/operator-enrolled-origin only.** It does not send a canonical App ID and
cannot exercise dashboard-onboarded merchant app-scoped bootstrap.

Run `pnpm --filter wallet-infrastructure-demo dev` from the repository root,
open the URL printed by Vite, and choose **Mock** or **Live**. Mock is offline
and uses the simulated OTP `246810`. For live mode, enter a **client-safe API
key**. The API URL defaults to `https://api.altude.so` and can be changed for
another deployment.
Mock sign-in includes short simulated delays so the wallet setup progress is visible.
Do not enter a server-secret key. The key stays in the page's memory and is not
saved by the example.

After closing the wallet, mode and connection settings stay disabled until any
in-flight wallet activity finishes. Closing the modal does not cancel sign-in.

The example uses the API-key-scoped network configuration from the selected
deployment. It uses real backend services: approved wallet operations may
submit real transactions. The browser broker must be deployed and support wallet
access binding v1, and an operator must enroll the exact Vite origin and configure
CORS and sign-in providers. An API key alone cannot configure those backend
prerequisites. Service deployment and origin enrollment are not verified by
this example.

The server's wallet UI configuration determines available methods and SMS
consent. If it is absent, email and broker-discovered social providers are the
only fallbacks; SMS requires server-provided settings and consent copy.
The sample hides the balance and token-account dashboard shortcuts. Lock,
unlock, and sign-out remain available, as does passkey protection on supported
browsers. Use the `localhost` URL printed by Vite for local passkey testing;
WebAuthn does not accept a numeric loopback address as the relying-party ID.
The SDK `dashboardActions` option lets integrators configure these shortcuts
independently.

The offline browser-test fixture remains available at `/fixture.html`: it uses
simulated authentication and transactions, does not contact the Altude API or
Solana, and uses OTP `246810`.

The wallet package is experimental. See [`packages/wallet/README.md`](../../packages/wallet/README.md)
for SDK and broker setup details.
