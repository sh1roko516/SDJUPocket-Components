import type { OverviewContext } from '@sdjupocket/sdk'
import type { ScheduleCourse, ScheduleReply } from '@sdjupocket/sdk/schedule'
import { scheduleWorkspace } from '@sdjupocket/sdk/schedule/workspace'
import { chronological, timeRange, times } from '../shared'
import { campusDay, dayMs } from './agenda'

// A subscription may span two teaching weeks. Keep every read in the same term.
export async function readWeek(ctx: OverviewContext, week: number, first?: ScheduleReply, refresh = false) {
  const reply = await ctx.call(scheduleWorkspace, {
    op: 'week', week, ...(refresh && { refresh }), ...(first?.terms && { term: first.term }),
  })
  if (reply.op === 'error') return reply
  if (reply.op !== 'week' || first && (reply.data.start !== first.start ||
      reply.data.term !== first.term || reply.data.weeks !== first.weeks)) {
    throw new TypeError('Academic term changed')
  }
  return reply
}

export function semesterDay(data: ScheduleReply, now: number) {
  return (campusDay(now) - Date.parse(data.start + 'T00:00:00Z')) / dayMs
}

export function lessonsOn(data: ScheduleReply, day: number, identity?: (course: ScheduleCourse) => string) {
  // A timetable grid groups cells by slot. A daily agenda instead uses actual
  // times and half-open intervals so back-to-back lessons never clash.
  const seen = new Set<string>()
  const lessons = data.courses.filter(course => course.day === day).map(course => {
    const [start, end] = timeRange(course).split('-')
    return { course, start: start || times[course.first - 1]?.slice(0, 5), end }
  }).filter(({ start, course }) => {
    // A local rule may duplicate a source. Deduplicate before testing conflicts
    // for reminders, but keep every editable occurrence in the displayed count.
    if (!identity) return true
    const key = start + ':' + identity(course)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).sort((a, b) => {
    if (a.start === b.start) return chronological(a.course, b.course)
    return (a.start ?? '24:00') < (b.start ?? '24:00') ? -1 : 1
  })
  return lessons.map(({ course, start, end }) => {
    const clash = lessons.some(other => other.course !== course && (
      start && end && other.start && other.end ? start < other.end && other.start < end
        : course.first <= other.course.last && other.course.first <= course.last
    ))
    return { course, start, clash }
  })
}
