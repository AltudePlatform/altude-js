import {
  AltudeWallet,
  BrowserSessionTokenStore,
  clearExpiredBrowserWalletRevocation,
  createBrowserWalletAuth,
  mountWalletUI,
} from '@altude/wallet'
import { createDemoWallet } from './mock'
import './styles.css'

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`Missing wallet form element: ${selector}`)
  return element
}

const form = requireElement<HTMLFormElement>('#wallet-form')
const modeInput = requireElement<HTMLSelectElement>('#mode')
const modeDescription = requireElement<HTMLElement>('#mode-description')
const liveSettings = requireElement<HTMLElement>('#live-settings')
const apiKeyInput = requireElement<HTMLInputElement>('#api-key')
const apiUrlInput = requireElement<HTMLInputElement>('#api-url')
const appIdInput = requireElement<HTMLInputElement>('#app-id')
const button = requireElement<HTMLButtonElement>('#wallet-form button')
const status = requireElement<HTMLElement>('#status')

let configuredKey: string | undefined
let configuredUrl: string | undefined
let configuredAppId: string | undefined
let configuredMode: string | undefined
let openWallet: (() => void) | undefined

function updateMode(): void {
  const live = modeInput.value === 'live'
  liveSettings.hidden = !live
  updateFormAvailability()
  modeDescription.textContent = live
    ? 'Live mode: approved actions may submit real transactions.'
    : 'Mock mode: simulated only. OTP: 246810. No live requests.'
  status.textContent = ''
  openWallet = undefined
  configuredMode = undefined
}
modeInput.addEventListener('change', updateMode)
updateMode()

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const mode = modeInput.value
  const apiKey = apiKeyInput.value.trim()
  const apiBaseUrl = apiUrlInput.value.trim().replace(/\/+$/, '')
  const appId = appIdInput.value.trim() || undefined
  if (mode === 'live' && !apiKey) {
    status.textContent = 'Enter a client-safe API key.'
    return
  }

  button.disabled = true
  apiKeyInput.disabled = true
  apiUrlInput.disabled = true
  appIdInput.disabled = true
  modeInput.disabled = true
  status.textContent = ''
  try {
    if (
      !openWallet || configuredMode !== mode ||
      (mode === 'live' && (configuredKey !== apiKey || configuredUrl !== apiBaseUrl || configuredAppId !== appId))
    ) {
      const live = mode === 'live' ? await openLiveWallet(apiKey, apiBaseUrl, appId) : undefined
      const broker = live?.broker
      const wallet = live
        ? live.wallet
        : createDemoWallet('fixture-only', 'https://wallet-api.demo.invalid', [])
      const walletUi = broker ? await wallet.getWalletUiConfiguration() : null
      openWallet = () => {
        let pendingWork = 0
        let closed = false
        const releaseForm = () => {
          if (!closed || pendingWork !== 0) return
          status.textContent = ''
          modeInput.disabled = false
          button.disabled = false
          updateFormAvailability()
        }
        // Keep the form locked until every operation started by this UI has settled.
        const trackedWallet = new Proxy(wallet, {
          get(target, property) {
            const value: unknown = Reflect.get(target, property, target)
            if (typeof value !== 'function') return value
            return (...args: unknown[]) => {
              const result: unknown = Reflect.apply(value, target, args)
              if (result instanceof Promise) {
                pendingWork += 1
                void result.then(() => {
                  pendingWork -= 1
                  releaseForm()
                }, () => {
                  pendingWork -= 1
                  releaseForm()
                })
              }
              return result
            }
          },
        })
        const unmount = mountWalletUI(document.body, trackedWallet, {
          presentation: 'modal',
          socialProviders: broker?.socialProviders ?? [],
          walletUi,
          authMethods: { emailOtp: true, smsOtp: !broker, socialProviders: broker?.socialProviders ?? [] },
          ...(!broker ? { legal: { smsConsentText: 'I agree to receive a simulated sign-in code by SMS.' } } : {}),
          dashboardActions: {
            balance: false,
            createTokenAccount: false,
          },
          onClose: () => {
            unmount()
            closed = true
            if (pendingWork > 0) status.textContent = 'Waiting for wallet activity to finish before changing settings.'
            releaseForm()
          },
        })
      }
      configuredKey = apiKey
      configuredUrl = apiBaseUrl
      configuredAppId = appId
      configuredMode = mode
    }
    openWallet()
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Could not open the wallet.'
    modeInput.disabled = false
    updateFormAvailability()
    button.disabled = false
  }
})

async function openLiveWallet(apiKey: string, apiBaseUrl: string, appId: string | undefined) {
  const sessionTokenStore = new BrowserSessionTokenStore()
  if (appId !== undefined) {
    await clearExpiredBrowserWalletRevocation({ apiBaseUrl, appId, sessionTokenStore })
  }
  const broker = await createBrowserWalletAuth({ apiKey, apiBaseUrl, ...(appId === undefined ? {} : { appId }) })
  return { broker, wallet: new AltudeWallet({ apiKey, apiBaseUrl, auth: broker.auth, sessionTokenStore }) }
}

function updateFormAvailability(): void {
  const live = modeInput.value === 'live'
  apiKeyInput.disabled = !live
  apiUrlInput.disabled = !live
  appIdInput.disabled = !live
}
