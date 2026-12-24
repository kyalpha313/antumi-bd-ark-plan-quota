import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const CLI = 'byted-arkcli'
// The host aborts a quota call at 28s. One seat lookup plus two parallel data reads,
// each bounded at 10s, stay within 20s even in the worst case.
const CALL_TIMEOUT_MS = 10_000

const seatError = '无法读取本人的 Ark 席位，请检查本机 byted-arkcli 安装、登录及网络'
const planError = 'Ark 套餐查询失败，请检查本机 CLI 登录及网络'
const boosterError = 'Ark 加量包查询失败，请检查本机 CLI 登录及网络'
const seatMismatch = 'CLI 响应与本次查询的席位不一致'
const cancelled = 'Ark 套餐查询已取消'

function cancelledError() {
  return new Error(cancelled)
}

async function run(args, signal) {
  const { HOME, PATH } = process.env
  const options = { signal, env: { HOME, PATH }, timeout: CALL_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 }
  let output
  try {
    output = await exec(CLI, args, options)
  } catch (error) {
    if (error.code !== 'ENOENT' || !HOME) throw error
    // The GUI's PATH may omit the CLI's standard per-user installation directory.
    output = await exec(join(HOME, '.local', 'bin', CLI), args, options)
  }
  return JSON.parse(output.stdout)
}

async function readSeat(signal) {
  if (signal?.aborted) throw cancelledError()
  let info
  try {
    info = await run(['plans', 'get-seat-info', '--format', 'json'], signal)
  } catch {
    if (signal?.aborted) throw cancelledError()
    throw new Error(seatError)
  }
  const seat = info?.seat_id
  if (typeof seat !== 'string' || !seat.trim()) throw new Error(seatError)
  return seat
}

async function readMode(mode, seat, signal) {
  if (signal?.aborted) throw cancelledError()
  let data
  try {
    data = await run(['usage', 'plan', '--seat-id', seat, '--mode', mode, '--format', 'json'], signal)
  } catch {
    if (signal?.aborted) throw cancelledError()
    throw new Error(mode === 'plan' ? planError : boosterError)
  }
  if (data?.seat_id !== seat) throw new Error(seatMismatch)
  return data
}

const settle = promise => promise.then(data => ({ ok: true, data }), error => ({ ok: false, error }))

// Reads the current seat once, then plan and booster for that same seat in parallel.
// Each side settles independently so a failure on one side never discards the other.
// `usage plan --mode all` can return both groups in one call, but static inspection of the
// CLI shows either side's error fails that whole command, so the two modes stay separate.
// `booster` is false when the user hid the booster, which skips its CLI call entirely.
export async function readUsage({ booster = true, signal } = {}) {
  const seat = await readSeat(signal)
  if (signal?.aborted) throw cancelledError()
  const [plan, boosterResult] = await Promise.all([
    settle(readMode('plan', seat, signal)),
    booster ? settle(readMode('booster', seat, signal)) : Promise.resolve({ ok: false, skipped: true })
  ])
  if (signal?.aborted) throw cancelledError()
  return { plan, booster: boosterResult }
}
