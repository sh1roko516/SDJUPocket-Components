import type { GridCell, PageFrame, PageNode } from '@sdjupocket/sdk/page'
import type { ScheduleCourse, ScheduleReply } from '@sdjupocket/sdk/schedule'
import { chronological, conflicts, period } from '../shared'
import { button, check, current, frame, section, shorten, type CalendarData, type Detail, type Week, type WeekData } from './view'

const days = Array.from('一二三四五六日', day => '周' + day)
const dayMs = 86_400_000
const midnight = (date: string) => Date.parse(date + 'T00:00:00Z')
const monday = (start: string, week: number) => midnight(start) + (week - 1) * 7 * dayMs
const date = (value: number) => new Date(value).toISOString().slice(0, 10)

export function coordinates(value: string): [number, number] {
  check(/^(?:[0-9]|1[0-5]),[0-6]$/.test(value))
  return [Number(value.split(',')[0]), Number(value.slice(-1))]
}

export function weekState({ data: { week, weeks }, version }: WeekData): Week {
  return { week, weeks, version }
}

function today() {
  const now = new Date()
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
}

function at({ courses }: ScheduleReply, row: number, col: number) {
  return courses.filter(item => item.day === col + 1 && item.first <= row + 1 && item.last >= row + 1)
    .sort(chronological)
}

// Split overlapping lessons only where the group changes. A long lesson stays
// tappable on either side of an overlap, and no course masks another.
function cells(data: ScheduleReply, clashes: Set<string>): GridCell[] {
  const result: GridCell[] = []
  for (let col = 0; col < 7; col++) {
    const inDay = data.courses.filter(course => course.day === col + 1)
    const bounds = [...new Set(inDay.flatMap(item => [item.first - 1, item.last]))].sort((a, b) => a - b)
    for (let i = 0; i + 1 < bounds.length; i++) {
      const row = bounds[i]
      const items = at(data, row, col)
      if (!items.length) continue
      const first = items[0]
      const overlap = items.length > 1
      result.push({
        row, col, span: bounds[i + 1] - row,
        label: overlap ? `${items.length} 门课` : first.name,
        hint: overlap ? '时间冲突' : first.room,
        tone: clashes.has(first.id) ? 'urgent' : 'accent',
      })
    }
  }
  return result
}

export function weekly(reply: WeekData, notice = ''): PageFrame {
  const { data, cache } = reply
  const { term, start, week, weeks, courses } = data
  const first = monday(start, week)
  const currentDay = (today() - first) / dayMs
  const clashes = conflicts(courses)
  const nodes: PageNode[] = [
    { id: 'week', type: 'pager', index: week, count: weeks, label: `第 ${week} 周` },
    button('rules', '课表规则', `${term} · 共 ${weeks} 周`),
  ]
  if (notice) nodes.push({ id: 'notice', type: 'text', label: shorten(notice) })
  if (!courses.length) nodes.push({ id: 'message', type: 'text', label: '本周无课', hint: '点按空格可添加自定义课程' })
  return frame({ ...weekState(reply), screen: 'week' },
    section('week_view', '', ...nodes),
    section('table', '', {
      id: 'grid', type: 'grid', label: '周课表',
      columns: days.map((day, col) => `${day} / ${new Date(first + col * dayMs).getUTCDate()}`),
      rows: Array.from({ length: 16 }, (_, i) => String(i + 1)), cells: cells(data, clashes),
      ...(currentDay >= 0 && currentDay < 7 ? { activeColumn: currentDay } : {}),
    }),
    section('overview', '', {
      id: 'totals', type: 'metrics', label: '本周概览', labels: ['教学周', '上课次数', '冲突课次'],
      values: [`第 ${week} 周`, String(courses.length), String(clashes.size)],
    }, button('refresh', '刷新本周', `${cache ? '已读取缓存' : '已读取来源'} · ${date(first)} 至 ${date(first + 6 * dayMs)}`)),
  )
}

