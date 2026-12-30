import type { BackupContext, Context } from '@sdjupocket/sdk'
import { MAX_SCHEDULE_REPLY_BYTES, MAX_WEEKLY_COURSES, scheduleService, type ScheduleCourse, type ScheduleReply } from '@sdjupocket/sdk/schedule'
import { checkRules, type ScheduleRule } from '@sdjupocket/sdk/schedule/workspace'

export class ScheduleError extends Error {}

// Each invocation has 32 bridge messages; at most 13 reads, 9 writes and 6 other messages.
// Chunks share the host transaction. A short replacement never reuses a stale tail.
const CACHE_KEYS = 9
const RULE_KEYS = 4

function width(char: string): number {
  const point = char.codePointAt(0)!
  return point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4
}

export function fits(value: unknown, bytes = MAX_SCHEDULE_REPLY_BYTES) {
  for (const char of JSON.stringify(value)) {
    bytes -= width(char)
    if (bytes < 0) return false
  }
  return true
}

function chunks(value: unknown): string[] {
  const parts = []
  let part = ''
  let bytes = 1 // The first character of the first chunk is the total number of chunks.
  for (const char of JSON.stringify(value)) {
    const size = width(char)
    if (bytes + size > 2048) {
      parts.push(part)
      part = ''
      bytes = 0
    }
    part += char
    bytes += size
  }
  parts.push(part)
  parts[0] = parts.length + parts[0]
  return parts
}

async function load(ctx: BackupContext, key: string, limit: number) {
  const first = await ctx.storage.get(key + 0)
  if (first === null) return null
  const count = Number(first[0])
  if (!Number.isInteger(count) || count < 1 || count > limit) throw new TypeError('Invalid chunk count')
  let text = first.slice(1)
  for (let i = 1; i < count; i++) {
    const part = await ctx.storage.get(key + i)
    if (part === null) throw new TypeError('Missing chunk')
    text += part
  }
  const value = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid snapshot')
  return value
}

async function store(ctx: BackupContext, key: string, parts: string[]) {
  for (const [i, part] of parts.entries()) await ctx.storage.set(key + i, part)
}

export interface RuleBook {
  revision: number
  terms: Record<string, ScheduleRule[]>
}

export async function loadRules(ctx: BackupContext): Promise<RuleBook> {
  try {
    const data = await load(ctx, 'rules', RULE_KEYS)
    if (data === null) return { revision: 0, terms: {} }
    if (!Number.isSafeInteger(data.revision) || data.revision < 0 ||
        !data.terms || typeof data.terms !== 'object' || Array.isArray(data.terms)) throw new TypeError()
    for (const key of Object.keys(data.terms)) {
      if (!/^\d{4}-\d\d-\d\d$/.test(key)) throw new TypeError()
      checkRules(data.terms[key])
    }
    return data
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error
    throw new ScheduleError('本地规则无法读取，已保留原记录。请在插件设置中检查数据。')
  }
}

export async function saveRules(ctx: BackupContext, book: RuleBook) {
  const parts = chunks(book)
  if (parts.length > RULE_KEYS) throw new ScheduleError('规则存储已满，请删除不再使用的规则。')
  await store(ctx, 'rules', parts)
}

export interface Archive {
  source: string
  version: string
  rows: ScheduleReply[]
  catalog?: readonly string[]
}

// Repeated lessons normally have the same fields each week. Store one copy of each distinct
// raw lesson and retain the order of complete weeks. Never persist user edits in this table.
function pack(archive: Archive) {
  const { term, start, weeks, terms, counts } = archive.rows[0]
  const pool: ScheduleCourse[] = []
  const indices = new Map<string, number>()
  const rows = archive.rows.map(({ week, courses }) => [week, ...courses.map(item => {
    const key = JSON.stringify(item)
    if (!indices.has(key)) {
      indices.set(key, pool.length)
      pool.push(item)
    }
    return indices.get(key)
  })])
  const updates = archive.rows.map(row => row.updatedAt ?? null)
  return { source: archive.source, version: archive.version, catalog: archive.catalog, term, start, weeks, terms, counts, pool, rows,
    ...(updates.some(stamp => stamp !== null) && { updates }) }
}

export async function loadCache(ctx: Context, source: string): Promise<Archive | undefined> {
  try {
    const data = await load(ctx, 'cache', CACHE_KEYS)
    if (data?.source !== source) return
    const { term, start, weeks, terms, counts, version, pool, rows, updates } = data
    if (typeof version !== 'string' || !/^[a-z0-9-]{1,32}$/.test(version) ||
        !Array.isArray(pool) || !Array.isArray(rows) || rows.length < 1 || rows.length > 30) return
    if (updates !== undefined && (!Array.isArray(updates) || updates.length !== rows.length)) return
    const raw: ScheduleReply[] = []
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 1 || row.length > 1 + MAX_WEEKLY_COURSES) return
      const [week, ...indices] = row
      if (raw.some(item => item.week === week)) return
      const courses = indices.map(i => Number.isInteger(i) ? pool[i] : null)
      const updatedAt = updates?.[raw.length]
      raw.push(scheduleService.reply({ term, start, weeks, week, courses, ...(updatedAt != null && { updatedAt }),
        ...(terms && { terms }), ...(counts && { counts }) }))
    }
    const { catalog } = data
    if (catalog !== undefined && (!Array.isArray(catalog) || catalog.length > 300 ||
        catalog.some((name: unknown) => typeof name !== 'string' || name.length < 1 || name.length > 80 ||
          name.trim() !== name || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)))) return
    return { source, version, rows: raw, catalog }
  } catch (error) {
    // Invalid cached data is recoverable from the source. Rule corruption is handled separately.
    if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error
  }
}

export async function cacheWeek(ctx: Context, source: string, previous: Archive | undefined, row: ScheduleReply, catalog?: readonly string[]) {
  const prior = (previous?.rows ?? []).filter(item =>
    item.week !== row.week && item.term === row.term && item.start === row.start && item.weeks === row.weeks)
  // A stale-interaction token, never used in place of the host's authorization checks.
  const version = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12)
  const cached = previous?.rows[0]
  const keepCatalog = cached && cached.term === row.term && cached.start === row.start && cached.weeks === row.weeks
  const archive = { source, version, rows: [row, ...prior], catalog: catalog ?? (keepCatalog ? previous?.catalog : undefined) }
  let parts = chunks(pack(archive))
  while (parts.length > CACHE_KEYS && archive.rows.length > 1) {
    archive.rows.pop()
    parts = chunks(pack(archive))
  }
  if (parts.length > CACHE_KEYS && archive.catalog) {
    // Several merged sources may have a much larger combined catalog than a single
    // weekly response. Retain the week itself and fall back to known lesson names.
    archive.catalog = undefined
    parts = chunks(pack(archive))
  }
  if (parts.length > CACHE_KEYS) throw new ScheduleError('本周课表超出可用缓存空间。')
  await store(ctx, 'cache', parts)
  return archive
}
