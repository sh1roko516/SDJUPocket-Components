import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const adapter = 'adapter.chaoxing'
const consumer = 'page.chaoxing'
const reader = 'demo.chaoxing-reader'
const capability = 'chaoxing.records.read@1'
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
  async function show(value, target = '', offset = 0, restart) {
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
      return ok(value === null ? null : JSON.stringify(messages.length === 1 ? value : restart))
    })
    assert.equal(result, 'rendered')
    const expected = id === adapter
      ? [{ op: 'chaoxing', section, offset: String(offset) }]
      : [{ op: 'call', capability, payload: JSON.stringify({ section, offset }) }]
    if (restart) expected.push({ op: 'chaoxing', section, offset: '0' })
    assert.deepEqual(messages, expected)
    return frame
  }
  return { show, node }
}

test('适配器、学习页和调用测试只声明各自所需的权限和服务', () => {
  for (const id of [adapter, consumer, reader]) {
    const manifest = JSON.parse(file(id, 'manifest.json'))
    assert.equal(manifest.id, id)
    assert.equal(manifest.version, id === adapter ? '1.1.0' : '1.0.0')
    if (id === consumer) assert.equal(manifest.name, '学习')
    assert.equal(manifest.format, 6)
    assert.equal(manifest.execution, 'page@1')
    assert.deepEqual(manifest.permissions, [id === adapter ? 'chaoxing.account.read' : 'chaoxing.records.read'])
    assert.deepEqual(manifest.provides, id === adapter ? [capability] : [])
    assert.deepEqual(manifest.requires, id === adapter ? [] : [capability])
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
  assert.match(ui.node('synced').hint, /排除到期项/)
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
    assert.deepEqual(message, { op: 'chaoxing', section: 'summary', offset: '0' })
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

const totals = { section: 'summary', offset: 0 }
const assignments = (offset = 0, order = 'deadline', filter = 'all') => ({ section: 'assignments', offset, order, filter })
const exams = (offset = 0) => ({ section: 'exams', offset })

// The bridge itself is synchronous. Prepare the adapter's actual service responses,
// then assert the page asks for precisely these records, in order, with no other I/O.
function chaoxingPage() {
  let frame
  const node = key => frame.sections.flatMap(s => s.nodes).find(n => n.id === key)
  async function show(target, value, snapshot, ...pages) {
    if (target && !['@tick', '@refresh'].includes(target)) {
      const control = node(target)
      assert.ok(control, target)
      assert.notEqual(control.enabled, 0)
      if (control.type === 'button') assert.equal(value, '')
      if (control.type === 'tabs') assert.notEqual(control.selected, Number(value))
      if (control.type === 'toggle') assert.notEqual(control.checked, Number(value))
    }
    const state = target ? frame.state : ''
    const payload = JSON.stringify({ target, value, state })
    const queue = []
    for (const [query, data] of [[totals, snapshot], ...pages]) {
      const call = { capability, payload: JSON.stringify(query) }
      let response
      try {
        const text = await invoke(adapter, { kind: 'call', ...call }, message => {
          assert.deepEqual(message, { op: 'chaoxing', ...query, offset: String(query.offset) })
          return data instanceof Error ? JSON.stringify({ ok: false, error: data.message })
            : ok(data === null ? null : JSON.stringify(data))
        })
        assert.deepEqual(JSON.parse(text), { section: query.section, offset: query.offset, ...data })
        response = ok(text)
      } catch (error) {
        if (!['revoked', 'missing_reply'].includes(error.code)) throw error
        response = JSON.stringify({ ok: false, error: error.code })
      }
      queue.push({ request: { op: 'call', ...call }, response })
    }
    frame = undefined
    const result = await invoke(consumer, { kind: 'page', capability: '', payload }, message => {
      assert.equal(frame, undefined)
      if (message.op === 'render') {
        assert.equal(queue.length, 0)
        frame = message
        return ok(null)
      }
      const { request, response } = queue.shift()
      assert.deepEqual(message, request)
      return response
    })
    assert.equal(result, 'rendered')
    assert.deepEqual(frame.sections[0].nodes, [node('tab')])
    assert.deepEqual(node('tab').options, ['作业', '考试'])
    assert.doesNotMatch(frame.state, /实验报告|电工|期末/)
    return frame
  }
  return { show, node }
}

test('学习页按宿主顺序显示完整记录，准确区分 24 小时边界和估算时间', async t => {
  t.mock.method(Date, 'now', () => time - 30_000)
  const ui = chaoxingPage()
  const title = '📘'.repeat(128)
  const records = list([
    { ...assignment, title, course: '' },
    { ...assignment, deadline: Date.now() + 59 * 60_000, approximateDeadline: false },
    { ...assignment, deadline: Date.now() + 86_399_999 },
    { ...assignment, deadline: Date.now() + 86_400_000 },
  ])
  const frame = await ui.show('', '', summary, [assignments(), records])
  assert.equal(ui.node('tab').selected, 0)
  assert.equal(ui.node('order').selected, 0)
  assert.equal(ui.node('urgent').checked, 0)
  assert.deepEqual(ui.node('totals').labels, ['待交作业', '课程总数'])
  assert.deepEqual(ui.node('totals').values, ['4', '0'])
  assert.equal(ui.node('synced').label, '更新于 2027-01-01 00:12')
  assert.equal(frame.sections[3].title, '待交作业 · 1–4 / 4')
  assert.deepEqual(ui.node('row_0'), {
    type: 'record', id: 'row_0', label: title, hint: '课程未标注', detail: '预计截止 2027-01-01 00:12',
    badge: '不足 1 分钟', tone: 'urgent',
  })
  assert.equal(ui.node('row_1').badge, '剩余 59 分钟')
  assert.match(ui.node('row_1').detail, /^截止 /)
  assert.equal(ui.node('row_2').badge, '剩余 23 小时 59 分钟')
  assert.equal(ui.node('row_2').tone, 'urgent')
  assert.equal(ui.node('row_3').badge, '剩余 1 天 0 小时')
  assert.equal(ui.node('row_3').tone, 'normal')
  assert.equal(ui.node('next'), undefined)
})

test('课程排序和紧急筛选在翻页、计时、手动同步和切换考试后仍然生效', async t => {
  t.mock.method(Date, 'now', () => time - 120_000)
  const ui = chaoxingPage()
  const first = list([assignment], 4, 1)
  const urgent = offset => assignments(offset, 'course', 'urgent')
  const filtered = list([assignment], 3, 1)
  await ui.show('', '', summary, [assignments(), first])
  await ui.show('next', '', summary, [assignments(1), list([assignment, assignment], 4, 3)])
  await ui.show('order', '1', summary, [assignments(0, 'course'), first])
  const frame = await ui.show('urgent', '1', summary, [urgent(0), filtered])
  assert.equal(frame.sections[3].title, '紧急作业 · 1–1 / 3')
  assert.deepEqual(ui.node('totals').values, ['4', '0'])
  const last = list([assignment, assignment], 3)
  await ui.show('next', '', summary, [urgent(1), last])
  assert.equal(ui.node('next'), undefined)
  await ui.show('@tick', '', summary, [urgent(1), last])
  await ui.show('previous', '', summary, [urgent(0), filtered])
  await ui.show('next', '', summary, [urgent(1), last])
  await ui.show('@refresh', '', summary, [urgent(0), filtered])
  assert.equal(ui.node('previous'), undefined)
  assert.equal(ui.node('order').selected, 1)
  assert.equal(ui.node('urgent').checked, 1)
  const exam = { title: '期末', time: '1 月 5 日', status: '未开始', course: '电工' }
  await ui.show('tab', '1', summary, [exams(), list([exam])])
  assert.equal(ui.node('order'), undefined)
  assert.equal(ui.node('urgent'), undefined)
  assert.deepEqual(ui.node('row_0'), {
    type: 'record', id: 'row_0', label: '期末', hint: '电工', detail: '1 月 5 日', badge: '未开始',
  })
  const unmarked = { ...exam, time: '', status: '', course: '' }
  await ui.show('@refresh', '', summary, [exams(), list([unmarked])])
  assert.equal(ui.node('tab').selected, 1)
  assert.equal(ui.node('row_0').hint, '课程未标注')
  assert.equal(ui.node('row_0').detail, '考试时间未标注')
  assert.equal(ui.node('row_0').badge, '状态未标注')
  await ui.show('tab', '0', summary, [urgent(0), list([])])
  assert.equal(ui.node('message').label, '暂无紧急作业')
  await ui.show('urgent', '0', summary, [assignments(0, 'course'), first])
})

test('末页作业到期后重新定位，分区错误、无缓存和撤权都不继续展示旧记录', async t => {
  t.mock.method(Date, 'now', () => time - 120_000)
  const ui = chaoxingPage()
  const unknown = { status: 'unavailable', count: null }
  const changed = { status: 'changed', count: null }
  const one = { ...summary, assignments: { status: 'ok', count: 1 } }
  await ui.show('', '', summary, [assignments(), list([assignment], 4, 1)])
  await ui.show('next', '', summary, [assignments(1), list([assignment, assignment, assignment], 4)])
  await ui.show('@tick', '', one, [assignments(), list([assignment])])
  assert.equal(ui.node('previous'), undefined)
  assert.deepEqual(ui.node('totals').values, ['1', '0'])
  await ui.show('@tick', '', { ...summary, assignments: { status: 'ok', count: 0 } }, [assignments(), list([])])
  assert.equal(ui.node('message').label, '暂无待交作业')
  await ui.show('@refresh', '', { ...summary, assignments: changed, courses: unknown })
  assert.deepEqual(ui.node('totals').values, ['—', '—'])
  assert.match(ui.node('course_notice').label, /暂时无法读取/)
  assert.match(ui.node('message').label, /来源格式已变化/)
  await ui.show('tab', '1', { ...summary, exams: unknown })
  assert.match(ui.node('message').label, /暂时无法读取/)
  await ui.show('@refresh', '', summary, [exams(), { ...unknown, items: [], next: null }])
  assert.match(ui.node('message').label, /暂时无法读取/)
  await ui.show('@refresh', '', { ...summary, exams: { status: 'ok', count: 0 } }, [exams(), list([])])
  assert.equal(ui.node('message').label, '暂无考试')
  await ui.show('tab', '0', one, [assignments(), list([assignment])])
  await ui.show('@refresh', '', null)
  assert.match(ui.node('setup').label, /暂无学习通缓存/)
  assert.match(ui.node('setup').hint, /顶栏同步/)
  assert.equal(ui.node('row_0'), undefined)
  await ui.show('@tick', '', one, [assignments(), new Error('revoked')])
  assert.match(ui.node('setup').hint, /授权/)
  assert.equal(ui.node('totals'), undefined)
})

test('作业数量变化时丢弃仍在范围内的旧偏移，筛选数量单独改变时也回第一页', async t => {
  t.mock.method(Date, 'now', () => time - 120_000)
  const preview = page()
  const first = list([assignment], 4, 1)
  const changed = list([{ ...assignment, title: '不能跳过的作业' }], 3, 1)
  await preview.show(summary)
  await preview.show(first, 'assignments')
  await preview.show(list([assignment], 3, 2), 'next', 1, changed)
  assert.equal(preview.node('row_0').label, '不能跳过的作业')
  assert.equal(preview.node('previous'), undefined)
  const ui = chaoxingPage()
  const three = { ...summary, assignments: { status: 'ok', count: 3 } }
  const urgent = offset => assignments(offset, 'deadline', 'urgent')
  await ui.show('', '', summary, [assignments(), first])
  await ui.show('next', '', three, [assignments(), changed])
  assert.equal(ui.node('previous'), undefined)
  await ui.show('urgent', '1', three, [urgent(0), list([assignment], 2, 1)])
  await ui.show('next', '', three, [urgent(1), list([assignment], 2)])
  await ui.show('@tick', '', three, [urgent(1), list([assignment], 3, 2)], [urgent(0), changed])
  assert.equal(ui.node('row_0').label, '不能跳过的作业')
  assert.equal(ui.node('previous'), undefined)
  assert.equal(ui.node('urgent').checked, 1)
  await ui.show('next', '', three, [urgent(1), list([assignment], 3, 2)])
  await ui.show('next', '', three, [urgent(2), list([assignment], 3)])
  await ui.show('previous', '', summary, [urgent(0), first])
  assert.equal(ui.node('previous'), undefined)
})

test('重新排序和计时保留同一条记录的卡片标识，重复记录各自独立', async t => {
  let now = time - 120_000
  t.mock.method(Date, 'now', () => now)
  const ui = chaoxingPage()
  const other = { ...assignment, course: '材料', title: '课堂练习', deadline: time + 60_000 }
  const initial = list([assignment, assignment, assignment, other])
  const sorted = list([other, assignment, assignment, assignment])
  const cards = frame => frame.sections.filter(s => s.nodes[0].type === 'record').map(s => s.id)
  const first = cards(await ui.show('', '', summary, [assignments(), initial]))
  assert.equal(new Set(first).size, 4)
  const next = cards(await ui.show('order', '1', summary, [assignments(0, 'course'), sorted]))
  assert.deepEqual(next, [first[3], ...first.slice(0, 3)])
  now += 60_000
  assert.deepEqual(cards(await ui.show('@tick', '', summary, [assignments(0, 'course'), sorted])), next)
  assert.equal(ui.node('row_1').badge, '剩余 1 分钟')
})
