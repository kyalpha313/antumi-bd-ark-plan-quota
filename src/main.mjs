import { runPlugin } from '@antumi/plugin-sdk'
import manifest from '../manifest.json' with { type: 'json' }
import { readUsage } from './cli.mjs'
import { createQuotas } from './handlers.mjs'

runPlugin({ manifest, quotas: createQuotas(readUsage) })
