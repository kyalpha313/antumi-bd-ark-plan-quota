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
  if (fixture.failSeat) {
    console.error('private-e2e-stderr ' + seat)
    process.exit(2)
  }
  if (fixture.hangSeat) setTimeout(() => {}, 60000)
  else console.log(JSON.stringify({ seat_id: seat }))
} else {
  const modeIndex = args.indexOf('--mode')
  const mode = modeIndex >= 0 ? args[modeIndex + 1] : null
  assert.deepEqual(args, ['usage', 'plan', '--seat-id', seat, '--mode', mode, '--format', 'json'])
  if (fixture.hangModes && fixture.hangModes.includes(mode)) {
    setTimeout(() => {}, 60000)
  } else if (fixture.failModes && fixture.failModes.includes(mode)) {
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
  const plan = manifest.contributes.settings.find(field => field.key === 'planDisplay')
  const booster = manifest.contributes.settings.find(field => field.key === 'boosterDisplay')
  assert.equal(plan.required, true)
  assert.equal(plan.default, 'windows')
  assert.equal(booster.required, true)
  assert.equal(booster.default, 'auto')
  for (const field of [plan, booster]) {
    assert.equal(field.type, 'select')
    assert.equal(field.options.length, 3)
    assert.ok(field.options.every(option => option.value !== ''))
  }
  assert.deepEqual(plan.options.map(option => option.value), ['both', 'windows', 'wallet'])
  assert.deepEqual(booster.options.map(option => option.value), ['auto', 'always', 'hidden'])
  bundleDir = await mkdtemp(join(tmpdir(), 'ark-packaged-'))
  await writeFile(join(bundleDir, 'main.mjs'), zip['main.mjs'])
  await writeFile(join(bundleDir, 'manifest.json'), zip['manifest.json'])
})

after(async () => {
  if (bundleDir) await rm(bundleDir, { recursive: true, force: true })
})

async function setupHome(fixture) {
  const home = await mkdtemp(join(tmpdir(), 'ark-e2e-home-'))
  const emptyPath = join(home, 'empty-path')
  const bin = join(home, '.local', 'bin')
  await mkdir(emptyPath, { recursive: true })
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'byted-arkcli'), cliSource, { mode: 0o755 })
  await writeFile(join(home, 'fixture.json'), JSON.stringify({ seat, planResponse: planData, boosterResponse: boosterData, ...fixture }))
  return { home, emptyPath }
}

