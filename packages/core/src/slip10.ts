import { hmac } from '@noble/hashes/hmac.js'
import { sha512 } from '@noble/hashes/sha2.js'

/** Internal SLIP-0010 Ed25519 derivation; every path component is hardened. */
export function deriveSlip10Ed25519(seed: Uint8Array, path: readonly number[]): Uint8Array {
  const ed25519Seed = Uint8Array.from([
    0x65, 0x64, 0x32, 0x35, 0x35, 0x31, 0x39, 0x20, 0x73, 0x65, 0x65, 0x64,
  ])
  let master = hmac(sha512, ed25519Seed, seed)
  let privateKey = master.slice(0, 32)
  let chainCode = master.slice(32)

  for (const component of path) {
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
