import 'fake-indexeddb/auto'
import { ed25519 } from '@noble/curves/ed25519.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IndexedDbWalletStore } from './storage.js'
import { WalletVault } from './vault.js'
import type { PasskeyAdapter, WalletStore, WalletStoreRecord } from './types.js'
import { decodeBase58 } from './crypto.js'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function trackWalletStoreWrites(store: WalletStore, identityKey: string) {
  const writes: WalletStoreRecord[] = []
  const capture = (record: WalletStoreRecord | undefined) => {
    if (!record || record.identityKey !== identityKey) return
    writes.push(
      Object.fromEntries(
        Object.entries(record).map(([key, value]) => [
          key,
          value instanceof Uint8Array ? value.slice() : value,
        ]),
      ) as WalletStoreRecord,
    )
  }

  const trackedStore: WalletStore = {
    get: (key) => store.get(key),
    getAllByServerUserId: (userId) => store.getAllByServerUserId(userId),
    createIfAbsent(record) {
      capture(record)
      return store.createIfAbsent(record)
    },
    update(key, update) {
      return store.update(key, (record) => {
        const updated = update(record)
        capture(updated)
        return updated
      })
    },
    put(record) {
      capture(record)
      return store.put(record)
    },
    delete: (key) => store.delete(key),
  }

  return { store: trackedStore, writes }
}

const testPasskey: PasskeyAdapter = {
  register() {
    return Promise.resolve({
      credentialId: new Uint8Array([4, 5, 6]),
      kek: new Uint8Array(32).fill(7),
    })
  },
  deriveKey() {
    return Promise.resolve(new Uint8Array(32).fill(7))
  },
}

