<script setup lang="ts">
/**
 * 近期趋势图：横轴是日期（不是月龄），纵轴按实测数据自动放大，每天测量的细小变化也看得清。
 * 每个孩子一条线（实测点 + 连线）；记录多于7条时叠加一条虚线“7天平均”，消除每天读数的小抖动。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { LineChart, type LineSeriesOption } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { METRIC_UNITS, metricLabels, unitFactor, unitOf, valueOf, type UnitPrefs } from '../domain'
import type { Child, Measurement, Metric } from '../types'
import { childColors } from './chartKit'
echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

const props = withDefaults(defineProps<{ series: { child: Child; records: Measurement[] }[]; metric: Metric; dark: boolean; unitPrefs?: UnitPrefs; today: string; days: number; height?: number }>(), { unitPrefs: () => METRIC_UNITS, height: 300 })
const emit = defineEmits<{ select: [id: string] }>()
const root = ref<HTMLDivElement>()
let chart: echarts.ECharts | undefined
let observer: ResizeObserver | undefined

const DAY = 86_400_000
const unit = computed(() => unitOf(props.metric, props.unitPrefs))
const k = computed(() => unitFactor(props.metric, props.unitPrefs))
const digits = computed(() => props.metric === 'weight' || props.metric === 'bmi' ? 2 : 1)
const start = computed(() => props.days ? Date.parse(props.today) - (props.days - 1) * DAY : undefined)
const shown = computed(() => props.series.map(s => ({ child: s.child, records: s.records.filter(r => valueOf(r, props.metric) !== undefined && (start.value === undefined || Date.parse(r.date) >= start.value)) })))
const empty = computed(() => shown.value.every(s => !s.records.length))

/** 7天滑动平均（按日期窗口，不按条数） */
function smooth(records: Measurement[]) {
  return records.map(r => {
    const t = Date.parse(r.date), win = records.filter(x => { const d = t - Date.parse(x.date); return d >= 0 && d < 7 * DAY })
    return [r.date, Number((win.reduce((a, x) => a + valueOf(x, props.metric)!, 0) / win.length * k.value).toFixed(digits.value + 1))]
  })
}

function draw() {
  if (!chart) return
  const ink = props.dark ? '#e6e6ee' : '#3a3a40', muted = props.dark ? '#9a9aa6' : '#8a8a92', grid = props.dark ? '#ffffff14' : '#00000012'
  const palette = props.dark ? childColors.dark : childColors.light
  const series: LineSeriesOption[] = []
  const values: number[] = []
  shown.value.forEach((s, i) => {
    const color = palette[i % palette.length]
    const data = s.records.map(r => { const v = Number((valueOf(r, props.metric)! * k.value).toFixed(digits.value)); values.push(v); return { value: [r.date, v], id: r.id } })
    series.push({ name: s.child.name, type: 'line', data, color, smooth: 0.25, symbol: 'circle', symbolSize: data.length > 60 ? 5 : 8, lineStyle: { width: 2.5 }, emphasis: { scale: 1.6 }, z: 3 })
    if (s.records.length > 7) series.push({ name: `${s.child.name} 7天平均`, type: 'line', data: smooth(s.records), color, smooth: 0.4, showSymbol: false, silent: true, lineStyle: { width: 2, type: [6, 4], opacity: 0.55 }, z: 2, tooltip: { show: false } })
  })
  // 纵轴：按数据范围上下留 15% 空间，最小跨度身高 1 cm、体重 0.5 kg，避免把 0.1 的抖动放成悬崖
  const lo = values.length ? Math.min(...values) : 0, hi = values.length ? Math.max(...values) : 1
  const minSpan = (props.metric === 'weight' ? 0.5 : props.metric === 'bmi' ? 0.5 : 1) * k.value
  const span = Math.max(hi - lo, minSpan), mid = (hi + lo) / 2
  const yMin = mid - span / 2 - span * 0.15, yMax = mid + span / 2 + span * 0.15
  const xMin = start.value ?? (values.length ? undefined : Date.parse(props.today) - 29 * DAY)
  chart.setOption({
    animation: false, backgroundColor: 'transparent',
    legend: { show: shown.value.length > 1 || shown.value.some(s => s.records.length > 7), top: 0, left: 'center', icon: 'roundRect', itemWidth: 16, itemHeight: 4, textStyle: { color: ink, fontSize: 12 } },
    grid: { left: 52, right: 16, top: 34, bottom: 34 },
    xAxis: { type: 'time', min: xMin, max: Date.parse(props.today) + DAY / 2, axisLine: { lineStyle: { color: muted } }, axisLabel: { color: muted, fontSize: 11, hideOverlap: true, formatter: (v: number) => { const d = new Date(v); return `${d.getMonth() + 1}/${d.getDate()}` } }, splitLine: { show: true, lineStyle: { color: grid } } },
    yAxis: { type: 'value', min: Number(yMin.toFixed(2)), max: Number(yMax.toFixed(2)), name: unit.value, nameTextStyle: { color: muted, fontSize: 11 }, axisLabel: { color: muted, fontSize: 11, formatter: (v: number) => v.toFixed(span < 2 * k.value ? 1 : 0) }, splitLine: { lineStyle: { color: grid } } },
    tooltip: {
      trigger: 'axis', confine: true, backgroundColor: props.dark ? '#2b2b31f2' : '#fffdf8f2', borderColor: props.dark ? '#44444c' : '#e8dcc4', textStyle: { color: ink, fontSize: 13 },
      formatter: (items: unknown) => {
        const list = (items as { seriesName: string; value: [string, number]; dataIndex: number; seriesIndex: number }[]).filter(p => !p.seriesName.endsWith('7天平均'))
        if (!list.length) return ''
        const date = list[0].value[0]
        return [`<b>${date}</b>`, ...list.map(p => {
          const s = shown.value.find(x => x.child.name === p.seriesName), prev = s?.records[p.dataIndex - 1]
          const d = prev ? p.value[1] - Number((valueOf(prev, props.metric)! * k.value).toFixed(digits.value)) : undefined
          return `${p.seriesName}：<b>${p.value[1]}</b> ${unit.value}${d === undefined ? '' : `　比上次 ${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(digits.value)}`}`
        })].join('<br>')
      },
    },
    series,
  }, true)
}

onMounted(() => {
  chart = echarts.init(root.value!, undefined, { renderer: 'canvas' })
  chart.on('click', p => { const id = (p.data as { id?: string } | undefined)?.id; if (id) emit('select', id) })
  draw()
  observer = new ResizeObserver(() => { chart?.resize(); draw() }); observer.observe(root.value!)
})
watch(() => [props.series, props.metric, props.dark, props.days, props.unitPrefs, props.today], draw, { deep: true })
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose() })
</script>

<template>
  <div class="recent-trend">
    <div ref="root" class="recent-trend-chart" :style="{ height: `${height}px` }" role="img" :aria-label="`${metricLabels[metric]}近期变化图`"></div>
    <p v-if="empty" class="recent-trend-empty">这段时间没有{{ metricLabels[metric] }}记录，换一个时间范围看看。</p>
  </div>
</template>

<style scoped>
.recent-trend { position: relative; }
.recent-trend-chart { width: 100%; }
.recent-trend-empty { position: absolute; inset: 40% 0 auto; text-align: center; font-size: 13px; color: var(--muted); margin: 0; }
</style>