async function readCalls(home) {
  try {
    return (await readFile(join(home, 'calls.log'), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  } catch {
    return []
  }
}

function spawnPlugin({ home, emptyPath }) {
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
  }
  const hello = async () => {
    send({ type: 'call', id: 'hello', method: 'handshake', params: { protocolVersion: 1, features: ['browser-sessions', 'browser-binary'], hostMethods: [] } })
    const reply = await next()
    assert.equal(reply.type, 'result', JSON.stringify(reply))
  }
  return { child, queue, next, send, stop, hello, stderr: () => stderr }
}

async function invoke({ settings, fixture = {} }) {
  const env = await setupHome(fixture)
  const plugin = spawnPlugin(env)
  try {
    await plugin.hello()
    plugin.send({
      type: 'call', id: 'quota', method: 'quota',
      params: { id: 'plan', context: { settings, secrets: {}, locale: 'zh-CN', language: 'zh-CN', dataDir: bundleDir } }
    })
    const reply = await plugin.next()
    return { reply, calls: await readCalls(env.home) }
  } finally {
    await plugin.stop()
    await rm(env.home, { recursive: true, force: true })
  }
}

// Simulates the host cancelling an in-flight quota read by closing the plugin connection.
async function invokeCancelled({ settings, fixture, expectedCalls = 1 }) {
  const env = await setupHome(fixture)
  const plugin = spawnPlugin(env)
  try {
    await plugin.hello()
    plugin.send({
      type: 'call', id: 'quota', method: 'quota',
      params: { id: 'plan', context: { settings, secrets: {}, locale: 'zh-CN', language: 'zh-CN', dataDir: bundleDir } }
    })
    for (let i = 0; i < 100; i++) {
      if ((await readCalls(env.home)).length >= expectedCalls) break
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.equal((await readCalls(env.home)).length, expectedCalls)
    const started = Date.now()
    const exited = new Promise(resolve => {
      if (plugin.child.exitCode !== null) resolve(true)
      else plugin.child.once('exit', () => resolve(true))
    })
    plugin.child.stdin.end()
    const timeout = new Promise(resolve => setTimeout(() => resolve(false), 3000))
    const done = await Promise.race([exited, timeout])
    const elapsed = Date.now() - started
    if (!done) plugin.child.kill('SIGKILL')
    return { done, elapsed, messages: [...plugin.queue] }
  } finally {
    await plugin.stop()
    await rm(env.home, { recursive: true, force: true })
  }
}

test('packaged entry falls back to windows and auto for omitted or stored empty settings', async () => {
  for (const settings of [{}, { planDisplay: '', boosterDisplay: '' }]) {
    const { reply, calls } = await invoke({ settings })
    assert.equal(reply.type, 'result', JSON.stringify(reply))
    assert.deepEqual(reply.result, {
      plan: '月度套餐',
      windows: [expectedWindow],
      wallet: { balance: '加量包 已用25%' }
    })
    assert.equal(calls.filter(args => args[0] === 'usage').length, 2)
  }
})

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

test('packaged entry always returns a valid placeholder on first seat or whole failure in all three plan modes', async () => {
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    const { reply, calls } = await invoke({ settings: { planDisplay, boosterDisplay: 'always' }, fixture: { failSeat: true } })
    assert.equal(reply.type, 'result', JSON.stringify(reply))
    assert.deepEqual(reply.result, { wallet: { balance: '主套餐 — · 加量包 —' } })
    assert.equal(calls.length, 1)

    const allFailed = await invoke({ settings: { planDisplay, boosterDisplay: 'always' }, fixture: { failModes: ['plan', 'booster'] } })
    assert.equal(allFailed.reply.type, 'result', JSON.stringify(allFailed.reply))
    assert.deepEqual(allFailed.reply.result, { wallet: { balance: '主套餐 — · 加量包 —' } })
    assert.equal(allFailed.calls.length, 3)
  }
  for (const boosterDisplay of ['auto', 'hidden']) {
    const { reply } = await invoke({ settings: { planDisplay: 'both', boosterDisplay }, fixture: { failSeat: true } })
    assert.equal(reply.type, 'error', JSON.stringify(reply))
    assert.match(reply.error.message, /无法读取本人的 Ark 席位/)
  }
})

test('packaged entry always replaces prior success with placeholders across failures and consecutive failures', async () => {
  const successes = {
    both: '主套餐 60.00 USD · 加量包 已用25% 7.50 USD',
    windows: '加量包 已用25%',
    wallet: '主套餐 60.00 USD · 加量包 7.50 USD'
  }
  const failures = [
    { label: 'both sides fail', fixture: { failModes: ['plan', 'booster'] } },
    { label: 'seat fails', fixture: { failSeat: true } },
    { label: 'both sides fail again', fixture: { failModes: ['plan', 'booster'] } }
  ]
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    const first = await invoke({ settings: { planDisplay, boosterDisplay: 'always' } })
    assert.equal(first.reply.type, 'result', JSON.stringify(first.reply))
    assert.equal(first.reply.result.wallet.balance, successes[planDisplay])
    for (const { label, fixture } of failures) {
      const { reply } = await invoke({ settings: { planDisplay, boosterDisplay: 'always' }, fixture })
      assert.equal(reply.type, 'result', `${planDisplay}/${label}: ${JSON.stringify(reply)}`)
      assert.deepEqual(reply.result, { wallet: { balance: '主套餐 — · 加量包 —' } }, `${planDisplay}/${label}`)
      assert.ok(!JSON.stringify(reply).includes('60.00 USD'), `${planDisplay}/${label}`)
      assert.ok(!JSON.stringify(reply).includes('7.50 USD'), `${planDisplay}/${label}`)
    }
  }

  // auto/hidden keep the host failure path instead of returning a placeholder reading.
  const autoFail = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'auto' }, fixture: { failModes: ['plan', 'booster'] } })
  assert.equal(autoFail.reply.type, 'error', JSON.stringify(autoFail.reply))
  assert.match(autoFail.reply.error.message, /Ark 套餐查询失败/)
  const hiddenFail = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'hidden' }, fixture: { failModes: ['plan'] } })
  assert.equal(hiddenFail.reply.type, 'error', JSON.stringify(hiddenFail.reply))
})

