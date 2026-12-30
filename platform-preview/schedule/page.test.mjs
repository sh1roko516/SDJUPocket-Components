import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const now = new Date('2026-12-30T12:00:00+08:00')
test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now }))

const built = new URL('../../dist/schedule/page.schedule/main.js', import.meta.url)
const script = readFileSync(built).toString('base64')
const course = { name: '程序设计', room: 'A201', teacher: '张老师', day: 1, first: 1, last: 2 }
const lesson = { ...course, id: 'a' }
const data = { term: '春季学期', week: 1, weeks: 18, start: '2027-02-22', courses: [lesson] }
const week = { op: 'week', data, custom: {}, cache: true, version: 'v1' }
const get = { op: 'week', week: 1 }
const list = { op: 'rules', week: 1 }
const rules = { op: 'rules', weeks: 18, version: 'v1', rules: [] }
const saved = { op: 'saved' }
const field = (frame, id) => frame.sections.flatMap(s => s.nodes).find(n => n.id === id)
const fields = frame => field(frame, 'save').fields.map(f => f.value)

let invocation = 0
async function act(previous, target, value, ...trace) {
  const { invoke } = await import(`data:text/javascript;base64,${script}#${++invocation}`)
  const state = previous?.state ?? ''
  const input = { settings: {}, kind: 'page', capability: '', payload: JSON.stringify({ state, target, value }) }
  let frame
  const result = await invoke(input, text => {
    const message = JSON.parse(text)
    if (message.op === 'render') {
      assert.equal(trace.length, 0)
      assert.ok(Buffer.byteLength(text) <= 16384)
      assert.ok(Buffer.byteLength(message.state) <= 2048)
      frame = message
      return JSON.stringify({ ok: true, value: null })
    }
    assert.equal(message.op, 'call')
    assert.equal(message.capability, 'schedule.workspace@1')
    assert.ok(Buffer.byteLength(message.payload) <= 2048)
    const [query, reply] = trace.shift()
    assert.deepEqual(JSON.parse(message.payload), query)
    return JSON.stringify({ ok: true, value: JSON.stringify(reply) })
  })
  assert.equal(result, 'rendered')
  return frame
}
const initial = () => act(null, '', '', [get, week])

test('缓存提示和刷新失败保留已核对的周课表，缓存版本变化时拒绝回显', async () => {
  const start = await initial()
  assert.equal(field(start, 'notice').label, '正在显示本地缓存')
  const update = { ...get, refresh: true }
  const fresh = await act(start, 'refresh', '', [update, { ...week, cache: false }])
  assert.equal(field(fresh, 'notice'), undefined)
  const failed = [update, { op: 'error', message: '暂时无法同步' }]
  const fallback = await act(start, 'refresh', '', failed, [get, week])
  assert.equal(field(fallback, 'notice').label, '刷新失败，正在显示本地缓存')
  assert.deepEqual(field(fallback, 'grid'), field(start, 'grid'))
  const stale = await act(start, 'refresh', '', failed, [get, { ...week, version: 'v2' }])
  assert.equal(field(stale, 'grid'), undefined)
})

test('教学日历纵向展示完整学期，区分未读、无课和有课，点按教学周跳转', async () => {
  const counts = Array(18).fill(null)
  counts[0] = [1, 0, 0, 0, 0, 0, 0]
  const calendar = [{ op: 'calendar', week: 1 }, {
    op: 'calendar', start: data.start, term: data.term, weeks: data.weeks, counts,
  }]
  const first = await act(await initial(), 'week', 'open', calendar)
  assert.equal(first.back, 1)
  assert.equal(first.title, '教学日历')
  assert.deepEqual(first.actions, ['term'])
  assert.deepEqual(field(first, 'term').options, [data.term])
  assert.equal(field(first, 'calendar').start, data.start)
  assert.equal(field(first, 'calendar').selected, 1)
  assert.equal(field(first, 'calendar').counts[0], '1,0,0,0,0,0,0')
  assert.equal(field(first, 'calendar').counts[1], '')
  assert.equal(field(first, 'calendar').counts.length, 18)
  const jumped = await act(first, 'calendar', '6', [{ ...get, week: 6 }, { ...week, data: { ...data, week: 6 } }])
  assert.equal(field(jumped, 'week').index, 6)
  assert.equal(field(jumped, 'grid').columns[3], '周四 / 4/1')
  assert.deepEqual(await act(first, '@back', '', [get, week]), await initial())
  await assert.rejects(act(first, 'calendar', '19'), TypeError)
})

