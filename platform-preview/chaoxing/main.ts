import { serve, ServiceError } from '@sdjupocket/sdk'
import { definePage, type PageEvent, type PageFrame, type PageNode, type PageSection } from '@sdjupocket/sdk/page'
import { studyRecords, type StudyCount, type StudyPage, type StudyRequest, type StudySummary } from '@sdjupocket/sdk/study'

const names = { courses: '课程', assignments: '待交作业', exams: '考试' }
const sections = ['courses', 'assignments', 'exams'] as const

function status(item: StudyCount): string {
  if (item.status === 'ok') return `共 ${item.count} 条`
  return item.status === 'changed' ? '来源格式已变化' : '暂时无法读取'
}

function clock(ms: number): string {
  // The source uses Beijing time. Do not depend on the device time zone or Intl support.
  const date = new Date(ms + 8 * 3600_000)
  if (!Number.isFinite(date.getTime())) return '时间未知'
  const pair = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pair(date.getUTCMonth() + 1)}-${pair(date.getUTCDate())} ` +
    `${pair(date.getUTCHours())}:${pair(date.getUTCMinutes())}`
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…'
}

function summary(snapshot: StudySummary): PageFrame {
  return {
    op: 'render', state: '', sections: [
      { id: 'snapshot', title: '学习通', nodes: [{
        id: 'synced', type: 'text', label: `同步于 ${clock(snapshot.fetchedAt)}`,
        hint: '待交作业以同步时为准。时间均为北京时间，可在顶栏或账号页刷新。',
      }] },
      { id: 'preview', title: '记录预览', nodes: sections.map(section => ({
        id: section, type: 'button', label: names[section], hint: status(snapshot[section]),
        enabled: snapshot[section].status === 'ok' ? 1 : 0,
      })) },
    ],
  }
}

// Page size depends on the text length. One base-36 digit per prior page (1–20)
// fits the full 1,000-record range without retaining titles or IDs in UI state.
function navigate({ target, state }: PageEvent): { query: StudyRequest, trail: string } {
  if (!target || target === 'back') return { query: { section: 'summary', offset: 0 }, trail: '' }
  if (target === 'courses' || target === 'assignments' || target === 'exams') {
    return { query: { section: target, offset: 0 }, trail: '' }
  }
  const cursor = JSON.parse(state)
  if (!sections.includes(cursor.section) || typeof cursor.trail !== 'string' || !/^[1-9a-k]{0,999}$/.test(cursor.trail)) {
    throw new TypeError('Invalid study cursor')
  }
  let trail: string = cursor.trail
  if (target === 'previous' && trail) trail = trail.slice(0, -1)
  else if (target === 'next' && Number.isInteger(cursor.step) && cursor.step >= 1 && cursor.step <= 20) {
    trail += cursor.step.toString(36)
  } else throw new TypeError('Invalid study action')
  const offset = Array.from(trail).reduce((sum, digit) => sum + parseInt(digit, 36), 0)
  return { query: { section: cursor.section, offset }, trail }
}

function records(page: StudyPage): PageNode[] {
  const row = (index: number, title: string, hint: string): PageNode => ({
    type: 'text', id: 'row_' + (page.offset + index), label: clip(title, 64), hint: clip(hint, 160),
  })
  switch (page.section) {
    case 'courses': return page.items.map((item, index) => row(index, item.name, ''))
    case 'assignments': return page.items.map((item, index) => {
      const deadline = (item.approximateDeadline ? '预计截止 ' : '截止 ') + clock(item.deadline)
      return row(index, item.title, [deadline, item.course].filter(Boolean).join(' · '))
    })
    case 'exams': return page.items.map((item, index) =>
      row(index, item.title, [item.time, item.status, item.course].filter(Boolean).join(' · ')))
  }
}

function preview(page: StudyPage, trail: string): PageFrame {
  const rows = records(page)
  const header = names[page.section]
  const groups: PageSection[] = []
  if (!rows.length) {
    const empty = page.offset ? '记录已更新，请返回概览重新查看' : `暂无${header}记录`
    groups.push({ id: 'empty', title: header, nodes: [{
      id: 'message', type: 'text', label: page.status === 'ok' ? empty : status(page),
    }] })
  }
  for (let i = 0; i < rows.length; i += 16) {
    const title = `${header} · ${page.offset + 1}–${page.offset + rows.length} / ${page.count}`
    groups.push({ id: 'group_' + i, title: i === 0 ? title : '', nodes: rows.slice(i, i + 16) })
  }
  const actions: PageNode[] = []
  if (trail) actions.push({ id: 'previous', type: 'button', label: '上一页' })
  if (page.next !== null) actions.push({ id: 'next', type: 'button', label: '下一页' })
  actions.push({ id: 'back', type: 'button', label: '返回概览' })
  const step = page.next === null ? null : page.next - page.offset
  const state = JSON.stringify({ section: page.section, trail, step })
  return { op: 'render', state, sections: [...groups, { id: 'actions', title: '', nodes: actions }] }
}

export const invoke = definePage({
  async render(ctx, event) {
    const { query, trail } = navigate(event)
    const snapshot = await ctx.learning.read(query)
    if (snapshot === null) return {
      op: 'render', state: '', sections: [{ id: 'account', title: '学习通', nodes: [{
        type: 'text', id: 'setup', label: '尚无可用的学习记录',
        hint: '请在插件详情确认学习通已登录并授权。可在顶栏或账号页刷新记录。',
      }] }],
    }
    return snapshot.section === 'summary' ? summary(snapshot) : preview(snapshot, trail)
  },
  call(ctx, input) {
    return serve(studyRecords, input, async query => {
      const snapshot = await ctx.learning.read(query)
      if (snapshot === null) throw new ServiceError('missing_reply')
      return snapshot
    })
  },
})
