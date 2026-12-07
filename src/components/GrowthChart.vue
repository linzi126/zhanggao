<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { LineChart, type LineSeriesOption } from 'echarts/charts'
import { AriaComponent, DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { ageMonthsExact, ageText, metricLabels, units } from '../domain'
import { curve, getStandard, projection, referenceLines, score, type LineMode, type StandardId } from '../standards'
import type { Child, Measurement, Metric } from '../types'
echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, DataZoomComponent, AriaComponent, MarkLineComponent, CanvasRenderer])

export interface ChartSeries { child: Child; records: Measurement[] }
const props = withDefaults(defineProps<{ series: ChartSeries[]; metric: Metric; dark: boolean; standard: StandardId; lineMode?: LineMode; showProjection?: boolean; today: string }>(), { lineMode: 'percentile', showProjection: false })
const emit = defineEmits<{ select: [id: string] }>()
const root = ref<HTMLDivElement>()
let chart: echarts.ECharts | undefined
let observer: ResizeObserver | undefined

const childColors = ['#2e8875', '#bf815d', '#5b6fb5', '#a15c8f']
const childSymbols = ['circle', 'rect', 'triangle', 'diamond']
// 参考线用中性色（P50 灰、外侧渐暖），孩子用饱和色，避免把P50误认成孩子的曲线
const lineColors = ['#8f9a94', '#b9c4bd', '#cbb9a8', '#d6a07a']
const reference = computed(() => props.series[0]?.child)
const mixedSex = computed(() => props.series.some(s => s.child.sex !== reference.value?.sex))

function xRange() {
  const ages = props.series.flatMap(s => s.records.map(r => ageMonthsExact(s.child.birthDate, r.date)))
  const now = props.series.map(s => ageMonthsExact(s.child.birthDate, props.today))
  const all = [...ages, ...now]
  if (!all.length) return { min: 0, max: 12 }
  const min = Math.max(0, Math.min(...all) - (ages.length ? 2 : 6))
  const max = Math.max(...all) + (props.showProjection ? 12 : ages.length ? 3 : 6)
  return { min, max: Math.max(max, min + 6) }
}

