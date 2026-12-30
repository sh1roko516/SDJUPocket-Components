import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const sdk = resolve(process.env.SDJU_COMPONENT_SDK ?? resolve(root, '../../../SDJUPocket-SDK'), 'platform-preview')
const output = resolve(root, '../../dist/schedule')
execFileSync(process.execPath, [
  join(sdk, 'typescript/build.mjs'), '--readable', '--out-dir', output,
  join(root, 'local'), join(root, 'service'), join(root, 'page'),
], { stdio: 'inherit' })
