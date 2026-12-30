import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// Keep simulated terms outside the current week regardless of the host date.
test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-30T12:00:00+08:00') }))

const source = 'schedule.source@1'
const service = 'schedule.service@1'
const workspace = 'schedule.workspace@1'
const ids = ['c', 'a', 'b'].map(c => c.repeat(64))
const math = { id: 'M101', name: '高等数学', teacher: '林老师', room: 'A201', day: 1, first: 1, last: 2 }
const english = { id: 'E102', name: '大学英语', teacher: '陈老师', room: 'B202', day: 2, first: 3, last: 4 }
const programming = { id: 'local', name: '程序设计', teacher: '王老师', room: '实验楼 201', day: 3, first: 5, last: 5 }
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
      assert.ok(Buffer.byteLength(output) <= (input.kind === 'call' ? 12288 : 4096))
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
const servicePlugin = plugin('schedule.service')
// Legacy read-only contract in a nested trial. Ordinary storage-backed calls have their own suite.
function combine(input, steps = [], settings = {}) {
  const trialCall = input.kind === 'run' || input.kind === 'call' && input.capability === service &&
    JSON.parse(input.payload).week <= 30
  const activation = [{ op: 'activation' }, { ok: true, value: 'trial' }]
  return servicePlugin(input, trialCall ? [activation, ...steps] : steps, settings)
}
combine.manifest = servicePlugin.manifest
const page = plugin('page.schedule')
const event = (state = '', target = '', value = '') => ({
  kind: 'page', capability: '', payload: JSON.stringify({ state, target, value }),
})
const weekly = data => ({ op: 'week', data, cache: true, version: '1', custom: {} })
const readWeek = (week, refresh = false) => ({
  op: 'call', capability: workspace, payload: JSON.stringify({ op: 'week', week, ...(refresh && { refresh }) }),
})
const show = (reply, target, state) => {
  const direction = target === 'next' || target === 'previous'
  return page(event(state, direction ? 'week' : target, direction ? target : ''), [
    [readWeek(reply.week, target === 'retry' || target === '@refresh'), ok(weekly(reply))],
  ])
}
const node = (frame, id) => frame.sections.flatMap(section => section.nodes).find(item => item.id === id)

test('三个包分别声明课程来源、可多选的课表服务和只选一个服务的预览页', () => {
  for (const [entry, id, name, requires, provides, mode] of [
    [local, 'schedule.local', '本地课程', [], [source]],
    [combine, 'schedule.service', '课表服务', [source], [service, workspace, 'local.backup@1'], 'multiple'],
    [page, 'page.schedule', '课表', [workspace], ['local.overview@1', 'local.reminders@1'], 'single'],
  ]) {
    const spec = entry.manifest
    assert.equal(spec.id, id)
    assert.equal(spec.name, name)
    assert.equal(spec.format, entry === page ? 6 : 4)
    assert.equal(spec.execution, entry === page ? 'page@1' : 'service@1')
    assert.deepEqual(spec.requires, requires)
    assert.deepEqual(spec.provides, provides)
    assert.deepEqual(spec.permissions, entry === combine ? ['local.storage'] : [])
    assert.deepEqual(spec.dependencies, {})
    assert.deepEqual(spec.requests ?? [], [])
    assert.deepEqual(spec.inputs.map(item => [item.capability, item.mode]), requires.map(cap => [cap, mode]))
  }
})

test('本地设置逐周生效，空地点和教师可用，越界周次和倒置节次不能生成课表', async () => {
  assert.deepEqual(await local(call(source)), week(1, programming))
  assert.match(await local(run), /第 1 周.*共 1 次课\n周三 · 第 5 节 · 程序设计 · 实验楼 201 · 王老师/)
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
  assert.deepEqual(node(frame, 'grid').cells.map(cell => [cell.label, cell.span, cell.badge]), [
    ['高等数学', 3, '共3门'], ['高等数学', 2, undefined], ['大学英语', 2, undefined],
  ])
  const choices = await page(event(frame.state, 'grid', '0,0'), [[readWeek(1), ok(weekly(result))]])
  assert.equal(node(choices, 'pick_2').label, '物理')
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
  for (const [count, length] of [[18, 1], [16, 80]]) {
    const group = id => week(1, ...Array.from({ length: count }, (_, i) => ({
      ...math, id: id + i, name: '课'.repeat(length), room: id + i, teacher: '师'.repeat(length === 80 ? 48 : 1),
    })))
    const a = group('a')
    const b = group('b')
    const merged = week(1, ...a.courses, ...b.courses)
    assert.equal(merged.courses.length > 35, count === 18)
    assert.equal(Buffer.byteLength(JSON.stringify(merged)) > 12288, length === 80)
    assert.deepEqual(await combine(call(service), sources([a])), a)
    await assert.rejects(combine(call(service), sources([a, b])), TypeError)
  }
})

