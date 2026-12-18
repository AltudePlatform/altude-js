import { describe, it, expect } from 'vitest'
import { createHmac, createPrivateKey, createPublicKey, pbkdf2Sync } from 'node:crypto'
import {
  generateMnemonic,
  validateMnemonic,
  deriveSolanaKeypair,
  deriveSolanaAddress,
  deriveLegacySolanaKeypair,
  deriveLegacySolanaAddress,
  SLIP10_ED25519_DERIVATION_SCHEME,
  LEGACY_BIP32_DERIVATION_SCHEME,
} from '../src/mnemonic.js'
import { wordlist } from '@scure/bip39/wordlists/english'
import { deriveSlip10Ed25519 } from './slip10.js'

// Public cross-SDK mnemonic-helper fixture; never use for a real wallet.
// Android's pinned helper source uses the same empty-passphrase seed and
// hardened path; this test executes only the JavaScript implementation. See
// the README for the separate Android helper JVM validation and its limits:
// https://github.com/AltudePlatform/AndroidSDK/blob/e153ccd3d0d090d0a51a9242b7ee0416979c2d2b/core/src/main/java/com/altude/core/helper/Mnemonic.kt
const CROSS_SDK_MNEMONIC_FIXTURE = {
  mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  index: 0,
  address: 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk',
} as const

function base58(bytes: Uint8Array): string {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let value = BigInt(`0x${Buffer.from(bytes).toString('hex')}`)
  let result = ''
  while (value > 0n) {
    result = alphabet.charAt(Number(value % 58n)) + result
    value /= 58n
  }
  for (const byte of bytes) {
    if (byte !== 0) break
    result = `1${result}`
  }
  return result
}

// Independent reference for the two standard addresses: Node.js/OpenSSL crypto,
// BIP-39 PBKDF2 and SLIP-0010 CKD, not the SDK's noble/scure implementation.
// https://nodejs.org/api/crypto.html and https://github.com/satoshilabs/slips/blob/master/slip-0010.md
function referenceSolanaAddress(mnemonic: string, index: number): string {
  const seed = pbkdf2Sync(mnemonic, 'mnemonic', 2048, 64, 'sha512')
  const mac = (key: Uint8Array | string, data: Uint8Array) =>
    createHmac('sha512', key).update(data).digest()
  let block = mac('ed25519 seed', seed)
  for (const component of [44, 501, index, 0]) {
    const hardened = Buffer.alloc(4)
    hardened.writeUInt32BE(component + 0x80000000)
    block = mac(
      block.subarray(32),
      Buffer.concat([Buffer.from([0]), block.subarray(0, 32), hardened]),
    )
  }
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), block.subarray(0, 32)]),
    format: 'der',
    type: 'pkcs8',
  })
  return base58(createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32))
}

