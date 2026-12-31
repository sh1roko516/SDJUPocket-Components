import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

async function bundle(id) {
  const file = new URL(`../../dist/academic/${id}/main.js`, import.meta.url)
  const source = readFileSync(file).toString('base64')
  return (await import(`data:text/javascript;base64,${source}`)).invoke
}
const service = await bundle('academic.service')
const page = await bundle('page.academic')
const exams = { column: 'exams', group: 0, offset: 0, refresh: false }
const grades = { ...exams, column: 'grades' }
const stamp = Date.parse('2026-12-31T18:30:00Z')
const base = { updatedAt: stamp, cached: true, group: 0, offset: 0 }
const exam = { title: '示例考试', type: '期末', time: '', place: '', fields: { 座位号: '20' } }
const todo = { name: '未结束', count: 1, finished: false, notes: ['准时入场'] }
const done = { name: '已结束', count: 1, finished: true }
const schedule = { ...base, column: 'exams', groups: [todo, done], rows: [exam] }
const term = {
  name: '示例秋季学期', semester: '2026-1', count: 7,
  gpa: { average: '3.18', credits: '18.5', count: 6 },
}
const grade = {
  title: '示例课程', score: '58', passed: false, credits: '2', points: '', included: false,
  converted: '0.00', fields: { 修读要求: '必修', 修读方式: '初修', 教学班: '示例班' },
}
const transcript = { ...base, column: 'grades', groups: [term], rows: [grade] }
const all = frame => frame.sections.flatMap(s => s.nodes)
const node = (frame, id) => all(frame).find(item => item.id === id)
const ok = value => JSON.stringify({ ok: true, value })
const trial = capability => ({ settings: {}, kind: 'trial', capability, payload: '' })

function source(text, query, data) {
  const message = JSON.parse(text)
  assert.equal(message.op, 'call')
  assert.equal(message.capability, 'academic.source@1')
  assert.deepEqual(JSON.parse(message.payload), query)
  return ok(JSON.stringify(data))
}

async function act(previous, target, value, ...calls) {
  const state = previous?.state ?? ''
  let frame
  const result = await page({
    settings: {}, kind: 'page', capability: '', payload: JSON.stringify({ state, target, value }),
  }, text => {
    const message = JSON.parse(text)
    if (message.op === 'render') {
      assert.equal(calls.length, 0)
      assert.ok(Buffer.byteLength(text) <= 16384)
      assert.ok(Buffer.byteLength(message.state) <= 2048)
      assert.doesNotMatch(message.state, /示例|准时入场|3\.18/)
      frame = message
      return ok(null)
    }
    assert.equal(message.op, 'call')
    assert.equal(message.capability, 'academic.records@1')
    const [query, data] = calls.shift()
    assert.deepEqual(JSON.parse(message.payload), query)
    if (data === null) return JSON.stringify({ ok: false, error: 'do_not_echo_private_data' })
    return ok(JSON.stringify(data))
  })
  assert.equal(result, 'rendered')
  return frame
}
const open = (data = schedule) => act(null, '', '', [exams, data])
const scores = async (data = transcript) => act(await open(), 'column', '1', [grades, data])

test('服务转发选择的只读来源，保留整学期 GPA，拒绝跨栏与无效请求', async () => {
  const query = { ...grades, refresh: true }
  const input = { settings: {}, kind: 'call', capability: 'academic.records@1', payload: JSON.stringify(query) }
  const reply = await service(input, text => source(text, query, transcript))
  assert.deepEqual(JSON.parse(reply), transcript)
  await assert.rejects(service(input, text => source(text, query, schedule)), TypeError)
  await assert.rejects(service({ ...input, payload: JSON.stringify({ ...query, offset: -1 }) }, assert.fail), TypeError)
  await assert.rejects(service({ ...input, capability: 'academic.source@1' }, assert.fail), /unsupported_service/)
})

test('服务和页面试读仅显示考试总数及缓存状态', async () => {
  const summary = await service(trial('academic.source@1'), text => source(text, exams, schedule))
  assert.equal(summary, '考试安排 · 共 2 场 · 本地记录')
  assert.equal(await page(trial('academic.records@1'), text => {
    assert.equal(JSON.parse(text).capability, 'academic.records@1')
    return ok(JSON.stringify(schedule))
  }), summary)
})

test('保留来源自定义分组，区分同状态的考试', async () => {
  const start = await open({ ...schedule, groups: [{ ...todo, name: '期末笔试' }, { ...todo, name: '实验考核' }] })
  assert.equal(node(start, 'summary').label, '期末笔试')
  assert.equal(node(start, 'group_1').label, '展开 · 实验考核')
})

test('状态分组、须知、明细返回和上海时间', async () => {
  const start = await open()
  assert.deepEqual(start.actions, ['refresh'])
  assert.equal(start.sections[0].nodes[0].id, 'column')
  assert.equal(node(start, 'column').selected, 0)
  assert.equal(node(start, 'summary').label, '待参加')
  assert.equal(node(start, 'note').hint, '准时入场')
  assert.equal(node(start, 'row_0').hint, '考试时间待公布')
  assert.equal(node(start, 'row_0').detail, '考试地点待公布')
  assert.equal(node(start, 'updated').label, '本地记录 · 更新于 2027-01-01 02:30')
  const detail = await act(start, 'detail_0', '', [exams, schedule])
  assert.equal(detail.back, 1)
  assert.equal(node(detail, 'field_0_0').hint, '20')
  assert.deepEqual(await act(detail, '@back', '', [exams, schedule]), start)
  const collapsed = await act(start, 'group_0', '', [exams, schedule])
  assert.equal(node(collapsed, 'row_0'), undefined)
  assert.deepEqual(await act(collapsed, 'group_0', '', [exams, schedule]), start)
  const past = await act(start, 'group_1', '', [{ ...exams, group: 1 }, { ...schedule, group: 1 }])
  assert.notEqual(past.sections[2].id, start.sections[2].id)
  assert.equal(node(past, 'changed'), undefined)
  assert.equal(node(past, 'summary').label, '已结束')
  assert.equal(node(past, 'note'), undefined)
})

