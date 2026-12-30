import { definePlugin, serve, ServiceError, type Context } from '@sdjupocket/sdk'
import {
  scheduleService, scheduleSource, type ScheduleCourse, type ScheduleReply, type ScheduleRequest,
} from '@sdjupocket/sdk/schedule'
import { chronological, summary, trial } from '../shared'

function combine(replies: ScheduleReply[]): ScheduleReply {
  const [term] = replies
  if (!term) throw new ServiceError('missing_reply')
  const unique = new Map<string, ScheduleCourse>()
  for (const reply of replies) {
    if (reply.start !== term.start || reply.weeks !== term.weeks || reply.term !== term.term) {
      throw new TypeError('Inconsistent academic terms')
    }
    for (const course of reply.courses) {
      const { name, teacher, room, day, first, last } = course
      const key = JSON.stringify([day, first, last, name, teacher, room])
      if (!unique.has(key)) unique.set(key, course)
    }
  }

  // IDs are local to each provider. Keep the first occurrence and reserve all
  // existing IDs before assigning replacements for collisions across providers.
  const rows = [...unique.values()]
  const reserved = new Set(rows.map(row => row.id))
  const used = new Set<string>()
  let serial = 0
  const courses = rows.map(course => {
    if (!used.has(course.id)) {
      used.add(course.id)
      return course
    }
    let id: string
    do { id = 'merged_' + ++serial } while (reserved.has(id))
    return { ...course, id }
  })
  return { ...term, courses: courses.sort(chronological) }
}

async function read(ctx: Context, query: ScheduleRequest): Promise<ScheduleReply> {
  if (ctx.settings.merge === 'false') return combine([await ctx.call(scheduleSource, query)])
  const replies: ScheduleReply[] = []
  for (const source of await ctx.sources(scheduleSource)) {
    replies.push(await ctx.callSource(scheduleSource, source, query))
  }
  return combine(replies)
}

export const invoke = definePlugin({
  trial: trial(scheduleSource),
  async run(ctx) {
    try {
      return summary(scheduleService.reply(await read(ctx, { week: 1 })))
    } catch (error) {
      if (error instanceof ServiceError) return '无法读取课程，请检查已选择的课程来源和授权。'
      if (error instanceof TypeError || error instanceof SyntaxError) {
        return '无法汇总课表，请逐一试读来源，核对学期、开学日期和总周数，或减少合并的来源。'
      }
      throw error
    }
  },
  call(ctx, request) {
    return serve(scheduleService, request, query => read(ctx, query))
  },
})