test('真实学期按今天进入本周，学期菜单切换后默认第一周，课程与编辑请求沿用新学期', async () => {
  const terms = ['2026-2027学年第2学期', '2026-2027学年第1学期']
  const [spring, autumn] = terms
  const counts = Array(18).fill(null)
  const fall = { ...data, terms, term: autumn, start: '2026-09-14' }
  const current = { ...week, data: { ...fall, week: 16 } }
  const first = await act(null, '', '', [get, { ...week, data: fall }], [{ ...get, term: autumn, week: 16 }, current])
  assert.equal(field(first, 'grid').activeColumn, 2)
  assert.equal(field(first, 'grid').columns[2], '今天 / 12/30')
  assert.equal(field(first, 'week').hint, '第一学期 · 12/28 - 1/3')
  const read = [{ op: 'calendar', week: 16, term: autumn },
    { op: 'calendar', start: fall.start, term: autumn, terms, weeks: 18, counts }]
  const calendar = await act(first, 'week', 'open', read)
  assert.deepEqual(calendar.actions, ['term'])
  assert.equal(field(calendar, 'term').label, '第一学期')
  assert.equal(field(calendar, 'term').selected, 1)
  const failed = await act(calendar, 'term', '0', read, [{ op: 'calendar', week: 1, term: spring },
    { op: 'error', message: '本学期尚未公布' }])
  assert.equal(field(failed, 'term').selected, 1)
  assert.equal(field(failed, 'calendar').start, fall.start)
  assert.equal(field(failed, 'notice').label, '本学期尚未公布')
  const changed = await act(calendar, 'term', '0', read, [{ op: 'calendar', week: 1, term: spring },
    { op: 'calendar', start: data.start, term: spring, terms, weeks: 18, counts }])
  assert.equal(field(changed, 'term').selected, 0)
  assert.equal(field(changed, 'calendar').selected, 1)
  const query = [{ ...get, term: spring }, { ...week, data: { ...data, terms, term: spring } }]
  const opened = await act(changed, '@back', '', query)
  assert.equal(field(opened, 'week').hint, '第二学期 · 2/22 - 2/28')
  const detail = await act(opened, 'grid', '0,0', query)
  const hide = await act(detail, 'hide_all', '')
  await act(hide, 'confirm', '', [{ op: 'save', week: 1, term: spring, version: 'v1',
    rule: { kind: 'hideAll', target: 'a', weeks: [] } }, saved], query)
})

test('课程单元格显示详情，单次和整门隐藏均需确认，取消不写入', async () => {
  const detail = await act(await initial(), 'grid', '0,0', [get, week])
  assert.equal(field(detail, 'lesson').label, course.name)
  assert.equal(detail.title, '课程详情')
  assert.equal(field(detail, 'lesson').hint, '2027-02-22 · 周一 · 第1周')
  assert.equal(field(detail, 'time').hint, '第1–2节   08:10 – 11:30')
  assert.equal(field(detail, 'room').hint, 'A201')
  assert.equal(field(detail, 'teacher').hint, '张老师')
  for (const [target, kind, weeks] of [['hide', 'hide', [1]], ['hide_all', 'hideAll', []]]) {
    const dialog = await act(detail, target, '')
    assert.deepEqual(await act(dialog, '@back', ''), detail)
    const request = { op: 'save', week: 1, version: 'v1', rule: { kind, weeks, target: 'a' } }
    const changed = await act(dialog, 'confirm', '', [request, saved], [get, { ...week, data: { ...data, courses: [] } }])
    assert.equal(field(changed, 'grid').cells.length, 0)
  }
  const form = await act(detail, 'edit_all', '')
  assert.deepEqual(fields(form), [course.name, course.room, course.teacher])
  await act(form, 'save', JSON.stringify(['程序设计', 'B201', '张老师']), [{
    op: 'save', week: 1, version: 'v1', rule: { target: 'a', kind: 'editAll', course: { ...course, room: 'B201' }, weeks: [] },
  }, saved], [get, week])
})