test('两个输入试读只请求候选的第一周，拒绝损坏数据、错误周次和其他能力', async () => {
  for (const [entry, capability, other] of [[combine, source, service], [page, workspace, service]]) {
    const check = reply => {
      if (entry === combine) return entry(trial(capability), [[query(capability), reply]])
      const actual = reply.ok && reply.value !== null
        ? ok({ ...weekly(JSON.parse(reply.value)), version: 'trial', cache: false }) : reply
      return entry(trial(capability), [[readWeek(1), actual]])
    }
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
  await assert.rejects(page(trial(workspace), [[readWeek(1), ok(weekly(week(1)))]]), TypeError)
  await assert.rejects(page(trial(workspace), [[readWeek(1), ok({ op: 'error', message: '不可用' })]]), TypeError)
})

test('从第一周向前后换周，按学期限制边界，空周保留导航，更新时保留当前周次', async () => {
  const first = await show(week(1, english, math))
  assert.equal(first.title, '课表')
  assert.deepEqual(first.actions, ['refresh', 'rules'])
  assert.equal(node(first, 'refresh').label, '刷新')
  assert.equal(node(first, 'rules').label, '规则')
  assert.equal(node(first, 'week').hint, '模拟春季学期 · 2/22 - 2/28')
  assert.equal(node(first, 'grid').presentation, 'timetable')
  assert.deepEqual(node(first, 'grid').rows, ['08:10-09:40', '10:00-11:30', '12:30-14:00', '14:20-15:50', '17:30-19:05'])
  assert.deepEqual(first.sections.flatMap(section => section.nodes.map(n => n.id)), ['refresh', 'rules', 'notice', 'week', 'grid'])
  assert.equal(node(first, 'week').index, 1)
  assert.equal(node(first, 'week').count, 18)
  assert.deepEqual(node(first, 'grid').cells[0], {
    row: 0, col: 0, span: 2, label: '高等数学', hint: 'A201', tone: 'accent',
  })
  const second = await show(week(2), 'next', first.state)
  assert.equal(node(second, 'week').hint, '模拟春季学期 · 3/1 - 3/7')
  assert.equal(node(second, 'grid').columns.length, 7)
  assert.deepEqual(node(second, 'grid').cells, [])
  for (const action of ['@refresh', '@tick']) assert.deepEqual(await show(week(2), action, second.state), second)
  assert.deepEqual(await show(week(1, math, english), 'previous', second.state), first)
  const last = await show(week(18), 'next', JSON.stringify({ screen: 'week', version: '1', week: 17, weeks: 18 }))
  assert.equal(node(last, 'week').index, node(last, 'week').count)
  await assert.rejects(page(event(last.state, 'week', 'next')), TypeError)
  await assert.rejects(page(event(first.state, 'week', 'previous')), TypeError)
  await assert.rejects(page(event(first.state, 'week', '1')), TypeError)
  await assert.rejects(page(event(first.state, 'unknown')), TypeError)
  await assert.rejects(page(event('{"week":1,"weeks":31}', 'next')), TypeError)
})

// A guest may compose an error frame for an invalid successful reply. Host-side denial
// instead aborts the transaction and is covered by the Android integration test.
test('课表返回数据无效时清空过期课程并支持重试或返回首周，最长列表在页面限制内', async () => {
  const first = await show(week(1, math))
  for (const value of [ok(weekly(week(1))), ok(null), ok(weekly(week(2, { ...math, day: 0 })))]) {
    const bad = await page(event(first.state, 'week', 'next'), [[readWeek(2), value]])
    assert.match(node(bad, 'message').label, /无法读取第 2 周课表/)
    assert.equal(node(bad, 'grid'), undefined)
    assert.deepEqual(await show(week(1, math), 'first', bad.state), first)
    const fixed = await show(week(2, { ...math, day: 7, first: 16, last: 16, teacher: '', room: '' }), 'retry', bad.state)
    const detail = await page(event(fixed.state, 'grid', '15,6'), [
      [readWeek(2), ok(weekly(week(2, { ...math, day: 7, first: 16, last: 16, teacher: '', room: '' })))],
    ])
    assert.match(node(detail, 'lesson').hint, /周日 · 第2周/)
    assert.equal(node(detail, 'time').hint, '第16节')
    assert.equal(node(detail, 'room').hint, '未填写')
    assert.equal(node(detail, 'teacher'), undefined)
  }
  const many = week(1, ...Array.from({ length: 20 }, (_, i) => ({ ...math, id: 'm' + i, name: '课程' + i })))
  const frame = await show(many)
  assert.equal(node(frame, 'grid').cells[0].badge, '共20门')
  const choices = await page(event(frame.state, 'grid', '0,0'), [[readWeek(1), ok(weekly(many))]])
  assert.equal(node(choices, 'pick_19').label, '课程19')
  assert.match(await combine(run, sources([many])), /共 20 次课/)
})

const withAdapter = process.env.SDJU_SCHEDULE_ADAPTER === '1'
test('跨仓联调模拟教务、本地课程、课表服务和预览页的编译产物', { skip: !withAdapter }, async () => {
  const adapter = plugin('schedule.sdju', new URL('../../../SDJUPocket-Adapter-SDJU/dist/schedule/schedule.sdju/', import.meta.url))
  const rows = [
    [{ jxb: 'M101', kcmc: '高等数学', xm: '林老师', cdmc: 'A201', xqj: 1, jc: '1-2' },
      { jxb: 'E102', kcmc: '大学英语', xm: '陈老师', cdmc: 'B202', xqj: 2, jc: '3-4' }],
    [{ jxb: 'P103', kcmc: '大学物理', xm: '何老师', cdmc: 'C301', xqj: 4, jc: '5-5' }],
  ]
  let frame
  for (const number of [1, 2]) {
    const school = await adapter(call(source, number), [[{
      op: 'query', session: 'sdju.jwgl.session@1', operation: 'demo.schedule.read',
      params: JSON.stringify({ week: String(number) }),
    }, ok({ xq: '模拟春季学期', kxrq: '2027-02-22', zcs: 18, zc: number, kb: rows[number - 1] })]])
    const data = await combine(call(service, number), sources([school, await local(call(source, number))]))
    frame = await show(data, frame ? 'next' : '', frame?.state)
    const names = node(frame, 'grid').cells.map(item => item.label)
    assert.deepEqual(names, number === 1 ? ['高等数学', '大学英语', '程序设计'] : ['程序设计', '大学物理'])
  }
})

test('跨仓联调教务适配器与课表页面，展示本周、缩短地点和日历学期', { skip: !withAdapter }, async () => {
  const adapter = plugin('schedule.jwgl', new URL('../../../SDJUPocket-Adapter-SDJU/dist/jwgl/schedule.jwgl/', import.meta.url))
  const term = '2026-2027学年第1学期'
  const terms = ['2026-2027学年第2学期', term]
  const counts = Array(18).fill([0, 0, 1, 0, 0, 0, 0])
  const catalog = ['物理', '微积分']
  const read = async number => {
    const request = { week: number, term, refresh: true }
    const input = { kind: 'call', capability: source, payload: JSON.stringify(request) }
    const output = await adapter(input, [[{
      op: 'query', session: 'sdju.jwgl.session@1', operation: 'jwgl.schedule.read',
      params: JSON.stringify({ week: String(number), term, refresh: '1' }),
    }, ok({
      term, terms, counts, catalog, start: '2026-09-14', week: number, weeks: 18,
      lessons: [{ context: '物理', day: 3, slot: 2, span: 1, place: '临港校区 B教 B教201' }],
    })]])
    assert.deepEqual(output.catalog, catalog)
    assert.deepEqual(output.counts, counts)
    const { counts: raw, catalog: names, ...data } = output
    return weekly(data)
  }
  const initial = await page(event(), [
    [readWeek(1), ok(await read(1))],
    [{ op: 'call', capability: workspace, payload: JSON.stringify({ op: 'week', week: 16, term }) }, ok(await read(16))],
  ])
  assert.equal(node(initial, 'week').index, 16)
  assert.equal(node(initial, 'grid').cells[0].hint, 'B教201')
  assert.equal(node(initial, 'grid').columns[2], '今天 / 12/30')
  assert.equal(node(initial, 'grid').cells[0].label, '物理')
})

test('大量课程手动运行时仅精简文字预览，结构化结果完整可用', async () => {
  const full = week(1, ...Array.from({ length: 35 }, (_, i) => ({
    ...math, id: 'id' + i, name: '课'.repeat(55) + i,
  })))
  const preview = await combine(run, sources([full]))
  assert.ok(preview.split('\n').length <= 32)
  assert.match(preview, /共 35 次课/)
  assert.match(preview, /另有 .* 次课，请打开课表查看/)
  assert.deepEqual(await combine(call(service), sources([full])), full)
})
