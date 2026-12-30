import type { FormField, PageFrame, PageNode } from '@sdjupocket/sdk/page'
import type { ScheduleCourse } from '@sdjupocket/sdk/schedule'
import type { CourseFields, RuleDraft, RuleKind, ScheduleRule } from '@sdjupocket/sdk/schedule/workspace'
import { period } from '../shared'
import { semester } from './agenda'
import { button, check, current, frame, section, shorten, type CatalogData, type Detail, type Editor, type Origin, type RuleInfo, type View, type RulesData, type Week } from './view'

const titles: Record<RuleKind, string> = {
  add: '自定义课程', hide: '按周隐藏', hideAll: '隐藏整门课程', edit: '按周修改', editAll: '修改整门课程',
}
const scope = (rule: ScheduleRule) => rule.weeks.length === 0 ? '全学期' : '第 ' + rule.weeks.join('、') + ' 周'
const description = (rule: ScheduleRule) => rule.target || rule.course!.name

function when(rule: ScheduleRule) {
  const position = rule.kind === 'add' ? rule.course : rule
  if (!position?.day) return scope(rule)
  const { day, first, last } = position
  return `${period({ day, first: first!, last: last!, startTime: rule.targetStartTime, endTime: rule.targetEndTime } as ScheduleCourse)} · ${scope(rule)}`
}

export function rules(view: Week, reply: RulesData, notice = '', choices?: CatalogData): PageFrame {
  const title = view.term ? semester(view.term).short : '本学期'
  const state: View = {
    ...current(view), weeks: reply.weeks, version: reply.version, screen: 'rules',
    ruleIds: reply.rules.map(item => item.id), offset: choices?.offset,
  }
  const create = [
    button('add', '添加自定义课程', '也可以点击课表空格，自动带入时间'),
    button('pick', '按课程设置', choices ? '收起课程列表' : '隐藏或修改本学期的同名课程'),
  ]
  if (notice) create.unshift({ id: 'notice', type: 'text', label: shorten(notice) })
  const enabled = reply.rules.filter(item => item.enabled).length
  const hint = `本学期 · 已启用 ${enabled} / ${reply.rules.length}`
  const sections = [section('rules_view', shorten(title + ' · 添加规则', 40), ...create)]
  if (choices) {
    const { names, total, offset } = choices
    const nodes = names.map((name, index) => button('course_' + index, name, name.length > 64 ? name : ''))
    if (!nodes.length) nodes.push({ id: 'no_courses', type: 'text', label: '暂无课程', hint: '请先刷新课表' })
    if (offset > 0) nodes.push(button('prev', '上一页'))
    if (offset + names.length < total) nodes.push(button('more', '下一页'))
    sections.push(section('choices', total > 12 ? `选择课程 · 第 ${offset / 12 + 1} 页` : '选择课程', ...nodes))
  }
  if (!reply.rules.length) sections.push(section('empty_view', hint,
    { id: 'empty', type: 'text', label: '暂无规则', hint: '点按课程可隐藏或修改。规则只影响本机显示，刷新后仍然有效。' }))
  for (const [index, item] of reply.rules.entries()) {
    sections.push(section('entry_' + index, index === 0 ? hint : '',
      button('rule_' + index, titles[item.kind] + ' · ' + description(item), when(item)),
      { id: 'enabled_' + index, type: 'toggle', label: '启用规则', checked: item.enabled ? 1 : 0 }))
  }
  return { op: 'render', title: '课表规则', state: JSON.stringify(state), sections, back: 1 }
}

export function courseInfo(view: Week, name: string, offset: number, confirm = false) {
  const actions = confirm ? [button('confirm', '确认隐藏', '可在课表右上角「规则」中恢复。'), button('back', '取消')]
    : [button('edit_all', '编辑整门课程'), button('hide_all', '隐藏整门课程')]
  return frame({ ...current(view), screen: confirm ? 'hideName' : 'course', name, offset },
    section('scope', confirm ? '隐藏整门课程' : '按课程设置',
      { id: 'name', type: 'record', label: name, hint: '本学期全部同名课程' }, ...actions))
}

export function editNamed(view: Week, name: string, offset: number) {
  return editor({ ...current(view), screen: 'editor', kind: 'editAll', targetName: name, offset },
    [name, '', ''])
}

export function ruleInfo(view: RuleInfo): PageFrame {
  const { rule } = view
  const remove = view.screen === 'delete'
  const summary: PageNode[] = [{
    id: 'summary', type: 'record', label: description(rule), hint: when(rule),
    detail: titles[rule.kind], badge: rule.enabled ? '已启用' : '已停用',
  }]
  if (rule.targetRoom || rule.targetTeacher) {
    summary.push({ id: 'original', type: 'text', label: '原课次',
      hint: [rule.targetRoom, rule.targetTeacher].filter(Boolean).join(' · ') })
  }
  if (rule.course) {
    const { name, room, teacher } = rule.course
    summary.push({ id: 'result', type: 'record', label: rule.kind === 'add' ? '上课信息' : '修改为 ' + name,
      hint: `${room || '地点待定'} · ${teacher || '教师待定'}` })
  }
  const actions: PageNode[] = remove ? [button('confirm', '确认删除', '只删除本地规则，原始课表不受影响')] : [
    button('toggle', rule.enabled ? '停用规则' : '启用规则'),
    ...(rule.kind === 'hideAll' ? [] : [button('change', '编辑规则')]),
    button('delete', '删除规则'),
  ]
  return frame(view, section(remove ? 'delete_view' : 'rule_view', remove ? '删除规则' : '规则详情', ...summary),
    section('manage', '', ...actions, button('back', remove ? '取消' : view.origin ? '返回课程详情' : '返回规则列表')))
}