export function occupied(reply: WeekData, row: number, col: number, selected?: number): PageFrame | undefined {
  const list = at(reply.data, row, col)
  const state = weekState(reply)
  if (selected === undefined && list.length > 1) {
    return frame({ ...state, screen: 'conflicts', row, col },
      section('conflict_view', '时间冲突',
        { id: 'clashes', type: 'text', label: `${days[col]}第 ${row + 1} 节 · 共 ${list.length} 门课` },
        button('back', '返回周课表')),
      ...list.map((entry, i) => section('option_' + i, '',
        button('pick_' + i, entry.name, [period(entry), entry.room, entry.teacher].filter(Boolean).join(' · ')))),
    )
  }
  if (selected !== undefined) check(Number.isInteger(selected) && selected >= 0 && selected < list.length)
  const lesson = list[selected ?? 0]
  if (!lesson) return
  const custom = Object.prototype.hasOwnProperty.call(reply.custom, lesson.id) ? reply.custom[lesson.id] : undefined
  return detail({ ...state, screen: 'detail', lesson, custom, conflict: selected === undefined ? undefined : { row, col } })
}

export function detail(view: Detail) {
  const { lesson, custom, week } = view
  const actions = custom ? [button('manage_custom', '管理这条自定义课程', '修改课程和周次，或停用、删除规则')] : [
    button('edit', '编辑本次课程'),
    button('edit_all', '编辑整门课程', '调整本学期该课程的名称、教师和地点'),
    button('hide', '隐藏本次课程'),
    button('hide_all', '隐藏整门课程'),
  ]
  return frame(view, section('detail_view', '课程详情', {
    id: 'lesson', type: 'record', label: lesson.name, hint: `第 ${week} 周 · ${period(lesson)}`,
    detail: `${lesson.room || '地点待定'} · ${lesson.teacher || '教师待定'}`,
    badge: custom ? '自定义' : '',
  }), section('actions', '显示规则', ...actions, button('overlap', '在该时段添加课程')),
  section('detail_footer', '', button('back', view.conflict ? '返回冲突列表' : '返回周课表')))
}

const monthIndex = (timestamp: number) => {
  const d = new Date(timestamp)
  return d.getUTCFullYear() * 12 + d.getUTCMonth()
}

export function calendar(view: Week, data: CalendarData, month?: number): PageFrame {
  const { term, start, weeks, counts } = data
  const origin = midnight(start)
  const first = monthIndex(origin)
  const last = monthIndex(origin + (weeks * 7 - 1) * dayMs)
  const shown = month ?? monthIndex(monday(start, view.week) + 3 * dayMs)
  check(shown >= first && shown <= last)
  const rows: string[] = []
  const cells: GridCell[] = []
  const currentDay = today()
  let firstWeek = 0
  for (let week = 1; week <= weeks; week++) {
    const startOfWeek = monday(start, week)
    if (monthIndex(startOfWeek) > shown || monthIndex(startOfWeek + 6 * dayMs) < shown) continue
    if (!firstWeek) firstWeek = week
    const row = rows.length
    rows.push(String(week))
    for (let col = 0; col < 7; col++) {
      const stamp = startOfWeek + col * dayMs
      if (monthIndex(stamp) !== shown) continue
      const count = counts[week - 1]?.[col]
      const label = currentDay === stamp ? '今天' : String(new Date(stamp).getUTCDate())
      const hint = count === undefined ? '未读' : count ? count + '次' : '无课'
      cells.push({ row, col, label, hint, tone: count ? 'accent' : 'normal' })
    }
  }
  return frame({ ...current(view), screen: 'calendar', month: shown, firstWeek },
    section('calendar_view', '教学日历',
      { id: 'month', type: 'pager', label: `${Math.floor(shown / 12)} 年 ${shown % 12 + 1} 月`,
        index: shown - first + 1, count: last - first + 1 },
      { id: 'term', type: 'text', label: term, hint: '左侧为教学周。点按日期打开该周课表，未读周将在打开后统计课次。' }),
    section('dates', '', { id: 'calendar', type: 'grid', label: '选择教学周', rows, columns: days, cells, empty: 0 }),
    section('calendar_footer', '', button('back', `返回第 ${view.week} 周`)))
}
