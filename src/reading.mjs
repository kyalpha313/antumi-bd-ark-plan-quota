const invalid = 'CLI 返回的套餐额度格式无效'
const invalidBooster = 'CLI 未返回有效的 USD 加量包读数'
const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })

export const MISSING = '—'
export const PLAN_DISPLAYS = ['both', 'windows', 'wallet']
export const BOOSTER_DISPLAYS = ['auto', 'always', 'hidden']

// Antumi passes only saved values that fit the manifest; older saved settings have no
// boosterDisplay, and direct callers may omit both keys. Match the manifest defaults.
export function normalizeSettings(settings = {}) {
  const source = settings && typeof settings === 'object' ? settings : {}
  return {
    planDisplay: PLAN_DISPLAYS.includes(source.planDisplay) ? source.planDisplay : 'both',
    boosterDisplay: BOOSTER_DISPLAYS.includes(source.boosterDisplay) ? source.boosterDisplay : 'auto'
  }
}

function amount(value) {
  if (typeof value === 'string' && !/^-?\d+(?:\.\d+)?$/.test(value)) throw new Error(invalid)
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error(invalid)
  const n = Number(value)
  if (!Number.isFinite(n)) throw new Error(invalid)
  return n
}

function usdWallet(value) {
  const balance = usd.format(amount(value)) + ' USD'
  if (balance.length > 60) throw new Error(invalid)
  return { balance }
}

function moneyField(value) {
  if (value === undefined || value === null) return { kind: 'missing' }
  try {
    const number = amount(value)
    const text = usd.format(number) + ' USD'
    if (text.length > 60) return { kind: 'invalid' }
    return { kind: 'value', number, text }
  } catch {
    return { kind: 'invalid' }
  }
}

// The booster percentage comes only from the booster's own quota fields. Missing, malformed
// or unusable fields leave the percentage missing rather than turning it into 0%.
function boosterPercent(booster) {
  const { quota_amount: quota, used_amount: used } = booster
  if (quota === undefined || quota === null || used === undefined || used === null) return null
  try {
    const limit = amount(quota)
    const spent = amount(used)
    if (limit <= 0 || spent < 0) return null
    return Math.min(100, spent / limit * 100)
  } catch {
    return null
  }
}

// Distinguishes a missing booster, a present booster with missing fields and invalid data.
// A reported zero stays a present value; it never substitutes for missing data.
export function boosterDetails(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data) || data.currency !== 'USD') {
    return { state: 'invalid', balance: null, usedPercent: null }
  }
  const booster = data.booster
  if (booster === undefined || booster === null) {
    return { state: 'absent', balance: null, usedPercent: null }
  }
  if (typeof booster !== 'object' || Array.isArray(booster) || booster.currency !== 'USD') {
    return { state: 'invalid', balance: null, usedPercent: null }
  }
  const money = moneyField(booster.remaining_amount)
  if (money.kind === 'invalid') return { state: 'invalid', balance: null, usedPercent: null }
  const usedPercent = boosterPercent(booster)
  if (money.kind === 'missing') return { state: 'partial', balance: null, usedPercent }
  return { state: 'present', balance: money.text, usedPercent }
}

const dashFields = (planDisplay) => ({
  percent: planDisplay === 'wallet' ? null : MISSING,
  balance: planDisplay === 'windows' ? null : MISSING
})

// What the booster should show under the requested settings, independent of the current
// host's render fields:
// - auto: hidden without a booster; present when the booster exists or its read failed.
// - always: always present; missing values are '—'.
// - hidden: never present.
// planDisplay controls which fields appear; missing ones are '—', never 0.
export function boosterView(data, settings = {}, { failed = false } = {}) {
  const { planDisplay, boosterDisplay } = normalizeSettings(settings)
  const omitted = {
    show: false, state: 'hidden', usedPercent: null, balance: null, fields: { percent: null, balance: null }
  }
  if (boosterDisplay === 'hidden') return omitted
  if (failed) {
    return { show: true, state: 'error', usedPercent: null, balance: null, fields: dashFields(planDisplay) }
  }
  const details = boosterDetails(data)
  if (details.state === 'absent' && boosterDisplay === 'auto') return omitted
  if (details.state === 'absent') {
    return { show: true, state: 'absent', usedPercent: null, balance: null, fields: dashFields(planDisplay) }
  }
  if (details.state === 'invalid') {
    return { show: true, state: 'invalid', usedPercent: null, balance: null, fields: dashFields(planDisplay) }
  }
  const showsPercent = planDisplay !== 'wallet'
  const showsBalance = planDisplay !== 'windows'
  return {
    show: true,
    state: details.state,
    usedPercent: details.usedPercent,
    balance: details.balance,
    fields: {
      percent: showsPercent ? (details.usedPercent === null ? MISSING : `${Math.round(details.usedPercent)}%`) : null,
      balance: showsBalance ? details.balance ?? MISSING : null
    }
  }
}

// The installed Antumi quota schema has one wallet per declared quota and no percentage-only
// field for a balance-only quota. It also cannot withdraw a declared quota dynamically.
// Return a valid placeholder instead of fabricating a window or leaking a balance in
// percentage-only mode; the caller and README explain the host limitation.
function hostBoosterReading(view) {
  const balance = view.show ? view.fields.balance : null
  return { wallet: { balance: balance ?? MISSING } }
}

export function unavailableBoosterReading(settings = {}) {
  return hostBoosterReading(boosterView(null, settings, { failed: true }))
}

export function boosterReading(data, settings = {}) {
  const { boosterDisplay } = normalizeSettings(settings)
  if (boosterDisplay === 'hidden') return { wallet: { balance: MISSING } }
  const details = boosterDetails(data)
  if (details.state === 'invalid') throw new Error(invalidBooster)
  return hostBoosterReading(boosterView(data, settings))
}

export function planReading(data, display = 'both') {
  if (data?.currency !== 'USD' || !Array.isArray(data.windows)) throw new Error(invalid)
  // For this plan, monthly and subscribe_window can describe the very same dollars.
  const window = data.windows.find(w => w?.level === 'monthly') ?? data.windows.find(w => w?.level === 'subscribe_window')
  if (!window) throw new Error('CLI 未返回月度或订阅窗口')

  const limit = amount(window.quota_amount)
  const used = amount(window.used_amount)
  const wallet = usdWallet(window.remaining_amount)
  if (used < 0 || limit < 0) throw new Error(invalid)
  const windows = []
  if (limit > 0) {
    const minutes = window.duration_seconds / 60
    if (!Number.isSafeInteger(window.duration_seconds) || !Number.isSafeInteger(minutes) || minutes <= 0) throw new Error(invalid)
    const resetsAt = window.reset_time ?? null
    if (resetsAt !== null && (!Number.isSafeInteger(resetsAt) || resetsAt < 946684800000 || resetsAt > 253402300799999)) throw new Error(invalid)
    windows.push({ windowMinutes: minutes, usedPercent: Math.min(100, used / limit * 100), resetsAt })
  }

  const plan = window.level === 'monthly' ? '月度套餐' : '订阅套餐'
  if (display === 'wallet' || !windows.length) return { plan, wallet }
  if (display === 'windows') return { plan, windows }
  return { plan, windows, wallet }
}