test('空格预填位置，非法周次保留输入，区间去重排序并支持单双周和全学期', async () => {
  const form = await act(await initial(), 'grid', '15,6', [get, week])
  assert.deepEqual(fields(form), ['', '', '', '7', '16', '16', '1'])
  const submit = value => JSON.stringify([course.name, course.room, course.teacher, '1', '1', '2', value])
  for (const invalid of ['3-2', '0', '1,19', '1,', '']) {
    const error = await act(form, 'save', submit(invalid))
    assert.match(field(error, 'problem').label, /教学周/)
    assert.equal(fields(error)[0], course.name)
  }
  const all = Array.from({ length: 18 }, (_, i) => i + 1)
  for (const [expression, weeks] of [
    ['1，3-5,4', [1, 3, 4, 5]], ['本周', [1]], ['单周', all.filter(i => i % 2)],
    ['双周', all.filter(i => !(i % 2))], ['全学期', all],
  ]) {
    await act(form, 'save', submit(expression), [{
      op: 'save', week: 1, version: 'v1', rule: { kind: 'add', course, weeks },
    }, saved], [get, week])
  }
})

test('规则详情允许编辑、启停和删除，课程映射指向实际规则，版本变化要求重新选择', async () => {
  const rule = { id: 'r5', kind: 'add', enabled: true, course, weeks: [1, 2] }
  const reply = { ...rules, rules: [rule] }
  const page = await act(await initial(), 'rules', '', [list, reply])
  assert.equal(field(page, 'enabled_0').checked, 1)
  const toggle = { op: 'toggle', id: rule.id, week: 1, version: 'v1' }
  const disabled = await act(page, 'enabled_0', '0', [toggle, saved], [list, { ...reply, rules: [{ ...rule, enabled: false }] }])
  assert.equal(field(disabled, 'enabled_0').checked, 0)
  const stale = await act(page, 'rule_0', '', [list, { ...reply, version: 'v2' }])
  assert.match(field(stale, 'notice').label, /重新选择/)
  const detail = await act(page, 'rule_0', '', [list, reply])
  const custom = await act(await initial(), 'grid', '0,0', [get, { ...week, custom: { a: 'r5' } }])
  assert.equal(field(custom, 'hide'), undefined)
  const managed = await act(custom, 'manage_custom', '', [list, reply])
  assert.deepEqual(field(managed, 'summary'), field(detail, 'summary'))
  const returned = await act(managed, '@back', '', [get, { ...week, custom: { a: 'r5' } }])
  assert.equal(field(returned, 'manage_custom').id, 'manage_custom')
  const editor = await act(detail, 'change', '')
  assert.equal(field(await act(editor, '@back', '', [list, reply]), 'summary').label, course.name)
  assert.deepEqual(fields(editor), [course.name, course.room, course.teacher, '1', '1', '2', '1,2'])
  const request = { op: 'save', week: 1, version: 'v1', rule: { id: 'r5', kind: 'add', weeks: [1, 2], course } }
  const error = await act(editor, 'save', JSON.stringify(fields(editor)), [request, { op: 'error', message: '规则已满' }])
  assert.equal(field(error, 'problem').label, '规则已满')
  assert.deepEqual(fields(error), fields(editor))
  const mutation = { week: 1, version: 'v1', id: 'r5' }
  await act(detail, 'toggle', '', [{ op: 'toggle', ...mutation }, saved], [list, reply])
  const confirm = await act(detail, 'delete', '')
  assert.deepEqual(await act(confirm, '@back', ''), detail)
  const removed = await act(confirm, 'confirm', '', [{ op: 'delete', ...mutation }, saved], [list, rules])
  assert.equal(field(removed, 'empty').label, '暂无规则')
})

