import { AltudeWalletError } from './errors.js'
import type {
  SessionTokenStore,
  StoredWalletSession,
  WalletStore,
  WalletStoreCreateResult,
  WalletStoreRecord,
} from './types.js'

const DATABASE_NAME = 'altude-wallet'
const DATABASE_VERSION = 1
const WALLET_STORE = 'wallets'

export class IndexedDbWalletStore implements WalletStore {
  readonly #factory: IDBFactory
  #database?: Promise<IDBDatabase>

  constructor(factory?: IDBFactory) {
    const indexedDb = factory ?? globalThis.indexedDB
    if (typeof indexedDb === 'undefined') {
      throw new AltudeWalletError(
        'CONFIGURATION',
        'IndexedDB is not available. Provide a WalletStore for this runtime.',
      )
    }
    this.#factory = indexedDb
  }

  async get(identityKey: string): Promise<WalletStoreRecord | undefined> {
    return this.#request(
      'readonly',
      (store) => store.get(identityKey) as IDBRequest<WalletStoreRecord | undefined>,
    )
  }

  async getAllByServerUserId(serverUserId: string): Promise<WalletStoreRecord[]> {
    const records = await this.#request(
      'readonly',
      (store) => store.getAll() as IDBRequest<WalletStoreRecord[]>,
    )
    return records.filter((record) => record.serverUserId === serverUserId)
  }

  async createIfAbsent(record: WalletStoreRecord): Promise<WalletStoreCreateResult> {
    const database = await this.#open()
    return new Promise<WalletStoreCreateResult>((resolve, reject) => {
      const transaction = database.transaction(WALLET_STORE, 'readwrite')
      const store = transaction.objectStore(WALLET_STORE)
      const request = store.get(record.identityKey) as IDBRequest<WalletStoreRecord | undefined>
      let result: WalletStoreCreateResult = { record, created: true }
      request.onsuccess = () => {
        if (request.result) {
          result = { record: request.result, created: false }
        } else {
          store.add(record)
        }
      }
      request.onerror = () => {
        reject(request.error ?? new Error('Unable to read the local wallet record.'))
      }
      transaction.oncomplete = () => {
        resolve(result)
      }
      transaction.onerror = () => {
        reject(transaction.error ?? new Error('Unable to create the local wallet record.'))
      }
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('Local wallet creation was aborted.'))
      }
    })
  }

  async update(
    identityKey: string,
    update: (record: WalletStoreRecord | undefined) => WalletStoreRecord | undefined,
  ): Promise<WalletStoreRecord | undefined> {
    const database = await this.#open()
    return new Promise<WalletStoreRecord | undefined>((resolve, reject) => {
      const transaction = database.transaction(WALLET_STORE, 'readwrite')
      const store = transaction.objectStore(WALLET_STORE)
      const request = store.get(identityKey) as IDBRequest<WalletStoreRecord | undefined>
      let result: WalletStoreRecord | undefined
      let updateError: unknown
      request.onsuccess = () => {
        try {
          result = update(request.result)
          if (result) store.put(result)
          else store.delete(identityKey)
        } catch (error) {
          updateError = error
          transaction.abort()
        }
      }
      request.onerror = () => {
        reject(request.error ?? new Error('Unable to read the local wallet record.'))
      }
      transaction.oncomplete = () => {
        resolve(result)
      }
      transaction.onerror = () => {
        reject(
          updateError instanceof Error
            ? updateError
            : (transaction.error ?? new Error('IndexedDB wallet transaction failed.')),
        )
      }
      transaction.onabort = () => {
        reject(
          updateError instanceof Error
            ? updateError
            : (transaction.error ?? new Error('IndexedDB wallet transaction aborted.')),
        )
      }
    })
  }

  async put(record: WalletStoreRecord): Promise<void> {
    await this.#request('readwrite', (store) => {
      return store.put(record)
    })
  }

  async delete(identityKey: string): Promise<void> {
    await this.#request('readwrite', (store) => {
      return store.delete(identityKey)
    })
  }

  async #request<T = IDBValidKey>(
    mode: IDBTransactionMode,
    createRequest: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const database = await this.#open()
    return new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(WALLET_STORE, mode)
      const request = createRequest(transaction.objectStore(WALLET_STORE))
      let result: T | undefined
      request.onsuccess = () => {
        result = request.result
      }
      request.onerror = () => {
        reject(request.error ?? new Error('IndexedDB wallet storage failed.'))
      }
      transaction.oncomplete = () => {
        resolve(result as T)
      }
      transaction.onerror = () => {
        reject(transaction.error ?? new Error('IndexedDB wallet transaction failed.'))
      }
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('IndexedDB wallet transaction aborted.'))
      }
    })
  }

  #open(): Promise<IDBDatabase> {
    if (this.#database) return this.#database
    this.#database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.#factory.open(DATABASE_NAME, DATABASE_VERSION)
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(WALLET_STORE)) {
          database.createObjectStore(WALLET_STORE, { keyPath: 'identityKey' })
        }
      }
      request.onsuccess = () => {
        resolve(request.result)
      }
      request.onerror = () => {
        reject(request.error ?? new Error('Unable to open IndexedDB wallet storage.'))
      }
      request.onblocked = () => {
        reject(new Error('IndexedDB wallet storage upgrade is blocked by another tab.'))
      }
    })
    return this.#database
  }
}

