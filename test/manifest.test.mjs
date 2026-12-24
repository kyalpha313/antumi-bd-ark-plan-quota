import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PluginManifest } from '@antumi/plugin-sdk'
import { testPlugin } from '@antumi/plugin-sdk/testing'
import { createQuotas } from '../src/handlers.mjs'

const root = new URL('../', import.meta.url)
const manifest = PluginManifest.parse(JSON.parse(await readFile(new URL('manifest.json', root), 'utf8')))
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
const lockfile = JSON.parse(await readFile(new URL('package-lock.json', root), 'utf8'))

const planData = {
  seat_id: 'synthetic-seat', currency: 'USD',
  windows: [{ level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '60', duration_seconds: 2592000, reset_time: 1893456000000 }]
}
const boosterData = {
  seat_id: 'synthetic-seat', currency: 'USD',
  booster: { currency: 'USD', total_amount: '10', used_amount: '2.5', remaining_amount: '7.5', package_count: 1 }
}
const sources = { plan: { ok: true, data: planData }, booster: { ok: true, data: boosterData } }

// Mirrors pluginSettingValues in Antumi's protocol: saved values win, otherwise the field default.
function valuesFrom(fields, saved) {
  const values = {}
  for (const field of fields) {
    if (field.type === 'secret') continue
    const value = Object.hasOwn(saved, field.key) ? saved[field.key] : field.default
    if (value !== undefined) values[field.key] = value
    else if (field.type === 'boolean') values[field.key] = false
  }
  return values
}

test('manifest declares the single plan quota and two required selects with no empty option', () => {
  assert.equal(manifest.version, pkg.version)
  assert.equal(lockfile.version, pkg.version)
  assert.equal(lockfile.packages[''].version, pkg.version)
  assert.deepEqual(manifest.contributes.quotas.map((quota) => quota.id), ['plan'])
  const plan = manifest.contributes.settings.find((field) => field.key === 'planDisplay')
  assert.equal(plan.type, 'select')
  assert.equal(plan.required, true)
  assert.equal(plan.default, 'windows')
  assert.deepEqual(plan.options.map((option) => [option.value, option.label]), [
    ['both', '百分比和余额'], ['windows', '仅百分比'], ['wallet', '仅余额']
  ])
  assert.equal(plan.options.length, 3)
  assert.ok(plan.options.every((option) => option.value !== ''))
  const booster = manifest.contributes.settings.find((field) => field.key === 'boosterDisplay')
  assert.equal(booster.type, 'select')
  assert.equal(booster.label, '显示加量包')
  assert.equal(booster.required, true)
  assert.equal(booster.default, 'auto')
  assert.deepEqual(booster.options.map((option) => [option.value, option.label]), [
    ['auto', '存在时显示'], ['always', '永久显示'], ['hidden', '不显示']
  ])
  assert.equal(booster.options.length, 3)
  assert.ok(booster.options.every((option) => option.value !== ''))
})

test('upgraded settings keep saved legal choices and default missing keys to windows and auto', () => {
  const fields = manifest.contributes.settings
  assert.deepEqual(valuesFrom(fields, {}), { planDisplay: 'windows', boosterDisplay: 'auto' })
  assert.deepEqual(valuesFrom(fields, { planDisplay: 'wallet' }), { planDisplay: 'wallet', boosterDisplay: 'auto' })
  const saved = { planDisplay: 'both', boosterDisplay: 'always' }
  assert.deepEqual(valuesFrom(fields, saved), saved)
  assert.deepEqual(valuesFrom(fields, { ...saved }), saved)
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    for (const boosterDisplay of ['auto', 'always', 'hidden']) {
      const choice = { planDisplay, boosterDisplay }
      assert.deepEqual(valuesFrom(fields, choice), choice)
    }
  }
  // The host forwards a stored empty string as-is instead of substituting field.default.
  assert.deepEqual(valuesFrom(fields, { planDisplay: '', boosterDisplay: '' }), { planDisplay: '', boosterDisplay: '' })
})

test('stored empty strings and omitted settings render through handler defaults; explicit both is kept', async () => {
  const captured = []
  const quotas = createQuotas(async ({ booster }) => { captured.push(booster); return sources })
  const empty = testPlugin({ manifest, settings: { planDisplay: '', boosterDisplay: '' }, quotas })
  assert.deepEqual(await empty.quota('plan'), {
    plan: '月度套餐', windows: [{ windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }],
    wallet: { balance: '加量包 已用25%' }
  })
  const missing = testPlugin({ manifest, quotas })
  assert.deepEqual(await missing.quota('plan'), await empty.quota('plan'))
  assert.deepEqual(captured, [true, true, true])

  const both = testPlugin({ manifest, settings: { planDisplay: 'both', boosterDisplay: 'auto' }, quotas })
  assert.equal((await both.quota('plan')).wallet.balance, '主套餐 60.00 USD · 加量包 已用25% 7.50 USD')
})

