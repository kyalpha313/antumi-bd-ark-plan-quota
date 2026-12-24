import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boosterDetails, boosterReading, boosterView, normalizeSettings, planReading, unavailableBoosterReading, MISSING } from '../src/reading.mjs'

const monthly = { level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '89.994', duration_seconds: 2592000, reset_time: 1893456000000 }
const subscription = { ...monthly, level: 'subscribe_window' }
const base = { currency: 'USD', windows: [subscription, monthly] }
const expectedWindow = { windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }
const booster = { currency: 'USD', remaining_amount: '2.13', quota_amount: '120', used_amount: '30' }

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

test('plan reading never depends on booster data or the booster display setting', () => {
  for (const boosterData of [null, {}, { currency: 'CNY' }, { currency: 'USD', remaining_amount: 'n/a' }]) {
    assert.deepEqual(planReading({ ...base, booster: boosterData }, 'wallet'), { plan: '月度套餐', wallet: { balance: '89.99 USD' } })
  }
})

test('settings default for new and upgraded installs and keep valid saved choices', () => {
  assert.deepEqual(normalizeSettings(), { planDisplay: 'both', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'wallet' }), { planDisplay: 'wallet', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'windows', boosterDisplay: 'hidden' }), { planDisplay: 'windows', boosterDisplay: 'hidden' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'unknown', boosterDisplay: 'unknown' }), { planDisplay: 'both', boosterDisplay: 'auto' })
})

test('booster details distinguish present, zero, partial, absent and invalid data', () => {
  assert.deepEqual(boosterDetails({ currency: 'USD', booster }), { state: 'present', balance: '2.13 USD', usedPercent: 25 })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...booster, remaining_amount: '0', used_amount: '0' } }), {
    state: 'present', balance: '0.00 USD', usedPercent: 0
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...booster, used_amount: '200' } }), {
    state: 'present', balance: '2.13 USD', usedPercent: 100
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { currency: 'USD', remaining_amount: '2.13' } }), {
    state: 'present', balance: '2.13 USD', usedPercent: null
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...booster, remaining_amount: null } }), {
    state: 'partial', balance: null, usedPercent: 25
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { currency: 'USD', package_count: 0 } }), {
    state: 'partial', balance: null, usedPercent: null
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: null }), { state: 'absent', balance: null, usedPercent: null })
  for (const bad of [null, {}, { currency: 'CNY', booster }, { currency: 'USD', booster: 'x' },
    { currency: 'USD', booster: { currency: 'CNY', remaining_amount: '5' } },
    { currency: 'USD', booster: { ...booster, remaining_amount: '' } },
    { currency: 'USD', booster: { ...booster, remaining_amount: 'Infinity' } }]) {
    assert.equal(boosterDetails(bad).state, 'invalid')
  }
})

test('booster percentage uses only its own fields and stays missing, never zero, when unusable', () => {
  for (const change of [
    { quota_amount: undefined }, { used_amount: undefined }, { quota_amount: null }, { used_amount: null },
    { quota_amount: '0' }, { quota_amount: '-1' }, { used_amount: '-1' }, { quota_amount: 'Infinity' }, { used_amount: 'oops' }
  ]) {
    const details = boosterDetails({ currency: 'USD', booster: { ...booster, ...change } })
    assert.equal(details.usedPercent, null)
    assert.equal(details.balance, '2.13 USD')
  }
})

test('booster view follows all three display choices and all three plan modes', () => {
  const data = { currency: 'USD', booster }
  const expectedFields = {
    both: { percent: '25%', balance: '2.13 USD' },
    windows: { percent: '25%', balance: null },
    wallet: { percent: null, balance: '2.13 USD' }
  }
  for (const boosterDisplay of ['auto', 'always']) {
    for (const planDisplay of ['both', 'windows', 'wallet']) {
      const view = boosterView(data, { planDisplay, boosterDisplay })
      assert.equal(view.show, true)
      assert.equal(view.state, 'present')
      assert.equal(view.usedPercent, 25)
      assert.equal(view.balance, '2.13 USD')
      assert.deepEqual(view.fields, expectedFields[planDisplay])
    }
  }
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    const view = boosterView(data, { planDisplay, boosterDisplay: 'hidden' })
    assert.equal(view.show, false)
    assert.equal(view.state, 'hidden')
    assert.deepEqual(view.fields, { percent: null, balance: null })
  }
})

