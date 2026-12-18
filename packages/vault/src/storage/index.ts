/**
 * VaultStorage — abstraction over the underlying persistence layer.
 *
 * Two implementations are provided:
 *  - NodeVaultStorage  — filesystem-backed (Node.js), enforces OWS permission model
 *  - BrowserVaultStorage — IndexedDB-backed (browser), uses Web Crypto API
 *
 * OWS permission requirements (storage format spec §Filesystem Permissions):
 *   ~/.ows/              drwx------  (700)
 *   ~/.ows/wallets/      drwx------  (700)
 *   ~/.ows/wallets/*.json -rw-------  (600)
 *   ~/.ows/keys/         drwx------  (700)
 *   ~/.ows/keys/*.json   -rw-------  (600)
 *   ~/.ows/policies/     drwxr-xr-x  (755)
 *   ~/.ows/policies/*.json -rw-r--r-- (644)
 */

import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { constants as fsConstants } from 'node:fs'
import { vaultStorageError } from '@altude/core'

export interface VaultStorage {
  /** Read a file. Returns null if not found. */
  read(path: string): Promise<string | null>
  /** Write a file, creating parent directories as needed. */
  write(path: string, data: string): Promise<void>
  /** Delete a file. No-op if not found. */
  delete(path: string): Promise<void>
  /** List entries (files + dirs) in a directory. Returns [] if not found. */
  list(dir: string): Promise<string[]>
  /** Verify that vault directory permissions are safe. Throws on violations. */
  checkPermissions(): Promise<void>
}

// ---------------------------------------------------------------------------
// NodeVaultStorage
// ---------------------------------------------------------------------------

export class NodeVaultStorage implements VaultStorage {
  readonly vaultPath: string

  constructor(vaultPath?: string) {
    // Keep default path derivation dependency-free so ESM builds do not rely
    // on CommonJS require shims.
    this.vaultPath = resolve(vaultPath ?? this.#defaultVaultPath())
  }

  #defaultVaultPath(): string {
    const home = process.env['HOME'] ?? process.env['USERPROFILE'] ?? '.'
    return this.#join(home, '.ows')
  }

