import { definePlugin, serve, ServiceError, type Context } from '@sdjupocket/sdk'
import {
  MAX_WEEKLY_COURSES, scheduleService, scheduleSource, type ScheduleCourse, type ScheduleReply, type ScheduleRequest,
} from '@sdjupocket/sdk/schedule'
import { chronological, summary, trial, unusualTime } from '../shared'
import { scheduleWorkspace, type WorkspaceReply, type WorkspaceRequest } from '@sdjupocket/sdk/schedule/workspace'
import { applyRules, editRules } from './rules'
import { backupRules } from './backup'
import { type Archive, cacheWeek, fits, loadCache, loadRules, saveRules, ScheduleError } from './storage'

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
      const key = JSON.stringify([day, first, last, name, teacher, room, unusualTime(course)])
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
  if (replies.length === 1) return { ...term, courses: courses.sort(chronological) }
  // A single source's counts are not the totals of a union. Offer only terms every
  // participating source can serve and count each merged week once it is available.
  const catalog = [...new Set(replies.flatMap(item => item.catalog ?? []))]
  // Avoid presenting a newer timestamp as the freshness of the whole merged week.
  const dates = replies.map(item => item.updatedAt ?? 0)
  const updatedAt = Math.min(...dates)
  const terms = term.terms?.filter(name => replies.every(item => item.terms?.includes(name)))
  return {
    term: term.term, start: term.start, weeks: term.weeks, week: term.week, courses: courses.sort(chronological),
    ...(terms?.length && { terms }), ...(catalog.length && { catalog }), ...(updatedAt && { updatedAt }),
  }
}

async function read(ctx: Context, query: ScheduleRequest, cacheOnly = false): Promise<ScheduleReply> {
  const options = cacheOnly ? { cacheOnly: true as const } : undefined
  if (ctx.settings.merge === 'false') return combine([await ctx.call(scheduleSource, query, options)])
  const replies: ScheduleReply[] = []
  for (const source of await ctx.sources(scheduleSource)) {
    replies.push(await ctx.callSource(scheduleSource, source, query, options))
  }
  return combine(replies)
}

function courseNames(archive: Archive) {
  const names = new Set(archive.catalog)
  for (const row of archive.rows) for (const course of row.courses) names.add(course.name)
  return [...names].sort().slice(0, 300)
}

type Activation = Awaited<ReturnType<Context['activation']>>

