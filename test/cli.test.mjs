import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readUsage } from '../src/cli.mjs'

const seat = 'synthetic-seat'
const planData = {
  seat_id: seat, currency: 'USD',
  windows: [{ level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '89.994', duration_seconds: 2592000, reset_time: 1893456000000 }]
}
const boosterData = {
  seat_id: seat, currency: 'USD',
  booster: { currency: 'USD', total_amount: '10', used_amount: '2.5', remaining_amount: '7.5', package_count: 1 }
}

const cli = `#!${process.execPath}
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const home = process.env.HOME
fs.appendFileSync(path.join(home, 'calls.log'), JSON.stringify(args) + '\\n')
const fixture = JSON.parse(fs.readFileSync(path.join(home, 'fixture.json'), 'utf8'))
const seat = fixture.seat || 'synthetic-seat'
if (args[0] === 'plans') {
  assert.deepEqual(args, ['plans', 'get-seat-info', '--format', 'json'])
  if (fixture.hangSeat) {
    setTimeout(() => {}, 60000)
  } else if (fixture.failSeat) {
    console.error('private-fixture-stderr ' + seat)
    process.exit(2)
  } else if (fixture.invalidSeat) {
    console.log('not json')
  } else {
    console.log(JSON.stringify({ seat_id: seat }))
  }
} else {
  const modeIndex = args.indexOf('--mode')
  const mode = modeIndex >= 0 ? args[modeIndex + 1] : null
  assert.deepEqual(args, ['usage', 'plan', '--seat-id', seat, '--mode', mode, '--format', 'json'])
  if (mode !== 'plan' && mode !== 'booster') process.exit(3)
  if (fixture.hangModes && fixture.hangModes.includes(mode)) {
    setTimeout(() => {}, 60000)
  } else if (fixture.failModes && fixture.failModes.includes(mode)) {
    console.error('private-fixture-stderr ' + seat)
    process.exit(2)
  } else if (fixture.invalidModes && fixture.invalidModes.includes(mode)) {
    console.log('not json')
  } else {
    let response = mode === 'plan'
      ? ${JSON.stringify(planData)}
      : ${JSON.stringify(boosterData)}
    if (fixture.mismatchModes && fixture.mismatchModes.includes(mode)) response = { ...response, seat_id: 'different-seat' }
    if (fixture.missingSeatModes && fixture.missingSeatModes.includes(mode)) {
      response = { ...response }
      delete response.seat_id
    }
    console.log(JSON.stringify(response))
  }
}
`

