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

Use `AltudeKoraClient` on your server with an Altude API key eligible for Gas
Station sponsorship. The key selects the Solana cluster. The browser SDK still
handles passkeys and constructs the JSON-RPC requests. Authenticate your relay
route before forwarding them.
The SDK sends requests to `https://api.altude.so/api/kora`; there is no base URL to configure.

```ts
import { AltudeKoraClient, isKoraRequest } from '@altude/gasstation'

const kora = new AltudeKoraClient({ apiKey: process.env.ALTUDE_API_KEY ?? '' })

export function forwardKora(body: unknown, signal: AbortSignal) {
  if (!isKoraRequest(body)) throw new Error('Invalid Kora request.')
  return kora.request(body, signal)
}
```

The client returns a `Response` without consuming its body or retrying. Check
both the HTTP status and the JSON-RPC body, and preserve error data, including
any transaction signature. If a submission's outcome is uncertain, check its
status on the selected cluster before deciding what to do. Do not send your
Altude API key to the browser.

`isKoraRequest` accepts only ordinary browser relay requests (`getPayerSigner`,
`getBlockhash`, and `signAndSendTransaction` without a route ticket or payout
order). Construct privileged requests on your server after authenticating the
caller and enforcing your application policy. Do not forward arbitrary browser
JSON as a `KoraServerRequest`.

### Metis route preview and submission

```ts
import type { KoraMetisBuildParams, KoraMetisRouteParams } from '@altude/gasstation'

function previewSwap(params: KoraMetisBuildParams) {
  return kora.request({ jsonrpc: '2.0', id: 'preview-1', method: 'buildMetisSwap', params })
}

function validatePreview(params: KoraMetisRouteParams) {
  return kora.request({ jsonrpc: '2.0', id: 'validate-1', method: 'validateMetisSwapRoute', params })
}

function submitApprovedSwap(params: KoraMetisRouteParams) {
  return kora.request({ jsonrpc: '2.0', id: 'swap-1', method: 'signAndSendTransaction', params })
}
```

For preview, supply `wallet` (the LazorKit wallet PDA), `input_mint`,
`output_mint`, `amount` as a decimal base-unit string, `slippage_bps`, and
`max_accounts`. Omit `transaction_version` for Solana v1 or pass `0` for
Solana v0. Pass `lazorkit_program` to select the wallet's on-chain program;
omission selects LazorKit Protocol v2, and Protocol v1 requires separate
API-key opt-in. You can also request `direct_only`, a paired
`platform_fee_bps` and `fee_account`, or (Protocol v1 in Solana v0 only)
`reimbursement_amount` as a decimal USDC base-unit string.

Build the transaction from the returned instructions and, for v0, lookup
tables. Validate using the same API key, `lazorkit_program`, and
`route_ticket`, with `transaction` set to the unsigned transaction in Base64.
Preview and validation both return `sponsorship_enabled: false`; matching a
route does not approve signing or fees. Submit only after the user approves
with their passkey and when the operator has enabled Metis sponsorship.
Use the same route ticket and program with the passkey-approved transaction
(the Altude payer slot remains unsigned). Do not include payer registration.

### Merchant payout and deposit setup

For a two-transfer Mainnet payout, the merchant backend can submit a
`KoraSignedPayoutEnvelope` without supplying Altude tenant or cluster IDs:

```ts
import type { KoraSignedPayoutEnvelope } from '@altude/gasstation'

function submitSignedPayout(transaction: string, orderId: string, payout_order: KoraSignedPayoutEnvelope) {
  return kora.request({
    jsonrpc: '2.0', id: orderId, method: 'signAndSendTransaction',
    params: { transaction, payout_order },
  })
}
```

