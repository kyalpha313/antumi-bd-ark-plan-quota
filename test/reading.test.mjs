import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boosterDetails, composeReading, normalizeSettings, MAX_BALANCE_LENGTH, MISSING } from '../src/reading.mjs'

const monthly = { level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '89.994', duration_seconds: 2592000, reset_time: 1893456000000 }
const subscription = { ...monthly, level: 'subscribe_window' }
const planData = { seat_id: 'synthetic-seat', currency: 'USD', windows: [subscription, monthly] }
const expectedWindow = { windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }
const boosterData = {
  seat_id: 'synthetic-seat', currency: 'USD',
  booster: { currency: 'USD', total_amount: '10', used_amount: '2.5', remaining_amount: '7.5', package_count: 1 }
}
const both = (data = boosterData) => ({
  plan: { ok: true, data: planData },
  booster: { ok: true, data }
})

test('settings default for new and upgraded installs and keep valid saved choices', () => {
  assert.deepEqual(normalizeSettings(), { planDisplay: 'both', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'wallet' }), { planDisplay: 'wallet', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'windows', boosterDisplay: 'hidden' }), { planDisplay: 'windows', boosterDisplay: 'hidden' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'unknown', boosterDisplay: 'unknown' }), { planDisplay: 'both', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings(null), { planDisplay: 'both', boosterDisplay: 'auto' })
})

test('booster details use package_count and the booster own total/used/remaining fields', () => {
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: boosterData.booster }), {
    state: 'present', balance: '7.50 USD', usedPercent: 25, packageCount: 1
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, remaining_amount: '0', used_amount: '10' } }), {
    state: 'present', balance: '0.00 USD', usedPercent: 100, packageCount: 1
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, total_amount: '0', used_amount: '0', remaining_amount: '0' } }), {
    state: 'present', balance: '0.00 USD', usedPercent: null, packageCount: 1
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, package_count: 0, remaining_amount: '0', total_amount: '0', used_amount: '0' } }), {
    state: 'absent', balance: null, usedPercent: null, packageCount: 0
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: null }), {
    state: 'absent', balance: null, usedPercent: null, packageCount: 0
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, currency: undefined } }), {
    state: 'present', balance: '7.50 USD', usedPercent: 25, packageCount: 1
  })
})

test('booster amount and percentage fields are validated independently', () => {
  const withFields = (change) => boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, ...change } })
  // Bad balance leaves the independently valid percentage intact.
  for (const remaining of [null, undefined, '', 'oops', 'Infinity', '9'.repeat(70)]) {
    assert.equal(withFields({ remaining_amount: remaining }).balance, null)
    assert.equal(withFields({ remaining_amount: remaining }).usedPercent, 25)
    assert.equal(withFields({ remaining_amount: remaining }).state, 'present')
  }
  // Missing or unusable total/used leaves only the percentage missing.
  for (const change of [
    { total_amount: null }, { used_amount: null }, { total_amount: undefined }, { used_amount: 'oops' },
    { total_amount: '0' }, { total_amount: '-1' }, { used_amount: '-1' }, { total_amount: 'Infinity' }
  ]) {
    const details = withFields(change)
    assert.equal(details.usedPercent, null)
    assert.equal(details.balance, '7.50 USD')
    assert.equal(details.state, 'present')
  }
  assert.equal(withFields({ total_amount: '10', used_amount: '25' }).usedPercent, 100)
})

test('booster data distinguishes no package, missing fields and invalid responses', () => {
  for (const [data, state] of [
    [null, 'invalid'], [{}, 'invalid'], [{ currency: 'CNY', booster: boosterData.booster }, 'invalid'],
    [{ currency: 'USD', booster: 'x' }, 'invalid'], [{ currency: 'USD', booster: [] }, 'invalid'],
    [{ currency: 'USD', booster: { ...boosterData.booster, currency: 'CNY' } }, 'invalid'],
    [{ currency: 'USD', booster: { ...boosterData.booster, package_count: undefined } }, 'invalid'],
    [{ currency: 'USD', booster: { ...boosterData.booster, package_count: -1 } }, 'invalid'],
    [{ currency: 'USD', booster: { ...boosterData.booster, package_count: 1.5 } }, 'invalid']
  ]) {
    assert.equal(boosterDetails(data).state, state)
    assert.equal(boosterDetails(data).balance, null)
  }
})

