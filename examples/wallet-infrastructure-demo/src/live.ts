import { AltudeWallet, createBrowserWalletAuth, mountWalletUI } from '@altude/wallet'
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
const button = requireElement<HTMLButtonElement>('#wallet-form button')
const status = requireElement<HTMLElement>('#status')

let configuredKey: string | undefined
let configuredUrl: string | undefined
let configuredMode: string | undefined
let openWallet: (() => void) | undefined

function updateMode(): void {
  const live = modeInput.value === 'live'
  liveSettings.hidden = !live
  apiKeyInput.disabled = !live
  apiUrlInput.disabled = !live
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
  if (mode === 'live' && !apiKey) {
    status.textContent = 'Enter a client-safe API key.'
    return
  }

  button.disabled = true
  apiKeyInput.disabled = true
  apiUrlInput.disabled = true
  modeInput.disabled = true
  status.textContent = ''
  try {
    if (!openWallet || configuredMode !== mode || (mode === 'live' && (configuredKey !== apiKey || configuredUrl !== apiBaseUrl))) {
      const broker = mode === 'live' ? await createBrowserWalletAuth({ apiKey, apiBaseUrl }) : undefined
      const wallet = broker
        ? new AltudeWallet({ apiKey, apiBaseUrl, auth: broker.auth })
        : createDemoWallet('fixture-only', 'https://wallet-api.demo.invalid', [])
      const walletUi = broker ? await wallet.getWalletUiConfiguration() : null
      openWallet = () => {
        const unmount = mountWalletUI(document.body, wallet, {
          presentation: 'modal',
          socialProviders: broker?.socialProviders ?? [],
          walletUi,
          authMethods: { emailOtp: true, smsOtp: !broker, socialProviders: broker?.socialProviders ?? [] },
          ...(!broker ? { legal: { smsConsentText: 'I agree to receive a simulated sign-in code by SMS.' } } : {}),
          dashboardActions: { balance: false, createTokenAccount: false },
          onClose: () => {
            unmount()
            modeInput.disabled = false
            button.disabled = false
            updateFormAvailability()
          },
        })
      }
      configuredKey = apiKey
      configuredUrl = apiBaseUrl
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

function updateFormAvailability(): void {
  const live = modeInput.value === 'live'
  apiKeyInput.disabled = !live
  apiUrlInput.disabled = !live
}
