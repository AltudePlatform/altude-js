/**
 * Solana RPC client wrapper using @solana/rpc + Gill utilities.
 * Uses the node URL and JWT returned by Altude's transaction config API.
 */

import type { createSolanaRpc, Rpc, SolanaRpcApi } from '@solana/rpc'
import type { createSolanaClient, ModifiedClusterUrl, SolanaClient } from 'gill'
import { AltudeError } from './errors.js'
import type { SolanaNetwork } from './types.js'

export type { SolanaNetwork }

type SolanaRpcHeaders = NonNullable<NonNullable<Parameters<typeof createSolanaClient>[0]['rpcConfig']>['headers']>

export interface AltudeClientConfig {
  /** RPC URL returned by the Altude transaction config API. */
  rpcUrl: string
  /** Short-lived RPC JWT returned by the Altude transaction config API. */
  rpcToken: string
  /** Additional headers to include on all RPC calls. */
  rpcHeaders?: SolanaRpcHeaders
}

/** Altude's versioned Solana RPC plus the lazy Gill helpers. */
export interface AltudeRpcClient extends Readonly<Omit<SolanaClient<ModifiedClusterUrl>, 'rpc'>> {
  rpc: Rpc<SolanaRpcApi>
}

/**
 * Create a Solana client from Altude's API-key-scoped RPC config.
 */
export function createAltudeClientWith(
  createRpc: typeof createSolanaRpc,
  createClient: typeof createSolanaClient,
  config: AltudeClientConfig,
): AltudeRpcClient {
  const url = validateRpcUrl(config.rpcUrl)
  const token = validateRpcToken(config.rpcToken)
  const headers: SolanaRpcHeaders = {
    ...(config.rpcHeaders ?? {}),
    Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
  }

  const rpcConfig = { headers }
  const rpc = createRpc(url, rpcConfig)
  let fullClient: SolanaClient<ModifiedClusterUrl> | undefined

  const getFullClient = () => {
    fullClient ??= createClient({
      urlOrMoniker: url,
      rpcConfig,
    })
    return fullClient
  }

  return {
    rpc,
    get rpcSubscriptions() {
      return getFullClient().rpcSubscriptions
    },
    get sendAndConfirmTransaction() {
      return getFullClient().sendAndConfirmTransaction
    },
    get simulateTransaction() {
      return getFullClient().simulateTransaction
    },
  }
}

function validateRpcUrl(rpcUrl: unknown): string {
  if (typeof rpcUrl !== 'string') {
    throw new AltudeError({
      code: 'RPC_ERROR',
      message: 'Altude transaction config returned an invalid RPC URL.',
      remediation: 'Verify the API key cluster configuration and request fresh transaction config.',
    })
  }

  const value = rpcUrl.trim()
  let parsedUrl: URL
  try {
    parsedUrl = new URL(value)
  } catch (cause) {
    throw new AltudeError({
      code: 'RPC_ERROR',
      message: 'Altude transaction config returned an invalid RPC URL.',
      remediation: 'Verify the API key cluster configuration and request fresh transaction config.',
      cause,
    })
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new AltudeError({
      code: 'RPC_ERROR',
      message: 'Altude transaction config returned an unsupported RPC URL protocol.',
      remediation: 'Configure the API key cluster with an HTTP or HTTPS RPC URL.',
    })
  }

  return value
}

function validateRpcToken(rpcToken: unknown): string {
  if (typeof rpcToken !== 'string') {
    throw new AltudeError({
      code: 'RPC_ERROR',
      message: 'Altude transaction config did not return a usable RPC JWT.',
      remediation: 'Request fresh transaction config with a valid API key.',
    })
  }

  const value = rpcToken.trim()
  if (!value || value === 'jwt_unavailable') {
    throw new AltudeError({
      code: 'RPC_ERROR',
      message: 'Altude transaction config did not return a usable RPC JWT.',
      remediation: 'Request fresh transaction config with a valid API key.',
    })
  }
  return value
}
