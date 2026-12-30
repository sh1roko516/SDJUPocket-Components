import { ServiceError, type Context } from '@sdjupocket/sdk'
import { definePage, type PageEvent, type PageFrame } from '@sdjupocket/sdk/page'
import { chronological, period } from '../shared'
import { scheduleWorkspace, type WorkspaceRequest } from '@sdjupocket/sdk/schedule/workspace'
import { calendar, coordinates, detail, occupied, weekly } from './agenda'
import { add, change, edit, editor, hide, origin, ruleInfo, rules, submission } from './rules'
import { NavigationError, button, check, current, frame, section, shorten, type View, type Week } from './view'

class ReadError extends Error {}

function failure(view: Week, reason: string) {
  return frame({ ...current(view), screen: 'failure' }, section('failure_view', '', {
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
  async function read(request: WorkspaceRequest) {
    const reply = await ctx.call(scheduleWorkspace, request)
    if (reply.op === 'error') throw new ReadError(reply.message)
    return reply
  }
  async function load(number: number, refresh = false) {
    reading = number
    const reply = await read(refresh ? { op: 'week', week: number, refresh } : { op: 'week', week: number })
    check(reply.op === 'week')
    return reply
  }
  async function list() {
    const reply = await read({ op: 'rules', week })
    check(reply.op === 'rules')
    return reply
  }
  async function mutate(request: WorkspaceRequest) {
    check((await read(request)).op === 'saved')
  }
  try {
    if (target === '' || target === '@refresh' || target === '@tick' || target === 'retry' || target === 'first') {
      return weekly(await load(target === 'first' ? 1 : week, target === '@refresh' || target === 'retry'))
    }
    if (screen === 'week' && target === 'week' && value !== 'open') {
      check(value === 'next' ? week < weeks : value === 'previous' && week > 1)
      return weekly(await load(week + (value === 'next' ? 1 : -1)))
    }
    if ((screen === 'week' && target === 'week') || screen === 'calendar') {
      if (screen === 'calendar') {
        if (back || (target === 'month' && value === 'open')) return weekly(await load(week))
        if (target === 'calendar') {
          const [row] = coordinates(value)
          const number = view.firstWeek + row
          check(number <= weeks)
          return weekly(await load(number))
        }
        check(target === 'month' && (value === 'next' || value === 'previous'))
      }
      const data = await read({ op: 'calendar', week })
      check(data.op === 'calendar')
      return calendar(view, data, screen === 'calendar' ? view.month + (value === 'next' ? 1 : -1) : undefined)
    }
    if ((screen === 'week' && target === 'grid') || (screen === 'conflicts' && !back)) {
      const [row, col] = screen === 'conflicts' ? [view.row, view.col] : coordinates(value)
      if (screen === 'conflicts') check(/^pick_\d+$/.test(target))
      const reply = await load(week)
      if (reply.version !== version) return weekly(reply, '课表已变化，请重新选择。')
      return occupied(reply, row, col, screen === 'conflicts' ? Number(target.slice(5)) : undefined) ??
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
      if (view.id) return rules(view, await list(), '规则已更新')
      return weekly(await load(week), '规则已保存')
    }
    check(value === '')
    if (back) {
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
        return occupied(reply, view.conflict.row, view.conflict.col) ?? weekly(reply)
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
      check(/^rule_\d+$/.test(target))
      const reply = await list()
      const rule = reply.rules[Number(target.slice(5))]
      if (!rule || reply.version !== version) return rules(view, reply, '规则已变化，请重新选择。')
      return ruleInfo({ ...original, screen: 'rule', rule })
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
    if (error instanceof ReadError) return failure({ ...original, week: reading }, error.message)
    if (error instanceof ServiceError || error instanceof SyntaxError ||
        (error instanceof TypeError && !(error instanceof NavigationError))) {
      return failure({ ...original, week: reading }, '请在插件设置中检查课表服务和课程来源，试读成功后重试。')
    }
    throw error
  }
  throw new TypeError('Invalid schedule navigation')
}

export const invoke = definePage({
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