describe('WalletVault', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('requires explicit custody before creating a wallet key', async () => {
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store, requireExplicitCustody: true })

    await expect(vault.getOrCreateAddress('issuer|explicit-custody')).rejects.toMatchObject({
      code: 'CONFIGURATION',
    })
    expect(await store.get('issuer|explicit-custody')).toBeUndefined()
  })

  it('uses the public custody policy before first associated-key persistence', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({
      store,
      passkeys: testPasskey,
      requireExplicitCustody: true,
    })

    await expect(
      vault.resolveAssociatedAddress('issuer|missing-policy', null),
    ).rejects.toMatchObject({ code: 'CONFIGURATION' })
    expect(await store.get('issuer|missing-policy')).toBeUndefined()

    await vault.resolveAssociatedAddress('issuer|explicit-device-local', null, 'device-local')
    expect(await store.get('issuer|explicit-device-local')).toMatchObject({
      protection: 'device-local',
    })

    await vault.resolveAssociatedAddress('issuer|explicit-passkey', null, 'passkey')
    expect(await store.get('issuer|explicit-passkey')).toMatchObject({
      protection: 'passkey',
    })
  })

  it('persists only a protected record after passkey registration and can reopen and sign', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const store = new IndexedDbWalletStore(indexedDB)
    const identityKey = 'issuer|passkey-first-create-reopen'
    const started = deferred<boolean>()
    const finish = deferred<boolean>()
    const passkeys: PasskeyAdapter = {
      ...testPasskey,
      async register() {
        started.resolve(true)
        await finish.promise
        return {
          credentialId: new Uint8Array([4, 5, 6]),
          kek: new Uint8Array(32).fill(7),
        }
      },
    }
    const tracked = trackWalletStoreWrites(store, identityKey)
    const vault = new WalletVault({
      store: tracked.store,
      passkeys,
      requireExplicitCustody: true,
    })

    const pending = vault.getOrCreateAddress(identityKey, 'passkey')
    await started.promise
    expect(tracked.writes).toEqual([])
    expect(await store.get(identityKey)).toBeUndefined()

    finish.resolve(true)
    const address = await pending
    expect(tracked.writes).toHaveLength(1)
    expect(
      tracked.writes.every(
        (record) =>
          record.protection === 'passkey' &&
          record.secret === undefined &&
          record.ciphertext instanceof Uint8Array,
      ),
    ).toBe(true)
    const record = await store.get(identityKey)
    expect(record?.protection).toBe('passkey')
    expect(record?.secret).toBeUndefined()
    expect(record?.ciphertext).toBeDefined()

    const reopened = new WalletVault({
      store: new IndexedDbWalletStore(indexedDB),
      passkeys: testPasskey,
    })
    await reopened.unlockWithPasskey(identityKey)
    const signer = await reopened.getSigner(identityKey)
    const message = new Uint8Array([8, 9])
    const signature = await signer.signTransactionMessage?.(message)
    if (!signature) throw new Error('Expected signature')
    expect(signer.address).toBe(address)
    expect(ed25519.verify(signature, message, decodeBase58(address))).toBe(true)
  })

  it('does not publish a key during cancelled passkey registration or delete a concurrent adoption', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const started = deferred<boolean>()
    const finish = deferred<boolean>()
    const passkeys: PasskeyAdapter = {
      ...testPasskey,
      async register() {
        started.resolve(true)
        await finish.promise
        throw new Error('Registration cancelled')
      },
    }
    const store = new IndexedDbWalletStore(indexedDB)
    const identityKey = 'issuer|cancelled-passkey-creation'
    const tracked = trackWalletStoreWrites(store, identityKey)
    const first = new WalletVault({ store: tracked.store, passkeys })
    const second = new WalletVault({ store: new IndexedDbWalletStore(indexedDB) })
    const pending = first.getOrCreateAddress(identityKey, 'passkey')
    const cancelled = expect(pending).rejects.toThrow('Registration cancelled')
    await started.promise
    expect(tracked.writes).toEqual([])
    expect(await store.get(identityKey)).toBeUndefined()
    const address = await second.getOrCreateAddress(identityKey, 'device-local')
    await second.associateServerUser(identityKey, 'registered-owner')
    finish.resolve(true)
    await cancelled
    expect(tracked.writes).toEqual([])
    expect(await store.get(identityKey)).toMatchObject({
      publicKey: address,
      protection: 'device-local',
      serverUserId: 'registered-owner',
    })
    await second.unlock(identityKey)
    expect((await second.getSigner(identityKey)).address).toBe(address)
  })

  it('leaves no record when passkey registration is cancelled without a competing creator', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const store = new IndexedDbWalletStore(indexedDB)
    const identityKey = 'issuer|cancelled-alone'
    const tracked = trackWalletStoreWrites(store, identityKey)
    const vault = new WalletVault({
      store: tracked.store,
      passkeys: { ...testPasskey, register: () => Promise.reject(new Error('Cancelled')) },
    })
    await expect(vault.getOrCreateAddress(identityKey, 'passkey')).rejects.toThrow('Cancelled')
    expect(tracked.writes).toEqual([])
    expect(await store.get(identityKey)).toBeUndefined()
    expect(vault.isUnlocked(identityKey)).toBe(false)
  })

  it('does not replace a concurrently created wallet after passkey registration succeeds', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const started = deferred<boolean>()
    const registration = deferred<{ credentialId: Uint8Array; kek: Uint8Array }>()
    const passkeys: PasskeyAdapter = {
      ...testPasskey,
      register() {
        started.resolve(true)
        return registration.promise
      },
    }
    const store = new IndexedDbWalletStore(indexedDB)
    const first = new WalletVault({ store, passkeys })
    const second = new WalletVault({ store: new IndexedDbWalletStore(indexedDB) })
    const identityKey = 'issuer|passkey-creation-race'
    const pending = first.getOrCreateAddress(identityKey, 'passkey')
    const rejected = expect(pending).rejects.toMatchObject({ code: 'WALLET_LOCKED' })
    await started.promise
    expect(await store.get(identityKey)).toBeUndefined()
    const address = await second.getOrCreateAddress(identityKey, 'device-local')
    await second.associateServerUser(identityKey, 'registered-owner')
    registration.resolve({
      credentialId: new Uint8Array([4, 5, 6]),
      kek: new Uint8Array(32).fill(7),
    })
    await rejected
    expect(await store.get(identityKey)).toMatchObject({
      publicKey: address,
      protection: 'device-local',
      serverUserId: 'registered-owner',
    })
  })

  it('selects a matching legacy address and rejects ambiguous IndexedDB records', async () => {
    const vault = new WalletVault({ store: new IndexedDbWalletStore(indexedDB) })
    const first = await vault.getOrCreateAddress('legacy:indexeddb:first')
    const second = await vault.getOrCreateAddress('legacy:indexeddb:second')
    await vault.associateServerUser('legacy:indexeddb:first', 'legacy-indexeddb-user')
    await vault.associateServerUser('legacy:indexeddb:second', 'legacy-indexeddb-user')
    expect(first).not.toBe(second)
    const fresh = new WalletVault({ store: new IndexedDbWalletStore(indexedDB) })
    expect((await fresh.findByServerUserId('legacy-indexeddb-user', second))?.identityKey)
      .toBe('legacy:indexeddb:second')
    await expect(fresh.findByServerUserId('legacy-indexeddb-user')).rejects.toMatchObject({
      code: 'SESSION',
    })
  })

  it('looks up a local identity without generating a key and reuses an existing address without randomness', async () => {
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store })
    const identityKey = 'broker:lookup-only'
    expect(await vault.findByIdentityKey(identityKey)).toBeUndefined()
    const address = await vault.getOrCreateAddress(identityKey)
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(() => {
      throw new Error('Must not generate another key')
    })
    const noRandomness = new WalletVault({ store })
    expect((await noRandomness.findByIdentityKey(identityKey))?.publicKey).toBe(address)
    expect(await noRandomness.getOrCreateAddress(identityKey)).toBe(address)
  })

  it('refuses a local secret that does not match its stored address', async () => {
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store })
    const identityKey = 'broker:corrupt-secret'
    await vault.getOrCreateAddress(identityKey)
    vault.lock(identityKey)
    await store.update(identityKey, (record) =>
      record ? { ...record, secret: new Uint8Array(32).fill(91) } : undefined,
    )
    await expect(vault.unlock(identityKey)).rejects.toThrow('does not match')
    expect(vault.isUnlocked(identityKey)).toBe(false)
  })

  it('requires recovery for an authoritative existing address without creating a replacement', async () => {
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store })
    const registeredAddress = await vault.getOrCreateAddress('broker:original-device')
    await expect(
      vault.resolveAssociatedAddress('broker:new-device', registeredAddress),
    ).rejects.toMatchObject({ code: 'RECOVERY_REQUIRED' })
    expect(await store.get('broker:new-device')).toBeUndefined()
    const mismatchedAddress = await vault.getOrCreateAddress('broker:other-device')
    await expect(
      vault.resolveAssociatedAddress('broker:other-device', registeredAddress),
    ).rejects.toMatchObject({ code: 'RECOVERY_REQUIRED' })
    expect((await store.get('broker:other-device'))?.publicKey).toBe(mismatchedAddress)
  })

  it('resumes interrupted first-wallet setup and reuses the matching registered key', async () => {
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store })
    const identityKey = 'broker:interrupted-setup'
    const address = await vault.resolveAssociatedAddress(identityKey, null)
    expect(await vault.resolveAssociatedAddress(identityKey, null)).toBe(address)
    expect(await vault.resolveAssociatedAddress(identityKey, address)).toBe(address)
    vault.lock(identityKey)
    await store.update(identityKey, (record) => {
      if (!record) throw new Error('Expected local wallet')
      const missingKey = { ...record }
      delete missingKey.secret
      return missingKey
    })
    await expect(vault.resolveAssociatedAddress(identityKey, address)).rejects.toMatchObject({
      code: 'RECOVERY_REQUIRED',
    })
  })

  it('converges simultaneous first-wallet resolution across vault instances', async () => {
    const first = new WalletVault({ store: new IndexedDbWalletStore(indexedDB) })
    const second = new WalletVault({ store: new IndexedDbWalletStore(indexedDB) })
    const identityKey = 'broker:concurrent-first-wallet'
    const [firstAddress, secondAddress] = await Promise.all([
      first.resolveAssociatedAddress(identityKey, null),
      second.resolveAssociatedAddress(identityKey, null),
    ])
    expect(secondAddress).toBe(firstAddress)
    expect(await first.resolveAssociatedAddress(identityKey, firstAddress)).toBe(firstAddress)
  })

  it('resolves a protected registered wallet without unlocking and requires recovery if protection material is missing', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store, passkeys: testPasskey })
    const identityKey = 'broker:protected-wallet'
    const address = await vault.getOrCreateAddress(identityKey)
    await vault.protectWithPasskey(identityKey)
    vault.lock(identityKey)
    expect(await vault.resolveAssociatedAddress(identityKey, address)).toBe(address)
    expect(vault.isUnlocked(identityKey)).toBe(false)
    await store.update(identityKey, (record) => {
      if (!record) throw new Error('Expected protected wallet')
      const incomplete = { ...record }
      delete incomplete.ciphertext
      return incomplete
    })
    await expect(vault.resolveAssociatedAddress(identityKey, address)).rejects.toMatchObject({
      code: 'RECOVERY_REQUIRED',
    })
    expect(vault.isUnlocked(identityKey)).toBe(false)
  })

  it('persists separate local wallets and signs without exposing key bytes', async () => {
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store, crypto: globalThis.crypto, passkeys: testPasskey })
    const firstAddress = await vault.getOrCreateAddress('issuer|first')
    const secondAddress = await vault.getOrCreateAddress('issuer|second')
    expect(firstAddress).not.toBe(secondAddress)

    const signer = await vault.getSigner('issuer|first')
    const message = new Uint8Array([1, 2, 3, 4])
    const sign = signer.signTransactionMessage
    if (!sign) throw new Error('Expected transaction signer.')
    const signature = await sign(message)
    const record = await store.get('issuer|first')
    expect(record).not.toHaveProperty('privateKey')
    expect(record?.secret).toHaveLength(32)
    expect(ed25519.verify(signature, message, decodeBase58(firstAddress))).toBe(true)

    vault.lock('issuer|first')
    await expect(sign(message)).rejects.toThrow('locked')
    await expect(vault.getSigner('issuer|first')).rejects.toMatchObject({
      code: 'WALLET_LOCKED',
    })
    expect(vault.isUnlocked('issuer|first')).toBe(false)

    await vault.unlock('issuer|first')
    expect(vault.isUnlocked('issuer|first')).toBe(true)
  })

  it('wraps passkey-protected keys and requires a PRF assertion to unlock', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store, crypto: globalThis.crypto, passkeys: testPasskey })
    const address = await vault.getOrCreateAddress('issuer|protected')
    await vault.protectWithPasskey('issuer|protected')
    const stored = await store.get('issuer|protected')
    expect(stored?.protection).toBe('passkey')
    expect(stored?.secret).toBeUndefined()
    expect(stored?.ciphertext).toBeDefined()

    vault.lock('issuer|protected')
    await expect(vault.getSigner('issuer|protected')).rejects.toThrow('passkey')
    await vault.unlockWithPasskey('issuer|protected')
    const signer = await vault.getSigner('issuer|protected')
    expect(signer.address).toBe(address)
    const bytes = new Uint8Array([8, 9])
    const sign = signer.signTransactionMessage
    if (!sign) throw new Error('Expected transaction signer.')
    const signature = await sign(bytes)
    expect(ed25519.verify(signature, bytes, decodeBase58(address))).toBe(true)
  })

  it('does not commit protection after locking during passkey registration', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const registration = deferred<{ credentialId: Uint8Array; kek: Uint8Array }>()
    const passkeys: PasskeyAdapter = {
      ...testPasskey,
      register: () => registration.promise,
    }
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store, crypto: globalThis.crypto, passkeys })
    const identityKey = 'issuer|registration-race'
    await vault.getOrCreateAddress(identityKey)
    const original = await store.get(identityKey)

    const protecting = vault.protectWithPasskey(identityKey)
    vault.lock(identityKey)
    registration.resolve({
      credentialId: new Uint8Array([4, 5, 6]),
      kek: new Uint8Array(32).fill(7),
    })

    await expect(protecting).rejects.toThrow('changed')
    const stored = await store.get(identityKey)
    expect(stored?.protection).toBe('device-local')
    expect(Array.from(stored?.secret ?? [])).toEqual(Array.from(original?.secret ?? []))
    expect(vault.isUnlocked(identityKey)).toBe(false)
  })

  it('restores the original record if locking races a passkey storage write', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const store = new IndexedDbWalletStore(indexedDB)
    const writeStarted = deferred<boolean>()
    const finishWrite = deferred<boolean>()
    const delayedStore: WalletStore = {
      get: (identityKey) => store.get(identityKey),
      getAllByServerUserId: (userId) => store.getAllByServerUserId(userId),
      createIfAbsent: (record) => store.createIfAbsent(record),
      async update(identityKey, update) {
        writeStarted.resolve(true)
        await finishWrite.promise
        return store.update(identityKey, update)
      },
      put: (record) => store.put(record),
      delete: (identityKey) => store.delete(identityKey),
    }
    const vault = new WalletVault({
      store: delayedStore,
      crypto: globalThis.crypto,
      passkeys: testPasskey,
    })
    const identityKey = 'issuer|storage-race'
    await vault.getOrCreateAddress(identityKey)
    const original = await store.get(identityKey)

    const protecting = vault.protectWithPasskey(identityKey)
    await writeStarted.promise
    vault.lock(identityKey)
    finishWrite.resolve(true)

    await expect(protecting).rejects.toThrow('changed')
    const stored = await store.get(identityKey)
    expect(stored?.protection).toBe('device-local')
    expect(Array.from(stored?.secret ?? [])).toEqual(Array.from(original?.secret ?? []))
    expect(vault.isUnlocked(identityKey)).toBe(false)
  })

  it('does not restore signing access when passkey unlock finishes after locking', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const derive = deferred<Uint8Array>()
    const passkeys: PasskeyAdapter = {
      register: (input) => testPasskey.register(input),
      deriveKey: () => derive.promise,
    }
    const store = new IndexedDbWalletStore(indexedDB)
    const vault = new WalletVault({ store, crypto: globalThis.crypto, passkeys })
    const identityKey = 'issuer|unlock-race'
    await vault.getOrCreateAddress(identityKey)
    await vault.protectWithPasskey(identityKey)
    vault.lock(identityKey)

    const unlocking = vault.unlockWithPasskey(identityKey)
    vault.lock(identityKey)
    derive.resolve(new Uint8Array(32).fill(7))

    await expect(unlocking).rejects.toThrow('changed')
    expect(vault.isUnlocked(identityKey)).toBe(false)
  })

  it('creates one stable wallet when tabs race to initialize the same identity', async () => {
    const firstStore = new IndexedDbWalletStore(indexedDB)
    const secondStore = new IndexedDbWalletStore(indexedDB)
    const first = new WalletVault({
      store: firstStore,
      crypto: globalThis.crypto,
      passkeys: testPasskey,
    })
    const second = new WalletVault({
      store: secondStore,
      crypto: globalThis.crypto,
      passkeys: testPasskey,
    })
    const addresses = await Promise.all([
      first.getOrCreateAddress('issuer|racing'),
      second.getOrCreateAddress('issuer|racing'),
    ])

    expect(addresses[0]).toBe(addresses[1])
    expect((await firstStore.get('issuer|racing'))?.publicKey).toBe(addresses[0])
  })

  it('allows only one server user to claim a wallet across vault instances', async () => {
    const firstStore = new IndexedDbWalletStore(indexedDB)
    const secondStore = new IndexedDbWalletStore(indexedDB)
    const first = new WalletVault({
      store: firstStore,
      crypto: globalThis.crypto,
      passkeys: testPasskey,
    })

    const second = new WalletVault({
      store: secondStore,
      crypto: globalThis.crypto,
      passkeys: testPasskey,
    })
    const identityKey = 'issuer|claim-race'
    await first.getOrCreateAddress(identityKey)
    const results = await Promise.allSettled([
      first.associateServerUser(identityKey, 'server-user-a'),
      second.associateServerUser(identityKey, 'server-user-b'),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      status: 'rejected',
      reason: { code: 'SESSION' },
    })
    expect(['server-user-a', 'server-user-b']).toContain(
      (await firstStore.get(identityKey))?.serverUserId,
    )
  })

  it('preserves a same-owner association reasserted by another instance before cancellation rollback', async () => {
    const store = new IndexedDbWalletStore(indexedDB)
    const committed = deferred<boolean>()
    const finish = deferred<boolean>()
    let pause = true
    const delayed: WalletStore = {
      get: (key) => store.get(key),
      getAllByServerUserId: (id) => store.getAllByServerUserId(id),
      createIfAbsent: (record) => store.createIfAbsent(record),
      put: (record) => store.put(record),
      delete: (key) => store.delete(key),
      async update(key, update) {
        const result = await store.update(key, update)
        if (pause) {
          pause = false
          committed.resolve(true)
          await finish.promise
        }
        return result
      },
    }
    const first = new WalletVault({ store: delayed })
    const second = new WalletVault({ store })
    const key = 'issuer|same-owner-reassertion'
    await first.getOrCreateAddress(key)
    const association = first.associateServerUser(key, 'owner-U')
    const rejected = expect(association).rejects.toMatchObject({ code: 'WALLET_LOCKED' })
    await committed.promise
    await second.associateServerUser(key, 'owner-U')
    first.lock(key)
    finish.resolve(true)
    await rejected
    expect((await store.get(key))?.serverUserId).toBe('owner-U')
    await expect(second.associateServerUser(key, 'owner-V')).rejects.toMatchObject({
      code: 'SESSION',
    })
  })

  it('orders reuse behind cancelled creation completion and retains an adopted key across instances', async () => {
    const store = new IndexedDbWalletStore(indexedDB)
    const committed = deferred<boolean>()
    const finish = deferred<boolean>()
    const delayed: WalletStore = {
      get: (key) => store.get(key),
      getAllByServerUserId: (id) => store.getAllByServerUserId(id),
      put: (record) => store.put(record),
      delete: (key) => store.delete(key),
      update: (key, update) => store.update(key, update),
      async createIfAbsent(record) {
        const result = await store.createIfAbsent(record)
        committed.resolve(true)
        await finish.promise
        return result
      },
    }
    const first = new WalletVault({ store: delayed })
    const second = new WalletVault({ store })
    const key = 'issuer|adopted-creation'
    const creation = first.getOrCreateAddress(key)
    const cancelled = expect(creation).rejects.toMatchObject({ code: 'WALLET_LOCKED' })
    await committed.promise
    first.lock(key)
    const adopted = await second.getOrCreateAddress(key)
    await second.associateServerUser(key, 'registered-owner')
    let reused = false
    const reuse = first.getOrCreateAddress(key).then((value) => {
      reused = true
      return value
    })
    await Promise.resolve()
    expect(reused).toBe(false)
    finish.resolve(true)
    await cancelled
    expect(await reuse).toBe(adopted)
    expect((await store.get(key))?.publicKey).toBe(adopted)
    await first.unlock(key)
    const signer = await first.getSigner(key)
    const bytes = new Uint8Array([9])
    const signature = await signer.signTransactionMessage?.(bytes)
    if (!signature) throw new Error('Expected signature')
    expect(ed25519.verify(signature, bytes, decodeBase58(adopted))).toBe(true)
  })
  it('preserves the winning passkey when two vault instances protect concurrently', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const firstStore = new IndexedDbWalletStore(indexedDB)
    const secondStore = new IndexedDbWalletStore(indexedDB)
    const firstPasskeys: PasskeyAdapter = {
      ...testPasskey,
      register: () =>
        Promise.resolve({ credentialId: new Uint8Array([1]), kek: new Uint8Array(32).fill(1) }),
    }
    const secondRegistration = deferred<{ credentialId: Uint8Array; kek: Uint8Array }>()
    const secondRegistrationStarted = deferred<boolean>()
    const secondPasskeys: PasskeyAdapter = {
      ...testPasskey,
      register: () => {
        secondRegistrationStarted.resolve(true)
        return secondRegistration.promise
      },
    }
    const first = new WalletVault({
      store: firstStore,
      crypto: globalThis.crypto,
      passkeys: firstPasskeys,
    })
    const second = new WalletVault({
      store: secondStore,
      crypto: globalThis.crypto,
      passkeys: secondPasskeys,
    })
    const identityKey = 'issuer|passkey-race'
    await first.getOrCreateAddress(identityKey)
    await second.unlock(identityKey)

    const firstProtection = first.protectWithPasskey(identityKey)
    const secondProtection = second.protectWithPasskey(identityKey)
    await secondRegistrationStarted.promise
    await firstProtection
    secondRegistration.resolve({
      credentialId: new Uint8Array([2]),
      kek: new Uint8Array(32).fill(2),
    })

    await expect(secondProtection).rejects.toMatchObject({ code: 'WALLET_LOCKED' })
    const stored = await firstStore.get(identityKey)
    expect(stored?.protection).toBe('passkey')
    expect(Array.from(stored?.credentialId ?? [])).toEqual([1])
    expect(stored?.secret).toBeUndefined()
  })

  it('preserves server association when passkey protection races another vault', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' })
    const store = new IndexedDbWalletStore(indexedDB)
    const registration = deferred<{ credentialId: Uint8Array; kek: Uint8Array }>()
    const registrationStarted = deferred<boolean>()
    const passkeys: PasskeyAdapter = {
      ...testPasskey,
      register: () => {
        registrationStarted.resolve(true)
        return registration.promise
      },
    }
    const protectingVault = new WalletVault({ store, crypto: globalThis.crypto, passkeys })
    const associatingVault = new WalletVault({
      store: new IndexedDbWalletStore(indexedDB),
      crypto: globalThis.crypto,
      passkeys: testPasskey,
    })
    const identityKey = 'issuer|association-protection-race'
    await protectingVault.getOrCreateAddress(identityKey)
    const protecting = protectingVault.protectWithPasskey(identityKey)
    await registrationStarted.promise
    await associatingVault.associateServerUser(identityKey, 'server-user')
    registration.resolve({
      credentialId: new Uint8Array([3]),
      kek: new Uint8Array(32).fill(7),
    })

    await protecting
    const stored = await store.get(identityKey)
    expect(stored?.serverUserId).toBe('server-user')
    expect(stored?.protection).toBe('passkey')
  })
})
