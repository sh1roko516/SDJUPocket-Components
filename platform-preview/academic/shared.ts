import { ServiceError, type Context, type Service } from '@sdjupocket/sdk'
import type { AcademicReply, AcademicRequest } from '@sdjupocket/sdk/academic'

// A trial may run on an account with real grades. Only disclose aggregate counts.
export function preview(service: Service<AcademicRequest, AcademicReply>) {
  return async (ctx: Context, capability: string) => {
    if (capability !== service.capability) throw new ServiceError('unsupported_service')
    const reply = await ctx.call(service, { column: 'exams', group: 0, offset: 0, refresh: false })
    const count = reply.groups.reduce((sum, group) => sum + group.count, 0)
    return `考试安排 · 共 ${count} 场${reply.cached ? ' · 本地记录' : ''}`
  }
}
