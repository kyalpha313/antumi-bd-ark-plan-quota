const invalid = 'CLI 返回的套餐额度格式无效'
const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })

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

export function boosterReading(data) {
  if (data?.currency !== 'USD' || data.booster?.currency !== 'USD') throw new Error('CLI 未返回有效的 USD 加量包读数')
  return { wallet: usdWallet(data.booster.remaining_amount) }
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