  async #fsp() {
    return import('node:fs/promises')
  }

  #join(...parts: string[]): string {
    return join(...parts)
  }

  async read(filePath: string): Promise<string | null> {
    const fsp = await this.#fsp()
    try {
      filePath = await this.#assertSafePath(filePath)
      return await fsp.readFile(filePath, 'utf-8')
    } catch (err: unknown) {
      if (isNodeError(err) && err.code === 'ENOENT') return null
      throw err
    }
  }

  /** Read an explicit external file, e.g. a user-selected keypair import. */
  async readExternalFile(filePath: string): Promise<string | null> {
    const fsp = await this.#fsp()
    const resolvedPath = resolve(filePath)
    try {
      const stat = await fsp.lstat(resolvedPath)
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw vaultStorageError('External import must be a regular, non-symlinked file')
      }
      if (typeof stat.nlink === 'number' && stat.nlink !== 1) {
        throw vaultStorageError('External import file must have a single link')
      }
      return await fsp.readFile(resolvedPath, 'utf-8')
    } catch (err: unknown) {
      if (isNodeError(err) && err.code === 'ENOENT') return null
      throw err
    }
  }

  async write(filePath: string, data: string): Promise<void> {
    const fsp = await this.#fsp()
    filePath = await this.#assertSafePath(filePath)
    const dir = dirname(filePath)
    await fsp.mkdir(dir, { recursive: true })
    filePath = await this.#assertSafePath(filePath)

    // Determine permission mode from the path
    const mode = this.#modeFor(filePath)
    await fsp.writeFile(filePath, data, { encoding: 'utf-8', mode })

    // Enforce directory permissions
    const dirMode = this.#dirModeFor(dir)
    await fsp.chmod(dir, dirMode)
  }

  async writeAtomic(
    filePath: string,
    data: string,
    expectedContent?: string,
  ): Promise<void> {
    const fsp = await this.#fsp()
    filePath = await this.#assertSafePath(filePath)
    const dir = dirname(filePath)
    await fsp.mkdir(dir, { recursive: true })
    filePath = await this.#assertSafePath(filePath)

    if (expectedContent !== undefined) {
      let current: string
      try {
        current = await fsp.readFile(filePath, 'utf-8')
      } catch (err: unknown) {
        if (isNodeError(err) && err.code === 'ENOENT') {
          throw vaultStorageError('Vault file changed during the operation')
        }
        throw err
      }
      if (current !== expectedContent) {
        throw vaultStorageError('Vault file changed during the operation')
      }
    } else {
      try {
        await fsp.lstat(filePath)
        throw vaultStorageError('Vault file already exists')
      } catch (err: unknown) {
        if (isNodeError(err) && err.code !== 'ENOENT') throw err
      }
    }

    const mode = this.#modeFor(filePath)
    const tempSuffix = globalThis.crypto.randomUUID()
    const tempPath = join(dir, `.${basename(filePath)}.${String(process.pid)}.${tempSuffix}.tmp`)
    let handle
    try {
      handle = await fsp.open(tempPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, mode)
      await handle.writeFile(data, 'utf-8')
      await handle.sync()
      await handle.close()
      handle = undefined
      await fsp.chmod(tempPath, mode)

      if (expectedContent !== undefined) {
        const current = await fsp.readFile(filePath, 'utf-8')
        if (current !== expectedContent) {
          throw vaultStorageError('Vault file changed during the operation')
        }
      }

      await fsp.rename(tempPath, filePath)
      await fsp.chmod(dir, this.#dirModeFor(dir))
    } finally {
      if (handle) await handle.close().catch(() => undefined)
      await fsp.unlink(tempPath).catch(() => undefined)
    }
  }

  async delete(filePath: string): Promise<void> {
    const fsp = await this.#fsp()
    try {
      filePath = await this.#assertSafePath(filePath)
      await fsp.unlink(filePath)
    } catch (err: unknown) {
      if (isNodeError(err) && err.code === 'ENOENT') return
      throw err
    }
  }

  async list(dir: string): Promise<string[]> {
    const fsp = await this.#fsp()
    try {
      dir = await this.#assertSafePath(dir, true)
      return await fsp.readdir(dir)
    } catch (err: unknown) {
      if (isNodeError(err) && err.code === 'ENOENT') return []
      throw err
    }
  }

  async checkPermissions(): Promise<void> {
    const { vaultPermissionError } = await import('@altude/core')
    const fsp = await this.#fsp()

    const sensitiveSubdirs = ['wallets', 'keys']
    for (const sub of sensitiveSubdirs) {
      const dir = this.#join(this.vaultPath, sub)
      try {
        const stat = await fsp.lstat(dir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw vaultStorageError(`Unsafe vault directory: ${dir}`)
        }
        // 0o700 = 448 decimal
        if ((stat.mode & 0o777) !== 0o700) {
          throw vaultPermissionError(dir)
        }
      } catch (err: unknown) {
        if (isNodeError(err) && err.code === 'ENOENT') continue
        throw err
      }

      // Check individual files inside
      const entries = await this.list(dir)
      for (const entry of entries) {
        const filePath = this.#join(dir, entry)
        const stat = await fsp.lstat(filePath)
        if (stat.isSymbolicLink()) {
          throw vaultStorageError(`Symbolic links are not allowed in vault storage`)
        }
        if ((stat.mode & 0o777) !== 0o600) {
          throw vaultPermissionError(filePath)
        }
      }
    }
  }

  #modeFor(filePath: string): number {
    const rel = relative(this.vaultPath, resolve(filePath))
    if (rel.startsWith(`policies${sep}`)) return 0o644
    return 0o600
  }

  #dirModeFor(dir: string): number {
    const rel = relative(this.vaultPath, resolve(dir))
    if (rel === 'policies' || rel.startsWith(`policies${sep}`)) return 0o755
    return 0o700
  }

  async #assertSafePath(filePath: string, directory = false): Promise<string> {
    const resolvedPath = resolve(filePath)
    const vaultRoot = resolve(this.vaultPath)
    const subdir = ['wallets', 'keys', 'policies', 'logs'].find((name) =>
      isPathWithin(resolve(vaultRoot, name), resolvedPath),
    )
    if (!subdir) {
      throw vaultStorageError('Managed vault operation is outside the vault storage directories')
    }

    const intendedDir = resolve(vaultRoot, subdir)
    const childPath = relative(intendedDir, resolvedPath)
    const extension = subdir === 'logs' ? '.jsonl' : '.json'
    if (
      (directory && childPath !== '') ||
      (!directory &&
        (childPath === '' || childPath.includes(sep) || !childPath.endsWith(extension)))
    ) {
      throw vaultStorageError('Vault storage path is outside its intended directory')
    }

    const fsp = await this.#fsp()
    const vaultRootStat = await fsp.lstat(vaultRoot).catch((err: unknown) => {
      if (isNodeError(err) && err.code === 'ENOENT') return null
      throw err
    })
    if (vaultRootStat && (vaultRootStat.isSymbolicLink() || !vaultRootStat.isDirectory())) {
      throw vaultStorageError('Symbolic links and non-directories are not allowed for vault storage')
    }
    let dirStat
    try {
      dirStat = await fsp.lstat(intendedDir)
    } catch (err: unknown) {
      if (isNodeError(err) && err.code === 'ENOENT') return resolvedPath
      throw err
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw vaultStorageError(
        'Symbolic links and non-directories are not allowed for vault storage',
      )
    }

    const canonicalVaultRoot = await fsp.realpath(vaultRoot)
    const canonicalDir = await fsp.realpath(intendedDir)
    if (!isPathWithin(canonicalVaultRoot, canonicalDir)) {
      throw vaultStorageError('Vault storage directory resolves outside the vault')
    }

    if (!directory) {
      const canonicalTarget = resolve(canonicalDir, childPath)
      if (!isPathWithin(canonicalDir, canonicalTarget)) {
        throw vaultStorageError('Vault storage path resolves outside its intended directory')
      }
      try {
        const targetStat = await fsp.lstat(resolvedPath)
        if (targetStat.isSymbolicLink()) {
          throw vaultStorageError('Symbolic links are not allowed in vault storage')
        }
        if (!targetStat.isFile()) {
          throw vaultStorageError('Vault managed files must be regular files')
        }
        if (typeof targetStat.nlink === 'number' && targetStat.nlink !== 1) {
          throw vaultStorageError('Vault managed files must have a single link')
        }
      } catch (err: unknown) {
        if (isNodeError(err) && err.code === 'ENOENT') return resolvedPath
        throw err
      }
    }

    return resolvedPath
  }

  /** Full path helpers used by the vault manager. */
  walletPath(id: string): string {
    return this.#identifierPath('wallets', id)
  }

  walletsDir(): string {
    return this.#join(this.vaultPath, 'wallets')
  }

  keyPath(id: string): string {
    return this.#identifierPath('keys', id)
  }

  keysDir(): string {
    return this.#join(this.vaultPath, 'keys')
  }

  policyPath(id: string): string {
    return this.#identifierPath('policies', id)
  }

  policiesDir(): string {
    return this.#join(this.vaultPath, 'policies')
  }

  auditLogPath(): string {
    return this.#join(this.vaultPath, 'logs', 'audit.jsonl')
  }

  #identifierPath(directory: string, id: string): string {
    if (!isVaultIdentifier(id) && !isSafeLegacyVaultIdentifier(id)) {
      throw vaultStorageError(`Invalid ${directory} identifier`)
    }
    return this.#join(this.vaultPath, directory, `${id}.json`)
  }
}

