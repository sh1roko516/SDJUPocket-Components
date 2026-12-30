import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const service = 'schedule.service@1'
const workspace = 'schedule.workspace@1'
const source = 'schedule.source@1'
const bytes = readFileSync(new URL('../../dist/schedule/schedule.service/main.js', import.meta.url))
const { invoke } = await import('data:text/javascript;base64,' + bytes.toString('base64'))
const math = { id: 'math', name: '数学', day: 1, first: 1, last: 2, teacher: '甲', room: 'A' }
const art = { name: '美术', day: 2, first: 3, last: 4, teacher: '', room: '' }
const original = (week, courses) => ({ term: '春季', start: '2027-02-22', week, weeks: 18, courses })
const view = (week = 1) => ({ op: 'week', week })
const rules = { op: 'rules', week: 1 }
const calendar = { op: 'calendar', week: 1 }
const add = (weeks = [1, 3], course = art) => ({ kind: 'add', weeks, course })
const edit = { kind: 'edit', target: 'math', weeks: [1], course: { ...art, name: '微积分' } }
const hide = { kind: 'hide', target: 'math', weeks: [1] }

function host() {
  const state = {
    revision: 'a'.repeat(64), data: new Map(), calls: [], raw: week => original(week, [math]),
  }
  state.ask = async (request, action = 'none', capability = workspace) => {
    const payload = JSON.stringify(request)
    assert.ok(Buffer.byteLength(payload) <= 2048)
    const pending = new Map(state.data)
    let count = 0
    const result = await invoke({ kind: 'call', settings: { merge: 'true' }, capability, payload }, text => {
      assert.ok(++count <= 32)
      const { op, key, value, capability, payload } = JSON.parse(text)
      if (action === 'trial') assert.ok(['activation', 'call', 'sources'].includes(op))
      const ok = value => JSON.stringify({ ok: true, value })
      if (op === 'activation') return ok(action)
      if (op === 'get') return ok(pending.get(key) ?? null)
      if (op === 'set') {
        assert.ok(Buffer.byteLength(value) <= 2048)
        pending.set(key, value)
        assert.ok(pending.size <= 16)
        return ok(null)
      }
      assert.equal(capability, source)
      if (op === 'sourceRevision') return ok(state.revision)
      if (op === 'sources') return ok(JSON.stringify([state.revision]))
      assert.equal(op, 'call')
      const { week } = JSON.parse(payload)
      state.calls.push(week)
      return ok(JSON.stringify(state.raw(week)))
    })
    assert.ok(Buffer.byteLength(result) <= 4096)
    state.data = pending
    return JSON.parse(result)
  }
  state.save = async (rule, action = 'submit') => {
    const { version } = await state.ask(rules)
    assert.deepEqual(await state.ask({ op: 'save', week: 1, version, rule }, action), { op: 'saved' })
  }
  state.change = async (op, id) => {
    const { version } = await state.ask(rules)
    assert.deepEqual(await state.ask({ op, id, week: 1, version }, 'button'), { op: 'saved' })
  }
  return state
}

test('独立权限区分工作区和只读服务，试读不接触缓存或规则', async () => {
  const app = host()
  await app.save(hide, 'button')
  assert.deepEqual(await app.ask({ week: 1 }, 'none', service), original(1, []))
  assert.deepEqual(await app.ask({ week: 1 }, 'trial', service), original(1, [math]))
  assert.deepEqual(await app.ask(view(), 'trial'), {
    op: 'week', data: original(1, [math]), version: 'trial', cache: false, custom: {},
  })
  assert.equal((await app.ask(rules, 'trial')).op, 'error')
  await assert.rejects(app.ask(view(), 'button', service), TypeError)
  await assert.rejects(app.ask({ week: 1 }), TypeError)
})

test('按周试读缓存、刷新、无课与未读周，日历跟随规则', async () => {
  const app = host()
  app.raw = week => original(week, week === 1 ? [math] : [])
  assert.equal((await app.ask(view())).cache, false)
  assert.equal((await app.ask(view())).cache, true)
  await app.ask(view(2))
  assert.deepEqual((await app.ask(calendar)).counts.slice(0, 3), [[1, 0, 0, 0, 0, 0, 0], Array(7).fill(0), null])
  await app.save(add())
  assert.deepEqual((await app.ask(calendar)).counts[0], [1, 1, 0, 0, 0, 0, 0])
  assert.deepEqual(app.calls, [1, 2])
  app.raw = week => original(week, [])
  assert.equal((await app.ask(view())).data.courses.length, 2)
  assert.equal((await app.ask({ ...view(), refresh: true })).data.courses.length, 1)
  assert.deepEqual(app.calls, [1, 2, 1])
  assert.equal((await app.ask(view(2))).data.courses.length, 0)
  assert.equal((await app.ask(view(3))).data.courses.length, 1)
})

