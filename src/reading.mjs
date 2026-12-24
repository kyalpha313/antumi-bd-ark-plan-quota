const invalid = 'CLI 返回的套餐额度格式无效'
const tooLong = 'Ark 套餐读数文本超过宿主 60 字符上限'
const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })

export const MISSING = '—'
export const MAX_BALANCE_LENGTH = 60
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

function usdText(value) {
  return usd.format(amount(value)) + ' USD'
}

function usdWallet(value) {
  const balance = usdText(value)
  if (balance.length > MAX_BALANCE_LENGTH) throw new Error(invalid)
  return { balance }
}

// A malformed or oversized booster balance loses only itself: the booster percentage is
// computed independently from total_amount and used_amount.
function boosterBalance(value) {
  if (value === undefined || value === null) return null
  try {
    const text = usdText(value)
    return text.length > MAX_BALANCE_LENGTH ? null : text
  } catch {
    return null
  }
}

// The booster percentage uses the booster's own total_amount and used_amount. A zero
// total, negative value or missing/malformed field leaves it missing rather than 0%.
function boosterPercent(totalValue, usedValue) {
  if (totalValue === undefined || totalValue === null || usedValue === undefined || usedValue === null) return null
  try {
    const total = amount(totalValue)
    const used = amount(usedValue)
    if (total <= 0 || used < 0) return null
    return Math.min(100, used / total * 100)
  } catch {
    return null
  }
}

// The CLI's EmployeeBoosterBalance fields are currency, total_amount, used_amount,
// remaining_amount and package_count. package_count 0 confirms there is no booster,
// while package_count > 0 with remaining_amount "0" is a real zero balance.
export function boosterDetails(data) {
  const invalidDetails = { state: 'invalid', balance: null, usedPercent: null, packageCount: null }
  if (data === null || typeof data !== 'object' || Array.isArray(data) || data.currency !== 'USD') return invalidDetails
  const booster = data.booster
  if (booster === undefined || booster === null) {
    return { state: 'absent', balance: null, usedPercent: null, packageCount: 0 }
  }
  if (typeof booster !== 'object' || Array.isArray(booster)) return invalidDetails
  // currency is omitempty in the CLI type; an omitted currency falls back to the top-level USD.
  if (booster.currency !== undefined && booster.currency !== null && booster.currency !== '' && booster.currency !== 'USD') {
    return invalidDetails
  }
  const packageCount = booster.package_count
  if (typeof packageCount !== 'number' || !Number.isSafeInteger(packageCount) || packageCount < 0) return invalidDetails
  if (packageCount === 0) {
    return { state: 'absent', balance: null, usedPercent: null, packageCount: 0 }
  }
  return {
    state: 'present',
    balance: boosterBalance(booster.remaining_amount),
    usedPercent: boosterPercent(booster.total_amount, booster.used_amount),
    packageCount
  }
}

function parsePlan(data) {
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
  return {
    plan: window.level === 'monthly' ? '月度套餐' : '订阅套餐',
    windows,
    balance: wallet.balance
  }
}

// Returns the booster's text label and whether it carries an actual value (not just a
// placeholder), so a failed plan cannot be replaced by a booster-only dash.
function boosterGroup(outcome, settings) {
  if (settings.boosterDisplay === 'hidden' || outcome?.skipped) return { text: null, usable: false }
  const details = outcome?.ok ? boosterDetails(outcome.data) : { state: 'invalid', balance: null, usedPercent: null }

  // Only confirmed absence hides in auto. A failed or malformed read stays visible as a
  // placeholder, so it is distinct from both a zero balance and a confirmed no-package state.
  if (details.state === 'absent' && settings.boosterDisplay === 'auto') return { text: null, usable: false }
  if (details.state !== 'present') return { text: '加量包 ' + MISSING, usable: false }

  const percent = details.usedPercent === null ? null : `已用${Math.round(details.usedPercent)}%`
  const balance = details.balance
  if (settings.planDisplay === 'windows') {
    return percent
      ? { text: `加量包 ${percent}`, usable: true }
      : { text: '加量包 ' + MISSING, usable: false }
  }
  if (settings.planDisplay === 'wallet') {
    return balance
      ? { text: `加量包 ${balance}`, usable: true }
      : { text: '加量包 ' + MISSING, usable: false }
  }
  if (percent === null && balance === null) return { text: '加量包 ' + MISSING, usable: false }
  return {
    text: `加量包 ${percent ?? MISSING} ${balance ?? MISSING}`,
    usable: percent !== null || balance !== null
  }
}

// Builds the single host quota reading from independently settled plan and booster reads.
// Everything lives in one PlanUsageSegment: the native window carries the main plan's
// percentage and reset, while wallet.balance is one compact labelled text.
export function composeReading(sources, settings = {}) {
  const normalized = normalizeSettings(settings)
  const planOutcome = sources?.plan
  let planPart = null
  let planFailure = null
  if (planOutcome?.ok) {
    try {
      planPart = parsePlan(planOutcome.data)
    } catch (error) {
      planFailure = error
    }
  } else {
    planFailure = planOutcome?.error instanceof Error ? planOutcome.error : new Error(invalid)
  }

  const booster = boosterGroup(sources?.booster, normalized)
  if (!planPart && !booster.usable) throw planFailure ?? new Error(invalid)

  const groups = []
  let windows
  if (planPart) {
    if (normalized.planDisplay !== 'wallet' && planPart.windows.length > 0) windows = planPart.windows
    const showsPlanBalance = normalized.planDisplay !== 'windows' || planPart.windows.length === 0
    if (showsPlanBalance) groups.push(`主套餐 ${planPart.balance}`)
  }
  if (booster.text) groups.push(booster.text)

  const balance = groups.join(' · ')
  if (balance.length > MAX_BALANCE_LENGTH) throw new Error(tooLong)
  if (balance.trim() !== balance) throw new Error(invalid)

  const reading = {}
  if (planPart) reading.plan = planPart.plan
  if (windows) reading.windows = windows
  if (balance) reading.wallet = { balance }
  if (!reading.windows && !reading.wallet) throw planFailure ?? new Error(invalid)
  return reading
}