test('booster view hides absent booster only in auto and shows dashes in permanent mode', () => {
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    const auto = boosterView({ currency: 'USD', booster: null }, { planDisplay, boosterDisplay: 'auto' })
    assert.equal(auto.show, false)
    assert.deepEqual(auto.fields, { percent: null, balance: null })
    const hidden = boosterView({ currency: 'USD', booster: null }, { planDisplay, boosterDisplay: 'hidden' })
    assert.equal(hidden.show, false)
    const always = boosterView({ currency: 'USD', booster: null }, { planDisplay, boosterDisplay: 'always' })
    assert.equal(always.show, true)
    assert.equal(always.state, 'absent')
    assert.equal(always.fields.balance, planDisplay === 'windows' ? null : MISSING)
    assert.equal(always.fields.percent, planDisplay === 'wallet' ? null : MISSING)
  }
})

test('booster view shows only the missing field as a dash and keeps zero distinct', () => {
  const partial = boosterView({ currency: 'USD', booster: { ...booster, remaining_amount: null } }, { planDisplay: 'both' })
  assert.deepEqual(partial.fields, { percent: '25%', balance: MISSING })
  const missingPercent = boosterView({ currency: 'USD', booster: { currency: 'USD', remaining_amount: '0' } }, { planDisplay: 'both' })
  assert.deepEqual(missingPercent.fields, { percent: MISSING, balance: '0.00 USD' })
  const zero = boosterView({ currency: 'USD', booster: { ...booster, remaining_amount: '0', used_amount: '0' } }, { planDisplay: 'both' })
  assert.deepEqual(zero.fields, { percent: '0%', balance: '0.00 USD' })
})

test('booster view marks a failed read with dashes in auto and always, and error is not zero', () => {
  for (const boosterDisplay of ['auto', 'always']) {
    for (const planDisplay of ['both', 'windows', 'wallet']) {
      const failed = boosterView(null, { planDisplay, boosterDisplay }, { failed: true })
      assert.equal(failed.show, true)
      assert.equal(failed.state, 'error')
      assert.equal(failed.fields.balance, planDisplay === 'windows' ? null : MISSING)
      assert.equal(failed.fields.percent, planDisplay === 'wallet' ? null : MISSING)
      assert.notEqual(failed.fields.balance, '0.00 USD')
    }
  }
  const hidden = boosterView(null, { boosterDisplay: 'hidden' }, { failed: true })
  assert.equal(hidden.show, false)
})

test('current-host booster reading renders its own balance and uses a placeholder otherwise', () => {
  for (const [remaining, balance] of [['0', '0.00 USD'], ['2.13', '2.13 USD']]) {
    assert.deepEqual(boosterReading({ ...base, booster: { currency: 'USD', remaining_amount: remaining } }), { wallet: { balance } })
  }
  assert.deepEqual(boosterReading({ currency: 'USD', booster: null }), { wallet: { balance: MISSING } })
  assert.deepEqual(boosterReading({ currency: 'USD', booster: { currency: 'USD', package_count: 0 } }), { wallet: { balance: MISSING } })
  assert.deepEqual(boosterReading({ currency: 'USD', booster: { currency: 'USD', remaining_amount: null } }), { wallet: { balance: MISSING } })
  assert.deepEqual(boosterReading({ currency: 'USD', booster }), { wallet: { balance: '2.13 USD' } })
  assert.deepEqual(boosterReading({ currency: 'USD', booster }, { boosterDisplay: 'hidden' }), { wallet: { balance: MISSING } })
  assert.deepEqual(boosterReading({ currency: 'USD', booster }, { planDisplay: 'windows' }), { wallet: { balance: MISSING } })
  assert.deepEqual(boosterReading({ currency: 'USD', booster }, { planDisplay: 'wallet' }), { wallet: { balance: '2.13 USD' } })
  assert.deepEqual(unavailableBoosterReading({ boosterDisplay: 'always' }), { wallet: { balance: MISSING } })
})

test('invalid booster data is rejected by the adapter and never turns into zero', () => {
  for (const boosterData of [{}, { currency: 'CNY', remaining_amount: '5' }, { currency: 'USD', remaining_amount: '' },
    { currency: 'USD', remaining_amount: null }]) {
    if (boosterData.remaining_amount === null) {
      assert.deepEqual(boosterReading({ currency: 'USD', booster: boosterData }), { wallet: { balance: MISSING } })
    } else {
      assert.throws(() => boosterReading({ currency: 'USD', booster: boosterData }))
    }
  }
  assert.throws(() => boosterReading({ currency: 'USD', booster: null, ...{ currency: 'CNY' } }))
})