Send `{ alg: 'Ed25519', keyId, payload, signature }` with the passkey-approved
Base64 transaction. The payload is unpadded Base64url of the exact signed UTF-8
JSON bytes. Include `v: 1`, `network: 'solana:mainnet'`, `orderId`, `owner` (the
vault), `mint` (Mainnet USDC), `transfers` (one `payout` and one `fee`, each with
an exact token account `destination` and base-unit decimal string `amount`),
`issuedAt`, and `expiresAt` (Unix seconds, at most 10 minutes apart). Encode the
detached signature as unpadded Base64url. The amount and destination of each
signed transfer must match the transaction. The fee must be nonzero and equal
to the payout amount in USDC base units divided by 200, rounded down (0.5%).

Register your merchant public key with Altude under `keyId`. The API key
selects the tenant and cluster, and `keyId` selects the public key within that
scope. Specify the fee token account in the signed `fee` transfer; no separate
fee-account configuration is needed for envelopes.

Use the legacy format for standalone setup, vault-funded ATA creation, or
rent reimbursement:

```ts
import type { KoraPayoutOrder } from '@altude/gasstation'

function submitMerchantOrder(transaction: string, payout_order: KoraPayoutOrder) {
  return kora.request({
    jsonrpc: '2.0', id: payout_order.order_id, method: 'signAndSendTransaction',
    params: { transaction, payout_order },
  })
}
```

Pass the passkey-approved transaction in Base64. Use `payout_order` with
`order_id`, `expires_at` (Unix seconds), and `signature` (the merchant's
standard padded Base64 signature). For an existing-account payout with no
rent reimbursement, omit both `version` and `purpose`. For a payout with
account creation or rent reimbursement, add `version: 2`. For standalone
deposit setup, add `purpose: 'setup'` and omit `version`. The merchant signs
separate authorizations for setup and payout; wait for setup confirmation
before building a payout that uses the new account. Do not send a
`route_ticket` with a payout order.

### What the merchant signs for legacy orders

Sign the following exact ASCII text with your merchant Ed25519 key. Use LF
between lines and no trailing LF. Use canonical Base58 addresses and base-10
integers without grouping. Use the Altude catalog cluster ID, not the cluster
name. An order ID is case-sensitive, unique per tenant and cluster, and uses
1–128 ASCII letters, digits, periods, underscores, or hyphens. The authorization
can expire at most 15 minutes in the future.

```text
Altude Kora Payout Order v1
TenantId: {tenant_id}
ClusterId: {catalog_cluster_id}
OrderId: {order_id}
Vault: {lazorkit_vault_address}
DepositTokenAccount: {payout_usdc_token_account}
FeeTokenAccount: {merchant_usdc_fee_token_account}
AmountBaseUnits: {payout_amount_in_usdc_base_units}
ExpiresAtUnixSeconds: {expires_at}
```

For v2, replace the first line with `Altude Kora Payout Order v2` and insert
these lines before `ExpiresAtUnixSeconds`:

```text
DepositAtaOwner: {deposit_owner_or_-}
FeeAtaOwner: {fee_owner_or_-}
RentReimbursementBaseUnits: {rent_reimbursement_or_0}
```

Use `-` for an account the transaction does not create. Payouts debit the
vault's classic SPL USDC account in order: payout, application fee (amount
multiplied by 0.5%, rounded down, and nonzero), then any authorized reimbursement.
Present all amounts and the total debit before passkey approval. Do not reuse a
payout order ID across order versions.

For separate deposit setup, sign this message instead:

```text
Altude Kora Payout Setup v1
TenantId: {tenant_id}
ClusterId: {catalog_cluster_id}
OrderId: {order_id}
Vault: {lazorkit_vault_address}
DepositOwner: {payout_deposit_owner}
DepositTokenAccount: {payout_usdc_token_account}
ExpiresAtUnixSeconds: {expires_at}
```

The setup transaction contains one vault-funded idempotent create for the
canonical classic SPL USDC deposit ATA, with no transfer. Setup and payout can
share the same order ID but each needs its own signature.

For legacy orders, register both the merchant public key and the merchant USDC
fee token account with Altude. For either format, keep the private key on your
server. The SDK does not create merchant signatures or enable sponsorship.
Payouts require an operator-enabled budget.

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