test('the manifest and handler keys agree at runtime', () => {
  const quotas = createQuotas(async () => { throw new Error('not called') })
  const declared = manifest.contributes.quotas.map((quota) => quota.id).sort()
  assert.deepEqual(Object.keys(quotas).sort(), declared)
  const fields = manifest.contributes.settings.map((field) => field.key)
  assert.deepEqual(fields, ['planDisplay', 'boosterDisplay'])
})

test('every display combination passes the SDK host quota protocol validation', async () => {
  for (const boosterDisplay of ['auto', 'always', 'hidden']) {
    for (const planDisplay of ['both', 'windows', 'wallet']) {
      const plugin = testPlugin({
        manifest, settings: { planDisplay, boosterDisplay },
        quotas: createQuotas(async () => sources)
      })
      const reading = await plugin.quota('plan')
      assert.ok(reading.windows || reading.wallet, `${boosterDisplay}/${planDisplay}`)
      if (reading.wallet) {
        assert.ok(reading.wallet.balance.length >= 1 && reading.wallet.balance.length <= 60)
        assert.equal(reading.wallet.balance.trim(), reading.wallet.balance)
      }
    }
  }
})

test('always failing reads produce a host-valid placeholder while auto rejects', async () => {
  const seatError = '无法读取本人的 Ark 席位，请检查本机 byted-arkcli 安装、登录及网络'
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    const always = testPlugin({
      manifest, settings: { planDisplay, boosterDisplay: 'always' },
      quotas: createQuotas(async () => { throw new Error(seatError) })
    })
    assert.deepEqual(await always.quota('plan'), { wallet: { balance: '主套餐 — · 加量包 —' } })

    const failedSides = testPlugin({
      manifest, settings: { planDisplay, boosterDisplay: 'always' },
      quotas: createQuotas(async () => ({
        plan: { ok: false, error: new Error(seatError) },
        booster: { ok: false, error: new Error('booster failed') }
      }))
    })
    assert.deepEqual(await failedSides.quota('plan'), { wallet: { balance: '主套餐 — · 加量包 —' } })
  }
  for (const boosterDisplay of ['auto', 'hidden']) {
    const failing = testPlugin({
      manifest, settings: { boosterDisplay },
      quotas: createQuotas(async () => { throw new Error(seatError) })
    })
    await assert.rejects(failing.quota('plan'), error => {
      assert.equal(error.message, seatError)
      return true
    })
  }
})

test('new installs, upgrades and saved choices reach the handler with expected defaults', async () => {
  const observed = []
  const quotas = createQuotas(async ({ booster }) => { observed.push(booster); return sources })

  const fresh = testPlugin({ manifest, quotas })
  assert.deepEqual(await fresh.quota('plan'), {
    plan: '月度套餐',
    windows: [{ windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }],
    wallet: { balance: '加量包 已用25%' }
  })
  assert.deepEqual(observed, [true])

  const upgraded = testPlugin({ manifest, settings: { planDisplay: 'wallet' }, quotas })
  assert.equal((await upgraded.quota('plan')).wallet.balance, '主套餐 60.00 USD · 加量包 7.50 USD')
  assert.equal(upgraded.calls.length, 0)

  const hidden = testPlugin({ manifest, settings: { planDisplay: 'both', boosterDisplay: 'hidden' }, quotas })
  const hiddenReading = await hidden.quota('plan')
  assert.deepEqual(hiddenReading, { plan: '月度套餐', windows: [{ windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }], wallet: { balance: '主套餐 60.00 USD' } })
  assert.deepEqual(observed, [true, true, false])

  // A fresh plugin instance with the same saved settings yields the same reading,
  // mirroring a restart after the host persisted the choice.
  const saved = { planDisplay: 'windows', boosterDisplay: 'always' }
  const first = testPlugin({ manifest, settings: { ...saved }, quotas })
  const restarted = testPlugin({ manifest, settings: { ...saved }, quotas })
  assert.deepEqual(await restarted.quota('plan'), await first.quota('plan'))
})
