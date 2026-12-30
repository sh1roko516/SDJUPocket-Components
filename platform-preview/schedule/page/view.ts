import type { PageFrame, PageNode, PageSection } from '@sdjupocket/sdk/page'
import type { ScheduleCourse } from '@sdjupocket/sdk/schedule'
import type { RuleDraft, ScheduleRule, WorkspaceReply } from '@sdjupocket/sdk/schedule/workspace'

export type WeekData = Extract<WorkspaceReply, { op: 'week' }>
export type CalendarData = Extract<WorkspaceReply, { op: 'calendar' }>
export type CatalogData = Extract<WorkspaceReply, { op: 'catalog' }>
export type RulesData = Extract<WorkspaceReply, { op: 'rules' }>
export interface Week { week: number, weeks: number, version: string, start?: string, term?: string }
export type Conflict = { row: number, col: number, offset: number }
export type Origin = 'rules' | { lessonId: string, conflict?: Conflict }
export type Editor = Week & {
  screen: 'editor'
  origin?: Origin
  kind: RuleDraft['kind']
  id?: string
  target?: string
  targetName?: string
  offset?: number
  day?: number
  first?: number
  last?: number
}
export type Detail = Week & { screen: 'detail', lesson: ScheduleCourse, custom?: string, conflict?: Conflict }
export type RuleInfo = Week & { screen: 'rule' | 'delete', rule: ScheduleRule, origin?: Origin }
export type View = Week & (
  | { screen: 'week' | 'failure' }
  | { screen: 'rules', ruleIds: string[], offset?: number }
  | { screen: 'course' | 'hideName', name: string, offset: number }
  | { screen: 'calendar' }
  | ({ screen: 'conflicts' } & Conflict)
  | { screen: 'hide' | 'hideAll', lesson: ScheduleCourse, conflict?: Conflict }
  | Editor | RuleInfo | Detail
)

export function current({ week, weeks, version, start, term }: Week): Week {
  return { week, weeks, version, start, term }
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

export function frame(view: View, ...sections: PageSection[]): Extract<PageFrame, { op: 'render' }> {
  const nested = view.screen !== 'week' && view.screen !== 'failure'
  const [first, ...others] = sections
  const title = nested ? first.title : '课表'
  return {
    op: 'render', title, state: JSON.stringify(view), sections: [{ ...first, title: '' }, ...others],
    ...(nested ? { back: 1 as const } : {}),
  }
}
