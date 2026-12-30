import { serve, ServiceError } from '@sdjupocket/sdk'
import { definePage, type PageEvent, type PageFrame, type PageNode, type PageSection } from '@sdjupocket/sdk/page'
import { chaoxingRecords, type ChaoxingPage, type ChaoxingRequest, type ChaoxingSummary } from '@sdjupocket/sdk/chaoxing'
import { clock, offsetOf, paging, status, turnPage } from './shared'

const names = { courses: '课程', assignments: '待交作业', exams: '考试' }
const sections = ['courses', 'assignments', 'exams'] as const

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…'
}

function summary(snapshot: ChaoxingSummary): PageFrame {
  return {
    op: 'render', state: '', sections: [
      { id: 'snapshot', title: '学习通', nodes: [{
        id: 'synced', type: 'text', label: `同步于 ${clock(snapshot.fetchedAt)}`,
        hint: '待交作业已排除到期项。时间均为北京时间，可在顶栏或账号页同步。',
      }] },
      { id: 'preview', title: '记录预览', nodes: sections.map(section => ({
        id: section, type: 'button', label: names[section], hint: status(snapshot[section]),
        enabled: snapshot[section].status === 'ok' ? 1 : 0,
      })) },
    ],
  }
}

function navigate({ target, state }: PageEvent): { query: ChaoxingRequest, trail: string, count?: number } {
  if (!target || target === 'back' || target === '@refresh' || target === '@tick' && !state) {
    return { query: { section: 'summary', offset: 0 }, trail: '' }
  }
  if (target === 'courses' || target === 'assignments' || target === 'exams') {
    return { query: { section: target, offset: 0 }, trail: '' }
  }
  const cursor = JSON.parse(state)
  if (!sections.includes(cursor.section)) throw new TypeError('Invalid chaoxing section')
  const trail = target === '@tick' ? cursor.trail : turnPage(target, cursor.trail, cursor.step)
  return { query: { section: cursor.section, offset: offsetOf(trail) }, trail, count: cursor.count }
}

function records(page: ChaoxingPage): PageNode[] {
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

function preview(page: ChaoxingPage, trail: string): PageFrame {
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
  const actions = paging(trail, page.next)
  actions.push({ id: 'back', type: 'button', label: '返回概览' })
  const step = page.next === null ? null : page.next - page.offset
  const state = JSON.stringify({ section: page.section, trail, step, count: page.count })
  return { op: 'render', state, sections: [...groups, { id: 'actions', title: '', nodes: actions }] }
}

export const invoke = definePage({
  async render(ctx, event) {
    const { query, trail, count } = navigate(event)
    let snapshot = await ctx.chaoxing.read(query)
    if (snapshot?.section === 'assignments' && trail && snapshot.count !== count) {
      snapshot = await ctx.chaoxing.read({ section: 'assignments', offset: 0 })
    }
    if (snapshot === null) return {
      op: 'render', state: '', sections: [{ id: 'account', title: '学习通', nodes: [{
        type: 'text', id: 'setup', label: '尚无可用的学习记录',
        hint: '请在插件详情确认学习通已登录并授权。可在顶栏或账号页同步记录。',
      }] }],
    }
    return snapshot.section === 'summary' ? summary(snapshot) : preview(snapshot, snapshot.offset ? trail : '')
  },
  call(ctx, input) {
    return serve(chaoxingRecords, input, async query => {
      const snapshot = await ctx.chaoxing.read(query)
      if (snapshot === null) throw new ServiceError('missing_reply')
      return snapshot
    })
  },
})
