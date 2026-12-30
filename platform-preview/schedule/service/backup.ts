import type { BackupContext } from '@sdjupocket/sdk'
import { checkRules, type ScheduleRule } from '@sdjupocket/sdk/schedule/workspace'
import { fits, loadRules, saveRules, type RuleBook } from './storage'

const limit = 11_000

function check(value: unknown): asserts value {
  if (!value) throw new TypeError('Invalid schedule backup')
}

function record(value: unknown): asserts value is Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value))
}

function validate(terms: RuleBook['terms']) {
  record(terms)
  let count = 0
  for (const [start, rules] of Object.entries(terms)) {
    check(/^\d{4}-\d\d-\d\d$/.test(start) && !start.startsWith('0000'))
    const date = new Date(start + 'T00:00:00Z')
    check(date.getUTCDay() === 1 && date.toISOString().slice(0, 10) === start)
    checkRules(rules)
    check(rules.length && fits(rules, 3900))
    count += rules.length
  }
  return count
}

// Match by the effect on the original course. An existing local rule wins even
// when it is disabled or when one target is a subset of the other.
function conflicts(a: ScheduleRule, b: ScheduleRule) {
  if (a.kind === 'add' || b.kind === 'add') {
    const x = a.course, y = b.course
    return a.kind === b.kind && x && y && x.name === y.name &&
      x.day === y.day && x.first === y.first && x.last === y.last
  }
  return a.target === b.target && (a.day === undefined || b.day === undefined ||
    (a.day === b.day && a.first === b.first && a.last === b.last &&
     a.targetTeacher === b.targetTeacher && a.targetRoom === b.targetRoom &&
     a.targetStartTime === b.targetStartTime && a.targetEndTime === b.targetEndTime))
}

export async function backupRules(ctx: BackupContext, payload: string) {
  const book = await loadRules(ctx)
  const total = validate(book.terms)
  if (!payload) {
    // Never serialize the snapshot itself. In particular, the local revision
    // is a concurrency token and must never be restored from another device.
    const backup = { total, data: { version: 1, terms: book.terms } }
    check(fits(backup, limit))
    return JSON.stringify(backup)
  }
  check(payload.length <= limit)
  const backup = JSON.parse(payload)
  record(backup)
  record(backup.data)
  // This interface reads the exact compact string returned above. A second
  // occurrence of a property would silently disappear in JSON.parse.
  check(JSON.stringify(backup) === payload && fits(backup, limit))
  check(Object.keys(backup).length === 2 && Object.keys(backup.data).length === 2 && backup.data.version === 1)
  const terms = backup.data.terms as RuleBook['terms']
  const requested = validate(terms)
  check(backup.total === requested)

  let added = 0
  for (const [start, incoming] of Object.entries(terms)) {
    const local = book.terms[start] ?? []
    const appended: ScheduleRule[] = []
    const seen = new Set<string>()
    for (const rule of incoming) {
      // Local rules have priority. Rules from the same file may intentionally
      // overlap (e.g. a disabled lesson and its replacement in another room).
      const existing = local.filter(item => conflicts(item, rule))
      const weeks = rule.weeks.filter(week => !existing.some(item =>
        !item.weeks.length || item.weeks.includes(week))).sort((a, b) => a - b)
      if (rule.weeks.length ? !weeks.length : existing.length) continue
      // Compare every retained field except the installation-specific ID.
      // A replacer array gives both the rule and course a stable key order.
      const keys = [...Object.keys(rule), ...Object.keys(rule.course ?? {})].filter(key => key !== 'id').sort()
      const signature = JSON.stringify({ ...rule, weeks }, keys)
      if (seen.has(signature)) continue
      seen.add(signature)
      // IDs identify records within one installation only. Allocate from the
      // same sequence as interactive edits, independent of the imported ID.
      let id: string
      do {
        check(Number.isSafeInteger(++book.revision))
        id = 'r' + book.revision.toString(36)
      } while (local.some(item => item.id === id))
      appended.push({ ...rule, id, weeks })
    }
    if (appended.length) {
      book.terms[start] = local.concat(appended)
      added += appended.length
    }
  }
  if (added) {
    validate(book.terms)
    await saveRules(ctx, book)
  }
  return JSON.stringify({ total: requested, added, skipped: requested - added })
}
