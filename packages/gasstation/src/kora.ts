import { ALTUDE_API_URL, AltudeError } from '@altude/core'

type KoraEnvelope = {
  jsonrpc: '2.0'
  id?: string | number | null
}

export type KoraRequest = KoraEnvelope & (
  | { method: 'getPayerSigner' | 'getBlockhash'; params?: readonly [] }
  | { method: 'signAndSendTransaction'; params: { transaction: string; signer_key?: string } }
)

/** Validate a browser-supplied request before forwarding it with a server credential. */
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
  return method === 'signAndSendTransaction' && typeof params === 'object' && params !== null &&
    'transaction' in params && typeof params.transaction === 'string' && params.transaction.length > 0 &&
    (!('signer_key' in params) || params.signer_key === undefined || typeof params.signer_key === 'string')
}

export interface AltudeKoraClientOptions {
  apiKey: string
  baseUrl?: string
  fetch?: typeof fetch
}

/** Server-side transport for the opt-in Devnet Kora endpoint. */
export class AltudeKoraClient {
  readonly #apiKey: string
  readonly #url: string
  readonly #fetch: typeof fetch

  constructor(options: AltudeKoraClientOptions) {
    this.#apiKey = options.apiKey.trim()
    this.#url = `${(options.baseUrl ?? ALTUDE_API_URL).replace(/\/+$/, '')}/api/kora`
    this.#fetch = options.fetch ?? globalThis.fetch
  }

  /** Send once and return the HTTP response untouched, including JSON-RPC errors and signatures. */
  async request(request: KoraRequest, signal?: AbortSignal): Promise<Response> {
    if (!this.#apiKey) {
      throw new AltudeError({ code: 'INVALID_INPUT', message: 'An Altude API key is required for Kora requests.' })
    }
    const body = JSON.stringify(request)
    try {
      return await this.#fetch(this.#url, {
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
          ? 'The Gas Station response was lost; check Devnet before submitting again.'
          : 'Could not reach the Gas Station Kora endpoint.',
        cause,
      })
    }
  }
}
