import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const sdk = resolve(process.env.SDJU_COMPONENT_SDK ?? resolve(root, '../../../SDJUPocket-SDK'), 'platform-preview')
const output = resolve(root, '../../dist/chaoxing')
const examples = process.argv.includes('--with-reader') ? [join(root, 'reader')] : []
execFileSync(process.execPath, [
  join(sdk, 'typescript/build.mjs'), '--readable', '--out-dir', output, root, join(root, 'page'), ...examples,
], { stdio: 'inherit' })
