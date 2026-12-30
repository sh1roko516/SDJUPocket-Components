import { ServiceError, type Context } from '@sdjupocket/sdk'
import { academicRecords, type AcademicReply } from '@sdjupocket/sdk/academic'
import { definePage, type PageEvent, type PageFrame } from '@sdjupocket/sdk/page'
import { preview } from '../shared'
import { detail, failure, fieldWindow, groupWindow, list, type Cursor, type View } from './view'

function initial(group = 0): Cursor {
  return { group, offset: 0, open: true, sizes: '', returned: 0, total: 0, groups: 0, stamp: 0 }
}

class NavigationError extends TypeError {}

function check(ok: unknown): asserts ok {
  if (!ok) throw new NavigationError('Invalid academic navigation')
}

function navigate({ target, value, state }: PageEvent): View {
  if (!state) {
    check(target === '' || target === '@refresh' || target === '@tick')
    return { column: 'exams', exams: initial(), grades: initial() }
  }
  const view: View = JSON.parse(state)
  const column = view.column
  check(column === 'exams' || column === 'grades')
  const cursor = view[column]
  if (target === '@tick') return view
  if (target === '@refresh' || target === 'refresh' || target === 'retry' || target === '@back' || target === 'back') {
    delete view.detail
    return view
  }
  if (view.detail) {
    const next = target === 'fields_next'
    check(next || (target === 'fields_previous' && view.detail.start > 0))
    view.detail.start += next ? fieldWindow : -fieldWindow
    return view
  }
  if (target === 'column') {
    check(value === '0' || value === '1')
    view.column = value === '0' ? 'exams' : 'grades'
    return view
  }
  const group = /^group_(\d+)$/.exec(target)
  if (group || target === 'groups_previous' || target === 'groups_next') {
    const window = cursor.group - cursor.group % groupWindow
    const index = group ? Number(group[1]) : window + (target === 'groups_next' ? groupWindow : -groupWindow)
    check(index >= 0 && index < cursor.groups)
    if (index === cursor.group) cursor.open = !cursor.open
    else view[column] = initial(index)
    return view
  }
  check(cursor.open)
  if (target === 'next') {
    check(cursor.returned > 0 && cursor.offset + cursor.returned < cursor.total)
    // Replies shrink to fit the wire budget. Keep a compact history for exact
    // reverse paging, falling back to the preceding record for very deep lists.
    cursor.sizes = (cursor.sizes + cursor.returned).slice(-512)
    cursor.offset += cursor.returned
  } else if (target === 'previous') {
    check(cursor.offset > 0)
    cursor.offset -= Number(cursor.sizes.slice(-1)) || 1
    cursor.sizes = cursor.sizes.slice(0, -1)
  } else if (target === 'notes') {
    check(column === 'exams')
    view.detail = { row: -1, start: 0 }
  } else {
    const match = /^detail_(\d+)$/.exec(target)
    check(match && Number(match[1]) < cursor.returned)
    view.detail = { row: Number(match[1]), start: 0 }
  }
  return view
}

async function render(ctx: Context, event: PageEvent): Promise<PageFrame> {
  const view = navigate(event)
  const { column } = view
  const cursor = view[column]
  const refresh = ['refresh', '@refresh', 'retry'].includes(event.target)
  let data: AcademicReply
  try {
    const query = { column, group: cursor.group, offset: cursor.offset, refresh }
    data = await ctx.call(academicRecords, query)
    if (data.column === 'exams' && !cursor.groups && !cursor.stamp && !data.group &&
        (event.target === '' || event.target === 'retry' || event.target === 'column') &&
        !data.groups[0]?.count && !data.warning) {
      const first = data.groups.findIndex(item => item.count > 0)
      if (first > 0) data = await ctx.call(academicRecords, { ...query, group: first, refresh: false })
    }
  } catch (error) {
    if (!(error instanceof ServiceError || error instanceof SyntaxError || error instanceof TypeError)) throw error
    delete view.detail
    return failure(view)
  }

  // The adapter can advance its snapshot independently or rewind a cursor
  // after refresh. Never open a different student's row at an old index.
  const changed = !!cursor.stamp && (cursor.stamp !== data.updatedAt ||
    cursor.group !== data.group || cursor.offset !== data.offset)
  view[column] = {
    group: data.group, offset: data.offset, open: cursor.open, sizes: changed ? '' : cursor.sizes,
    returned: data.rows.length, total: data.groups[data.group]?.count ?? 0,
    groups: data.groups.length, stamp: data.updatedAt,
  }
  if (view.detail && !changed) {
    const frame = detail(view, data)
    if (frame) return frame
  }
  const reset = !!view.detail || (changed && !refresh)
  delete view.detail
  return list(view, data, reset)
}

export const invoke = definePage({ render, trial: preview(academicRecords) })
