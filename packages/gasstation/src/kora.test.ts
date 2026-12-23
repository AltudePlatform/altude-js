import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { AltudeKoraClient, isKoraRequest, type KoraPayoutOrder, type KoraRequest, type KoraServerRequest } from './index.js'

const send = {
  jsonrpc: '2.0', id: 'send-1', method: 'signAndSendTransaction',
  params: { transaction: 'AQ==', signer_key: 'sponsor' },
} satisfies KoraRequest

const discovery = { jsonrpc: '2.0', id: 0, method: 'getPayerSigner', params: [] } satisfies KoraRequest

const metisBuild = {
  jsonrpc: '2.0', id: 'preview-1', method: 'buildMetisSwap',
  params: { wallet: 'wallet', input_mint: 'input', output_mint: 'output', amount: '9007199254740993', slippage_bps: 50, max_accounts: 32 },
} satisfies KoraServerRequest

const metisBuildV0 = {
  ...metisBuild, id: 'preview-2',
  params: {
    ...metisBuild.params, transaction_version: 0, lazorkit_program: 'protocol-v1', direct_only: true,
    platform_fee_bps: 50, fee_account: 'fee-ata', reimbursement_amount: '30000',
  },
} satisfies KoraServerRequest

const route = { transaction: 'AQ==', route_ticket: 'route-ticket', lazorkit_program: 'protocol-v1' }
const metisValidate = { jsonrpc: '2.0', id: 'validate-1', method: 'validateMetisSwapRoute', params: route } satisfies KoraServerRequest
const metisSubmit = { ...send, id: 'swap-1', params: { ...route, signer_key: 'sponsor' } } satisfies KoraServerRequest

const payoutOrder = { order_id: 'payout-1', expires_at: 4_000_000_000, signature: 'merchant-signature' }
const payoutV1 = { ...send, id: 'payout-1', params: { ...send.params, payout_order: payoutOrder } } satisfies KoraServerRequest
const payoutV2 = {
  ...send, id: 'payout-2', params: { ...send.params, payout_order: { ...payoutOrder, order_id: 'payout-2', version: 2 } },
} satisfies KoraServerRequest
const payoutSetup = {
  ...send, id: 'setup-1', params: { transaction: send.params.transaction, payout_order: { ...payoutOrder, purpose: 'setup' } },
} satisfies KoraServerRequest
const signedPayout = {
  ...send, id: 'signed-payout-1', params: {
    transaction: send.params.transaction,
    payout_order: { alg: 'Ed25519', keyId: 'merchant-key', payload: 'eyJ2IjoxfQ', signature: 'c2ln' },
  },
} satisfies KoraServerRequest

function transport(fetch: typeof globalThis.fetch, apiKey = 'server-test-key') {
  return new AltudeKoraClient({ apiKey, fetch })
}

describe('Kora transport', () => {
  it('posts the original RPC envelope with the server key and preserves the uncertain signature', async () => {
    const envelope = { jsonrpc: '2.0', id: send.id, error: { code: -32000, message: 'Unknown outcome', data: { signature: 'tx' } } }
    const upstream = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(envelope), { status: 503 }))
    const signal = new AbortController().signal
    const response = await transport(upstream).request(send, signal)
    expect(upstream).toHaveBeenCalledTimes(1)
    expect(upstream).toHaveBeenCalledWith('https://api.altude.so/api/kora', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': 'server-test-key' },
      body: JSON.stringify(send), redirect: 'error', signal,
    })
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual(envelope)
  })

  it.each([metisBuild, metisBuildV0, metisValidate, metisSubmit, payoutV1, payoutV2, payoutSetup, signedPayout])(
    'forwards trusted server request $id without converting a disabled feature into success', async request => {
      const disabled = { jsonrpc: '2.0', id: request.id, error: { code: -32006, message: 'Feature disabled' } }
      const upstream = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(disabled)))
      const response = await transport(upstream).request(request)
      expect(upstream).toHaveBeenCalledTimes(1)
      expect(upstream.mock.calls[0]?.[1]?.body).toBe(JSON.stringify(request))
      await expect(response.json()).resolves.toEqual(disabled)
    },
  )

  it('does not type a setup as an extended payout or a merchant order as a route authorization', () => {
    expectTypeOf<{ order_id: string; expires_at: number; signature: string; version: 2; purpose: 'setup' }>()
      .not.toExtend<KoraPayoutOrder>()
    expectTypeOf<Omit<typeof metisSubmit, 'params'> & { params: typeof metisSubmit.params & { payout_order: typeof payoutOrder } }>()
      .not.toExtend<KoraServerRequest>()
    expectTypeOf<Omit<typeof signedPayout, 'params'> & { params: {
      transaction: string; payout_order: typeof signedPayout.params.payout_order & { order_id: string; expires_at: number }
    } }>().not.toExtend<KoraServerRequest>()
  })

  it('does not send the API key to a legacy base URL supplied at runtime', async () => {
    const upstream = vi.fn<typeof fetch>().mockResolvedValue(new Response())
    const legacyOptions = { apiKey: 'server-test-key', baseUrl: 'https://api.example.test', fetch: upstream }
    await new AltudeKoraClient(legacyOptions).request(discovery)
    expect(upstream).toHaveBeenCalledTimes(1)
    expect(upstream.mock.calls[0]?.[0]).toBe('https://api.altude.so/api/kora')
  })

  it.each([send, metisSubmit, payoutV1, payoutV2, payoutSetup, signedPayout])('does not retry a lost response for $id', async request => {
    const upstream = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('connection lost'))
    await expect(transport(upstream).request(request)).rejects.toMatchObject({ code: 'RELAY_SUBMISSION_UNCERTAIN' })
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it.each([discovery, metisBuild, metisValidate])('does not mark a failed read as a submitted transaction ($id)', async request => {
    const upstream = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('connection lost'))
    await expect(transport(upstream).request(request)).rejects.toMatchObject({ code: 'RELAY_ERROR' })
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it('requires an API key instead of entering mock mode', async () => {
    const upstream = vi.fn<typeof fetch>()
    await expect(transport(upstream, ' ').request(discovery)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(upstream).not.toHaveBeenCalled()
  })
})

describe('Kora request guard', () => {
  it('recognizes the three supported SDK requests, including a notification', () => {
    expect(isKoraRequest(send)).toBe(true)
    expect(isKoraRequest({ ...send, params: { ...send.params, legacy_hint: 'ignored' } })).toBe(true)
    expect(isKoraRequest(discovery)).toBe(true)
    expect(isKoraRequest({ jsonrpc: '2.0', method: 'getBlockhash' })).toBe(true)
  })

  it.each([metisBuild, metisValidate, metisSubmit, payoutV1, payoutV2, payoutSetup, signedPayout])(
    'does not forward trusted server request $id from the browser', request => {
      expect(isKoraRequest(request)).toBe(false)
    },
  )

  it.each([
    [null],
    [{ ...discovery, id: {} }],
    [{ ...discovery, jsonrpc: '1.0' }],
    [{ ...discovery, method: 'signTransaction' }],
    [{ ...discovery, params: [1] }],
    [{ ...send, params: { transaction: '' } }],
    [{ ...send, params: { transaction: 'AQ==', signer_key: null } }],
    [{ ...send, params: { ...send.params, route_ticket: null } }],
    [{ ...send, params: { ...send.params, payout_order: null } }],
  ])('rejects a malformed or unsupported request: %j', request => {
    expect(isKoraRequest(request)).toBe(false)
  })
})
