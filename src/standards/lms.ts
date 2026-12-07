// LMS (Cole & Green 1992): X = M · (1 + L·S·Z)^(1/L); L→0 时为 X = M · exp(S·Z)。
export interface Lms { L: number; M: number; S: number }

const EPS = 1e-6

export function zFromLms(x: number, { L, M, S }: Lms): number {
  if (!(x > 0)) throw new Error('测量值必须为正数')
  return Math.abs(L) < EPS ? Math.log(x / M) / S : ((x / M) ** L - 1) / (L * S)
}

export function valueFromLms(z: number, { L, M, S }: Lms): number | null {
  if (Math.abs(L) < EPS) return M * Math.exp(S * z)
  const base = 1 + L * S * z
  return base > 0 ? M * base ** (1 / L) : null
}

/** 标准正态分布累积函数 Φ(z)，用于由 Z 推出百分位 */
export function normalCdf(z: number): number {
  return 0.5 * erfc(-z / Math.SQRT2)
}
function erfc(x: number): number {
  // Numerical Recipes 的 erfcc 切比雪夫逼近，相对误差 < 1.2e-7
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z)
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))))
  return x >= 0 ? r : 2 - r
}

/** 常用百分位对应的精确 Z 值（反正态分布，保留6位） */
export const percentileZ: Record<number, number> = { 3: -1.880794, 10: -1.281552, 25: -0.67449, 50: 0, 75: 0.67449, 90: 1.281552, 97: 1.880794 }

export interface FitPoint { z: number; value: number }
export interface LmsFit extends Lms { maxResidual: number }

/**
 * 由若干 (Z, 数值) 节点拟合一行 LMS。
 * 给定 L 时 X^L（L=0 时 lnX）与 Z 线性相关，用最小二乘求截距/斜率得到 M、S；
 * 对 L 先网格搜索再黄金分割细化，目标是数值残差平方和最小。
 */
export function fitLms(points: FitPoint[]): LmsFit {
  if (points.length < 3) throw new Error('拟合LMS至少需要3个节点')
  const evaluate = (L: number) => {
    const y = points.map(p => Math.abs(L) < EPS ? Math.log(p.value) : p.value ** L)
    const n = points.length
    const mz = points.reduce((a, p) => a + p.z, 0) / n, my = y.reduce((a, b) => a + b, 0) / n
    let sxy = 0, sxx = 0
    points.forEach((p, i) => { sxy += (p.z - mz) * (y[i] - my); sxx += (p.z - mz) ** 2 })
    const slope = sxy / sxx, intercept = my - slope * mz
    let lms: Lms
    if (Math.abs(L) < EPS) lms = { L: 0, M: Math.exp(intercept), S: slope }
    else {
      if (!(intercept > 0)) return { lms: { L, M: NaN, S: NaN }, sse: Infinity, max: Infinity }
      lms = { L, M: intercept ** (1 / L), S: slope / (intercept * L) }
    }
    let sse = 0, max = 0
    for (const p of points) {
      const v = valueFromLms(p.z, lms)
      if (v === null || !Number.isFinite(v)) return { lms, sse: Infinity, max: Infinity }
      sse += (v - p.value) ** 2; max = Math.max(max, Math.abs(v - p.value))
    }
    return { lms, sse, max }
  }
  let bestL = 1, bestSse = Infinity
  for (let L = -5; L <= 5 + 1e-9; L += 0.05) { const r = evaluate(L); if (r.sse < bestSse) { bestSse = r.sse; bestL = L } }
  let a = bestL - 0.05, b = bestL + 0.05
  const g = (Math.sqrt(5) - 1) / 2
  for (let i = 0; i < 60; i++) {
    const c = b - g * (b - a), d = a + g * (b - a)
    if (evaluate(c).sse < evaluate(d).sse) b = d; else a = c
  }
  const r = evaluate((a + b) / 2)
  return { ...r.lms, maxResidual: r.max }
}
