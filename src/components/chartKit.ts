import type { Child } from '../types'

/** 孩子的曲线配色：与参考线（红/橙/绿）区分开，双胞胎前两位用蓝、紫 */
export const childColors = { light: ['#2f6fed', '#a34bd6', '#0f9d8a', '#d98200'], dark: ['#5cc8ff', '#ff8fc7', '#7ee08a', '#ffd166'] }

/**
 * 孩子的圆形徽章（图表里代表这个孩子的标识）：有头像用头像，没有就用名字的第一个字。
 * 外圈是孩子的曲线颜色。返回 PNG data URL；头像还在加载时返回 undefined，加载完调用 ready 重画。
 */
const cache = new Map<string, string>()
const loading = new Set<string>()
export function badge(child: Child, color: string, ready: () => void): string | undefined {
  const key = `${child.id}|${color}|${child.avatar?.length ?? 0}|${child.avatar?.slice(-32) ?? child.name}`
  const hit = cache.get(key)
  if (hit) return hit
  if (!child.avatar) { const url = paint(child, color); if (url) cache.set(key, url); return url }
  if (!loading.has(key)) {
    loading.add(key)
    const img = new Image()
    img.onload = () => { const url = paint(child, color, img); if (url) cache.set(key, url); loading.delete(key); ready() }
    img.onerror = () => { const url = paint(child, color); if (url) cache.set(key, url); loading.delete(key); ready() }
    img.src = child.avatar
  }
  return undefined
}
function paint(child: Child, color: string, img?: HTMLImageElement): string | undefined {
  const size = 96, c = document.createElement('canvas'); c.width = c.height = size
  const g = c.getContext('2d'); if (!g) return undefined
  const r = size / 2
  g.beginPath(); g.arc(r, r, r, 0, Math.PI * 2); g.fillStyle = color; g.fill()
  g.beginPath(); g.arc(r, r, r - 6, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill()
  g.save(); g.beginPath(); g.arc(r, r, r - 10, 0, Math.PI * 2); g.clip()
  if (img) {
    const s = Math.min(img.naturalWidth, img.naturalHeight) || 1
    g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 10, 10, size - 20, size - 20)
  } else {
    g.fillStyle = color; g.fillRect(0, 0, size, size)
    g.fillStyle = '#ffffff'; g.font = `600 ${size * 0.42}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText([...child.name.trim()][0] ?? '?', r, r + 2)
  }
  g.restore()
  return c.toDataURL('image/png')
}

/** 月龄 → “2岁3个月” */
export function ageLabel(months: number): string {
  const m = Math.max(0, months), y = Math.floor(m / 12), rest = Math.floor(m - y * 12)
  return y ? `${y}岁${rest ? `${rest}个月` : ''}` : `${Math.floor(m)}个月${m < 3 ? `${Math.round((m - Math.floor(m)) * 30)}天` : ''}`
}

interface AxisParam { seriesName: string; value: unknown; data: unknown; axisValue: number }
/**
 * 十字准线的提示框：准线位置的横坐标、各条参考线在此处的数值、附近的实测记录。
 * childNames 用来区分孩子的实测点；tol 为横轴上“附近”的范围。
 */
export function crosshairText(raw: unknown, head: (x: number) => string, unit: string, childNames: string[], tol: number, digits = 1): string {
  const params = (Array.isArray(raw) ? raw : [raw]) as AxisParam[]
  if (!params.length) return ''
  const x = Number(params[0].axisValue)
  const refs = new Map<string, number[]>(), records: string[] = []
  for (const p of params) {
    const v = p.value as [number, number | null] | undefined
    if (!Array.isArray(v) || v[1] === null || v[1] === undefined || Math.abs(v[0] - x) > tol) continue
    const tip = (p.data as { tip?: string } | null)?.tip
    if (tip) { records.push(tip); continue }
    if (childNames.includes(p.seriesName) || p.seriesName.startsWith('_')) continue
    refs.set(p.seriesName, [...(refs.get(p.seriesName) ?? []), v[1]])
  }
  const lines = [head(x)]
  if (refs.size) {
    lines.push('参考线在此处：')
    for (const [name, vs] of refs) lines.push(`  ${name}　${[...vs].sort((a, b) => a - b).map(v => v.toFixed(digits)).join(' / ')} ${unit}`.trimEnd())
  }
  if (records.length) lines.push('—— 附近的记录 ——', ...records)
  return lines.join('\n')
}

/**
 * 每个孩子最近一次记录的徽章位置：徽章挂在实测点旁边（点本身保留为小圆点，位置精确）。
 * 横轴上挨得近的几个孩子（如双胞胎同一天测量）分开摆：数值高的放上方，低的放下方，再多则左右。
 */
export function badgeOffsets(latest: ({ x: number; y: number } | undefined)[], tol: number): [number, number][] {
  const out: [number, number][] = latest.map(() => [0, -26])
  const seen = new Set<number>()
  latest.forEach((p, i) => {
    if (!p || seen.has(i)) return
    const group = latest.map((q, j) => ({ q, j })).filter(({ q, j }) => q && !seen.has(j) && Math.abs(q.x - p.x) <= tol)
    group.sort((a, b) => b.q!.y - a.q!.y)
    const slots: [number, number][] = [[0, -26], [0, 26], [-30, 0], [30, 0]]
    group.forEach(({ j }, k) => { seen.add(j); out[j] = slots[k % slots.length] })
  })
  return out
}
/** 徽章 + 名字小标签，作为 markPoint 挂在最近一次记录上 */
export function badgeMark(icon: string | undefined, name: string, color: string, coord: [number, number] | undefined, offset: [number, number], dark: boolean) {
  if (!coord) return undefined
  const below = offset[1] > 0
  return {
    silent: true, animation: false,
    data: [{ coord, value: name, symbol: icon ? `image://${icon}` : 'circle', symbolSize: icon ? 28 : 14, symbolOffset: offset, itemStyle: { color, borderColor: dark ? '#121215' : '#fff', borderWidth: 2 },
      label: { show: true, formatter: name, position: below ? 'bottom' : 'top', distance: 2, color: '#fff', backgroundColor: color, borderRadius: 8, padding: [2, 6], fontSize: 11, fontWeight: 600 } }],
  }
}

