import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boosterReading, planReading } from '../src/reading.mjs'

const monthly = { level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '89.994', duration_seconds: 2592000, reset_time: 1893456000000 }
const subscription = { ...monthly, level: 'subscribe_window' }
const base = { currency: 'USD', windows: [subscription, monthly] }
const expectedWindow = { windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }

test('monthly plan has one window and the reported plan balance only', () => {
  assert.deepEqual(planReading({ ...base, booster: { remaining_amount: '123' } }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '89.99 USD' }
  })
})

test('display preference selects data without inverting percentages or changing reported money', () => {
  assert.deepEqual(planReading(base, 'windows'), { plan: '月度套餐', windows: [expectedWindow] })
  assert.deepEqual(planReading(base, 'wallet'), { plan: '月度套餐', wallet: { balance: '89.99 USD' } })
})

test('subscription-only plan uses its duration and no invented reset', () => {
  const out = planReading({ currency: 'USD', windows: [{ ...subscription, duration_seconds: 604800, reset_time: null }] })
  assert.deepEqual(out.windows, [{ windowMinutes: 10080, usedPercent: 25, resetsAt: null }])
  assert.equal(out.plan, '订阅套餐')
})

test('zero quota always falls back to the reported wallet', () => {
  const data = { ...base, windows: [{ ...monthly, quota_amount: '0', used_amount: '0', remaining_amount: '0' }] }
  for (const display of ['both', 'wallet', 'windows']) {
    assert.deepEqual(planReading(data, display), { plan: '月度套餐', wallet: { balance: '0.00 USD' } })
  }
})

test('overuse caps the progress bar and preserves a negative reported balance', () => {
  const out = planReading({ ...base, windows: [{ ...monthly, used_amount: '121', remaining_amount: '-1' }] })
  assert.equal(out.windows[0].usedPercent, 100)
  assert.equal(out.wallet.balance, '-1.00 USD')
})

test('invalid plan data is rejected', () => {
  for (const invalid of [
    { ...base, currency: 'CNY' }, { ...base, windows: [] },
    ...[{ remaining_amount: '' }, { used_amount: null }, { reset_time: 1893456000 }, { duration_seconds: 0 },
        { quota_amount: '-2' }, { used_amount: 'Infinity' }].map(change => ({ ...base, windows: [{ ...monthly, ...change }] }))
  ]) assert.throws(() => planReading(invalid))
})

test('booster is balance-only and uses its own remaining amount', () => {
  for (const [amount, balance] of [['0', '0.00 USD'], ['2.13', '2.13 USD']]) {
    assert.deepEqual(boosterReading({ ...base, booster: { currency: 'USD', remaining_amount: amount } }), { wallet: { balance } })
  }
})

test('missing booster, amounts and unrecognized currencies cannot turn into a zero balance', () => {
  for (const booster of [null, {}, { currency: 'USD', package_count: 0 }, { currency: 'USD', remaining_amount: null },
                          { currency: 'CNY', remaining_amount: '5' }]) {
    assert.throws(() => boosterReading({ currency: 'USD', booster }))
  }
})
