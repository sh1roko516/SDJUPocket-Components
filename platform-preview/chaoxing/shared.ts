import type { ChaoxingCount } from '@sdjupocket/sdk/chaoxing'
import type { PageNode } from '@sdjupocket/sdk/page'

export function status(item: ChaoxingCount): string {
  if (item.status === 'ok') return `共 ${item.count} 条`
  return item.status === 'changed' ? '来源格式已变化' : '暂时无法读取'
}

export function clock(ms: number): string {
  // The source uses Beijing time. Do not depend on the device time zone or Intl support.
  const date = new Date(ms + 8 * 3600_000)
  if (!Number.isFinite(date.getTime())) return '时间未知'
  const pair = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pair(date.getUTCMonth() + 1)}-${pair(date.getUTCDate())} ` +
    `${pair(date.getUTCHours())}:${pair(date.getUTCMinutes())}`
}

// Page length depends on the text size. A digit per previous page (1–20) fits
// the entire 1,000-record range without storing any record contents or IDs.
export function offsetOf(trail: string): number {
  if (typeof trail !== 'string' || !/^[1-9a-k]{0,999}$/.test(trail)) throw new TypeError('Invalid page trail')
  const offset = Array.from(trail).reduce((sum, digit) => sum + parseInt(digit, 36), 0)
  if (offset >= 1000) throw new TypeError('Invalid page offset')
  return offset
}

export function turnPage(target: string, trail: string, step: number | null): string {
  if (target === 'previous' && trail) return trail.slice(0, -1)
  if (target === 'next' && step !== null && Number.isInteger(step) && step >= 1 && step <= 20) {
    return trail + step.toString(36)
  }
  throw new TypeError('Invalid page action')
}

export function paging(trail: string, next: number | null): PageNode[] {
  const actions: PageNode[] = []
  if (trail) actions.push({ id: 'previous', type: 'button', label: '上一页' })
  if (next !== null) actions.push({ id: 'next', type: 'button', label: '下一页' })
  return actions
}
