/**
 * @altude/vault — integration tests
 *
 * Full lifecycle: create wallet → create API key → sign with agent token
 * → verify policy denial → revoke key → verify token useless.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AltudeVault } from '../src/vault.js'
import { encryptWithPassphrase } from '../src/crypto/index.js'
import type { OWSPolicy } from '@altude/core'

let vaultPath: string
let outsidePath: string | undefined
let vault: AltudeVault

beforeEach(async () => {
  vaultPath = await mkdtemp(join(tmpdir(), 'altude-vault-test-'))
  outsidePath = undefined
  vault = new AltudeVault(vaultPath)
})

afterEach(async () => {
  await rm(vaultPath, { recursive: true, force: true })
  if (outsidePath) await rm(outsidePath, { recursive: true, force: true })
})

describe('wallet lifecycle', () => {
  it('creates and lists a wallet', async () => {
    const wallet = await vault.createWallet({ name: 'test-wallet', passphrase: 'test-passphrase' })
    expect(wallet.name).toBe('test-wallet')
    expect(wallet.accounts).toHaveLength(1)
    expect(wallet.accounts[0]?.chainId).toContain('solana')

    const all = await vault.listWallets()
    expect(all).toHaveLength(1)
    expect(all[0]?.id).toBe(wallet.id)
  })

  it('looks up a wallet by name', async () => {
    const created = await vault.createWallet({ name: 'lookup-test', passphrase: 'test-passphrase' })
    const found = await vault.getWallet('lookup-test')
    expect(found.id).toBe(created.id)
  })

  it('keeps wallet names separate from filesystem identifiers', async () => {
    const created = await vault.createWallet({
      name: '../friendly wallet',
      passphrase: 'test-passphrase',
    })
    expect((await vault.getWallet('../friendly wallet')).id).toBe(created.id)
    await expect(vault.getWallet('../../outside')).rejects.toThrow()
    await expect(vault.deleteWallet('../../outside')).rejects.toThrow()
  })

  it('renames a wallet', async () => {
    await vault.createWallet({ name: 'old-name', passphrase: 'test-passphrase' })
    const renamed = await vault.renameWallet('old-name', 'new-name')
    expect(renamed.name).toBe('new-name')
    const found = await vault.getWallet('new-name')
    expect(found.name).toBe('new-name')
  })

  it('deletes a wallet', async () => {
    await vault.createWallet({ name: 'to-delete', passphrase: 'test-passphrase' })
    await vault.deleteWallet('to-delete')
    const all = await vault.listWallets()
    expect(all).toHaveLength(0)
  })

  it('exports and re-imports a mnemonic wallet', async () => {
    const passphrase = 'test-passphrase-123'
    await vault.createWallet({ name: 'export-test', passphrase, words: 12 })
    const mnemonic = await vault.exportWallet('export-test', passphrase)
    expect(mnemonic.split(' ')).toHaveLength(12)

    const imported = await vault.importWalletMnemonic('reimported', mnemonic, passphrase)
    expect(imported.accounts[0]?.address).toBe(
      (await vault.getWallet('export-test')).accounts[0]?.address,
    )
  })

  it('fails to export with wrong passphrase', async () => {
    await vault.createWallet({ name: 'locked', passphrase: 'correct' })
    await expect(vault.exportWallet('locked', 'wrong')).rejects.toThrow()
  })

  it('requires non-empty passphrases for wallet creation and imports', async () => {
    await expect(
      Reflect.apply(vault.createWallet.bind(vault), vault, [{ name: 'omitted-passphrase' }]),
    ).rejects.toThrow('non-empty passphrase')
    await expect(
      vault.createWallet({ name: 'blank-passphrase', passphrase: '  ' }),
    ).rejects.toThrow('non-empty passphrase')
    await expect(vault.importWalletMnemonic('blank-mnemonic', 'not-used', '')).rejects.toThrow(
      'non-empty passphrase',
    )
    await expect(
      vault.importWalletPrivateKey('blank-private-key', new Uint8Array(32), ''),
    ).rejects.toThrow('non-empty passphrase')
    await expect(
      vault.importSolanaKeypairJson('blank-keypair', join(vaultPath, 'missing.json'), ''),
    ).rejects.toThrow('non-empty passphrase')
    expect(await vault.listWallets()).toHaveLength(0)
  })

  it('migrates a legacy empty-passphrase wallet in place', async () => {
    const wallet = await vault.createWallet({ name: 'legacy-wallet', passphrase: 'initial' })
    const mnemonic = await vault.exportWallet(wallet.id, 'initial')
    const path = vault.storage.walletPath(wallet.id)
    const legacy = JSON.parse((await vault.storage.read(path)) ?? '') as {
      crypto: Awaited<ReturnType<typeof encryptWithPassphrase>>
      [key: string]: unknown
    }
    legacy.crypto = await encryptWithPassphrase(new TextEncoder().encode(mnemonic), '')
    await vault.storage.write(path, JSON.stringify(legacy))

    await expect(
      vault.createApiKey({
        name: 'existing-agent',
        walletId: wallet.id,
        passphrase: '',
      }),
    ).rejects.toThrow('non-empty passphrase')

    const migrated = await vault.changeWalletPassphrase(wallet.id, '', 'new-strong-passphrase')
    expect(migrated.id).toBe(wallet.id)
    expect(migrated.accounts[0]?.address).toBe(wallet.accounts[0]?.address)
    await expect(vault.exportWallet(wallet.id, '')).rejects.toThrow()
    expect(await vault.exportWallet(wallet.id, 'new-strong-passphrase')).toBe(mnemonic)
  })

  it('rejects blank API-key passphrases and unsafe identifiers', async () => {
    const wallet = await vault.createWallet({ name: 'path-check', passphrase: 'test-passphrase' })
    await expect(
      vault.createApiKey({ name: 'blank', walletId: wallet.id, passphrase: '' }),
    ).rejects.toThrow('non-empty passphrase')
    expect(() => vault.storage.walletPath('../outside')).toThrow()
    expect(() => vault.storage.keyPath('..\\outside')).toThrow()
    expect(() => vault.storage.policyPath('/tmp/outside')).toThrow()
    expect(() => vault.storage.walletPath('C:\\outside')).toThrow()
    expect(() => vault.storage.keyPath('C:relative')).toThrow()
    expect(() => vault.storage.policyPath('bad\u0000id')).toThrow()
    expect(() => vault.storage.walletPath('has..dots')).toThrow()
    expect(() => vault.storage.walletPath('con')).toThrow()
    await expect(vault.revokeApiKey('../outside')).rejects.toThrow()
    await expect(vault.loadPolicy('../outside')).rejects.toThrow()
    await expect(
      vault.savePolicy({
        id: '../outside',
        name: 'invalid',
        version: 1,
        created_at: new Date().toISOString(),
        rules: [],
        executable: null,
        config: null,
        action: 'deny',
      }),
    ).rejects.toThrow()
  })

  it('rejects passphrases that collide with the API-token namespace', async () => {
    await expect(
      vault.createWallet({ name: 'token-prefix', passphrase: 'ows_key_owner-secret' }),
    ).rejects.toThrow('API-token')
  })

  it('detects legacy empty-passphrase wallets and supports an owner credential explicitly', async () => {
    const wallet = await vault.createWallet({ name: 'legacy-detect', passphrase: 'initial' })
    const mnemonic = await vault.exportWallet(wallet.id, 'initial')
    const path = vault.storage.walletPath(wallet.id)
    const legacy = JSON.parse((await vault.storage.read(path)) ?? '') as {
      crypto: Awaited<ReturnType<typeof encryptWithPassphrase>>
      [key: string]: unknown
    }
    legacy.crypto = await encryptWithPassphrase(new TextEncoder().encode(mnemonic), '')
    await vault.storage.write(path, JSON.stringify(legacy))

    expect((await vault.detectLegacyEmptyPassphraseWallets()).map((entry) => entry.id)).toContain(
      wallet.id,
    )
  })

  it('detects competing wallet updates before atomic replacement', async () => {
    const wallet = await vault.createWallet({ name: 'atomic-wallet', passphrase: 'test-passphrase' })
    const path = vault.storage.walletPath(wallet.id)
    const original = await vault.storage.read(path)
    expect(original).not.toBeNull()

    await vault.storage.write(path, '{"changed":"by-a-competitor"}')
    await expect(
      vault.storage.writeAtomic(path, '{"replacement":"safe"}', original ?? ''),
    ).rejects.toThrow('changed')
    expect(await vault.storage.read(path)).toBe('{"changed":"by-a-competitor"}')
  })

  it('keeps legacy uppercase wallet identifiers readable and inventories them', async () => {
    const wallet = await vault.createWallet({ name: 'legacy-upper', passphrase: 'test-passphrase' })
    const source = vault.storage.walletPath(wallet.id)
    const target = vault.storage.walletPath('LEGACY_Wallet')
    await import('node:fs/promises').then(({ rename }) => rename(source, target))

    expect((await vault.listWallets()).some((entry) => entry.name === 'legacy-upper')).toBe(true)
    expect((await vault.getWallet('LEGACY_Wallet')).name).toBe('legacy-upper')
    expect((await vault.getLegacyIdentifierInventory()).wallets).toContain('LEGACY_Wallet')
  })

  it('rejects a wallet directory symlink before filesystem operations', async () => {
    outsidePath = await mkdtemp(join(tmpdir(), 'altude-vault-outside-'))
    await symlink(
      outsidePath,
      vault.storage.walletsDir(),
      process.platform === 'win32' ? 'junction' : 'dir',
    )

    const walletFile = vault.storage.walletPath('safe-id')
    await expect(vault.storage.read(walletFile)).rejects.toThrow('Symbolic links')
    await expect(vault.storage.write(walletFile, 'unexpected')).rejects.toThrow('Symbolic links')
    await expect(vault.storage.delete(walletFile)).rejects.toThrow('Symbolic links')
    expect(await readdir(outsidePath)).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('rejects a symlinked wallet file', async () => {
    outsidePath = await mkdtemp(join(tmpdir(), 'altude-vault-outside-'))
    await mkdir(vault.storage.walletsDir(), { recursive: true })
    const outsideFile = join(outsidePath, 'wallet.json')
    await writeFile(outsideFile, 'external')
    await symlink(outsideFile, vault.storage.walletPath('linked-wallet'), 'file')

    await expect(vault.storage.read(vault.storage.walletPath('linked-wallet'))).rejects.toThrow(
      'Symbolic links',
    )
    await expect(
      vault.storage.write(vault.storage.walletPath('linked-wallet'), 'changed'),
    ).rejects.toThrow('Symbolic links')
    await expect(vault.storage.delete(vault.storage.walletPath('linked-wallet'))).rejects.toThrow(
      'Symbolic links',
    )
    expect(await readFile(outsideFile, 'utf8')).toBe('external')
  })
})

describe('API key management', () => {
  it('creates and revokes an API key', async () => {
    const passphrase = 'vault-pass'
    const wallet = await vault.createWallet({ name: 'key-test', passphrase })
    const { keyInfo, token } = await vault.createApiKey({
      name: 'agent-key',
      walletId: wallet.id,
      passphrase,
    })

    expect(token).toMatch(/^ows_key_[0-9a-f]{64}$/)
    expect(keyInfo.wallet_ids).toContain(wallet.id)

    const keys = await vault.listApiKeys()
    expect(keys).toHaveLength(1)

    await vault.revokeApiKey(keyInfo.id)
    const remaining = await vault.listApiKeys()
    expect(remaining).toHaveLength(0)
  })

  it('keeps existing API tokens usable after wallet passphrase migration', async () => {
    const passphrase = 'vault-pass'
    const wallet = await vault.createWallet({ name: 'migrated-agent', passphrase })
    const { token } = await vault.createApiKey({
      name: 'agent-key',
      walletId: wallet.id,
      passphrase,
    })

    await vault.changeWalletPassphrase(wallet.id, passphrase, 'new-vault-pass')
    const result = await vault.signMessage(wallet.id, 'still-authorized', token)
    expect(result.signature).toMatch(/^[0-9a-f]{128}$/)
  })
})

describe('signing', () => {
  it('does not include a supplied API token in lookup errors', async () => {
    const passphrase = 'sign-pass'
    const wallet = await vault.createWallet({ name: 'redaction-signer', passphrase })
    const suppliedToken = 'ows_key_do-not-leak-this-token'

    try {
      await vault.signMessage(wallet.id, 'hello', suppliedToken)
      throw new Error('Expected signing to fail')
    } catch (err: unknown) {
      expect(String(err)).not.toContain(suppliedToken)
    }
  })
  it('signs a message with passphrase (owner mode)', async () => {
    const passphrase = 'sign-pass'
    const wallet = await vault.createWallet({ name: 'signer', passphrase })

    const result = await vault.signMessage(wallet.id, 'hello altude', passphrase)
    expect(result.signature).toMatch(/^[0-9a-f]{128}$/)
  })

  it('signs a message with API token (agent mode, no policies)', async () => {
    const passphrase = 'sign-pass'
    const wallet = await vault.createWallet({ name: 'agent-signer', passphrase })
    const { token } = await vault.createApiKey({
      name: 'agent',
      walletId: wallet.id,
      passphrase,
    })

    const result = await vault.signMessage(wallet.id, 'hello', token)
    expect(result.signature).toMatch(/^[0-9a-f]{128}$/)
  })

  it('enforces allowed_chains policy', async () => {
    const passphrase = 'policy-pass'
    const wallet = await vault.createWallet({ name: 'policy-wallet', passphrase })

    const policy: OWSPolicy = {
      id: 'evm-only',
      name: 'EVM Only',
      version: 1,
      created_at: new Date().toISOString(),
      rules: [{ type: 'allowed_chains', chain_ids: ['eip155:1'] }],
      executable: null,
      config: null,
      action: 'deny',
    }
    await vault.savePolicy(policy)

    const { token } = await vault.createApiKey({
      name: 'restricted-agent',
      walletId: wallet.id,
      passphrase,
      policyIds: ['evm-only'],
    })

    // Solana chain should be denied
    await expect(vault.signMessage(wallet.id, 'hello', token)).rejects.toMatchObject({
      code: 'POLICY_DENIED',
    })
  })

  it('rejects signing when a referenced policy has been deleted', async () => {
    const passphrase = 'deleted-policy-pass'
    const wallet = await vault.createWallet({ name: 'deleted-policy-wallet', passphrase })
    const policy: OWSPolicy = {
      id: 'deleted-policy',
      name: 'Deleted Policy',
      version: 1,
      created_at: new Date().toISOString(),
      rules: [{ type: 'allowed_chains', chain_ids: ['solana'] }],
      executable: null,
      config: null,
      action: 'deny',
    }
    await vault.savePolicy(policy)

    const { token } = await vault.createApiKey({
      name: 'deleted-policy-agent',
      walletId: wallet.id,
      passphrase,
      policyIds: [policy.id],
    })
    await vault.storage.delete(vault.storage.policyPath(policy.id))

    await expect(vault.signMessage(wallet.id, 'hello', token)).rejects.toThrow(policy.id)
  })

  it('rejects signing when only some referenced policies can be loaded', async () => {
    const passphrase = 'partial-policy-pass'
    const wallet = await vault.createWallet({ name: 'partial-policy-wallet', passphrase })
    const policy: OWSPolicy = {
      id: 'available-policy',
      name: 'Available Policy',
      version: 1,
      created_at: new Date().toISOString(),
      rules: [{ type: 'allowed_chains', chain_ids: ['solana'] }],
      executable: null,
      config: null,
      action: 'deny',
    }
    await vault.savePolicy(policy)

    const missingPolicyId = 'missing-policy'
    const { token } = await vault.createApiKey({
      name: 'partial-policy-agent',
      walletId: wallet.id,
      passphrase,
      policyIds: [policy.id, missingPolicyId],
    })

    await expect(vault.signMessage(wallet.id, 'hello', token)).rejects.toThrow(missingPolicyId)
  })

  it('enforces expires_at policy', async () => {
    const passphrase = 'exp-pass'
    const wallet = await vault.createWallet({ name: 'exp-wallet', passphrase })

    const policy: OWSPolicy = {
      id: 'expired-policy',
      name: 'Expired',
      version: 1,
      created_at: new Date().toISOString(),
      rules: [{ type: 'expires_at', timestamp: '2020-01-01T00:00:00Z' }], // in the past
      executable: null,
      config: null,
      action: 'deny',
    }
    await vault.savePolicy(policy)

    const { token } = await vault.createApiKey({
      name: 'exp-agent',
      walletId: wallet.id,
      passphrase,
      policyIds: ['expired-policy'],
    })

    await expect(vault.signMessage(wallet.id, 'hello', token)).rejects.toThrow()
  })

  it('token is useless after key revocation', async () => {
    const passphrase = 'revoke-pass'
    const wallet = await vault.createWallet({ name: 'revoke-test', passphrase })
    const { token, keyInfo } = await vault.createApiKey({
      name: 'doomed-key',
      walletId: wallet.id,
      passphrase,
    })

    // Sign succeeds before revocation
    const sig = await vault.signMessage(wallet.id, 'pre-revoke', token)
    expect(sig.signature).toBeTruthy()

    // Revoke
    await vault.revokeApiKey(keyInfo.id)

    // Sign fails after revocation
    await expect(vault.signMessage(wallet.id, 'post-revoke', token)).rejects.toThrow()
  })
})
