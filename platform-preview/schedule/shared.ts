import { ServiceError, type Context, type Service } from '@sdjupocket/sdk'
import type { ScheduleCourse, ScheduleReply, ScheduleRequest } from '@sdjupocket/sdk/schedule'

export function chronological(a: ScheduleCourse, b: ScheduleCourse): number {
  return a.day - b.day || a.first - b.first || a.last - b.last
}

export function period({ day, first, last }: ScheduleCourse): string {
  const range = first === last ? String(first) : `${first}–${last}`
  return `周${'一二三四五六日'[day - 1]} · 第 ${range} 节`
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
  return [heading + ` · 共 ${courses.length} 次课`, ...rows].join('\n')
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