const VAULT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9])?$/
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

export function isVaultIdentifier(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    VAULT_ID_PATTERN.test(id) &&
    !id.includes('..') &&
    !WINDOWS_RESERVED_NAME.test(id)
  )
}

export function isSafeLegacyVaultIdentifier(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 128 &&
    !/[:/\\]/.test(id) &&
    !id.includes('\u0000') &&
    id !== '.' &&
    id !== '..' &&
    !id.includes('..') &&
    !WINDOWS_RESERVED_NAME.test(id)
  )
}

// ---------------------------------------------------------------------------
// BrowserVaultStorage (IndexedDB)
// ---------------------------------------------------------------------------

const IDB_DB_NAME = 'altude-ows-vault'
const IDB_VERSION = 1
const STORES = ['wallets', 'keys', 'policies', 'logs'] as const
type StoreName = (typeof STORES)[number]

export class BrowserVaultStorage implements VaultStorage {
  #db: IDBDatabase | null = null

  async #openDb(): Promise<IDBDatabase> {
    if (this.#db) return this.#db
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_DB_NAME, IDB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        for (const store of STORES) {
          if (!db.objectStoreNames.contains(store)) {
            db.createObjectStore(store)
          }
        }
      }
      req.onsuccess = () => {
        this.#db = req.result
        resolve(req.result)
      }
      req.onerror = () => {
        reject(req.error ?? new Error('IDB open error'))
      }
    })
  }

  /** Parse a virtual path like "wallets/abc.json" into store + key. */
  #parsePath(path: string): { store: StoreName; key: string } {
    const parts = path.split('/')
    const store = (parts[0] as StoreName | undefined) ?? 'wallets'
    const key = parts.slice(1).join('/')
    return { store, key }
  }

  async read(path: string): Promise<string | null> {
    const db = await this.#openDb()
    const { store, key } = this.#parsePath(path)
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly')
      const req = tx.objectStore(store).get(key)
      req.onsuccess = () => {
        resolve((req.result as string | undefined) ?? null)
      }
      req.onerror = () => {
        reject(req.error ?? new Error('IDB read error'))
      }
    })
  }

  async write(path: string, data: string): Promise<void> {
    const db = await this.#openDb()
    const { store, key } = this.#parsePath(path)
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      tx.objectStore(store).put(data, key)
      tx.oncomplete = () => {
        resolve()
      }
      tx.onerror = () => {
        reject(tx.error ?? new Error('IDB write error'))
      }
    })
  }

  async delete(path: string): Promise<void> {
    const db = await this.#openDb()
    const { store, key } = this.#parsePath(path)
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      tx.objectStore(store).delete(key)
      tx.oncomplete = () => {
        resolve()
      }
      tx.onerror = () => {
        reject(tx.error ?? new Error('IDB delete error'))
      }
    })
  }

  async list(dir: string): Promise<string[]> {
    const db = await this.#openDb()
    const store = dir as StoreName
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly')
      const req = tx.objectStore(store).getAllKeys()
      req.onsuccess = () => {
        resolve(req.result.map(String))
      }
      req.onerror = () => {
        reject(req.error ?? new Error('IDB list error'))
      }
    })
  }

  /** Browser has no filesystem permissions to check. */
  async checkPermissions(): Promise<void> {
    // No-op in browser
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isNodeError(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err
}

function isPathWithin(directory: string, target: string): boolean {
  const rel = relative(directory, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}
