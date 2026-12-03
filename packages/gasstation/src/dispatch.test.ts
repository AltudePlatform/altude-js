import { afterEach, describe, expect, it, vi } from 'vitest'
import { AltudeGasStation } from './gasstation.js'
import { AltudeHttpClient } from './client.js'
import { AltudeError } from '@altude/core'

const signerAddress = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N'
const recipient = 'So11111111111111111111111111111111111111112'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((finish) => {
    resolve = finish
  })
  return { promise, resolve }
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('real facade and HTTP relay dispatch constraints', () => {
  it.each(['transfer', 'provisioning'] as const)(
    'sends the approved cluster for %s and recognizes a definite server rejection',
    async (operation) => {
      const client = new AltudeHttpClient('dispatch-test', 'https://api.example.test')
      const bodies: unknown[] = []
      vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
        if (url.endsWith('/api/transaction/config')) {
          return Promise.resolve(response({ FeePayer: signerAddress, RpcUrl: 'https://rpc.example.test',
            Token: 'synthetic-token', RpcEnvironment: 'devnet', SolanaClusterId: 7 }))
        }
        expect(new URL(url).pathname).toBe(operation === 'transfer'
          ? '/api/Transaction/send/cluster-bound' : '/api/Account/create/cluster-bound')
        if (typeof init?.body !== 'string') throw new Error('Expected a JSON body')
        bodies.push(JSON.parse(init.body) as unknown)
        return Promise.resolve(response({ error: 'cluster_mismatch' }, 409))
      }))
      const pending = operation === 'transfer'
        ? client.sendTransaction({ transaction: 'synthetic', expectedSolanaClusterId: 7 })
        : client.createAccount({ signedTransaction: 'synthetic', expectedSolanaClusterId: 7 })
      await expect(pending).rejects.toMatchObject({ code: 'RELAY_ERROR' })
      expect(bodies).toEqual([expect.objectContaining({ ExpectedSolanaClusterId: 7 })])
    },
  )

  it('does not refresh configuration or retry a transfer after relay authentication rejection', async () => {
    const client = new AltudeHttpClient('dispatch-test', 'https://api.example.test')
    let requests = 0
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      requests++
      if (url.endsWith('/api/transaction/config')) {
        return Promise.resolve(response({ FeePayer: signerAddress, RpcUrl: 'https://rpc.example.test',
          Token: 'synthetic-token', RpcEnvironment: 'devnet', SolanaClusterId: 7 }))
      }
      return Promise.resolve(response({}, 401))
    }))
    await expect(client.sendTransaction({ transaction: 'synthetic', expectedSolanaClusterId: 7 }))
      .rejects.toMatchObject({ code: 'RELAY_ERROR' })
    expect(requests).toBe(2)
  })

  it('never retries the legacy relay path when an older server lacks the bound route', async () => {
    const client = new AltudeHttpClient('dispatch-test', 'https://api.example.test')
    const paths: string[] = []
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const path = new URL(url).pathname
      if (path === '/api/transaction/config') {
        return Promise.resolve(response({ FeePayer: signerAddress, RpcUrl: 'https://rpc.example.test',
          Token: 'synthetic-token', RpcEnvironment: 'devnet', SolanaClusterId: 7 }))
      }
      paths.push(path)
      return Promise.resolve(response({}, 404))
    }))
    await expect(client.sendTransaction({ transaction: 'synthetic', expectedSolanaClusterId: 7 })).rejects.toThrow('404')
    expect(paths).toEqual(['/api/Transaction/send/cluster-bound'])
  })

  it('does not silently submit an explicit but undefined cluster binding', async () => {
    const client = new AltudeHttpClient('dispatch-test', 'https://api.example.test')
    const fetch = vi.fn().mockResolvedValue(response({ FeePayer: signerAddress, RpcUrl: 'https://rpc.example.test',
      Token: 'synthetic-token', RpcEnvironment: 'devnet' }))
    vi.stubGlobal('fetch', fetch)
    await expect(client.sendTransaction({ transaction: 'synthetic', expectedSolanaClusterId: undefined as never }))
      .rejects.toMatchObject({ code: 'RPC_ERROR' })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.each(['facade', 'http'] as const)('captures the signed payload and approved route at the %s boundary', async (entry) => {
    const gs = new AltudeGasStation({ apiKey: 'dispatch-test', baseUrl: 'https://api.example.test' })
    const release = deferred()
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/api/transaction/config')) {
        return release.promise.then(() => response({ FeePayer: signerAddress, RpcUrl: 'https://rpc.example.test',
          Token: 'synthetic-token', RpcEnvironment: 'devnet', SolanaClusterId: 7 }))
      }
      if (typeof init?.body !== 'string') throw new Error('Expected a JSON body')
      bodies.push(JSON.parse(init.body) as unknown)
      return Promise.resolve(response({ Signature: 'accepted', Status: 'Queued' }))
    }))
    const options = { signedTransaction: 'first', transaction: 'first', expectedSolanaClusterId: 7, amount: 1 }
    const submission = entry === 'facade' ? gs.send(options) : gs.client.sendTransaction(options)
    options.signedTransaction = options.transaction = 'second'
    options.expectedSolanaClusterId = 8
    release.resolve()
    await expect(submission).resolves.toMatchObject({ Signature: 'accepted' })
    expect(bodies).toEqual([{ SignedTransaction: 'first', ExpectedSolanaClusterId: 7 }])
  })

  it.each([
    { Signature: '', Status: '', Message: 'RPC failure', IsValid: true, Errors: null },
    { Signature: '  ', Status: 'Queued' },
    { Status: 'Queued' },
    { Signature: 'unexpected' },
    { Signature: 'unexpected', Status: 'Failed' },
    { Signature: 'unexpected', Status: 'Queued', IsValid: false },
  ])('reports malformed transfer acknowledgments as uncertain: %j', async (body) => {
    const client = new AltudeHttpClient('dispatch-test', 'https://api.example.test')
    let posts = 0
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/transaction/config')) return Promise.resolve(response({
        FeePayer: signerAddress, RpcUrl: 'https://rpc.example.test', Token: 'synthetic-token',
        RpcEnvironment: 'devnet', SolanaClusterId: 7,
      }))
      posts++
      return Promise.resolve(response(body))
    }))
    await expect(client.sendTransaction({ transaction: 'synthetic', expectedSolanaClusterId: 7 }))
      .rejects.toMatchObject({ code: 'RELAY_SUBMISSION_UNCERTAIN' })
    expect(posts).toBe(1)
  })

  it('reads existing token accounts on the exact approved RPC snapshot', async () => {
    const gs = new AltudeGasStation({ apiKey: 'dispatch-test', baseUrl: 'https://api.example.test' })
    const configClusters = [7, 8, 7]
    const rpcHosts: string[] = []
    vi.stubGlobal('fetch', vi.fn((url: string | URL, init?: RequestInit) => {
      const parsed = new URL(url)
      if (parsed.pathname === '/api/transaction/config') {
        const cluster = configClusters.shift()
        return Promise.resolve(response({ FeePayer: signerAddress, RpcUrl: `https://rpc-${String(cluster ?? 0)}.example.test`,
          Token: 'synthetic-token', RpcEnvironment: 'devnet', SolanaClusterId: cluster,
          TokenExpiration: new Date(Date.now() + 10_000).toISOString() }))
      }
      rpcHosts.push(parsed.hostname)
      if (typeof init?.body !== 'string') throw new Error('Expected an RPC JSON body')
      const request = JSON.parse(init.body) as { id: string }
      return Promise.resolve(response({ jsonrpc: '2.0', id: request.id, result: { context: { slot: 1 }, value: {} } }))
    }))
    await expect(gs.createAccount({ expectedSolanaClusterId: 7, signer: { address: signerAddress } }))
      .rejects.toMatchObject({ code: 'RPC_ERROR' })
    expect(rpcHosts).toEqual(['rpc-7.example.test'])
  })

  it.each(['transfer', 'provisioning'] as const)(
    'does not resubmit an accepted %s when its response is lost',
    async (operation) => {
      const client = new AltudeHttpClient('dispatch-test', 'https://api.example.test')
      let accepted = false
      let relayPosts = 0
      const beforeDispatch = vi.fn()
      const onDispatch = vi.fn()
      const fetch = vi.fn((url: string, init?: RequestInit): Promise<Response> => {
        if (url.endsWith('/api/transaction/config')) {
          return Promise.resolve(response({
            FeePayer: signerAddress,
            RpcUrl: 'https://rpc.example.test',
            Token: 'synthetic-token',
            RpcEnvironment: 'devnet',
            TokenExpiration: '2099-01-01T00:00:00Z',
          }))
        }
        if (init?.method === 'POST') {
          accepted = true
          relayPosts += 1
          return Promise.reject(new Error('Synthetic response loss after relay acceptance'))
        }
        return Promise.reject(new Error(`Unexpected HTTP request: ${url}`))
      })
      vi.stubGlobal('fetch', fetch)
      const pending =
        operation === 'transfer'
          ? client.sendTransaction({
              transaction: 'synthetic-base64',
              beforeDispatch,
              onDispatch,
              expectedNetwork: 'devnet',
            })
          : client.createAccount({
              signedTransaction: 'synthetic-base64',
              beforeDispatch,
              onDispatch,
              expectedNetwork: 'devnet',
            })

      const error = await pending.then(
        () => {
          throw new Error('Expected the lost relay response to be reported')
        },
        (reason: unknown) => reason,
      )
      expect(error).toBeInstanceOf(AltudeError)
      if (!(error instanceof AltudeError)) throw error
      expect(error.code).toBe('RELAY_SUBMISSION_UNCERTAIN')
      expect(error.remediation).toContain('Check the transaction status')
      expect(accepted).toBe(true)
      expect(relayPosts).toBe(1)
      expect(beforeDispatch).toHaveBeenCalledOnce()
      expect(onDispatch).toHaveBeenCalledOnce()
    },
  )

  it.each(['transfer', 'provisioning'] as const)(
    'never retries a %s guard error even when its code is RELAY_ERROR',
    async (operation) => {
      const client = new AltudeHttpClient('dispatch-test', 'https://api.example.test')
      const error = new AltudeError({ code: 'RELAY_ERROR', message: 'Cancelled by caller' })
      const beforeDispatch = vi.fn().mockImplementationOnce(() => {
        throw error
      })
      const onDispatch = vi.fn()
      const fetch = vi.fn().mockResolvedValue(
        response({
          FeePayer: signerAddress,
          RpcUrl: 'https://rpc.example.test',
          Token: 'synthetic-token',
          RpcEnvironment: 'devnet',
          TokenExpiration: '2099-01-01T00:00:00Z',
        }),
      )
      vi.stubGlobal('fetch', fetch)
      const pending =
        operation === 'transfer'
          ? client.sendTransaction({
              transaction: 'synthetic-base64',
              beforeDispatch,
              onDispatch,
              expectedNetwork: 'devnet',
            })
          : client.createAccount({
              signedTransaction: 'synthetic-base64',
              beforeDispatch,
              onDispatch,
              expectedNetwork: 'devnet',
            })
      await expect(pending).rejects.toBe(error)
      expect(beforeDispatch).toHaveBeenCalledOnce()
      expect(onDispatch).not.toHaveBeenCalled()
      expect(fetch).toHaveBeenCalledOnce()
      expect(fetch.mock.calls[0]?.[0]).toContain('/api/transaction/config')
    },
  )

  it.each(['transfer', 'provisioning'] as const)(
    'distinguishes explicit %s validation rejection from ambiguous failure',
    async (operation) => {
      const client = new AltudeHttpClient('dispatch-test', 'https://api.example.test')
      let nextResponse = response({
        IsValid: false,
        Status: 'Invalid',
        Message: 'Transaction failed structural validation. See errors for details.',
      }, 400)
      const fetch = vi.fn((url: string) => Promise.resolve(
        url.endsWith('/api/transaction/config')
          ? response({
              FeePayer: signerAddress, RpcUrl: 'https://rpc.example.test',
              Token: 'synthetic-token', RpcEnvironment: 'devnet',
              TokenExpiration: '2099-01-01T00:00:00Z',
            })
          : nextResponse,
      ))
      vi.stubGlobal('fetch', fetch)
      const submit = () => operation === 'transfer'
        ? client.sendTransaction({ transaction: 'synthetic-base64', expectedNetwork: 'devnet' })
        : client.createAccount({ signedTransaction: 'synthetic-base64', expectedNetwork: 'devnet' })
      await expect(submit()).rejects.toMatchObject({ code: 'RELAY_ERROR' })
      nextResponse = response({ error: 'rent_protection_blocked' }, 429)
      await expect(submit()).rejects.toMatchObject({ code: 'RELAY_ERROR' })
      nextResponse = response({ message: 'Unexpected failure' }, 400)
      await expect(submit()).rejects.toMatchObject({ code: 'RELAY_SUBMISSION_UNCERTAIN' })
      nextResponse = response({ error: 'other_rate_limit' }, 429)
      await expect(submit()).rejects.toMatchObject({ code: 'RELAY_SUBMISSION_UNCERTAIN' })
      expect(fetch.mock.calls.filter(([url]) => !url.endsWith('/api/transaction/config'))).toHaveLength(4)
    },
  )

  for (const operation of ['transfer', 'provisioning'] as const) {
    const interleavings = [
      'network-refresh',
      'cancel-post-sign',
      'cancel-auth-refresh',
      'network-fallback',
      'cancel-fallback',
      'cancel-network-retry',
    ] as const
    it.each(interleavings.filter((caseName) => operation === 'provisioning' || caseName !== 'cancel-auth-refresh'))(
      `${operation} prevents unsafe dispatch at %s`, async (interleaving) => {
      const gs = new AltudeGasStation({
        apiKey: 'dispatch-test',
        baseUrl: 'https://api.example.test',
      })
      let network = 'devnet'
      let signed = false
      let cancelled = false
      let pausing = true
      const entered = deferred()
      const release = deferred()
      const relays: string[] = []
      const failure = new Error('Approval cancelled before dispatch')
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) => {
          if (url.startsWith('https://rpc.example.test')) {
            const request: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '')
            if (
              !request ||
              typeof request !== 'object' ||
              !('method' in request) ||
              !('id' in request) ||
              typeof request.method !== 'string' ||
              (typeof request.id !== 'number' && typeof request.id !== 'string')
            )
              throw new Error('Invalid synthetic RPC request')
            if (request.method !== 'getAccountInfo' && request.method !== 'getLatestBlockhash')
              throw new Error(`Unexpected RPC method: ${request.method}`)
            return response({
              jsonrpc: '2.0',
              id: request.id,
              result: {
                context: { slot: 1 },
                value:
                  request.method === 'getAccountInfo'
                    ? null
                    : {
                        blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N',
                        lastValidBlockHeight: 100,
                      },
              },
            })
          }
          if (url.endsWith('/api/transaction/config')) {
            if (
              pausing &&
              ((interleaving === 'cancel-post-sign' && signed) ||
                (interleaving === 'cancel-auth-refresh' && relays.length === 1))
            ) {
              pausing = false
              entered.resolve()
              await release.promise
            }
            return response({
              FeePayer: 'ALTn7gyjm29WthZGgs4z6WVAK2PK5U6w4FAtPg3TPY71',
              RpcUrl: 'https://rpc.example.test',
              Token: 'synthetic-token',
              RpcEnvironment: network,
              TokenExpiration: '2099-01-01T00:00:00Z',
            })
          }
          if (!url.endsWith('/api/Transaction/send') && !url.endsWith('/api/Account/create'))
            throw new Error(`Unexpected HTTP request: ${url}`)
          relays.push(network)
          if (relays.length === 1 && interleaving === 'network-fallback') {
            network = 'mainnet-beta'
            await gs.getConfig(true)
            return response({ Error: 'bad-payload' }, 400)
          }
          if (relays.length === 1 && interleaving === 'cancel-fallback') {
            cancelled = true
            return response({ Error: 'bad-payload' }, 400)
          }
          if (relays.length === 1 && interleaving === 'cancel-network-retry') {
            cancelled = true
            throw new Error('Synthetic network failure')
          }
          if (relays.length === 1 && interleaving !== 'cancel-post-sign') {
            if (interleaving === 'network-refresh') network = 'mainnet-beta'
            return response({ Error: 'expired-token' }, 401)
          }
          return response({ Signature: 'synthetic-relay', Status: 'Success' })
        }),
      )
      const sign = vi.fn(() => {
        signed = true
        return Promise.resolve(new Uint8Array(64).fill(3))
      })
      const constraints = {
        expectedNetwork: 'devnet' as const,
        beforeDispatch: () => {
          if (cancelled) throw failure
        },
      }
      const signer = { address: signerAddress, signTransactionMessage: sign }
      const pending =
        operation === 'transfer'
          ? gs.send({ ...constraints, sourceSigner: signer, toAddress: recipient, amount: 1 })
          : gs.createAccount({ ...constraints, signer, tokens: [recipient] })
      const outcome = pending.then(
        (value) => value,
        (error: unknown) => error,
      )
      if (interleaving === 'cancel-post-sign' || interleaving === 'cancel-auth-refresh') {
        await entered.promise
        expect(relays).toHaveLength(interleaving === 'cancel-post-sign' ? 0 : 1)
        cancelled = true
        release.resolve()
      }
      const error = await outcome
      if (interleaving === 'network-refresh')
        expect(error).toMatchObject({ code: operation === 'transfer' ? 'RELAY_ERROR' : 'RPC_ERROR' })
      else if (
        interleaving === 'network-fallback' ||
        interleaving === 'cancel-fallback' ||
        interleaving === 'cancel-network-retry'
      )
        expect(error).toMatchObject({ code: 'RELAY_SUBMISSION_UNCERTAIN' })
      else expect(error).toBe(failure)
      expect(relays).toEqual(interleaving === 'cancel-post-sign' ? [] : ['devnet'])
      expect(sign).toHaveBeenCalledOnce()
    })
  }
})
