import { AltudeGasStation } from '@altude/gasstation'
import type {
  BalanceResponse,
  ConfigResponse,
  CreateAccountOptions,
  CreateAccountResponse,
  GaslessTransactionSigner,
  GetAccountInfoOptions,
  GetAccountInfoResponse,
  GetBalanceOptions,
  GetHistoryOptions,
  GetHistoryResponse,
  SendOptions,
  SendTransactionResponse,
} from '@altude/gasstation'
import {
  AltudeWallet,
  mountWalletUI,
} from '@altude/wallet'
import type { ExternalWalletProvider } from '@altude/wallet'
import './styles.css'

const DEMO_CODE = '246810'
const DEMO_CLUSTER_ID = 1

class DemoGasStation extends AltudeGasStation {
  constructor(apiKey: string) {
    super({
      apiKey,
      network: 'devnet',
      baseUrl: 'https://gas-station.demo.invalid',
    })
  }

  override async getConfig(_forceRefresh = false): Promise<ConfigResponse> {
    return {
      FeePayer: '11111111111111111111111111111111',
      RpcUrl: 'https://rpc.demo.invalid',
      Token: 'simulated-only',
      TokenExpiration: null,
      RpcEnvironment: 'devnet',
      SolanaClusterId: DEMO_CLUSTER_ID,
    }
  }

  private async simulate(
    signer: GaslessTransactionSigner | undefined,
    details: Record<string, unknown>,
    options: Pick<SendOptions, 'expectedNetwork' | 'expectedSolanaClusterId' | 'beforeDispatch'>,
  ): Promise<string> {
    if (options.expectedNetwork && options.expectedNetwork !== 'devnet')
      throw new Error('Simulated network is devnet.')
    if (options.expectedSolanaClusterId !== undefined && options.expectedSolanaClusterId !== DEMO_CLUSTER_ID)
      throw new Error('Simulated cluster does not match approval.')
    const sign = signer?.signTransactionMessage ?? signer?.sign
    if (!sign || !signer) throw new Error('Simulation requires a transaction signer.')
    const message = new TextEncoder().encode(JSON.stringify({
      domain: 'altude-wallet-demo-simulation-v1',
      network: 'devnet',
      solanaClusterId: DEMO_CLUSTER_ID,
      signer: signer.address,
      ...details,
    }))
    const signature = await sign.call(signer, message)
    options.beforeDispatch?.()
    return btoa(String.fromCharCode(...signature))
  }

  override async send(options: SendOptions): Promise<SendTransactionResponse> {
    if (options.signedTransaction) throw new Error('Pre-signed transactions are not supported in simulation.')
    if (options.account && options.account !== options.sourceSigner?.address)
      throw new Error('Simulation account must match the signer.')
    const signature = await this.simulate(options.sourceSigner, {
      operation: 'transfer',
      recipient: options.toAddress ?? options.to,
      amount: options.amount,
      token: options.token ?? null,
    }, options)
    return {
      Signature: signature,
      Status: 'Success',
      Message: 'Simulated only. No transaction was sent to Solana.',
    }
  }

  override async createAccount(
    options: CreateAccountOptions = {},
    signer?: GaslessTransactionSigner,
  ): Promise<CreateAccountResponse> {
    const selectedSigner = signer ?? options.signer
    if (options.account && options.account !== selectedSigner?.address)
      throw new Error('Simulation account must match the signer.')
    const signature = await this.simulate(selectedSigner, {
      operation: 'provision',
      tokens: options.tokens ?? [],
    }, options)
    return {
      Signature: signature,
      Status: 'Success',
      Message: 'Simulated token account creation. No transaction was sent to Solana.',
    }
  }

  override async getBalance(options: GetBalanceOptions): Promise<BalanceResponse> {
    return {
      address: options.address ?? options.account ?? '',
      lamports: 125_000_000,
      uiAmount: 0.125,
    }
  }

  override async getAccountInfo(options: GetAccountInfoOptions): Promise<GetAccountInfoResponse> {
    return { account: options.account ?? options.accountAddress ?? '', demo: true }
  }

  override async getHistory(options: GetHistoryOptions): Promise<GetHistoryResponse> {
    return {
      data: [],
      page: options.page ?? 1,
      pageSize: options.pageSize ?? 10,
      limit: options.limit ?? 10,
      offset: options.offset ?? 0,
      total: 0,
    }
  }
}

async function demoApiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.endsWith('/api/EmbeddedWallet/auth0')) {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    const accessToken =
      typeof body === 'object' && body !== null && 'accessToken' in body
        ? body.accessToken
        : undefined
    const walletAddress =
      typeof body === 'object' && body !== null && 'walletAddress' in body
        ? body.walletAddress
        : undefined
    const userId =
      typeof accessToken === 'string' && accessToken.startsWith('demo-token:')
        ? `demo-user:${accessToken.slice('demo-token:'.length)}`
        : 'wallet-demo-user'
    const identifier =
      typeof accessToken === 'string' && accessToken.startsWith('demo-token:')
        ? decodeURIComponent(accessToken.slice('demo-token:'.length))
        : undefined
    const contact = identifier?.includes('@')
      ? { email: identifier }
      : identifier?.startsWith('+')
        ? { phoneNumber: identifier }
        : {}
    return jsonResponse({
      success: true,
      sessionToken: 'demo-only-session-token',
      user: { id: userId, walletAddress, ...contact },
    })
  }
  if (url.endsWith('/api/EmbeddedWallet/session')) {
    return jsonResponse({ isAuthenticated: false })
  }
  if (url.endsWith('/api/EmbeddedWallet/signout')) {
    return jsonResponse({ success: true })
  }
  throw new Error(`The demo API has no simulated response for ${url}.`)
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json' },
  })
}

export function createDemoWallet(
  apiKey: string,
  apiBaseUrl: string,
  externalWallets: readonly ExternalWalletProvider[],
): AltudeWallet {
  return new AltudeWallet({
    apiKey,
    apiBaseUrl,
    network: 'devnet',
    externalWallets,
    auth: {
      async startOtp() {
        // This demo never sends a real email or text message.
      },
      async verifyOtp(_channel, identifier, code) {
        if (code.trim() !== DEMO_CODE) {
          throw new Error(`Use the demo verification code ${DEMO_CODE}.`)
        }
        return {
          accessToken: `demo-token:${encodeURIComponent(identifier.trim().toLowerCase())}`,
          identityKey: `wallet-demo:${identifier.trim().toLowerCase()}`,
        }
      },
    },
    fetch: demoApiFetch,
    gasStation: new DemoGasStation(apiKey),
  })
}

const root = document.querySelector<HTMLElement>('#root')
if (!root) throw new Error('Could not find the fixture root.')
root.innerHTML = `<main><h1>Wallet SDK fixture</h1><p>Simulated only. OTP: ${DEMO_CODE}</p><button type="button">Open wallet</button></main>`
const button = root.querySelector<HTMLButtonElement>('button')
if (!button) throw new Error('Could not find the wallet button.')
const wallet = createDemoWallet('fixture-only', 'https://wallet-api.demo.invalid', [])
let unmount: (() => void) | undefined
button.addEventListener('click', () => {
  if (unmount) return
  unmount = mountWalletUI(document.body, wallet, {
    presentation: 'modal',
    authMethods: { emailOtp: true, smsOtp: true },
    legal: { smsConsentText: 'I agree to receive a simulated sign-in code by SMS.' },
    onClose: () => { unmount?.(); unmount = undefined },
  })
})
