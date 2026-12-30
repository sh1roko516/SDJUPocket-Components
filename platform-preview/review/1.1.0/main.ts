import { definePage, type PageNode, type PageSection } from '@sdjupocket/sdk/page'
import { courses, stages, tasks, type Task } from './tasks'

const goals = [30, 60, 90]
const filters = ['全部', '待完成', '已完成']
const groups = ['按课程', '按阶段']

// Only the target and checked task IDs survive closing the page.
interface Plan { minutes: number, done: string[] }
interface View { group: number, filter: number, detail: string, confirm: boolean }

function readPlan(saved: string | null): Plan {
  if (saved === null) return { minutes: goals[0], done: [] }
  const plan: Plan = JSON.parse(saved)
  if (!plan || !goals.includes(plan.minutes) || !Array.isArray(plan.done) ||
    new Set(plan.done).size !== plan.done.length || plan.done.some(id => !tasks.some(task => task.id === id))) {
    throw new Error('Invalid review plan')
  }
  return plan
}

function minutes(items: Task[]) {
  return items.reduce((total, task) => total + task.minutes, 0)
}

function goalSection(plan: Plan): PageSection {
  const total = minutes(tasks.filter(task => plan.done.includes(task.id)))
  const remaining = plan.minutes - total
  return {
    id: 'round', title: '本轮目标', nodes: [
      {
        type: 'progress', id: 'time', label: `${total} / ${plan.minutes} 分钟`,
        hint: `按已完成的 ${plan.done.length} 项估算 · ${remaining > 0 ? `还差 ${remaining} 分钟` : '已达标'}`,
        value: Math.min(100, Math.round(total * 100 / plan.minutes)),
      },
      {
        type: 'choice', id: 'goal', label: '目标时长',
        options: goals.map(n => `${n} 分钟`), selected: goals.indexOf(plan.minutes),
      },
    ],
  }
}

function board(plan: Plan, view: View): PageSection[] {
  const sections: PageSection[] = []
  const byCourse = view.group === 0
  for (const [id, title] of Object.entries(byCourse ? courses : stages)) {
    const group = tasks.filter(task => (byCourse ? task.course : task.stage) === id)
    const pending = group.filter(task => !plan.done.includes(task.id))
    const visible = group.filter(task => !view.filter || plan.done.includes(task.id) === (view.filter === 2))
    if (!visible.length) continue

    // Keep the group denominator constant when filtering completed or pending tasks.
    const count = group.length - pending.length
    const nodes: PageNode[] = [{
      type: 'progress', id: `progress_${id}`, value: Math.round(count * 100 / group.length),
      label: `已完成 ${count} / ${group.length} 项`,
      hint: pending.length ? `剩余约 ${minutes(pending)} 分钟` : '本组已完成',
    }]
    for (const task of visible) {
      nodes.push({
        type: 'toggle', id: task.id, label: task.topic, checked: plan.done.includes(task.id) ? 1 : 0,
        hint: `${byCourse ? stages[task.stage] : courses[task.course]} · ${task.minutes} 分钟`,
      })
    }
    const open = view.detail === id
    nodes.push({ type: 'button', id: `detail_${id}`, label: `${open ? '收起' : '展开'}${title}要点` })
    if (open) {
      for (const task of visible) {
        nodes.push({ type: 'text', id: `tip_${task.id}`, label: task.topic, hint: task.tip })
      }
    }
    sections.push({ id, title, nodes })
  }
  if (!sections.length) {
    sections.push({ id: 'empty', title: '', nodes: [{
      type: 'text', id: 'message', label: view.filter === 1 ? '本轮任务已全部完成' : '还没有完成的任务',
      hint: '选择「全部」查看九项任务。',
    }] })
  }
  return sections
}

function controls(plan: Plan, view: View): PageSection {
  return {
    id: 'actions', title: '', nodes: view.confirm ? [
      { type: 'text', id: 'warning', label: `清除本轮 ${plan.done.length} 项完成记录？`, hint: '保留目标时长。' },
      { type: 'button', id: 'cancel', label: '继续本轮' },
      { type: 'button', id: 'reset', label: '确认清除进度' },
    ] : [
      { type: 'button', id: 'restart', label: '开始新一轮', enabled: plan.done.length ? 1 : 0 },
    ],
  }
}

export const invoke = definePage({
  async render({ storage }, { state, target, value }) {
    const plan = readPlan(await storage.get('round'))
    const view: View = state ? JSON.parse(state) : { group: 0, filter: 0, detail: '', confirm: false }
    const task = tasks.find(item => item.id === target)
    const wasConfirming = view.confirm
    view.confirm = false
    if (target === 'goal') {
      plan.minutes = goals[Number(value)]
    } else if (target === 'group' || target === 'filter') {
      view[target] = Number(value)
      view.detail = ''
    } else if (target.startsWith('detail_')) {
      const group = target.slice('detail_'.length)
      view.detail = view.detail === group ? '' : group
    } else if (task) {
      plan.done = plan.done.filter(id => id !== task.id)
      if (value === '1') plan.done.push(task.id)
    } else if (target === 'restart') {
      view.confirm = true
    } else if (target === 'reset' && wasConfirming) {
      plan.done = []
      view.filter = 0
      view.detail = ''
    } else if (target && target !== 'cancel') {
      throw new Error('Unknown review action')
    }
    if (!goals.includes(plan.minutes) || !groups[view.group] || !filters[view.filter]) {
      throw new Error('Invalid review option')
    }
    if (task || target === 'goal' || target === 'reset') await storage.set('round', JSON.stringify(plan))

    const next = JSON.stringify(view)
    const goal = goalSection(plan)
    if (target === 'goal' && !wasConfirming) return { op: 'patch', state: next, changes: goal.nodes }

    const sections = board(plan, view)
    const actions = controls(plan, view)
    // A filtered toggle can remove its own row or the entire group. Only patch a stable layout.
    if (task && !view.filter && !wasConfirming) {
      const group = sections.find(item => item.id === (view.group === 0 ? task.course : task.stage))!
      const changes = group.nodes.filter(node => node.type === 'progress' || node.id === task.id)
      return { op: 'patch', state: next, changes: [goal.nodes[0], ...changes, ...actions.nodes] }
    }
    return {
      op: 'render', state: next, sections: [
        goal,
        { id: 'board', title: '复习看板', nodes: [
          { type: 'choice', id: 'group', label: '分组方式', options: groups, selected: view.group },
          { type: 'choice', id: 'filter', label: '任务状态', options: filters, selected: view.filter },
        ] },
        ...sections, actions,
      ],
    }
  },
})
