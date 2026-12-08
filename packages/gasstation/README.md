# @altude/gasstation

Gasless Solana transaction relay via the Altude relay API.

`@altude/gasstation` lets you build, submit, and query Solana transactions where
the Altude relay pays the network fee. It works with an application-provided
signer or with pre-signed transaction bytes. Account balance and account-info
lookups use the Altude-configured Solana RPC client instead of relay HTTP
endpoints.

## Install

```bash
pnpm add @altude/gasstation
# or
npm install @altude/gasstation
```

You'll need an Altude API key. Get one at
[altude.io](https://altude.io) (or set `ALTUDE_API_KEY_DEVNET` for devnet
testing).

## React Native

The package includes a dedicated React Native/Hermes entrypoint selected by
Metro. HTTP operations and transaction-building flows use React Native-safe
Gill and Solana program entrypoints and do not require global `Buffer` or
`DOMException` polyfills. No Metro `extraNodeModules` override for Gill is
needed.

## Usage

```typescript
import { AltudeGasStation } from '@altude/gasstation'

const gasStation = new AltudeGasStation({
  apiKey: process.env.ALTUDE_API_KEY!,
  network: 'devnet',
})

// Resolves RpcUrl and the short-lived RPC JWT from /api/transaction/config.
await gasStation.init()

// Recent blockhash from the relay
const { blockhash } = await gasStation.getBlockhash()

// Native + SPL balances via the Altude-configured RPC client
const balance = await gasStation.getBalance({
  address: 'YOUR_WALLET_ADDRESS',
})
console.log('Balance:', balance.uiAmount, 'SOL')

// Send a gasless SOL transfer (SDK builds + signs the transaction)
const sig = await gasStation.send({
  sourceSigner: yourSigner,
  destination: 'RECIPIENT_ADDRESS',
  lamports: 1_000_000n,
})

// Or pass a fully signed transaction (relay only submits it)
const sig2 = await gasStation.send({
  signedTransaction: preSignedTxBytes,
})

// Create a WSOL associated token account when it is missing.
// Existing accounts return a successful response without signing or relaying.
const accountResult = await gasStation.createAccount({
  account: yourSigner.address,
  signer: yourSigner,
})
```

For `send` and `AltudeHttpClient.sendTransaction`, the SDK submits the
canonical `SignedTransaction` payload only once. A response that the API
contract identifies as a pre-processing rejection (unauthorized request,
explicit invalid request, structural validation failure, or rent protection
block) throws `RELAY_ERROR`. A lost, invalid, or other non-success response
throws `RELAY_SUBMISSION_UNCERTAIN`
because the transaction may have been submitted. Check its status on the
intended network before deciding whether to submit again; do not retry
automatically. A successful relay acknowledgment requires `Status: "Queued"`
and a non-empty signature; a malformed success response is uncertain.

## Lazorkit and Kora

Use `AltudeKoraClient` on your server with a Devnet API key enrolled for
Lazorkit sponsorship. The browser SDK still handles passkeys and constructs
the JSON-RPC requests. Authenticate your relay route before forwarding them.
The SDK sends requests to `https://api.altude.so/api/kora`; there is no base URL to configure.

```ts
import { AltudeKoraClient, isKoraRequest } from '@altude/gasstation'

const kora = new AltudeKoraClient({ apiKey: process.env.ALTUDE_API_KEY ?? '' })

export function forwardKora(body: unknown, signal: AbortSignal) {
  if (!isKoraRequest(body)) throw new Error('Invalid Kora request.')
  return kora.request(body, signal)
}
```

The client returns a `Response` without consuming its body or retrying. Keep
the HTTP status and JSON-RPC error data (including a transaction signature,
if present). If a send's outcome is uncertain, check Devnet before trying
again. Do not send your Altude API key to the browser.

## What's included

- `AltudeGasStation` — high-level client (`send`, `createAccount`, `closeAccount`,
  `getBalance`, `getAccountInfo`, `getHistory`, `swap`, `getBlockhash`, …).
- `AltudeHttpClient`, `createAltudeDevnetClient`, `createAltudeMainnetClient`
  — low-level relay client plus RPC-backed account lookup helpers.
- `ALTUDE_FEE_PAYER` — the relay's fee-payer address.

RPC operations require an API key. The SDK always uses the node URL and JWT
returned by Altude's transaction config API and never falls back to a public
Solana endpoint.

Approval interfaces should capture `SolanaClusterId` from `/api/transaction/config`
when presenting the approval, then pass it as `expectedSolanaClusterId` to
`send` or `createAccount`. The SDK rejects missing or mismatched cluster config
before signing or dispatch, including on an authentication refresh retry. Bound
submissions use dedicated relay routes that reject a mismatch before queueing
and do not fall back to legacy routes if an older server lacks support.
`expectedNetwork` remains a separate `RpcEnvironment` check; it cannot
distinguish clusters on the same network. Deploy enforcing API code to all
serving instances before enabling cluster-bound clients. Transfer and
provisioning requests use one canonical payload and are never automatically
resubmitted after an ambiguous transport or relay failure. Such failures return
`RELAY_SUBMISSION_UNCERTAIN`; check transaction status on the selected network
before a new explicit user action. An optional synchronous `beforeDispatch`
guard on either method can reject cancelled approvals after the final
configuration await and before every allowed HTTP dispatch. Its error
propagates to the caller without resubmission.

See the [monorepo README](https://github.com/AltudePlatform/altude-js) for the full
SDK overview.

## License

MIT
