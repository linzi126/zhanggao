import type { Sex } from '../types'
import type { StandardId } from './types'

export interface TargetHeight { mid: number; low: number; high: number; method: string; source: string }

/**
 * 遗传靶身高（父母身高中值法）。性别校正都是 ±13cm：男 = (父 + 母 + 13)/2，女 = (父 − 13 + 母)/2。
 * - 日本：Ogata T, Tanaka T, Kagami M. Clin Pediatr Endocrinol 16(4):85–87, 2007 —— 男 ±9cm、女 ±8cm。
 * - 中国：未找到可核实的指南原文范围，采用 Tanner 法常用的 ±8.5cm（约2SD），界面如实标注。
 */
export function targetHeight(id: StandardId, sex: Sex, father: number, mother: number): TargetHeight {
  const mid = (father + mother + (sex === 'boy' ? 13 : -13)) / 2
  if (id === 'jp') {
    const r = sex === 'boy' ? 9 : 8
    return { mid, low: mid - r, high: mid + r, method: `(父+母${sex === 'boy' ? '+' : '−'}13)/2 ±${r}cm`, source: 'Ogata, Tanaka, Kagami. Clin Pediatr Endocrinol 2007;16(4):85' }
  }
  return { mid, low: mid - 8.5, high: mid + 8.5, method: `(父+母${sex === 'boy' ? '+' : '−'}13)/2 ±8.5cm`, source: 'Tanner 父母身高中值法（范围约±2SD）' }
}
