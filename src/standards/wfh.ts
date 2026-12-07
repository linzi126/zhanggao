import reference from '../data/wst423-2022.json'
import jp from '../data/jspe2000.json'
import type { Sex } from '../types'
import { fitLms, normalCdf, percentileZ, valueFromLms, zFromLms, type Lms } from './lms'
import { formatPercentile, formatZ } from './index'
import type { StandardId } from './types'

/**
 * 身长/身高别体重。
 * - 中国：WS/T 423—2022 附录 A.5–A.8 / B.5–B.8。2岁以下用卧位身长别体重（45–100cm），2岁起用立位身高别体重（75–130cm）。
 *   与年龄表相同，对每个整厘米行用百分位+SD共14个节点拟合 LMS，行间按身高线性插值。
 * - 日本：没有身高别体重的百分位标准；采用学会/学校保健使用的“肥満度”= (实测体重−标准体重)/标准体重×100%。
 *   幼儿（1岁–6岁未满、身高70–120cm未满）用性别身长别标准体重二次式；学龄（6岁–17岁6个月）用村田式年龄别身长别标准体重。
 */
type XRow = { x: number; values: number[] }
const tables = reference.tables as unknown as Record<string, XRow[]>
const pZ = [3, 10, 25, 50, 75, 90, 97].map(p => percentileZ[p])
const sdZ = [-3, -2, -1, 0, 1, 2, 3]
export type WfhPosture = 'length' | 'height'

const cache = new Map<string, { x: number; lms: Lms }[]>()
function rows(sex: Sex, posture: WfhPosture) {
  const n = (posture === 'length' ? 5 : 7) + (sex === 'girl' ? 1 : 0)
  const key = `${n}`
  if (!cache.has(key)) {
    const a = tables[`A.${n}`], b = tables[`B.${n}`]
    cache.set(key, a.map((row, k) => {
      if (b[k].x !== row.x) throw new Error(`WS/T 423 表 A.${n}/B.${n} 身高行不一致`)
      const fit = fitLms([...row.values.map((value, j) => ({ z: pZ[j], value })), ...b[k].values.map((value, j) => ({ z: sdZ[j], value }))])
      return { x: row.x, lms: { L: fit.L, M: fit.M, S: fit.S } }
    }))
  }
  return cache.get(key)!
}
export function cnWfhTableRef(sex: Sex, posture: WfhPosture) { const n = (posture === 'length' ? 5 : 7) + (sex === 'girl' ? 1 : 0); return `附录A.${n} / B.${n}` }
export function cnWfhRange(posture: WfhPosture): [number, number] { return posture === 'length' ? [45, 100] : [75, 130] }

export function cnWfhLms(sex: Sex, posture: WfhPosture, cm: number): Lms | null {
  const r = rows(sex, posture)
  if (cm < r[0].x || cm > r[r.length - 1].x) return null
  let i = 0
  while (i < r.length - 1 && r[i + 1].x <= cm) i++
  if (i === r.length - 1 || r[i].x === cm) return r[i].lms
  const lo = r[i], hi = r[i + 1], t = (cm - lo.x) / (hi.x - lo.x)
  return { L: lo.lms.L + t * (hi.lms.L - lo.lms.L), M: lo.lms.M + t * (hi.lms.M - lo.lms.M), S: lo.lms.S + t * (hi.lms.S - lo.lms.S) }
}
/** 供测试：拟合行（整厘米） */
export function cnWfhRows(sex: Sex, posture: WfhPosture) { return rows(sex, posture) }

/** 日本 标准体重（kg）；超出公式适用范围返回 null */
export function jpStandardWeight(sex: Sex, ageMonths: number, cm: number): { weight: number; kind: 'preschool' | 'school' } | null {
  const sw = jp.stdWeight
  if (ageMonths >= 12 && ageMonths < 72) {
    if (cm < 70 || cm >= 120) return null
    const [a, b, c] = sw.preschool[sex]
    return { weight: a * cm * cm + b * cm + c, kind: 'preschool' }
  }
  if (ageMonths >= 72 && ageMonths <= 210) {
    if (cm < 101 || cm >= (sex === 'boy' ? 181 : 174)) return null
    const year = Math.floor(ageMonths / 12)
    const row = sw.murata[sex].find(r => r[0] === year)
    return row ? { weight: row[1] * cm + row[2], kind: 'school' } : null
  }
  return null
}

