import { PluginError, runPlugin } from '@antumi/plugin-sdk'
import manifest from '../manifest.json' with { type: 'json' }
import { readUsage } from './cli.mjs'
import { planReading, boosterReading } from './reading.mjs'

function reader(mode) {
  return async ({ settings, signal }) => {
    try {
      const data = await readUsage(mode, signal)
      return mode === 'plan' ? planReading(data, settings.planDisplay) : boosterReading(data)
    } catch (error) {
      throw new PluginError(error.message)
    }
  }
}

runPlugin({ manifest, quotas: { plan: reader('plan'), booster: reader('booster') } })
