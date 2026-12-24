import { PluginError } from '@antumi/plugin-sdk'
import { readUsage } from './cli.mjs'
import { composeReading, normalizeSettings } from './reading.mjs'

const fallbackError = 'Ark 套餐查询失败，请检查本机 CLI 登录及网络'

function safeMessage(error) {
  return error instanceof Error && error.message ? error.message : fallbackError
}

export function createQuotas(read = readUsage) {
  return {
    plan: async ({ settings, signal }) => {
      const normalized = normalizeSettings(settings)
      let sources
      try {
        // The single declared quota reads both groups; hiding the booster also stops its query.
        sources = await read({ booster: normalized.boosterDisplay !== 'hidden', signal })
      } catch (error) {
        throw new PluginError(safeMessage(error))
      }
      try {
        return composeReading(sources, normalized)
      } catch (error) {
        throw new PluginError(safeMessage(error))
      }
    }
  }
}
