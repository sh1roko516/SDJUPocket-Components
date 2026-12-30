import { ServiceError, type Context } from '@sdjupocket/sdk'
import { definePage, type PageEvent, type PageFrame } from '@sdjupocket/sdk/page'
import { chronological, period } from '../shared'
import { scheduleWorkspace, type WorkspaceRequest } from '@sdjupocket/sdk/schedule/workspace'
import { calendar, conflictPageSize, coordinates, currentWeek, detail, occupied, weekly } from './agenda'
import { add, change, courseInfo, editNamed, edit, editor, hide, origin, ruleInfo, rules, submission } from './rules'
import { NavigationError, button, check, current, frame, section, shorten, type View, type Week } from './view'
import { overview } from './overview'
import { reminders } from './reminders'

class ReadError extends Error {}

function failure(view: Week, reason: string) {
  return frame({ ...current(view), term: undefined, screen: 'failure' }, section('failure_view', '', {
    id: 'message', type: 'text', label: `无法读取第 ${view.week} 周课表`, hint: reason,
  }, button('retry', '重试'), button('rules', '课表规则'), { id: 'first', type: 'button', label: '返回第 1 周', enabled: view.week > 1 ? 1 : 0 }))
}

async function render(ctx: Context, event: PageEvent): Promise<PageFrame> {
  const { target, value } = event
  const view: View = event.state ? JSON.parse(event.state) : { screen: 'week', week: 1, weeks: 1, version: '' }
  const { week, weeks, version, screen } = view
  check(Number.isInteger(week) && Number.isInteger(weeks) && 1 <= week && week <= weeks && weeks <= 30)
  const back = target === '@back' || target === 'back'
  const original = current(view)
  let reading = week
  let readingWeeks = weeks
  async function read(request: WorkspaceRequest, useTerm = true) {
    const reply = await ctx.call(scheduleWorkspace, { ...(useTerm && view.term && { term: view.term }), ...request })
    if (reply.op === 'error') throw new ReadError(reply.message)
    return reply
  }
  async function load(number: number, refresh = false, term = screen === 'failure' ? undefined : view.term) {
    reading = number
    const reply = await read({ op: 'week', week: number, ...(term && { term }), ...(refresh && { refresh }) }, false)
    check(reply.op === 'week')
    readingWeeks = reply.data.weeks
    return reply
  }
  async function list() {
    const reply = await read({ op: 'rules', week })
    check(reply.op === 'rules')
    return reply
  }
  async function showChoices(offset: number, index?: number) {
    const reply = await list()
    if (reply.version !== version) return rules(view, reply, '规则已变化，请重新选择。')
    const choices = await read({ op: 'catalog', week, offset })
    check(choices.op === 'catalog')
    if (choices.version !== version) return rules(view, reply, '课程目录已变化，请重新选择。')
    if (index === undefined) return rules(view, reply, '', choices)
    const name = choices.names[index]
    check(name)
    return courseInfo(view, name, offset)
  }
  async function mutate(request: WorkspaceRequest) {
    check((await read(request)).op === 'saved')
  }
  try {
    if (target === '' || target === '@refresh' || target === '@tick' || target === 'retry' || target === 'first') {
      const reply = await load(target === 'first' ? 1 : week, target === '@refresh' || target === 'retry')
      if (target === '') {
        const selected = currentWeek(reply.data.start, reply.data.weeks)
        if (selected !== reply.data.week) return weekly(await load(selected, false, reply.data.terms && reply.data.term))
      }
      return weekly(reply)
    }
    if (screen === 'week' && target === 'week' && value !== 'open') {
      check(value === 'next' ? week < weeks : value === 'previous' && week > 1)
      return weekly(await load(week + (value === 'next' ? 1 : -1)))
    }
    if ((screen === 'week' && target === 'week') || screen === 'calendar') {
      if (screen === 'calendar' && back) return weekly(await load(week))
      if (screen === 'calendar' && target === 'calendar') {
        const number = Number(value)
        check(Number.isInteger(number) && number >= 1 && number <= weeks)
        return weekly(await load(number))
      }
      const data = await read({ op: 'calendar', week })
      check(data.op === 'calendar')
      if (screen === 'week') return calendar(view, data)
      check(target === 'term' && value !== '' && data.terms)
      const term = data.terms[Number(value)]
      check(term)
      if (term === data.term) return calendar(view, data)
      try {
        const selected = await read({ op: 'calendar', week: 1, term })
        check(selected.op === 'calendar' && selected.term === term)
        return calendar(view, selected)
      } catch (error) {
        if (error instanceof ReadError || error instanceof ServiceError || error instanceof TypeError) {
          return calendar(view, data, error instanceof ReadError ? error.message : '暂时无法切换学期，请稍后重试。')
        }
        throw error
      }
    }
    if ((screen === 'week' && target === 'grid') || (screen === 'conflicts' && !back)) {
      const [row, col] = screen === 'conflicts' ? [view.row, view.col] : coordinates(value)
      let offset = 0
      let selected: number | undefined
      if (screen === 'conflicts') {
        offset = view.offset
        if (target === 'previous_conflicts') offset -= conflictPageSize
        else if (target === 'next_conflicts') offset += conflictPageSize
        else {
          check(/^pick_\d+$/.test(target))
          selected = Number(target.slice(5))
          check(selected >= offset && selected < offset + conflictPageSize)
        }
      }
      const reply = await load(week)
      if (reply.version !== version) return weekly(reply, '课表已变化，请重新选择。')
      return occupied(reply, row, col, selected, offset) ??
        add(view, col + 1, row + 1)
    }
    if (screen === 'editor' && target === 'save') {
      const fields: string[] = JSON.parse(value)
      const draft = submission(view, fields)
      if (typeof draft === 'string') return editor(view, fields, draft)
      try {
        await mutate({ op: 'save', week, version, rule: draft })
      } catch (error) {
        if (error instanceof ReadError) return editor(view, fields, error.message)
        throw error
      }
      if (view.id || view.targetName) return rules(view, await list(), '规则已更新')
      return weekly(await load(week), '规则已保存')
    }
    if (screen === 'rules' && /^enabled_\d+$/.test(target)) {
      const id = view.ruleIds[Number(target.slice(8))]
      check(id && (value === '1' || value === '0'))
      await mutate({ op: 'toggle', id, week, version })
      return rules(view, await list())
    }
    check(value === '')
    if (back) {
      if (screen === 'course') return await showChoices(view.offset)
      if (screen === 'hideName') return courseInfo(view, view.name, view.offset)
      if (screen === 'editor' && view.targetName) return courseInfo(view, view.targetName, view.offset ?? 0)
      if (screen === 'hide' || screen === 'hideAll') return detail({ ...view, screen: 'detail' })
      if (screen === 'delete') return ruleInfo({ ...view, screen: 'rule' })
      if (screen === 'editor' && view.id) {
        const reply = await list()
        const rule = reply.rules.find(item => item.id === view.id)
        if (!rule || reply.version !== version) return rules(view, reply, '规则已变化，请重新选择。')
        return ruleInfo({ ...original, screen: 'rule', rule, origin: view.origin })
      }
      if (screen === 'editor' || screen === 'rule') {
        const source = view.origin
        if (source === 'rules' || (!source && screen === 'rule')) return rules(view, await list())
        if (source) {
          const reply = await load(week)
          const lesson = reply.data.courses.find(item => item.id === source.lessonId)
          if (!lesson || reply.version !== version) return weekly(reply, '课表已变化，请重新选择。')
          const custom = Object.prototype.hasOwnProperty.call(reply.custom, lesson.id) ? reply.custom[lesson.id] : undefined
          return detail({ ...original, screen: 'detail', lesson, custom, conflict: source.conflict })
        }
      }

      if (screen === 'detail' && view.conflict) {
        const reply = await load(week)
        if (reply.version !== version) return weekly(reply, '课表已变化，请重新选择。')
        return occupied(reply, view.conflict.row, view.conflict.col, undefined, view.conflict.offset) ?? weekly(reply)
      }
      return weekly(await load(week))
    }
    if (screen === 'week' || screen === 'failure') {
      if (target === 'refresh') return weekly(await load(week, true))
      if (target === 'rules') return rules(view, await list())
    }
    if (screen === 'detail') {
      const { lesson, custom } = view
      if (target === 'overlap') return add(view, lesson.day, lesson.first, lesson.last, origin(view))
      if (target === 'manage_custom' && custom) {
        const reply = await list()
        const rule = reply.rules.find(item => item.id === custom)
        if (!rule || version !== reply.version) return rules(view, reply, '规则已变化，请重新选择。')
        return ruleInfo({ ...original, screen: 'rule', rule, origin: origin(view) })
      }
      check(!custom)
      if (target === 'edit' || target === 'edit_all') return edit(view, target === 'edit_all')
      if (target === 'hide' || target === 'hide_all') return hide(view, target === 'hide_all')
    }
    if ((screen === 'hide' || screen === 'hideAll') && target === 'confirm') {
      await mutate({ op: 'save', week, version, rule: {
        kind: screen, target: view.lesson.id, weeks: screen === 'hide' ? [week] : [],
      } })
      return weekly(await load(week), '已隐藏，可在课表规则中恢复')
    }
    if (screen === 'rules') {
      if (target === 'add') return add(view, 1, 1, 1, 'rules')
      if (target === 'pick') return view.offset !== undefined ? rules(view, await list()) : await showChoices(0)
      if (view.offset !== undefined && target === 'more') return await showChoices(view.offset + 12)
      if (view.offset !== undefined && target === 'prev') return await showChoices(view.offset - 12)
      if (view.offset !== undefined && /^course_\d+$/.test(target)) {
        return await showChoices(view.offset, Number(target.slice(7)))
      }
      check(/^rule_\d+$/.test(target))
      const reply = await list()
      const rule = reply.rules[Number(target.slice(5))]
      if (!rule || reply.version !== version) return rules(view, reply, '规则已变化，请重新选择。')
      return ruleInfo({ ...original, screen: 'rule', rule })
    }
    if (screen === 'course') {
      if (target === 'hide_all') return courseInfo(view, view.name, view.offset, true)
      if (target === 'edit_all') {
        const reply = await list()
        if (reply.version !== version) return rules(view, reply, '规则已变化，请重新选择。')
        const rule = reply.rules.find(item => item.target === view.name && item.kind === 'editAll')
        return rule ? change({ ...original, screen: 'rule', rule }) : editNamed(view, view.name, view.offset)
      }
    }
    if (screen === 'hideName' && target === 'confirm') {
      await mutate({ op: 'save', week, version, rule: { kind: 'hideAll', targetName: view.name, weeks: [] } })
      return rules(view, await list(), '已隐藏，可在规则中恢复')
    }
    if (screen === 'rule') {
      if (target === 'change') return change(view)
      if (target === 'delete') return ruleInfo({ ...view, screen: 'delete' })
      if (target === 'toggle') {
        await mutate({ op: 'toggle', week, version, id: view.rule.id })
        return rules(view, await list(), view.rule.enabled ? '规则已停用' : '规则已启用')
      }
    }
    if (screen === 'delete' && target === 'confirm') {
      await mutate({ op: 'delete', week, version, id: view.rule.id })
      return rules(view, await list(), '规则已删除')
    }
  } catch (error) {
    // Ask the service again so that it rechecks the active source, account and term.
    // Never restore an old frame after revocation or an account change.
    if (screen === 'week' && target === 'refresh' && (error instanceof ReadError || error instanceof ServiceError)) {
      try {
        const cached = await load(week)
        if (cached.cache && cached.version === version) return weekly(cached, '刷新失败，正在显示本地缓存')
      } catch (retry) {
        if (!(retry instanceof ReadError || retry instanceof ServiceError)) throw retry
      }
    }
    if (error instanceof ReadError) return failure({ ...original, week: reading, weeks: readingWeeks }, error.message)
    if (error instanceof ServiceError || error instanceof SyntaxError ||
        (error instanceof TypeError && !(error instanceof NavigationError))) {
      return failure({ ...original, week: reading, weeks: readingWeeks }, '请在插件设置中检查课表服务和课程来源，试读成功后重试。')
    }
    throw error
  }
  throw new TypeError('Invalid schedule navigation')
}

export const invoke = definePage({
  overview,
  reminders,
  async trial(ctx, capability) {
    if (capability !== scheduleWorkspace.capability) throw new ServiceError('unsupported_service')
    const reply = await ctx.call(scheduleWorkspace, { op: 'week', week: 1 })
    if (reply.op !== 'week' || reply.cache) throw new TypeError('Expected a fresh schedule')
    const { term, week, courses } = reply.data
    const heading = `${term} · 第 ${week} 周`
    if (!courses.length) return heading + ' · 本周无课'
    const first = [...courses].sort(chronological)[0]
    return shorten(`${heading}共 ${courses.length} 次课，首课为${period(first)} · ${first.name}`, 120)
  },
  render,
})
