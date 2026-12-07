import reference from '../data/wst423-2022.json'
import type { Metric, Sex } from '../types'
import { fitLms, percentileZ } from './lms'
import type { LmsRow, Segment, TableKey } from './types'

type Row = { month: number; values: number[] }
const tables = reference.tables as unknown as Record<string, Row[]>
const pZ = [3, 10, 25, 50, 75, 90, 97].map(p => percentileZ[p])
const sdZ = [-3, -2, -1, 0, 1, 2, 3]

/** WS/T 423-2022 附录表号：A=百分位表，B=标准差表；奇数男、偶数女 */
export function tableIndex(sex: Sex, metric: Metric): number {
  return (metric === 'weight' ? 1 : metric === 'height' ? 3 : metric === 'head' ? 11 : 9) + (sex === 'girl' ? 1 : 0)
}

/**
 * 每个年龄行同时使用附录A的7个百分位和附录B的7个SD节点（共14点）拟合 L、M、S。
 * 原文未公布LMS参数；这里是“由官方表反推”的参数，拟合残差在测试中逐行校验。
 */
export function deriveRows(sex: Sex, metric: Metric): LmsRow[] {
  const i = tableIndex(sex, metric), a = tables[`A.${i}`], b = tables[`B.${i}`]
  return a.map((row, k) => {
    if (b[k].month !== row.month) throw new Error(`WS/T 423 表 A.${i}/B.${i} 年龄行不一致`)
    const fit = fitLms([...row.values.map((value, j) => ({ z: pZ[j], value })), ...b[k].values.map((value, j) => ({ z: sdZ[j], value }))])
    return { month: row.month, L: fit.L, M: fit.M, S: fit.S, maxResidual: fit.maxResidual }
  })
}

const keys: TableKey[] = (['boy', 'girl'] as const).flatMap(sex => (['height', 'weight', 'bmi', 'head'] as const).map(m => `${sex}:${m}` as TableKey))

export const wst423: Segment = {
  id: 'cn-wst423-2022',
  label: 'WS/T 423-2022',
  title: 'WS/T 423—2022《7岁以下儿童生长标准》',
  publisher: '国家卫生健康委员会',
  fromMonth: 0,
  toMonth: 84,
  status: 'ready',
  lmsOrigin: 'derived',
  source: reference.source,
  note: '原文只公布百分位表（附录A）和标准差表（附录B）。本应用对每个年龄行用两表共14个节点拟合LMS，按实际月龄在相邻年龄行之间插值；24月龄处卧位/立位切换不跨越插值，81–84月龄沿用81月行。头围只有0–3岁（附录A.11/A.12、B.11/B.12）。',
  breaks: [24],
  // 24月行起为立位身高；体重与体位无关，不断开
  breakMetrics: ['height', 'bmi'],
  // 头围表 A.11/A.12、B.11/B.12 只到36月龄（0–3岁）
  metricToMonth: { head: 37 },
  tables: Object.fromEntries(keys.map(key => {
    const [sex, metric] = key.split(':') as [Sex, Metric]
    const i = tableIndex(sex, metric)
    return [key, { ref: `附录A.${i} / B.${i}`, rows: deriveRows(sex, metric) }]
  })),
}
