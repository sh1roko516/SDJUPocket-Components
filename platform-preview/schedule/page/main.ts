import { ServiceError } from '@sdjupocket/sdk'
import { definePage, type PageEvent, type PageFrame, type PageSection } from '@sdjupocket/sdk/page'
import { scheduleService, type ScheduleReply } from '@sdjupocket/sdk/schedule'
import { chronological, conflicts, period, trial } from '../shared'

interface View {
  week: number
  weeks: number
}

function navigate({ state, target, value }: PageEvent): View {
  const initial = { week: 1, weeks: 1 }
  const update = target === '@refresh' || target === '@tick'
  if (!state && (!target || update)) return initial
  const { week, weeks } = JSON.parse(state)
  if (!value && Number.isInteger(week) && Number.isInteger(weeks) && 1 <= week && week <= weeks && weeks <= 30) {
    if (target === 'next' && week < weeks) return { week: week + 1, weeks }
    if (target === 'previous' && week > 1) return { week: week - 1, weeks }
    if (target === 'first') return initial
    if (update || target === 'retry') return { week, weeks }
  }
  throw new TypeError('Invalid week navigation')
}

function render({ term, start, week, weeks, courses }: ScheduleReply): PageFrame {
  const monday = Date.parse(start + 'T00:00:00Z') + (week - 1) * 7 * 86_400_000
  const date = (offset: number) => new Date(monday + offset * 86_400_000).toISOString().split('T')[0]
  const clashes = conflicts(courses)
  const sections: PageSection[] = [
    { id: 'overview', title: '', nodes: [
      { id: 'totals', type: 'metrics', label: '本周概览', labels: ['教学周', '上课次数', '冲突课次'],
        values: [`第 ${week} 周`, String(courses.length), String(clashes.size)] },
      { id: 'term', type: 'text', label: `${term} · 共 ${weeks} 周`, hint: `${date(0)} 至 ${date(6)}` },
    ] },
    { id: 'navigation', title: '', nodes: [
      { id: 'previous', type: 'button', label: '上一周', enabled: week > 1 ? 1 : 0 },
      { id: 'next', type: 'button', label: '下一周', enabled: week < weeks ? 1 : 0 },
    ] },
  ]
  if (!courses.length) sections.push({ id: 'empty', title: '', nodes: [
    { id: 'message', type: 'text', label: '本周无课' },
  ] })
  for (const [index, course] of [...courses].sort(chronological).entries()) {
    const clash = clashes.has(course.id)
    sections.push({ id: `card_${week}_${index}`, title: '', nodes: [{
      id: 'course_' + index, type: 'record', label: course.name, hint: period(course),
      detail: `${course.room || '地点待定'} · ${course.teacher || '教师待定'}`,
      badge: clash ? '时间冲突' : '', tone: clash ? 'urgent' : 'normal',
    }] })
  }
  return { op: 'render', state: JSON.stringify({ week, weeks }), sections }
}

export const invoke = definePage({
  trial: trial(scheduleService),
  async render(ctx, event) {
    const view = navigate(event)
    try {
      return render(await ctx.call(scheduleService, { week: view.week }))
    } catch (error) {
      if (!(error instanceof ServiceError || error instanceof TypeError || error instanceof SyntaxError)) throw error
      return { op: 'render', state: JSON.stringify(view), sections: [{ id: 'notice', title: '', nodes: [
        { id: 'message', type: 'text', label: `无法读取第 ${view.week} 周课表`,
          hint: '请在插件设置中检查课表服务和课程来源，试读成功后重试。' },
        { id: 'retry', type: 'button', label: '重试' },
        { id: 'first', type: 'button', label: '返回第 1 周', enabled: view.week > 1 ? 1 : 0 },
      ] }] }
    }
  },
})
