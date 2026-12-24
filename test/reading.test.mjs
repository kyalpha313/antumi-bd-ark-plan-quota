import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boosterDetails, composeReading, normalizeSettings, MAX_BALANCE_LENGTH, MISSING } from '../src/reading.mjs'
import { CANCELLED_MESSAGE } from '../src/errors.mjs'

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
const noPackage = { seat_id: 'synthetic-seat', currency: 'USD', booster: { currency: 'USD', total_amount: null, used_amount: null, remaining_amount: null, package_count: 0 } }
const withRemaining = (planRemaining, boosterRemaining = '7.5') => ({
  plan: { ok: true, data: { currency: 'USD', windows: [{ ...monthly, remaining_amount: planRemaining }] } },
  booster: { ok: true, data: { ...boosterData, booster: { ...boosterData.booster, remaining_amount: boosterRemaining } } }
})
const money = (exact, compact) => ({ exact, compact })

test('settings default for new and upgraded installs and keep valid saved choices', () => {
  assert.deepEqual(normalizeSettings(), { planDisplay: 'windows', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'wallet' }), { planDisplay: 'wallet', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'windows', boosterDisplay: 'hidden' }), { planDisplay: 'windows', boosterDisplay: 'hidden' })
  assert.deepEqual(normalizeSettings({ planDisplay: 'unknown', boosterDisplay: 'unknown' }), { planDisplay: 'windows', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings({ planDisplay: '', boosterDisplay: '' }), { planDisplay: 'windows', boosterDisplay: 'auto' })
  assert.deepEqual(normalizeSettings(null), { planDisplay: 'windows', boosterDisplay: 'auto' })
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    assert.deepEqual(normalizeSettings({ planDisplay }), { planDisplay, boosterDisplay: 'auto' })
    for (const boosterDisplay of ['auto', 'always', 'hidden']) {
      assert.deepEqual(normalizeSettings({ planDisplay, boosterDisplay }), { planDisplay, boosterDisplay })
    }
  }
})

test('booster details use package_count and the booster own total/used/remaining fields', () => {
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: boosterData.booster }), {
    state: 'present', balance: money('7.50 USD', '≈7.50e+0 USD'), usedPercent: 25, packageCount: 1
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, remaining_amount: '0', used_amount: '10' } }), {
    state: 'present', balance: money('0.00 USD', '≈0.00e+0 USD'), usedPercent: 100, packageCount: 1
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, total_amount: '0', used_amount: '0', remaining_amount: '0' } }), {
    state: 'present', balance: money('0.00 USD', '≈0.00e+0 USD'), usedPercent: null, packageCount: 1
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, package_count: 0, remaining_amount: '0', total_amount: '0', used_amount: '0' } }), {
    state: 'absent', balance: null, usedPercent: null, packageCount: 0
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: null }), {
    state: 'absent', balance: null, usedPercent: null, packageCount: 0
  })
  assert.deepEqual(boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, currency: undefined } }), {
    state: 'present', balance: money('7.50 USD', '≈7.50e+0 USD'), usedPercent: 25, packageCount: 1
  })
})