function draw() {
  if (!chart || !reference.value) return
  const sex = reference.value.sex
  const { min, max } = xRange()
  const color = props.dark ? '#b8c9c3' : '#64746d'
  const pack = getStandard(props.standard)
  const series: LineSeriesOption[] = referenceLines[props.lineMode].map(line => ({
    name: line.label, type: 'line', showSymbol: false, silent: true, smooth: false, connectNulls: false,
    data: curve(props.standard, sex, props.metric, line.z, min - 1, max + 1).map(([age, v]) => [age / 12, v === null ? null : Number(v.toFixed(2))]),
    color: lineColors[line.weight], itemStyle: { color: lineColors[line.weight] },
    lineStyle: { color: lineColors[line.weight], width: line.weight === 0 ? 1.6 : 1, type: line.weight === 0 ? 'solid' : 'dashed' },
    emphasis: { disabled: true }, tooltip: { show: false }, z: 1,
  }))
  // 标准段切换处画竖线，提示前后来自不同标准
  const boundaries = pack.segments.slice(1).map(s => s.fromMonth).filter(m => m > min && m < max)
  if (boundaries.length) series[0].markLine = { silent: true, symbol: 'none', label: { formatter: '标准切换', color, fontSize: 10 }, lineStyle: { color, type: 'dotted' }, data: boundaries.map(m => ({ xAxis: m / 12 })) }
  props.series.forEach((s, i) => {
    const stroke = childColors[i % childColors.length]
    const points = [...s.records].sort((a, b) => a.date.localeCompare(b.date)).map(r => {
      const age = ageMonthsExact(s.child.birthDate, r.date)
      const sc = score(props.standard, s.child.sex, props.metric, age, r[props.metric])
      return { value: [age / 12, Number(r[props.metric].toFixed(2))], recordId: r.id, childId: s.child.id, tip: `${s.child.name}\n${r.date} · ${ageText(s.child.birthDate, r.date)}\n${r[props.metric].toFixed(1)} ${units[props.metric]}${sc.z === null ? `\n${sc.reason ?? ''}` : `\n${sc.percentileLabel} · Z ${sc.zLabel}`}${r.source === 'clinic' ? '\n体检记录' : ''}` }
    })
    series.push({ name: s.child.name, type: 'line', data: points, color: stroke, symbol: childSymbols[i % childSymbols.length], symbolSize: 9, lineStyle: { color: stroke, width: 3 }, itemStyle: { color: stroke, borderColor: props.dark ? '#172822' : '#fff', borderWidth: 2 }, z: 5 })
    if (props.showProjection) {
      const proj = projection(props.standard, s.child.sex, props.metric, s.records.map(r => ({ age: ageMonthsExact(s.child.birthDate, r.date), value: r[props.metric] })))
      if (proj) series.push({ name: `${s.child.name} 延续参考`, type: 'line', showSymbol: false, silent: true, data: proj.points.map(p => [p.age / 12, Number(p.value.toFixed(2))]), lineStyle: { color: stroke, width: 2, type: [6, 4], opacity: 0.7 }, tooltip: { show: false }, z: 4 })
    }
  })
  chart.setOption({
    animation: false,
    backgroundColor: 'transparent',
    aria: { enabled: true, description: `${props.series.map(s => s.child.name).join('、')}的${metricLabels[props.metric]}随年龄变化，参考线为${pack.name}${reference.value.sex === 'boy' ? '男童' : '女童'}${props.lineMode === 'percentile' ? '百分位' : 'Z值'}曲线。精确数值见下方表格。` },
    grid: { left: 54, right: 28, top: 56, bottom: 64 },
    legend: { top: 0, textStyle: { color, fontSize: 11 }, itemWidth: 16, itemHeight: 8, data: series.map(s => s.name as string).filter(n => !n.endsWith('延续参考')) },
    tooltip: { trigger: 'item', renderMode: 'richText', formatter: (p: unknown) => (p as { data: { tip?: string } }).data?.tip ?? '' },
    xAxis: { type: 'value', min: min / 12, max: max / 12, name: '年龄（岁）', nameLocation: 'middle', nameGap: 28, nameTextStyle: { color }, axisLabel: { color, formatter: (v: number) => Number.isInteger(v) ? `${v}岁` : `${Math.floor(v)}岁${Math.round((v % 1) * 12)}月` }, axisLine: { lineStyle: { color: props.dark ? '#3e5149' : '#d8e1d8' } }, splitLine: { show: false } },
    yAxis: { type: 'value', scale: true, name: units[props.metric], nameTextStyle: { color }, axisLabel: { color }, splitLine: { lineStyle: { color: props.dark ? '#30463b' : '#e9eee7', type: 'dashed' } } },
    dataZoom: [{ type: 'inside' }, { type: 'slider', height: 14, bottom: 8, borderColor: 'transparent', fillerColor: '#85b3a433', textStyle: { color }, showDetail: false }],
    series,
  }, true)
}

/** 导出当前图表为 PNG（2倍像素，带背景色），用于分享或放进成长记录册 */
function saveImage(filename: string) {
  if (!chart) return
  const url = chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: props.dark ? '#172822' : '#ffffff' })
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click()
}
defineExpose({ saveImage })

onMounted(() => {
  chart = echarts.init(root.value!)
  chart.on('click', event => { const data = event.data as { recordId?: string }; if (data?.recordId) emit('select', data.recordId) })
  observer = new ResizeObserver(() => chart?.resize()); observer.observe(root.value!)
  draw()
})
watch(() => [props.series, props.metric, props.dark, props.standard, props.lineMode, props.showProjection, props.today], draw, { deep: true })
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose() })
</script>
<template>
  <div>
    <div ref="root" class="growth-chart" role="img" :aria-label="`${series.map(s => s.child.name).join('、')}的${metricLabels[metric]}曲线，可在下方表格查看精确记录`"></div>
    <p v-if="mixedSex" class="chart-footnote">参考线按 {{ reference?.name }} 的生理性别绘制；其他孩子的评分仍按各自性别计算。</p>
  </div>
</template>
