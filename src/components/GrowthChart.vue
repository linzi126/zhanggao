<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { LineChart, type LineSeriesOption } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent, DataZoomComponent, AriaComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { ageMonths, metricLabels, units } from '../domain'
import reference from '../data/wst423-2022.json'
import type { Child, Measurement, Metric } from '../types'
echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, DataZoomComponent, AriaComponent, CanvasRenderer])
const props = defineProps<{ child: Child; records: Measurement[]; metric: Metric; dark: boolean; compareChild?: Child; compareRecords?: Measurement[] }>()
const emit = defineEmits<{ select: [id: string] }>()
const root = ref<HTMLDivElement>()
let chart: echarts.ECharts | undefined
let observer: ResizeObserver | undefined
function draw() {
  if (!chart) return
  const index = (props.metric === 'weight' ? 1 : props.metric === 'height' ? 3 : 9) + (props.child.sex === 'girl' ? 1 : 0)
  const tables: Record<string, { month: number; values: number[] }[]> = reference.tables
  const sourceRows = tables[`A.${index}`]
  const rows = [...sourceRows, { month: 83, values: sourceRows.at(-1)!.values }]
  const ages = props.records.map(r => ageMonths(props.child.birthDate, r.date))
  const otherAges = (props.compareRecords || []).map(r => props.compareChild ? ageMonths(props.compareChild.birthDate, r.date) : 0)
  const center = ageMonths(props.child.birthDate, new Date().toLocaleDateString('sv-SE'))
  const min = Math.max(0, Math.min(...ages, ...otherAges, center) - 3), max = Math.min(83, Math.max(...ages, ...otherAges, center) + 3)
  const color = props.dark ? '#b8c9c3' : '#64746d'
  const series: LineSeriesOption[] = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ name: `P${[3, 10, 25, 50, 75, 90, 97][i]}`, type: 'line', data: rows.filter(r => r.month <= max + 3 && r.month >= Math.max(0, min - 3)).map(r => [r.month, r.values[i]]), showSymbol: false, connectNulls: false, smooth: false, step: 'end', lineStyle: { color: ['#d19a73', '#bdaca0', '#a8c6b0', '#6a9a84', '#a8c6b0', '#bdaca0', '#d19a73'][i], width: i === 3 ? 2 : 1, type: i === 3 ? 'solid' : 'dashed' }, emphasis: { disabled: true }, tooltip: { show: false } }))
  const addChild = (child: Child, records: Measurement[], stroke: string) => series.push({ name: child.name, type: 'line', data: records.map(r => ({ value: [ageMonths(child.birthDate, r.date), Number(r[props.metric].toFixed(2))], recordId: r.id, recordDate: r.date })), symbol: 'circle', symbolSize: 9, smooth: false, lineStyle: { color: stroke, width: 3 }, itemStyle: { color: stroke, borderColor: props.dark ? '#172822' : '#fff', borderWidth: 2 } })
  addChild(props.child, props.records, '#2e8875')
  if (props.compareChild) addChild(props.compareChild, props.compareRecords || [], '#bf815d')
  chart.setOption({ animation: false, aria: { enabled: true, description: `${props.child.name}的${metricLabels[props.metric]}随整月龄的变化。参考曲线为当前孩子的性别标准；实测数据同时列于下方表格。` }, grid: { left: 54, right: 28, top: 50, bottom: 64 }, legend: { top: 0, textStyle: { color, fontSize: 11 }, itemWidth: 16, itemHeight: 8 }, tooltip: { trigger: 'item', renderMode: 'richText', formatter: (p: unknown) => { const a = p as { seriesName: string; value: number[]; data: { recordDate: string } }; return `${a.seriesName}\n${a.data.recordDate}\n${a.value[1]} ${units[props.metric]} · ${a.value[0]}月龄` } }, xAxis: { type: 'value', min, max: Math.max(max, min + 3), minInterval: 1, name: '月龄', nameTextStyle: { color }, axisLabel: { color }, axisLine: { lineStyle: { color: props.dark ? '#3e5149' : '#d8e1d8' } }, splitLine: { show: false } }, yAxis: { type: 'value', scale: true, name: units[props.metric], nameTextStyle: { color }, axisLabel: { color }, splitLine: { lineStyle: { color: props.dark ? '#30463b' : '#e9eee7', type: 'dashed' } } }, dataZoom: [{ type: 'inside' }, { type: 'slider', height: 14, bottom: 8, borderColor: 'transparent', fillerColor: '#85b3a433', textStyle: { color }, showDetail: false }], series }, true)
}
onMounted(() => { chart = echarts.init(root.value!); chart.on('click', (event) => { const data = event.data as { recordId?: string }; if (data?.recordId && props.records.some(r => r.id === data.recordId)) emit('select', data.recordId) }); observer = new ResizeObserver(() => chart?.resize()); observer.observe(root.value!); draw() })
watch(() => [props.child, props.records, props.metric, props.dark, props.compareChild, props.compareRecords], draw, { deep: true })
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose() })
</script>
<template><div ref="root" class="growth-chart" role="img" :aria-label="`${child.name}的${metricLabels[metric]}趋势图，可在下方表格查看精确记录`"></div></template>