test('同名同节的不同教室、教师可以单独编辑隐藏，整门按原课程名，自定义课独立', async () => {
  const app = host()
  const other = { ...math, id: 'other', teacher: '乙' }
  const elsewhere = { ...math, id: 'there', room: 'B' }
  app.raw = week => original(week, [math, other, elsewhere])
  await app.save(edit)
  await app.save(add([1], { ...art, name: math.name }))
  assert.deepEqual((await app.ask(view())).data.courses.map(c => c.name), ['微积分', '数学', '数学', '数学'])
  await app.save(hide, 'button')
  const hidden = await app.ask(view())
  assert.deepEqual(hidden.data.courses.slice(0, 2), [other, elsewhere])
  assert.equal(hidden.data.courses.length, 3)
  await app.save({ ...hide, kind: 'hideAll', weeks: [] }, 'button')
  const all = await app.ask(view())
  assert.equal(all.data.courses.length, 1)
  const id = all.custom[all.data.courses[0].id]
  await app.save({ ...add([1, 2]), id })
  assert.equal((await app.ask(view(2))).data.courses[0].name, '美术')
  await app.change('delete', id)
  assert.equal((await app.ask(view())).data.courses.length, 0)
  for (const rule of (await app.ask(rules)).rules) await app.change('toggle', rule.id)
  assert.deepEqual((await app.ask(view())).data, original(1, [math, other, elsewhere]))
})

test('旧页面、自动调用、错误操作类型均不可提交，来源变化不能串缓存，规则按学期保留', async () => {
  const app = host()
  const { version } = await app.ask(view())
  const request = { op: 'save', week: 1, version, rule: add() }
  for (const action of ['none', 'button', 'trial']) assert.equal((await app.ask(request, action)).op, 'error')
  assert.equal((await app.ask({ ...request, rule: hide }, 'submit')).op, 'error')
  await app.save(edit)
  assert.equal((await app.ask(request, 'submit')).op, 'error')
  app.revision = 'b'.repeat(64)
  app.raw = week => original(week, [{ ...math, id: 'm1' }])
  const swapped = await app.ask(view())
  assert.equal(swapped.cache, false)
  assert.equal(swapped.data.courses[0].name, '微积分')
  assert.equal(swapped.data.courses[0].id, 'm1')
  app.raw = week => ({ ...original(week, [math]), start: '2027-08-30', term: '秋季' })
  assert.deepEqual((await app.ask({ ...view(), refresh: true })).data.courses, [math])
  assert.equal((await app.ask(rules)).rules.length, 0)
  app.raw = week => original(week, [math])
  assert.equal((await app.ask({ ...view(), refresh: true })).data.courses[0].name, '微积分')
})

test('后读的周超容量仍能逐步停用、删除自定义课，已知周超量在写入前拦截', async () => {
  const app = host()
  app.raw = week => original(week, Array.from({ length: week === 1 ? 1 : 20 },
    (_, i) => ({ ...math, id: 'm' + i, room: 'A' + i })))
  await app.save(add([1, 2]))
  await app.save(add([1, 2]))
  assert.equal((await app.ask(view(2))).op, 'error')
  const [first, second] = (await app.ask(rules)).rules
  await app.change('toggle', first.id)
  await app.change('delete', second.id)
  assert.equal((await app.ask(view(2))).data.courses.length, 20)
  const { version } = await app.ask(rules)
  const result = await app.ask({ op: 'save', week: 1, version, rule: add([2]) }, 'submit')
  assert.equal(result.op, 'error')
  assert.equal((await app.ask(rules)).version, version)
})

test('跨分块长中文与表情保真，坏缓存可重读、坏规则不得覆盖', async () => {
  const app = host()
  app.raw = week => original(week, Array.from({ length: 12 },
    (_, i) => ({ ...math, id: 'w' + week + '-' + i, name: '高等数学😀'.repeat(7) + i })))
  for (let week = 1; week <= 9; week++) assert.deepEqual((await app.ask(view(week))).data, app.raw(week))
  assert.equal((await app.ask({ ...calendar, week: 9 })).counts[0], null)
  assert.deepEqual((await app.ask(view(9))).data, app.raw(9))
  app.data.set('cache0', 'broken')
  assert.equal((await app.ask(view())).cache, false)
  app.data.set('rules0', 'broken')
  assert.equal((await app.ask(view())).op, 'error')
  assert.equal(app.data.get('rules0'), 'broken')
})
