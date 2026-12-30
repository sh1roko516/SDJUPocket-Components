import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const file = (version, name) => readFileSync(new URL(`../../dist/review/${version}/${name}`, import.meta.url))
let invocation = 0

// Recreate the module per interaction. The caller supplies a separate storage map per version.
function page(version, storage = new Map()) {
  const source = file(version, 'main.js').toString('base64')
  let state = ''
  let sections = []
  const nodes = () => sections.flatMap(section => section.nodes)
  const node = id => nodes().find(item => item.id === id)

  async function send(target = '', value = '') {
    const { invoke } = await import(`data:text/javascript;base64,${source}#${++invocation}`)
    const payload = JSON.stringify({ state: target ? state : '', target, value })
    let frame
    const result = await invoke({ kind: 'page', capability: '', settings: {}, payload }, raw => {
      assert.equal(frame, undefined, 'The frame must be the last exchange')
      const message = JSON.parse(raw)
      if (message.op === 'get') return JSON.stringify({ ok: true, value: storage.get(message.key) ?? null })
      if (message.op === 'set') {
        assert.ok(Buffer.byteLength(message.value) <= 2048)
        storage.set(message.key, message.value)
      } else {
        assert.ok(['render', 'patch'].includes(message.op))
        frame = message
      }
      return JSON.stringify({ ok: true, value: null })
    })
    assert.equal(result, 'rendered')
    if (frame.op === 'render') {
      sections = frame.sections
    } else {
      assert.ok(target)
      for (const change of frame.changes) {
        const previous = node(change.id)
        assert.equal(previous?.type, change.type, `Invalid replacement for ${change.id}`)
        const owner = sections.find(section => section.nodes.includes(previous))
        owner.nodes[owner.nodes.indexOf(previous)] = change
      }
    }
    state = frame.state
    return frame.op
  }
  return { send, node, nodes, titles: () => sections.map(section => section.title) }
}

test('两版使用相同身份和权限，只有版本字段变化', () => {
  const old = JSON.parse(file('1.0.0', 'manifest.json'))
  const current = JSON.parse(file('1.1.0', 'manifest.json'))
  assert.equal(old.version, '1.0.0')
  assert.deepEqual(current, { ...old, version: '1.1.0' })
  assert.equal(current.id, 'pocket.review')
  assert.equal(current.format, 6)
  assert.equal(current.execution, 'page@1')
  assert.deepEqual(current.permissions, ['local.storage'])
})

test('宿主按版本保存 round 时，切回旧版恢复原清单', async () => {
  const old = new Map()
  const current = new Map()
  const checklist = page('1.0.0', old)
  await checklist.send()
  assert.deepEqual(checklist.titles(), ['复习清单'])
  assert.equal(checklist.node('summary').label, '已完成 0 / 3 项')
  assert.equal(await checklist.send('math', '1'), 'patch')
  assert.equal(checklist.node('summary').label, '已完成 1 / 3 项')
  const board = page('1.1.0', current)
  await board.send()
  assert.equal(board.node('time').value, 0)
  await board.send('reading', '1')
  assert.notEqual(old.get('round'), current.get('round'))
  const restored = page('1.0.0', old)
  await restored.send()
  assert.equal(restored.node('math').checked, 1)
  assert.equal(restored.node('english').checked, 0)
  assert.equal(restored.node('summary').label, '已完成 1 / 3 项')
  await restored.send('math', '0')
  assert.equal(restored.node('summary').label, '已完成 0 / 3 项')
})