async function workspace(ctx: Context, query: WorkspaceRequest, activation: Activation): Promise<WorkspaceReply> {
  const { week } = query
  const mutation = 'version' in query
  if (mutation) {
    const form = query.op === 'save' && (query.rule.id || !query.rule.kind.startsWith('hide'))
    if (activation !== (form ? 'submit' : 'button')) throw new ScheduleError('请返回课表插件详情，在「配置课表服务」中开启「允许本地编辑」，再通过课程详情或规则页面确认修改。')
  }
  if (activation === 'trial') {
    if (query.op !== 'week') throw new ScheduleError('试读仅支持读取原始周课表。')
    const { counts: _counts, terms: _terms, catalog: _catalog, ...data } = await read(ctx, { week })
    return { op: 'week', data, version: 'trial', cache: false, custom: {} }
  }

  const source = await ctx.sourceRevision(scheduleSource)
  const book = await loadRules(ctx)
  let archive = await loadCache(ctx, source)
  const active = archive?.rows[0]
  const switching = !!query.term && query.term !== active?.term
  let row = switching ? undefined : archive?.rows.find(item => item.week === week)
  const stale = '课表或规则已变化，请重新打开后再修改。'
  if (switching && !active?.terms?.includes(query.term!)) throw new ScheduleError('来源或学期已变化，请重新读取课表。')
  let cache = !!row && !(query.op === 'week' && query.refresh)

  // A card can refresh the school bridge's semester without writing to this service.
  // On entry, check the selected term's source snapshot without forcing another fetch.
  // Subsequent navigation pins the term and version so an edit retains its original target.
  if (archive && row?.terms && query.op === 'week' && !query.term && !query.refresh) {
    let snapshot: ScheduleReply | undefined
    try {
      snapshot = await read(ctx, { week, term: row.term }, true)
    } catch (error) {
      // A missing optional snapshot is recoverable. Never mask an authorization failure.
      if (error instanceof ServiceError ? error.code !== 'cache_miss'
        : !(error instanceof TypeError || error instanceof SyntaxError)) throw error
    }
    if (snapshot?.updatedAt && snapshot.updatedAt > (row.updatedAt ?? 0)) {
      const { catalog, ...raw } = snapshot
      archive = await cacheWeek(ctx, source, undefined, raw, catalog)
      row = raw
      cache = false
    }
  } else if (!archive || !row || !cache) {
    if (mutation) throw new ScheduleError(stale)
    // Single-term providers built with an older SDK accept only {week}. Optional
    // fields are forwarded exclusively for a multi-term source or an explicit choice.
    const term = query.term ?? (active?.terms ? active.term : undefined)
    const refresh = query.op === 'week' && query.refresh
    const request: ScheduleRequest = term ? { week, term, ...(refresh && { refresh }) } : { week }
    const { catalog, ...raw } = await read(ctx, request)
    row = scheduleService.reply(raw, request)
    // Also discard stale weeks if the entry week itself was evicted from the archive.
    const newer = active?.term === row.term && (row.updatedAt ?? 0) > (active.updatedAt ?? 0)
    archive = await cacheWeek(ctx, source, row.terms && (refresh || newer) ? undefined : archive, row, catalog)
  }

  const { term, start, weeks } = row
  const version = archive.version + '.' + book.revision
  const rules = book.terms[start] ?? []
  if (mutation) {
    if (query.version !== version) throw new ScheduleError(stale)
    if (query.op === 'save' && query.rule.targetName && !courseNames(archive).includes(query.rule.targetName)) {
      throw new ScheduleError('课程目录已变化，请重新选择。')
    }
    const updated = editRules(book, row, query)
    // A newly read week can already exceed the budget because of older custom courses.
    // Never block incremental recovery by disabling or removing those rules.
    for (const item of archive.rows) {
      const result = applyRules(item, updated.terms[start] ?? [])
      if (result.data.courses.length > MAX_WEEKLY_COURSES || !fits({ op: 'week', version, cache: false, ...result })) {
        const before = applyRules(item, rules)
        if (before.data.courses.length > MAX_WEEKLY_COURSES || !fits({ op: 'week', version, cache: false, ...before })) {
          if (query.op === 'delete' || (query.op === 'toggle' && rules.some(r => r.id === query.id && r.enabled))) continue
        }
        throw new ScheduleError('修改后第 ' + item.week + ' 周将超出课表容量，请减少课次或缩短课程信息。')
      }
    }
    await saveRules(ctx, updated)
    return { op: 'saved' }
  }
  if (query.op === 'catalog') {
    const names = courseNames(archive)
    const offset = query.offset
    if (offset > names.length) throw new ScheduleError('课程目录已变化，请重新选择。')
    return { op: 'catalog', version, names: names.slice(offset, offset + 12), offset, total: names.length }
  }
  if (query.op === 'rules') return { op: 'rules', version, weeks, rules }
  if (query.op === 'calendar') {
    const { terms, counts: rawCounts } = archive.rows[0]
    const counts: (number[] | null)[] = Array(weeks).fill(null)
    rawCounts?.forEach((raw, index) => {
      // From totals alone we cannot know if a hidden course originally met that week.
      // Leave the week uncounted until we can apply the rules to its actual lessons.
      const effective = rules.filter(rule => rule.enabled && (!rule.weeks.length || rule.weeks.includes(index + 1)))
      if (effective.some(rule => rule.kind === 'hideAll' || rule.kind === 'hide')) return
      const days = [...raw]
      for (const rule of effective) if (rule.kind === 'add' && rule.course) days[rule.course.day - 1]++
      if (days.reduce((sum, day) => sum + day, 0) <= MAX_WEEKLY_COURSES) counts[index] = days
    })
    for (const item of archive.rows) {
      const { courses } = applyRules(item, rules).data
      if (courses.length > MAX_WEEKLY_COURSES) continue
      const days = Array<number>(7).fill(0)
      for (const course of courses) days[course.day - 1]++
      counts[item.week - 1] = days
    }
    return { op: 'calendar', term, start, weeks, counts, ...(terms && { terms }) }
  }
  const result = applyRules(row, rules)
  if (result.data.courses.length > MAX_WEEKLY_COURSES) throw new ScheduleError('本周超过 35 次课，请减少课程来源或调整规则。')
  return { op: 'week', version, cache, ...result }
}

async function weekly(ctx: Context, query: ScheduleRequest): Promise<ScheduleReply> {
  const activation = await ctx.activation()
  // Nested trial calls may query upstream providers, never read or write local storage.
  if (activation === 'trial') {
    const { counts, terms, catalog, updatedAt, ...data } = await read(ctx, query)
    return data
  }
  // A read-only consumer may inspect another semester without replacing the
  // semester currently selected in the editable workspace.
  if (query.term) {
    const raw = await read(ctx, query)
    const book = await loadRules(ctx)
    return applyRules(raw, book.terms[raw.start] ?? []).data
  }
  const result = await workspace(ctx, { op: 'week', ...query }, activation)
  if (result.op !== 'week') throw new TypeError('Invalid weekly reply')
  // Preserve the exact shape expected by the original read-only service clients.
  const { terms: _choices, updatedAt: _stamp, ...data } = result.data
  return data
}

export const invoke = definePlugin({
  backup: backupRules,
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
