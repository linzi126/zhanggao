import data from '../data/jspe2000.json'
import type { Metric, Sex } from '../types'
import type { Lms } from './lms'
import type { Segment } from './types'

/**
 * 日本小児内分泌学会・日本成長学会「日本人小児の体格の評価」（2000年度乳幼児身体発育調査・学校保健統計調査）。
 * 数值逐项取自学会公开的计算文件 taikakushisu_v3.3.xlsx（sha256 见 data/jspe2000.json），算法与该文件公式一致：
 *  - 身长/身高：按已满月龄查“平均值±SD”表（正态），SDS=(x−平均)/SD；等价于 L=1、M=平均、S=SD/平均。
 *  - 体重：Isojima 等（Clin Pediatr Endocrinol 25:71-76, 2016）LMS，分段多项式/logistic。
 *  - BMI：Kato 等（Clin Pediatr Endocrinol 20:47-49, 2011）LMS，分段三次多项式。
 * 学会文件对 17岁7个月及以上不计算（显示“*”），因此适用范围为已满月龄 0–210（0岁0个月至17岁6个月）。
 */
export const JP_LAST_MONTH = 210

type Piece = [number, number, number[]]
const horner = (coef: number[], x: number) => coef.reduce((acc, c) => acc * x + c, 0)
const piece = (pieces: Piece[], x: number) => horner((pieces.find(([lo, hi]) => x >= lo && x < hi) ?? pieces[pieces.length - 1])[2], x)
const logistic = ([a, b, c, d]: number[], x: number) => a + b / (1 + Math.exp(c + d * x))

function heightLms(sex: Sex, age: number): Lms {
  const t = data.height[sex]
  const i = Math.min(Math.floor(age), t.mean.length - 1), f = Math.min(age - i, 1)
  const j = Math.min(i + 1, t.mean.length - 1)
  const mean = t.mean[i] + f * (t.mean[j] - t.mean[i]), sd = t.sd[i] + f * (t.sd[j] - t.sd[i])
  return { L: 1, M: mean, S: sd / mean }
}

function bmiLms(sex: Sex, age: number): Lms {
  const p = data.bmi[sex] as Record<'L' | 'M' | 'S', Piece[]>
  return { L: piece(p.L, age), M: piece(p.M, age), S: piece(p.S, age) }
}

/** 与学会计算文件 WeightSDS 工作表的公式逐字对应（包括女童 M 的微小修正项） */
function weightLms(sex: Sex, a: number): Lms {
  if (sex === 'boy') {
    const w = data.weight.boy
    return {
      L: horner(w.L, a),
      M: a < 45 ? horner(w.M1, a) : a < 153 ? horner(w.M2, a) : logistic(w.M3, a),
      S: a < 162 ? horner(w.S1, a) : horner(w.S2, a),
    }
  }
  const w = data.weight.girl
  const [u9, v9, w9] = w.L2, [u18, v18, w18] = w.S2
  return {
    L: a < 186 ? horner(w.L1, a) : u9 + v9 * (a - w9),
    M: a < 43.8 ? horner(w.M1, a) - 0.010431 * (1 - a / 210) : a < 123 ? horner(w.M2, a) - 0.010431 * (1 - 1 / a) : logistic(w.M3, a) - 0.010431 * (1 - a / 210),
    S: a < 156 ? horner(w.S1, a) : a < 186 ? u18 + (v18 - u18) / 24 * (a - 186) + w18 * (186 - a) ** 2 - 0.005 : u18 + (v18 - u18) / 24 * (a - 186) - 0.005,
  }
}

export function jspeLms(sex: Sex, metric: Metric, ageMonths: number): Lms | null {
  if (ageMonths < 0 || ageMonths >= JP_LAST_MONTH + 1 || metric === 'head') return null
  return metric === 'height' ? heightLms(sex, ageMonths) : metric === 'weight' ? weightLms(sex, ageMonths) : bmiLms(sex, ageMonths)
}

export const jspe2000: Segment = {
  id: 'jp-jspe-2000',
  label: 'JSPE 2000',
  title: '日本小児内分泌学会・日本成長学会 日本人小児の体格標準値（2000年度データ）',
  publisher: '日本小児内分泌学会・日本成長学会',
  fromMonth: 0,
  toMonth: JP_LAST_MONTH + 1,
  status: 'ready',
  lmsOrigin: 'published',
  completedMonths: true,
  onlyMetrics: ['height', 'weight', 'bmi'],
  source: data.source,
  note: '数值取自学会公开计算文件 taikakushisu v3.3，评分按“已满月龄”计算，与学会文件一致；适用至17岁6个月。身高为平均值±SD（正态），体重、BMI为学会公布的LMS。',
  lms: jspeLms,
  tables: {
    'boy:height': { ref: '身長 平均値・SD（男，月齢別）', rows: [] },
    'girl:height': { ref: '身長 平均値・SD（女，月齢別）', rows: [] },
    'boy:weight': { ref: '体重SDS LMS（Isojima 2016，男）', rows: [] },
    'girl:weight': { ref: '体重SDS LMS（Isojima 2016，女）', rows: [] },
    'boy:bmi': { ref: 'BMI LMS（Kato 2011，男）', rows: [] },
    'girl:bmi': { ref: 'BMI LMS（Kato 2011，女）', rows: [] },
  },
}
