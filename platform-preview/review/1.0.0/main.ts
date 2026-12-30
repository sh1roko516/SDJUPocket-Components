import { definePage, type PageNode } from '@sdjupocket/sdk/page'

const tasks = [
  { id: 'math', label: '高等数学 · 计算极限' },
  { id: 'english', label: '大学英语 · 精读短文' },
  { id: 'physics', label: '大学物理 · 受力分析' },
]

export const invoke = definePage({
  async render({ storage }, { target, value }) {
    const flags = (await storage.get('round') ?? '000').split('')
    if (flags.length !== tasks.length || flags.some(flag => flag !== '0' && flag !== '1')) {
      throw new Error('Invalid review progress')
    }
    const index = tasks.findIndex(task => task.id === target)
    if (target) {
      if (index < 0 || !['0', '1'].includes(value)) throw new Error('Invalid review task')
      flags[index] = value
      await storage.set('round', flags.join(''))
    }

    const count = flags.filter(flag => flag === '1').length
    const summary: PageNode = { type: 'text', id: 'summary', label: `已完成 ${count} / ${tasks.length} 项` }
    const rows: PageNode[] = tasks.map((task, i) => ({
      type: 'toggle', ...task, checked: flags[i] === '1' ? 1 : 0,
    }))
    if (target) return { op: 'patch', state: '', changes: [summary, rows[index]] }
    return {
      op: 'render', state: '',
      sections: [{ id: 'checklist', title: '复习清单', nodes: [summary, ...rows] }],
    }
  },
})