test('plan reading keeps monthly priority, subscription fallback, zero fallback and invalid rejection', () => {
  assert.deepEqual(composeReading(both(), { boosterDisplay: 'hidden' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD' }
  })
  const subscriptionOnly = { currency: 'USD', windows: [{ ...subscription, duration_seconds: 604800, reset_time: null }] }
  assert.deepEqual(composeReading({ plan: { ok: true, data: subscriptionOnly }, booster: { skipped: true } }, { planDisplay: 'windows' }), {
    plan: '订阅套餐', windows: [{ windowMinutes: 10080, usedPercent: 25, resetsAt: null }]
  })
  const zero = { currency: 'USD', windows: [{ ...monthly, quota_amount: '0', used_amount: '0', remaining_amount: '0' }] }
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    assert.deepEqual(composeReading({ plan: { ok: true, data: zero }, booster: { skipped: true } }, { planDisplay }), {
      plan: '月度套餐', wallet: { balance: '主套餐 0.00 USD' }
    })
  }
  const overuse = { currency: 'USD', windows: [{ ...monthly, used_amount: '121', remaining_amount: '-1' }] }
  const reading = composeReading({ plan: { ok: true, data: overuse }, booster: { skipped: true } })
  assert.equal(reading.windows[0].usedPercent, 100)
  assert.equal(reading.wallet.balance, '主套餐 -1.00 USD')
})

test('invalid plan data is rejected when no usable booster can stand alone', () => {
  for (const bad of [
    { currency: 'CNY', windows: [monthly] }, { currency: 'USD', windows: [] },
    ...[{ remaining_amount: '' }, { used_amount: null }, { reset_time: 1893456000 }, { duration_seconds: 0 },
      { quota_amount: '-2' }, { used_amount: 'Infinity' }].map(change => ({ currency: 'USD', windows: [{ ...monthly, ...change }] }))
  ]) {
    assert.throws(() => composeReading({ plan: { ok: true, data: bad }, booster: { skipped: true } }))
  }
  const planFails = composeReading({ plan: { ok: false, error: new Error('plan fail') }, booster: { ok: true, data: boosterData } }, { planDisplay: 'both' })
  assert.deepEqual(planFails, { wallet: { balance: '加量包 已用25% 7.50 USD' } })
})

test('composed text keeps every field within the host 60 character cap or fails safely', () => {
  const normal = composeReading(both(), { planDisplay: 'both', boosterDisplay: 'auto' })
  assert.ok(normal.wallet.balance.length <= MAX_BALANCE_LENGTH)
  assert.equal(normal.wallet.balance.trim(), normal.wallet.balance)

  const longPlan = { currency: 'USD', windows: [{ ...monthly, remaining_amount: '12345678901234567890', quota_amount: '120' }] }
  const longBooster = { ...boosterData, booster: { ...boosterData.booster, total_amount: '10', used_amount: '2.5', remaining_amount: '12345678901234567890' } }
  assert.throws(() => composeReading({ plan: { ok: true, data: longPlan }, booster: { ok: true, data: longBooster } }, { planDisplay: 'both' }), /60 字符上限/)
  // In percentage-only mode the oversized balances are excluded, so the percentage remains readable.
  assert.deepEqual(composeReading({ plan: { ok: true, data: planData }, booster: { ok: true, data: longBooster } }, { planDisplay: 'windows' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 已用25%' }
  })
  // A plan balance alone over the host cap is still invalid.
  for (const display of ['both', 'wallet']) {
    assert.throws(() => composeReading({ plan: { ok: true, data: { currency: 'USD', windows: [{ ...monthly, remaining_amount: '9'.repeat(70) }] } }, booster: { skipped: true } }, { planDisplay: display }))
  }
  assert.equal(MISSING, '—')
})
