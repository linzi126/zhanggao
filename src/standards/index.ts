import type { Metric, Sex } from '../types'
import { normalCdf, percentileZ, valueFromLms, zFromLms, type Lms } from './lms'
import { wst423 } from './cn-wst423'
import type { Segment, StandardId, StandardPack } from './types'

export type { Segment, StandardId, StandardPack } from './types'
export { percentileZ } from './lms'

/** 李辉等，中国0–18岁儿童青少年身高、体重、BMI标准化生长曲线（2009）。原文表格待录入并逐值核对。 */
const lihui2009: Segment = {
  id: 'cn-lihui-2009',
  label: '李辉 2009',
  title: '中国0~18岁儿童、青少年身高、体重的标准化生长曲线（李辉等，中华儿科杂志，2009）',
  publisher: '首都儿科研究所等',
  fromMonth: 84,
  toMonth: 216,
  status: 'pending',
  lmsOrigin: 'derived',
  note: '7–18岁段。原文表格尚未录入核对，暂不评分；不会用其他来源的数字替代。',
  tables: {},
}

/** 日本小児内分泌学会 2000年度データに基づく 0–18 歳の体格標準値。LMS参数待从学会公开资料录入核对。 */
const jspe2000: Segment = {
  id: 'jp-jspe-2000',
  label: 'JSPE 2000',
  title: '日本小児内分泌学会 日本人小児の体格標準値（2000年度データ）',
  publisher: '日本小児内分泌学会',
  fromMonth: 0,
  toMonth: 216,
  status: 'pending',
  lmsOrigin: 'published',
  note: '0–18岁一段式。学会公开的LMS参数尚未录入核对，暂不评分。',
  tables: {},
}

export const standards: StandardPack[] = [
  { id: 'cn', name: '中国标准', summary: '0–7岁 WS/T 423-2022；7–18岁 李辉2009（核实中）', segments: [wst423, lihui2009] },
  { id: 'jp', name: '日本标准', summary: '0–18岁 日本小儿内分泌学会 2000年数据（核实中）', segments: [jspe2000] },
]

export const DEFAULT_STANDARD: StandardId = 'cn'

export function getStandard(id: StandardId): StandardPack {
  return standards.find(s => s.id === id) ?? standards[0]
}

export function isUsable(id: StandardId): boolean {
  return getStandard(id).segments.some(s => s.status === 'ready')
}

export function segmentAt(id: StandardId, ageMonths: number): Segment | undefined {
  return getStandard(id).segments.find(s => ageMonths >= s.fromMonth && ageMonths < s.toMonth)
}

/** 按实际月龄取 LMS：相邻年龄行线性插值；断点（如24月体位切换）前不跨越插值；末行之后沿用末行直到段尾。 */
export function lmsAt(segment: Segment, sex: Sex, metric: Metric, ageMonths: number): Lms | null {
  const rows = segment.tables[`${sex}:${metric}`]?.rows
  if (segment.status !== 'ready' || !rows?.length || ageMonths < segment.fromMonth || ageMonths >= segment.toMonth || ageMonths < rows[0].month) return null
  const last = rows[rows.length - 1]
  if (ageMonths >= last.month) return last
  let i = 0
  while (rows[i + 1].month <= ageMonths) i++
  const lo = rows[i], hi = rows[i + 1]
  if (ageMonths === lo.month) return lo
  if (segment.breaks?.some(b => lo.month < b && b <= hi.month && ageMonths < b)) return lo
  const t = (ageMonths - lo.month) / (hi.month - lo.month)
  return { L: lo.L + t * (hi.L - lo.L), M: lo.M + t * (hi.M - lo.M), S: lo.S + t * (hi.S - lo.S) }
}

export interface Score {
  z: number | null
  percentile: number | null
  zLabel: string
  percentileLabel: string
  /** 家庭关注提示：身高/体重 Z<−2 或 ≥+2；BMI Z<−2 或 ≥+1。非诊断。 */
  warning: boolean
  segment?: Segment
  tableRef?: string
  /** 无法评分时的原因 */
  reason?: string
}

