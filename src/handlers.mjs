import { PluginError } from '@antumi/plugin-sdk'
import { normalizeSettings, planReading, boosterReading, unavailableBoosterReading } from './reading.mjs'

export function createQuotas(readUsage) {
  return {
    plan: async ({ settings, signal }) => {
      const { planDisplay } = normalizeSettings(settings)
      try {
        return planReading(await readUsage('plan', signal), planDisplay)
      } catch (error) {
        throw new PluginError(error.message)
      }
    },
    booster: async ({ settings, signal }) => {
      const normalized = normalizeSettings(settings)
      // The host still calls a declared quota handler, so stop querying when the user hid it.
      if (normalized.boosterDisplay === 'hidden') return unavailableBoosterReading(normalized)
      try {
        return boosterReading(await readUsage('booster', signal), normalized)
      } catch (error) {
        if (normalized.boosterDisplay === 'always') return unavailableBoosterReading(normalized)
        throw new PluginError(error.message)
      }
    }
  }
}
