import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createQuotas } from '../src/handlers.mjs'
import { MISSING } from '../src/reading.mjs'

const planData = {
  seat_id: 'synthetic-seat', currency: 'USD',
  windows: [{ level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '60', duration_seconds: 2592000, reset_time: 1893456000000 }]
}
const boosterData = {
  seat_id: 'synthetic-seat', currency: 'USD',
  booster: { currency: 'USD', remaining_amount: '2.13', quota_amount: '10', used_amount: '2.5' }
}
const call = (handler, settings, signal = new AbortController().signal) => handler({ settings, signal })

test('handlers pass the saved plan display mode and forward the abort signal', async () => {
  const calls = []
  const quotas = createQuotas(async (mode, signal) => { calls.push({ mode, signal }); return planData })
  const signal = new AbortController().signal
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'wallet' }, signal), { plan: '月度套餐', wallet: { balance: '60.00 USD' } })
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'windows' }), { plan: '月度套餐', windows: [{ windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }] })
  assert.equal(calls[0].mode, 'plan')
  assert.equal(calls[0].signal, signal)
})

test('old settings without boosterDisplay behave as the auto default', async () => {
  const quotas = createQuotas(async (mode) => mode === 'plan' ? planData : boosterData)
  assert.deepEqual(await call(quotas.booster, { planDisplay: 'both' }), { wallet: { balance: '2.13 USD' } })
  assert.deepEqual(await call(quotas.booster, {}), { wallet: { balance: '2.13 USD' } })
})

test('hidden stops querying the booster and uses the placeholder', async () => {
  const calls = []
  const quotas = createQuotas(async (mode) => { calls.push(mode); return boosterData })
  assert.deepEqual(await call(quotas.booster, { boosterDisplay: 'hidden' }), { wallet: { balance: MISSING } })
  assert.deepEqual(calls, [])
})

test('always keeps a placeholder when the read fails, while auto reports the failure', async () => {
  const failed = createQuotas(async () => { throw new Error('synthetic CLI failure') })
  assert.deepEqual(await call(failed.booster, { boosterDisplay: 'always' }), { wallet: { balance: MISSING } })
  await assert.rejects(call(failed.booster, { boosterDisplay: 'auto' }), { message: 'synthetic CLI failure' })
})

test('invalid booster data becomes a placeholder in always mode and an error in auto', async () => {
  const invalid = createQuotas(async (mode) => mode === 'plan' ? planData : { seat_id: 'synthetic-seat', currency: 'CNY' })
  assert.deepEqual(await call(invalid.booster, { boosterDisplay: 'always' }), { wallet: { balance: MISSING } })
  await assert.rejects(call(invalid.booster, { boosterDisplay: 'auto' }), /USD 加量包/)
})

test('plan and booster failures stay isolated from each other', async () => {
  const boosterFails = createQuotas(async (mode) => { if (mode === 'booster') throw new Error('synthetic booster failure'); return planData })
  assert.deepEqual(await call(boosterFails.plan, { planDisplay: 'wallet' }), { plan: '月度套餐', wallet: { balance: '60.00 USD' } })
  await assert.rejects(call(boosterFails.booster, { boosterDisplay: 'auto' }), { message: 'synthetic booster failure' })

  const planFails = createQuotas(async (mode) => { if (mode === 'plan') throw new Error('synthetic plan failure'); return boosterData })
  await assert.rejects(call(planFails.plan, { planDisplay: 'wallet' }), { message: 'synthetic plan failure' })
  assert.deepEqual(await call(planFails.booster, { boosterDisplay: 'auto' }), { wallet: { balance: '2.13 USD' } })
})

test('percentage-only plan mode never leaks a booster balance into the current host wallet slot', async () => {
  const quotas = createQuotas(async (mode) => mode === 'plan' ? planData : boosterData)
  assert.deepEqual(await call(quotas.booster, { planDisplay: 'windows', boosterDisplay: 'auto' }), { wallet: { balance: MISSING } })
  assert.deepEqual(await call(quotas.booster, { planDisplay: 'windows', boosterDisplay: 'always' }), { wallet: { balance: MISSING } })
  assert.deepEqual(await call(quotas.booster, { planDisplay: 'wallet', boosterDisplay: 'always' }), { wallet: { balance: '2.13 USD' } })
  assert.deepEqual(await call(quotas.booster, { planDisplay: 'both', boosterDisplay: 'always' }), { wallet: { balance: '2.13 USD' } })
})

test('real zero booster stays zero in every visible mode', async () => {
  const quotas = createQuotas(async () => ({ seat_id: 'synthetic-seat', currency: 'USD', booster: { currency: 'USD', remaining_amount: '0' } }))
  for (const boosterDisplay of ['auto', 'always', 'hidden']) {
    for (const planDisplay of ['both', 'windows', 'wallet']) {
      const out = await call(quotas.booster, { planDisplay, boosterDisplay })
      if (boosterDisplay === 'hidden' || planDisplay === 'windows') assert.equal(out.wallet.balance, MISSING)
      else assert.equal(out.wallet.balance, '0.00 USD')
    }
  }
})