/**
 * 参考线末端的小标签：一对线分别标“上限 / 下限”，中位线标“平均”，一眼看出两条线是一对上下限。
 * 标签放在绘图区右侧外面（图表需留出 tagSpace 的右边距），不压线、不压图例；窄屏（手机）用短文字。
 */
export const tagSpace = (compact: boolean) => compact ? 40 : 86
export const isCompact = (width: number) => width < 560
export function endTag(name: string, z: number, color: string, dark: boolean, compact = false) {
  const pct = name.startsWith('P') && !compact
  const text = name.includes('正常上下限') ? (z > 0 ? `${pct ? 'P97 ' : ''}${compact ? '' : '正常'}上限` : `${pct ? 'P3 ' : ''}${compact ? '' : '正常'}下限`) : name.includes('平均水平') ? `${pct ? 'P50 ' : ''}平均` : ''
  if (!text) return undefined
  return { show: true, formatter: text, color, fontSize: compact ? 10 : 11, fontWeight: 600, align: 'left' as const, verticalAlign: 'middle' as const, distance: 4, backgroundColor: dark ? '#121215cc' : '#fbf9fecc', padding: [1, 2], borderRadius: 3 }
}

/**
 * 把一对上下限之间涂上浅色（区带），一眼看出哪两条线是一对：
 * 正常范围一层浅绿，中等范围再叠一层，越靠中间颜色越深。用 custom 系列画多边形，不参与提示框。
 */
type Pt = (number | null)[]
export function zoneSeries(lo: Pt[], hi: Pt[], color: string, opacity: number) {
  const n = Math.min(lo.length, hi.length), low: number[][] = [], high: number[][] = []
  for (let i = 0; i < n; i++) if (lo[i][1] !== null && hi[i][1] !== null) { low.push([lo[i][0]!, lo[i][1]!]); high.push([hi[i][0]!, hi[i][1]!]) }
  if (low.length < 2) return undefined
  const points = [...low, ...high.reverse()]
  return {
    name: '_zone', type: 'custom' as const, silent: true, clip: true, z: 0, tooltip: { show: false }, data: [low[0]],
    renderItem: (_: unknown, api: { coord: (p: number[]) => number[] }) => ({ type: 'polygon', shape: { points: points.map(p => api.coord(p)) }, style: { fill: color, opacity } }),
  }
}
