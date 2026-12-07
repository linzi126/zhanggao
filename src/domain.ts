import reference from './data/wst423-2022.json'
import type { Child, Estimate, Measurement, Metric, Sex, Trial } from './types'
export const STANDARD = reference.id
export const ALGORITHM = 'cn-table-bands-v1'
export const SOURCE = reference.source
export const metrics: Metric[] = ['height', 'weight', 'bmi']
export const metricLabels = { height: '身长 / 身高', weight: '体重', bmi: 'BMI' }
export const units = { height: 'cm', weight: 'kg', bmi: 'kg/m²' }
export function localDate(now = new Date()): string { return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}` }
export function parseDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('请输入有效日期')
  const d = new Date(`${value}T12:00:00Z`)
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw new Error('日期不存在')
  return d
}
export function ageMonths(birth: string, date: string): number {
  const b = parseDate(birth), d = parseDate(date)
  if (d < b) throw new Error('测量日期不能早于出生日期')
  let months = (d.getUTCFullYear() - b.getUTCFullYear()) * 12 + d.getUTCMonth() - b.getUTCMonth()
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  if (d.getUTCDate() < Math.min(b.getUTCDate(), last)) months--
  return months
}
export function median3(values: number[]): number {
  if (values.length !== 3 || values.some(v => !Number.isFinite(v))) throw new Error('必须完成三次有效测量')
  return [...values].sort((a, b) => a - b)[1]
}
export function validateChild(child: Child, today = localDate()) {
  if (!child.id || !child.name.trim() || child.name.length > 24 || !['boy', 'girl'].includes(child.sex)) throw new Error('请填写昵称和生理性别')
  parseDate(child.birthDate)
  if (child.birthDate > today || ageMonths(child.birthDate, today) >= 84) throw new Error('首版建档范围为出生至未满7周岁')
}
type Row = { month: number; values: number[] }
const tables: Record<string, Row[]> = reference.tables
export function tableRow(sex: Sex, metric: Metric, months: number, appendix: 'A' | 'B') {
  if (!['boy', 'girl'].includes(sex) || !metrics.includes(metric)) throw new Error('标准匹配缺少有效的生理性别或指标')
  if (!Number.isInteger(months) || months < 0 || months >= 84) throw new Error('当前标准仅适用于0至未满84月龄')
  const index = (metric === 'weight' ? 1 : metric === 'height' ? 3 : 9) + (sex === 'girl' ? 1 : 0)
  const key = `${appendix}.${index}`
  const row = [...tables[key]].reverse().find(r => r.month <= months)!
  return { ...row, key }
}
function interpolate(value: number, cuts: number[], labels: number[]): number {
  const exact = cuts.findIndex(v => Math.abs(v - value) < 1e-9)
  if (exact >= 0) return labels[exact]
  const i = cuts.findIndex(v => v > value)
  return labels[i - 1] + (value - cuts[i - 1]) / (cuts[i] - cuts[i - 1]) * (labels[i] - labels[i - 1])
}
export function estimate(sex: Sex, metric: Metric, months: number, value: number): Estimate {
  if (!Number.isFinite(value) || value <= 0) throw new Error('测量值必须为正数')
  const a = tableRow(sex, metric, months, 'A'), b = tableRow(sex, metric, months, 'B')
  const z = value < b.values[0] || value > b.values[6] ? null : interpolate(value, b.values, [-3, -2, -1, 0, 1, 2, 3])
  const percentile = value < a.values[0] || value > a.values[6] ? null : interpolate(value, a.values, [3, 10, 25, 50, 75, 90, 97])
  return { z, zLabel: z === null ? (value < b.values[0] ? '< −3' : '> +3') : `≈ ${z.toFixed(2)}`, percentile, percentileLabel: percentile === null ? (value < a.values[0] ? '< P3' : '> P97') : `≈ P${percentile.toFixed(1)}`, referenceMonth: a.month, tableA: a.key, tableB: b.key, warning: metric === 'bmi' ? value < b.values[1] || value >= b.values[4] : value < b.values[1] || value >= b.values[5] }
}
export function makeMeasurement(child: Child, input: { date: string; time: string; device: string; posture: 'length' | 'height'; trials: Trial[]; notes: string }, today = localDate()): Measurement {
  parseDate(input.date)
  if (input.date > today) throw new Error('不能录入未来的测量')
  const months = ageMonths(child.birthDate, input.date)
  if (months >= 84) throw new Error('已超出首版标准适用范围，请保留记录并咨询专业人员')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) || !input.device.trim() || input.device.length > 100 || input.notes.length > 1000) throw new Error('请填写测量时段和设备，备注限1000字')
  if (input.posture !== (months < 24 ? 'length' : 'height')) throw new Error('2岁以下使用卧位身长，2岁起使用站立身高；本版不自动换算体位')
  if (input.trials.length !== 3 || input.trials.some(t => !Number.isFinite(t.height) || t.height < 30 || t.height > 160 || !Number.isFinite(t.weight) || t.weight < 1 || t.weight > 100)) throw new Error('请填写三次测量：身长/高30–160cm，体重1–100kg')
  if (Math.max(...input.trials.map(t => t.height)) - Math.min(...input.trials.map(t => t.height)) > 0.5 + 1e-8 || Math.max(...input.trials.map(t => t.weight)) - Math.min(...input.trials.map(t => t.weight)) > 0.2 + 1e-8) throw new Error('三次差异较大，请重新测量（身高差≤0.5cm，体重差≤0.2kg；这是本应用质控规则）')
  const height = median3(input.trials.map(t => t.height)), weight = median3(input.trials.map(t => t.weight)), bmi = weight / (height / 100) ** 2
  return { ...input, trials: input.trials.map(t => ({ ...t })), device: input.device.trim(), id: crypto.randomUUID(), childId: child.id, monthKey: `${child.id}:${input.date.slice(0, 7)}`, height, weight, bmi, standardId: STANDARD, algorithm: ALGORITHM, scores: Object.fromEntries(metrics.map(m => [m, estimate(child.sex, m, months, { height, weight, bmi }[m])])) as Record<Metric, Estimate>, createdAt: new Date().toISOString() }
}
export function rangeStart(end: string, months: number): string {
  const d = parseDate(end)
  const day = d.getUTCDate()
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - months)
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()))
  return d.toISOString().slice(0, 10)
}
