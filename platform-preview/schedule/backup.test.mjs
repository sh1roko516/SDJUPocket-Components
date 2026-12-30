import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const bytes = readFileSync(new URL('../../dist/schedule/schedule.service/main.js', import.meta.url))
const { invoke } = await import('data:text/javascript;base64,' + bytes.toString('base64'))
const input = { settings: {}, kind: 'backup', capability: 'local.backup@1', payload: '' }
const spring = '2027-02-22', fall = '2026-09-07'
const course = { name: '插画', day: 3, first: 1, last: 2, room: 'A', teacher: '甲' }
const add = { kind: 'add', id: 'r1', enabled: false, weeks: [1, 2], course }
const hide = {
  kind: 'hide', id: 'r2', enabled: true, weeks: [1], target: '物理', day: 1, first: 1, last: 1,
  targetTeacher: '乙', targetRoom: 'B', targetStartTime: '08:15', targetEndTime: '09:10',
}
const all = { kind: 'editAll', id: 'r3', enabled: true, weeks: [], target: '物理', course }
const document = terms => JSON.stringify({
  total: Object.values(terms).reduce((n, list) => n + list.length, 0), data: { version: 1, terms },
})

function host(terms) {
  const data = new Map([['cache0', 'private cache'], ['rules3', 'stale tail']])
  if (terms) data.set('rules0', '1' + JSON.stringify({ revision: 12, terms }))
  let writes = 0
  async function process(payload = '') {
    const pending = new Map(data)
    const text = await invoke({ ...input, payload }, raw => {
      const { op, key, value } = JSON.parse(raw)
      assert.match(key, /^rules[0-3]$/)
      if (op === 'get') return JSON.stringify({ ok: true, value: pending.get(key) ?? null })
      assert.equal(op, 'set')
      assert.ok(payload && Buffer.byteLength(value) <= 2048)
      pending.set(key, value)
      writes++
      return JSON.stringify({ ok: true, value: null })
    })
    assert.ok(Buffer.byteLength(text) <= 11_000)
    for (const [key, value] of pending) data.set(key, value)
    return JSON.parse(text)
  }
  return { process, data, writes: () => writes }
}

test('仅宿主备份入口能调用，空记录不带出私有快照或废弃分段', async () => {
  for (const change of [{ kind: 'call' }, { kind: 'trial' }, { kind: 'run' }, { capability: 'schedule.service@1' }]) {
    await assert.rejects(invoke({ ...input, ...change }, assert.fail), { code: 'unsupported_service' })
  }
  const app = host()
  assert.deepEqual(await app.process(), JSON.parse(document({})))
  assert.equal(app.writes(), 0)
})

test('跨学期恢复自定义、非标时段和整课规则，重复导入不写入', async () => {
  const terms = { [spring]: [all, hide, add], [fall]: [add] }
  const source = host(terms)
  const backup = await source.process()
  assert.deepEqual(backup, JSON.parse(document(terms)))
  const restored = host()
  assert.deepEqual(await restored.process(JSON.stringify(backup)), { total: 4, added: 4, skipped: 0 })
  const after = await restored.process()
  assert.deepEqual(after.data.terms[spring].map(({ id, ...rest }) => rest), terms[spring].map(({ id, ...rest }) => rest))
  assert.equal(after.data.terms[fall][0].enabled, false)
  const writes = restored.writes()
  assert.deepEqual(await restored.process(JSON.stringify(backup)), { total: 4, added: 0, skipped: 4 })
  assert.equal(restored.writes(), writes)
})

test('同一标识的不同规则可恢复，本地停用和已覆盖周次优先，其他周仍可导入', async () => {
  const existing = { ...add, weeks: [3, 1] }
  const app = host({ [spring]: [existing, hide] })
  const incoming = document({ [spring]: [
    { ...add, enabled: true, weeks: [1, 2, 3] },
    { ...hide, kind: 'edit', course },
    { ...all, id: 'r7', target: '数学' },
  ] })
  assert.deepEqual(await app.process(incoming), { total: 3, added: 2, skipped: 1 })
  const list = (await app.process()).data.terms[spring]
  assert.deepEqual(list.slice(0, 2), [existing, hide])
  assert.deepEqual(list[2].weeks, [2])
  assert.equal(list[3].target, '数学')
  assert.equal(new Set(list.map(item => item.id)).size, 4)
  assert.deepEqual(await app.process(incoming), { total: 3, added: 0, skipped: 3 })
})

test('空白学期保留文件内同名同时段的不同规则，仅跳过内容完全相同的副本', async () => {
  const enabled = { ...add, id: 'r2', enabled: true }
  const moved = { ...enabled, id: 'r3', course: { ...course, room: '乙' } }
  const duplicate = { ...moved, id: 'r4', course: { room: '乙', ...moved.course } }
  const backup = await host({ [spring]: [add, enabled, moved, duplicate] }).process()
  const app = host()
  const payload = JSON.stringify(backup)
  assert.deepEqual(await app.process(payload), { total: 4, added: 3, skipped: 1 })
  const after = await app.process()
  assert.deepEqual(after.data.terms[spring].map(rule => [rule.enabled, rule.course.room]),
    [[false, 'A'], [true, 'A'], [true, '乙']])
  const writes = app.writes()
  assert.deepEqual(await app.process(payload), { total: 4, added: 0, skipped: 4 })
  assert.equal(app.writes(), writes)
  assert.deepEqual(await app.process(), after)
})

test('校验备份结构、总数、日期和内容，任一学期出错都不落盘', async () => {
  const app = host({ [spring]: [add] })
  const good = document({ [fall]: [hide] })
  for (const bad of [
    good.replace('"version":1', '"version":2'), good.replace('"total":1', '"total":2'),
    good.replace('"total":1', '"total":3,"total":1'), good.replace('"data"', '"extra":1,"data"'),
    good.replace(fall, '2026-02-30'), good.replace(fall, '2026-09-08'), good.replace(fall, '__proto__'),
    document({ [spring]: [hide], [fall]: [{ ...add, weeks: [31] }] }),
    document({ [spring]: [{ ...add, token: 'extra' }] }),
    document({ [spring]: [add, add] }), document({ [spring]: [{ ...hide, targetEndTime: '05:00' }] }),
    'x'.repeat(11001), 'null',
  ]) await assert.rejects(app.process(bad))
  assert.equal(app.writes(), 0)
  assert.deepEqual(await app.process(), JSON.parse(document({ [spring]: [add] })))
})

test('规则分段与容量，超出单学期或整个规则本上限时不覆盖原记录', async () => {
  const app = host()
  const many = Array.from({ length: 12 }, (_, n) => ({
    ...add, id: 'r' + n, course: { ...course, name: '书法'.repeat(14) + n },
  }))
  assert.equal((await app.process(document({ [spring]: many, [fall]: many }))).added, 24)
  assert.ok(app.writes() >= 3)
  const before = await app.process()
  assert.equal(before.total, 24)
  const writes = app.writes()
  await assert.rejects(app.process(document({ [spring]: [hide] })))
  await assert.rejects(app.process(document({ '2027-09-06': many, '2028-02-21': many })))
  assert.equal(app.writes(), writes)
  assert.deepEqual(before, await app.process())
})
