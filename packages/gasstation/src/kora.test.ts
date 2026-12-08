import { describe, expect, it, vi } from 'vitest'
import { AltudeKoraClient, isKoraRequest, type KoraRequest } from './index.js'

const send = {
  jsonrpc: '2.0', id: 'send-1', method: 'signAndSendTransaction',
  params: { transaction: 'AQ==', signer_key: 'sponsor' },
} satisfies KoraRequest

const discovery = { jsonrpc: '2.0', id: 0, method: 'getPayerSigner', params: [] } satisfies KoraRequest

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

  it('does not send the API key to a legacy base URL supplied at runtime', async () => {
    const upstream = vi.fn<typeof fetch>().mockResolvedValue(new Response())
    const legacyOptions = { apiKey: 'server-test-key', baseUrl: 'https://api.example.test', fetch: upstream }
    await new AltudeKoraClient(legacyOptions).request(discovery)
    expect(upstream).toHaveBeenCalledTimes(1)
    expect(upstream.mock.calls[0]?.[0]).toBe('https://api.altude.so/api/kora')
  })

  it('does not retry or mask a submission when the response is lost', async () => {
    const upstream = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('connection lost'))
    await expect(transport(upstream).request(send)).rejects.toMatchObject({ code: 'RELAY_SUBMISSION_UNCERTAIN' })
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it('reports a failed read without marking it as a submitted transaction', async () => {
    const upstream = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('connection lost'))
    await expect(transport(upstream).request(discovery)).rejects.toMatchObject({ code: 'RELAY_ERROR' })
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
    expect(isKoraRequest(discovery)).toBe(true)
    expect(isKoraRequest({ jsonrpc: '2.0', method: 'getBlockhash' })).toBe(true)
  })

  it.each([
    [null],
    [{ ...discovery, id: {} }],
    [{ ...discovery, jsonrpc: '1.0' }],
    [{ ...discovery, method: 'signTransaction' }],
    [{ ...discovery, params: [1] }],
    [{ ...send, params: { transaction: '' } }],
    [{ ...send, params: { transaction: 'AQ==', signer_key: null } }],
  ])('rejects a malformed or unsupported request: %j', request => {
    expect(isKoraRequest(request)).toBe(false)
  })
})