test('嵌套界面的取消和系统返回只退一层，保留原周和冲突选项', async () => {
  const page = await act(await initial(), 'rules', '', [list, rules])
  const form = await act(page, 'add', '')
  assert.deepEqual(await act(form, 'back', '', [list, rules]), page)
  const two = { ...week, data: { ...data, courses: [lesson, { ...lesson, id: 'b', name: '物理' }] } }
  const both = await act(null, '', '', [get, two])
  const conflict = await act(both, 'grid', '0,0', [get, two])
  const detail = await act(conflict, 'pick_1', '', [get, two])
  const edit = await act(detail, 'edit', '')
  const restored = await act(edit, '@back', '', [get, two])
  assert.equal(field(restored, 'lesson').label, '物理')
  assert.deepEqual(await act(restored, 'back', '', [get, two]), conflict)
  const failed = await act(null, '', '', [get, { op: 'error', message: '课表容量不足' }])
  assert.equal(field(await act(failed, 'rules', '', [list, rules]), 'add').id, 'add')
})

test('按课程设置展示分页的全学期原始课名，未上课的周也可编辑和隐藏，系统返回保留展开列表', async () => {
  const page = await act(await initial(), 'rules', '', [list, rules])
  const names = Array.from({ length: 13 }, (_, index) => '原始课程' + index)
  const catalog = offset => [{ op: 'catalog', week: 1, offset }, {
    op: 'catalog', offset, total: names.length, names: names.slice(offset, offset + 12), version: 'v1',
  }]
  const pick = await act(page, 'pick', '', [list, rules], catalog(0))
  assert.equal(field(pick, 'course_0').label, names[0])
  const next = await act(pick, 'more', '', [list, rules], catalog(12))
  assert.deepEqual(await act(next, 'prev', '', [list, rules], catalog(0)), pick)
  const detail = await act(next, 'course_0', '', [list, rules], catalog(12))
  assert.equal(field(detail, 'hide_all').label, '隐藏整门课程')
  assert.deepEqual(await act(detail, '@back', '', [list, rules], catalog(12)), next)
  const confirm = await act(detail, 'hide_all', '')
  const targetName = names[12]
  assert.deepEqual(await act(confirm, '@back', ''), detail)
  const request = { op: 'save', week: 1, version: 'v1' }
  await act(confirm, 'confirm', '', [{ ...request, rule: { kind: 'hideAll', targetName, weeks: [] } }, saved], [list, rules])
  const form = await act(detail, 'edit_all', '', [list, rules])
  assert.deepEqual(fields(form), [targetName, '', ''])
  assert.deepEqual(await act(form, '@back', ''), detail)
  await act(form, 'save', JSON.stringify(['新名称', '', '']), [{ ...request, rule: {
    kind: 'editAll', targetName, weeks: [], course: { day: 1, first: 1, last: 1, name: '新名称', room: '', teacher: '' },
  } }, saved], [list, rules])
  assert.deepEqual(await act(pick, 'pick', '', [list, rules]), page)
})

test('上课时间优先使用来源提供的非标准时间，跨节标题和冲突候选保留实际时间', async () => {
  const custom = { ...lesson, startTime: '08:35', endTime: '11:55' }
  const unusual = { ...week, data: { ...data, courses: [custom] } }
  const page = await act(null, '', '', [get, unusual])
  assert.equal(field(page, 'grid').cells[0].badge, '08:35')
  const detail = await act(page, 'grid', '0,0', [get, unusual])
  assert.equal(field(detail, 'time').hint, '第1–2节   08:35 – 11:55')
  const both = { ...week, data: { ...data, courses: [{ ...lesson, id: 'b' }, custom] } }
  const conflict = await act(page, 'grid', '0,0', [get, both])
  assert.match(field(conflict, 'pick_1').hint, /08:35-11:55/)
})

