import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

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

test('按月查看教学日历，区分未读、无课和有课，跨月同一教学周仍可跳转', async () => {
  const counts = Array(18).fill(null)
  counts[0] = [1, 0, 0, 0, 0, 0, 0]
  const calendar = [{ op: 'calendar', week: 1 }, {
    op: 'calendar', start: data.start, term: data.term, weeks: data.weeks, counts,
  }]
  const first = await act(await initial(), 'week', 'open', calendar)
  assert.equal(first.back, 1)
  assert.deepEqual(field(first, 'calendar').rows, ['1'])
  assert.equal(field(first, 'calendar').cells[0].hint, '1次')
  assert.equal(field(first, 'calendar').cells[6].hint, '无课')
  const march = await act(first, 'month', 'next', calendar)
  const april = await act(march, 'month', 'next', calendar)
  assert.equal(field(march, 'calendar').rows.at(-1), '6')
  assert.equal(field(april, 'calendar').rows[0], '6')
  assert.equal(field(april, 'calendar').cells[0].col, 3)
  assert.equal(field(april, 'calendar').cells[0].hint, '未读')
  const jumped = await act(april, 'calendar', '0,3', [{ ...get, week: 6 }, { ...week, data: { ...data, week: 6 } }])
  assert.equal(field(jumped, 'week').index, 6)
  assert.equal(field(jumped, 'grid').columns[3], '周四 / 1')
  assert.deepEqual(await act(first, '@back', '', [get, week]), await initial())
})

test('课程单元格显示详情，单次和整门隐藏均需确认，取消不写入', async () => {
  const detail = await act(await initial(), 'grid', '0,0', [get, week])
  assert.equal(field(detail, 'lesson').label, course.name)
  assert.equal(field(detail, 'lesson').detail, 'A201 · 张老师')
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
  assert.equal(field(removed, 'empty').label, '还没有规则')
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
