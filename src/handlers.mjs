import { PluginError } from '@antumi/plugin-sdk'
import { readUsage } from './cli.mjs'
import { CANCELLED_MESSAGE, isCancelled } from './errors.mjs'
import { composeReading, normalizeSettings, unavailableReading } from './reading.mjs'

const fallbackError = 'Ark 套餐查询失败，请检查本机 CLI 登录及网络'

function safeMessage(error) {
  return error instanceof Error && error.message ? error.message : fallbackError
}

export function createQuotas(read = readUsage) {
  return {
    plan: async ({ settings, signal }) => {
      const normalized = normalizeSettings(settings)
      if (signal?.aborted) throw new PluginError(CANCELLED_MESSAGE)
      let sources
      try {
        // The single declared quota reads both groups; hiding the booster also stops its query.
        sources = await read({ booster: normalized.boosterDisplay !== 'hidden', signal })
      } catch (error) {
        // Host/user cancellation always aborts. "Always" turns other whole-read failures
        // (for example a shared seat lookup failure) into a valid placeholder reading;
        // "auto" and "hidden" let the host mark the failure and keep the last good value.
        if (isCancelled(error, signal)) throw new PluginError(CANCELLED_MESSAGE)
        if (normalized.boosterDisplay === 'always') return unavailableReading()
        throw new PluginError(safeMessage(error))
      }
      if (signal?.aborted) throw new PluginError(CANCELLED_MESSAGE)
      try {
        return composeReading(sources, normalized)
      } catch (error) {
        throw new PluginError(safeMessage(error))
      }
    }
  }
}