test('按预计分钟计算目标，分组按任务计数，重开时只保留目标和进度', async () => {
  const storage = new Map()
  const board = page('1.1.0', storage)
  await board.send()
  assert.deepEqual(board.titles(), ['本轮目标', '复习看板', '高等数学', '大学英语', '大学物理', ''])
  assert.equal(board.node('restart').enabled, 0)
  assert.equal(await board.send('limits', '1'), 'patch')
  assert.equal(board.node('time').value, 33)
  assert.equal(board.node('time').label, '10 / 30 分钟')
  assert.equal(board.node('progress_math').value, 33)
  assert.equal(board.node('progress_english').value, 0)
  assert.equal(await board.send('goal', '1'), 'patch')
  assert.equal(board.node('time').value, 17)
  assert.equal(board.node('progress_math').value, 33)
  const saved = storage.get('round')
  assert.equal(await board.send('detail_math'), 'render')
  assert.ok(board.node('tip_limits'))
  await board.send('group', '1')
  assert.deepEqual(board.titles().slice(2, 5), ['回顾', '练习', '订正'])
  assert.equal(board.node('tip_limits'), undefined)
  assert.equal(board.node('progress_recall').value, 33)
  assert.equal(board.node('limits').checked, 1)
  await board.send('filter', '2')
  await board.send('detail_recall')
  assert.ok(board.node('tip_limits'))
  assert.equal(board.node('tip_contrast'), undefined)
  assert.deepEqual([...storage], [['round', saved]])
  await board.send()
  assert.equal(board.node('time').label, '10 / 60 分钟')
  assert.equal(board.node('limits').checked, 1)
  assert.equal(board.node('group').selected, 0)
  assert.equal(board.node('filter').selected, 0)
  assert.equal(board.node('tip_limits'), undefined)
})

test('筛选后移除任务和空组，完成所有任务后显示完整用时，进度最多 100%', async () => {
  const board = page('1.1.0')
  await board.send()
  await board.send('limits', '1')
  await board.send('filter', '2')
  assert.equal(board.node('progress_math').value, 33)
  assert.equal(board.node('progress_english'), undefined)
  assert.equal(await board.send('limits', '0'), 'render')
  assert.equal(board.node('message').label, '还没有完成的任务')
  assert.equal(board.node('restart').enabled, 0)
  await board.send('filter', '1')
  const tasks = board.nodes().filter(item => item.type === 'toggle')
  assert.equal(tasks.length, 9)
  for (const task of tasks) {
    assert.equal(await board.send(task.id, '1'), 'render')
    assert.equal(board.node(task.id), undefined)
  }
  assert.equal(board.node('message').label, '本轮任务已全部完成')
  assert.equal(board.node('time').label, '90 / 30 分钟')
  assert.equal(board.node('time').value, 100)
  await board.send('goal', '2')
  await board.send('filter', '0')
  await board.send('verify', '0')
  assert.equal(board.node('time').label, '85 / 90 分钟')
  assert.equal(board.node('time').value, 94)
})

test('重置可取消，期间切换目标会关闭确认，确认后保留目标', async () => {
  const board = page('1.1.0')
  await board.send()
  await board.send('reading', '1')
  await board.send('restart')
  await board.send('cancel')
  assert.equal(board.node('reading').checked, 1)
  await board.send('restart')
  assert.equal(await board.send('goal', '1'), 'render')
  assert.equal(board.node('reset'), undefined)
  await board.send('filter', '2')
  await board.send('restart')
  await board.send('reset')
  assert.equal(board.node('filter').selected, 0)
  assert.equal(board.node('restart').enabled, 0)
  await board.send()
  assert.equal(board.node('time').label, '0 / 60 分钟')
  assert.equal(board.node('reading').checked, 0)
})

test('拒绝损坏的进度，保留原记录', async () => {
  for (const [version, raw] of [
    ['1.0.0', '11x'], ['1.1.0', '100'], ['1.1.0', '{"minutes":30,"done":["missing"]}'],
    ['1.1.0', '{"minutes":30,"done":["limits","limits"]}'],
  ]) {
    const storage = new Map([['round', raw]])
    await assert.rejects(page(version, storage).send(), /Invalid review/)
    assert.equal(storage.get('round'), raw)
  }
})
