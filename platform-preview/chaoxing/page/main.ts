import { ServiceError, type Context } from '@sdjupocket/sdk'
import {
  chaoxingRecords, type ChaoxingFilter, type ChaoxingOrder, type ChaoxingPage, type ChaoxingSummary,
} from '@sdjupocket/sdk/chaoxing'
import { definePage, type PageEvent, type PageFrame, type PageNode, type PageSection } from '@sdjupocket/sdk/page'
import { clock, offsetOf, paging, status, turnPage } from '../shared'

interface View {
  tab: 'assignments' | 'exams'
  order: ChaoxingOrder
  filter: ChaoxingFilter
  trail: string
  total?: number
  count?: number
}

function navigate({ target, value, state }: PageEvent): View {
  if (!state && (!target || target === '@refresh' || target === '@tick')) {
    return { tab: 'assignments', order: 'deadline', filter: 'all', trail: '' }
  }
  const { tab, order, filter, trail, step, total, count } = JSON.parse(state)
  if (!['assignments', 'exams'].includes(tab) || !['deadline', 'course'].includes(order)
    || !['all', 'urgent'].includes(filter)) throw new TypeError('Invalid chaoxing view')
  const first: View = { tab, order, filter, trail: '' }
  if (value === '0' || value === '1') {
    if (target === 'tab') return { ...first, tab: value === '1' ? 'exams' : 'assignments' }
    if (tab === 'assignments' && target === 'order') return { ...first, order: value === '1' ? 'course' : 'deadline' }
    if (tab === 'assignments' && target === 'urgent') return { ...first, filter: value === '1' ? 'urgent' : 'all' }
  } else if (value === '') {
    if (target === '@refresh') return first
    return { ...first, total, count, trail: target === '@tick' ? trail : turnPage(target, trail, step) }
  }
  throw new TypeError('Invalid chaoxing action')
}

function tabs(view: View): PageSection {
  return { id: 'navigation', title: '', nodes: [{
    id: 'tab', type: 'tabs', label: '学习', options: ['作业', '考试'], selected: view.tab === 'assignments' ? 0 : 1,
  }] }
}

function overview(view: View, summary: ChaoxingSummary): PageSection[] {
  const sync: PageNode = { id: 'synced', type: 'text', label: `更新于 ${clock(summary.fetchedAt)}` }
  if (view.tab === 'exams') return [{ id: 'snapshot', title: '', nodes: [sync] }]
  const nodes: PageNode[] = [{
    id: 'totals', type: 'metrics', label: '作业概览', labels: ['待交作业', '课程总数'],
    values: [String(summary.assignments.count ?? '—'), String(summary.courses.count ?? '—')],
  }, sync]
  if (summary.courses.status !== 'ok') {
    nodes.push({ id: 'course_notice', type: 'text', label: '课程' + status(summary.courses) })
  }
  return [
    { id: 'snapshot', title: '', nodes },
    { id: 'filters', title: '', nodes: [
      { id: 'order', type: 'tabs', label: '作业排序', options: ['按紧急度', '按课程'], selected: view.order === 'course' ? 1 : 0 },
      { id: 'urgent', type: 'toggle', label: '只看紧急作业', hint: '距截止不足 24 小时', checked: view.filter === 'urgent' ? 1 : 0 },
    ] },
  ]
}

function remaining(ms: number): string {
  if (ms <= 0) return '已截止'
  const minutes = Math.floor(ms / 60_000)
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return `剩余 ${Math.floor(hours / 24)} 天 ${hours % 24} 小时`
  if (hours > 0) return `剩余 ${hours} 小时 ${minutes % 60} 分钟`
  return minutes > 0 ? `剩余 ${minutes} 分钟` : '不足 1 分钟'
}

