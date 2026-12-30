import { definePlugin, serve } from '@sdjupocket/sdk'
import { academicRecords, academicSource } from '@sdjupocket/sdk/academic'
import { preview } from '../shared'

const trial = preview(academicSource)

export const invoke = definePlugin({
  trial,
  run: ctx => trial(ctx, academicSource.capability),
  call(ctx, request) {
    // The school adapter owns the account-scoped cache and computes whole-term
    // statistics. Never recompute GPA from one page or cache a second plaintext copy.
    return serve(academicRecords, request, query => ctx.call(academicSource, query))
  },
})