test('packaged entry keeps a usable side on partial failures and names the missing plan', async () => {
  const planFail = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'always' }, fixture: { failModes: ['plan'] } })
  assert.equal(planFail.reply.type, 'result', JSON.stringify(planFail.reply))
  assert.deepEqual(planFail.reply.result, { wallet: { balance: '主套餐 — · 加量包 已用25% 7.50 USD' } })

  const planFailAuto = await invoke({ settings: { planDisplay: 'wallet', boosterDisplay: 'auto' }, fixture: { failModes: ['plan'] } })
  assert.deepEqual(planFailAuto.reply.result, { wallet: { balance: '主套餐 — · 加量包 7.50 USD' } })

  const boosterFail = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'always' }, fixture: { failModes: ['booster'] } })
  assert.equal(boosterFail.reply.type, 'result', JSON.stringify(boosterFail.reply))
  assert.deepEqual(boosterFail.reply.result, {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 60.00 USD · 加量包 —' }
  })
})

test('packaged entry compacts long balances without dropping windows or the other reading', async () => {
  const longPlan = { ...planData, windows: [{ ...planData.windows[0], remaining_amount: '12345678901234567890' }] }
  const longBooster = { ...boosterData, booster: { ...boosterData.booster, remaining_amount: '12345678901234567890' } }
  const bothLong = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'always' }, fixture: { planResponse: longPlan, boosterResponse: longBooster } })
  assert.equal(bothLong.reply.type, 'result', JSON.stringify(bothLong.reply))
  assert.deepEqual(bothLong.reply.result, {
    plan: '月度套餐', windows: [expectedWindow],
    wallet: { balance: '主套餐 ≈1.23e+19 USD · 加量包 已用25% 12345678901234567000.00 USD' }
  })
  assert.ok(bothLong.reply.result.wallet.balance.length <= 60)

  const standalone = { ...planData, windows: [{ ...planData.windows[0], remaining_amount: '1' + '0'.repeat(50) }] }
  const hidden = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'hidden' }, fixture: { planResponse: standalone } })
  assert.equal(hidden.reply.type, 'result', JSON.stringify(hidden.reply))
  assert.deepEqual(hidden.reply.result, {
    plan: '月度套餐', windows: [expectedWindow],
    wallet: { balance: '100000000000000000000000000000000000000000000000000.00 USD' }
  })

  const hugePlan = { ...planData, windows: [{ ...planData.windows[0], remaining_amount: '9'.repeat(70) }] }
  const hugeBooster = { ...boosterData, booster: { ...boosterData.booster, remaining_amount: '9'.repeat(70) } }
  const windowsOnly = await invoke({ settings: { planDisplay: 'windows', boosterDisplay: 'always' }, fixture: { planResponse: hugePlan, boosterResponse: hugeBooster } })
  assert.equal(windowsOnly.reply.type, 'result', JSON.stringify(windowsOnly.reply))
  assert.deepEqual(windowsOnly.reply.result, { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 已用25%' } })

  const bothHuge = await invoke({ settings: { planDisplay: 'both', boosterDisplay: 'always' }, fixture: { planResponse: hugePlan, boosterResponse: hugeBooster } })
  assert.equal(bothHuge.reply.type, 'result', JSON.stringify(bothHuge.reply))
  assert.deepEqual(bothHuge.reply.result, {
    plan: '月度套餐', windows: [expectedWindow],
    wallet: { balance: '主套餐 ≈1.00e+70 USD · 加量包 已用25% ≈1.00e+70 USD' }
  })
})

test('packaged entry aborts on host cancellation without returning a placeholder', async () => {
  for (const { fixture, expectedCalls } of [
    { fixture: { hangSeat: true }, expectedCalls: 1 },
    { fixture: { hangModes: ['plan', 'booster'] }, expectedCalls: 3 }
  ]) {
    const { done, elapsed, messages } = await invokeCancelled({
      settings: { planDisplay: 'both', boosterDisplay: 'always' }, fixture, expectedCalls
    })
    assert.equal(done, true, 'plugin process should exit after cancellation')
    assert.ok(elapsed < 3000, `cancellation took ${elapsed}ms`)
    assert.deepEqual(messages, [])
  }
})
