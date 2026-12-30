import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = 'schedule.source@1'
const service = 'schedule.service@1'
const ids = ['c', 'a', 'b'].map(c => c.repeat(64))
const math = { id: 'M101', name: '高等数学', teacher: '林老师', room: 'A201', day: 1, first: 1, last: 2 }
const english = { id: 'E102', name: '大学英语', teacher: '陈老师', room: 'B202', day: 2, first: 3, last: 4 }
const programming = { id: 'local', name: '程序设计', teacher: '王老师', room: '实验楼 201', day: 3, first: 5, last: 6 }
const week = (number, ...courses) => ({ term: '模拟春季学期', start: '2027-02-22', weeks: 18, week: number, courses })
const run = { kind: 'run', capability: '', payload: '' }
const call = (capability, number = 1) => ({ kind: 'call', capability, payload: JSON.stringify({ week: number }) })
const trial = capability => ({ kind: 'trial', capability, payload: '' })
const query = (capability, number = 1) => ({ op: 'call', capability, payload: JSON.stringify({ week: number }) })
const ok = value => ({ ok: true, value: value === null ? null : JSON.stringify(value) })
const denied = { ok: false, error: 'revoked' }
const sources = replies => [
  [{ op: 'sources', capability: source }, ok(ids.slice(0, replies.length))],
  ...replies.map((reply, i) => [{ ...query(source, reply.week), source: ids[i] }, ok(reply)]),
]

// Compare the full bridge trace, even on failure. Each invocation has a fresh guest module.
let sequence = 0
function plugin(id, directory = new URL('../../dist/schedule/' + id + '/', import.meta.url)) {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory)))
  const defaults = Object.fromEntries(manifest.settings.map(item => [item.key, item.default]))
  const script = readFileSync(new URL('main.js', directory)).toString('base64')
  async function execute(input, steps = [], settings = {}) {
    const { invoke } = await import(`data:text/javascript;base64,${script}#${++sequence}`)
    const messages = []
    let frame
    try {
      const output = await invoke({ ...input, settings: { ...defaults, ...settings } }, raw => {
        assert.ok(Buffer.byteLength(raw) <= 16384)
        const message = JSON.parse(raw)
        if (message.op === 'render' && input.kind === 'page') {
          assert.equal(messages.length, steps.length)
          assert.equal(frame, undefined)
          frame = message
          return JSON.stringify(ok(null))
        }
        if (message.payload) assert.ok(Buffer.byteLength(message.payload) <= 2048)
        messages.push(message)
        return JSON.stringify(steps[messages.length - 1]?.[1] ?? denied)
      })
      assert.ok(Buffer.byteLength(output) <= 4096)
      if (input.kind !== 'page') return input.kind === 'call' ? JSON.parse(output) : output
      assert.equal(output, 'rendered')
      assert.ok(frame)
      return frame
    } finally {
      assert.deepEqual(messages, steps.map(([request]) => request))
    }
  }
  return Object.assign(execute, { manifest })
}

const local = plugin('schedule.local')
const combine = plugin('schedule.service')
const page = plugin('page.schedule')
const event = (state = '', target = '', value = '') => ({
  kind: 'page', capability: '', payload: JSON.stringify({ state, target, value }),
})
const show = (reply, target, state) => page(event(state, target), [[query(service, reply.week), ok(reply)]])
const node = (frame, id) => frame.sections.flatMap(section => section.nodes).find(item => item.id === id)

test('三个包分别声明课程来源、可多选的课表服务和只选一个服务的预览页', () => {
  for (const [entry, id, name, requires, provides, mode] of [
    [local, 'schedule.local', '本地课程', [], [source]],
    [combine, 'schedule.service', '课表服务', [source], [service], 'multiple'],
    [page, 'page.schedule', '课表预览', [service], [], 'single'],
  ]) {
    const spec = entry.manifest
    assert.equal(spec.id, id)
    assert.equal(spec.name, name)
    assert.equal(spec.format, entry === page ? 6 : 4)
    assert.equal(spec.execution, entry === page ? 'page@1' : 'service@1')
    assert.deepEqual(spec.requires, requires)
    assert.deepEqual(spec.provides, provides)
    assert.deepEqual(spec.permissions, [])
    assert.deepEqual(spec.dependencies, {})
    assert.deepEqual(spec.requests ?? [], [])
    assert.deepEqual(spec.inputs.map(item => [item.capability, item.mode]), requires.map(cap => [cap, mode]))
  }
})

test('本地设置逐周生效，空地点和教师可用，越界周次和倒置节次不能生成课表', async () => {
  assert.deepEqual(await local(call(source)), week(1, programming))
  assert.match(await local(run), /第 1 周.*共 1 次课\n周三 · 第 5–6 节 · 程序设计 · 实验楼 201 · 王老师/)
  const custom = { name: '素描', day: '7', first: '16', last: '16', teacher: '', room: '' }
  assert.deepEqual(await local(call(source, 18), [], custom), week(18, {
    ...custom, id: 'local', day: 7, first: 16, last: 16,
  }))
  for (const number of [0, 1.5, 19, 31]) await assert.rejects(local(call(source, number)), TypeError)
  for (const change of [{ name: '' }, { first: '7' }, { teacher: '师'.repeat(49) }]) {
    await assert.rejects(local(call(source), [], change), TypeError)
    assert.match(await local(run, [], change), /请填写/)
  }
  await assert.rejects(local(call(service)), { code: 'unsupported_service' })
})