/** 日本 肥満度判定（幼児：厚労省/学会幼児身長体重曲线；学童：学校保健） */
export function obesityLabel(percent: number, kind: 'preschool' | 'school'): string {
  if (kind === 'preschool') return percent >= 30 ? '太りすぎ（肥胖）' : percent >= 20 ? 'やや太りすぎ（偏胖）' : percent >= 15 ? '太りぎみ（略胖）' : percent <= -20 ? 'やせすぎ（明显偏瘦）' : percent <= -15 ? 'やせ（偏瘦）' : 'ふつう（正常）'
  return percent >= 50 ? '高度肥満' : percent >= 30 ? '中等度肥満' : percent >= 20 ? '軽度肥満' : percent <= -30 ? '高度やせ' : percent <= -20 ? 'やせ' : 'ふつう（正常）'
}
export const obesityLines = { preschool: [-20, -15, 0, 15, 20, 30], school: [-20, 0, 20, 30, 50] }

export type WfhScore =
  | { kind: 'lms'; z: number; percentile: number; zLabel: string; percentileLabel: string; warning: boolean; ref: string }
  | { kind: 'obesity'; percent: number; label: string; warning: boolean; ref: string }
  | { kind: 'none'; reason: string }

export function wfhScore(id: StandardId, sex: Sex, ageMonths: number, cm: number, kg: number): WfhScore {
  if (id === 'cn') {
    if (ageMonths >= 84) return { kind: 'none', reason: 'WS/T 423 身高别体重适用于7岁以下' }
    const posture: WfhPosture = ageMonths < 24 ? 'length' : 'height'
    const lms = cnWfhLms(sex, posture, cm)
    if (!lms) { const [a, b] = cnWfhRange(posture); return { kind: 'none', reason: `${posture === 'length' ? '身长' : '身高'}超出表格范围（${a}–${b}cm）` } }
    const z = zFromLms(kg, lms), percentile = normalCdf(z) * 100
    return { kind: 'lms', z, percentile, zLabel: formatZ(z), percentileLabel: formatPercentile(percentile), warning: z < -2 || z >= 2, ref: cnWfhTableRef(sex, posture) }
  }
  const std = jpStandardWeight(sex, Math.floor(ageMonths + 1e-9), cm)
  if (!std) return { kind: 'none', reason: '肥満度适用于1岁–17岁6个月，且身高在标准体重公式范围内' }
  const percent = (kg - std.weight) / std.weight * 100
  const label = obesityLabel(percent, std.kind)
  return { kind: 'obesity', percent, label, warning: !label.startsWith('ふつう'), ref: std.kind === 'preschool' ? '幼児 性別身長別標準体重' : '村田式 性別年齢別身長別標準体重' }
}

/** 参考线：中国按 z 画 LMS 曲线；日本按肥満度画标准体重×(1+d) */
export function cnWfhCurve(sex: Sex, posture: WfhPosture, z: number, step = 0.5): [number, number][] {
  const [a, b] = cnWfhRange(posture), out: [number, number][] = []
  for (let cm = a; cm <= b + 1e-9; cm += step) { const lms = cnWfhLms(sex, posture, cm); const v = lms && valueFromLms(z, lms); if (v) out.push([cm, v]) }
  return out
}
export function jpObesityCurve(sex: Sex, ageMonths: number, percent: number, step = 0.5): [number, number][] {
  const out: [number, number][] = []
  for (let cm = 70; cm <= 181; cm += step) { const s = jpStandardWeight(sex, ageMonths, cm); if (s) out.push([cm, s.weight * (1 + percent / 100)]) }
  return out
}
