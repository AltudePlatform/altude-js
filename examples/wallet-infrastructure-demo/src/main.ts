import { mountWalletUI } from '@altude/wallet'
import { createDemoWallet } from './mock'
import './styles.css'

export { createDemoWallet } from './mock'

const root = document.querySelector<HTMLElement>('#root')
if (!root) throw new Error('Could not find the fixture root.')
root.innerHTML = '<main><h1>Wallet SDK fixture</h1><p>Simulated only. OTP: 246810</p><button type="button">Open wallet</button></main>'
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
