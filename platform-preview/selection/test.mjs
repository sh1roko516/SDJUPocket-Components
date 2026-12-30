import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const file = name => readFileSync(new URL('../../dist/selection/page.selection/' + name, import.meta.url))
const script = file('main.js').toString('base64')
const provider = 'school.sdju'
const session = 'sdju.jwgl.session@1'
const math = {
  id: 'M101', name: '高等数学', teacher: '林老师', time: '周一 1–2 节',
  credits: 3, remaining: 3, selected: false, conflict: false,
}
const physics = { ...math, id: 'P102', name: '大学物理', teacher: '陈老师', credits: 2, remaining: 2 }
const full = { ...math, id: 'C103', name: '程序设计', teacher: '吴老师', time: '周二 3–4 节', remaining: 0 }
const design = { ...math, id: 'D104', name: '工程制图', teacher: '周老师', time: '周三 5–6 节', credits: 4, remaining: 8 }
const language = { ...math, id: 'L105', name: '大学英语', teacher: '许老师', time: '周四 3–4 节', credits: 2, remaining: 1 }
const snapshot = (...courses) => ({ term: '模拟春季学期', limit: 6, courses })
const initial = snapshot(math, physics, full, design, language)
const chosen = snapshot({ ...math, selected: true, remaining: 2 }, { ...physics, conflict: true }, full, design, language)
const ok = value => JSON.stringify({ ok: true, value })
const denied = JSON.stringify({ ok: false, error: 'revoked' })
let sequence = 0

// Each invocation uses a fresh copy of the compiled module. Check every bridge message, including order.
function page() {
  let frame
  const node = id => frame.sections.flatMap(section => section.nodes).find(item => item.id === id)
  async function show(data, target = '', value = '', expectedAction, proposalReply = ok(null)) {
    const { invoke } = await import(`data:text/javascript;base64,${script}#${++sequence}`)
    const payload = JSON.stringify({ state: target ? frame.state : '', target, value })
    const messages = []
    const expected = [{ op: 'query', session, operation: 'demo.selection.read', params: '{}' }]
    if (expectedAction) expected.push({
      op: 'propose', session, operation: 'demo.selection.' + expectedAction,
      params: JSON.stringify({ id: target.split('_')[1].toUpperCase() }),
    })
    const run = invoke({ kind: 'page', settings: {}, capability: '', payload }, raw => {
      const message = JSON.parse(raw)
      messages.push(message)
      if (message.op === 'query') return data === null ? denied : ok(typeof data === 'string' ? data : JSON.stringify(data))
      if (message.op === 'propose') return proposalReply
      assert.equal(message.op, 'render')
      return ok(null)
    })
    if (proposalReply === denied) {
      await assert.rejects(run, { code: 'revoked' })
      assert.deepEqual(messages, expected)
      return
    }
    assert.equal(await run, 'rendered')
    frame = messages.pop()
    assert.equal(frame.op, 'render')
    assert.deepEqual(messages, expected)
    assert.deepEqual(frame.sections[0].nodes, [node('tab')])
    assert.deepEqual(node('tab').options, ['选课', '已选'])
    assert.equal(frame.state, String(node('tab').selected))
    return frame
  }
  return { node, show }
}

test('独立安装包只声明模拟教务的一个查询和两个操作', () => {
  assert.deepEqual(JSON.parse(file('manifest.json')), {
    format: 6, kind: 'extension', id: 'page.selection', name: '模拟选课', version: '1.0.0',
    entry: 'main.js', execution: 'page@1', dependencies: { [provider]: '1.0.0' },
    permissions: ['school.query', 'school.action'],
    requests: [
      { provider, session, operation: 'demo.selection.read' },
      { provider, session, operation: 'demo.selection.add', mode: 'action' },
      { provider, session, operation: 'demo.selection.drop', mode: 'action' },
    ],
    settings: [], inputs: [], samples: [], requires: [], provides: [],
  })
})

test('首屏、切换、计时和重新查询只读取课程，区分没有课程和没有已选课程', async () => {
  const ui = page()
  const first = await ui.show(initial)
  assert.equal(ui.node('tab').selected, 0)
  assert.deepEqual(ui.node('totals').values, ['0', '0', '6'])
  assert.match(ui.node('term').label, /模拟春季学期.*无截止时间.*不影响真实选课/)
  assert.deepEqual(first.sections[2].nodes, [
    { id: 'course_m101', type: 'record', label: math.name, hint: 'M101 · 林老师 · 3 学分', detail: math.time, badge: '余 3 名' },
    { id: 'add_m101', type: 'button', label: '选课 · 高等数学' },
  ])
  assert.equal(ui.node('course_c103').badge, '已满')
  assert.equal(ui.node('add_c103'), undefined)
  await ui.show(initial, 'tab', '1')
  assert.match(ui.node('message').label, /还没有已选课程/)
  assert.equal(ui.node('course_m101'), undefined)
  for (const target of ['refresh', '@tick', '@refresh']) {
    await ui.show(initial, target)
    assert.equal(ui.node('tab').selected, 1)
  }
  await ui.show(snapshot(), 'tab', '0')
  assert.equal(ui.node('message').label, '本学期暂无课程')
  assert.deepEqual(await ui.show(initial, 'refresh'), first)
})

