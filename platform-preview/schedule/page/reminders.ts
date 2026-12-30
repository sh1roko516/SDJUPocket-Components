import type { OverviewContext, ReminderEvent, ReminderList, ReminderRequest } from '@sdjupocket/sdk'
import type { ScheduleCourse } from '@sdjupocket/sdk/schedule'
import { campusDay, campusOffset, dayMs } from './agenda'
import { lessonsOn, readWeek, semesterDay } from './daily'
import { shorten } from './view'

// School IDs may be the current row number. Use the actual occurrence instead,
// so reordering the source or reading across midnight does not repeat a notice.
const identity = (course: ScheduleCourse) => JSON.stringify([course.name, course.teacher, course.room])

function occurrence(at: number, course: ScheduleCourse) {
  const text = identity(course)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return `lesson.${at.toString(36)}.${(hash >>> 0).toString(36)}`
}

export async function reminders(ctx: OverviewContext, { now }: ReminderRequest): Promise<ReminderList> {
  // Use the selected term, even before it starts. Never schedule a preview as today's lesson.
  const first = await readWeek(ctx, 1)
  if (first.op === 'error') throw new TypeError('Schedule unavailable')
  const elapsed = semesterDay(first.data, now)
  const midnight = campusDay(now) - campusOffset
  const events: ReminderEvent[] = []
  let week = first.data
  for (const offset of [0, 1]) {
    const day = elapsed + offset
    if (day < 0 || day >= first.data.weeks * 7) continue
    const target = Math.floor(day / 7) + 1
    if (week.week !== target) {
      const reply = await readWeek(ctx, target, first.data)
      if (reply.op === 'error') throw new TypeError('Schedule unavailable')
      week = reply.data
    }
    for (const { course, start, clash } of lessonsOn(week, day % 7 + 1, identity)) {
      // A custom slot beyond the standard timetable can lack a real clock time.
      if (!start) continue
      const [hours, minutes] = start.split(':').map(Number)
      const at = midnight + offset * dayMs + (hours * 60 + minutes) * 60_000
      if (at <= now || at > now + dayMs) continue
      let id = occurrence(at, course)
      // Distinct lessons with a colliding short ID must both be delivered.
      while (events.some(event => event.id === id)) id += '_'
      // Bound ten rows of full-width text to the 4 KiB subscription budget.
      const detail = [start, shorten(course.room, 32), clash ? '时间冲突' : ''].filter(Boolean).join(' · ')
      events.push({ id, at, title: shorten(course.name), detail })
      if (events.length === 10) return { events }
    }
  }
  return { events }
}
