export const courses = { math: '高等数学', english: '大学英语', physics: '大学物理' }
export const stages = { recall: '回顾', practice: '练习', correct: '订正' }

export interface Task {
  id: string
  course: keyof typeof courses
  stage: keyof typeof stages
  minutes: number
  topic: string
  tip: string
}

export const tasks: Task[] = [
  {
    id: 'limits', course: 'math', stage: 'recall', minutes: 10, topic: '极限的常见变形',
    tip: '分别写出一个用因式分解和一个用根式有理化消去零因子的例子。',
  },
  {
    id: 'fraction', course: 'math', stage: 'practice', minutes: 15, topic: '计算分式极限',
    tip: '当 x 趋于 1 时，分别求 (x² − 1)/(x − 1) 和 (√x − 1)/(x − 1) 的极限。',
  },
  {
    id: 'verify', course: 'math', stage: 'correct', minutes: 5, topic: '检查约分条件',
    tip: '两题的结果分别为 2 和 1/2。检查约分时是否说明 x 在 1 的去心邻域内，满足 x ≠ 1。',
  },
  {
    id: 'contrast', course: 'english', stage: 'recall', minutes: 10, topic: '辨认转折词',
    tip: '用 but、however、although 各写一句话，圈出作者想强调的信息。',
  },
  {
    id: 'reading', course: 'english', stage: 'practice', minutes: 15, topic: '限时精读短文',
    tip: '选一篇课文，先读首尾段并预测主旨，再逐段用一句英文概括大意。',
  },
  {
    id: 'evidence', course: 'english', stage: 'correct', minutes: 5, topic: '标出原文依据',
    tip: '给每条概括划出原文依据。检查是否漏掉否定、程度或条件限制。',
  },
  {
    id: 'forces', course: 'physics', stage: 'recall', minutes: 10, topic: '画出受力图',
    tip: '画出静止在粗糙斜面上的物块。标出重力、支持力和静摩擦力，并写明各自的施力物体。',
  },
  {
    id: 'slope', course: 'physics', stage: 'practice', minutes: 15, topic: '分解斜面上的力',
    tip: '斜面倾角 30°，物块质量 2 kg，取 g = 10 m/s²。若物块恰好静止且无外加推拉力，求支持力和静摩擦力。',
  },
  {
    id: 'units', course: 'physics', stage: 'correct', minutes: 5, topic: '核对方向和单位',
    tip: '支持力为 10√3 N，静摩擦力为 10 N，沿斜面向上。检查两个方向的合力是否均为零。',
  },
]
