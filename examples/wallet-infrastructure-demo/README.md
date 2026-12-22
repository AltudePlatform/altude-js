# Wallet SDK browser example

Run `pnpm --filter wallet-infrastructure-demo dev` from the repository root,
open the URL printed by Vite, and choose **Mock** or **Live**. Mock is offline
and uses the simulated OTP `246810`. For live mode, enter a **client-safe API
key** and paste the canonical **Dashboard App ID** for that key. The API URL
defaults to `https://api.altude.so` and can be changed for another deployment.
Leave App ID blank only for an operator-configured legacy origin.
Mock sign-in includes short simulated delays so the wallet setup progress is visible.
Do not enter a server-secret key. The key stays in the page's memory and is not
saved by the example.
Live wallet sessions are kept in this tab's session storage. To verify session
restore, reload the same tab, re-enter the API settings, and open the wallet:
it should reconnect without a new OTP.

After closing the wallet, mode and connection settings stay disabled until any
in-flight wallet activity finishes. Closing the modal does not cancel sign-in.

The example uses the API-key-scoped network configuration from the selected
deployment. It uses real backend services: approved wallet operations may
submit real transactions. The browser broker must be deployed and support wallet
access binding v1. For a dashboard-managed app, serve the demo at the exact
verified HTTPS origin and use the App ID from the selected key's SDK setup
snippet. For a local legacy demo, have an operator enroll the exact Vite
origin. The deployment still controls sign-in providers and CORS for unrelated
API routes. An API key alone cannot enroll an origin.

The server's wallet UI configuration determines available methods and SMS
consent. If it is absent, email and broker-discovered social providers are the
only fallbacks; SMS requires server-provided settings and consent copy.
The sample hides the balance and token-account dashboard shortcuts. Lock,
unlock, and sign-out remain available, as does passkey protection on supported
browsers. Use the `localhost` URL printed by Vite for local passkey testing;
WebAuthn does not accept a numeric loopback address as the relying-party ID.
The SDK `dashboardActions` option lets integrators configure these shortcuts
independently.

### Verify a coordinated staging rollout

Use a staging API with the common-database origin migration applied and the
compatible dashboard. Use two test API keys and two separately verified HTTPS
origins. Use Devnet and test identities; no transfer is needed for this check.

1. Copy each dashboard SDK setup snippet into its corresponding demo settings.
   In browser DevTools, verify the first `/config` preflight and request carry
   that app's selector. Sign in, reopen with the same browser storage, verify
   the same wallet address, and sign out. Confirm scoped restore and sign-out
   carry the same selector. If upgrading an operator-configured app, also
   repeat restore and sign-out from an existing session after adding its App ID.
2. With the same test browser, try the other app's ID with the original key,
   then try the original app from the other origin. Neither should reach
   authentication. Confirm no request retries without the selector.
3. While a test session is active, revoke its origin in the dashboard. Verify
   subsequent app-scoped requests are rejected even if the browser reuses a
   successful preflight. Attempt sign-out: the wallet must lock, report an
   unconfirmed sign-out, and keep the original browser key. Reapprove the origin
   and verify sign-out retry and subsequent sign-in to the same address.
4. Verify the approved TeamSpend legacy origin can still complete email OTP
   without the selector. Record the SDK, API and dashboard commits, applied
   migration, and pass/fail for each scenario on the wallet release PR; do not
   include credentials, cookies, OTPs, or session tokens.

The offline browser-test fixture remains available at `/fixture.html`: it uses
simulated authentication and transactions, does not contact the Altude API or
Solana, and uses OTP `246810`.

The wallet package is experimental. See [`packages/wallet/README.md`](../../packages/wallet/README.md)
for SDK and broker setup details.