test('无待参加考试可先展开已结束，也能手动查看空组的考试须知', async () => {
  const empty = { ...schedule, groups: [{ ...todo, count: 0 }, done], rows: [] }
  const start = await act(null, '', '', [exams, empty],
    [{ ...exams, group: 1 }, { ...empty, group: 1, rows: [exam] }])
  assert.equal(node(start, 'summary').label, '已结束')
  const notes = await act(start, 'group_0', '', [exams, empty])
  assert.equal(node(notes, 'note').hint, '准时入场')
  assert.equal(node(notes, 'empty').label, '暂无待参加的考试')
})

test('分栏、整学期成绩汇总、未通过标记、变长翻页与旧学期位置恢复', async () => {
  const first = await scores()
  assert.equal(node(first, 'column').selected, 1)
  assert.equal(node(first, 'summary').badge, 'GPA 3.18')
  assert.equal(node(first, 'summary').hint, '计入 6 门 · 18.5 学分')
  assert.equal(node(first, 'row_0').tone, 'urgent')
  assert.equal(node(first, 'row_0').hint, '2 学分 · 折算绩点 0.00 · 未计入 GPA')
  assert.equal(node(first, 'row_0').detail, '必修 · 初修 · 未通过')
  const secondPage = [{ ...grades, offset: 1 }, { ...transcript, offset: 1, rows: [grade, grade, grade] }]
  const second = await act(first, 'next', '', secondPage)
  assert.notEqual(first.sections[2].id, second.sections[2].id)
  assert.equal(node(second, 'changed'), undefined)
  const third = await act(second, 'next', '', [{ ...grades, offset: 4 }, { ...transcript, offset: 4 }])
  assert.deepEqual(await act(third, 'previous', '', secondPage), second)
  const switched = await act(second, 'column', '0', [exams, schedule])
  assert.deepEqual(await act(switched, 'column', '1', secondPage), second)
  assert.deepEqual(await act(second, 'previous', '', [grades, transcript]), first)
})

test('刷新失败标明上次记录，重试可恢复，快照更换后明细重新选择', async () => {
  const update = { ...grades, refresh: true }
  const first = await scores()
  const stale = await act(first, 'refresh', '', [update, {
    ...transcript, warning: '离线', groups: [{ ...term, problem: '同步失败' }],
  }])
  assert.equal(node(stale, 'warning').hint, '离线')
  assert.equal(node(stale, 'problem').label, '上次记录')
  assert.equal(node(stale, 'row_0').label, grade.title)
  const retry = await act(stale, 'retry', '', [update, { ...transcript, cached: false }])
  assert.equal(node(retry, 'warning'), undefined)
  const changed = await act(retry, 'detail_0', '', [grades, { ...transcript, updatedAt: stamp + 1 }])
  assert.ok(node(changed, 'changed'))
  assert.equal(changed.back, undefined)
  const fail = await act(first, '@refresh', '', [update, null])
  assert.equal(node(fail, 'row_0'), undefined)
  assert.doesNotMatch(JSON.stringify(fail), /do_not_echo|示例/)
  const empty = await act(fail, 'retry', '', [update, { ...transcript, groups: [], rows: [] }])
  assert.equal(node(empty, 'empty').label, '暂无已公布成绩')
})

test('长考试须知、超长字段和额外明细分页完整保留', async () => {
  const notes = Array(8).fill('长'.repeat(256))
  const data = { ...schedule, groups: [{ ...todo, notes }] }
  const instructions = await act(await open(data), 'notes', '', [exams, data])
  assert.equal(node(instructions, 'note_7').label, notes[7])
  const text = '长'.repeat(255) + '😄' + '文'.repeat(255)
  const fields = Object.fromEntries(Array.from({ length: 6 }, (_, i) => ['记录' + i, text]))
  const result = { ...transcript, rows: [{ ...grade, fields }] }
  const details = await act(await scores(result), 'detail_0', '', [grades, result])
  assert.equal(all(details).filter(n => n.label === '记录0').map(n => n.hint).join(''), text)
  const more = await act(details, 'fields_next', '', [grades, result])
  assert.notEqual(details.sections[0].id, more.sections[0].id)
  assert.equal(node(more, 'field_5_0').label, '记录5')
  assert.deepEqual(await act(more, 'fields_previous', '', [grades, result]), details)
})

test('超多学期可分组选择，刷新后游标重置不再引用旧组', async () => {
  const groups = Array.from({ length: 48 }, (_, i) => ({ ...term, semester: String(i), name: '学期' + i }))
  const data = { ...transcript, groups }
  const more = await act(await scores(data), 'groups_next', '', [{ ...grades, group: 4 }, { ...data, group: 4 }])
  assert.equal(node(more, 'summary').label, '学期4 · 7 门')
  const fresh = await act(more, 'refresh', '', [{ ...grades, group: 4, refresh: true }, transcript])
  assert.equal(node(fresh, 'summary').label, '示例秋季学期 · 7 门')
  assert.equal(node(fresh, 'groups_next'), undefined)
})
