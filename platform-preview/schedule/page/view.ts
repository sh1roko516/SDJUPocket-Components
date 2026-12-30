import type { PageFrame, PageNode, PageSection } from '@sdjupocket/sdk/page'
import type { ScheduleCourse } from '@sdjupocket/sdk/schedule'
import type { RuleDraft, ScheduleRule, WorkspaceReply } from '@sdjupocket/sdk/schedule/workspace'

export type WeekData = Extract<WorkspaceReply, { op: 'week' }>
export type CalendarData = Extract<WorkspaceReply, { op: 'calendar' }>
export type RulesData = Extract<WorkspaceReply, { op: 'rules' }>
export interface Week { week: number, weeks: number, version: string }
export type Conflict = { row: number, col: number }
export type Origin = 'rules' | { lessonId: string, conflict?: Conflict }
export type Editor = Week & {
  screen: 'editor'
  origin?: Origin
  kind: RuleDraft['kind']
  id?: string
  target?: string
  day?: number
  first?: number
  last?: number
}
export type Detail = Week & { screen: 'detail', lesson: ScheduleCourse, custom?: string, conflict?: Conflict }
export type RuleInfo = Week & { screen: 'rule' | 'delete', rule: ScheduleRule, origin?: Origin }
export type View = Week & (
  | { screen: 'week' | 'failure' | 'rules' }
  | { screen: 'calendar', month: number, firstWeek: number }
  | { screen: 'conflicts', row: number, col: number }
  | { screen: 'hide' | 'hideAll', lesson: ScheduleCourse, conflict?: Conflict }
  | Editor | RuleInfo | Detail
)

export function current({ week, weeks, version }: Week): Week {
  return { week, weeks, version }
}

export class NavigationError extends TypeError {}

export function check(ok: unknown): asserts ok {
  if (!ok) throw new NavigationError('Invalid schedule navigation')
}

export function shorten(text: string, limit = 64) {
  return text.length <= limit ? text : text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…'
}

export function section(id: string, title: string, ...nodes: PageNode[]): PageSection {
  return { id, title, nodes }
}

export function button(id: string, label: string, hint = ''): PageNode {
  return { id, type: 'button', label: shorten(label), hint: shorten(hint, 160) }
}

export function frame(view: View, ...sections: PageSection[]): PageFrame {
  const nested = view.screen !== 'week' && view.screen !== 'failure'
  return { op: 'render', state: JSON.stringify(view), sections, ...(nested ? { back: 1 as const } : {}) }
}
