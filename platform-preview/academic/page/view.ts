import type { AcademicColumn, AcademicExam, AcademicGrade, AcademicGroup, AcademicReply } from '@sdjupocket/sdk/academic'
import type { PageFrame, PageNode, PageSection } from '@sdjupocket/sdk/page'

export const groupWindow = 4
export const fieldWindow = 5

// Keep navigation metadata only. Neither course names nor marks belong in state.
export interface Cursor {
  group: number
  offset: number
  open: boolean
  sizes: string
  returned: number
  total: number
  groups: number
  stamp: number
}

export interface View {
  column: AcademicColumn
  exams: Cursor
  grades: Cursor
  detail?: { row: number, start: number }
}

function section(id: string, ...nodes: PageNode[]): PageSection {
  return { id, title: '', nodes }
}

function button(id: string, label: string, hint?: string): PageNode {
  return { id, type: 'button', label, hint }
}

function tabs(view: View, body: PageSection[]): PageFrame {
  return {
    op: 'render', state: JSON.stringify(view), title: '考试与成绩', actions: ['refresh'],
    sections: [
      section('categories', {
        id: 'column', type: 'tabs', label: '教务记录', options: ['考试安排', '成绩'],
        selected: view.column === 'exams' ? 0 : 1,
      }),
      section('actions', button('refresh', '刷新')),
      ...body,
    ],
  }
}

export function failure(view: View) {
  const column = view.column === 'exams' ? '考试安排' : '成绩'
  return tabs(view, [section('failure', {
    type: 'text', id: 'message', label: '暂时无法读取' + column,
    hint: '请检查网络、校园账号和插件设置中的教务来源与授权，再重试。',
  }, button('retry', '重试'))])
}

function groupName(group: AcademicGroup) {
  if ('finished' in group && !group.finished && group.name === '未结束') return '待参加'
  return group.name
}

function heading(group: AcademicGroup): PageNode {
  if ('finished' in group) {
    return { id: 'summary', type: 'record', label: groupName(group), badge: `${group.count} 场` }
  }
  const { gpa } = group
  return {
    id: 'summary', type: 'record', label: `${group.name} · ${group.count} 门`,
    badge: 'GPA ' + (gpa.average || '—'),
    hint: gpa.count ? `计入 ${gpa.count} 门 · ${gpa.credits} 学分` : '暂无可计入的课程',
  }
}

function groupHeader(group: AcademicGroup, index: number, open: boolean) {
  const nodes: PageNode[] = []
  if (open) {
    nodes.push(heading(group))
    if ('problem' in group && group.problem) {
      nodes.push({
        id: 'problem', type: 'record', label: group.count ? '上次记录' : '该学期暂未同步', hint: group.problem,
      })
    }
  }
  const name = groupName(group)
  const caption = 'finished' in group ? `${group.count} 场` :
    `${group.count} 门 · GPA ${group.gpa.average || '—'}${group.problem ? ' · 同步异常' : ''}`
  nodes.push(button('group_' + index, open ? '收起' : '展开 · ' + brief(name), open ? undefined : caption))
  return section('heading_' + index, ...nodes)
}

function brief(text: string) {
  return text.length > 48 ? text.slice(0, 47).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…' : text
}

function summary(row: AcademicGrade | AcademicExam, index: number): PageNode {
  const id = 'row_' + index
  if ('time' in row) {
    return {
      type: 'record', id, label: row.title, badge: row.type,
      hint: row.time || '考试时间待公布', detail: row.place || '考试地点待公布',
    }
  }
  return {
    type: 'record', id, label: row.title, badge: row.score || '—',
    tone: row.passed === false ? 'urgent' : 'normal',
    hint: [
      row.credits && row.credits + ' 学分',
      row.converted ? '折算绩点 ' + row.converted : row.points && '绩点 ' + row.points,
      !row.included && '未计入 GPA',
    ].filter(Boolean).join(' · '),
    detail: [
      brief(row.fields['修读要求'] || ''), brief(row.fields['修读方式'] || ''),
      row.passed === null ? '' : row.passed ? '通过' : '未通过',
    ].filter(Boolean).join(' · '),
  }
}

