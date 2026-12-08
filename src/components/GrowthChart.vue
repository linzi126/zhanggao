<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { CustomChart, LineChart, type LineSeriesOption } from 'echarts/charts'
import { GridComponent, LegendComponent, MarkPointComponent, MarkLineComponent, TitleComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers'
import { ageMonthsExact, ageText, METRIC_UNITS, metricLabels, unitFactor, unitOf, valueOf, type UnitPrefs } from '../domain'
import { curve, getStandard, projection, score, type LineMode, type StandardId } from '../standards'
import type { Child, Measurement, Metric } from '../types'
import { ageLabel, badge, badgeMark, badgeOffsets, childColors, crosshairText, endTag, isCompact, tagSpace, zoneSeries } from './chartKit'
echarts.use([LineChart, CustomChart, MarkPointComponent, GridComponent, LegendComponent, TooltipComponent, TitleComponent, MarkLineComponent, CanvasRenderer, SVGRenderer])

export interface ChartSeries { child: Child; records: Measurement[] }
const props = withDefaults(defineProps<{ series: ChartSeries[]; metric: Metric; dark: boolean; standard: StandardId; lineMode?: LineMode; showProjection?: boolean; today: string; zoomable?: boolean; compareWith?: StandardId; projectionMonths?: number; target?: { low: number; mid: number; high: number }; unitPrefs?: UnitPrefs; renderer?: 'canvas' | 'svg'; height?: number }>(), { renderer: 'canvas', projectionMonths: 12, unitPrefs: () => METRIC_UNITS, lineMode: 'percentile', showProjection: false, zoomable: true })
const emit = defineEmits<{ select: [id: string] }>()
const root = ref<HTMLDivElement>()
const zoom = ref(0)
let chart: echarts.ECharts | undefined
let observer: ResizeObserver | undefined

/**
 * 成对的参考线（上下同色）。百分位按 WS/T 423 附录A 公布的 7 个节点：P3、P10、P25、P50、P75、P90、P97；
 * 图例用“官方记法 + 中文含义”。P3–P97 之间为正常范围（浅绿），P25–P75 为“中等”（深一层绿）。
 */
interface Band { label: string; z: number[]; light: string; dark: string; width: number }
const bands: Record<LineMode, Band[]> = {
  percentile: [
    { label: 'P3/P97 正常上下限', z: [-1.880794, 1.880794], light: '#a50f2a', dark: '#f9a03f', width: 1.8 },
    { label: 'P10/P90', z: [-1.281552, 1.281552], light: '#f8b062', dark: '#c4378f', width: 1.6 },
    { label: 'P25/P75 中等范围', z: [-0.67449, 0.67449], light: '#66bd63', dark: '#8a2be2', width: 1.6 },
    { label: 'P50 平均水平', z: [0], light: '#11693a', dark: '#5b5bff', width: 2 },
  ],
  z: [
    { label: '±3个标准差', z: [-3, 3], light: '#6d0a1c', dark: '#ffd27f', width: 1.4 },
    { label: '正常上下限（±2）', z: [-2, 2], light: '#a50f2a', dark: '#f9a03f', width: 1.8 },
    { label: '±1个标准差', z: [-1, 1], light: '#66bd63', dark: '#8a2be2', width: 1.6 },
    { label: '平均水平', z: [0], light: '#11693a', dark: '#5b5bff', width: 2 },
  ],
}
const reference = computed(() => props.series[0]?.child)
/** 图上几种线的意思（颜色与图中一致） */
const lineKey = computed(() => {
  const pick = (b: Band) => props.dark ? b.dark : b.light
  const both = props.compareWith && props.compareWith !== props.standard ? [{ color: '', text: '实线是当前标准，虚线是对比标准。' }] : []
  if (props.lineMode === 'percentile') {
    const [edge, p10, mid, avg] = bands.percentile
    return [
      { color: pick(avg), text: 'P50 平均水平：正好排在中间（中位数）' },
      { color: pick(p10), text: 'P10/P90：100个孩子里约10个低于下线、10个高于上线' },
      { color: pick(mid), text: 'P25/P75 中等范围：颜色较深的绿色区域是“中等”，100个孩子里中间的那50个' },
      { color: pick(edge), text: 'P3/P97 正常上下限：两条红线包住的整片浅绿区域都算正常；低于下线是“偏下”，高于上线是“偏上”' },
      ...both,
    ]
  }
  const [far, edge, near, avg] = bands.z
  return [
    { color: pick(avg), text: '平均水平：Z = 0' },
    { color: pick(near), text: '±1个标准差：约68%的孩子在这两条线之间' },
    { color: pick(edge), text: '正常上下限（±2个标准差）：两条线包住的浅绿区域都算正常，约95%的孩子在这里' },
    { color: pick(far), text: '±3个标准差：明显偏离平均，建议咨询医生' },
    ...both,
  ]
})
const measuredSeries = computed(() => props.series.map((series, index) => ({
  ...series,
  index,
  records: series.records.filter(record => valueOf(record, props.metric) !== undefined),
})).filter(series => series.records.length > 0))
const measuredNames = computed(() => measuredSeries.value.map(series => series.child.name))
/**
 * 每个孩子最近一次测量的结论，用大白话说：属于哪一档 + 在100个同龄同性别孩子里排第几。
 * 分档用儿童保健常用的百分位五等级：<P3 偏下，P3–P25 中等偏下，P25–P75 中等，P75–P97 中等偏上，>P97 偏上。
 */
const plainRanks = computed(() => measuredSeries.value.map(({ child, records, index }) => {
  const r = [...records].sort((a, b) => a.date.localeCompare(b.date)).at(-1)!
  const v = valueOf(r, props.metric)!, p = score(props.standard, child.sex, props.metric, ageMonthsExact(child.birthDate, r.date), v).percentile
  const k = unitFactor(props.metric, props.unitPrefs), what = props.metric === 'bmi' ? 'BMI' : props.metric === 'height' ? '身高' : metricLabels[props.metric]
  const shown = `${(v * k).toFixed(props.metric === 'bmi' ? 1 : 1)}${props.metric === 'bmi' ? '' : ` ${unitOf(props.metric, props.unitPrefs)}`}`
  const color = (props.dark ? childColors.dark : childColors.light)[index % childColors.light.length]
  if (p === null) return { name: child.name, color, head: `${what} ${shown}`, level: '', ok: true, detail: '这个年龄暂时没有参考数据' }
  const level = p < 3 ? '偏下' : p < 25 ? '中等偏下' : p < 75 ? '中等' : p <= 97 ? '中等偏上' : '偏上'
  const ok = p >= 3 && p <= 97
  const order = props.metric === 'weight' ? '从轻到重' : props.metric === 'height' ? '从矮到高' : '从小到大'
  const rank = Math.min(100, Math.max(1, Math.round(p) + 1))
  return { name: child.name, color, head: `${what} ${shown}`, level, ok, detail: `100个同龄${child.sex === 'boy' ? '男孩' : '女孩'}${order}排队，排第 ${rank} 个${ok ? '' : '，超出正常范围，建议复测，持续这样请咨询儿科医生'}` }
}))
const chartUnit = computed(() => unitOf(props.metric, props.unitPrefs))
const chartDescription = computed(() => {
  const metricName = metricLabels[props.metric]
  const standardName = getStandard(props.standard).name
  const sex = reference.value?.sex === 'boy' ? '男童' : '女童'
  const line = props.lineMode === 'percentile' ? '百分位' : 'Z值'
  const label = `${metricName}随年龄变化，单位为 ${chartUnit.value}，参考线为${standardName}${sex}${line}曲线。`
  return measuredNames.value.length ? `${measuredNames.value.join('、')}的${label}精确数值见表格。` : `${label}暂无实测数据。`
})
const mixedSex = computed(() => measuredSeries.value.some(s => s.child.sex !== reference.value?.sex))

/** 横轴范围：从出生开始到“现在”（或延续参考末端）之后，缩放滑杆把左端向最近的记录收拢 */
function xRange() {
  const ages = props.series.flatMap(s => s.records.map(r => ageMonthsExact(s.child.birthDate, r.date)))
  const now = props.series.map(s => ageMonthsExact(s.child.birthDate, props.today))
  const latest = Math.max(...ages, ...now, 1)
  const end = Math.min(latest + (props.showProjection ? props.projectionMonths + 3 : 3), 222)
  const max = end > 36 ? Math.ceil(end / 12) * 12 : Math.ceil(end / 3) * 3
  const first = ages.length ? Math.min(...ages) : latest
  const tightest = Math.max(0, Math.min(first, latest - 6) - 3)
  const min = tightest * (zoom.value / 100)
  return { min, max }
}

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
  const sex = reference.value.sex
  const { min, max } = xRange()
  const years = max - min > 24
  const scale = years ? 12 : 1
  const ink = props.dark ? '#e6e6ee' : '#1b1b1f'
  const muted = props.dark ? '#b9b9c6' : '#45464f'
  const pack = getStandard(props.standard)
  const k = unitFactor(props.metric, props.unitPrefs), unit = chartUnit.value
  const series: LineSeriesOption[] = []
  const legendLines: string[] = []
  /** 画一条参考线；该标准在可见范围内没有此指标的数据（如日本标准的头围）时不画、不进图例 */
  const addLine = (id: StandardId, name: string, z: number, color: string, width: number, dashed = false) => {
    const data = curve(id, sex, props.metric, z, min, max).map(([age, v]) => [age / scale, v === null ? null : Number((v * k).toFixed(2))])
    if (data.every(d => d[1] === null)) return undefined
    while (data.length && data[data.length - 1][1] === null) data.pop() // 末端标签要贴在最后一个有数值的点上
    series.push({ name, type: 'line', showSymbol: false, silent: true, connectNulls: false, smooth: true, data, color, endLabel: dashed ? undefined : endTag(name, z, color, props.dark, compact), lineStyle: { width, type: dashed ? [7, 4] : 'solid' }, emphasis: { disabled: true }, z: 1 })
    if (!legendLines.includes(name)) legendLines.push(name)
    return data
  }
  if (props.compareWith && props.compareWith !== props.standard) {
    // 中日对比：每个标准只画外侧线（P3/P97 或 ±2）和中位线，避免线太多看不清
    const [outer, mid] = props.lineMode === 'percentile' ? [[-1.880794, 1.880794, '正常上下限'], [0, 0, '平均水平']] as const : [[-2, 2, '正常上下限'], [0, 0, '平均水平']] as const
    const palettes: [StandardId, string[], boolean][] = [[props.standard, props.dark ? ['#f9a03f', '#7bd389'] : ['#c0392b', '#11693a'], false], [props.compareWith, props.dark ? ['#8fb4ff', '#d7a6f2'] : ['#2c5aa0', '#7b3fa0'], true]]
    for (const [id, [c1, c2], dashed] of palettes) {
      const short = getStandard(id).name.replace('标准', '')
      addLine(id, `${short} ${outer[2]}`, outer[0], c1, 1.8, dashed); addLine(id, `${short} ${outer[2]}`, outer[1], c1, 1.8, dashed)
      addLine(id, `${short} ${mid[2]}`, 0, c2, 2, dashed)
    }
  } else {
    for (const band of bands[props.lineMode]) {
      const lines = band.z.map(z => addLine(props.standard, band.label, z, props.dark ? band.dark : band.light, band.width))
      // 一对线之间涂浅绿：正常范围一层，中等范围（或±1）再叠一层
      const depth = band.label.includes('正常上下限') ? 0.1 : band.label.includes('中等范围') || band.label === '±1个标准差' ? 0.14 : 0
      const zone = depth && lines[0] && lines[1] ? zoneSeries(lines[0], lines[1], props.dark ? '#7bd389' : '#66bd63', depth) : undefined
      if (zone) series.unshift(zone as never)
    }
  }
  // 标准段切换处（如中国标准7岁）画细竖线
  const boundaries = pack.segments.slice(1).map(s => s.fromMonth).filter(m => m > min && m < max)
  const firstReferenceLine = series.find(x => x.type === 'line')
  if (boundaries.length && firstReferenceLine) firstReferenceLine.markLine = { silent: true, symbol: 'none', label: { formatter: '标准切换', color: muted, fontSize: 10, position: 'insideEndTop' }, lineStyle: { color: muted, type: 'dotted' }, data: boundaries.map(m => ({ xAxis: m / scale })) }
  const palette = props.dark ? childColors.dark : childColors.light
  const childLegend: { name: string; icon: string }[] = []
  const marks: { name: string; icon?: string; color: string; at?: [number, number]; series: number }[] = []
  measuredSeries.value.forEach(({ child, records, index }) => {
    const stroke = palette[index % palette.length]
    const icon = badge(child, stroke, draw)
    childLegend.push({ name: child.name, icon: icon ? `image://${icon}` : 'circle' })
    const points = [...records].sort((a, b) => a.date.localeCompare(b.date)).map(r => {
      const age = ageMonthsExact(child.birthDate, r.date), v = valueOf(r, props.metric)!
      const sc = score(props.standard, child.sex, props.metric, age, v)
      const fmt = (x: typeof sc) => x.z === null ? (x.reason ?? '—') : props.lineMode === 'percentile' ? `${x.percentileLabel.replace(/^P/, '')} %` : `Z = ${x.zLabel}`
      const other = props.compareWith && props.compareWith !== props.standard ? score(props.compareWith, child.sex, props.metric, age, v) : null
      const rank = other ? `${getStandard(props.standard).name.replace('标准', '')} ${fmt(sc)}
${getStandard(props.compareWith!).name.replace('标准', '')} ${fmt(other)}` : fmt(sc)
      return { value: [age / scale, Number((v * k).toFixed(2))], recordId: r.id, tip: `${child.name}\n${r.date.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日')}\n${ageText(child.birthDate, r.date)}\n${(v * k).toFixed(props.metric === 'bmi' ? 2 : 1)} ${props.metric === 'bmi' ? '' : unit}\n${rank}${r.source === 'clinic' ? '\n体检记录' : ''}` }
    }).filter(p => p.value[0] * scale >= min - 0.5)
    if (props.showProjection) {
      const proj = projection(props.standard, child.sex, props.metric, records.map(r => ({ age: ageMonthsExact(child.birthDate, r.date), value: valueOf(r, props.metric)! })), props.projectionMonths)
      if (proj) series.push({ name: `${child.name} 生长预测`, type: 'line', showSymbol: false, silent: true, smooth: true, data: proj.points.map(p => [p.age / scale, Number((p.value * k).toFixed(2))]), lineStyle: { color: props.dark ? '#9a9a9a' : '#8a8a8a', width: 7, opacity: 0.55, cap: 'round' }, tooltip: { show: false }, z: 2 })
    }
      // 实测点都画成白边圆点；最近一次记录旁挂孩子的徽章（头像或名字首字）+ 名字，挨得近时上下错开
    marks.push({ name: child.name, icon, color: stroke, at: points.at(-1)?.value as [number, number] | undefined, series: series.length })
    const data = points
    series.push({ name: child.name, type: 'line', data, smooth: true, color: stroke, symbol: 'circle', symbolSize: 9, lineStyle: { color: stroke, width: 3, shadowBlur: 6, shadowColor: `${stroke}55` }, itemStyle: { color: stroke, borderColor: props.dark ? '#121215' : '#ffffff', borderWidth: 2 }, z: 5 })
  })
  const offsets = badgeOffsets(marks.map(m => m.at && { x: m.at[0], y: m.at[1] }), Math.max(1.5, (max - min) * 0.05) / scale)
  marks.forEach((m, i) => { series[m.series].markPoint = badgeMark(m.icon, m.name, m.color, m.at, offsets[i], props.dark) as never })
  // 遗传靶身高：在横轴末端画竖条（范围）和中点
  if (props.target && props.metric === 'height' && max >= 180) {
    const x = (max - 2) / scale, t = props.target, c = props.dark ? '#7bd389' : '#2e7d4f'
    series.push({ name: '遗传靶身高', type: 'line', data: [[x, t.low * k], [x, t.high * k]], showSymbol: false, silent: true, lineStyle: { color: c, width: 10, opacity: 0.35, cap: 'round' }, tooltip: { show: false }, z: 3 })
    series.push({ name: '遗传靶身高', type: 'line', data: [{ value: [x, t.mid * k], tip: `遗传靶身高
${(t.mid * k).toFixed(1)} ${unit}（${(t.low * k).toFixed(1)}–${(t.high * k).toFixed(1)}）` } as never], symbol: 'diamond', symbolSize: 12, itemStyle: { color: c }, label: { show: true, position: 'left', formatter: '遗传靶身高', color: c, fontSize: 11 }, z: 6 })
    legendLines.push('遗传靶身高')
  }
  const kind = props.lineMode === 'percentile' ? '' : ' Z值'
  // 没有任何参考线时说明原因（例如日本2000年数据不含头围；中国头围表只到3岁）
  const missing = props.compareWith && props.compareWith !== props.standard ? [props.standard, props.compareWith].filter(id => !legendLines.some(l => l.startsWith(getStandard(id).name.replace('标准', '')))) : legendLines.length ? [] : [props.standard]
  const subtext = missing.length ? `${missing.map(id => getStandard(id).name).join('、')}在此年龄范围没有${metricLabels[props.metric]}参考数据，只显示实测点` : ''
  const top = 38 + Math.max(1, legendRows(legendLines, chart.getWidth())) * 20 + (subtext && legendLines.length ? 20 : 0)
  const titleSuffix = measuredSeries.value.some(series => series.child.id === reference.value?.id) ? ` · ${reference.value.name}` : ''
  chart.setOption({
    animation: false,
    backgroundColor: 'transparent',
    title: { text: `${props.compareWith && props.compareWith !== props.standard ? '中日对比 ' : pack.name}${metricLabels[props.metric]}${kind}曲线${titleSuffix}`, left: 'center', top: 0, textStyle: { color: ink, fontSize: 15, fontWeight: 600 }, subtext, itemGap: 4, subtextStyle: { color: muted, fontSize: 12 } },
    legend: [
      { top: subtext ? 46 : 26, left: 'center', data: legendLines, icon: 'rect', itemWidth: 14, itemHeight: 3, itemGap: 12, textStyle: { color: ink, fontSize: 12 } },
      { orient: 'vertical', top: top + 8, left: 66, show: childLegend.length > 0, data: childLegend, itemWidth: 18, itemHeight: 18, itemGap: 8, textStyle: { color: ink, fontSize: 13, fontWeight: 600 }, backgroundColor: props.dark ? '#141416cc' : '#ffffffcc', borderRadius: 10, padding: [6, 8] },
    ],
    grid: { left: 58, right: tagSpace(compact), top: top + 6, bottom: 48, show: true, borderColor: ink, borderWidth: 1.5, backgroundColor: 'transparent' },
    // 类似行情软件的十字准线：点按或悬停，横纵轴显示坐标，提示框显示该年龄的参考值和附近记录
    tooltip: {
      trigger: 'axis', confine: true, renderMode: 'richText', backgroundColor: props.dark ? '#2b2b31f2' : '#fffdf8f2', borderColor: props.dark ? '#44444c' : '#e8dcc4', borderWidth: 1, padding: [10, 14], textStyle: { color: props.dark ? '#e6e6ee' : '#3a3a40', fontSize: 13, lineHeight: 20 },
      axisPointer: { type: 'cross', snap: false, lineStyle: { color: muted, type: 'dashed' }, crossStyle: { color: muted, type: 'dashed' }, label: { backgroundColor: props.dark ? '#5b5bff' : '#3b3f58', color: '#fff', padding: [4, 6], borderRadius: 4 } },
      formatter: (p: unknown) => crosshairText(p, x => `年龄 ${ageLabel(x * scale)}`, props.metric === 'bmi' ? '' : unit, measuredNames.value, Math.max(0.6, (max - min) * 0.025) / scale, props.metric === 'bmi' ? 2 : 1),
    },
    xAxis: { type: 'value', min: min / scale, max: max / scale, minInterval: 1, name: years ? '年龄（岁）' : '年龄（月）', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: ink, fontSize: 13 }, axisLabel: { color: muted, formatter: (v: number) => Number.isInteger(v) ? String(v) : '' }, axisPointer: { label: { formatter: (p: { value: unknown }) => ageLabel(Number(p.value) * scale) } }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: props.dark ? '#3a3a42' : '#e4e3ea' } } },
    yAxis: { type: 'value', scale: true, name: `${metricLabels[props.metric]}（${unit}）`, nameLocation: 'middle', nameGap: 38, nameTextStyle: { color: ink, fontSize: 13, fontWeight: 600 }, axisLabel: { color: muted }, axisPointer: { label: { formatter: (p: { value: unknown }) => Number(p.value).toFixed(props.metric === 'bmi' ? 2 : 1) } }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: props.dark ? '#3a3a42' : '#e4e3ea' } } },
    series,
  }, true)
}

