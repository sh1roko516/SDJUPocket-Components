import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const adapter = 'adapter.chaoxing'
const reader = 'demo.study-reader'
const capability = 'study.records.read@1'
const file = (id, name) => readFileSync(new URL(`../../dist/chaoxing/${id}/${name}`, import.meta.url))
const ok = value => JSON.stringify({ ok: true, value })
const time = Date.UTC(2026, 11, 31, 16, 12)
const summary = {
  fetchedAt: time, courses: { status: 'ok', count: 0 },
  assignments: { status: 'ok', count: 4 }, exams: { status: 'ok', count: 1 },
}
const list = (items, count = items.length, next = null) => ({ status: 'ok', items, count, next })
const assignment = {
  title: '实验报告', course: '电工', courseId: '17', deadline: time, approximateDeadline: true,
}
let sequence = 0
async function invoke(id, input, exchange) {
  const script = file(id, 'main.js').toString('base64')
  const plugin = await import(`data:text/javascript;base64,${script}#${++sequence}`)
  return plugin.invoke({ settings: {}, ...input }, raw => exchange(JSON.parse(raw)))
}

function page(id = adapter) {
  let frame
  const node = key => frame.sections.flatMap(s => s.nodes).find(n => n.id === key)
  async function show(value, target = '', offset = 0) {
    if (target) {
      assert.equal(node(target).type, 'button')
      assert.notEqual(node(target).enabled, 0)
    }
    const state = target ? frame.state : ''
    const section = !target || target === 'back' ? 'summary'
      : ['previous', 'next'].includes(target) ? JSON.parse(state).section : target
    const payload = JSON.stringify({ state, target, value: '' })
    const messages = []
    frame = undefined
    const result = await invoke(id, { kind: 'page', capability: '', payload }, message => {
      assert.equal(frame, undefined)
      if (message.op === 'render') {
        frame = message
        return ok(null)
      }
      messages.push(message)
      return ok(value === null ? null : JSON.stringify(value))
    })
    assert.equal(result, 'rendered')
    assert.deepEqual(messages, id === adapter
      ? [{ op: 'learning', section, offset: String(offset) }]
      : [{ op: 'call', capability, payload: JSON.stringify({ section, offset }) }])
    return frame
  }
  return { show, node }
}

test('提供者与测试使用者只声明各自所需的权限和服务', () => {
  for (const id of [adapter, reader]) {
    const manifest = JSON.parse(file(id, 'manifest.json'))
    assert.equal(manifest.id, id)
    assert.equal(manifest.version, '1.0.0')
    assert.equal(manifest.format, 6)
    assert.equal(manifest.execution, 'page@1')
    assert.deepEqual(manifest.permissions, [id === adapter ? 'chaoxing.study.read' : 'study.read'])
    assert.deepEqual(manifest.provides, id === adapter ? [capability] : [])
    assert.deepEqual(manifest.requires, id === reader ? [capability] : [])
    assert.deepEqual(manifest.dependencies, {})
    assert.deepEqual(manifest.requests, [])
    assert.deepEqual(manifest.settings, [])
  }
})

test('无记录可用时仅显示引导，空列表、来源变化和暂时不可用各自独立', async () => {
  const ui = page()
  const empty = await ui.show(null)
  assert.equal(empty.sections.length, 1)
  assert.match(ui.node('setup').hint, /插件详情/)
  await ui.show({ ...summary, assignments: { status: 'changed', count: null }, exams: { status: 'unavailable', count: null } })
  assert.equal(ui.node('synced').label, '同步于 2027-01-01 00:12')
  assert.match(ui.node('synced').hint, /待交作业以同步时为准/)
  assert.equal(ui.node('assignments').label, '待交作业')
  assert.equal(ui.node('assignments').enabled, 0)
  assert.equal(ui.node('assignments').hint, '来源格式已变化')
  assert.equal(ui.node('exams').hint, '暂时无法读取')
  assert.equal(ui.node('courses').hint, '共 0 条')
  await ui.show(list([]), 'courses')
  assert.equal(ui.node('message').label, '暂无课程记录')
  await ui.show(null, 'back')
  assert.equal(ui.node('courses'), undefined)
})

test('按实际返回条数前后翻页，临时状态不保存待交作业内容，预览考试后可返回', async () => {
  const ui = page()
  await ui.show(summary)
  const first = list([assignment], 4, 1)
  const second = list([assignment, assignment], 4, 3)
  const { state, sections } = await ui.show(first, 'assignments')
  assert.equal(sections[0].title, '待交作业 · 1–1 / 4')
  assert.doesNotMatch(state, /实验报告|电工|17/)
  assert.equal(ui.node('row_0').hint, '预计截止 2027-01-01 00:12 · 电工')
  assert.equal(ui.node('previous'), undefined)
  await ui.show(second, 'next', 1)
  await ui.show(list([{ ...assignment, approximateDeadline: false }], 4), 'next', 3)
  assert.equal(ui.node('row_3').hint, '截止 2027-01-01 00:12 · 电工')
  assert.equal(ui.node('next'), undefined)
  await ui.show(second, 'previous', 1)
  assert.equal((await ui.show(first, 'previous', 0)).state, state)
  await ui.show(summary, 'back')
  await ui.show(list([{ title: '期末', time: '1 月 5 日', status: '未开始', course: '电工' }]), 'exams')
  assert.equal(ui.node('row_0').hint, '1 月 5 日 · 未开始 · 电工')
  await ui.show(summary, 'back')
  assert.ok(ui.node('synced'))
})

test('20 条记录分节展示，截断不拆开代理对，翻页中失去快照会移除全部旧记录', async () => {
  const ui = page()
  await ui.show({ ...summary, courses: { status: 'ok', count: 21 } })
  const courses = Array.from({ length: 20 }, (_, i) => ({ id: String(i), name: '课程' + i }))
  courses[0].name = 'A'.repeat(62) + '📘课程'
  const frame = await ui.show(list(courses, 21, 20), 'courses')
  assert.deepEqual(frame.sections.map(s => s.nodes.length), [16, 4, 2])
  assert.equal(ui.node('row_0').label, 'A'.repeat(62) + '…')
  await ui.show(null, 'next', 20)
  assert.equal(ui.node('row_0'), undefined)
  assert.equal(ui.node('setup').type, 'text')
})

test('调用方经由公开能力读取摘要，服务不绘制页面、不编造缺失的记录', async () => {
  const call = { kind: 'call', capability, payload: JSON.stringify({ section: 'summary', offset: 0 }) }
  const reply = await invoke(adapter, call, message => {
    assert.deepEqual(message, { op: 'learning', section: 'summary', offset: '0' })
    return ok(JSON.stringify(summary))
  })
  const ui = page(reader)
  await ui.show(JSON.parse(reply))
  assert.equal(ui.node('totals').label, '课程 0 · 待交作业 4 · 考试 1')
  await assert.rejects(invoke(adapter, call, () => ok(null)), { code: 'missing_reply' })
  await assert.rejects(invoke(adapter, call, () => '{"ok":false,"error":"revoked"}'), { code: 'revoked' })
  await assert.rejects(invoke(adapter, call, () => ok(JSON.stringify({ ...summary, token: 'bad' }))), TypeError)
  await assert.rejects(invoke(adapter, { ...call, payload: '{"section":"account","offset":0}' },
    () => assert.fail('unexpected bridge')), TypeError)
  await assert.rejects(ui.show(null), { code: 'missing_reply' })
})
