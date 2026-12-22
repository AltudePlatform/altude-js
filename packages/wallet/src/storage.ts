import { AltudeWalletError } from './errors.js'
import type {
  SessionTokenRecord,
  SessionTokenStore,
  WalletStore,
  WalletStoreCreateResult,
  WalletStoreRecord,
} from './types.js'

export function browserSessionScope(deployment: string, appId: string): string {
  return JSON.stringify([deployment, 'broker', appId])
}

export function isExpiredBrowserRevocation(
  record: SessionTokenRecord | undefined,
): record is Exclude<SessionTokenRecord, { status: 'empty' }> & { status: 'revocation-only'; appId: string; expiresAtMs: number } {
  return record?.status === 'revocation-only' && record.appId !== undefined &&
    typeof record.expiresAtMs === 'number' && Number.isSafeInteger(record.expiresAtMs) &&
    record.expiresAtMs > 0 && record.expiresAtMs <= Date.now()
}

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
  readonly #records = new Map<string, SessionTokenRecord>()

  get(scope: string): Promise<SessionTokenRecord | undefined> {
    return Promise.resolve(this.#records.get(scope))
  }

  async update(
    scope: string,
    update: (record: SessionTokenRecord | undefined) => SessionTokenRecord | undefined,
  ): Promise<SessionTokenRecord | undefined> {
    const record = update(this.#records.get(scope))
    if (record) this.#records.set(scope, record)
    else this.#records.delete(scope)
    return Promise.resolve(record)
  }
}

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

  async get(scope: string): Promise<SessionTokenRecord | undefined> {
    return Promise.resolve(this.#read(this.#scopeKey(scope)))
  }

  async update(
    scope: string,
    update: (record: SessionTokenRecord | undefined) => SessionTokenRecord | undefined,
  ): Promise<SessionTokenRecord | undefined> {
    const key = this.#scopeKey(scope)
    const mutate = () => {
      const current = this.#read(key)
      const record = update(current)
      if (record !== current) {
        if (record) this.#storage.setItem(key, JSON.stringify(record))
        else this.#storage.removeItem(key)
      }
      return record
    }
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    if (typeof locks !== 'undefined') return locks.request(`altude-wallet-session:${key}`, mutate)
    return mutate()
  }

  #scopeKey(scope: string): string {
    return `${this.#key}.v1:${scope}`
  }

  #read(key: string): SessionTokenRecord | undefined {
    const raw = this.#storage.getItem(key)
    if (raw === null) return undefined
    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      return undefined
    }
    if (!value || typeof value !== 'object') return undefined
    const record = value as Partial<SessionTokenRecord>
    if (typeof record.revision !== 'number' || !Number.isSafeInteger(record.revision) || record.revision < 1)
      return undefined
    if (record.status === 'empty') return { status: 'empty', revision: record.revision }
    if (
      (record.status === 'active' || record.status === 'locked' || record.status === 'revocation-only') &&
      typeof record.token === 'string' && record.token.trim() && !/[\r\n]/.test(record.token) &&
      typeof record.sessionId === 'string' && record.sessionId &&
      (record.appId === undefined || (typeof record.appId === 'string' && record.appId.trim()))
    ) return record as SessionTokenRecord
    return undefined
  }
}