test('booster amount and percentage fields are validated independently', () => {
  const withFields = (change) => boosterDetails({ currency: 'USD', booster: { ...boosterData.booster, ...change } })
  // Bad balance leaves the independently valid percentage intact.
  for (const remaining of [null, undefined, '', 'oops', 'Infinity']) {
    assert.equal(withFields({ remaining_amount: remaining }).balance, null)
    assert.equal(withFields({ remaining_amount: remaining }).usedPercent, 25)
    assert.equal(withFields({ remaining_amount: remaining }).state, 'present')
  }
  // A long valid balance keeps a defined compact form instead of becoming missing.
  const longBalance = withFields({ remaining_amount: '9'.repeat(70) })
  assert.equal(longBalance.state, 'present')
  assert.equal(longBalance.balance.compact, '≈1.00e+70 USD')
  assert.ok(longBalance.balance.exact.length > MAX_BALANCE_LENGTH)
  // Missing or unusable total/used leaves only the percentage missing.
  for (const change of [
    { total_amount: null }, { used_amount: null }, { total_amount: undefined }, { used_amount: 'oops' },
    { total_amount: '0' }, { total_amount: '-1' }, { used_amount: '-1' }, { total_amount: 'Infinity' }
  ]) {
    const details = withFields(change)
    assert.equal(details.usedPercent, null)
    assert.deepEqual(details.balance, money('7.50 USD', '≈7.50e+0 USD'))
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
  assert.deepEqual(composeReading({ plan: { ok: true, data: planData }, booster: { skipped: true } }), {
    plan: '月度套餐', windows: [expectedWindow]
  })
  assert.deepEqual(composeReading(both()), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 已用25%' }
  })
  assert.deepEqual(composeReading(both(), { planDisplay: 'both', boosterDisplay: 'hidden' }), {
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
  const reading = composeReading({ plan: { ok: true, data: overuse }, booster: { skipped: true } }, { planDisplay: 'both' })
  assert.equal(reading.windows[0].usedPercent, 100)
  assert.equal(reading.wallet.balance, '主套餐 -1.00 USD')
})

test('invalid plan data is rejected when no usable booster can stand alone', () => {
  for (const bad of [
    { currency: 'CNY', windows: [monthly] }, { currency: 'USD', windows: [] },
    ...[{ used_amount: null }, { reset_time: 1893456000 }, { duration_seconds: 0 },
      { quota_amount: '-2' }, { used_amount: 'Infinity' }].map(change => ({ currency: 'USD', windows: [{ ...monthly, ...change }] }))
  ]) {
    assert.throws(() => composeReading({ plan: { ok: true, data: bad }, booster: { skipped: true } }))
  }
  const planFails = composeReading({ plan: { ok: false, error: new Error('plan fail') }, booster: { ok: true, data: boosterData } }, { planDisplay: 'both' })
  assert.deepEqual(planFails, { wallet: { balance: '主套餐 — · 加量包 已用25% 7.50 USD' } })
})

test('a malformed plan balance becomes a placeholder and never discards a valid window', () => {
  const badBalance = { currency: 'USD', windows: [{ ...monthly, remaining_amount: '' }] }
  assert.deepEqual(composeReading({ plan: { ok: true, data: badBalance }, booster: { skipped: true } }, { planDisplay: 'both', boosterDisplay: 'hidden' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 —' }
  })
  assert.deepEqual(composeReading({ plan: { ok: true, data: badBalance }, booster: { skipped: true } }, { planDisplay: 'windows', boosterDisplay: 'hidden' }), {
    plan: '月度套餐', windows: [expectedWindow]
  })
  assert.throws(() => composeReading({ plan: { ok: true, data: badBalance }, booster: { skipped: true } }, { planDisplay: 'wallet', boosterDisplay: 'hidden' }))
  // Wallet-only mode does not depend on unshown window fields.
  const badWindow = { currency: 'USD', windows: [{ ...monthly, used_amount: null }] }
  assert.deepEqual(composeReading({ plan: { ok: true, data: badWindow }, booster: { skipped: true } }, { planDisplay: 'wallet', boosterDisplay: 'hidden' }), {
    plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD' }
  })
})

test('always returns a valid placeholder reading when nothing is usable, except on cancellation', () => {
  const planFailed = { ok: false, error: new Error('plan fail') }
  const boosterFailed = { ok: false, error: new Error('booster fail') }
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    assert.deepEqual(composeReading({ plan: planFailed, booster: boosterFailed }, { planDisplay, boosterDisplay: 'always' }), {
      wallet: { balance: '主套餐 — · 加量包 —' }
    })
    assert.deepEqual(composeReading({ plan: planFailed, booster: { ok: true, data: noPackage } }, { planDisplay, boosterDisplay: 'always' }), {
      wallet: { balance: '主套餐 — · 加量包 —' }
    })
    assert.throws(() => composeReading({ plan: planFailed, booster: boosterFailed }, { planDisplay, boosterDisplay: 'auto' }))
    assert.throws(() => composeReading({ plan: planFailed, booster: boosterFailed }, { planDisplay, boosterDisplay: 'hidden' }))
  }
  const cancelled = new Error(CANCELLED_MESSAGE)
  const cancelledOutcome = { ok: false, error: cancelled }
  for (const boosterDisplay of ['auto', 'always', 'hidden']) {
    assert.throws(() => composeReading({ plan: cancelledOutcome, booster: boosterFailed }, { boosterDisplay }), { message: CANCELLED_MESSAGE })
    assert.throws(() => composeReading({ plan: planFailed, booster: cancelledOutcome }, { boosterDisplay }), { message: CANCELLED_MESSAGE })
  }
})

test('long valid balances keep windows and the other reading within the host 60 character cap', () => {
  const normal = composeReading(both(), { planDisplay: 'both', boosterDisplay: 'auto' })
  assert.ok(normal.wallet.balance.length <= MAX_BALANCE_LENGTH)
  assert.equal(normal.wallet.balance.trim(), normal.wallet.balance)

  // A standalone plan balance valid under the cap keeps its exact value, omitting the
  // label when only the label would push it over 60 characters.
  const standaloneRemaining = '1' + '0'.repeat(50)
  const standaloneExact = '100000000000000000000000000000000000000000000000000.00 USD'
  assert.equal(standaloneExact.length, 58)
  const standalone = { currency: 'USD', windows: [{ ...monthly, remaining_amount: standaloneRemaining }] }
  assert.deepEqual(composeReading({ plan: { ok: true, data: standalone }, booster: { skipped: true } }, { planDisplay: 'both', boosterDisplay: 'hidden' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: standaloneExact }
  })
  assert.deepEqual(composeReading({ plan: { ok: true, data: standalone }, booster: { ok: true, data: noPackage } }, { planDisplay: 'both', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: standaloneExact }
  })

  // Percentage-only mode never loses the native window to an unshown oversized balance.
  const hugePlan = { currency: 'USD', windows: [{ ...monthly, remaining_amount: '9'.repeat(70) }] }
  assert.deepEqual(composeReading({ plan: { ok: true, data: hugePlan }, booster: { skipped: true } }, { planDisplay: 'windows', boosterDisplay: 'hidden' }), {
    plan: '月度套餐', windows: [expectedWindow]
  })

  // When both sides overflow, compact only the longest balance with a marked approximate
  // scientific format, keeping the native window and the other reading.
  const longPlan = withRemaining('12345678901234567890', '12345678901234567890')
  const bothLong = composeReading(longPlan, { planDisplay: 'both', boosterDisplay: 'auto' })
  assert.equal(bothLong.wallet.balance, '主套餐 ≈1.23e+19 USD · 加量包 已用25% 12345678901234567000.00 USD')
  assert.ok(bothLong.wallet.balance.length <= MAX_BALANCE_LENGTH)
  assert.deepEqual(bothLong.windows, [expectedWindow])

  const hugeBoth = composeReading(withRemaining('9'.repeat(70), '9'.repeat(70)), { planDisplay: 'both', boosterDisplay: 'always' })
  assert.equal(hugeBoth.wallet.balance, '主套餐 ≈1.00e+70 USD · 加量包 已用25% ≈1.00e+70 USD')
  assert.ok(hugeBoth.wallet.balance.length <= MAX_BALANCE_LENGTH)
  assert.deepEqual(hugeBoth.windows, [expectedWindow])

  // A lone oversized balance also compacts instead of failing the whole reading.
  assert.equal(
    composeReading({ plan: { ok: true, data: hugePlan }, booster: { skipped: true } }, { planDisplay: 'both', boosterDisplay: 'hidden' }).wallet.balance,
    '主套餐 ≈1.00e+70 USD'
  )
  assert.equal(
    composeReading({ plan: { ok: true, data: hugePlan }, booster: { skipped: true } }, { planDisplay: 'wallet', boosterDisplay: 'hidden' }).wallet.balance,
    '主套餐 ≈1.00e+70 USD'
  )
  // Hidden/official absent with a long *valid exact* plan balance keeps exact with its
  // label when it fits; the 20-digit case fits directly.
  assert.equal(
    composeReading({ plan: { ok: true, data: { currency: 'USD', windows: [{ ...monthly, remaining_amount: '12345678901234567890' }] } }, booster: { skipped: true } }, { planDisplay: 'both', boosterDisplay: 'hidden' }).wallet.balance,
    '主套餐 12345678901234567000.00 USD'
  )
  assert.equal(MISSING, '—')
})