test('35 门满课表仍显示完整网格及上次教务采集时间，冲突课程可翻页并原路返回', async () => {
  const courses = Array.from({ length: 35 }, (_, i) => ({
    ...lesson, day: i % 7 + 1, first: Math.floor(i / 7) + 1, last: Math.floor(i / 7) + 1,
    id: 'c' + i, name: '工程数学'.repeat(12) + i,
  }))
  const updatedAt = new Date(2026, 11, 28, 10, 5).getTime()
  const full = { ...week, data: { ...data, updatedAt, courses } }
  const rendered = await act(null, '', '', [get, full])
  assert.equal(field(rendered, 'notice').label, '本地缓存 · 更新于 12-28 10:05')
  assert.equal(field(rendered, 'grid').cells.length, 35)
  const all = { ...week, data: { ...data, courses: courses.map(c => ({ ...c, day: 1, first: 1, last: 1 })) } }
  const conflict = await act(null, '', '', [get, all])
  const first = await act(conflict, 'grid', '0,0', [get, all])
  assert.ok(field(first, 'pick_19'))
  assert.equal(field(first, 'pick_20'), undefined)
  const second = await act(first, 'next_conflicts', '', [get, all])
  const detail = await act(second, 'pick_34', '', [get, all])
  assert.equal(field(detail, 'lesson').label, field(second, 'pick_34').label)
  assert.deepEqual(await act(detail, '@back', '', [get, all]), second)
  assert.deepEqual(await act(second, 'previous_conflicts', '', [get, all]), first)
})

const overview = (instant, trace, refresh = false) => subscription(instant, trace, 'local.overview@1', refresh)
const reminders = (instant, trace) => subscription(instant, trace, 'local.reminders@1')

async function subscription(instant, trace, capability, refresh) {
  const { invoke } = await import(`data:text/javascript;base64,${script}#${++invocation}`)
  const input = {
    kind: 'subscription', capability, settings: {},
    payload: JSON.stringify({ now: Date.parse(instant), refresh }),
  }
  const result = await invoke(input, text => {
    const { op, capability, payload } = JSON.parse(text)
    assert.equal(op, 'call')
    assert.equal(capability, 'schedule.workspace@1')
    const [query, reply] = trace.shift()
    assert.deepEqual(JSON.parse(payload), { op: 'week', ...(refresh && { refresh }), ...query })
    return JSON.stringify({ ok: true, value: JSON.stringify(reply) })
  })
  assert.equal(trace.length, 0)
  assert.ok(Buffer.byteLength(result) <= 4096)
  return JSON.parse(result)
}

test('概览按上海零点跨周，优先使用学校时间，整学期切换后不拼接旧周', async () => {
  const terms = ['秋季学期', data.term]
  const selected = { ...week, data: { ...data, terms } }
  const end = await overview('2027-02-28T15:59:59Z', [[get, selected]])
  assert.match(end.subtitle, /2\/28 周日 · 第 1 周 · 今天没有课/)
  assert.deepEqual(end.rows, [])
  const query = { week: 2, term: data.term }
  const updatedAt = Date.parse('2027-02-26T08:00:00Z')
  const lessons = [{ ...lesson, day: 2, id: 'tue' }, { ...lesson, startTime: '08:45', endTime: '11:35' }]
  const next = { ...week, cache: false, data: { ...data, week: 2, terms, courses: lessons, updatedAt } }
  const now = '2027-02-28T16:00:00Z'
  const card = await overview(now, [[get, selected], [query, next]])
  assert.equal(card.title, '今日课程')
  assert.equal(card.subtitle, '3/1 周一 · 第 2 周 · 共 1 门课')
  assert.deepEqual(card.rows, [{ label: '08:45', title: lesson.name, detail: lesson.room }])
  assert.equal(card.updatedAt, updatedAt)
  assert.match(card.footer, /本地缓存 · 超过 24 小时未更新/)
  const changed = { ...next, data: { ...next.data, start: '2027-02-15' } }
  await assert.rejects(overview(now, [[get, selected], [query, changed]]), TypeError)
})

