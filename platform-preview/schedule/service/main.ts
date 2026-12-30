import { definePlugin, serve, ServiceError, type Context } from '@sdjupocket/sdk'
import {
  scheduleService, scheduleSource, type ScheduleCourse, type ScheduleReply, type ScheduleRequest,
} from '@sdjupocket/sdk/schedule'
import { chronological, summary, trial } from '../shared'
import { scheduleWorkspace, type WorkspaceReply, type WorkspaceRequest } from '@sdjupocket/sdk/schedule/workspace'
import { applyRules, editRules } from './rules'
import { cacheWeek, fits, loadCache, loadRules, saveRules, ScheduleError } from './storage'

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

type Activation = Awaited<ReturnType<Context['activation']>>

async function workspace(ctx: Context, query: WorkspaceRequest, activation: Activation): Promise<WorkspaceReply> {
  const { week } = query
  const mutation = 'version' in query
  if (mutation) {
    const form = query.op === 'save' && (query.rule.id || !query.rule.kind.startsWith('hide'))
    if (activation !== (form ? 'submit' : 'button')) throw new ScheduleError('请在「来源」中开启「允许本地编辑」，再通过课程详情或规则页面确认修改。')
  }
  if (activation === 'trial') {
    if (query.op !== 'week') throw new ScheduleError('试读仅支持读取原始周课表。')
    const data = await read(ctx, { week })
    return { op: 'week', data, version: 'trial', cache: false, custom: {} }
  }

  const source = await ctx.sourceRevision(scheduleSource)
  const book = await loadRules(ctx)
  let archive = await loadCache(ctx, source)
  let row = archive?.rows.find(item => item.week === week)
  const stale = '课表或规则已变化，请重新打开后再修改。'
  const cache = !!row && !(query.op === 'week' && query.refresh)
  if (!archive || !row || !cache) {
    if (mutation) throw new ScheduleError(stale)
    row = scheduleService.reply(await read(ctx, { week }), { week })
    archive = await cacheWeek(ctx, source, archive, row)
  }

  const { term, start, weeks } = row
  const version = archive.version + '.' + book.revision
  const rules = book.terms[start] ?? []
  if (mutation) {
    if (query.version !== version) throw new ScheduleError(stale)
    const updated = editRules(book, row, query)
    // A newly read week can already exceed the budget because of older custom courses.
    // Never block incremental recovery by disabling or removing those rules.
    for (const item of archive.rows) {
      const result = applyRules(item, updated.terms[start] ?? [])
      if (result.data.courses.length > 20 || !fits({ op: 'week', version, cache: false, ...result })) {
        const before = applyRules(item, rules)
        if (before.data.courses.length > 20 || !fits({ op: 'week', version, cache: false, ...before })) {
          if (query.op === 'delete' || (query.op === 'toggle' && rules.some(r => r.id === query.id && r.enabled))) continue
        }
        throw new ScheduleError('修改后第 ' + item.week + ' 周将超出课表容量，请减少课次或缩短课程信息。')
      }
    }
    await saveRules(ctx, updated)
    return { op: 'saved' }
  }
  if (query.op === 'rules') return { op: 'rules', version, weeks, rules }
  if (query.op === 'calendar') {
    const counts: (number[] | null)[] = Array(weeks).fill(null)
    for (const item of archive.rows) {
      const { courses } = applyRules(item, rules).data
      if (courses.length > 20) continue
      const days = Array<number>(7).fill(0)
      for (const course of courses) days[course.day - 1]++
      counts[item.week - 1] = days
    }
    return { op: 'calendar', term, start, weeks, counts }
  }
  const result = applyRules(row, rules)
  if (result.data.courses.length > 20) throw new ScheduleError('本周超过 20 次课，请减少课程来源或调整规则。')
  return { op: 'week', version, cache, ...result }
}

async function weekly(ctx: Context, query: ScheduleRequest): Promise<ScheduleReply> {
  const activation = await ctx.activation()
  // Nested trial calls may query upstream providers, never read or write local storage.
  if (activation === 'trial') return read(ctx, query)
  const result = await workspace(ctx, { op: 'week', week: query.week }, activation)
  if (result.op !== 'week') throw new TypeError('Invalid weekly reply')
  return result.data
}

export const invoke = definePlugin({
  trial: trial(scheduleSource),
  async run(ctx) {
    try {
      return summary(scheduleService.reply(await weekly(ctx, { week: 1 })))
    } catch (error) {
      if (error instanceof ScheduleError) return error.message
      if (error instanceof ServiceError) return '无法读取课程，请检查已选择的课程来源和授权。'
      if (error instanceof TypeError || error instanceof SyntaxError) {
        return '无法汇总课表，请逐一试读来源，核对学期、开学日期和总周数，或减少合并的来源。'
      }
      throw error
    }
  },
  call(ctx, request) {
    if (request.capability === scheduleService.capability) {
      return serve(scheduleService, request, query => weekly(ctx, query))
    }
    return serve(scheduleWorkspace, request, async query => {
      try {
        const result = await workspace(ctx, query, await ctx.activation())
        if (!fits(result)) throw new ScheduleError('本周课表内容过长，请减少课程来源或缩短课程信息。')
        return result
      } catch (error) {
        if (error instanceof ScheduleError) return { op: 'error', message: error.message }
        if (error instanceof TypeError || error instanceof SyntaxError) {
          return { op: 'error', message: '请检查所选来源的学期、课次和规则信息。' }
        }
        throw error
      }
    })
  },
})
