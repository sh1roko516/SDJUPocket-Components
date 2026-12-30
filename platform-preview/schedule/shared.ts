import { ServiceError, type Context, type Service } from '@sdjupocket/sdk'
import type { ScheduleCourse, ScheduleReply, ScheduleRequest } from '@sdjupocket/sdk/schedule'

export const times = ['08:10-09:40', '10:00-11:30', '12:30-14:00', '14:20-15:50', '17:30-19:05']

type Slot = Pick<ScheduleCourse, 'first' | 'last' | 'startTime' | 'endTime'>

export function timeRange({ first, last, startTime, endTime }: Slot) {
  if (startTime && endTime) return startTime + '-' + endTime
  return times[last - 1] ? times[first - 1].slice(0, 5) + '-' + times[last - 1].slice(-5) : ''
}

// The standard range and its omitted representation denote the same lesson.
export function unusualTime(slot: Slot) {
  const value = timeRange(slot)
  return value === timeRange({ first: slot.first, last: slot.last }) ? '' : value
}

export function chronological(a: ScheduleCourse, b: ScheduleCourse): number {
  const order = a.day - b.day || a.first - b.first
  if (order) return order
  const left = timeRange(a)
  const right = timeRange(b)
  return left < right ? -1 : left > right ? 1 : a.last - b.last
}

export function period(course: ScheduleCourse): string {
  const { day, first, last } = course
  const range = first === last ? String(first) : `${first}–${last}`
  const time = unusualTime(course)
  return `周${'一二三四五六日'[day - 1]} · 第 ${range} 节` + (time ? ' · ' + time : '')
}

// A course with two overlaps still counts once. Section numbers are inclusive.
export function conflicts(courses: readonly ScheduleCourse[]): Set<string> {
  const ids = new Set<string>()
  for (const a of courses) {
    if (courses.some(b => a.id !== b.id && a.day === b.day && a.first <= b.last && b.first <= a.last)) {
      ids.add(a.id)
    }
  }
  return ids
}

export function summary({ term, week, courses }: ScheduleReply): string {
  const heading = `${term} · 第 ${week} 周`
  if (!courses.length) return heading + ' · 本周无课'
  const clashes = conflicts(courses)
  const rows = courses.map(course => {
    const { id, name, room, teacher } = course
    return [period(course), name, room, teacher, clashes.has(id) ? '时间冲突' : ''].filter(Boolean).join(' · ')
  })
  const title = heading + ` · 共 ${courses.length} 次课`
  const output = [title]
  // A manual run is a text preview (4 KiB, 32 lines), even when a service
  // consumer may request the complete week as a larger structured reply.
  let remaining = 4096 - 120
  for (const line of [title, ...rows]) {
    let bytes = 1
    for (const char of line) {
      const point = char.codePointAt(0)!
      bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4
    }
    remaining -= bytes
    if (line === title) continue
    if (remaining < 0 || output.length >= 31) {
      output.push(`另有 ${rows.length - output.length + 1} 次课，请打开课表查看`)
      break
    }
    output.push(line)
  }
  return output.join('\n')
}

// During a trial the host routes this one call to the candidate, regardless of saved selections.
export function trial(service: Service<ScheduleRequest, ScheduleReply>) {
  return async (ctx: Context, capability: string): Promise<string> => {
    if (capability !== service.capability) throw new ServiceError('unsupported_service')
    const { term, week, courses } = await ctx.call(service, { week: 1 })
    const heading = `${term} · 第 ${week} 周`
    if (!courses.length) return heading + ' · 本周无课'
    const first = [...courses].sort(chronological)[0]
    const text = `${heading}共 ${courses.length} 次课，首课为${period(first)} · ${first.name}`
    return text.length <= 120 ? text : text.slice(0, 119).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…'
  }
}
