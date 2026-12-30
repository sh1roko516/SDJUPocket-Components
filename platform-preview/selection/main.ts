import { ServiceError } from '@sdjupocket/sdk'
import { definePage, type PageEvent, type PageFrame, type PageNode, type PageSection } from '@sdjupocket/sdk/page'

const session = 'sdju.jwgl.session@1'
interface Course {
  id: string
  name: string
  teacher: string
  time: string
  credits: number
  remaining: number
  selected: boolean
  conflict: boolean
}

interface Snapshot {
  term: string
  limit: number
  courses: Course[]
}

function label(value: unknown, max = 48): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value
    && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
}

function decode(text: string): Snapshot {
  const data: Snapshot = JSON.parse(text)
  // Keep the whole demo list inside one frame. Never truncate a course name or reuse an action ID.
  if (!data || !label(data.term, 32) || !Number.isSafeInteger(data.limit) || data.limit <= 0
    || !Array.isArray(data.courses) || data.courses.length > 12) throw new TypeError('Invalid selection')
  const ids = new Set<string>()
  for (const course of data.courses) {
    if (!course || typeof course.id !== 'string' || !/^[A-Z][A-Z0-9]{0,23}$/.test(course.id) || ids.has(course.id)
      || !label(course.name) || !label(course.teacher) || !label(course.time)
      || !Number.isSafeInteger(course.credits) || course.credits <= 0
      || !Number.isSafeInteger(course.remaining) || course.remaining < 0
      || typeof course.selected !== 'boolean' || typeof course.conflict !== 'boolean') {
      throw new TypeError('Invalid course')
    }
    ids.add(course.id)
  }
  return data
}

function tab({ target, state, value }: PageEvent): string {
  if (!state && (!target || target === '@refresh' || target === '@tick')) return '0'
  if (state === '0' || state === '1') {
    if (target === 'tab' && (value === '0' || value === '1')) return value
    if (target !== 'tab' && !value) return state
  }
  throw new TypeError('Invalid selection event')
}

function render(state: string, body: PageSection[]): PageFrame {
  return { op: 'render', state, sections: [
    { id: 'navigation', title: '', nodes: [
      { id: 'tab', type: 'tabs', label: '模拟选课', options: ['选课', '已选'], selected: Number(state) },
    ] },
    ...body,
    { id: 'actions', title: '', nodes: [{ id: 'refresh', type: 'button', label: '重新查询' }] },
  ] }
}

function notice(label: string, hint: string): PageSection {
  return { id: 'notice', title: '', nodes: [{ id: 'message', type: 'text', label, hint }] }
}

function status(course: Course, available: number): string {
  if (course.selected) return '已选'
  if (!course.remaining) return '已满'
  if (course.conflict) return '时间冲突'
  if (course.credits > available) return '超出学分上限'
  return ''
}

export const invoke = definePage({
  async render(ctx, event) {
    const state = tab(event)
    let data: Snapshot
    try {
      data = decode(await ctx.session.query(session, 'demo.selection.read', {}))
    } catch (error) {
      if (error instanceof ServiceError) {
        return render(state, [notice('暂时无法查询模拟课程', '请检查模拟会话和查询授权后重试。')])
      }
      if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error
      return render(state, [notice('模拟课程数据异常', '请重新查询后再选课。')])
    }

    const selected = data.courses.filter(course => course.selected)
    const credits = selected.reduce((sum, course) => sum + course.credits, 0)
    const body: PageSection[] = [{ id: 'overview', title: '', nodes: [
      { id: 'totals', type: 'metrics', label: '选课概览', labels: ['已选门数', '已选学分', '学分上限'],
        values: [String(selected.length), String(credits), String(data.limit)] },
      { id: 'term', type: 'text', label: `${data.term} · 无截止时间 · 不影响真实选课` },
    ] }]
    const enrolled = state === '1'
    const courses = enrolled ? selected : data.courses
    if (!courses.length) body.push(enrolled
      ? notice('还没有已选课程', '切换到「选课」挑选一门课程。')
      : notice('本学期暂无课程', '可稍后重新查询。'))

    for (const course of courses) {
      const key = course.id.toLowerCase()
      const badge = status(course, data.limit - credits)
      const nodes: PageNode[] = [{
        id: 'course_' + key, type: 'record', label: course.name,
        hint: `${course.id} · ${course.teacher} · ${course.credits} 学分`, detail: course.time,
        badge: badge || `余 ${course.remaining} 名`,
      }]
      if (enrolled || !badge) {
        const id = (enrolled ? 'drop_' : 'add_') + key
        nodes.push({ id, type: 'button', label: (enrolled ? '退课 · ' : '选课 · ') + course.name })
        // Recheck the clicked button against the latest query. Only the host can confirm and apply it.
        if (event.target === id) {
          await ctx.session.propose(session, enrolled ? 'demo.selection.drop' : 'demo.selection.add', { id: course.id })
        }
      }
      body.push({ id: 'card_' + key, title: '', nodes })
    }
    return render(state, body)
  },
})
