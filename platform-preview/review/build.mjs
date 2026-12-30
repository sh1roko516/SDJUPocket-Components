import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const sdk = resolve(process.env.SDJU_COMPONENT_SDK ?? resolve(root, '../../../SDJUPocket-SDK'), 'platform-preview')
const typed = join(sdk, 'typescript')
const fromSdk = createRequire(join(typed, 'package.json'))
const ts = fromSdk('typescript')
const esbuild = fromSdk('esbuild')
const tsconfig = join(typed, 'tsconfig.json')
const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')

// The SDK's default destination is keyed by plugin ID. Keep both versions side by side here.
const versions = ['1.0.0', '1.1.0']
const args = process.argv.slice(2)
for (const version of args.length ? args : versions) {
  if (!versions.includes(version)) throw new Error(`Unknown review version: ${version}`)
  const source = join(root, version)
  const entry = join(source, 'main.ts')
  const manifest = readFileSync(join(source, 'manifest.json'))
  const spec = JSON.parse(manifest.toString('utf8'))
  if (spec.id !== 'pocket.review' || spec.version !== version) throw new Error('Unexpected plugin ID or version')

  const config = ts.getParsedCommandLineOfConfigFile(tsconfig, {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic(error) { throw new Error(String(error.messageText)) },
  })
  const program = ts.createProgram([entry], config.options)
  const errors = [...config.errors, ...ts.getPreEmitDiagnostics(program)]
  if (errors.length) throw new Error(ts.formatDiagnostics(errors, {
    getCanonicalFileName: name => name, getCurrentDirectory: () => root, getNewLine: () => '\n',
  }))

  const result = await esbuild.build({
    entryPoints: [entry], tsconfig, bundle: true, format: 'esm', platform: 'neutral',
    target: 'es2020', minify: true, charset: 'utf8', legalComments: 'none', write: false, metafile: true,
  })
  const outputs = Object.values(result.metafile.outputs)
  if (outputs.length !== 1 || outputs[0].imports.length || !outputs[0].exports.includes('invoke')) {
    throw new Error('Expected a self-contained module exporting invoke')
  }
  const dest = resolve(root, '../../dist/review', version)
  mkdirSync(dest, { recursive: true })
  writeFileSync(join(dest, 'manifest.json'), manifest)
  writeFileSync(join(dest, 'main.js'), result.outputFiles[0].contents)
  console.log(`dist/review/${version}`)
  execFileSync(python, ['-B', join(sdk, 'plugin.py'), 'check', dest], { stdio: 'inherit' })
}