export function formatZ(z: number): string {
  const r = Math.round(z * 100) / 100
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(2)}`
}
export function formatPercentile(p: number): string {
  if (p < 0.1) return '<P0.1'
  if (p > 99.9) return '>P99.9'
  return `P${p < 10 || p > 90 ? p.toFixed(1) : p.toFixed(0)}`
}

export function score(id: StandardId, sex: Sex, metric: Metric, ageMonths: number, value: number): Score {
  const segment = segmentAt(id, ageMonths)
  const empty = (reason: string): Score => ({ z: null, percentile: null, zLabel: '—', percentileLabel: '—', warning: false, segment, reason })
  if (!segment) return empty('超出该标准的适用年龄')
  if (segment.status !== 'ready') return empty(`${segment.label} 数据核实中，暂不评分`)
  const lms = lmsAt(segment, sex, metric, ageMonths)
  if (!lms) return empty('该年龄没有此指标的标准数据')
  const z = zFromLms(value, lms)
  const percentile = normalCdf(z) * 100
  const warning = z < -2 || (metric === 'bmi' ? z >= 1 : z >= 2)
  return { z, percentile, zLabel: formatZ(z), percentileLabel: formatPercentile(percentile), warning, segment, tableRef: segment.tables[`${sex}:${metric}`]?.ref }
}

export function valueAt(id: StandardId, sex: Sex, metric: Metric, ageMonths: number, z: number): number | null {
  const segment = segmentAt(id, ageMonths)
  const lms = segment && lmsAt(segment, sex, metric, ageMonths)
  return lms ? valueFromLms(z, lms) : null
}

export type LineMode = 'percentile' | 'z'
export const referenceLines: Record<LineMode, { label: string; z: number; weight: 0 | 1 | 2 | 3 }[]> = {
  percentile: [3, 10, 25, 50, 75, 90, 97].map(p => ({ label: `P${p}`, z: percentileZ[p], weight: (p === 50 ? 0 : p === 25 || p === 75 ? 1 : p === 10 || p === 90 ? 2 : 3) as 0 | 1 | 2 | 3 })),
  z: [-3, -2, -1, 0, 1, 2, 3].map(z => ({ label: z === 0 ? 'Z 0' : `Z ${z > 0 ? '+' : '−'}${Math.abs(z)}`, z, weight: Math.abs(z) as 0 | 1 | 2 | 3 })),
}

/** 参考曲线采样：不可评分的年龄返回 null，使曲线在标准断档处断开 */
export function curve(id: StandardId, sex: Sex, metric: Metric, z: number, fromMonth: number, toMonth: number, step = 0.25): [number, number | null][] {
  const points: [number, number | null][] = []
  const boundaries = getStandard(id).segments.flatMap(s => [s.fromMonth, s.toMonth]).concat(getStandard(id).segments.flatMap(s => s.breaks ?? []))
  const ages = new Set<number>()
  for (let a = Math.max(0, fromMonth); a <= toMonth + 1e-9; a += step) ages.add(Math.round(a * 1000) / 1000)
  for (const b of boundaries) if (b > fromMonth && b < toMonth) { ages.add(b); ages.add(b - 1e-3) }
  for (const a of [...ages].sort((x, y) => x - y)) points.push([a, valueAt(id, sex, metric, a, z)])
  return points
}

export interface ProjectionPoint { age: number; value: number }
/**
 * 生长延续参考：取最近12个月内记录的平均Z，沿同一标准的同一Z曲线向后延伸。
 * 跨标准段或进入核实中的年龄段时停止。仅作趋势参考，不是诊断或成年身高预测。
 */
export function projection(id: StandardId, sex: Sex, metric: Metric, points: { age: number; value: number }[], horizonMonths = 12): { z: number; points: ProjectionPoint[] } | null {
  if (!points.length) return null
  const sorted = [...points].sort((a, b) => a.age - b.age)
  const last = sorted[sorted.length - 1]
  const segment = segmentAt(id, last.age)
  const recent = sorted.filter(p => p.age >= last.age - 12).map(p => score(id, sex, metric, p.age, p.value).z).filter((z): z is number => z !== null)
  if (!segment || !recent.length) return null
  const z = recent.reduce((a, b) => a + b, 0) / recent.length
  const out: ProjectionPoint[] = [{ age: last.age, value: last.value }]
  const end = Math.min(last.age + horizonMonths, segment.toMonth - 1e-3)
  for (let a = last.age + 0.5; a <= end + 1e-9; a += 0.5) {
    const v = valueAt(id, sex, metric, a, z)
    if (v === null) break
    out.push({ age: a, value: v })
  }
  return out.length > 1 ? { z, points: out } : null
}
