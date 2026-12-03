import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const repository = 'AltudePlatform/Embedded-wallet-demo'
const stylesheet = 'src/styles.scss'
const logo = 'src/assets/images/ALTUDE-ICON-BLACK-TRANSPARENTBACK_cropped.png'
const generated = new URL('../src/managed-brand.generated.ts', import.meta.url)
const usedTokens = [
  'brand-ink', 'offwhite', 'ink', 'ink-2', 'muted', 'muted-2', 'line', 'line-soft',
  'surface', 'canvas', 'selection', 'sky-100', 'sky-600', 'sky-700', 'fuji', 'mist',
  'shadow-elevated', 'shadow-modal', 'radius-sm', 'radius', 'radius-xl',
]

const [revision, mode, ...extra] = process.argv.slice(2)
if (!/^[0-9a-f]{40}$/.test(revision ?? '') || (mode !== undefined && mode !== '--check') || extra.length) {
  console.error('Usage: node packages/wallet/scripts/refresh-managed-brand.mjs <full-demo-commit-sha> [--check]')
  process.exit(1)
}

// Maintainer-only: authenticate with `gh auth login` if the upstream repo requires it.
function getSource(path) {
  const response = JSON.parse(execFileSync('gh', ['api', `repos/${repository}/contents/${path}?ref=${revision}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }))
  if (response.type !== 'file' || response.encoding !== 'base64') {
    throw new Error(`Expected file content for ${path} at ${revision}.`)
  }
  return Buffer.from(response.content, 'base64')
}

const sourceCss = getSource(stylesheet).toString('utf8')
const root = sourceCss.match(/^:root\s*\{([^{}]*)\}/m)?.[1]
if (!root) throw new Error(`Missing the top-level :root token block in ${stylesheet}.`)

const properties = new Map(Array.from(root.matchAll(/^\s*--altude-([\w-]+):\s*([^;]+);/gm),
  ([, name, value]) => [name, value.trim()]))
const declarations = usedTokens.map((name) => {
  const value = properties.get(name)
  if (!value) throw new Error(`Missing upstream token --altude-${name}. Review its SDK usage before refreshing.`)
  const key = name.replace(/-([a-z0-9])/g, (_, char) => char.toUpperCase())
  return `  ${key}: '${`var(--altude-${name},${value})`.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}',`
})

const image = getSource(logo)
if (!image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
  throw new Error(`Expected a PNG at ${logo}.`)
}

const output = `// Generated; do not edit. Approved demo source: ${repository}@${revision}
// Tokens: https://github.com/${repository}/blob/${revision}/${stylesheet}
// Mark: https://github.com/${repository}/blob/${revision}/${logo}
// Refresh from the SDK root: node packages/wallet/scripts/refresh-managed-brand.mjs ${revision}
// Add --check to verify against upstream, or substitute a new reviewed commit SHA to update.
// This file is bundled into each SDK build. The built-in logo makes no network request.

export const theme = {
${declarations.join('\n')}
}

export const defaultMark = 'data:image/png;base64,${image.toString('base64')}'
`

if (mode === '--check') {
  if (readFileSync(generated, 'utf8').replaceAll('\r\n', '\n') !== output) {
    throw new Error('Managed brand does not match the pinned demo assets; rerun without --check and review the diff.')
  }
} else {
  writeFileSync(generated, output)
}
