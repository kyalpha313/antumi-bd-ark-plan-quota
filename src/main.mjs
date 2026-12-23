import { PluginError, runPlugin } from '@antumi/plugin-sdk'
import manifest from '../manifest.json' with { type: 'json' }
import { readPlan } from './cli.mjs'

runPlugin({
  manifest,
  quotas: {
    async plan({ signal }) {
      try {
        return await readPlan(signal)
      } catch (error) {
        throw new PluginError(error.message)
      }
    }
  }
})