test('概览展示课表服务返回的有效课程，标识冲突与更多课次，缺失时间回退到节次', async () => {
  const courses = [16, 1, 5, 1, 3, 2, 4].map((first, index) => ({
    ...lesson, id: 'c' + index, first, last: first, name: '课'.repeat(62) + '🌟'.repeat(4),
  }))
  const reply = { ...week, cache: false, data: { ...data, courses } }
  const card = await overview('2027-02-22T09:00:00Z', [[get, reply]], true)
  assert.equal(card.rows.length, 5)
  assert.equal(card.rows[0].title, '课'.repeat(62) + '…')
  assert.equal(card.rows[1].detail, 'A201 · 时间冲突')
  assert.equal(card.rows[2].label, '10:00')
  assert.equal(card.footer, '另有 2 次课，请打开课表查看')
  const only = { ...reply, data: { ...data, courses: [{ ...courses[0], room: '' }] } }
  const late = await overview('2027-02-22T09:00:00Z', [[get, only]])
  assert.equal(late.rows[0].label, '第16节')
  assert.equal(late.rows[0].detail, undefined)
  assert.equal(late.updatedAt, undefined)
})

test('开学前预览首周首个有课日，结束后不再回显，读取错误不误报空课', async () => {
  const only = { ...week, data: { ...data, courses: [{ ...lesson, day: 3 }] } }
  const opening = await overview('2027-02-21T15:59:59Z', [[get, week]])
  assert.equal(opening.title, '开学预览')
  assert.equal(opening.subtitle, '2/22 周一 · 共 1 门课')
  const before = await overview('2027-02-21T15:59:59Z', [[get, only]])
  assert.match(before.subtitle, /2\/22 周一 开学 · 预览 2\/24 周三/)
  assert.equal(before.rows[0].label, '08:10')
  const ended = await overview('2027-06-27T16:00:00Z', [[get, only]])
  assert.equal(ended.title, '学期课程')
  assert.match(ended.subtitle, /春季学期已结束/)
  assert.deepEqual(ended.rows, [])
  const error = { op: 'error', message: '无法读取课程，请检查已选择的课程来源和授权。' }
  const failed = await overview('2027-03-02T12:00:00Z', [[get, only], [{ week: 2 }, error]])
  assert.equal(failed.subtitle, error.message)
  assert.deepEqual(failed.rows, [])
})

test('周课表和概览在同一上海零点切换到周一', async t => {
  const instant = '2027-02-28T16:00:00Z'
  t.mock.timers.setTime(Date.parse(instant))
  const next = { ...week, data: { ...data, week: 2 } }
  const trace = () => [[get, week], [{ ...get, week: 2 }, next]]
  const page = await act(null, '', '', ...trace())
  assert.equal(field(page, 'grid').activeColumn, 0)
  assert.equal(field(page, 'grid').columns[0], '今天 / 3/1')
  assert.match((await overview(instant, trace())).subtitle, /3\/1 周一 · 第 2 周/)
})

test('概览按实际起始时间排序，同节次首尾相接不冲突，不同节次重叠需标示', async () => {
  const at = (name, first, startTime, endTime) => ({
    ...lesson, id: name, name, first, last: first, startTime, endTime,
  })
  const courses = [
    at('午课', 1, '12:00', '13:00'),
    at('早课', 2, '07:00', '08:10'),
    { ...lesson, first: 1, last: 1 },
    at('重叠', 3, '09:30', '10:00'),
    at('相邻', 1, '13:00', '14:00'),
  ]
  const reply = { ...week, data: { ...data, courses } }
  const card = await overview('2027-02-22T02:00:00Z', [[get, reply]])
  assert.deepEqual(card.rows.map(({ title, label, detail }) => [title, label, detail]), [
    ['早课', '07:00', 'A201'],
    [lesson.name, '08:10', 'A201 · 时间冲突'],
    ['重叠', '09:30', 'A201 · 时间冲突'],
    ['午课', '12:00', 'A201'],
    ['相邻', '13:00', 'A201'],
  ])
})

