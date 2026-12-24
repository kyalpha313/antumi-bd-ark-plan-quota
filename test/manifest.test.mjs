import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PluginManifest } from '@antumi/plugin-sdk'
import { createQuotas } from '../src/handlers.mjs'

const root = new URL('../', import.meta.url)
const manifest = PluginManifest.parse(JSON.parse(await readFile(new URL('manifest.json', root), 'utf8')))
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))

// Mirrors pluginSettingValues in Antumi's protocol: saved values win, otherwise the field default.
function valuesFrom(fields, saved) {
  const values = {}
  for (const field of fields) {
    if (field.type === 'secret') continue
    const value = Object.hasOwn(saved, field.key) ? saved[field.key] : field.default
    if (value !== undefined) values[field.key] = value
    else if (field.type === 'boolean') values[field.key] = false
  }
  return values
}

test('manifest declares the booster display select with stable IDs and defaults', () => {
  assert.equal(manifest.version, pkg.version)
  assert.deepEqual(manifest.contributes.quotas.map((quota) => quota.id), ['plan', 'booster'])
  const plan = manifest.contributes.settings.find((field) => field.key === 'planDisplay')
  assert.deepEqual(plan.options.map((option) => [option.value, option.label]), [
    ['both', '百分比和余额'], ['windows', '仅百分比'], ['wallet', '仅余额']
  ])
  const booster = manifest.contributes.settings.find((field) => field.key === 'boosterDisplay')
  assert.equal(booster.type, 'select')
  assert.equal(booster.label, '显示加量包')
  assert.equal(booster.required, false)
  assert.equal(booster.default, 'auto')
  assert.deepEqual(booster.options.map((option) => [option.value, option.label]), [
    ['auto', '存在时显示'], ['always', '永久显示'], ['hidden', '不显示']
  ])
})

test('upgraded settings keep planDisplay and default the new option; saved choices survive restart', () => {
  const fields = manifest.contributes.settings
  assert.deepEqual(valuesFrom(fields, {}), { planDisplay: 'both', boosterDisplay: 'auto' })
  assert.deepEqual(valuesFrom(fields, { planDisplay: 'wallet' }), { planDisplay: 'wallet', boosterDisplay: 'auto' })
  const saved = { planDisplay: 'windows', boosterDisplay: 'always' }
  assert.deepEqual(valuesFrom(fields, saved), saved)
  assert.deepEqual(valuesFrom(fields, { ...saved }), saved)
})

test('the manifest and handler keys agree at runtime', () => {
  const quotas = createQuotas(async () => { throw new Error('not called') })
  const declared = manifest.contributes.quotas.map((quota) => quota.id).sort()
  assert.deepEqual(Object.keys(quotas).sort(), declared)
  const fields = manifest.contributes.settings.map((field) => field.key)
  assert.deepEqual(fields, ['planDisplay', 'boosterDisplay'])
})