function records(data: AcademicReply, group: AcademicGroup) {
  const body: PageSection[] = []
  if (!group.count) {
    const label = 'finished' in group ? (group.finished ? '暂无已结束的考试' : '暂无待参加的考试') : '暂无已公布成绩'
    if (!('problem' in group && group.problem)) body.push(section('empty_group', { id: 'empty', type: 'text', label }))
  }
  data.rows.forEach((row, i) => {
    const nodes = [summary(row, i)]
    if (Object.keys(row.fields).length) nodes.push(button('detail_' + i, '查看明细'))
    body.push(section('course_' + i, ...nodes))
  })
  const end = data.offset + data.rows.length
  if (data.offset || end < group.count) {
    const nodes: PageNode[] = [{ id: 'range', type: 'text', label: `第 ${data.offset + 1}–${end} 条 · 共 ${group.count} 条` }]
    if (data.offset) nodes.push(button('previous', '上一页'))
    if (end < group.count) nodes.push(button('next', '下一页'))
    body.push(section('paging', ...nodes))
  }
  if ('notes' in group && group.notes?.length) {
    const notes = group.notes.join('　')
    body.push(section('instructions', notes.length <= 256
      ? { id: 'note', type: 'record', label: '考试须知', hint: notes }
      : button('notes', '考试须知', `查看全部 ${group.notes.length} 条`)))
  }
  return body
}

export function list(view: View, data: AcademicReply, changed: boolean): PageFrame {
  const body: PageSection[] = []
  const { groups, group, column } = data
  if (changed) body.push(section('reset', { id: 'changed', type: 'text', label: '教务记录已变化，请重新选择。' }))
  if (data.warning) body.push(section('notice', {
    id: 'warning', type: 'record', label: data.cached ? '正在显示本地记录' : '同步提示', hint: data.warning,
  }, button('retry', '重试')))
  if (!groups.length) body.push(section('no_records', {
    id: 'empty', type: 'text', label: column === 'exams' ? '暂无考试安排' : '暂无已公布成绩',
  }))
  const start = group - group % groupWindow
  if (start) body.push(section('earlier', button('groups_previous', '上一组')))
  groups.slice(start, start + groupWindow).forEach((item, i) => {
    const active = start + i === group && view[column].open
    body.push(groupHeader(item, start + i, active))
    if (active) body.push(...records(data, item))
  })
  if (start + groupWindow < groups.length) body.push(section('later', button('groups_next', '下一组')))
  const time = new Date(data.updatedAt + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
  body.push(section('footer', {
    type: 'text', id: 'updated', label: (data.cached ? '本地记录' : '教务系统') + ' · 更新于 ' + time,
  }))
  // Native lists keep a scroll anchor for each tab. A different group or row
  // window starts at the top even when it reuses the same controls.
  body[0] = { ...body[0], id: `${body[0].id}_${group}_${data.offset}` }
  return tabs(view, body)
}

// Split at code point boundaries. Keep oversized provider fields accessible in full.
function fieldNodes(index: number, name: string, value: string) {
  const nodes: PageNode[] = []
  let rest = value || '—'
  do {
    const part = rest.slice(0, 256).replace(/[\uD800-\uDBFF]$/, '')
    const text = part.trim()
    if (text) nodes.push({ id: `field_${index}_${nodes.length}`, type: 'record', label: name, hint: text })
    rest = rest.slice(part.length)
  } while (rest)
  return nodes
}

export function detail(view: View, data: AcademicReply): PageFrame | undefined {
  if (!view.detail) return
  const { row, start } = view.detail
  const sections: PageSection[] = []
  const notes = row === -1
  if (notes) {
    const messages = data.column === 'exams' && data.groups[data.group]?.notes
    if (!messages || !messages.length) return
    sections.push(section('instructions', ...messages.map((label, i): PageNode => ({
      id: 'note_' + i, type: 'record', label,
    }))))
  } else {
    const selected = data.rows[row]
    if (!selected) return
    const fields = Object.entries(selected.fields)
    if (start >= fields.length) return
    sections.push(section(`course_${row}_${start}`, summary(selected, row)))
    const nodes = fields.slice(start, start + fieldWindow).flatMap(([key, value], i) => fieldNodes(start + i, key, value))
    sections.push(section('fields', ...nodes))
    const actions: PageNode[] = []
    if (start) actions.push(button('fields_previous', '上一页明细'))
    if (start + fieldWindow < fields.length) actions.push(button('fields_next', '下一页明细'))
    if (actions.length) sections.push(section('more_fields', ...actions))
  }
  sections.push(section('close', button('back', notes ? '返回考试安排' : '收起明细')))
  return {
    op: 'render', title: notes ? '考试须知' : data.column === 'exams' ? '考试明细' : '成绩明细',
    back: 1, state: JSON.stringify(view), sections,
  }
}
