<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { CustomChart, LineChart, type LineSeriesOption } from 'echarts/charts'
import { GridComponent, LegendComponent, MarkPointComponent, TitleComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers'
import { ageMonths, ageMonthsExact, ageText, METRIC_UNITS, unitFactor, unitOf, type UnitPrefs } from '../domain'
import { getStandard, percentileZ, type LineMode, type StandardId } from '../standards'
import { cnWfhCurve, cnWfhRange, jpObesityCurve, jpStandardWeight, obesityLines, wfhScore } from '../standards/wfh'
import type { ChartSeries } from './GrowthChart.vue'
import { badge, badgeMark, badgeOffsets, childColors, crosshairText, endTag, isCompact, tagSpace, zoneSeries } from './chartKit'
echarts.use([LineChart, CustomChart, MarkPointComponent, GridComponent, LegendComponent, TooltipComponent, TitleComponent, CanvasRenderer, SVGRenderer])

const props = withDefaults(defineProps<{ series: ChartSeries[]; dark: boolean; standard: StandardId; lineMode?: LineMode; today: string; unitPrefs?: UnitPrefs; renderer?: 'canvas' | 'svg'; height?: number }>(), { renderer: 'canvas', lineMode: 'percentile', unitPrefs: () => METRIC_UNITS })
const emit = defineEmits<{ select: [id: string] }>()
const root = ref<HTMLDivElement>()
let chart: echarts.ECharts | undefined
let observer: ResizeObserver | undefined
const reference = computed(() => props.series[0]?.child)
const measuredSeries = computed(() => props.series.map((series, index) => ({ ...series, index }))
  .filter(series => series.records.length > 0))
const measuredNames = computed(() => measuredSeries.value.map(series => series.child.name))
const chartDescription = computed(() => {
  const label = `身高别体重图，参考${getStandard(props.standard).name}。`
  return measuredNames.value.length ? `${measuredNames.value.join('、')}的${label}` : `${label}暂无实测数据。`
})
const nowMonths = computed(() => reference.value ? ageMonths(reference.value.birthDate, props.today) : 0)
const note = ref('')
const cnBands = {
  percentile: [
    { label: 'P3/P97 正常上下限', z: [percentileZ[3], percentileZ[97]], light: '#a50f2a', dark: '#f9a03f' },
    { label: 'P10/P90', z: [percentileZ[10], percentileZ[90]], light: '#f8b062', dark: '#c4378f' },
    { label: 'P25/P75 中等范围', z: [percentileZ[25], percentileZ[75]], light: '#66bd63', dark: '#8a2be2' },
    { label: 'P50 平均水平', z: [0], light: '#11693a', dark: '#5b5bff' },
  ],
  z: [
    { label: '±3个标准差', z: [-3, 3], light: '#6d0a1c', dark: '#ffd27f' },
    { label: '正常上下限（±2）', z: [-2, 2], light: '#a50f2a', dark: '#f9a03f' },
    { label: '±1个标准差', z: [-1, 1], light: '#66bd63', dark: '#8a2be2' },
    { label: '平均水平', z: [0], light: '#11693a', dark: '#5b5bff' },
  ],
}
const obesityColors: Record<number, [string, string]> = { [-20]: ['#a50f2a', '#f9a03f'], [-15]: ['#f8b062', '#c4378f'], 0: ['#11693a', '#5b5bff'], 15: ['#f8b062', '#c4378f'], 20: ['#e5533a', '#e8685a'], 30: ['#a50f2a', '#f9a03f'], 50: ['#6d0a1c', '#ffd27f'] }
/** 日本肥満度各条线的中文名称（与 wfh.ts 的判定一致：幼児 ±15/20/30，学童 ±20/30/50） */
function obesityName(kind: 'preschool' | 'school', d: number) {
  if (kind === 'preschool') return d >= 30 ? '肥胖' : d >= 20 ? '偏胖' : d >= 15 ? '略胖' : d <= -20 ? '明显偏瘦' : '偏瘦'
  return d >= 50 ? '重度肥胖' : d >= 30 ? '中度肥胖' : d >= 20 ? '轻度肥胖' : '偏瘦'
}
/** 图上几种线的意思（颜色与图中一致） */
const lineKey = computed(() => {
  const i = props.dark ? 1 : 0
  if (props.standard !== 'cn') return [
    { color: obesityColors[0][i], text: '中间「标准体重」线：同身高孩子的标准体重' },
    { color: obesityColors[15][i], text: '上学前“略胖 +15%”与“偏瘦 −15%”之间、上学后“轻度肥胖 +20%”与“偏瘦 −20%”之间：体型正常（日本肥満度判定）' },
    { color: '', text: '往上越远越偏胖，往下越远越偏瘦。' },
  ]
  const pick = (b: { light: string; dark: string }) => props.dark ? b.dark : b.light
  if (props.lineMode === 'percentile') {
    const [edge, p10, mid, avg] = cnBands.percentile
    return [
      { color: pick(avg), text: 'P50 平均水平：同身高孩子的平均体重' },
      { color: pick(p10), text: 'P10/P90：100个同身高孩子里约10个体重低于下线、10个高于上线' },
      { color: pick(mid), text: 'P25/P75 中等范围：颜色较深的绿色区域，体重“中等”' },
      { color: pick(edge), text: 'P3/P97 正常上下限：两条红线包住的整片浅绿区域都算正常；高于上线偏胖，低于下线偏瘦' },
    ]
  }
  const [far, edge, near, avg] = cnBands.z
  return [
    { color: pick(avg), text: '平均水平：同身高孩子的平均体重（Z = 0）' },
    { color: pick(near), text: '±1个标准差：约68%的孩子在这两条线之间' },
    { color: pick(edge), text: '正常上下限（±2个标准差）：线内都算正常；高于上线偏胖，低于下线偏瘦' },
    { color: pick(far), text: '±3个标准差：明显偏离，建议咨询医生' },
  ]
})

/** 估算顶部图例占几行（窄屏会换行），用于给绘图区让出空间，避免图例压住坐标轴 */
function legendRows(labels: string[], width: number): number {
  const text = (t: string) => [...t].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 12 : 7), 0)
  let rows = labels.length ? 1 : 0, x = 0
  for (const l of labels) { const w = 14 + 5 + text(l) + 12; if (x + w > width - 24 && x > 0) { rows++; x = 0 } x += w }
  return rows
}
function draw() {
  if (!chart || !reference.value) return
  const compact = isCompact(chart.getWidth())
  const sex = reference.value.sex, kx = unitFactor('height', props.unitPrefs), ky = unitFactor('weight', props.unitPrefs)
  const ink = props.dark ? '#e6e6ee' : '#1b1b1f', muted = props.dark ? '#b9b9c6' : '#45464f'
  const series: LineSeriesOption[] = [], legend: string[] = []
  const posture = nowMonths.value < 24 ? 'length' : 'height'
  if (props.standard === 'cn') {
    note.value = nowMonths.value >= 84 ? 'WS/T 423 身高别体重适用于7岁以下；超出范围时只显示实测点。' : `${posture === 'length' ? '0–2岁 身长别体重（附录A.5/A.6）' : '2–7岁 身高别体重（附录A.7/A.8）'}；每个记录按测量时的年龄选表评分。`
    if (nowMonths.value < 84) for (const band of cnBands[props.lineMode]) {
      const depth = band.label.includes('正常上下限') ? 0.1 : band.label.includes('中等范围') || band.label === '±1个标准差' ? 0.14 : 0
      if (depth && band.z.length === 2) { const zone = zoneSeries(cnWfhCurve(sex, posture, band.z[0]).map(([x, y]) => [x * kx, y * ky]), cnWfhCurve(sex, posture, band.z[1]).map(([x, y]) => [x * kx, y * ky]), props.dark ? '#7bd389' : '#66bd63', depth); if (zone) series.unshift(zone as never) }
      for (const z of band.z) series.push({ name: band.label, type: 'line', showSymbol: false, silent: true, smooth: true, data: cnWfhCurve(sex, posture, z).map(([x, y]) => [x * kx, Number((y * ky).toFixed(2))]), color: props.dark ? band.dark : band.light, endLabel: endTag(band.label, z, props.dark ? band.dark : band.light, props.dark, compact), lineStyle: { width: band.label.includes('平均水平') ? 2 : 1.6 }, emphasis: { disabled: true } })
      legend.push(band.label)
    }
  } else {
    const std = jpStandardWeight(sex, nowMonths.value, nowMonths.value < 72 ? 100 : 130)
    const kind = nowMonths.value < 72 ? 'preschool' : 'school'
    note.value = std ? (kind === 'preschool' ? '日本：幼児 性別身長別標準体重（1–6岁，身高70–120cm）的肥満度线。' : `日本：村田式 ${Math.floor(nowMonths.value / 12)}岁 年龄别身长别标准体重的肥満度线。`) : '日本肥満度适用于1岁–17岁6个月。'
    // 体型正常的区间（幼児 ±15%，学童 ±20%）涂浅绿
    const normal = kind === 'preschool' ? 15 : 20
    const zone = std ? zoneSeries(jpObesityCurve(sex, nowMonths.value, -normal).map(([x, y]) => [x * kx, y * ky]), jpObesityCurve(sex, nowMonths.value, normal).map(([x, y]) => [x * kx, y * ky]), props.dark ? '#7bd389' : '#66bd63', 0.12) : undefined
    if (zone) series.push(zone as never)
    if (std) for (const d of obesityLines[kind]) {
      const label = d === 0 ? '标准体重' : `${obesityName(kind, d)} ${d > 0 ? '+' : '−'}${Math.abs(d)}%`
      series.push({ name: label, type: 'line', showSymbol: false, silent: true, smooth: true, data: jpObesityCurve(sex, nowMonths.value, d).map(([x, y]) => [x * kx, Number((y * ky).toFixed(2))]), color: obesityColors[d][props.dark ? 1 : 0], lineStyle: { width: d === 0 ? 1.8 : 1.6 }, emphasis: { disabled: true } })
      legend.push(label)
    }
  }
  const palette = props.dark ? childColors.dark : childColors.light
  const xs: number[] = [], childLegend: { name: string; icon: string }[] = []
  const marks: { name: string; icon?: string; color: string; at?: [number, number]; series: number }[] = []
  measuredSeries.value.forEach(({ child, records, index }) => {
    const stroke = palette[index % palette.length]
    const icon = badge(child, stroke, draw)
    childLegend.push({ name: child.name, icon: icon ? `image://${icon}` : 'circle' })
    const points = [...records].sort((a, b) => a.date.localeCompare(b.date)).map(r => {
      const sc = wfhScore(props.standard, child.sex, ageMonthsExact(child.birthDate, r.date), r.height, r.weight)
      const rank = sc.kind === 'lms' ? (props.lineMode === 'percentile' ? `${sc.percentileLabel.replace(/^P/, '')} %` : `Z = ${sc.zLabel}`) : sc.kind === 'obesity' ? `肥満度 ${sc.percent >= 0 ? '+' : ''}${sc.percent.toFixed(1)}% · ${sc.label}` : sc.reason
      xs.push(r.height * kx)
      return { value: [Number((r.height * kx).toFixed(2)), Number((r.weight * ky).toFixed(2))], recordId: r.id, tip: `${child.name}\n${r.date}\n${ageText(child.birthDate, r.date)}\n${(r.height * kx).toFixed(1)} ${unitOf('height', props.unitPrefs)} · ${(r.weight * ky).toFixed(1)} ${unitOf('weight', props.unitPrefs)}\n${rank}` }
    })
    // 实测点都画成白边圆点；最近一次记录旁挂孩子的徽章（头像或名字首字）+ 名字，挨得近时上下错开
    marks.push({ name: child.name, icon, color: stroke, at: points.at(-1)?.value as [number, number] | undefined, series: series.length })
    const data = points
    series.push({ name: child.name, type: 'line', data, color: stroke, symbol: 'circle', symbolSize: 9, lineStyle: { color: stroke, width: 3, shadowBlur: 6, shadowColor: `${stroke}55` }, itemStyle: { color: stroke, borderColor: props.dark ? '#121215' : '#ffffff', borderWidth: 2 }, z: 5 })
  })
  // 横轴：围绕实测身高，缺数据时用表格范围
  const [ta, tb] = props.standard === 'cn' ? cnWfhRange(posture) : nowMonths.value < 72 ? [70, 120] : [101, 180]
  const min = xs.length ? Math.floor(Math.min(...xs) - 10 * kx) : ta * kx
  const max = xs.length ? Math.ceil(Math.max(...xs) + 15 * kx) : tb * kx
  const top = 38 + Math.max(1, legendRows(legend, chart.getWidth())) * 20
  const offsets = badgeOffsets(marks.map(m => m.at && { x: m.at[0], y: m.at[1] }), Math.max(1, (max - min) * 0.05))
  marks.forEach((m, i) => { series[m.series].markPoint = badgeMark(m.icon, m.name, m.color, m.at, offsets[i], props.dark) as never })
  const titleSuffix = measuredSeries.value.some(series => series.child.id === reference.value?.id) ? ` · ${reference.value.name}` : ''
  chart.setOption({
    animation: false, backgroundColor: 'transparent',
    title: { text: `${getStandard(props.standard).name}${props.standard === 'cn' ? '身高别体重' : '肥満度'}曲线${titleSuffix}`, left: 'center', top: 0, textStyle: { color: ink, fontSize: 15, fontWeight: 600 } },
    legend: [
      { top: 26, left: 'center', data: legend, icon: 'rect', itemWidth: 14, itemHeight: 3, itemGap: 10, textStyle: { color: ink, fontSize: 12 } },
      { orient: 'vertical', top: top + 8, left: 66, show: childLegend.length > 0, data: childLegend, itemWidth: 18, itemHeight: 18, itemGap: 8, textStyle: { color: ink, fontSize: 13, fontWeight: 600 }, backgroundColor: props.dark ? '#141416cc' : '#ffffffcc', borderRadius: 10, padding: [6, 8] },
    ],
    grid: { left: 58, right: tagSpace(compact), top: top + 6, bottom: 48, show: true, borderColor: ink, borderWidth: 1.5 },
    tooltip: {
      trigger: 'axis', confine: true, renderMode: 'richText', backgroundColor: props.dark ? '#2b2b31f2' : '#fffdf8f2', borderColor: props.dark ? '#44444c' : '#e8dcc4', borderWidth: 1, padding: [10, 14], textStyle: { color: props.dark ? '#e6e6ee' : '#3a3a40', fontSize: 13, lineHeight: 20 },
      axisPointer: { type: 'cross', snap: false, lineStyle: { color: muted, type: 'dashed' }, crossStyle: { color: muted, type: 'dashed' }, label: { backgroundColor: props.dark ? '#5b5bff' : '#3b3f58', color: '#fff', padding: [4, 6], borderRadius: 4, formatter: (p: { value: unknown }) => Number(p.value).toFixed(1) } },
      formatter: (p: unknown) => crosshairText(p, x => `身高 ${x.toFixed(1)} ${unitOf('height', props.unitPrefs)}`, unitOf('weight', props.unitPrefs), measuredNames.value, Math.max(0.6, (max - min) * 0.02)),
    },
    xAxis: { type: 'value', min, max, name: `身高（${unitOf('height', props.unitPrefs)}）`, nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: ink, fontSize: 13 }, axisLabel: { color: muted }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: props.dark ? '#3a3a42' : '#e4e3ea' } } },
    yAxis: { type: 'value', scale: true, name: `体重（${unitOf('weight', props.unitPrefs)}）`, nameLocation: 'middle', nameGap: 38, nameTextStyle: { color: ink, fontSize: 13, fontWeight: 600 }, axisLabel: { color: muted }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: props.dark ? '#3a3a42' : '#e4e3ea' } } },
    series,
  }, true)
}
function saveImage(filename: string) {
  if (!chart) return
  const a = document.createElement('a'); a.href = chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: props.dark ? '#121215' : '#fbf9fe' }); a.download = filename; a.click()
}
defineExpose({ saveImage })
onMounted(() => {
  // 报告/打印用 SVG：矢量输出，PDF 中放大不发虚
  chart = echarts.init(root.value!, undefined, { renderer: props.renderer })
  chart.on('click', event => { const data = event.data as { recordId?: string }; if (data?.recordId) emit('select', data.recordId) })
  observer = new ResizeObserver(() => { chart?.resize(); draw() }); observer.observe(root.value!)
  draw()
})
watch(() => [props.series, props.dark, props.standard, props.lineMode, props.today, props.unitPrefs], draw, { deep: true })
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose() })
</script>
<template>
  <div :class="['growth-chart-wrap', { dark }]">
    <div ref="root" class="growth-chart" :style="height ? { height: `${height}px` } : undefined" role="img" :aria-label="chartDescription"></div>
    <div class="chart-help">
      <p class="key-title">图上的线是什么意思？</p>
      <ul class="line-key"><li v-for="l in lineKey" :key="l.text"><i :style="{ background: l.color || 'transparent' }"></i>{{ l.text }}</li></ul>
      <p class="chart-help-tip no-print">点一下曲线，可以看到那个身高的具体数字。</p>
    </div>
    <p class="chart-footnote">{{ note }}</p>
  </div>
</template>
<style scoped>
.chart-help { padding: 6px 12px 0; font-size: 14px; line-height: 1.7; }
.chart-help p { margin: 2px 0; }
.chart-help-tip { font-size: 12.5px; opacity: .75; }
.key-title { margin-top: 4px !important; font-weight: 600; }
.line-key { list-style: none; margin: 0; padding: 0; font-size: 13px; }
.line-key li { display: flex; gap: 8px; align-items: baseline; margin: 2px 0; }
.line-key i { flex: none; width: 18px; height: 3px; border-radius: 2px; transform: translateY(-3px); }
.dark .chart-help { color: #e6e6ee; }
.growth-chart-wrap { background: #fbf9fe; border-radius: 10px; padding: 14px 8px 10px; }
.growth-chart-wrap.dark { background: #121215; }
.growth-chart-wrap .growth-chart { height: 520px; }
.chart-footnote { padding: 0 10px; }
@media (max-width: 760px) { .growth-chart-wrap .growth-chart { height: 460px; } }
@media print { .growth-chart-wrap { background: #fff; } .growth-chart-wrap .growth-chart { height: 380px; } }
</style>
