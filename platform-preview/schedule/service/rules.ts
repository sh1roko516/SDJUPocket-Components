import type { ScheduleCourse, ScheduleReply } from '@sdjupocket/sdk/schedule'
import { chronological, unusualTime } from '../shared'
import { checkRules, type RuleDraft, type ScheduleRule, type WorkspaceRequest } from '@sdjupocket/sdk/schedule/workspace'
import { fits, ScheduleError, type RuleBook } from './storage'

export type Mutation = Extract<WorkspaceRequest, { version: string }>

export function applyRules(raw: ScheduleReply, rules: ScheduleRule[]) {
  const courses: ScheduleCourse[] = []
  const custom: Record<string, string> = Object.create(null)
  const active = rules.filter(rule => rule.enabled && (!rule.weeks.length || rule.weeks.includes(raw.week)))
  for (const original of raw.courses) {
    const time = unusualTime(original)
    const matches = active.filter(r => r.target === original.name && (r.day === undefined ||
      (r.day === original.day && r.first === original.first && r.last === original.last &&
       r.targetTeacher === original.teacher && r.targetRoom === original.room &&
       (r.targetStartTime ? r.targetStartTime + '-' + r.targetEndTime : '') === time)))
    if (matches.some(r => r.kind === 'hide' || r.kind === 'hideAll')) continue
    // One occurrence takes precedence over a semester-wide edit. All targets use the
    // original name and period, so renames and replacing the provider never retarget a rule.
    const change = (matches.find(r => r.kind === 'edit') ?? matches.find(r => r.kind === 'editAll'))?.course
    courses.push(change ? {
      ...original, name: change.name, room: change.room || original.room, teacher: change.teacher || original.teacher,
    } : original)
  }

  const reserved = new Set(raw.courses.map(c => c.id))
  for (const rule of active) {
    if (rule.kind !== 'add' || !rule.course) continue
    let id = 'custom:' + rule.id
    while (reserved.has(id)) id += '_'
    reserved.add(id)
    custom[id] = rule.id
    courses.push({ ...rule.course, id })
  }
  // Raw whole-term totals are never a correct summary after editing. Only
  // the calendar operation may expose the adjusted daily counts.
  const { counts: _rawCounts, catalog: _catalog, ...metadata } = raw
  return { data: { ...metadata, courses: courses.sort(chronological) }, custom }
}

function matchingScope(entry: ScheduleRule, other: ScheduleRule) {
  return entry.kind !== 'add' && entry.kind === other.kind && entry.target === other.target &&
    entry.day === other.day && entry.first === other.first && entry.last === other.last &&
    entry.targetTeacher === other.targetTeacher && entry.targetRoom === other.targetRoom &&
    entry.targetStartTime === other.targetStartTime && entry.targetEndTime === other.targetEndTime &&
    entry.weeks.join() === other.weeks.join()
}

function materialize(raw: ScheduleReply, rules: ScheduleRule[], draft: RuleDraft, nextId: string): ScheduleRule {
  const { kind, course } = draft
  const weeks = [...draft.weeks].sort((a, b) => a - b)
  if (weeks.some(n => n > raw.weeks)) throw new ScheduleError('所选周次超出当前学期，请调整后重试。')

  const old = rules.find(rule => rule.id === draft.id)
  if (draft.id && old?.kind !== kind) throw new ScheduleError('这条规则已变化，请重新打开规则列表。')
  const base = { id: old?.id ?? nextId, enabled: old?.enabled ?? true, weeks, kind }
  if (kind === 'add') return { ...base, course }

  const original = raw.courses.find(c => c.id === draft.target)
  if (!old && !original && !draft.targetName) throw new ScheduleError('课程已变化，请重新打开课程详情。')
  const target = old?.target ?? original?.name ?? draft.targetName
  const timing = old ?? (original && unusualTime(original) ?
    { targetStartTime: original.startTime, targetEndTime: original.endTime } : undefined)
  const slot = kind === 'hideAll' || kind === 'editAll' ? {} : {
    ...(timing?.targetStartTime && { targetStartTime: timing.targetStartTime, targetEndTime: timing.targetEndTime }),
    targetRoom: old?.targetRoom ?? original?.room, targetTeacher: old?.targetTeacher ?? original?.teacher,
    day: old?.day ?? original?.day, first: old?.first ?? original?.first, last: old?.last ?? original?.last,
  }
  const rule = { ...base, ...slot, target, ...(course && { course }) }
  const prior = rules.find(item => matchingScope(item, rule))
  if (!old && prior) rule.id = prior.id
  return rule
}

export function editRules(book: RuleBook, raw: ScheduleReply, action: Mutation): RuleBook {
  const terms = { ...book.terms }
  let rules = terms[raw.start] ?? []
  const revision = book.revision + 1
  if (action.op === 'save') {
    const rule = materialize(raw, rules, action.rule, 'r' + revision.toString(36))
    rules = [rule, ...rules.filter(item => item.id !== rule.id)]
  } else {
    const current = rules.find(item => item.id === action.id)
    if (!current) throw new ScheduleError('未找到该规则，请重新打开规则列表。')
    rules = action.op === 'toggle'
      ? rules.map(item => item === current ? { ...current, enabled: !current.enabled } : item)
      : rules.filter(item => item !== current)
  }
  if (rules.length > 12 || !fits(rules, 3900)) throw new ScheduleError('本学期规则已满，请删除部分规则或缩短课程信息。')
  checkRules(rules)
  if (rules.length) terms[raw.start] = rules
  else delete terms[raw.start]
  return { revision, terms }
}
