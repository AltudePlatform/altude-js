/**
 * BIP-39 mnemonic generation and BIP-44 HD key derivation for Solana.
 *
 * Solana BIP-44 derivation path: m/44'/501'/0'/0'
 * Reference: https://github.com/AltudePlatform/OWS-core/blob/main/docs/07-supported-chains.md
 */

import { generateMnemonic as _generateMnemonic, mnemonicToSeed, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english'
import { HDKey } from '@scure/bip32'
import { ed25519 } from '@noble/curves/ed25519.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha512 } from '@noble/hashes/sha2.js'
import { SOLANA_DERIVATION_PATH } from './types.js'
import { AltudeError } from './errors.js'

export { validateMnemonic }

export type SolanaDerivationScheme =
  | 'slip10-ed25519-v1'
  | 'legacy-bip32-secp256k1-v1'

export const SLIP10_ED25519_DERIVATION_SCHEME = 'slip10-ed25519-v1' as const
export const LEGACY_BIP32_DERIVATION_SCHEME = 'legacy-bip32-secp256k1-v1' as const

function validateAccountIndex(index: number): void {
  if (!Number.isInteger(index) || index < 0 || index > 0x7fffffff) {
    throw new AltudeError({
      code: 'INVALID_INPUT',
      message: 'Solana derivation account index must be an integer between 0 and 2147483647.',
    })
  }
}

function deriveSlip10Ed25519(seed: Uint8Array, index: number): Uint8Array {
  const ed25519Seed = Uint8Array.from([
    0x65, 0x64, 0x32, 0x35, 0x35, 0x31, 0x39, 0x20, 0x73, 0x65, 0x65, 0x64,
  ])
  let master = hmac(sha512, ed25519Seed, seed)
  let privateKey = master.slice(0, 32)
  let chainCode = master.slice(32)

  for (const component of [44, 501, index, 0]) {
    const hardenedIndex = 0x80000000 + component
    const data = new Uint8Array(37)
    data[0] = 0
    data.set(privateKey, 1)
    data[33] = (hardenedIndex >>> 24) & 0xff
    data[34] = (hardenedIndex >>> 16) & 0xff
    data[35] = (hardenedIndex >>> 8) & 0xff
    data[36] = hardenedIndex & 0xff

    master = hmac(sha512, chainCode, data)
    privateKey = master.slice(0, 32)
    chainCode = master.slice(32)
  }

  return privateKey
}

/**
 * Generate a new BIP-39 mnemonic phrase.
 * @param words - Word count: 12 (128-bit entropy) or 24 (256-bit entropy)
 */
export function generateMnemonic(words: 12 | 24 = 12): string {
  const strength = words === 12 ? 128 : 256
  return _generateMnemonic(wordlist, strength)
}

/**
 * Derive a Solana Ed25519 keypair from a BIP-39 mnemonic.
 * Uses the derivation path m/44'/501'/index'/0'
 *
 * @param mnemonic - BIP-39 mnemonic phrase
 * @param index    - Account index (default 0)
 * @returns Object containing { privateKey: Uint8Array (32 bytes), publicKey: Uint8Array (32 bytes) }
 */
export async function deriveSolanaKeypair(
  mnemonic: string,
  index = 0,
  scheme: string = SLIP10_ED25519_DERIVATION_SCHEME,
): Promise<{ privateKey: Uint8Array; publicKey: Uint8Array }> {
  if (!validateMnemonic(mnemonic, wordlist)) {
    throw new AltudeError({
      code: 'INVALID_INPUT',
      message: 'Invalid BIP-39 mnemonic phrase.',
    })
  }
  validateAccountIndex(index)

  const seed = await mnemonicToSeed(mnemonic)

  if (scheme === SLIP10_ED25519_DERIVATION_SCHEME) {
    const privateKey = deriveSlip10Ed25519(seed, index)
    return {
      privateKey,
      publicKey: ed25519.getPublicKey(privateKey),
    }
  }

  if (scheme !== LEGACY_BIP32_DERIVATION_SCHEME) {
    throw new AltudeError({
      code: 'INVALID_INPUT',
      message: `Unsupported Solana derivation scheme: ${scheme}`,
    })
  }

  const root = HDKey.fromMasterSeed(seed)

  // Solana uses hardened derivation: m/44'/501'/<index>'/0'
  const path = index === 0 ? SOLANA_DERIVATION_PATH : `m/44'/501'/${index.toString()}'/0'`
  const child = root.derive(path)

  if (!child.privateKey) {
    throw new AltudeError({
      code: 'VAULT_DERIVATION_ERROR',
      message: `Failed to derive key at path ${path}`,
    })
  }

  const publicKey = ed25519.getPublicKey(child.privateKey)

  return {
    privateKey: child.privateKey,
    publicKey,
  }
}

/**
 * Derive the Solana base58 address from a mnemonic.
 */
export async function deriveSolanaAddress(
  mnemonic: string,
  index = 0,
  scheme: string = SLIP10_ED25519_DERIVATION_SCHEME,
): Promise<string> {
  const { publicKey } = await deriveSolanaKeypair(mnemonic, index, scheme)
  return encodeBase58(publicKey)
}

/**
 * Derive a keypair using the released pre-SLIP-0010 implementation.
 *
 * This is a recovery-only compatibility function. New wallets use
 * `slip10-ed25519-v1` through `deriveSolanaKeypair`.
 */
export async function deriveLegacySolanaKeypair(
  mnemonic: string,
  index = 0,
): Promise<{ privateKey: Uint8Array; publicKey: Uint8Array }> {
  return deriveSolanaKeypair(mnemonic, index, LEGACY_BIP32_DERIVATION_SCHEME)
}

export async function deriveLegacySolanaAddress(mnemonic: string, index = 0): Promise<string> {
  const { publicKey } = await deriveLegacySolanaKeypair(mnemonic, index)
  return encodeBase58(publicKey)
}

/**
 * Encode a Uint8Array as base58 (Solana address format).
 */
function encodeBase58(bytes: Uint8Array): string {
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let num = BigInt(0)
  for (const byte of bytes) {
    num = num * BigInt(256) + BigInt(byte)
  }
  let result = ''
  while (num > BigInt(0)) {
    const rem = num % BigInt(58)
    num = num / BigInt(58)
    result = (ALPHABET[Number(rem)] ?? '') + result
  }
  for (const byte of bytes) {
    if (byte === 0) {
      result = '1' + result
    } else {
      break
    }
  }
  return result
}