async function setup(t, fixture = {}) {
  const home = await mkdtemp(join(tmpdir(), 'ark-plugin-test-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const bin = join(home, '.local', 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'byted-arkcli'), cli, { mode: 0o755 })
  const file = join(home, 'fixture.json')
  const save = async next => writeFile(file, JSON.stringify(next))
  await save(fixture)
  const saved = {}
  for (const [key, value] of Object.entries({ HOME: home, PATH: home })) {
    saved[key] = process.env[key]
    process.env[key] = value
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const calls = async () => {
    try {
      return (await readFile(join(home, 'calls.log'), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    } catch {
      return []
    }
  }
  return { home, calls, save }
}

test('reads the current seat once, then plan and booster for that same seat', async t => {
  const { calls } = await setup(t, { seat })
  const { plan, booster } = await readUsage({ booster: true, signal: AbortSignal.timeout(5000) })
  assert.deepEqual(plan, { ok: true, data: planData })
  assert.deepEqual(booster, { ok: true, data: boosterData })
  const logged = await calls()
  assert.equal(logged.length, 3)
  assert.deepEqual(logged.filter(args => args[0] === 'plans'), [['plans', 'get-seat-info', '--format', 'json']])
  const usage = logged.filter(args => args[0] === 'usage')
  assert.equal(usage.length, 2)
  assert.deepEqual(new Set(usage.map(args => args[args.indexOf('--mode') + 1])), new Set(['plan', 'booster']))
  for (const args of usage) {
    assert.deepEqual(args, ['usage', 'plan', '--seat-id', seat, '--mode', args[args.indexOf('--mode') + 1], '--format', 'json'])
  }
})

test('hiding the booster skips its CLI call entirely', async t => {
  const { calls } = await setup(t, { seat })
  const { plan, booster } = await readUsage({ booster: false, signal: AbortSignal.timeout(5000) })
  assert.deepEqual(plan, { ok: true, data: planData })
  assert.deepEqual(booster, { ok: false, skipped: true })
  const logged = await calls()
  assert.equal(logged.length, 2)
  assert.deepEqual(logged.filter(args => args[0] === 'usage').map(args => args[args.indexOf('--mode') + 1]), ['plan'])
})

test('one failed side never discards the other and errors stay private', async t => {
  await setup(t, { seat, failModes: ['booster'] })
  const first = await readUsage({ signal: AbortSignal.timeout(5000) })
  assert.equal(first.plan.ok, true)
  assert.equal(first.booster.ok, false)
  assert.match(first.booster.error.message, /加量包查询失败/)
  assert.ok(!first.booster.error.message.includes(seat))
  assert.ok(!first.booster.error.message.includes('private-fixture-stderr'))

  await setup(t, { seat, failModes: ['plan'] })
  const second = await readUsage({ signal: AbortSignal.timeout(5000) })
  assert.equal(second.plan.ok, false)
  assert.equal(second.plan.error.message, 'Ark 套餐查询失败，请检查本机 CLI 登录及网络')
  assert.ok(!second.plan.error.message.includes(seat))
  assert.equal(second.booster.ok, true)

  // Invalid JSON on one side is also isolated.
  await setup(t, { seat, invalidModes: ['booster'] })
  const third = await readUsage({ signal: AbortSignal.timeout(5000) })
  assert.equal(third.plan.ok, true)
  assert.equal(third.booster.ok, false)
})

test('each response must match the requested seat identity', async t => {
  const planMismatch = await setup(t, { seat, mismatchModes: ['plan'] })
  const first = await readUsage({ signal: AbortSignal.timeout(5000) })
  assert.equal(first.plan.ok, false)
  assert.match(first.plan.error.message, /席位不一致/)
  assert.equal(first.booster.ok, true)

  const boosterMismatch = await setup(t, { seat, mismatchModes: ['booster'] })
  const second = await readUsage({ signal: AbortSignal.timeout(5000) })
  assert.equal(second.plan.ok, true)
  assert.equal(second.booster.ok, false)
  assert.match(second.booster.error.message, /席位不一致/)

  const missingSeat = await setup(t, { seat, missingSeatModes: ['booster'] })
  const third = await readUsage({ signal: AbortSignal.timeout(5000) })
  assert.equal(third.plan.ok, true)
  assert.equal(third.booster.ok, false)
  assert.match(third.booster.error.message, /席位不一致/)
})

test('seat lookup failures and malformed seat data use a fixed private message', async t => {
  for (const fixture of [{ seat, failSeat: true }, { seat, invalidSeat: true }]) {
    const { calls } = await setup(t, fixture)
    await assert.rejects(readUsage({ signal: AbortSignal.timeout(5000) }), error => {
      assert.equal(error.message, '无法读取本人的 Ark 席位，请检查本机 byted-arkcli 安装、登录及网络')
      assert.ok(!error.message.includes(seat))
      assert.ok(!error.message.includes('private-fixture-stderr'))
      return true
    })
    assert.equal((await calls()).length, 1)
  }
})

test('host cancellation aborts in-flight CLI calls promptly and never leaks output', async t => {
  const { calls } = await setup(t, { seat, hangModes: ['plan', 'booster'] })
  const controller = new AbortController()
  const pending = readUsage({ signal: controller.signal })
  for (let i = 0; i < 100; i++) {
    if ((await calls()).filter(args => args[0] === 'usage').length === 2) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const loggedBeforeAbort = await calls()
  assert.equal(loggedBeforeAbort.length, 3)
  const started = Date.now()
  controller.abort()
  await assert.rejects(pending, /Ark 套餐查询已取消/)
  assert.ok(Date.now() - started < 3000)
  const logged = await calls()
  assert.equal(logged.length, 3)
  assert.ok(logged.every(args => !JSON.stringify(args).includes('resetsAt')))

  const preAborted = await setup(t, { seat })
  const preAbortedController = new AbortController()
  preAbortedController.abort()
  await assert.rejects(readUsage({ signal: preAbortedController.signal }), /Ark 套餐查询已取消/)
  assert.equal((await preAborted.calls()).length, 0)

  const seatHang = await setup(t, { seat, hangSeat: true })
  const seatStart = Date.now()
  await assert.rejects(readUsage({ signal: AbortSignal.timeout(150) }), /Ark 套餐查询已取消/)
  assert.ok(Date.now() - seatStart < 3000)
})