test('提醒只取上海日期的未来 24 小时，不使用开学预览，不含已开课的课次', async () => {
  const opening = '2027-02-22T08:10:00+08:00'
  const list = instant => reminders(instant, [[get, week]])
  assert.deepEqual(await list('2027-02-20T23:00:00+08:00'), { events: [] })
  assert.deepEqual(await list('2027-02-21T08:09:59+08:00'), { events: [] })
  const first = await list('2027-02-21T08:10:00+08:00')
  assert.equal(first.events.length, 1)
  assert.equal(first.events[0].at, Date.parse(opening))
  assert.deepEqual(await list('2027-02-22T00:00:00+08:00'), first)
  assert.deepEqual(await list(opening), { events: [] })
  assert.deepEqual(await list('2027-06-28T00:00:00+08:00'), { events: [] })
})

test('周日读取已选学期次周，保留当天剩余课程，最后一天不越界', async () => {
  const terms = [data.term, '秋季']
  const first = { ...week, data: { ...data, terms } }
  const sunday = { ...lesson, name: '自习', startTime: '20:30', endTime: '21:00', day: 7 }
  const read = (week, courses) => [
    { week, term: data.term }, { ...first, data: { ...first.data, week, courses } },
  ]
  const now = '2027-03-07T20:20:00+08:00'
  const trace = [[get, first], read(2, [sunday]), read(3, [lesson])]
  const result = await reminders(now, trace)
  assert.deepEqual(result.events.map(e => [e.title, e.at]), [
    ['自习', Date.parse('2027-03-07T20:30:00+08:00')],
    [lesson.name, Date.parse('2027-03-08T08:10:00+08:00')],
  ])
  const last = await reminders('2027-06-27T20:00:00+08:00', [[get, first], read(18, [sunday])])
  assert.equal(last.events.length, 1)
  assert.notEqual(last.events[0].id, result.events[0].id)
  const next = read(3, [lesson])
  next[1].data.start = '2027-03-01'
  await assert.rejects(reminders(now, [[get, first], read(2, [sunday]), next]), TypeError)
  const error = { op: 'error', message: '请先授权' }
  await assert.rejects(reminders(now, [[get, error]]), TypeError)
  await assert.rejects(reminders(now, [[get, first], read(2, [sunday]), [next[0], error]]), TypeError)
})

test('按实际时段去重、排序和提示冲突，跳过未知节次，无关次序与来源行号不影响提醒', async () => {
  const read = courses => reminders('2027-02-22T06:00:00+08:00', [[get, { ...week, data: { ...data, courses } }]])
  const courses = [
    { ...lesson, id: '重复' }, { ...lesson, id: '尾课', first: 16, last: 16 },
    { ...lesson, id: '3', name: '研讨', startTime: '08:10', endTime: '08:40' },
    { ...lesson, id: '4', name: '阅读', startTime: '07:20', endTime: '08:10', room: '' }, lesson,
  ]
  const duplicate = await read([lesson, { ...lesson, id: '重复' }])
  assert.deepEqual(duplicate.events.map(e => e.detail), ['08:10 · A201'])
  const { events } = await read(courses)
  assert.deepEqual(events.map(e => [e.title, e.detail]), [
    ['阅读', '07:20'], ['研讨', '08:10 · A201 · 时间冲突'], [lesson.name, '08:10 · A201 · 时间冲突'],
  ])
  assert.equal(new Set(events.map(e => e.id)).size, 3)
  const reordered = courses.reverse().map((c, i) => ({ ...c, id: String(i) }))
  assert.deepEqual((await read(reordered)).events, events)
})

test('额外课次与长文本同时出现时只发送最早十项且不超出四千字节预算', async () => {
  const courses = Array.from({ length: 11 }, (_, i) => ({
    ...lesson, id: String(i), name: '课'.repeat(74) + i, room: '楼'.repeat(48),
    startTime: '08:' + String(20 - i), endTime: '09:30',
  }))
  const { events } = await reminders('2027-02-22T08:09:00+08:00', [[get, { ...week, data: { ...data, courses } }]])
  assert.equal(events.length, 10)
  assert.match(events[0].detail, /^08:10 .* · 时间冲突$/)
  assert.match(events[9].detail, /^08:19 /)
  assert.equal(events[0].title.length, 64)
})
