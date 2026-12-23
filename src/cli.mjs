import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { planReading } from './reading.mjs'

const exec = promisify(execFile)

async function run(args, signal) {
  const name = 'byted-arkcli'
  const { HOME, PATH } = process.env
  const options = { signal, env: { HOME, PATH }, timeout: 10_000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 }
  let output
  try {
    output = await exec(name, args, options)
  } catch (error) {
    if (error.code !== 'ENOENT' || !HOME) throw error
    // The GUI's PATH may omit the CLI's standard per-user installation directory.
    output = await exec(join(HOME, '.local', 'bin', name), args, options)
  }
  return JSON.parse(output.stdout)
}

export async function readPlan(signal) {
  let seat
  try {
    const info = await run(['plans', 'get-seat-info', '--format', 'json'], signal)
    seat = info?.seat_id
    if (typeof seat !== 'string' || !seat.trim()) throw new Error()
  } catch {
    throw new Error('无法读取本人的 Ark 席位，请检查本机 byted-arkcli 安装、登录及网络')
  }
  let data
  try {
    data = await run(['usage', 'plan', '--seat-id', seat, '--format', 'json'], signal)
  } catch {
    throw new Error('Ark 套餐查询失败，请检查本机 CLI 登录及网络')
  }
  if (data?.seat_id !== seat) throw new Error('套餐响应与本次查询的席位不一致')
  return planReading(data)
}
