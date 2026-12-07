import type { Child, Measurement, MeasurementSource, Metric, Trial } from './types'
/** 每条记录必有的三个指标 */
export const metrics: Metric[] = ['height', 'weight', 'bmi']
/** 图表与表格可选的全部指标（头围为可选记录） */
export const allMetrics: Metric[] = ['weight', 'height', 'head', 'bmi']
export const metricLabels: Record<Metric, string> = { height: '身长 / 身高', weight: '体重', bmi: 'BMI', head: '头围' }
export const units = { height: 'cm', weight: 'kg', bmi: 'kg/m²', head: 'cm' }
/** 记录中该指标的数值；头围未测时为 undefined */
export function valueOf(record: Measurement, metric: Metric): number | undefined { const v = record[metric]; return typeof v === 'number' && Number.isFinite(v) ? v : undefined }
/** 显示单位（可混用）：数据库始终保存厘米/千克，只在显示与录入时换算 */
export interface UnitPrefs { height: 'cm' | 'in'; weight: 'kg' | 'lb' }
export const METRIC_UNITS: UnitPrefs = { height: 'cm', weight: 'kg' }
const CM_PER_IN = 2.54, KG_PER_LB = 0.45359237
/** 公制值 → 显示单位的系数 */
export function unitFactor(metric: Metric, prefs: UnitPrefs): number {
  return (metric === 'height' || metric === 'head') && prefs.height === 'in' ? 1 / CM_PER_IN : metric === 'weight' && prefs.weight === 'lb' ? 1 / KG_PER_LB : 1
}
export function unitOf(metric: Metric, prefs: UnitPrefs): string {
  return metric === 'bmi' ? 'kg/m²' : metric === 'height' || metric === 'head' ? prefs.height : prefs.weight
}
/** 显示用数值（不含单位）：身高/体重1位小数，BMI 2位 */
export function displayNumber(metric: Metric, value: number | undefined, prefs: UnitPrefs): string {
  if (value === undefined) return '—'
  return (value * unitFactor(metric, prefs)).toFixed(metric === 'bmi' ? 2 : 1)
}
export function displayValue(metric: Metric, value: number | undefined, prefs: UnitPrefs): string {
  if (value === undefined) return '—'
  return metric === 'bmi' ? displayNumber(metric, value, prefs) : `${displayNumber(metric, value, prefs)} ${unitOf(metric, prefs)}`
}
/** 录入值（显示单位）→ 公制，保留到 0.01 以免英制换算引入长尾小数 */
export function toMetric(metric: 'height' | 'weight' | 'head', value: number, prefs: UnitPrefs): number {
  return Math.round(value / unitFactor(metric, prefs) * 100) / 100
}
export const MAX_CHILDREN = 12
export const MAX_AVATAR_CHARS = 70_000
/** 建档上限：未满18周岁 */
export const MAX_CREATE_MONTHS = 216
export function localDate(now = new Date()): string { return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}` }
export function parseDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('请输入有效日期')
  const d = new Date(`${value}T12:00:00Z`)
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw new Error('日期不存在')
  return d
}
/** 完整月龄（整数），用于显示 */
export function ageMonths(birth: string, date: string): number {
  const b = parseDate(birth), d = parseDate(date)
  if (d < b) throw new Error('测量日期不能早于出生日期')
  let months = (d.getUTCFullYear() - b.getUTCFullYear()) * 12 + d.getUTCMonth() - b.getUTCMonth()
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  if (d.getUTCDate() < Math.min(b.getUTCDate(), last)) months--
  return months
}
/** 第 n 个月满日（按日历；月底出生取当月最后一天） */
function monthiversary(b: Date, n: number): Date {
  const y = b.getUTCFullYear(), m = b.getUTCMonth() + n
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(b.getUTCDate(), last), 12))
}
/**
 * 实际月龄（小数）= 已满日历月数 + 本月已过天数 ÷ 本月天数。
 * 整数部分与 ageMonths()（体检和学会计算表通用的“X岁Y个月”）一致，小数部分用于在标准年龄行之间插值。
 */
export function ageMonthsExact(birth: string, date: string): number {
  const b = parseDate(birth), d = parseDate(date)
  if (d < b) throw new Error('测量日期不能早于出生日期')
  const m = ageMonths(birth, date)
  const start = monthiversary(b, m), next = monthiversary(b, m + 1)
  return m + (d.getTime() - start.getTime()) / (next.getTime() - start.getTime())
}
export function ageText(birth: string, date: string): string {
  const m = ageMonths(birth, date)
  return m < 24 ? `${m}个月` : `${Math.floor(m / 12)}岁${m % 12 ? `${m % 12}个月` : ''}`
}
export function median3(values: number[]): number {
  if (values.length !== 3 || values.some(v => !Number.isFinite(v))) throw new Error('必须完成三次有效测量')
  return [...values].sort((a, b) => a - b)[1]
}
export function validateAvatar(avatar: unknown): string | undefined {
  if (avatar === undefined) return undefined
  if (typeof avatar !== 'string' || avatar.length > MAX_AVATAR_CHARS || !/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar)) throw new Error('头像格式无效或过大')
  return avatar
}
export function validateChild(child: Child, today = localDate(), creating = true) {
  if (!child.id || !child.name.trim() || child.name.length > 24 || !['boy', 'girl'].includes(child.sex)) throw new Error('请填写昵称和生理性别')
  parseDate(child.birthDate)
  if (child.birthDate > today) throw new Error('出生日期不能晚于今天')
  if (creating && ageMonths(child.birthDate, today) >= MAX_CREATE_MONTHS) throw new Error('建档范围为出生至未满18周岁')
  validateAvatar(child.avatar)
  validateParentHeight(child.fatherHeight); validateParentHeight(child.motherHeight)
}
/** 父母身高可留空；填写时须为 120–220cm 的数字 */
export function validateParentHeight(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 120 || value > 220) throw new Error('父母身高请填写120–220cm之间的数值')
  return Math.round(value * 10) / 10
}
export interface MeasurementInput { date: string; time: string; source: MeasurementSource; device: string; posture: 'length' | 'height'; trials: Trial[]; notes: string; /** 头围 cm，可留空 */ head?: number }
export function postureFor(birth: string, date: string): 'length' | 'height' { return ageMonths(birth, date) < 24 ? 'length' : 'height' }
export function makeMeasurement(child: Child, input: MeasurementInput, today = localDate()): Measurement {
  parseDate(input.date)
  if (input.date > today) throw new Error('不能录入未来的测量')
  const months = ageMonths(child.birthDate, input.date)
  if (months >= 240) throw new Error('仅记录20岁以前的测量')
  if (!['home', 'clinic'].includes(input.source)) throw new Error('请选择记录来源')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) || !input.device.trim() || input.device.length > 100 || input.notes.length > 1000) throw new Error(input.source === 'home' ? '请填写测量时段和设备，备注限1000字' : '请填写测量时间和机构/场合，备注限1000字')
  if (input.posture !== (months < 24 ? 'length' : 'height')) throw new Error('2岁以下使用卧位身长，2岁起使用站立身高；本版不自动换算体位')
  const count = input.source === 'home' ? 3 : 1
  if (input.trials.length !== count || input.trials.some(t => !Number.isFinite(t.height) || t.height < 30 || t.height > 200 || !Number.isFinite(t.weight) || t.weight < 1 || t.weight > 150)) throw new Error(input.source === 'home' ? '请填写三次测量：身长/高30–200cm，体重1–150kg' : '请填写体检数值：身长/高30–200cm，体重1–150kg')
  if (input.source === 'home' && (Math.max(...input.trials.map(t => t.height)) - Math.min(...input.trials.map(t => t.height)) > 0.5 + 1e-8 || Math.max(...input.trials.map(t => t.weight)) - Math.min(...input.trials.map(t => t.weight)) > 0.2 + 1e-8)) throw new Error('三次差异较大，请重新测量（身高差≤0.5cm，体重差≤0.2kg；这是本应用质控规则）')
  const height = count === 3 ? median3(input.trials.map(t => t.height)) : input.trials[0].height
  const weight = count === 3 ? median3(input.trials.map(t => t.weight)) : input.trials[0].weight
  const bmi = weight / (height / 100) ** 2
  const head = validateHead(input.head)
  return { ...(head !== undefined ? { head } : {}), date: input.date, time: input.time, source: input.source, posture: input.posture, notes: input.notes, trials: input.trials.map(t => ({ height: t.height, weight: t.weight })), device: input.device.trim(), id: crypto.randomUUID(), childId: child.id, dayKey: `${child.id}:${input.date}`, height, weight, bmi, createdAt: new Date().toISOString() }
}
/** 头围可留空；填写时须为 25–65cm */
export function validateHead(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 25 || value > 65) throw new Error('头围请填写25–65cm之间的数值，或留空')
  return Math.round(value * 100) / 100
}
export function rangeStart(end: string, months: number): string {
  const d = parseDate(end)
  const day = d.getUTCDate()
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - months)
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()))
  return d.toISOString().slice(0, 10)
}
/** 生长速度：取与最新记录相隔3–15个月、最接近12个月的一条，换算为每年增量 */
export function velocity(records: Measurement[], metric: 'height' | 'weight'): { perYear: number; months: number; delta: number } | null {
  const sorted = [...records].sort((a, b) => a.date.localeCompare(b.date))
  const last = sorted.at(-1)
  if (!last) return null
  let best: { r: Measurement; months: number } | undefined
  for (const r of sorted) {
    const months = (parseDate(last.date).getTime() - parseDate(r.date).getTime()) / 86_400_000 / 30.4375
    if (months >= 3 && months <= 15 && (!best || Math.abs(months - 12) < Math.abs(best.months - 12))) best = { r, months }
  }
  if (!best) return null
  const delta = last[metric] - best.r[metric]
  return { perYear: delta / best.months * 12, months: best.months, delta }
}
