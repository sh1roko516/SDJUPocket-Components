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
    revision: 'a'.repeat(64), data: new Map(), calls: [], merge: 'true', raw: week => original(week, [math]),
  }
  state.ask = async (request, action = 'none', capability = workspace) => {
    const payload = JSON.stringify(request)
    assert.ok(Buffer.byteLength(payload) <= 2048)
    const pending = new Map(state.data)
    let count = 0
    const result = await invoke({ kind: 'call', settings: { merge: state.merge }, capability, payload }, text => {
      assert.ok(++count <= 32)
      const { op, key, value, capability, payload, cacheOnly } = JSON.parse(text)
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
      const query = JSON.parse(payload)
      state.calls.push(query.week)
      if (cacheOnly !== undefined) {
        assert.equal(cacheOnly, '1')
        assert.equal(query.refresh, undefined)
        if (state.cacheError) return JSON.stringify({ ok: false, error: state.cacheError })
      }
      return ok(JSON.stringify(state.raw(query.week, query)))
    })
    assert.ok(Buffer.byteLength(result) <= 12288)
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
  app.raw = week => original(week, Array.from({ length: week === 1 ? 1 : 35 },
    (_, i) => ({ ...math, id: 'm' + i, room: 'A' + i })))
  await app.save(add([1, 2]))
  await app.save(add([1, 2]))
  assert.equal((await app.ask(view(2))).op, 'error')
  const [first, second] = (await app.ask(rules)).rules
  await app.change('toggle', first.id)
  await app.change('delete', second.id)
  assert.equal((await app.ask(view(2))).data.courses.length, 35)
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

test('学校来源的整学期统计与本地规则一致，切换成功才改变默认学期，刷新沿用选中学期', async () => {
  const app = host()
  const terms = ['2026-2027学年第2学期', '2026-2027学年第1学期']
  const [spring, autumn] = terms
  const calls = []
  app.raw = (week, query) => {
    const term = query.term ?? autumn
    calls.push(query)
    const counts = Array(18).fill([1, 0, 0, 0, 0, 0, 0])
    return {
      ...original(week, [math]), term, terms, counts,
      start: term === spring ? '2027-02-22' : '2026-09-14',
    }
  }
  const first = await app.ask(view())
  assert.equal(first.data.term, autumn)
  assert.deepEqual(first.data.terms, terms)
  assert.equal(first.data.counts, undefined)
  assert.deepEqual(calls, [{ week: 1 }])
  await app.save(add())
  const before = await app.ask(calendar)
  assert.deepEqual(before.counts[0], [1, 1, 0, 0, 0, 0, 0])
  assert.deepEqual(before.counts[2], [1, 1, 0, 0, 0, 0, 0])
  assert.deepEqual(before.counts[17], [1, 0, 0, 0, 0, 0, 0])
  assert.equal((await app.ask({ ...calendar, term: '不存在' })).op, 'error')
  assert.equal((await app.ask(calendar)).term, autumn)
  assert.equal((await app.ask({ week: 1, term: spring }, 'none', service)).term, spring)
  assert.equal((await app.ask(calendar)).term, autumn)
  assert.equal((await app.ask({ ...calendar, term: spring })).term, spring)
  const next = await app.ask(view(4))
  assert.equal(next.data.term, spring)
  assert.deepEqual(calls.at(-1), { week: 4, term: spring })
  assert.equal((await app.ask(view())).data.courses.length, 1)
  await app.ask({ ...view(), refresh: true })
  assert.deepEqual(calls.at(-1), { week: 1, term: spring, refresh: true })
  assert.equal((await app.ask(view(4))).cache, false)
  await app.ask({ ...calendar, term: autumn })
  assert.equal((await app.ask(view())).data.courses.length, 2)
  await app.save({ ...hide, kind: 'hideAll', weeks: [] }, 'button')
  const after = await app.ask(calendar)
  assert.equal(after.counts[0][0], 0)
  assert.equal(after.counts[1], null)
  await app.ask(view(2))
  assert.equal((await app.ask(calendar)).counts[1][0], 0)
  app.revision = 'd'.repeat(64)
  app.raw = (week, query) => {
    assert.deepEqual(query, { week })
    return original(week, [math])
  }
  assert.equal((await app.ask({ ...calendar, term: autumn })).op, 'error')
  assert.equal((await app.ask(view())).data.term, '春季')
  assert.equal((await app.ask({ ...view(), refresh: true })).data.term, '春季')
})

test('整学期目录保留已隐藏的原始课程，拒绝伪造名称，按名称编辑不抹掉教室和教师', async () => {
  const app = host()
  const names = Array.from({ length: 17 }, (_, i) => '课程' + i)
  const catalog = offset => ({ op: 'catalog', week: 1, offset })
  app.raw = week => ({ ...original(week, week === 1 ? [] : [math]), catalog: [...names, math.name] })
  const first = await app.ask(catalog(0))
  const second = await app.ask(catalog(12))
  assert.deepEqual([...first.names, ...second.names], [...names, math.name].sort())
  const rule = { kind: 'hideAll', targetName: '恶意数据', weeks: [] }
  const forged = await app.ask({ op: 'save', week: 1, version: first.version, rule }, 'button')
  assert.equal(forged.op, 'error')
  await app.save({ kind: 'editAll', targetName: math.name, weeks: [], course: { ...art, name: '工科数学' } })
  assert.deepEqual((await app.ask(view(2))).data.courses[0], { ...math, name: '工科数学' })
  await app.save({ ...rule, targetName: math.name }, 'button')
  assert.equal((await app.ask(view(2))).data.courses.length, 0)
  assert.deepEqual((await app.ask(catalog(0))).names, first.names)
  app.revision = '1'.repeat(64)
  app.raw = week => original(week, week === 1 ? [math] : [{ ...art, id: 'a' }])
  assert.deepEqual((await app.ask(catalog(0))).names, [math.name])
  await app.ask(view(2))
  assert.deepEqual((await app.ask(catalog(0))).names, [math.name, art.name].sort())
})

test('非标准起止时间参与去重、单次隐藏和单次修改，重复课次按真实时刻区分', async () => {
  const app = host()
  const late = { ...math, id: 'late', startTime: '08:20', endTime: '11:30' }
  const middle = { ...math, id: 'middle', startTime: '08:20', endTime: '11:10' }
  const duplicate = { ...math, id: 'standard', startTime: '08:10', endTime: '11:30' }
  app.raw = week => original(week, [late, middle, math, duplicate])
  assert.deepEqual((await app.ask(view())).data.courses, [math, middle, late])
  await app.save({ ...hide, target: 'middle' }, 'button')
  assert.deepEqual((await app.ask(view())).data.courses, [math, late])
  await app.save({ ...edit, target: 'late' })
  const renamed = (await app.ask(view())).data.courses
  assert.equal(renamed[0].name, math.name)
  assert.equal(renamed[1].name, edit.course.name)
  assert.equal(renamed[1].startTime, late.startTime)
  assert.equal(renamed[1].endTime, late.endTime)
  const items = (await app.ask(rules)).rules
  assert.equal(items[0].targetStartTime, late.startTime)
  assert.equal(items[1].targetEndTime, middle.endTime)
  await app.save(hide, 'button')
  assert.equal((await app.ask(view())).data.courses.length, 1)
  assert.equal((await app.ask(rules)).rules.length, 3)
})

test('35 次课按周缓存，读取其他周不改变采集时间；刷新更新数据和时间', async () => {
  const app = host()
  const raw = Array.from({ length: 35 }, (_, i) => ({
    id: 'course' + i, day: i % 7 + 1, first: Math.floor(i / 7) + 1, last: Math.floor(i / 7) + 1,
    name: '工程数学'.repeat(8) + i, teacher: '教师' + i, room: '教室' + i,
  }))
  let stamp = 1812345678900
  app.raw = week => ({ ...original(week, raw), updatedAt: stamp + week })
  const first = await app.ask(view())
  assert.ok(Buffer.byteLength(JSON.stringify(first)) > 4096)
  assert.equal(first.data.updatedAt, stamp + 1)
  assert.equal(first.data.courses.length, 35)
  assert.equal((await app.ask(view(2))).data.updatedAt, stamp + 2)
  const again = await app.ask(view())
  assert.equal(again.cache, true)
  assert.equal(again.data.updatedAt, stamp + 1)
  assert.deepEqual((await app.ask(calendar)).counts[0], Array(7).fill(5))
  stamp += 30000
  const refreshed = await app.ask({ ...view(), refresh: true })
  assert.equal(refreshed.cache, false)
  assert.equal(refreshed.data.updatedAt, stamp + 1)
  assert.deepEqual(app.calls, [1, 2, 1])
})

test('概览刷新后进入课表复核已选学期，更新整学期的旧周和日历，保留本地规则', async () => {
  const app = host()
  const terms = ['春季', '秋季']
  let updatedAt = 1800000000000
  let room = 'A101'
  const calls = []
  app.raw = (week, query) => {
    const term = query.term ?? '秋季'
    calls.push(query)
    return {
      ...original(week, [{ ...math, room }]), updatedAt, term, terms,
      start: term === '春季' ? '2027-02-22' : '2026-09-14',
    }
  }
  await app.ask(view())
  await app.ask({ ...calendar, term: '春季' })
  await app.save(add())
  await app.ask(view(2))
  const current = await app.ask(view())
  assert.deepEqual(calls.at(-1), { week: 1, term: '春季' })
  assert.equal(current.cache, true)
  assert.equal(current.data.courses.length, 2)
  assert.equal((await app.ask(view())).version, current.version)
  const before = calls.length
  updatedAt++
  room = 'A202'
  // Existing interactions pin the term. Opening details must not change the edit token.
  assert.equal((await app.ask({ ...view(), term: '春季' })).version, current.version)
  assert.equal((await app.ask({ ...rules, term: '春季' })).version, current.version)
  assert.equal(calls.length, before)
  const refreshed = await app.ask(view())
  assert.notEqual(refreshed.version, current.version)
  assert.equal(refreshed.data.term, '春季')
  assert.equal(refreshed.data.updatedAt, updatedAt)
  assert.equal(refreshed.data.courses[0].room, 'A202')
  assert.equal(refreshed.data.courses[1].name, art.name)
  assert.equal((await app.ask(calendar)).counts[1], null)
  assert.equal((await app.ask(view(2))).data.courses[0].room, 'A202')
})

test('已授权缓存不会因较旧时间戳或畸形来源丢失，首次取得时间戳可替换旧缓存', async () => {
  const app = host()
  const terms = ['春季']
  app.raw = week => ({ ...original(week, [math]), terms })
  const first = await app.ask(view())
  app.raw = week => ({ ...original(week, []), terms, updatedAt: 20000 })
  const fresh = await app.ask(view())
  assert.notEqual(first.version, fresh.version)
  assert.deepEqual(fresh.data.courses, [])
  app.raw = week => ({ ...original(week, [math]), terms, updatedAt: 19999 })
  assert.equal((await app.ask(view())).version, fresh.version)
  app.raw = week => ({ ...original(week, [math]), terms, updatedAt: -1 })
  assert.equal((await app.ask(view())).version, fresh.version)
  app.revision = 'b'.repeat(64)
  assert.equal((await app.ask(view())).op, 'error')
})

test('复核仅使用上游本地快照，未命中保留已有周，拒绝访问和手动刷新不回退', async () => {
  for (const mode of ['true', 'false']) {
    const app = host()
    app.merge = mode
    app.raw = week => ({ ...original(week, [math]), terms: ['春季'], updatedAt: 10000 })
    const cached = await app.ask(view())
    app.raw = week => ({ ...original(week, []), terms: ['春季'], updatedAt: 20000 })
    app.cacheError = 'cache_miss'
    const offline = await app.ask(view())
    assert.equal(offline.cache, true)
    assert.equal(offline.version, cached.version)
    assert.equal(offline.data.courses[0].name, math.name)
    app.cacheError = 'revoked'
    await assert.rejects(app.ask(view()), { code: 'revoked' })
    const manual = await app.ask({ ...view(), refresh: true })
    assert.equal(manual.cache, false)
    assert.deepEqual(manual.data.courses, [])
  }
})

test('课表提醒使用服务处理后的规则，隐藏、编辑、停用、自定义和撤权即时生效', async () => {
  const app = host()
  const page = readFileSync(new URL('../../dist/schedule/page.schedule/main.js', import.meta.url))
  const { invoke } = await import('data:text/javascript;base64,' + page.toString('base64'))
  const input = { kind: 'subscription', capability: 'local.reminders@1', settings: {},
    payload: JSON.stringify({ now: Date.parse('2027-02-22T06:00:00+08:00') }) }
  const read = async () => {
    const week = await app.ask(view())
    const result = await invoke(input, text => {
      assert.deepEqual(JSON.parse(text), { op: 'call', capability: workspace, payload: JSON.stringify(view()) })
      return JSON.stringify({ ok: true, value: JSON.stringify(week) })
    })
    return JSON.parse(result).events.map(event => event.title)
  }
  await app.save(edit)
  await app.save(add([1], { ...art, day: 1 }))
  assert.deepEqual(await read(), ['微积分', '美术'])
  await app.save(hide, 'button')
  assert.deepEqual(await read(), ['美术'])
  const { rules } = await app.ask({ op: 'rules', week: 1 })
  await app.change('toggle', rules.find(r => r.kind === 'add').id)
  assert.deepEqual(await read(), [])
  await assert.rejects(invoke(input, () => JSON.stringify({ ok: false, error: 'revoked' })), { code: 'revoked' })
})
