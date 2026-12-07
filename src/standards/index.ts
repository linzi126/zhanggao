import type { Metric, Sex } from '../types'
import { normalCdf, percentileZ, valueFromLms, zFromLms, type Lms } from './lms'
import { wst423 } from './cn-wst423'
import { jspe2000 } from './jp-jspe2000'
import { wst612 } from './cn-wst612'
import type { Segment, StandardId, StandardPack } from './types'

export type { Segment, StandardId, StandardPack } from './types'
export { percentileZ } from './lms'

export const standards: StandardPack[] = [
  { id: 'cn', name: '中国标准', summary: '0–7岁 WS/T 423-2022；7–18岁 WS/T 612-2018（仅身高）', segments: [wst423, wst612] },
  { id: 'jp', name: '日本标准', summary: '0–17岁6个月 日本小儿内分泌学会・日本成长学会 2000年度数据', segments: [jspe2000] },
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
  const end = segment.metricToMonth?.[metric]
  if (end !== undefined && ageMonths >= end) return null
  if (segment.status === 'ready' && segment.lms) return ageMonths >= segment.fromMonth && ageMonths < segment.toMonth ? segment.lms(sex, metric, ageMonths) : null
  const rows = segment.tables[`${sex}:${metric}`]?.rows
  if (segment.status !== 'ready' || !rows?.length || ageMonths < segment.fromMonth || ageMonths >= segment.toMonth || ageMonths < rows[0].month) return null
  const last = rows[rows.length - 1]
  if (ageMonths >= last.month) return last
  let i = 0
  while (rows[i + 1].month <= ageMonths) i++
  const lo = rows[i], hi = rows[i + 1]
  if (ageMonths === lo.month) return lo
  if ((!segment.breakMetrics || segment.breakMetrics.includes(metric)) && segment.breaks?.some(b => lo.month < b && b <= hi.month && ageMonths < b)) return lo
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

const metricName: Record<Metric, string> = { height: '身高', weight: '体重', bmi: 'BMI', head: '头围' }

export function score(id: StandardId, sex: Sex, metric: Metric, ageMonths: number, value: number): Score {
  const segment = segmentAt(id, ageMonths)
  const empty = (reason: string): Score => ({ z: null, percentile: null, zLabel: '—', percentileLabel: '—', warning: false, segment, reason })
  if (!segment) return empty('超出该标准的适用年龄')
  if (segment.status !== 'ready') return empty(`${segment.label} 数据核实中，暂不评分`)
  if (segment.onlyMetrics && !segment.onlyMetrics.includes(metric)) return empty(`${segment.label} 不含${metricName[metric]}，此年龄不评分`)
  const end = segment.metricToMonth?.[metric]
  if (end !== undefined && ageMonths >= end) return empty(`${segment.label} ${metricName[metric]}只适用于${end - 1}月龄以内`)
  const lms = lmsAt(segment, sex, metric, segment.completedMonths ? Math.floor(ageMonths + 1e-9) : ageMonths)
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
  const boundaries = getStandard(id).segments.flatMap(s => [s.fromMonth, s.toMonth]).concat(getStandard(id).segments.flatMap(s => !s.breakMetrics || s.breakMetrics.includes(metric) ? s.breaks ?? [] : []), getStandard(id).segments.flatMap(s => s.metricToMonth?.[metric] ?? []))
  const ages = new Set<number>()
  for (let a = Math.max(0, fromMonth); a <= toMonth + 1e-9; a += step) ages.add(Math.round(a * 1000) / 1000)
  for (const b of boundaries) if (b > fromMonth && b < toMonth) { ages.add(b); ages.add(b - 1e-3) }
  for (const a of [...ages].sort((x, y) => x - y)) points.push([a, valueAt(id, sex, metric, a, z)])
  return points
}

export interface ProjectionPoint { age: number; value: number }
/** 最近12个月记录的平均Z（同一标准）；无可评分记录时为 null */
export function recentZ(id: StandardId, sex: Sex, metric: Metric, points: { age: number; value: number }[]): number | null {
  if (!points.length) return null
  const sorted = [...points].sort((a, b) => a.age - b.age), last = sorted[sorted.length - 1]
  const zs = sorted.filter(p => p.age >= last.age - 12).map(p => score(id, sex, metric, p.age, p.value).z).filter((z): z is number => z !== null)
  return zs.length ? zs.reduce((a, b) => a + b, 0) / zs.length : null
}
/**
 * 生长预测：取最近12个月记录的平均Z，沿同一标准的同一Z曲线向后延伸 horizonMonths 个月（Infinity = 延伸至标准末端）。
 * 遇到“核实中”或标准未覆盖的年龄即停止；跨越已启用的标准段时继续（Z保持不变，曲线可能有小跳变）。
 * 只表示“如果保持现在的位置”，不是诊断。
 */
export function projection(id: StandardId, sex: Sex, metric: Metric, points: { age: number; value: number }[], horizonMonths = 12): { z: number; points: ProjectionPoint[] } | null {
  const z = recentZ(id, sex, metric, points)
  if (z === null) return null
  const last = [...points].sort((a, b) => a.age - b.age).at(-1)!
  const out: ProjectionPoint[] = [{ age: last.age, value: last.value }]
  const end = Math.min(last.age + horizonMonths, 240)
  for (let a = Math.floor(last.age * 2 + 1) / 2; a <= end + 1e-9; a += 0.5) {
    const v = valueAt(id, sex, metric, a, z)
    if (v === null) break
    out.push({ age: a, value: v })
  }
  return out.length > 1 ? { z, points: out } : null
}

/** 该标准连续可评分（从 fromMonth 起）的最后月龄；用于“成年身高”估算 */
export function coverageEnd(id: StandardId, fromMonth: number): number {
  let end = fromMonth
  for (const s of getStandard(id).segments) if (s.status === 'ready' && s.fromMonth <= end + 1e-9 && s.toMonth > end) end = s.toMonth
  return end
}

export type AdultEstimate = { ok: true; z: number; value: number; atMonths: number } | { ok: false; reason: string }
/** 按当前百分位（近12个月平均Z）延伸到标准末端（约17.5–18岁）估算成年身高 */
export function adultHeight(id: StandardId, sex: Sex, points: { age: number; value: number }[]): AdultEstimate {
  const z = recentZ(id, sex, 'height', points)
  if (z === null) return { ok: false, reason: '还没有可评分的身高记录' }
  const last = Math.max(...points.map(p => p.age))
  const end = coverageEnd(id, last)
  if (end < 204) {
    const pending = getStandard(id).segments.find(s => s.fromMonth >= end && s.status !== 'ready')
    return { ok: false, reason: pending ? `${pending.label}（${pending.fromMonth / 12}岁起）数据核实中，暂无法延伸到成年` : '该标准不覆盖到成年' }
  }
  const at = end - 1 / 30
  const value = valueAt(id, sex, 'height', at, z)
  return value === null ? { ok: false, reason: '该标准末端无数据' } : { ok: true, z, value, atMonths: Math.floor(at) }
}
export { targetHeight, type TargetHeight } from './target'