export class MemorySessionTokenStore implements SessionTokenStore {
  readonly #sessions = new Map<string, StoredWalletSession>()

  get(scope: string): Promise<StoredWalletSession | null> {
    return Promise.resolve(this.#sessions.get(scope) ?? null)
  }

  update(
    scope: string,
    update: (current: StoredWalletSession | null) => StoredWalletSession | null,
  ): Promise<StoredWalletSession | null> {
    return Promise.resolve().then(() => {
      const next = update(this.#sessions.get(scope) ?? null)
      if (next) this.#sessions.set(scope, next)
      else this.#sessions.delete(scope)
      return next
    })
  }
}

const browserGlobals: { navigator?: Partial<Navigator> } = globalThis

export class BrowserSessionTokenStore implements SessionTokenStore {
  readonly #storage: Storage
  readonly #key: string

  constructor(storage?: Storage, key = 'altude.wallet.session') {
    const sessionStorage = storage ?? globalThis.sessionStorage
    if (typeof sessionStorage === 'undefined') {
      throw new AltudeWalletError(
        'CONFIGURATION',
        'Session Storage is not available in this browser context.',
      )
    }
    if (!key.trim()) throw new AltudeWalletError('CONFIGURATION', 'A storage key is required.')
    this.#storage = sessionStorage
    this.#key = key
  }

  async get(scope: string): Promise<StoredWalletSession | null> {
    const key = this.#scopedKey(scope)
    const locks = browserGlobals.navigator?.locks
    return locks ? locks.request(key, { mode: 'shared' }, () => this.#read(key)) : this.#read(key)
  }

  async update(
    scope: string,
    update: (current: StoredWalletSession | null) => StoredWalletSession | null,
  ): Promise<StoredWalletSession | null> {
    const key = this.#scopedKey(scope)
    const write = () => {
      const current = this.#read(key)
      const next = update(current)
      if (next !== current) {
        if (next) this.#storage.setItem(key, JSON.stringify(next))
        else this.#storage.removeItem(key)
      }
      return next
    }
    // Serialize across browser contexts as well when a shared Storage is supplied.
    const locks = browserGlobals.navigator?.locks
    return locks ? locks.request(key, write) : write()
  }

  #scopedKey(scope: string): string {
    return `altude.wallet.session.v2:${JSON.stringify([this.#key, scope])}`
  }

  #read(key: string): StoredWalletSession | null {
    // Unscoped legacy keys are deliberately never read, even with a custom key prefix.
    const value = this.#storage.getItem(key)
    if (value === null) return null
    const record = JSON.parse(value) as Partial<StoredWalletSession> | null
    if (
      !record || typeof record.id !== 'string' || !record.id ||
      typeof record.token !== 'string' || !record.token ||
      (record.appId !== undefined && (typeof record.appId !== 'string' || !record.appId)) ||
      (record.lockId !== undefined && typeof record.lockId !== 'string') ||
      (record.state !== 'restorable' && record.state !== 'locked' && record.state !== 'revocation-only')
    ) {
      throw new AltudeWalletError('SESSION', 'Stored wallet session is invalid. Clear this app’s session storage before signing in again.')
    }
    return record as StoredWalletSession
  }
}
