import { isCancelled } from './errors.mjs'

const invalid = 'CLI 返回的套餐额度格式无效'
const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })

export const MISSING = '—'
export const MAX_BALANCE_LENGTH = 60
export const PLAN_DISPLAYS = ['both', 'windows', 'wallet']
export const BOOSTER_DISPLAYS = ['auto', 'always', 'hidden']
const PLAN_MISSING = `主套餐 ${MISSING}`
const BOOSTER_MISSING = `加量包 ${MISSING}`

// Both manifest selects are required and offer no empty option. Older or direct callers
// may omit a key, and the host can still pass a historical empty or unknown saved string;
// only a valid option value is kept, otherwise fall back to the manifest defaults.
export function normalizeSettings(settings = {}) {
  const source = settings && typeof settings === 'object' ? settings : {}
  return {
    planDisplay: PLAN_DISPLAYS.includes(source.planDisplay) ? source.planDisplay : 'windows',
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

// Normal USD keeps two decimals without grouping. When a valid value cannot fit the host
// cap, the compact form uses scientific notation with three significant digits and a
// leading ≈ so the approximation is explicit and defined.
function money(value) {
  const n = amount(value)
  return {
    exact: usd.format(n) + ' USD',
    compact: `≈${n.toExponential(2)} USD`
  }
}

function boosterMoney(value) {
  if (value === undefined || value === null) return null
  try {
    return money(value)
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
    balance: boosterMoney(booster.remaining_amount),
    usedPercent: boosterPercent(booster.total_amount, booster.used_amount),
    packageCount
  }
}

// Parses the main plan independently per displayed field: an oversized or malformed
// balance becomes a missing-field placeholder instead of discarding a valid native window,
// and percentage-only mode never validates an unshown balance.
function parsePlan(data, planDisplay) {
  if (data?.currency !== 'USD' || !Array.isArray(data.windows)) throw new Error(invalid)
  // For this plan, monthly and subscribe_window can describe the very same dollars.
  const window = data.windows.find(w => w?.level === 'monthly') ?? data.windows.find(w => w?.level === 'subscribe_window')
  if (!window) throw new Error('CLI 未返回月度或订阅窗口')
  const plan = window.level === 'monthly' ? '月度套餐' : '订阅套餐'
  let balance = null
  try {
    balance = money(window.remaining_amount)
  } catch {
    balance = null
  }
  if (planDisplay === 'wallet') {
    return { plan, windows: [], balance, usable: balance !== null }
  }

  const limit = amount(window.quota_amount)
  const used = amount(window.used_amount)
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
    plan,
    windows,
    balance,
    usable: windows.length > 0 || balance !== null
  }
}

// Returns the booster group descriptor and whether it carries an actual displayed value
// (not just a placeholder), so a failed plan cannot be replaced by a booster-only dash.
function boosterGroup(outcome, settings) {
  if (settings.boosterDisplay === 'hidden' || outcome?.skipped) {
    return { visible: false, usable: false, group: null }
  }
  const details = outcome?.ok ? boosterDetails(outcome.data) : { state: 'invalid', balance: null, usedPercent: null }

  // Only confirmed absence hides in auto. A failed or malformed read stays visible as a
  // placeholder, so it is distinct from both a zero balance and a confirmed no-package state.
  if (details.state === 'absent' && settings.boosterDisplay === 'auto') {
    return { visible: false, usable: false, group: null }
  }
  if (details.state !== 'present') {
    return { visible: true, usable: false, group: { type: 'fixed', text: BOOSTER_MISSING } }
  }

  const percent = details.usedPercent === null ? null : `已用${Math.round(details.usedPercent)}%`
  const balance = details.balance
  if (settings.planDisplay === 'windows') {
    return percent
      ? { visible: true, usable: true, group: { type: 'booster', mode: 'windows', percent, money: null } }
      : { visible: true, usable: false, group: { type: 'fixed', text: BOOSTER_MISSING } }
  }
  if (settings.planDisplay === 'wallet') {
    return balance
      ? { visible: true, usable: true, group: { type: 'booster', mode: 'wallet', percent: null, money: balance } }
      : { visible: true, usable: false, group: { type: 'fixed', text: BOOSTER_MISSING } }
  }
  if (percent === null && balance === null) {
    return { visible: true, usable: false, group: { type: 'fixed', text: BOOSTER_MISSING } }
  }
  return {
    visible: true,
    usable: percent !== null || balance !== null,
    group: { type: 'booster', mode: 'both', percent, money: balance }
  }
}

function groupHasMoney(group) {
  if (group.type === 'plan') return Boolean(group.money)
  if (group.type === 'booster') return (group.mode === 'wallet' || group.mode === 'both') && Boolean(group.money)
  return false
}

function moneyText(value, mode) {
  if (!value) return MISSING
  if (mode === 'compact') return value.compact
  if (mode === 'missing') return MISSING
  return value.exact
}

function renderGroup(group, mode, omitLabel) {
  if (group.type === 'fixed') return group.text
  if (group.type === 'plan') {
    const text = moneyText(group.money, mode)
    return omitLabel ? text : `主套餐 ${text}`
  }
  if (group.mode === 'windows') return group.percent ? `加量包 ${group.percent}` : BOOSTER_MISSING
  if (group.mode === 'wallet') return `加量包 ${moneyText(group.money, mode)}`
  if (!group.percent && !group.money) return BOOSTER_MISSING
  return `加量包 ${group.percent ?? MISSING} ${moneyText(group.money, mode)}`
}

function renderGroups(groups, modes, omitPlanLabel = false) {
  return groups.map((group, index) => renderGroup(group, modes[index], omitPlanLabel && index === 0 && group.type === 'plan')).join(' · ')
}

// Fits the single wallet text into the host's 60 character limit without letting a long
// balance erase a valid native window or the other side's reading:
// 1. keep exact amounts when they fit;
// 2. a lone plan balance may omit its label to preserve an exact standalone value;
// 3. compact the longest balances one at a time into marked scientific notation;
// 4. if anything still overflows, replace the balance fields with the missing placeholder.
function fitBalance(groups) {
  const modes = groups.map(() => 'exact')
  let text = renderGroups(groups, modes)
  if (text.length <= MAX_BALANCE_LENGTH) return text
  if (groups.length === 1 && groups[0].type === 'plan' && groups[0].money) {
    const bare = renderGroups(groups, modes, true)
    if (bare.length <= MAX_BALANCE_LENGTH) return bare
  }
  const flexible = groups
    .map((group, index) => ({ group, index }))
    .filter(({ group }) => groupHasMoney(group))
    .sort((a, b) => b.group.money.exact.length - a.group.money.exact.length || a.index - b.index)
  for (const { index } of flexible) {
    modes[index] = 'compact'
    text = renderGroups(groups, modes)
    if (text.length <= MAX_BALANCE_LENGTH) return text
  }
  for (const { index } of flexible) {
    modes[index] = 'missing'
    text = renderGroups(groups, modes)
    if (text.length <= MAX_BALANCE_LENGTH) return text
  }
  return text
}

// The host accepts an error-free reading of just a wallet. "Always" uses this when the
// seat lookup fails or neither side has a usable reading, so the host replaces any old
// value with explicit placeholders; there is no protocol field to attach a native error
// flag to this successful placeholder reading.
export function unavailableReading() {
  return { wallet: { balance: `${PLAN_MISSING} · ${BOOSTER_MISSING}` } }
}

// Builds the single host quota reading from independently settled plan and booster reads.
// Everything lives in one PlanUsageSegment: the native window carries the main plan's
// percentage and reset, while wallet.balance is one compact labelled text.
export function composeReading(sources, settings = {}) {
  const normalized = normalizeSettings(settings)
  const planOutcome = sources?.plan
  const boosterOutcome = sources?.booster
  if (isCancelled(planOutcome?.error)) throw planOutcome.error
  if (isCancelled(boosterOutcome?.error)) throw boosterOutcome.error

  let planPart = null
  let planFailure = null
  if (planOutcome?.ok) {
    try {
      const parsed = parsePlan(planOutcome.data, normalized.planDisplay)
      if (parsed.usable) planPart = parsed
      else planFailure = new Error(invalid)
    } catch (error) {
      planFailure = error
    }
  } else {
    planFailure = planOutcome?.error instanceof Error ? planOutcome.error : new Error(invalid)
  }

  const booster = boosterGroup(boosterOutcome, normalized)
  if (!planPart && !booster.usable) {
    if (normalized.boosterDisplay === 'always') return unavailableReading()
    throw planFailure ?? new Error(invalid)
  }

  const groups = []
  let windows
  if (planPart) {
    if (normalized.planDisplay !== 'wallet' && planPart.windows.length > 0) windows = planPart.windows
    const showsPlanBalance = normalized.planDisplay !== 'windows' || planPart.windows.length === 0
    if (showsPlanBalance) groups.push({ type: 'plan', money: planPart.balance })
  } else if (booster.visible) {
    // A failed plan keeps the usable booster side and names the missing plan compactly.
    groups.push({ type: 'fixed', text: PLAN_MISSING })
  }
  if (booster.group) groups.push(booster.group)

  const reading = {}
  if (planPart) reading.plan = planPart.plan
  if (windows) reading.windows = windows
  if (groups.length > 0) {
    const balance = fitBalance(groups)
    if (balance.trim() !== balance) throw new Error(invalid)
    reading.wallet = { balance }
  }
  if (!reading.windows && !reading.wallet) throw planFailure ?? new Error(invalid)
  return reading
}
