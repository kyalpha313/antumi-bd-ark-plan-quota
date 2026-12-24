import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { execFile } from 'node:child_process'
import { spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import readline from 'node:readline'
import { unzipSync } from 'fflate'

const exec = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const expectedWindow = { windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }
const seat = 'synthetic-e2e-seat'

const planData = {
  seat_id: seat, currency: 'USD',
  windows: [{ level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '60', duration_seconds: 2592000, reset_time: 1893456000000 }]
}
const boosterData = {
  seat_id: seat, currency: 'USD',
  booster: { currency: 'USD', total_amount: '10', used_amount: '2.5', remaining_amount: '7.5', package_count: 1 }
}

const cliSource = `#!${process.execPath}
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const home = process.env.HOME
fs.appendFileSync(path.join(home, 'calls.log'), JSON.stringify(args) + '\\n')
const fixture = JSON.parse(fs.readFileSync(path.join(home, 'fixture.json'), 'utf8'))
const seat = fixture.seat || 'synthetic-e2e-seat'
if (args[0] === 'plans') {
  assert.deepEqual(args, ['plans', 'get-seat-info', '--format', 'json'])
  console.log(JSON.stringify({ seat_id: seat }))
} else {
  const modeIndex = args.indexOf('--mode')
  const mode = modeIndex >= 0 ? args[modeIndex + 1] : null
  assert.deepEqual(args, ['usage', 'plan', '--seat-id', seat, '--mode', mode, '--format', 'json'])
  if (fixture.failModes && fixture.failModes.includes(mode)) {
    console.error('private-e2e-stderr ' + seat)
    process.exit(2)
  }
  console.log(JSON.stringify(mode === 'plan' ? fixture.planResponse : fixture.boosterResponse))
}
`

let bundleDir

before(async () => {
  await exec(process.execPath, [join(root, 'scripts', 'build.mjs')], { cwd: root })
  const zipPath = join(root, 'dist', `${pkg.name}-${pkg.version}.zip`)
  const zip = unzipSync(new Uint8Array(await readFile(zipPath)))
  assert.deepEqual(Object.keys(zip).sort(), ['main.mjs', 'manifest.json'])
  const manifest = JSON.parse(Buffer.from(zip['manifest.json']).toString('utf8'))
  assert.deepEqual(manifest.contributes.quotas.map(quota => quota.id), ['plan'])
  bundleDir = await mkdtemp(join(tmpdir(), 'ark-packaged-'))
  await writeFile(join(bundleDir, 'main.mjs'), zip['main.mjs'])
  await writeFile(join(bundleDir, 'manifest.json'), zip['manifest.json'])
})

after(async () => {
  if (bundleDir) await rm(bundleDir, { recursive: true, force: true })
})

async function invoke({ settings, fixture = {} }) {
  const home = await mkdtemp(join(tmpdir(), 'ark-e2e-home-'))
  const emptyPath = join(home, 'empty-path')
  const bin = join(home, '.local', 'bin')
  await mkdir(emptyPath, { recursive: true })
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'byted-arkcli'), cliSource, { mode: 0o755 })
  await writeFile(join(home, 'fixture.json'), JSON.stringify({ seat, planResponse: planData, boosterResponse: boosterData, ...fixture }))

  const child = spawn(process.execPath, [join(bundleDir, 'main.mjs')], {
    cwd: bundleDir,
    env: { ...process.env, HOME: home, PATH: emptyPath },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  const lines = readline.createInterface({ input: child.stdout })
  const queue = []
  const waiters = []
  lines.on('line', line => {
    const message = JSON.parse(line)
    const waiter = waiters.shift()
    if (waiter) waiter(message)
    else queue.push(message)
  })
  const next = (timeoutMs = 5000) => {
    if (queue.length) return Promise.resolve(queue.shift())
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for plugin; stderr=${stderr}`)), timeoutMs)
      waiters.push(message => { clearTimeout(timer); resolve(message) })
    })
  }
  const send = message => child.stdin.write(JSON.stringify(message) + '\n')
  const stop = async () => {
    lines.close()
    if (child.exitCode === null && !child.killed) {
      await new Promise(resolve => {
        const timer = setTimeout(() => { child.kill('SIGKILL'); resolve() }, 1000)
        child.once('exit', () => { clearTimeout(timer); resolve() })
        child.kill('SIGKILL')
      })
    }
    await rm(home, { recursive: true, force: true })
  }

  try {
    send({ type: 'call', id: 'hello', method: 'handshake', params: { protocolVersion: 1, features: ['browser-sessions', 'browser-binary'], hostMethods: [] } })
    const hello = await next()
    assert.equal(hello.type, 'result', JSON.stringify(hello))
    send({
      type: 'call', id: 'quota', method: 'quota',
      params: { id: 'plan', context: { settings, secrets: {}, locale: 'zh-CN', language: 'zh-CN', dataDir: bundleDir } }
    })
    const reply = await next()
    let calls = []
    try {
      calls = (await readFile(join(home, 'calls.log'), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    } catch {}
    return { reply, calls }
  } finally {
    await stop()
  }
}

test('packaged entry renders main plan and booster through the single plan quota', async () => {
  const { reply, calls } = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'auto' } })
  assert.equal(reply.type, 'result', JSON.stringify(reply))
  assert.deepEqual(reply.result, {
    plan: '月度套餐',
    windows: [expectedWindow],
    wallet: { balance: '主套餐 60.00 USD · 加量包 已用25% 7.50 USD' }
  })
  assert.equal(calls.filter(args => args[0] === 'plans').length, 1)
  assert.equal(calls.filter(args => args[0] === 'usage').length, 2)
  for (const args of calls.filter(args => args[0] === 'usage')) assert.equal(args[args.indexOf('--seat-id') + 1], seat)
})

test('packaged entry omits a confirmed no-package booster in auto and excludes balance in windows mode', async () => {
  const noPackage = { seat_id: seat, currency: 'USD', booster: { currency: 'USD', total_amount: null, used_amount: null, remaining_amount: null, package_count: 0 } }
  const { reply } = await invoke({ settings: { planDisplay: 'windows', boosterDisplay: 'auto' }, fixture: { boosterResponse: noPackage } })
  assert.equal(reply.type, 'result', JSON.stringify(reply))
  assert.deepEqual(reply.result, { plan: '月度套餐', windows: [expectedWindow] })
})

test('packaged entry keeps the plan when the booster read fails and shows a zero booster as zero', async () => {
  const failed = await invoke({ settings: { planDisplay: 'wallet', boosterDisplay: 'always' }, fixture: { failModes: ['booster'] } })
  assert.equal(failed.reply.type, 'result', JSON.stringify(failed.reply))
  assert.deepEqual(failed.reply.result, {
    plan: '月度套餐', wallet: { balance: '主套餐 60.00 USD · 加量包 —' }
  })

  const zeroBooster = { seat_id: seat, currency: 'USD', booster: { currency: 'USD', total_amount: '10', used_amount: '10', remaining_amount: '0', package_count: 1 } }
  const zero = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'auto' }, fixture: { boosterResponse: zeroBooster } })
  assert.equal(zero.reply.type, 'result', JSON.stringify(zero.reply))
  assert.equal(zero.reply.result.wallet.balance, '主套餐 60.00 USD · 加量包 已用100% 0.00 USD')
})

test('packaged entry skips the booster query when hidden and leaves a single icon entry', async () => {
  const { reply, calls } = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'hidden' } })
  assert.equal(reply.type, 'result', JSON.stringify(reply))
  assert.deepEqual(reply.result, {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 60.00 USD' }
  })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls.filter(args => args[0] === 'usage').map(args => args[args.indexOf('--mode') + 1]), ['plan'])
})
