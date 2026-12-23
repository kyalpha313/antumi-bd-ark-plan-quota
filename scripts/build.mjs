import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { zipSync, strToU8 } from 'fflate'
import { PluginManifest } from '@antumi/plugin-sdk'

const root = new URL('../', import.meta.url)
const metadata = await readFile(new URL('manifest.json', root), 'utf8')
const manifest = PluginManifest.parse(JSON.parse(metadata))
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
if (manifest.version !== pkg.version) throw new Error('Package and manifest versions differ')
const icon = await readFile(new URL(manifest.icon.file, root))
if (icon.length > 16 * 1024) throw new Error('Plugin icon exceeds 16 KiB')
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('src/main.mjs', root))], bundle: true,
  platform: 'node', format: 'esm', target: 'node22', write: false
})
await mkdir(new URL('dist/', root), { recursive: true })
const archive = zipSync({
  'manifest.json': strToU8(metadata),
  'main.mjs': bundle.outputFiles[0].contents,
  [manifest.icon.file]: icon
})
const name = 'dist/' + pkg.name + '-' + manifest.version + '.zip'
await writeFile(new URL(name, root), archive)
console.log(name)
