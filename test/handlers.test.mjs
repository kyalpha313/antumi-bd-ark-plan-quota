import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginError } from '@antumi/plugin-sdk'
import { createQuotas } from '../src/handlers.mjs'
import { CANCELLED_MESSAGE } from '../src/errors.mjs'

const planData = {
  seat_id: 'synthetic-seat', currency: 'USD',
  windows: [{ level: 'monthly', quota_amount: '120', used_amount: '30', remaining_amount: '89.994', duration_seconds: 2592000, reset_time: 1893456000000 }]
}
const expectedWindow = { windowMinutes: 43200, usedPercent: 25, resetsAt: 1893456000000 }
const boosterData = {
  seat_id: 'synthetic-seat', currency: 'USD',
  booster: { currency: 'USD', total_amount: '10', used_amount: '2.5', remaining_amount: '7.5', package_count: 1 }
}
const ok = data => ({ ok: true, data })
const sources = (plan = ok(planData), booster = ok(boosterData)) => ({ plan, booster })
const call = (handler, settings, signal = new AbortController().signal) => handler({ settings, signal })
const quotasWith = (result) => createQuotas(async () => result)
const SEAT_ERROR = '无法读取本人的 Ark 席位，请检查本机 byted-arkcli 安装、登录及网络'
const PLAN_ERROR = 'Ark 套餐查询失败，请检查本机 CLI 登录及网络'

test('the single quota handler exposes only the plan entry and passes booster need plus signal', async () => {
  const calls = []
  const quotas = createQuotas(async (options) => { calls.push(options); return sources() })
  assert.deepEqual(Object.keys(quotas), ['plan'])
  const signal = new AbortController().signal
  await call(quotas.plan, { planDisplay: 'both', boosterDisplay: 'auto' }, signal)
  await call(quotas.plan, { planDisplay: 'both', boosterDisplay: 'hidden' }, signal)
  assert.deepEqual(calls.map(c => c.booster), [true, false])
  assert.equal(calls[0].signal, signal)
})

test('missing or empty old settings use windows and auto while valid saved choices stay', async () => {
  const seen = []
  const quotas = createQuotas(async ({ booster }) => { seen.push(booster); return sources() })
  const defaults = {
    plan: '月度套餐', windows: [expectedWindow],
    wallet: { balance: '加量包 已用25%' }
  }
  assert.deepEqual(await call(quotas.plan, {}), defaults)
  assert.deepEqual(await call(quotas.plan, { planDisplay: '', boosterDisplay: '' }), defaults)
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'wallet' }), {
    plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD · 加量包 7.50 USD' }
  })
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'both', boosterDisplay: 'hidden' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD' }
  })
  assert.deepEqual(seen, [true, true, true, false])
})