export function origin(view: Detail): Origin {
  return { lessonId: view.lesson.id, conflict: view.conflict }
}

export function hide(view: Detail, all: boolean): PageFrame {
  const { lesson, conflict } = view
  return frame({ ...current(view), screen: all ? 'hideAll' : 'hide', lesson, conflict },
    section('hide_view', all ? '隐藏整门课程' : '隐藏本次课程', {
      id: 'summary', type: 'record', label: lesson.name,
      hint: all ? '本学期原课程名称相同的所有课次' : `第 ${view.week} 周 · ${period(lesson)}`,
      detail: '稍后可在课表规则中恢复显示。',
    }, button('confirm', '确认隐藏'), button('back', '取消')))
}

function values(course: CourseFields) {
  return [course.name, course.room, course.teacher]
}

export function add(view: Week, day = 1, first = 1, last = first, origin?: Origin): PageFrame {
  return editor({ ...current(view), screen: 'editor', kind: 'add', origin },
    ['', '', '', String(day), String(first), String(last), String(view.week)])
}

export function edit(view: Detail, all: boolean): PageFrame {
  const { lesson } = view
  const { day, first, last } = lesson
  return editor({ ...current(view), screen: 'editor', origin: origin(view), kind: all ? 'editAll' : 'edit', target: lesson.id, day, first, last },
    [...values(lesson), ...(all ? [] : [String(view.week)])])
}

export function change(view: RuleInfo): PageFrame {
  const { kind, id, course, weeks } = view.rule
  check(kind !== 'hideAll')
  const { day, first, last } = course ?? view.rule
  const fields = course ? values(course) : []
  if (kind === 'add') fields.push(String(day), String(first), String(last))
  if (kind !== 'editAll') fields.push(weeks.join(','))
  return editor({ ...current(view), screen: 'editor', origin: view.origin, kind, id, day, first, last }, fields)
}

function schema({ kind }: Editor): [string, number][] {
  const fields: [string, number][] = []
  if (kind !== 'hide') fields.push(['课程名称', 80], ['上课地点', 48], ['任课教师', 48])
  if (kind === 'add') fields.push(['星期（周一至周日填 1–7）', 1], ['开始节次', 2], ['结束节次', 2])
  if (kind !== 'editAll') fields.push(['教学周', 96])
  return fields
}

export function editor(view: Editor, values: string[], error = ''): PageFrame {
  const fields: FormField[] = schema(view).map(([label, max], i) => ({ label, max, value: values[i] }))
  const note: PageNode = view.kind === 'editAll'
    ? { id: 'hint', type: 'text', label: '应用到全学期', hint: '本学期同名课程都会更新。时间保持不变，地点和教师留空则沿用原值。' }
    : { id: 'hint', type: 'text', label: `教学周可选 1–${view.weeks}`,
      hint: '可填本周、单周、双周、全学期，或输入周次，如 1,3,5-8。' }
  const form: PageNode = { id: 'save', type: 'form', label: titles[view.kind], fields, submit: '保存规则' }
  const alert: PageNode[] = error ? [{ type: 'record', id: 'problem', label: error, tone: 'urgent' }] : []
  return frame(view, section('editor_view', titles[view.kind], ...alert, note),
    section('fields', '', form), section('cancel', '', button('back', '取消')))
}

function weeksFor(view: Week, input: string) {
  const all = Array.from({ length: view.weeks }, (_, i) => i + 1)
  if (input === '本周') return [view.week]
  if (input === '单周') return all.filter(i => i % 2 === 1)
  if (input === '双周') return all.filter(i => i % 2 === 0)
  if (input === '全学期') return all
  const numbers = new Set<number>()
  for (const part of input.split(/[,，、]/)) {
    const match = /^(\d{1,2})(?:\s*[-~至～–]\s*(\d{1,2}))?$/.exec(part.trim())
    if (!match) return []
    const begin = Number(match[1])
    const end = Number(match[2] ?? begin)
    if (begin < 1 || begin > end || end > view.weeks) return []
    for (let i = begin; i <= end; i++) numbers.add(i)
  }
  return [...numbers].sort((a, b) => a - b)
}

// Preserve values when the service rejects a change. The form state itself stays on device.
export function submission(view: Editor, values: string[]): RuleDraft | string {
  const limits = schema(view)
  check(values.length === limits.length && limits.every(([, max], i) => values[i].length <= max))
  const { id, kind, target, targetName } = view
  const weeks = kind === 'editAll' ? [] : weeksFor(view, values[values.length - 1])
  if (kind !== 'editAll' && !weeks.length) return '请检查教学周，周次须在本学期范围内。'
  if (kind === 'hide') return { id, kind, weeks }
  const [name, room, teacher] = values
  if (!name) return '请填写课程名称。'
  // A name-only edit deliberately does not bind to any one time. The fixed
  // CourseFields representation still requires valid coordinates.
  if (targetName) {
    check(kind === 'editAll')
    return { kind, targetName, weeks, course: { name, room, teacher, day: 1, first: 1, last: 1 } }
  }
  let { day, first, last } = view
  if (kind === 'add') {
    if (!/^[1-7]$/.test(values[3])) return '请用 1 至 7 表示周一至周日。'
    day = Number(values[3])
    first = Number(values[4])
    last = Number(values[5])
    if (!values.slice(4, 6).every(s => /^\d{1,2}$/.test(s)) || first < 1 || first > last || last > 16) {
      return '节次范围为 1 至 16，结束节次不能早于开始节次。'
    }
  }
  check(day && first && last)
  return { id, target, kind, weeks, course: { name, room, teacher, day, first, last } }
}
