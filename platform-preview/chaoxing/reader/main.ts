import { definePage } from '@sdjupocket/sdk/page'
import { chaoxingRecords, type ChaoxingCount } from '@sdjupocket/sdk/chaoxing'

function count(value: ChaoxingCount) {
  return value.status === 'ok' ? value.count : '未知'
}

export const invoke = definePage({
  async render(ctx) {
    const result = await ctx.call(chaoxingRecords, { section: 'summary', offset: 0 })
    if (result.section !== 'summary') throw new TypeError('Expected summary')
    return {
      op: 'render', state: '', sections: [{
        id: 'summary', title: '学习记录调用成功', nodes: [{
          id: 'totals', type: 'text',
          label: `课程 ${count(result.courses)} · 待交作业 ${count(result.assignments)} · 考试 ${count(result.exams)}`,
        }],
      }],
    }
  },
})
