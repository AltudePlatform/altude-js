import { afterEach, describe, expect, it, vi } from 'vitest'
import { AltudeError } from '@altude/core'
import { AltudeHttpClient } from './client.js'

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('approved transfer dispatch', () => {
  it('dispatches an approved transfer on the expected network', async () => {
    const client = new AltudeHttpClient('key', 'https://api.example.test')
    let relays = 0
    const beforeDispatch = vi.fn()
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/transaction/config')) return Promise.resolve(response({
        FeePayer: 'fee', RpcUrl: 'https://rpc.example.test', Token: 'token',
        RpcEnvironment: 'mainnet', TokenExpiration: '2099-01-01T00:00:00Z',
      }))
      if (!url.endsWith('/api/Transaction/send')) throw new Error(`Unexpected request: ${url}`)
      relays++
      return Promise.resolve(response({ Signature: 'success', Status: 'Queued' }))
    }))
    await expect(client.sendTransaction({
      transaction: 'signed', expectedNetwork: 'mainnet-beta', beforeDispatch,
    })).resolves.toMatchObject({ Signature: 'success' })
    expect(beforeDispatch).toHaveBeenCalledOnce()
    expect(relays).toBe(1)
  })

  it.each([
    { name: 'response-lost', kind: 'lost', status: undefined },
    { name: 'unclassified-forbidden', kind: 'http', status: 403 },
    { name: 'bad-request-after-processing', kind: 'http', status: 400 },
    { name: 'unrelated-rate-limit', kind: 'http', status: 429 },
    { name: 'server-error', kind: 'http', status: 500 },
    { name: 'invalid-json', kind: 'invalid-json', status: undefined },
    { name: 'invalid-response', kind: 'invalid-response', status: undefined },
  ] as const)(
    'does not resubmit when relay outcome is uncertain: $name',
    async ({ kind, status }) => {
      const client = new AltudeHttpClient('key', 'https://api.example.test')
      let relays = 0
      let configCalls = 0
      const beforeDispatch = vi.fn()
      vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
        if (url.endsWith('/api/transaction/config')) {
          configCalls++
          return Promise.resolve(response({
            FeePayer: 'fee', RpcUrl: 'https://rpc.example.test', Token: 'token',
            RpcEnvironment: 'devnet', TokenExpiration: '2099-01-01T00:00:00Z',
          }))
        }
        if (!url.endsWith('/api/Transaction/send')) throw new Error(`Unexpected request: ${url}`)
        relays++
        expect(init?.body).toBe(JSON.stringify({ SignedTransaction: 'signed' }))
        if (kind === 'lost') return Promise.reject(new Error('Response lost after acceptance'))
        if (kind === 'invalid-json') return Promise.resolve(new Response('not json'))
        if (kind === 'invalid-response') return Promise.resolve(response({}))
        return Promise.resolve(response({ Error: 'failure' }, status))
      }))
      await expect(client.sendTransaction({
        transaction: 'signed', expectedNetwork: 'devnet', beforeDispatch,
      })).rejects.toMatchObject({
        code: 'RELAY_SUBMISSION_UNCERTAIN',
        message: 'The relay submission outcome is uncertain; the transaction may have been submitted.',
        remediation: 'Check the transaction status on the approved network before deciding whether to submit again. Do not retry automatically.',
      })
      expect(relays).toBe(1)
      expect(configCalls).toBe(2)
      expect(beforeDispatch).toHaveBeenCalledOnce()
    },
  )

  it.each([
    ['empty exception response', { Signature: '', Status: '', Message: 'RPC failure', IsValid: true, Errors: null }],
    ['blank signature', { Signature: '  ', Status: 'Queued' }],
    ['status without signature', { Status: 'Queued' }],
    ['signature without status', { Signature: 'unexpected' }],
    ['failed status with signature', { Signature: 'unexpected', Status: 'Failed' }],
    ['invalid status with signature', { Signature: 'unexpected', Status: 'Invalid', IsValid: false }],
  ] as const)(
    'reports an invalid success acknowledgment as uncertain: %s',
    async (_name, body) => {
      const client = new AltudeHttpClient('key', 'https://api.example.test')
      let relays = 0
      vi.stubGlobal('fetch', vi.fn((url: string) => {
        if (url.endsWith('/api/transaction/config')) return Promise.resolve(response({
          FeePayer: 'fee', RpcUrl: 'https://rpc.example.test', Token: 'token',
          RpcEnvironment: 'devnet', TokenExpiration: '2099-01-01T00:00:00Z',
        }))
        if (!url.endsWith('/api/Transaction/send')) throw new Error(`Unexpected request: ${url}`)
        relays++
        return Promise.resolve(response(body))
      }))
      await expect(client.sendTransaction({ transaction: 'signed' })).rejects.toMatchObject({
        code: 'RELAY_SUBMISSION_UNCERTAIN',
      })
      expect(relays).toBe(1)
    },
  )

  async function expectPreProcessingRejection(status: number, body: unknown): Promise<void> {
    const client = new AltudeHttpClient('key', 'https://api.example.test')
    let relays = 0
    let configCalls = 0
    const beforeDispatch = vi.fn()
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/api/transaction/config')) {
        configCalls++
        return Promise.resolve(response({
          FeePayer: 'fee', RpcUrl: 'https://rpc.example.test', Token: 'token',
          RpcEnvironment: 'devnet', TokenExpiration: '2099-01-01T00:00:00Z',
        }))
      }
      if (!url.endsWith('/api/Transaction/send')) throw new Error(`Unexpected request: ${url}`)
      relays++
      expect(init?.body).toBe(JSON.stringify({ SignedTransaction: 'signed' }))
      return Promise.resolve(response(body, status))
    }))
    const rejection = await client.sendTransaction({
      transaction: 'signed', expectedNetwork: 'devnet', beforeDispatch,
    }).then(
      () => { throw new Error('Expected the relay to reject the request.') },
      (error: unknown) => error,
    )
    expect(rejection).toBeInstanceOf(AltudeError)
    if (!(rejection instanceof AltudeError)) throw new Error('Expected a typed relay error.')
    expect(rejection.code).toBe('RELAY_ERROR')
    expect(rejection.message).toContain('rejected the transaction before processing')
    expect(rejection.remediation).toContain('Correct the rejected request')
    expect(relays).toBe(1)
    expect(configCalls).toBe(2)
    expect(beforeDispatch).toHaveBeenCalledOnce()
  }

  it('classifies API authorization rejection without resubmitting', async () => {
    await expectPreProcessingRejection(401, { error: 'API key or valid access code is required.' })
  })

  it('classifies the explicit invalid-request response without resubmitting', async () => {
    await expectPreProcessingRejection(400, 'Invalid transaction request.')
  })

  it('classifies API structural validation failure without resubmitting', async () => {
    await expectPreProcessingRejection(400, {
      Signature: '', Status: 'Invalid', IsValid: false,
      Message: 'Transaction failed structural validation. See errors for details.',
      Errors: [{ Code: 'missing_blockhash', Message: 'Missing blockhash', Field: 'message.recentBlockhash' }],
    })
  })

  it('classifies rent protection rejection without resubmitting', async () => {
    await expectPreProcessingRejection(429, {
      error: 'rent_protection_blocked', ownerPublicKey: 'owner', mintPublicKey: 'mint',
      message: 'Rent protection blocked the transaction.',
    })
  })

  it('does not classify a partial validation failure as a proven rejection', async () => {
    const client = new AltudeHttpClient('key', 'https://api.example.test')
    let relays = 0
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/transaction/config')) return Promise.resolve(response({
        FeePayer: 'fee', RpcUrl: 'https://rpc.example.test', Token: 'token',
        RpcEnvironment: 'devnet', TokenExpiration: '2099-01-01T00:00:00Z',
      }))
      if (!url.endsWith('/api/Transaction/send')) throw new Error(`Unexpected request: ${url}`)
      relays++
      return Promise.resolve(response({ IsValid: false, Status: 'Invalid' }, 400))
    }))
    await expect(client.sendTransaction({ transaction: 'signed' })).rejects.toMatchObject({
      code: 'RELAY_SUBMISSION_UNCERTAIN',
    })
    expect(relays).toBe(1)
  })

  it('rejects a network change before dispatch', async () => {
    const client = new AltudeHttpClient('key', 'https://api.example.test')
    let configCalls = 0
    let relays = 0
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/transaction/config')) {
        configCalls++
        return Promise.resolve(response({
          FeePayer: 'fee', RpcUrl: 'https://rpc.example.test', Token: 'token',
          RpcEnvironment: configCalls === 1 ? 'devnet' : 'mainnet-beta', TokenExpiration: '2099-01-01T00:00:00Z',
        }))
      }
      relays++
      throw new Error(`Unexpected request: ${url}`)
    }))
    await expect(client.sendTransaction({
      transaction: 'signed', expectedNetwork: 'devnet',
    })).rejects.toMatchObject({ code: 'RPC_ERROR' })
    expect(relays).toBe(0)
  })

  it('preserves normal config network retries before relay dispatch', async () => {
    const client = new AltudeHttpClient('key', 'https://api.example.test')
    let configCalls = 0
    let relays = 0
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/transaction/config')) {
        configCalls++
        if (configCalls === 1) return Promise.reject(new Error('Network failed'))
        return Promise.resolve(response({
          FeePayer: 'fee', RpcUrl: 'https://rpc.example.test', Token: 'token',
          RpcEnvironment: 'devnet', TokenExpiration: '2099-01-01T00:00:00Z',
        }))
      }
      relays++
      return Promise.resolve(response({ Signature: 'success', Status: 'Queued' }))
    }))
    await expect(client.sendTransaction({ transaction: 'signed', expectedNetwork: 'devnet' }))
      .resolves.toMatchObject({ Signature: 'success' })
    expect(configCalls).toBe(3)
    expect(relays).toBe(1)
  })

  it('does not fallback when the guard itself throws a relay error', async () => {
    const client = new AltudeHttpClient('key', 'https://api.example.test')
    const failure = new AltudeError({ code: 'RELAY_ERROR', message: 'Cancelled' })
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(response({
      FeePayer: 'fee', RpcUrl: 'https://rpc.example.test', Token: 'token',
      RpcEnvironment: 'devnet', TokenExpiration: '2099-01-01T00:00:00Z',
    })))
    vi.stubGlobal('fetch', fetch)
    await expect(client.sendTransaction({
      transaction: 'signed', expectedNetwork: 'devnet', beforeDispatch: () => { throw failure },
    })).rejects.toBe(failure)
    expect(fetch.mock.calls.every(([url]) => String(url).endsWith('/api/transaction/config'))).toBe(true)
  })
})