test('选退课按钮各提议一次，确认前不改数据，确认后的新页面重新查询并回到选课', async () => {
  const ui = page()
  const first = await ui.show(initial)
  assert.deepEqual(await ui.show(initial, 'add_m101', '', 'add'), first)
  assert.deepEqual(await ui.show(initial, 'refresh'), first)
  await ui.show(chosen)
  assert.deepEqual(ui.node('totals').values, ['1', '3', '6'])
  assert.equal(ui.node('course_m101').badge, '已选')
  assert.equal(ui.node('course_p102').badge, '时间冲突')
  assert.equal(ui.node('course_d104').badge, '超出学分上限')
  for (const id of ['add_m101', 'drop_m101', 'add_p102', 'add_d104']) assert.equal(ui.node(id), undefined)
  assert.equal(ui.node('add_l105').type, 'button')
  const selected = await ui.show(chosen, 'tab', '1')
  assert.equal(ui.node('drop_m101').label, '退课 · 高等数学')
  assert.equal(ui.node('course_p102'), undefined)
  assert.deepEqual(await ui.show(chosen, 'drop_m101', '', 'drop'), selected)
  assert.deepEqual(await ui.show(initial), first)
})

test('学分正好达到上限可选，已选满员课程可退，过时或跨标签的按钮不会触发提议', async () => {
  const ui = page()
  const last = snapshot({ ...design, selected: true }, language)
  await ui.show(last)
  assert.equal(ui.node('add_l105').type, 'button')
  await ui.show(snapshot(...last.courses.toReversed()), 'add_l105', '', 'add')
  await ui.show(snapshot(...last.courses, { ...physics, selected: true }), 'add_l105')
  assert.equal(ui.node('add_l105'), undefined)
  await ui.show(initial, 'refresh')
  for (const change of [{ remaining: 0 }, { selected: true }, { conflict: true }, { credits: 7 }]) {
    await ui.show(snapshot({ ...math, ...change }), 'add_m101')
    assert.equal(ui.node('add_m101'), undefined)
  }
  await ui.show(chosen, 'drop_m101')
  await ui.show(snapshot({ ...math, selected: true, remaining: 0 }), 'tab', '1')
  assert.equal(ui.node('drop_m101').type, 'button')
  await ui.show(initial, 'drop_m101')
  await ui.show(initial, 'add_m101')
  assert.equal(ui.node('add_m101'), undefined)
})

test('长标签和编号仍能完整显示，超出模拟列表容量时不允许操作', async () => {
  const ui = page()
  const field = '测'.repeat(48)
  const courses = Array.from({ length: 12 }, (_, i) => ({
    ...math, id: 'M' + String(i).padStart(23, '0'), name: field, teacher: field, time: field,
  }))
  const frame = await ui.show(snapshot(...courses))
  assert.ok(Buffer.byteLength(JSON.stringify(frame)) <= 16384)
  assert.equal(ui.node('add_' + courses[11].id.toLowerCase()).label, '选课 · ' + field)
  await ui.show(snapshot(...courses, math), 'refresh')
  assert.equal(ui.node('message').label, '模拟课程数据异常')
  assert.equal(ui.node('add_m101'), undefined)
})

test('查询撤权或数据损坏时清除过期内容，避免重复编号、无效数值或控制字符误导用户', async () => {
  const ui = page()
  await ui.show(initial)
  await ui.show(null, 'add_m101')
  assert.match(ui.node('message').hint, /授权/)
  assert.equal(ui.node('course_m101'), undefined)
  const invalid = [
    '{', 'null', { ...initial, limit: 0 }, snapshot(math, math), snapshot(null),
    ...[{ id: 'm101' }, { name: '高数\n确认' }, { time: '' }, { credits: 1.5 }, { remaining: -1 },
      { selected: 'false' }, { conflict: 0 }].map(change => snapshot({ ...math, ...change })),
  ]
  for (const data of invalid) {
    await ui.show(data, 'add_m101')
    assert.equal(ui.node('message').label, '模拟课程数据异常')
    assert.equal(ui.node('add_m101'), undefined)
    assert.equal(ui.node('totals'), undefined)
  }
  await ui.show(initial, 'refresh')
  assert.equal(ui.node('add_m101').type, 'button')
})

test('非按钮输入和拒绝提议不会自动重试或显示已选', async () => {
  const ui = page()
  await ui.show(initial)
  await assert.rejects(ui.show(initial, 'add_m101', '1'), TypeError)
  await ui.show(initial, 'add_m101', '', 'add', denied)
  await ui.show(initial, 'refresh')
  assert.deepEqual(ui.node('totals').values, ['0', '0', '6'])
})
