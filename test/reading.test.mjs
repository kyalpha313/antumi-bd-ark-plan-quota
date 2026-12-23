import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planReading } from '../src/reading.mjs'

const monthly = { level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '89.994', duration_seconds: 2592000, reset_time: 1893456000000 }
const subscription = { ...monthly, level: 'subscribe_window' }
const base = { currency: 'USD', windows: [subscription, monthly], booster: { currency: 'USD', remaining_amount: '0' } }

test('one monthly window, exact millisecond reset, reported balances kept separate', () => {
  assert.deepEqual(planReading(base), {
    plan: '月度套餐', windows: [{ windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }],
    wallet: { balance: '89.99 USD · 加量包 0.00 USD' }
  })
})

test('subscription-only plan uses its own duration and no invented booster or reset', () => {
  const out = planReading({ currency: 'USD', windows: [{ ...subscription, duration_seconds: 604800, reset_time: null }] })
  assert.deepEqual(out.windows, [{ windowMinutes: 10080, usedPercent: 25, resetsAt: null }])
  assert.equal(out.plan, '订阅套餐')
  assert.equal(out.wallet.balance, '89.99 USD')
})

test('zero quota keeps the wallet, including a legitimate zero', () => {
  const out = planReading({ ...base, windows: [{ ...monthly, quota_amount: '0', used_amount: '0', remaining_amount: '0' }] })
  assert.deepEqual(out.windows, [])
  assert.equal(out.wallet.balance, '0.00 USD · 加量包 0.00 USD')
})

test('overuse caps the progress bar and preserves the reported balance', () => {
  const out = planReading({ ...base, windows: [{ ...monthly, used_amount: '121', remaining_amount: '-1' }] })
  assert.equal(out.windows[0].usedPercent,100)
  assert.match(out.wallet.balance,/^-1\.00 USD/)
})

test('unreadable data cannot be reported as zero or as a successful partial reading', () => {
  for (const invalid of [
    { ...base, currency: 'CNY' }, { ...base, windows: [] }, { ...base, booster: { currency: 'USD' } },
    ...[{ remaining_amount: '' }, { used_amount: null }, { reset_time: 1893456000 }, { duration_seconds: 0 },
        { quota_amount: '-2' }, { used_amount: 'Infinity' }].map(change => ({ ...base, windows: [{ ...monthly, ...change }] }))
  ]) assert.throws(() => planReading(invalid))
})