function rows(page: ChaoxingPage, now: number): PageNode[] {
  if (page.section === 'assignments') return page.items.map((item, index) => {
    const ms = item.deadline - now
    return {
      id: 'row_' + (page.offset + index), type: 'record', label: item.title, hint: item.course || '课程未标注',
      detail: (item.approximateDeadline ? '预计截止 ' : '截止 ') + clock(item.deadline),
      badge: remaining(ms), tone: ms > 0 && ms < 86_400_000 ? 'urgent' : 'normal',
    }
  })
  if (page.section === 'exams') return page.items.map((item, index) => ({
    id: 'row_' + (page.offset + index), type: 'record', label: item.title, hint: item.course || '课程未标注',
    detail: item.time || '考试时间未标注', badge: item.status || '状态未标注',
  }))
  throw new TypeError('Unexpected record type')
}

// Keep each card's identity across sorts and countdown updates. Number equal
// keys within the page so duplicate records and collisions stay distinct.
function cardId(item: ChaoxingPage['items'][number], seen: Map<number, number>): string {
  const key = JSON.stringify(item)
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0
  const occurrence = seen.get(hash) ?? 0
  seen.set(hash, occurrence + 1)
  return `card_${(hash >>> 0).toString(36)}_${occurrence}`
}

async function readPage(ctx: Context, view: View): Promise<ChaoxingPage> {
  const offset = offsetOf(view.trail)
  const result = await ctx.call(chaoxingRecords, view.tab === 'assignments'
    ? { section: view.tab, offset, order: view.order, filter: view.filter }
    : { section: view.tab, offset })
  if (result.section !== view.tab) throw new TypeError('Unexpected section')
  return result
}

function render(view: View, sections: PageSection[], step: number | null = null): PageFrame {
  return { op: 'render', state: JSON.stringify({ ...view, step }), sections: [tabs(view), ...sections] }
}

async function load(ctx: Context, view: View): Promise<PageFrame> {
  const summary = await ctx.call(chaoxingRecords, { section: 'summary', offset: 0 })
  if (summary.section !== 'summary') throw new TypeError('Expected summary')
  const sections = overview(view, summary)
  const pageName = view.tab === 'exams' ? '考试' : view.filter === 'urgent' ? '紧急作业' : '待交作业'
  // A deadline can shift all offsets. The urgent set can also grow without
  // changing the overall pending count. Discard the old trail in either case.
  const total = summary[view.tab].count
  if (view.trail && view.total !== total) view = { ...view, trail: '' }
  let page = total !== null ? await readPage(ctx, view) : null
  if (page && page.offset && page.count && (view.count !== page.count || !page.items.length)) {
    view = { ...view, trail: '' }
    page = await readPage(ctx, view)
  }
  if (!page || !page.items.length) {
    const label = page?.status === 'ok' ? '暂无' + pageName : pageName + status(page ?? summary[view.tab])
    sections.push({ id: 'notice', title: '', nodes: [{ type: 'text', id: 'message', label }] })
    return render({ ...view, trail: '', total: undefined, count: undefined }, sections)
  }
  const title = `${pageName} · ${page.offset + 1}–${page.offset + page.items.length} / ${page.count}`
  const seen = new Map<number, number>()
  for (const [index, row] of rows(page, Date.now()).entries()) {
    sections.push({ id: cardId(page.items[index], seen), title: index === 0 ? title : '', nodes: [row] })
  }
  const actions = paging(view.trail, page.next)
  if (actions.length) sections.push({ id: 'actions', title: '', nodes: actions })
  return render({ ...view, total: total ?? undefined, count: page.count ?? undefined },
    sections, page.next === null ? null : page.next - page.offset)
}

export const invoke = definePage({
  async render(ctx, event) {
    const view = navigate(event)
    try {
      return await load(ctx, view)
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error
      const missing = error.code === 'missing_reply'
      return render({ ...view, trail: '' }, [{ id: 'account', title: '', nodes: [{
        id: 'setup', type: 'text', label: missing ? '暂无学习通缓存' : '暂时无法读取学习记录',
        hint: missing ? '请在顶栏同步后重试。' : '请确认已选择学习通适配器、登录并授权，再同步重试。',
      }] }])
    }
  },
})
