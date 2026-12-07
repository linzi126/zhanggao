import data from '../data/wst612-2018.json'
import type { Metric, Sex } from '../types'
import type { Lms } from './lms'
import type { Segment } from './types'

/**
 * WS/T 612—2018《7岁～18岁儿童青少年身高发育等级评价》，国家卫生健康委员会 2018-06-15 发布。
 * 附录A 按整岁给出 −2SD、−1SD、中位数、+1SD、+2SD（等间距，即正态分布）。
 * 本应用：M=中位数，SD 取 5 个界值对 Z 的最小二乘斜率，L=1，S=SD/M；按“周岁”查表（与标准的年龄分组一致）。
 * 本标准只含身高；7岁以后的体重、BMI 不评分。
 */
const Z = [-2, -1, 0, 1, 2]
export function wst612Row(sex: Sex, ageYears: number): { M: number; SD: number } | null {
  const row = data.tables[sex].find(r => r.age === ageYears)
  if (!row) return null
  const SD = Z.reduce((acc, z, j) => acc + z * row.values[j], 0) / Z.reduce((acc, z) => acc + z * z, 0)
  return { M: row.values[2], SD }
}

function lms(sex: Sex, metric: Metric, ageMonths: number): Lms | null {
  if (metric !== 'height') return null
  const r = wst612Row(sex, Math.floor(ageMonths / 12 + 1e-9))
  return r ? { L: 1, M: r.M, S: r.SD / r.M } : null
}

export const wst612: Segment = {
  id: 'cn-wst612-2018',
  label: 'WS/T 612-2018',
  title: 'WS/T 612—2018《7岁～18岁儿童青少年身高发育等级评价》',
  publisher: '国家卫生健康委员会',
  fromMonth: 84,
  toMonth: 19 * 12,
  status: 'ready',
  lmsOrigin: 'published',
  completedMonths: true,
  source: data.source,
  note: '原文按整岁给出 ±1SD、±2SD 和中位数（正态分布），按周岁查表；只含身高，7岁起的体重和BMI不评分。等级：<−2SD 下等，−2~−1SD 中下等，−1~+1SD 中等，+1~+2SD 中上等，>+2SD 上等。',
  onlyMetrics: ['height'],
  lms,
  tables: {
    'boy:height': { ref: '附录A 表A.1（男）', rows: [] },
    'girl:height': { ref: '附录A 表A.2（女）', rows: [] },
  },
}