test('按所选顺序逐个读取，按时间排序，关闭合并后只请求第一个来源', async () => {
  const a = week(2, english, math)
  const b = await local(call(source, 2))
  const replies = [b, a, week(2)]
  assert.deepEqual(await combine(call(service, 2), sources(replies)), week(2, math, english, programming))
  assert.deepEqual(await combine(call(service, 2), [[query(source, 2), ok(b)]], { merge: 'false' }), b)
  const text = await combine(run, sources([week(1, programming), week(1, english, math)]))
  assert.match(text, /第 1 周 · 共 3 次课\n周一.*高等数学.*\n周二.*大学英语.*\n周三.*程序设计/)
  assert.match(await combine(run, sources([week(1)])), /本周无课/)
  await assert.rejects(combine(call(source)), { code: 'unsupported_service' })
  await assert.rejects(combine(call(service, 31)), TypeError)
})

test('不同编号的同一课次只保留一次，同编号的不同课次和多重时间冲突都保留', async () => {
  const duplicate = { ...math, id: 'local' }
  const other = { ...math, teacher: '郭老师' }
  const nearby = { ...math, id: 'merged_1', name: '物理', first: 2, last: 3 }
  const later = { ...math, id: 'next', first: 4, last: 5 }
  const replies = [week(1, math, later), week(1, duplicate, other, nearby, english)]
  const result = await combine(call(service), sources(replies))
  assert.deepEqual(result.courses, [math, { ...other, id: 'merged_2' }, nearby, later, english])
  const text = await combine(run, sources(replies))
  assert.equal(text.match(/时间冲突/g).length, 3)
  const frame = await show(result)
  assert.deepEqual(node(frame, 'totals').values, ['第 1 周', '5', '3'])
  for (let i = 0; i < 5; i++) {
    assert.equal(node(frame, 'course_' + i).badge, i < 3 ? '时间冲突' : '')
    assert.equal(node(frame, 'course_' + i).tone, i < 3 ? 'urgent' : 'normal')
  }
  for (const change of [{ room: 'A202' }, { name: '数学' }, { day: 2 }, { first: 2 }, { last: 3 }]) {
    const res = await combine(call(service), sources([week(1, math), week(1, { ...duplicate, ...change })]))
    assert.equal(res.courses.length, 2)
  }
})

test('缺失、撤权、学期不一致、周次错位、超长或超量时不返回部分结果', async () => {
  const first = week(1, math)
  await assert.rejects(combine(call(service), sources([])), { code: 'missing_reply' })
  const revoked = sources([first, first, first]).slice(0, 3)
  revoked[2][1] = denied
  await assert.rejects(combine(call(service), revoked), { code: 'revoked' })
  for (const change of [{ term: '秋季' }, { weeks: 17 }, { start: '2027-03-01' }, { week: 2 }, { courses: [null] }]) {
    const steps = sources([first, first])
    steps[2][1] = ok({ ...first, ...change })
    await assert.rejects(combine(call(service), steps), TypeError)
    assert.match(await combine(run, steps), /无法汇总课表/)
  }
  for (const [count, length] of [[11, 1], [7, 80]]) {
    const group = id => week(1, ...Array.from({ length: count }, (_, i) => ({
      ...math, id: id + i, name: '课'.repeat(length), room: id + i,
    })))
    const a = group('a')
    const b = group('b')
    const merged = week(1, ...a.courses, ...b.courses)
    assert.equal(merged.courses.length > 20, count === 11)
    assert.equal(Buffer.byteLength(JSON.stringify(merged)) > 4096, length === 80)
    assert.deepEqual(await combine(call(service), sources([a])), a)
    await assert.rejects(combine(call(service), sources([a, b])), TypeError)
  }
})

test('两个输入试读只请求候选的第一周，拒绝损坏数据、错误周次和其他能力', async () => {
  for (const [entry, capability, other] of [[combine, source, service], [page, service, source]]) {
    const check = reply => entry(trial(capability), [[query(capability), reply]])
    assert.match(await check(ok(week(1, english, math))), /第 1 周共 2 次课.*周一.*高等数学/)
    assert.match(await check(ok(week(1))), /本周无课/)
    const long = await check(ok({ ...week(1, { ...math, name: '📚'.repeat(40) }), term: '春'.repeat(48) }))
    assert.ok(long.length <= 120)
    assert.match(long, /…$/)
    assert.doesNotMatch(long, /[\p{Cs}\p{Cc}]/u)
    await assert.rejects(check(ok(week(2))), TypeError)
    await assert.rejects(check(ok(week(1, { ...math, last: 0 }))), TypeError)
    await assert.rejects(check(ok(null)), { code: 'missing_reply' })
    await assert.rejects(check(denied), { code: 'revoked' })
    await assert.rejects(entry(trial(other)), { code: 'unsupported_service' })
  }
})

