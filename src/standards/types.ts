import type { Metric, Sex } from '../types'
import type { Lms } from './lms'

export type StandardId = 'cn' | 'jp'
export type TableKey = `${Sex}:${Metric}`
export interface LmsRow extends Lms { month: number; maxResidual?: number }

export interface Segment {
  id: string
  /** 简称，用于图例与表格 */
  label: string
  title: string
  publisher: string
  /** 适用月龄 [fromMonth, toMonth) */
  fromMonth: number
  toMonth: number
  /** pending：原文数据尚未录入核实，不参与评分 */
  status: 'ready' | 'pending'
  /** published：原文直接公布LMS；derived：由原文百分位/SD表反推 */
  lmsOrigin: 'published' | 'derived'
  source?: string
  note: string
  /** 不允许跨越插值的月龄（例如体位切换） */
  breaks?: number[]
  /** 断点只适用于这些指标（缺省为全部） */
  breakMetrics?: Metric[]
  tables: Partial<Record<TableKey, { ref: string; rows: LmsRow[] }>>
  /** 原文以连续函数公布 LMS（如日本学会的分段多项式）时使用；优先于 tables.rows */
  lms?: (sex: Sex, metric: Metric, ageMonths: number) => Lms | null
  /** 评分按“已满月龄”（整数）计算，与原文计算工具一致；画曲线仍用连续月龄 */
  completedMonths?: boolean
  /** 该段只包含这些指标；其余指标显示“该标准不含此指标” */
  onlyMetrics?: Metric[]
  /** 某指标在本段中提前结束的月龄（不含），例如 WS/T 423 头围只到3岁 */
  metricToMonth?: Partial<Record<Metric, number>>
}

export interface StandardPack {
  id: StandardId
  name: string
  summary: string
  segments: Segment[]
}
