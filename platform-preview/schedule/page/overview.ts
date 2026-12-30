import type { OverviewCard, OverviewContext, OverviewRequest } from '@sdjupocket/sdk'
import { chronological } from '../shared'
import { campusDay, dayMs } from './agenda'
import { lessonsOn, readWeek, semesterDay } from './daily'
import { shorten, type WeekData } from './view'

const title = '今日课程'

function dateLabel(day: number) {
  const date = new Date(day * dayMs)
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()} 周${'日一二三四五六'[date.getUTCDay()]}`
}

function card(reply: WeekData, request: OverviewRequest, day: number, status: string, heading = title): OverviewCard {
  const { updatedAt } = reply.data
  const lessons = lessonsOn(reply.data, day)
  const rows = lessons.slice(0, 5).map(({ course, start, clash }) => {
    const label = start ?? `第${course.first}节`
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
  return { title: heading, subtitle, rows, ...(footer && { footer }), ...(updatedAt && { updatedAt }) }
}

export async function overview(ctx: OverviewContext, request: OverviewRequest): Promise<OverviewCard> {
  // Automatic reads keep the service's authorized week when the host has no term snapshot.
  const first = await readWeek(ctx, 1, undefined, request.refresh)
  if (first.op === 'error') return { title, subtitle: shorten(first.message, 72), rows: [] }
  const { term, weeks, terms, courses } = first.data
  const elapsed = semesterDay(first.data, request.now)
  if (elapsed < 0) {
    const monday = Date.parse(first.data.start + 'T00:00:00Z') / dayMs
    const day = [...courses].sort(chronological)[0]?.day
    if (day === 1) return card(first, request, day, dateLabel(monday), '开学预览')
    const preview = day ? ' · 预览 ' + dateLabel(monday + day - 1) : ' · 首周没有课'
    return card(first, request, day ?? 0, dateLabel(monday) + ' 开学' + preview, '开学预览')
  }
  if (elapsed >= weeks * 7) {
    return card(first, request, 0, term + '已结束' + (terms && terms.length > 1 ? '，请切换学期' : ''), '学期课程')
  }
  const week = Math.floor(elapsed / 7) + 1
  const reply = week === 1 ? first : await readWeek(ctx, week, first.data, request.refresh)
  if (reply.op === 'error') return { title, subtitle: shorten(reply.message, 72), rows: [] }
  return card(reply, request, elapsed % 7 + 1, `${dateLabel(campusDay(request.now) / dayMs)} · 第 ${week} 周`)
}