describe('SLIP-0010 Ed25519', () => {
  it('matches published test vector 1 at the root and hardened descendant', () => {
    // https://github.com/satoshilabs/slips/blob/master/slip-0010.md#test-vector-1-for-ed25519
    const seed = Uint8Array.from(Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'))
    expect(Buffer.from(deriveSlip10Ed25519(seed, [])).toString('hex')).toBe(
      '2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7',
    )
    expect(Buffer.from(deriveSlip10Ed25519(seed, [0, 1, 2, 2, 1000000000])).toString('hex')).toBe(
      '8f94d394a8e8fd6b1bc2f3f49f5c47e385281d5c17e65324b0f62483e37e8793',
    )
  })
})

describe('generateMnemonic', () => {
  it('generates a 12-word mnemonic by default', () => {
    const m = generateMnemonic()
    expect(m.split(' ')).toHaveLength(12)
    expect(validateMnemonic(m, wordlist)).toBe(true)
  })

  it('generates a 24-word mnemonic when requested', () => {
    const m = generateMnemonic(24)
    expect(m.split(' ')).toHaveLength(24)
    expect(validateMnemonic(m, wordlist)).toBe(true)
  })

  it('produces a different mnemonic each call', () => {
    expect(generateMnemonic()).not.toBe(generateMnemonic())
  })
})

describe('deriveSolanaKeypair', () => {
  // Known test vector: mnemonic → Solana address
  const KNOWN_MNEMONIC = CROSS_SDK_MNEMONIC_FIXTURE.mnemonic

  it('matches the public cross-SDK mnemonic-helper fixture at index 0', async () => {
    const { mnemonic, index, address } = CROSS_SDK_MNEMONIC_FIXTURE
    expect(referenceSolanaAddress(mnemonic, index)).toBe(address)
    expect(await deriveSolanaAddress(mnemonic, index)).toBe(address)
    expect(base58((await deriveSolanaKeypair(mnemonic, index)).publicKey)).toBe(address)
  })

  it('derives a 32-byte private key and 32-byte public key', async () => {
    const { privateKey, publicKey } = await deriveSolanaKeypair(KNOWN_MNEMONIC)
    expect(privateKey).toHaveLength(32)
    expect(publicKey).toHaveLength(32)
  })

  it('produces deterministic output for the same mnemonic and index', async () => {
    const kp1 = await deriveSolanaKeypair(KNOWN_MNEMONIC, 0)
    const kp2 = await deriveSolanaKeypair(KNOWN_MNEMONIC, 0)
    expect(kp1.privateKey).toEqual(kp2.privateKey)
    expect(kp1.publicKey).toEqual(kp2.publicKey)
  })

  it('produces different keys for different indices', async () => {
    const kp0 = await deriveSolanaKeypair(KNOWN_MNEMONIC, 0)
    const kp1 = await deriveSolanaKeypair(KNOWN_MNEMONIC, 1)
    expect(kp0.privateKey).not.toEqual(kp1.privateKey)
  })

  it('throws on invalid mnemonic', async () => {
    await expect(deriveSolanaKeypair('not a valid mnemonic phrase at all here')).rejects.toThrow(
      'Invalid BIP-39 mnemonic phrase',
    )
  })

  it('uses SLIP-0010 Ed25519 derivation by default', async () => {
    const standard = await deriveSolanaKeypair(KNOWN_MNEMONIC)
    const explicit = await deriveSolanaKeypair(
      KNOWN_MNEMONIC,
      0,
      SLIP10_ED25519_DERIVATION_SCHEME,
    )
    expect(standard.privateKey).toEqual(explicit.privateKey)
    expect(standard.publicKey).toEqual(explicit.publicKey)

    // Independently calculated by referenceSolanaAddress for m/44'/501'/1'/0'.
    for (const [index, address] of [
      [1, 'Hh8QwFUA6MtVu1qAoq12ucvFHNwCcVTV7hpWjeY1Hztb'],
    ] as const) {
      expect(referenceSolanaAddress(KNOWN_MNEMONIC, index)).toBe(address)
      expect(await deriveSolanaAddress(KNOWN_MNEMONIC, index)).toBe(address)
    }
  })

  it('preserves the legacy derivation only as an explicit recovery scheme', async () => {
    const standard = await deriveSolanaKeypair(KNOWN_MNEMONIC)
    const legacy = await deriveLegacySolanaKeypair(KNOWN_MNEMONIC)
    const legacyExplicit = await deriveSolanaKeypair(
      KNOWN_MNEMONIC,
      0,
      LEGACY_BIP32_DERIVATION_SCHEME,
    )

    expect(legacy.privateKey).toEqual(legacyExplicit.privateKey)
    expect(legacy.publicKey).toEqual(legacyExplicit.publicKey)
    expect(legacy.publicKey).not.toEqual(standard.publicKey)
    // Outputs of the published @altude/core 0.1.4 npm tarball, independently
    // reproduced with Node.js crypto using BIP-32 secp256k1 CKD + Ed25519:
    // https://registry.npmjs.org/@altude/core/-/core-0.1.4.tgz
    // Paths: m/44'/501'/0'/0' and m/44'/501'/1'/0', respectively.
    for (const [index, address] of [
      [0, '4nFZgXtZAEwbfA56LRVRdsDGNeW3U55gr5hL9c5E5de5'],
      [1, 'Byn1r5YDX6GsDfYmXu1fbWZAXZaPRiPLHwWry8wg45FB'],
    ] as const) {
      expect(await deriveLegacySolanaAddress(KNOWN_MNEMONIC, index)).toBe(address)
      expect(base58((await deriveLegacySolanaKeypair(KNOWN_MNEMONIC, index)).publicKey)).toBe(address)
      expect(await deriveSolanaAddress(KNOWN_MNEMONIC, index, LEGACY_BIP32_DERIVATION_SCHEME)).toBe(address)
      expect(base58((await deriveSolanaKeypair(KNOWN_MNEMONIC, index, LEGACY_BIP32_DERIVATION_SCHEME)).publicKey)).toBe(address)
    }
  })

  it('rejects invalid account indices and unsupported schemes', async () => {
    await expect(deriveSolanaKeypair(KNOWN_MNEMONIC, -1)).rejects.toThrow(
      'account index',
    )
    await expect(deriveSolanaKeypair(KNOWN_MNEMONIC, 0x80000000)).rejects.toThrow(
      'account index',
    )
    await expect(
      deriveSolanaKeypair(
        KNOWN_MNEMONIC,
        0,
        'unsupported-v1',
      ),
    ).rejects.toThrow('Unsupported Solana derivation scheme')
  })
})

describe('deriveSolanaAddress', () => {
  const KNOWN_MNEMONIC =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

  it('returns a non-empty base58 string', async () => {
    const addr = await deriveSolanaAddress(KNOWN_MNEMONIC)
    expect(addr).toBeTruthy()
    expect(typeof addr).toBe('string')
    // Solana addresses are 32–44 chars base58
    expect(addr.length).toBeGreaterThanOrEqual(32)
    expect(addr.length).toBeLessThanOrEqual(44)
  })

  it('is deterministic', async () => {
    const a1 = await deriveSolanaAddress(KNOWN_MNEMONIC)
    const a2 = await deriveSolanaAddress(KNOWN_MNEMONIC)
    expect(a1).toBe(a2)
  })
})