/** 导出当前图表为 PNG（2倍像素，带背景色），用于分享或放进成长记录册 */
function saveImage(filename: string) {
  if (!chart) return
  const url = chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: props.dark ? '#121215' : '#fbf9fe' })
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click()
}
defineExpose({ saveImage })

onMounted(() => {
  // 报告/打印用 SVG：矢量输出，PDF 中放大不发虚
  chart = echarts.init(root.value!, undefined, { renderer: props.renderer })
  chart.on('click', event => { const data = event.data as { recordId?: string }; if (data?.recordId) emit('select', data.recordId) })
  observer = new ResizeObserver(() => { chart?.resize(); draw() }); observer.observe(root.value!)
  draw()
})
watch(() => [props.series, props.metric, props.dark, props.standard, props.compareWith, props.lineMode, props.showProjection, props.projectionMonths, props.target, props.unitPrefs, props.today, zoom.value], draw, { deep: true })
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose() })
</script>
<template>
  <div :class="['growth-chart-wrap', { dark }]">
    <div ref="root" class="growth-chart" :style="height ? { height: `${height}px` } : undefined" role="img" :aria-label="chartDescription"></div>
    <label v-if="zoomable" class="zoom-control no-print"><input v-model.number="zoom" type="range" min="0" max="100" step="1" aria-label="调整缩放"><span>调整缩放</span></label>
    <div class="chart-help">
      <div v-for="r in plainRanks" :key="r.name" class="rank-row"><b :style="{ color: r.color }">{{ r.name }}</b> {{ r.head }}<span v-if="r.level" :class="['level', { warn: !r.ok }]">{{ r.level }}{{ r.ok ? ' · 正常' : '' }}</span><small>{{ r.detail }}</small></div>
      <p class="key-title">图上的线是什么意思？</p>
      <ul class="line-key"><li v-for="l in lineKey" :key="l.text"><i :style="{ background: l.color || 'transparent' }"></i>{{ l.text }}</li></ul>
      <p class="chart-help-tip no-print">点一下曲线，可以看到那个年龄的具体数字。</p>
    </div>
    <p v-if="mixedSex" class="chart-footnote">参考线按{{ reference?.sex === 'boy' ? '男童' : '女童' }}标准绘制；实测记录的百分位按各自性别计算。</p>
  </div>