test('从第一周向前后换周，按学期限制边界，空周保留导航，更新时保留当前周次', async () => {
  const first = await show(week(1, english, math))
  assert.deepEqual(node(first, 'totals').values, ['第 1 周', '2', '0'])
  assert.equal(node(first, 'term').hint, '2027-02-22 至 2027-02-28')
  assert.equal(node(first, 'previous').enabled, 0)
  assert.equal(node(first, 'next').enabled, 1)
  assert.deepEqual(node(first, 'course_0'), {
    id: 'course_0', type: 'record', label: '高等数学', hint: '周一 · 第 1–2 节', detail: 'A201 · 林老师',
    badge: '', tone: 'normal',
  })
  const second = await show(week(2), 'next', first.state)
  assert.equal(node(second, 'term').hint, '2027-03-01 至 2027-03-07')
  assert.equal(node(second, 'message').label, '本周无课')
  assert.equal(node(second, 'course_0'), undefined)
  for (const action of ['@refresh', '@tick']) assert.deepEqual(await show(week(2), action, second.state), second)
  assert.deepEqual(await show(week(1, math, english), 'previous', second.state), first)
  const last = await show(week(18), 'next', JSON.stringify({ week: 17, weeks: 18 }))
  assert.equal(node(last, 'next').enabled, 0)
  await assert.rejects(page(event(last.state, 'next')), TypeError)
  await assert.rejects(page(event(first.state, 'previous')), TypeError)
  await assert.rejects(page(event(first.state, 'next', '1')), TypeError)
  await assert.rejects(page(event(first.state, 'unknown')), TypeError)
  await assert.rejects(page(event('{"week":1,"weeks":31}', 'next')), TypeError)
})

// A guest may compose an error frame for an invalid successful reply. Host-side denial
// instead aborts the transaction and is covered by the Android integration test.
test('课表返回数据无效时清空过期课程并支持重试或返回首周，最长列表在页面限制内', async () => {
  const first = await show(week(1, math))
  for (const value of [ok(week(1)), ok(null), ok(week(2, { ...math, day: 0 }))]) {
    const bad = await page(event(first.state, 'next'), [[query(service, 2), value]])
    assert.match(node(bad, 'message').label, /无法读取第 2 周课表/)
    assert.equal(node(bad, 'course_0'), undefined)
    assert.deepEqual(await show(week(1, math), 'first', bad.state), first)
    const fixed = await show(week(2, { ...math, day: 7, first: 16, last: 16, teacher: '', room: '' }), 'retry', bad.state)
    assert.equal(node(fixed, 'course_0').hint, '周日 · 第 16 节')
    assert.equal(node(fixed, 'course_0').detail, '地点待定 · 教师待定')
  }
  const many = week(1, ...Array.from({ length: 20 }, (_, i) => ({ ...math, id: 'm' + i, name: '课程' + i })))
  const frame = await show(many)
  assert.equal(node(frame, 'course_19').label, '课程19')
  assert.deepEqual(node(frame, 'totals').values, ['第 1 周', '20', '20'])
  assert.match(await combine(run, sources([many])), /共 20 次课/)
})

const withAdapter = process.env.SDJU_SCHEDULE_ADAPTER === '1'
test('跨仓联调模拟教务、本地课程、课表服务和预览页的编译产物', { skip: !withAdapter }, async () => {
  const adapter = plugin('schedule.sdju', new URL('../../../SDJUPocket-Adapter-SDJU/dist/schedule/schedule.sdju/', import.meta.url))
  const rows = [
    [{ jxb: 'M101', kcmc: '高等数学', xm: '林老师', cdmc: 'A201', xqj: 1, jc: '1-2' },
      { jxb: 'E102', kcmc: '大学英语', xm: '陈老师', cdmc: 'B202', xqj: 2, jc: '3-4' }],
    [{ jxb: 'P103', kcmc: '大学物理', xm: '何老师', cdmc: 'C301', xqj: 4, jc: '5-6' }],
  ]
  let frame
  for (const number of [1, 2]) {
    const school = await adapter(call(source, number), [[{
      op: 'query', session: 'sdju.jwgl.session@1', operation: 'demo.schedule.read',
      params: JSON.stringify({ week: String(number) }),
    }, ok({ xq: '模拟春季学期', kxrq: '2027-02-22', zcs: 18, zc: number, kb: rows[number - 1] })]])
    const data = await combine(call(service, number), sources([school, await local(call(source, number))]))
    frame = await show(data, frame ? 'next' : '', frame?.state)
    const names = data.courses.map((_, i) => node(frame, 'course_' + i).label)
    assert.deepEqual(names, number === 1 ? ['高等数学', '大学英语', '程序设计'] : ['程序设计', '大学物理'])
  }
})
