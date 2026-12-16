import { valueOf } from './domain'
import type { Measurement, Metric } from './types'

/**
 * 近期趋势：每天都测时，按出生月龄画的曲线挤成一团看不出变化。
 * 这里按日期看最近一段：比上次、比7天前、比30天前变化多少，以及按最小二乘直线估算的每月增长速度。
 */
export interface Change { delta: number; days: number; from: Measurement }
export interface TrendSummary {
  latest: Measurement
  sinceLast?: Change
  week?: Change
  month?: Change
  /** 近90天（至少3条、跨度≥14天）直线拟合的每月变化量 */
  perMonth?: number
  direction: 'up' | 'flat' | 'down' | 'unknown'
}

const DAY = 86_400_000
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)

/** 最接近“N天前”的一条记录（不晚于那天，找不到就取最早的一条，只要相隔不少于 N/2 天） */
function around(records: Measurement[], latest: Measurement, days: number, m: Metric): Change | undefined {
  const target = Date.parse(latest.date) - days * DAY
  let pick: Measurement | undefined
  for (const r of records) if (r !== latest && valueOf(r, m) !== undefined && Date.parse(r.date) <= target) pick = r
  if (!pick) { const first = records.find(r => valueOf(r, m) !== undefined); if (first && first !== latest && daysBetween(first.date, latest.date) >= days / 2) pick = first }
  return pick ? { delta: valueOf(latest, m)! - valueOf(pick, m)!, days: daysBetween(pick.date, latest.date), from: pick } : undefined
}

/** 最小二乘斜率（每天），再乘 30.4375 得每月 */
export function slopePerMonth(points: { date: string; value: number }[]): number | undefined {
  if (points.length < 3) return undefined
  const t0 = Date.parse(points[0].date)
  const xs = points.map(p => (Date.parse(p.date) - t0) / DAY), ys = points.map(p => p.value)
  if (xs[xs.length - 1] - xs[0] < 14) return undefined
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length
  let num = 0, den = 0
  for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2 }
  return den ? num / den * 30.4375 : undefined
}

/** records 须按日期升序 */
export function trendSummary(records: Measurement[], m: Metric): TrendSummary | undefined {
  const measured = records.filter(r => valueOf(r, m) !== undefined)
  const latest = measured.at(-1)
  if (!latest) return undefined
  const prev = measured.at(-2)
  const recent = measured.filter(r => daysBetween(r.date, latest.date) <= 90).map(r => ({ date: r.date, value: valueOf(r, m)! }))
  const perMonth = slopePerMonth(recent)
  // 身高每月变化小于 0.1 cm、体重小于 0.05 kg 视为平稳
  const flat = m === 'weight' ? 0.05 : m === 'bmi' ? 0.05 : 0.1
  return {
    latest,
    sinceLast: prev ? { delta: valueOf(latest, m)! - valueOf(prev, m)!, days: daysBetween(prev.date, latest.date), from: prev } : undefined,
    week: around(measured, latest, 7, m),
    month: around(measured, latest, 30, m),
    perMonth,
    direction: perMonth === undefined ? 'unknown' : perMonth > flat ? 'up' : perMonth < -flat ? 'down' : 'flat',
  }
}

/** 选取最近 N 天的记录（N 为 0 表示全部） */
export function lastDays(records: Measurement[], days: number, today: string): Measurement[] {
  if (!days) return records
  return records.filter(r => daysBetween(r.date, today) < days)
}
