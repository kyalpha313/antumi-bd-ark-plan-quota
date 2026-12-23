import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readUsage } from '../src/cli.mjs'

test('desktop PATH fallback, current seat only, fixed arguments, sanitized failures',async t => {
  const home = await mkdtemp(join(tmpdir(),'ark-plugin-test-'))
  t.after(() => rm(home,{ recursive:true,force:true }))
  for (const [key,value] of Object.entries({HOME:home,PATH:home})) {
    const saved = process.env[key]
    process.env[key] = value
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved })
  }
  const bin = join(home,'.local','bin')
  await mkdir(bin,{recursive:true})
  const cli = join(bin,'byted-arkcli')
  const fixture = async body => writeFile(cli,'#!'+process.execPath+'\n'+body,{mode:0o755})
  const read = (mode = 'plan') => readUsage(mode, AbortSignal.timeout(5000))
  const seat = 'private-fixture-seat'
  const result = { seat_id:seat,currency:'USD',windows:[{level:'monthly',quota_amount:'5',used_amount:'3',remaining_amount:'2',duration_seconds:2592000}] }
  const setup = (mode = 'plan') => `const assert=require('node:assert/strict'); const args=process.argv.slice(2);
    if (args[0]==='plans') { assert.deepEqual(args,['plans','get-seat-info','--format','json']); console.log(JSON.stringify({seat_id:${JSON.stringify(seat)}})); process.exit(0) }
    assert.deepEqual(args,['usage','plan','--seat-id',${JSON.stringify(seat)},'--mode',${JSON.stringify(mode)},'--format','json']);
  `
  await fixture(setup()+'console.log('+JSON.stringify(JSON.stringify(result))+')')
  assert.deepEqual(await read(), result)
  const booster = { seat_id:seat, currency:'USD', booster:{currency:'USD',remaining_amount:'2'} }
  await fixture(setup('booster')+'console.log('+JSON.stringify(JSON.stringify(booster))+')')
  assert.deepEqual(await read('booster'), booster)
  await fixture(setup()+'console.error("private-fixture-seat in stderr");process.exit(2)')
  await assert.rejects(read(),{message:'Ark 套餐查询失败，请检查本机 CLI 登录及网络'})
  await fixture(setup()+'console.log('+JSON.stringify(JSON.stringify({...result,seat_id:'different'}))+')')
  await assert.rejects(read(),/席位不一致/)
  await fixture('console.log("{}")')
  await assert.rejects(read(),/无法读取本人的 Ark 席位/)
})
