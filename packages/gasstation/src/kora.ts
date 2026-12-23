import { ALTUDE_API_URL, AltudeError } from '@altude/core'

const KORA_URL = `${ALTUDE_API_URL}/api/kora`

type KoraEnvelope = {
  jsonrpc: '2.0'
  id?: string | number | null
}

type KoraTransactionParams = { transaction: string; signer_key?: string }

/** The ordinary Lazorkit RPC methods that can be forwarded from an untrusted browser. */
export type KoraRequest = KoraEnvelope & (
  | { method: 'getPayerSigner' | 'getBlockhash'; params?: readonly [] }
  | { method: 'signAndSendTransaction'; params: KoraTransactionParams & { route_ticket?: never; payout_order?: never } }
)

export type KoraMetisBuildParams = {
  wallet: string
  input_mint: string
  output_mint: string
  /** Decimal string in base units. */
  amount: string
  slippage_bps: number
  max_accounts: number
  direct_only?: boolean
} & (
  | { platform_fee_bps?: 0; fee_account?: never }
  | { platform_fee_bps: number; fee_account: string }
) & (
  | { transaction_version?: 0 | 1; lazorkit_program?: string; reimbursement_amount?: never }
  | { transaction_version: 0; lazorkit_program: string; reimbursement_amount: string }
)

export type KoraMetisRouteParams = {
  transaction: string
  route_ticket: string
  /** Use the program selected at build time. Omission selects LazorKit Protocol v2. */
  lazorkit_program?: string
}

export type KoraPayoutOrder = {
  order_id: string
  /** Unix time in seconds. */
  expires_at: number
  /** Merchant authorization signature as standard padded Base64. */
  signature: string
  alg?: never
  keyId?: never
  payload?: never
} & (
  | { version?: never; purpose?: never }
  | { version: 2; purpose?: never }
  | { version?: never; purpose: 'setup' }
)

/** Merchant-signed payout order. The API key selects the tenant and cluster. */
export type KoraSignedPayoutEnvelope = {
  alg: 'Ed25519'
  keyId: string
  /** Unpadded Base64url of the exact signed UTF-8 JSON bytes. */
  payload: string
  /** Detached Ed25519 signature as unpadded Base64url. */
  signature: string
  order_id?: never
  expires_at?: never
  version?: never
  purpose?: never
}

/** Requests constructed by a trusted server, not accepted by the browser proxy guard. */
export type KoraServerRequest = KoraRequest | (KoraEnvelope & { id: string | number | null } & (
  | { method: 'buildMetisSwap'; params: KoraMetisBuildParams }
  | { method: 'validateMetisSwapRoute'; params: KoraMetisRouteParams }
  | { method: 'signAndSendTransaction'; params: KoraTransactionParams & KoraMetisRouteParams & { payout_order?: never } }
  | { method: 'signAndSendTransaction'; params: KoraTransactionParams & { payout_order: KoraPayoutOrder | KoraSignedPayoutEnvelope; route_ticket?: never } }
))

/** Validate parsed browser JSON before forwarding it with a server credential. */
export function isKoraRequest(value: unknown): value is KoraRequest {
  if (typeof value !== 'object' || value === null || !('jsonrpc' in value) || value.jsonrpc !== '2.0') return false
  const id = 'id' in value ? value.id : undefined
  const params = 'params' in value ? value.params : undefined
  const method = 'method' in value ? value.method : undefined
  if (id !== undefined && id !== null && typeof id !== 'string' &&
      !(typeof id === 'number' && Number.isFinite(id))) return false
  if (method === 'getPayerSigner' || method === 'getBlockhash') {
    return params === undefined || (Array.isArray(params) && params.length === 0)
  }
  return method === 'signAndSendTransaction' && typeof params === 'object' && params !== null && !Array.isArray(params) &&
    !('route_ticket' in params) && !('payout_order' in params) &&
    'transaction' in params && typeof params.transaction === 'string' && params.transaction.length > 0 &&
    (!('signer_key' in params) || params.signer_key === undefined || typeof params.signer_key === 'string')
}

export interface AltudeKoraClientOptions {
  apiKey: string
  fetch?: typeof fetch
}

/** Server-side transport for Kora on the Solana cluster selected by the API key. */
export class AltudeKoraClient {
  readonly #apiKey: string
  readonly #fetch: typeof fetch

  constructor(options: AltudeKoraClientOptions) {
    this.#apiKey = options.apiKey.trim()
    this.#fetch = options.fetch ?? globalThis.fetch
  }

  /** Send once and return the HTTP response untouched, including JSON-RPC errors and signatures. */
  async request(request: KoraServerRequest, signal?: AbortSignal): Promise<Response> {
    if (!this.#apiKey) {
      throw new AltudeError({ code: 'INVALID_INPUT', message: 'An Altude API key is required for Kora requests.' })
    }
    const body = JSON.stringify(request)
    try {
      return await this.#fetch(KORA_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': this.#apiKey },
        redirect: 'error',
        body,
        ...(signal ? { signal } : {}),
      })
    } catch (cause) {
      const isSubmission = request.method === 'signAndSendTransaction' && request.id !== undefined
      throw new AltudeError({
        code: isSubmission ? 'RELAY_SUBMISSION_UNCERTAIN' : 'RELAY_ERROR',
        message: isSubmission
          ? 'The Gas Station response was lost; check the transaction on the selected cluster before submitting again.'
          : 'Could not reach the Gas Station Kora endpoint.',
        cause,
      })
    }
  }
}
