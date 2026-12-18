import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const demoRoot = fileURLToPath(new URL('../../../examples/wallet-infrastructure-demo/', import.meta.url))
const require = createRequire(new URL('../../../examples/wallet-infrastructure-demo/package.json', import.meta.url))
const vitePackage = pathToFileURL(require.resolve('vite/package.json'))
const { createServer } = await import(new URL('./dist/node/index.js', vitePackage))
const vite = await createServer({ root: demoRoot, configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } })
const executablePath = process.env.EDGE_EXECUTABLE ?? [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((path) => existsSync(path))
if (!executablePath) throw new Error('Set EDGE_EXECUTABLE to a browser executable.')

function gate() {
  let release
  let arrive
  const arrived = new Promise((resolve) => { arrive = resolve })
  const wait = new Promise((resolve) => { release = resolve })
  return { arrive, arrived, release, wait }
}

let browser
try {
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  const gates = { verify: gate(), redeem: gate(), wallet: gate(), authorize: gate() }
  const paths = []
  const appId = '-17.42'
  let expectedQuery = ''
  let state
  await page.route('https://api.altude.so/**', async (route) => {
    const request = route.request()
    const { pathname: path, search } = new URL(request.url())
    assert.equal(search, path.startsWith('/api/browser-wallet/') ? expectedQuery : '')
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    paths.push(path)
    let json = {}
    let status = 200
    if (path === '/api/browser-wallet/config') {
      json = { AppId: appId, WalletAccessVersion: 1, EmailOtp: true, SmsOtp: false, SocialProviders: ['google-oauth2'] }
    } else if (path === '/api/transaction/config') {
      json = { FeePayer: '11111111111111111111111111111111', RpcUrl: 'https://rpc.example.test', Token: 'test', TokenExpiration: null, RpcEnvironment: 'devnet', walletUi: { authMethods: { emailOtp: true, socialProviders: ['google-oauth2'] } } }
    } else if (path === '/api/browser-wallet/otp/start') {
      state = request.postDataJSON().State
      json = { ChallengeId: 'challenge', ExpiresIn: 300 }
    } else if (path === '/api/browser-wallet/otp/verify') {
      gates.verify.arrive()
      await gates.verify.wait
      json = { Code: 'handoff', State: state }
    } else if (path === '/api/browser-wallet/redeem') {
      gates.redeem.arrive()
      await gates.redeem.wait
      json = { IdentityTicket: 'ticket', IdentityKey: 'auth0|test', ExpiresIn: 120 }
    } else if (path === '/api/browser-wallet/wallet') {
      gates.wallet.arrive()
      await gates.wallet.wait
      status = 500
    } else if (path === '/api/browser-wallet/authorize') {
      gates.authorize.arrive()
      await gates.authorize.wait
      status = 500
    } else {
      throw new Error(`Unexpected request: ${path}`)
    }
    await route.fulfill({ status, headers, json })
  })
  await page.goto(origin)
  const mode = page.getByLabel('Mode')
  const key = page.getByLabel('API key')
  const url = page.getByLabel('API URL')
  const app = page.getByLabel('Dashboard App ID')
  const open = page.getByRole('button', { name: 'Open wallet' })
  const assertLocked = async () => {
    assert.equal(await mode.isDisabled(), true)
    assert.equal(await key.isDisabled(), true)
    assert.equal(await url.isDisabled(), true)
    assert.equal(await app.isDisabled(), true)
    assert.equal(await open.isDisabled(), true)
  }
  await mode.selectOption('live')
  await key.fill('test-key')
  await open.click()
  let dialog = page.getByRole('dialog')
  await dialog.getByLabel('Email address').fill('person@example.test')
  await dialog.getByRole('button', { name: 'Send code' }).click()
  await dialog.getByLabel('Digit 1 of 6').pressSequentially('246810')
  await gates.verify.arrived
  await dialog.getByRole('button', { name: 'Close wallet' }).click()
  await assertLocked()
  gates.verify.release()
  await gates.redeem.arrived
  await assertLocked()
  gates.redeem.release()
  await gates.wallet.arrived
  await assertLocked()
  gates.wallet.release()
  await mode.waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.querySelector('#mode').disabled)
  assert.equal(await key.isEnabled(), true)
  assert.equal(await url.isEnabled(), true)
  assert.equal(await app.isEnabled(), true)
  await app.fill(appId)
  expectedQuery = `?appId=${appId}`
  const config = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/browser-wallet/config')
  await open.click()
  assert.equal(new URL((await config).url()).search, expectedQuery)
  dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Continue with Google' }).click()
  await gates.authorize.arrived
  await dialog.getByRole('button', { name: 'Close wallet' }).click()
  await assertLocked()
  gates.authorize.release()
  await page.waitForFunction(() => !document.querySelector('#mode').disabled)
  const beforeMock = paths.length
  await mode.selectOption('mock')
  await open.click()
  await page.getByRole('dialog').getByLabel('Email address').waitFor()
  assert.equal(paths.length, beforeMock)
  console.log('Demo legacy and App ID bootstrap, live-work locking, and offline mode passed (synthetic services).')
} finally {
  await browser?.close()
  await vite.close()
}
