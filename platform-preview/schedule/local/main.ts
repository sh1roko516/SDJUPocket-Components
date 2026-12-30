import { definePlugin, serve, type Context } from '@sdjupocket/sdk'
import { scheduleSource, type ScheduleRequest } from '@sdjupocket/sdk/schedule'
import { summary } from '../shared'

function local({ settings }: Context, { week }: ScheduleRequest) {
  const { name, teacher, room, day, first, last } = settings
  return {
    term: '模拟春季学期', start: '2027-02-22', weeks: 18, week,
    courses: [{ id: 'local', name, teacher, room, day: Number(day), first: Number(first), last: Number(last) }],
  }
}

export const invoke = definePlugin({
  run(ctx) {
    try {
      return summary(scheduleSource.reply(local(ctx, { week: 1 })))
    } catch (error) {
      if (!(error instanceof TypeError)) throw error
      return '请填写课程名称，检查地点和教师是否超过 48 字，并确认结束节次不早于起始节次。'
    }
  },
  call(ctx, request) {
    return serve(scheduleSource, request, query => local(ctx, query))
  },
})
