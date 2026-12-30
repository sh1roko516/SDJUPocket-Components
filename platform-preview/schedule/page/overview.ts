import type { OverviewCard, OverviewContext, OverviewRequest } from '@sdjupocket/sdk'
import { scheduleWorkspace } from '@sdjupocket/sdk/schedule/workspace'
import { chronological, timeRange, times } from '../shared'
import { campusDay, dayMs } from './agenda'
import { shorten, type WeekData } from './view'

const title = '今日课程'

function dateLabel(day: number) {
  const date = new Date(day * dayMs)
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()} 周${'日一二三四五六'[date.getUTCDay()]}`
}

function card(reply: WeekData, request: OverviewRequest, day: number, status: string): OverviewCard {
  const { data: { courses, updatedAt } } = reply
  // A timetable grid groups cells by slot. A daily agenda instead uses actual
  // times and half-open intervals so back-to-back lessons never clash.
  const lessons = courses.filter(course => course.day === day).map(course => {
    const [start, end] = timeRange(course).split('-')
    return { course, start: start || times[course.first - 1]?.slice(0, 5), end }
  }).sort((a, b) => {
    if (a.start === b.start) return chronological(a.course, b.course)
    return (a.start ?? '24:00') < (b.start ?? '24:00') ? -1 : 1
  })
  const rows = lessons.slice(0, 5).map(({ course, start, end }) => {
    const label = start ?? `第${course.first}节`
    const clash = lessons.some(other => other.course !== course && (
      start && end && other.start && other.end ? start < other.end && other.start < end
        : course.first <= other.course.last && other.course.first <= course.last
    ))
    const detail = [course.room, clash ? '时间冲突' : ''].filter(Boolean).join(' · ')
    return { label, title: shorten(course.name), ...(detail && { detail }) }
  })
  const more = lessons.length - rows.length
  const footer = [
    more ? `另有 ${more} 次课，请打开课表查看` : '',
    reply.cache || (!request.refresh && updatedAt) ? '本地缓存' : '',
    updatedAt && request.now - updatedAt >= dayMs ? '超过 24 小时未更新' : '',
  ].filter(Boolean).join(' · ')
  const subtitle = status + (lessons.length ? ` · 共 ${lessons.length} 门课` : day ? ' · 今天没有课' : '')
  return { title, subtitle, rows, ...(footer && { footer }), ...(updatedAt && { updatedAt }) }
}

export async function overview(ctx: OverviewContext, request: OverviewRequest): Promise<OverviewCard> {
  // Automatic reads keep the service's authorized week when the host has no term snapshot.
  const refresh = request.refresh ? { refresh: true } : {}
  const first = await ctx.call(scheduleWorkspace, { op: 'week', week: 1, ...refresh })
  if (first.op === 'error') return { title, subtitle: shorten(first.message, 72), rows: [] }
  if (first.op !== 'week') throw new TypeError('Missing academic term')
  const { term, start, weeks, terms, courses } = first.data
  // Shanghai calendar days are independent of the device time zone, including at midnight.
  const today = campusDay(request.now) / dayMs
  const monday = Date.parse(start + 'T00:00:00Z') / dayMs
  const elapsed = today - monday
  if (elapsed < 0) {
    const day = [...courses].sort(chronological)[0]?.day
    if (day === 1) return card(first, request, day, dateLabel(monday) + ' · 开学日预览')
    const preview = day ? ' · 预览 ' + dateLabel(monday + day - 1) : ' · 首周没有课'
    return card(first, request, day ?? 0, dateLabel(monday) + ' 开学' + preview)
  }
  if (elapsed >= weeks * 7) {
    return card(first, request, 0, term + '已结束' + (terms && terms.length > 1 ? '，请切换学期' : ''))
  }
  const week = Math.floor(elapsed / 7) + 1
  const reply = week === 1 ? first : await ctx.call(scheduleWorkspace, {
    op: 'week', week, ...refresh, ...(terms && { term }),
  })
  if (reply.op === 'error') return { title, subtitle: shorten(reply.message, 72), rows: [] }
  if (reply.op !== 'week' || reply.data.start !== start || reply.data.term !== term || reply.data.weeks !== weeks) {
    throw new TypeError('Academic term changed')
  }
  return card(reply, request, elapsed % 7 + 1, `${dateLabel(today)} · 第 ${week} 周`)
}