test('all three booster display choices work with all three plan display modes', async () => {
  const quotas = quotasWith(sources())
  const expected = {
    auto: {
      both: { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD · 加量包 已用25% 7.50 USD' } },
      windows: { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 已用25%' } },
      wallet: { plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD · 加量包 7.50 USD' } }
    },
    always: {
      both: { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD · 加量包 已用25% 7.50 USD' } },
      windows: { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 已用25%' } },
      wallet: { plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD · 加量包 7.50 USD' } }
    },
    hidden: {
      both: { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD' } },
      windows: { plan: '月度套餐', windows: [expectedWindow] },
      wallet: { plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD' } }
    }
  }
  for (const boosterDisplay of ['auto', 'always', 'hidden']) {
    for (const planDisplay of ['both', 'windows', 'wallet']) {
      const out = await call(quotas.plan, { planDisplay, boosterDisplay })
      assert.deepEqual(out, expected[boosterDisplay][planDisplay], `${boosterDisplay}/${planDisplay}`)
      if (out.wallet) {
        assert.ok(out.wallet.balance.length <= 60)
        assert.equal(out.wallet.balance.trim(), out.wallet.balance)
      }
    }
  }
})

test('confirmed no package omits the booster label in auto and shows only dashes in always', async () => {
  const noPackage = { seat_id: 'synthetic-seat', currency: 'USD', booster: { currency: 'USD', total_amount: null, used_amount: null, remaining_amount: null, package_count: 0 } }
  const quotas = quotasWith(sources(ok(planData), ok(noPackage)))
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    const auto = await call(quotas.plan, { planDisplay, boosterDisplay: 'auto' })
    assert.ok(!JSON.stringify(auto).includes('加量包'))
    assert.ok(!JSON.stringify(auto).includes('—'))
    const always = await call(quotas.plan, { planDisplay, boosterDisplay: 'always' })
    if (planDisplay === 'windows') {
      assert.deepEqual(always, { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 —' } })
    } else if (planDisplay === 'wallet') {
      assert.deepEqual(always, { plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD · 加量包 —' } })
    } else {
      assert.deepEqual(always, { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD · 加量包 —' } })
    }
  }
  const missingBooster = quotasWith(sources(ok(planData), ok({ seat_id: 'synthetic-seat', currency: 'USD', booster: null })))
  assert.deepEqual(await call(missingBooster.plan, { planDisplay: 'both', boosterDisplay: 'auto' }), { plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD' } })
})

test('a real zero booster is shown as zero while missing balances stay dashes', async () => {
  const zero = { seat_id: 'synthetic-seat', currency: 'USD', booster: { currency: 'USD', total_amount: '10', used_amount: '10', remaining_amount: '0', package_count: 1 } }
  const quotas = quotasWith(sources(ok(planData), ok(zero)))
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'both', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD · 加量包 已用100% 0.00 USD' }
  })
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'windows', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 已用100%' }
  })
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'wallet', boosterDisplay: 'auto' }), {
    plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD · 加量包 0.00 USD' }
  })

  const badBalance = { seat_id: 'synthetic-seat', currency: 'USD', booster: { currency: 'USD', total_amount: '10', used_amount: '2.5', remaining_amount: 'oops', package_count: 1 } }
  const partial = quotasWith(sources(ok(planData), ok(badBalance)))
  assert.deepEqual(await call(partial.plan, { planDisplay: 'both', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD · 加量包 已用25% —' }
  })
  assert.deepEqual(await call(partial.plan, { planDisplay: 'windows', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 已用25%' }
  })
  assert.deepEqual(await call(partial.plan, { planDisplay: 'wallet', boosterDisplay: 'auto' }), {
    plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD · 加量包 —' }
  })

  const badPercent = { seat_id: 'synthetic-seat', currency: 'USD', booster: { currency: 'USD', total_amount: null, used_amount: '2.5', remaining_amount: '7.5', package_count: 1 } }
  const noPercent = quotasWith(sources(ok(planData), ok(badPercent)))
  assert.deepEqual(await call(noPercent.plan, { planDisplay: 'both', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD · 加量包 — 7.50 USD' }
  })
  assert.deepEqual(await call(noPercent.plan, { planDisplay: 'windows', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 —' }
  })
  assert.deepEqual(await call(noPercent.plan, { planDisplay: 'wallet', boosterDisplay: 'auto' }), {
    plan: '月度套餐', wallet: { balance: '主套餐 89.99 USD · 加量包 7.50 USD' }
  })

  const empty = { seat_id: 'synthetic-seat', currency: 'USD', booster: { currency: 'USD', total_amount: null, used_amount: null, remaining_amount: null, package_count: 1 } }
  const noFields = quotasWith(sources(ok(planData), ok(empty)))
  for (const planDisplay of ['both', 'windows', 'wallet']) {
    const out = await call(noFields.plan, { planDisplay, boosterDisplay: 'auto' })
    assert.ok(out.wallet.balance.endsWith('加量包 —'), `${planDisplay}: ${out.wallet.balance}`)
    assert.ok(!out.wallet.balance.includes('0.00 USD'))
  }
})

test('missing package_count or malformed booster data never becomes zero or a package', async () => {
  for (const booster of [
    { currency: 'USD', total_amount: '10', used_amount: '2.5', remaining_amount: '7.5' },
    { currency: 'USD', total_amount: '10', used_amount: '2.5', remaining_amount: '7.5', package_count: -1 },
    { currency: 'CNY', total_amount: '10', used_amount: '2.5', remaining_amount: '7.5', package_count: 1 }
  ]) {
    const quotas = quotasWith(sources(ok(planData), ok({ seat_id: 'synthetic-seat', currency: 'USD', booster })))
    assert.deepEqual(await call(quotas.plan, { planDisplay: 'both', boosterDisplay: 'auto' }), {
      plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD · 加量包 —' }
    })
  }
})

test('a booster read failure keeps the valid plan side and shows a dash, never zero', async () => {
  const failure = new Error('Ark 加量包查询失败，请检查本机 CLI 登录及网络')
  const quotas = quotasWith(sources(ok(planData), { ok: false, error: failure }))
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'both', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD · 加量包 —' }
  })
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'windows', boosterDisplay: 'always' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '加量包 —' }
  })
  assert.deepEqual(await call(quotas.plan, { planDisplay: 'both', boosterDisplay: 'hidden' }), {
    plan: '月度套餐', windows: [expectedWindow], wallet: { balance: '主套餐 89.99 USD' }
  })
})

test('a plan read failure keeps a usable booster side and names the missing plan', async () => {
  const planError = new Error(PLAN_ERROR)
  const planFailed = quotasWith(sources({ ok: false, error: planError }, ok(boosterData)))
  assert.deepEqual(await call(planFailed.plan, { planDisplay: 'both', boosterDisplay: 'auto' }), {
    wallet: { balance: '主套餐 — · 加量包 已用25% 7.50 USD' }
  })
  assert.deepEqual(await call(planFailed.plan, { planDisplay: 'windows', boosterDisplay: 'always' }), {
    wallet: { balance: '主套餐 — · 加量包 已用25%' }
  })
  assert.deepEqual(await call(planFailed.plan, { planDisplay: 'wallet', boosterDisplay: 'auto' }), {
    wallet: { balance: '主套餐 — · 加量包 7.50 USD' }
  })
  await assert.rejects(call(planFailed.plan, { planDisplay: 'both', boosterDisplay: 'hidden' }), { name: 'PluginError', message: planError.message })
})

test('auto and hidden reject whole failures while always returns a valid placeholder reading', async () => {
  const planError = new Error(PLAN_ERROR)
  const boosterError = new Error('Ark 加量包查询失败，请检查本机 CLI 登录及网络')
  const noBooster = { seat_id: 'synthetic-seat', currency: 'USD', booster: null }
  const cases = [
    ['no booster', sources({ ok: false, error: planError }, ok(noBooster))],
    ['both failed', sources({ ok: false, error: planError }, { ok: false, error: boosterError })]
  ]
  for (const [label, result] of cases) {
    const quotas = quotasWith(result)
    for (const planDisplay of ['both', 'windows', 'wallet']) {
      await assert.rejects(call(quotas.plan, { planDisplay, boosterDisplay: 'auto' }), { name: 'PluginError', message: planError.message }, `${label}/auto/${planDisplay}`)
      if (label === 'both failed') {
        await assert.rejects(call(quotas.plan, { planDisplay, boosterDisplay: 'hidden' }), { name: 'PluginError', message: planError.message }, `${label}/hidden/${planDisplay}`)
      }
      assert.deepEqual(await call(quotas.plan, { planDisplay, boosterDisplay: 'always' }), {
        wallet: { balance: '主套餐 — · 加量包 —' }
      }, `${label}/always/${planDisplay}`)
    }
  }
})

test('reader-level failures (seat, cancellation, budget) surface as sanitized PluginError or always placeholders', async () => {
  for (const message of [SEAT_ERROR, CANCELLED_MESSAGE]) {
    const quotas = createQuotas(async () => { throw new Error(message) })
    await assert.rejects(call(quotas.plan, {}), { name: 'PluginError', message })
    for (const planDisplay of ['both', 'windows', 'wallet']) {
      if (message === CANCELLED_MESSAGE) {
        await assert.rejects(call(quotas.plan, { planDisplay, boosterDisplay: 'always' }), { name: 'PluginError', message }, `cancelled/${planDisplay}`)
      } else {
        assert.deepEqual(await call(quotas.plan, { planDisplay, boosterDisplay: 'always' }), {
          wallet: { balance: '主套餐 — · 加量包 —' }
        }, `seat/${planDisplay}`)
        await assert.rejects(call(quotas.plan, { planDisplay, boosterDisplay: 'auto' }), { name: 'PluginError', message })
        await assert.rejects(call(quotas.plan, { planDisplay, boosterDisplay: 'hidden' }), { name: 'PluginError', message })
      }
    }
  }
  const unknown = createQuotas(async () => { throw 'private-secret' })
  await assert.rejects(call(unknown.plan, {}), { name: 'PluginError', message: 'Ark 套餐查询失败，请检查本机 CLI 登录及网络' })
  assert.deepEqual(await call(unknown.plan, { boosterDisplay: 'always' }), { wallet: { balance: '主套餐 — · 加量包 —' } })

  // Pre-aborted and mid-read host cancellations abort without calling the reader or returning placeholders.
  const preAborted = new AbortController()
  preAborted.abort()
  let called = false
  const never = createQuotas(async () => { called = true; return sources() })
  await assert.rejects(
    never.plan({ settings: { boosterDisplay: 'always' }, signal: preAborted.signal }),
    { name: 'PluginError', message: CANCELLED_MESSAGE }
  )
  assert.equal(called, false)

  const controller = new AbortController()
  const midRead = createQuotas(async () => { controller.abort(); return sources() })
  await assert.rejects(
    midRead.plan({ settings: { boosterDisplay: 'always' }, signal: controller.signal }),
    { name: 'PluginError', message: CANCELLED_MESSAGE }
  )
})

test('long valid data compacts instead of failing and keeps the native window', async () => {
  const longPlan = { seat_id: 'synthetic-seat', currency: 'USD', windows: [{ ...planData.windows[0], remaining_amount: '12345678901234567890' }] }
  const longBooster = { seat_id: 'synthetic-seat', currency: 'USD', booster: { ...boosterData.booster, remaining_amount: '12345678901234567890' } }
  const overflow = quotasWith(sources(ok(longPlan), ok(longBooster)))
  for (const boosterDisplay of ['auto', 'always']) {
    const out = await call(overflow.plan, { planDisplay: 'both', boosterDisplay })
    assert.equal(out.plan, '月度套餐')
    assert.deepEqual(out.windows, [expectedWindow])
    assert.equal(out.wallet.balance, '主套餐 ≈1.23e+19 USD · 加量包 已用25% 12345678901234567000.00 USD')
    assert.ok(out.wallet.balance.length <= 60)
  }
  // In percentage-only mode no balance is emitted, so the window and booster percent stay exact.
  assert.deepEqual(await call(overflow.plan, { planDisplay: 'windows', boosterDisplay: 'auto' }), {
    plan: '月度套餐', windows: [expectedWindow],
    wallet: { balance: '加量包 已用25%' }
  })

  const hugePlan = { seat_id: 'synthetic-seat', currency: 'USD', windows: [{ ...planData.windows[0], remaining_amount: '9'.repeat(70) }] }
  const hugeBooster = { seat_id: 'synthetic-seat', currency: 'USD', booster: { ...boosterData.booster, remaining_amount: '9'.repeat(70) } }
  const huge = quotasWith(sources(ok(hugePlan), ok(hugeBooster)))
  assert.deepEqual(await call(huge.plan, { planDisplay: 'both', boosterDisplay: 'always' }), {
    plan: '月度套餐', windows: [expectedWindow],
    wallet: { balance: '主套餐 ≈1.00e+70 USD · 加量包 已用25% ≈1.00e+70 USD' }
  })
  assert.deepEqual(await call(huge.plan, { planDisplay: 'windows', boosterDisplay: 'always' }), {
    plan: '月度套餐', windows: [expectedWindow],
    wallet: { balance: '加量包 已用25%' }
  })
})
