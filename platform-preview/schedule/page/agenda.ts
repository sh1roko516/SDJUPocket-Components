import type { GridCell, PageFrame, PageNode } from '@sdjupocket/sdk/page'
import type { ScheduleCourse, ScheduleReply } from '@sdjupocket/sdk/schedule'
import { chronological, period, times, timeRange, unusualTime } from '../shared'
import { button, check, current, frame, section, shorten, type CalendarData, type Detail, type Week, type WeekData } from './view'

const days = Array.from('一二三四五六日', day => '周' + day)
export const dayMs = 86_400_000
export const campusOffset = 8 * 3_600_000
const midnight = (date: string) => Date.parse(date + 'T00:00:00Z')
const monday = (start: string, week: number) => midnight(start) + (week - 1) * 7 * dayMs

function date(value: number) {
  const d = new Date(value)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`
}

export function semester(term: string) {
  const match = /^(\d{4})-(\d{4})学年第([12])学期$/.exec(term)
  if (!match) return { short: term, long: term, year: term }
  const [, first, last, n] = match
  const now = new Date(campusDay())
  const currentYear = now.getUTCFullYear() - (now.getUTCMonth() < 8 ? 1 : 0)
  const short = n === '1' ? '第一学期' : '第二学期'
  const years = `${first}–${last}`
  return { short, year: years + ' 学年', long: currentYear === Number(first) ? short : years + ' ' + short }
}

export function coordinates(value: string): [number, number] {
  check(/^(?:[0-9]|1[0-5]),[0-6]$/.test(value))
  return [Number(value.split(',')[0]), Number(value.slice(-1))]
}

export function weekState({ data: { week, weeks, start, term, terms }, version }: WeekData): Week {
  return { week, weeks, version, start, ...(terms && { term }) }
}

// Represent Beijing civil dates on the same UTC-midnight axis as term.start.
export function campusDay(now = Date.now()) {
  return Math.floor((now + campusOffset) / dayMs) * dayMs
}

export function currentWeek(start: string, weeks: number): number {
  const week = Math.floor((campusDay() - midnight(start)) / (7 * dayMs)) + 1
  return week >= 1 && week <= weeks ? week : 1
}

// The same connected group is drawn and opened as a whole, including chains
// where A overlaps B and B overlaps C but A does not meet C.
function groups(data: ScheduleReply, col: number) {
  const blocks: { first: number, last: number, courses: ScheduleCourse[] }[] = []
  for (const item of data.courses.filter(course => course.day === col + 1).sort(chronological)) {
    const prior = blocks[blocks.length - 1]
    if (prior && item.first <= prior.last) {
      prior.last = Math.max(prior.last, item.last)
      prior.courses.push(item)
    } else blocks.push({ first: item.first, last: item.last, courses: [item] })
  }
  return blocks
}

function cells({ data, custom }: WeekData): GridCell[] {
  return days.flatMap((_, col) => groups(data, col).map(({ first, last, courses }) => {
    const [{ name, room, id }] = courses
    const badge = courses.length > 1 ? `共${courses.length}门`
      : Object.prototype.hasOwnProperty.call(custom, id) ? '自定义' : unusualTime(courses[0]) ? courses[0].startTime : ''
    return {
      row: first - 1, col, span: last - first + 1, label: name,
      hint: room.slice(room.lastIndexOf(' ') + 1), ...(badge && { badge }), tone: 'accent' as const,
    }
  }))
}

function freshness({ data, cache }: WeekData) {
  if (data.updatedAt === undefined) return cache ? '正在显示本地缓存' : ''
  const updated = new Date(data.updatedAt)
  const two = (n: number) => String(n).padStart(2, '0')
  const date = two(updated.getMonth() + 1) + '-' + two(updated.getDate())
  const time = two(updated.getHours()) + ':' + two(updated.getMinutes())
  return (cache ? '本地缓存 · ' : '') + '更新于 ' + date + ' ' + time
}

export function weekly(reply: WeekData, notice = ''): PageFrame {
  const { term, start, week, weeks, courses } = reply.data
  const feedback = notice || freshness(reply)
  const first = monday(start, week)
  const currentDay = (campusDay() - first) / dayMs
  const rows = Array.from({ length: Math.max(times.length, ...courses.map(c => c.last)) }, (_, i) => times[i] ?? '')
  const pager: PageNode = {
    id: 'week', type: 'pager', index: week, count: weeks, label: `第 ${week} 周`,
    hint: `${semester(term).long} · ${date(first)} - ${date(first + 6 * dayMs)}`,
  }
  const grid: PageNode = {
    id: 'grid', type: 'grid', presentation: 'timetable', label: '周课表', rows, cells: cells(reply),
    columns: days.map((day, col) => `${currentDay === col ? '今天' : day} / ${date(first + col * dayMs)}`),
    ...(currentDay >= 0 && currentDay < 7 ? { activeColumn: currentDay } : {}),
  }
  return {
    ...frame({ ...weekState(reply), screen: 'week' },
      section('toolbar', '', button('refresh', '刷新', reply.cache ? '已读取缓存' : '已读取来源'), button('rules', '规则')),
      ...(feedback ? [section('feedback', '', { id: 'notice', type: 'text', label: shorten(feedback) })] : []),
      section('week_view', '', pager, grid)),
    actions: ['refresh', 'rules'],
  }
}

export const conflictPageSize = 20

export function occupied(reply: WeekData, row: number, col: number, selected?: number, offset = 0): PageFrame | undefined {
  const list = groups(reply.data, col).find(block => block.first <= row + 1 && block.last >= row + 1)?.courses ?? []
  const state = weekState(reply)
  if (selected === undefined && list.length > 1) {
    check(Number.isInteger(offset) && offset >= 0 && offset < list.length && offset % conflictPageSize === 0)
    const end = offset + conflictPageSize
    return frame({ ...state, screen: 'conflicts', row, col, offset },
      section('conflict_view', '课程详情',
        { id: 'clashes', type: 'text', label: `${days[col]}第 ${row + 1} 节 · 共 ${list.length} 门课` },
        button('back', '返回周课表')),
      ...list.slice(offset, end).map((entry, i) => section('option_' + (i + offset), '',
        button('pick_' + (i + offset), entry.name, [period(entry), entry.room, entry.teacher].filter(Boolean).join(' · ')))),
      ...(list.length > conflictPageSize ? [section('paging', '',
        ...(offset ? [button('previous_conflicts', '上一页')] : []),
        ...(end < list.length ? [button('next_conflicts', '下一页')] : []))] : []),
    )
  }
  if (selected !== undefined) check(Number.isInteger(selected) && selected >= 0 && selected < list.length)
  const lesson = list[selected ?? 0]
  if (!lesson) return
  const custom = Object.prototype.hasOwnProperty.call(reply.custom, lesson.id) ? reply.custom[lesson.id] : undefined
  return detail({ ...state, screen: 'detail', lesson, custom, conflict: selected === undefined ? undefined : { row, col, offset } })
}

export function detail(view: Detail) {
  const { lesson, custom, week, start } = view
  const { day, first, last } = lesson
  const dateLabel = start ? new Date(monday(start, week) + (day - 1) * dayMs).toISOString().slice(0, 10) : ''
  const slot = first === last ? `第${first}节` : `第${first}–${last}节`
  const time = timeRange(lesson).replace('-', ' – ')
  const actions = custom ? [button('manage_custom', '编辑自定义课程', '修改信息、时间或周次，或停用、删除这条规则')] : [
    button('edit', '编辑本次课程', `第${week}周 · ${days[day - 1]} · ${slot}`),
    button('edit_all', '编辑整门课程', '本学期全部同名课程'),
    button('hide', '仅隐藏这一次'), button('hide_all', '隐藏整门课程'),
  ]
  const info: PageNode[] = [
    { id: 'lesson', type: 'record', label: lesson.name,
      hint: [dateLabel, days[day - 1], `第${week}周`].filter(Boolean).join(' · ') },
    { id: 'time', type: 'text', label: '上课时间', hint: [slot, time].filter(Boolean).join('   ') },
    { id: 'room', type: 'text', label: '上课地点', hint: lesson.room || '未填写' },
  ]
  if (lesson.teacher) info.push({ id: 'teacher', type: 'text', label: '教师', hint: lesson.teacher })
  return {
    op: 'render' as const, title: '课程详情', back: 1 as const, state: JSON.stringify(view),
    sections: [
      section('detail_view', custom ? '自定义课程' : (view.term ? '教务课程' : '课程信息'), ...info),
      section('actions', '快捷操作', ...actions, button('overlap', '在该时段添加课程')),
    ],
  }
}

export function calendar(view: Week, data: CalendarData, notice = ''): PageFrame {
  const { term, start, weeks, counts, terms } = data
  const { short, year } = semester(term)
  const options = terms ?? [term]
  const menu: PageNode = { id: 'term', type: 'menu', label: shorten(short, 12), options, selected: options.indexOf(term) }
  const selection = start === view.start && view.week <= weeks ? view.week : currentWeek(start, weeks)
  const node: PageNode = {
    id: 'calendar', type: 'calendar', label: `${year} · 共 ${weeks} 周`, selected: selection,
    start, counts: counts.map(row => row ? row.join(',') : ''),
  }
  const state = { ...current(view), week: selection, weeks, start, term: terms ? term : undefined }
  return {
    ...frame({ ...state, screen: 'calendar' },
      section('calendar_view', '教学日历', node),
      ...(notice ? [section('feedback', '', { id: 'notice', type: 'text', label: shorten(notice) })] : []),
      section('toolbar', '', menu)),
    actions: ['term'],
  }
}