</template>
<style scoped>
.chart-help { padding: 6px 12px 0; font-size: 14px; line-height: 1.7; }
.chart-help p { margin: 2px 0; }
.chart-help-tip { font-size: 12.5px; opacity: .75; }
.rank-row { padding: 8px 10px; margin: 6px 0; border-radius: 10px; background: #ffffffb3; }
.dark .rank-row { background: #ffffff10; }
.rank-row .level { display: inline-block; margin-left: 8px; padding: 0 8px; border-radius: 999px; font-size: 12.5px; font-weight: 600; background: #e3f4e6; color: #1d6b37; }
.rank-row .level.warn { background: #fde6e2; color: #a5301c; }
.rank-row small { display: block; font-size: 12.5px; opacity: .8; }
.key-title { margin-top: 10px !important; font-weight: 600; }
.line-key { list-style: none; margin: 0; padding: 0; font-size: 13px; }
.line-key li { display: flex; gap: 8px; align-items: baseline; margin: 2px 0; }
.line-key i { flex: none; width: 18px; height: 3px; border-radius: 2px; transform: translateY(-3px); }
.dark .chart-help { color: #e6e6ee; }
.growth-chart-wrap { background: #fbf9fe; border-radius: 10px; padding: 14px 8px 10px; }
.growth-chart-wrap.dark { background: #121215; }
.growth-chart-wrap .growth-chart { height: 520px; }
.zoom-control { display: flex; flex-direction: column; align-items: center; gap: 6px; margin: 10px auto 0; width: min(420px, 86%); font-size: 13px; font-weight: 500; color: #1b1b1f; }
.dark .zoom-control { color: #e6e6ee; }
.zoom-control input { width: 100%; margin: 0; min-height: 0; padding: 0; border: 0; background: transparent; accent-color: #545f9c; }
@media (max-width: 760px) { .growth-chart-wrap .growth-chart { height: 460px; } }
@media print { .growth-chart-wrap { background: #fff; } .growth-chart-wrap .growth-chart { height: 380px; } }
</style>
